"""Evals: a project's test cases, its runs, and running them one case per request
so rate limits and short server timeouts don't lose progress."""
import logging
from datetime import datetime
from typing import Annotated, Callable, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints

from app.access import Caller, get_caller
from app.auth import require_admin
from app.config import ProviderName, Settings, get_settings
from app.embeddings import GeminiEmbedder, get_embedder
from app.evaluation import (
    EvalStore, baseline, cases_for, compare, fingerprint, get_eval_store, is_current, load_questions, points,
    run_question, search_question, setup,
)
from app.knowledge import KnowledgeStore, get_knowledge
from app.models import find_model
from app.providers import Provider, available_providers, get_provider_factory
from app.providers.base import ProviderError, RateLimited
from app.rerank import Reranker, get_reranker
from app.routes.collections import PromptUpdate

logger = logging.getLogger(__name__)
router = APIRouter()  # anyone can look; editing cases needs the project's key; running is admin only
Who = Annotated[Caller, Depends(get_caller)]
Knowledge = Annotated[KnowledgeStore, Depends(get_knowledge)]
Evals = Annotated[EvalStore, Depends(get_eval_store)]
Config = Annotated[Settings, Depends(get_settings)]

MAX_CASES = 60  # keeps one run inside the free limits
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]


class Case(BaseModel):
    id: Short
    type: Short = "direct"
    question: Text
    expected: Text
    sections: dict[str, list[str]] = {}  # essential: {part of a file name: [headings]}
    optional: dict[str, list[str]] = {}
    must_include: list[Text] = []
    must_not_include: list[Text] = []


class Cases(BaseModel):
    cases: list[Case] = Field(max_length=MAX_CASES)


class Heading(BaseModel):
    document: str
    heading: str


class CaseList(BaseModel):
    source: Literal["file", "project", "none"]  # "project" means edited in the app
    cases: list[Case]
    headings: list[Heading]  # what a case can ask search to find


class EvalStart(PromptUpdate):
    mode: Literal["full", "search"] = "full"  # "search" asks no answering model
    rerank: bool = True
    limit: int | None = Field(None, ge=1, le=MAX_CASES)
    provider: ProviderName | None = None
    model: str | None = None


class Result(BaseModel):
    question: str
    type: str = ""
    answer: str
    passed: bool
    reason: str
    id: str = ""
    retrieval: int | None = None  # 2 all essential sections, 1 some, 0 none
    score: int = 0  # the answer: 2 right, 1 partly, 0 wrong
    invented: bool = False
    citations_ok: bool = True
    timings: dict[str, int] = {}  # milliseconds by step


class Score(BaseModel):
    passed: int
    total: int


class PastRun(Score):
    created_at: datetime


class EvalRun(BaseModel):
    id: int
    total: int
    results: list[Result]
    system_prompt: str = ""
    saved_prompt: Score | None = None  # how the prompt in use did, if it was evaluated
    newly_failing: list[str] = []
    verdict: Literal["ok", "warn", "block"] | None = None  # set when a run that counts is complete
    message: str = ""
    setup: dict = {}
    history: list[PastRun] = []


class RunSummary(Score):
    id: int
    created_at: datetime
    done: int
    points: int
    system_prompt: str
    setup: dict
    active: bool = False  # someone is running it right now


def limited_service(error: RateLimited) -> str:
    """Which free limit was hit, going by the start of the error message."""
    text = str(error)
    for start, service in (
        ("The reranker", "Cohere rerank"), ("Embedding", "Gemini embedding"),
        ("Gemini", "Gemini answer model"), ("Groq", "Groq"),
    ):
        if text.startswith(start):
            return service
    return "Model"


def counts(run: dict) -> bool:
    """Only a full run of every case, searched as the app searches, can approve a prompt."""
    return (run.get("setup") or {}).get("counts", True)


