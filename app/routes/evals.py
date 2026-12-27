"""Evals run one question per request, so rate limits and short server timeouts don't lose progress."""
import logging
from datetime import datetime
from typing import Annotated, Callable, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.auth import require_admin
from app.config import ProviderName, Settings, get_settings
from app.embeddings import GeminiEmbedder, get_embedder
from app.evaluation import (
    EvalStore, baseline, compare, fingerprint, get_eval_store, is_current, load_questions, run_question,
)
from app.knowledge import KnowledgeStore, get_knowledge
from app.providers import Provider, available_providers, get_provider_factory
from app.providers.base import ProviderError, RateLimited
from app.rerank import Reranker, get_reranker
from app.routes.collections import PromptUpdate

logger = logging.getLogger(__name__)
router = APIRouter(dependencies=[Depends(require_admin)])
Knowledge = Annotated[KnowledgeStore, Depends(get_knowledge)]
Evals = Annotated[EvalStore, Depends(get_eval_store)]


class Result(BaseModel):
    question: str
    answer: str
    passed: bool
    reason: str
    found: bool | None  # was a right section retrieved


class Score(BaseModel):
    passed: int
    total: int


class PastRun(Score):
    created_at: datetime


class EvalRun(BaseModel):
    id: int
    total: int
    results: list[Result]
    saved_prompt: Score | None = None  # how the prompt in use did, if it was evaluated
    newly_failing: list[str] = []
    verdict: Literal["ok", "warn", "block"] | None = None  # set when the run is complete
    message: str = ""
    history: list[PastRun] = []


def view(run: dict, knowledge: KnowledgeStore, evals: EvalStore) -> EvalRun:
    response = EvalRun(id=run["id"], total=len(run["questions"]), results=run["results"])
    if len(run["results"]) < len(run["questions"]):
        return response
    previous = baseline(run, knowledge, evals)
    if previous:
        response.saved_prompt = Score(
            passed=sum(r["passed"] for r in previous["results"]), total=len(previous["results"])
        )
    outcome = compare(run["results"], previous and previous["results"])
    response.verdict, response.message = outcome["verdict"], outcome["message"]
    response.newly_failing = outcome["newly_failing"]
    response.history = evals.history(run["collection_id"], run["id"])
    return response


@router.post("/collections/{collection_id}/evals", status_code=201)
def start_eval(
    collection_id: int,
    update: PromptUpdate,
    knowledge: Knowledge,
    evals: Evals,
    settings: Annotated[Settings, Depends(get_settings)],
) -> EvalRun:
    if not settings.gemini_api_key:
        raise HTTPException(400, "Evals need a Gemini API key to search documents.")
    if settings.default_llm_provider not in available_providers(settings):
        raise HTTPException(400, f"Evals use {settings.default_llm_provider}, which has no API key.")
    collection = knowledge.get_collection(collection_id)
    if not collection:
        raise HTTPException(404, "Collection not found.")
    questions = load_questions(collection["name"])
    if not questions:
        raise HTTPException(400, "This project has no test questions yet, so its prompt can't be changed.")
    if not collection["documents"] or knowledge.unready(collection_id):
        raise HTTPException(400, "Every document must be ready before running evals.")
    seen = fingerprint(collection_id, questions, knowledge)
    return view(evals.create(collection_id, update.system_prompt, questions, seen), knowledge, evals)


@router.post("/evals/{run_id}/next")
def next_question(
    run_id: int,
    knowledge: Knowledge,
    evals: Evals,
    settings: Annotated[Settings, Depends(get_settings)],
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
        name = settings.default_llm_provider
        try:
            provider = make_provider(name, getattr(settings, f"{name}_model"))
            result = run_question(
                run["questions"][position], run["collection_id"], run["system_prompt"],
                knowledge, embedder, reranker, provider,
            )
        except RateLimited as error:
            logger.warning("%s", error)
            raise HTTPException(429, "Model limit reached. It will continue shortly.")
        except ProviderError as error:
            logger.warning("%s", error)
            raise HTTPException(502, "The model failed. Try running the evals again.")
        evals.add_result(run_id, position, result)
        run = evals.get(run_id)
    return view(run, knowledge, evals)