def view(run: dict, knowledge: KnowledgeStore, evals: EvalStore) -> EvalRun:
    response = EvalRun(
        id=run["id"], total=len(run["questions"]), results=run["results"], setup=run.get("setup") or {},
        system_prompt=run["system_prompt"],
    )
    if len(run["results"]) < len(run["questions"]) or not counts(run):
        return response
    previous = baseline(run, knowledge, evals)
    if previous:
        response.saved_prompt = Score(
            passed=sum(r["passed"] for r in previous["results"]), total=len(previous["results"])
        )
    saved = knowledge.get_collection(run["collection_id"])
    outcome = compare(
        run["results"], previous and previous["results"],
        is_saved=bool(saved) and saved["system_prompt"] == run["system_prompt"],
    )
    response.verdict, response.message = outcome["verdict"], outcome["message"]
    response.newly_failing = outcome["newly_failing"]
    if previous and (previous.get("setup") or {}) != (run.get("setup") or {}):
        response.message = f"{response.message} The earlier run used a different model or search setup.".strip()
    response.history = evals.history(run["collection_id"], run["id"])
    return response


def find_collection(knowledge: KnowledgeStore, collection_id: int) -> dict:
    collection = knowledge.get_collection(collection_id)
    if not collection:
        raise HTTPException(404, "Collection not found.")
    return collection


def case_list(collection: dict, knowledge: KnowledgeStore) -> CaseList:
    cases = cases_for(collection)
    source = "project" if collection.get("eval_cases") is not None else "file" if cases else "none"
    return CaseList(source=source, cases=cases, headings=knowledge.headings(collection["id"]))


@router.get("/collections/{collection_id}/eval-cases")
def get_cases(collection_id: int, knowledge: Knowledge) -> CaseList:
    return case_list(find_collection(knowledge, collection_id), knowledge)


@router.put("/collections/{collection_id}/eval-cases")
def save_cases(collection_id: int, update: Cases, knowledge: Knowledge, caller: Who) -> CaseList:
    collection = find_collection(knowledge, collection_id)
    caller.require_owner(collection_id, knowledge)
    ids = [case.id for case in update.cases]
    if len(ids) != len(set(ids)):
        raise HTTPException(400, "Each test case needs its own ID.")
    if not caller.admin and {c["id"] for c in cases_for(collection)} - set(ids):
        raise HTTPException(403, "Only the admin can delete test cases.")
    knowledge.set_eval_cases(collection_id, [case.model_dump() for case in update.cases])
    return case_list(find_collection(knowledge, collection_id), knowledge)


@router.delete("/collections/{collection_id}/eval-cases", dependencies=[Depends(require_admin)])
def reset_cases(collection_id: int, knowledge: Knowledge) -> CaseList:
    """Drops the edits made in the app and goes back to the file in the repository."""
    collection = find_collection(knowledge, collection_id)
    if not load_questions(collection["name"]):
        raise HTTPException(400, "This project has no test file to go back to.")
    knowledge.set_eval_cases(collection_id, None)
    return case_list(find_collection(knowledge, collection_id), knowledge)


@router.get("/collections/{collection_id}/evals")
def list_runs(collection_id: int, evals: Evals) -> list[RunSummary]:
    return [
        RunSummary(
            id=run["id"], created_at=run["created_at"], total=run["total"], done=len(run["results"]),
            passed=sum(r["passed"] for r in run["results"]), points=sum(map(points, run["results"])),
            system_prompt=run["system_prompt"], setup=run["setup"] or {},
            active=run.get("active", False) and len(run["results"]) < run["total"],
        )
        for run in evals.list_runs(collection_id)
    ]


class FullRun(Score):
    id: int
    created_at: datetime
    results: list[Result]


@router.get("/collections/{collection_id}/eval-results")
def eval_results(collection_id: int, evals: Evals) -> list[FullRun]:
    """Every full run with its cases, oldest first. One query, for the public results page."""
    full = [
        run for run in evals.list_runs(collection_id)
        if run["setup"].get("mode") == "full" and counts(run) and len(run["results"]) == run["total"] > 0
    ][:8]
    return [
        FullRun(
            id=run["id"], created_at=run["created_at"], total=run["total"],
            passed=sum(r["passed"] for r in run["results"]),
            results=[{**r, "answer": ""} for r in run["results"]],  # the page doesn't show answers
        )
        for run in reversed(full)
    ]


@router.get("/evals/{run_id}")
def get_run(run_id: int, knowledge: Knowledge, evals: Evals) -> EvalRun:
    run = evals.get(run_id)
    if not run:
        raise HTTPException(404, "Eval run not found.")
    return view(run, knowledge, evals)


# Running evals spends the free quota and can change what gets saved, so it is the admin's
@router.post("/collections/{collection_id}/evals", status_code=201, dependencies=[Depends(require_admin)])
def start_eval(
    collection_id: int,
    start: EvalStart,
    knowledge: Knowledge,
    evals: Evals,
    settings: Config,
    reranker: Annotated[Reranker, Depends(get_reranker)],
) -> EvalRun:
    if not settings.gemini_api_key:
        raise HTTPException(400, "Evals need a Gemini API key to search documents.")
    name, model = "none", "none"
    if start.mode == "full":
        name = start.provider or settings.default_llm_provider
        if name not in available_providers(settings):
            raise HTTPException(400, f"Evals use {name}, which has no API key.")
        model = start.model or getattr(settings, f"{name}_model")
        found = find_model(name, model)
        if start.model and (found is None or found.blocked):
            raise HTTPException(400, "That model can't be used.")
    collection = find_collection(knowledge, collection_id)
    questions = cases_for(collection)
    if not questions:
        raise HTTPException(400, "This project has no test questions yet, so its prompt can't be changed.")
    if not collection["documents"] or knowledge.unready(collection_id):
        raise HTTPException(400, "Every document must be ready before running evals.")
    seen = fingerprint(collection_id, questions, knowledge)
    chosen = questions[: start.limit]
    made_with = setup(
        name, model, reranker if start.rerank else Reranker("", ""), mode=start.mode,
        counts=start.mode == "full" and start.rerank and len(chosen) == len(questions),
    )
    run = evals.create(collection_id, start.system_prompt, chosen, seen, made_with)
    evals.touch(run["id"])
    return view(run, knowledge, evals)


@router.post("/evals/{run_id}/next", dependencies=[Depends(require_admin)])
def next_question(
    run_id: int,
    knowledge: Knowledge,
    evals: Evals,
    embedder: Annotated[GeminiEmbedder, Depends(get_embedder)],
    reranker: Annotated[Reranker, Depends(get_reranker)],
    make_provider: Annotated[Callable[[ProviderName, str], Provider], Depends(get_provider_factory)],
) -> EvalRun:
    run = evals.get(run_id)
    if not run:
        raise HTTPException(404, "Eval run not found.")
    position = len(run["results"])
    if position < len(run["questions"]):
        if not is_current(run, knowledge):
            raise HTTPException(409, "Documents or test questions changed. Run the evals again.")
        made_with = run["setup"]
        case = run["questions"][position]
        evals.touch(run_id)  # also while waiting out a limit, which calls this again
        if made_with.get("reranker") == "off":
            reranker = Reranker("", "")
        try:
            if made_with.get("mode") == "search":
                result = search_question(case, run["collection_id"], knowledge, embedder, reranker)
            else:
                name, model = made_with["answer_model"].split("/", 1)  # model ids can contain "/"
                result = run_question(
                    case, run["collection_id"], run["system_prompt"],
                    knowledge, embedder, reranker, make_provider(name, model),
                )
        except RateLimited as error:
            logger.warning("%s", error)
            raise HTTPException(429, f"{limited_service(error)} limit reached. It will continue shortly.")
        except ProviderError as error:
            logger.warning("%s", error)
            raise HTTPException(502, "The model failed. Try running the evals again.")
        evals.add_result(run_id, position, result)
        run = evals.get(run_id)
    return view(run, knowledge, evals)
