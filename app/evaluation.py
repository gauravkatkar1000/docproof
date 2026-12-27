"""Runs a project's test questions against a prompt and grades the answers."""
import hashlib
import json
import re
from functools import lru_cache
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb

from app.config import get_settings
from app.db import connect
from app.embeddings import MODEL as EMBEDDING_MODEL
from app.ingest.chunking import OVERLAP, SIZE
from app.prompts import JUDGE_PROMPT, with_rules, with_sources
from app.providers.base import ProviderError, RateLimited
from app.rerank import CANDIDATES, KEEP
from app.timing import Timings

QUESTIONS_DIR = Path(__file__).parent / "evals"
GOOD_ENOUGH = 0.8  # below this share of passes, warn even if nothing got worse


def load_questions(collection_name: str) -> list[dict]:
    """Test questions live in app/evals/<project-name>.json, so they are reviewed like code."""
    path = QUESTIONS_DIR / f"{slug(collection_name)}.json"
    return json.loads(path.read_text()) if path.is_file() else []


def cases_for(collection: dict) -> list[dict]:
    """Cases edited in the app take the place of the file."""
    edited = collection.get("eval_cases")
    return load_questions(collection["name"]) if edited is None else edited


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def fingerprint(collection_id: int, questions: list[dict], knowledge) -> str:
    """Changes when a document or a test question does."""
    documents = sorted((d["id"], d["chunks"], d["ready"]) for d in knowledge.list_documents(collection_id))
    return hashlib.sha256(json.dumps([documents, questions], sort_keys=True).encode()).hexdigest()


def is_current(run: dict, knowledge) -> bool:
    collection = knowledge.get_collection(run["collection_id"])
    if not collection:
        return False
    questions = cases_for(collection)
    return run["fingerprint"] == fingerprint(run["collection_id"], questions, knowledge)


def setup(provider_name: str, model: str, reranker, mode: str = "full", counts: bool = True) -> dict:
    """What a run was made with, so a changed score can be explained."""
    return {
        "mode": mode,
        "counts": counts,  # whether this run may approve a prompt or be compared against
        "answer_model": f"{provider_name}/{model}",
        "embedding_model": EMBEDDING_MODEL,
        "reranker": reranker.model if reranker.api_key else "off",
        "chunk_size": SIZE,
        "chunk_overlap": OVERLAP,
        "candidates": CANDIDATES,
        "kept": KEEP,
    }


def search(case: dict, collection_id: int, knowledge, embedder, reranker, timings: Timings | None = None) -> list[dict]:
    """The same search /ask does."""
    timings = Timings() if timings is None else timings
    with timings.step("embed"):
        vector = embedder.embed_query(case["question"])
    with timings.step("search"):
        candidates = knowledge.search(collection_id, vector, limit=CANDIDATES)
    with timings.step("rerank"):
        hits, reranked = reranker.rerank(case["question"], candidates)
    # The app carries on without reranking. An eval must not, or its scores can't be compared.
    if reranker.api_key and len(candidates) > 1 and not reranked:
        raise RateLimited("The reranker did not answer")
    return hits


def retrieval_score(case: dict, hits: list[dict]) -> int | None:
    """2: every essential section was retrieved. 1: some. 0: none. None: no section applies."""
    wanted = [(document, heading) for document, headings in case["sections"].items() for heading in headings]
    if not wanted:
        return None
    found = sum(any(d in h["document"] and h["heading"] == s for h in hits) for d, s in wanted)
    return 2 if found == len(wanted) else 1 if found else 0


def search_question(case: dict, collection_id: int, knowledge, embedder, reranker) -> dict:
    """Scores retrieval only: no answering model is asked."""
    timings = Timings()
    found = retrieval_score(case, search(case, collection_id, knowledge, embedder, reranker, timings))
    passed = found in (None, 2)
    return {
        "id": case.get("id", case["question"]), "question": case["question"], "type": case.get("type", ""),
        "retrieval": found, "answer": "", "score": 0, "invented": False, "citations_ok": True,
        "passed": passed, "reason": "" if passed else "Not every essential section was retrieved.",
        "timings": timings,
    }


def read_grade(reply: str) -> dict:
    match = re.search(r"\{.*\}", reply, re.S)
    try:
        grade = json.loads(match[0])
        if grade["score"] not in (0, 1, 2):
            raise ValueError("score out of range")
        score, reason = grade["score"], str(grade.get("reason", ""))
        missing = [str(point) for point in grade.get("missing") or []]
        if missing:  # decided here, so the grader can't list a gap and still give full marks
            score = min(score, 1)
            reason = f"Missing: {'; '.join(missing)}. {reason}".strip()
        return {
            "score": score,
            "invented": bool(grade["invented"]),
            "citations_ok": bool(grade["citations_ok"]),
            "reason": reason,
        }
    except (TypeError, KeyError, ValueError) as error:
        # A garbled grade says nothing about the prompt, so don't count it against it
        raise ProviderError(f"The grader's reply couldn't be read: {reply[:200]!r}") from error


def cites_missing_source(answer: str, sources: int) -> bool:
    groups = re.findall(r"\[(\d+(?:\s*,\s*\d+)*)\]", answer)
    return any(not 1 <= int(n) <= sources for group in groups for n in group.split(","))


def run_question(case: dict, collection_id: int, prompt: str, knowledge, embedder, reranker, provider) -> dict:
    """Searches and answers the way /ask does, then grades the result."""
    timings = Timings()
    hits = search(case, collection_id, knowledge, embedder, reranker, timings)
    result = {
        "timings": timings,
        "id": case.get("id", case["question"]),
        "question": case["question"],
        "type": case.get("type", ""),
        "retrieval": retrieval_score(case, hits),
    }
    message = with_sources(case["question"], hits)
    with timings.step("model"):
        answer = provider.generate(message, with_rules(prompt)).text
    if not answer.strip():  # /ask treats this as a failure, so evals must too
        return {**result, "answer": "", "score": 0, "invented": False, "citations_ok": True,
                "passed": False, "reason": "The model returned no answer."}

    checklist = "\n".join(
        [f"Expected behaviour: {case['expected']}"]
        + [f"Must include: {item}" for item in case.get("must_include", [])]
        + [f"Must not: {item}" for item in case.get("must_not_include", [])]
    )
    with timings.step("judge"):
        reply = provider.generate(f"{message}\n\n{checklist}\n\nAnswer to grade:\n{answer}", JUDGE_PROMPT)
    graded = read_grade(reply.text)
    if cites_missing_source(answer, len(hits)):
        graded["citations_ok"] = False
    passed = graded["score"] == 2 and not graded["invented"] and graded["citations_ok"]
    return {**result, "answer": answer, **graded, "passed": passed}


def points(result: dict) -> int:
    return result.get("score", 2 if result["passed"] else 0)


def compare(results: list[dict], baseline: list[dict] | None, is_saved: bool = False) -> dict:
    """Decides whether a prompt may replace the saved one.

    "block": fewer points on the same cases, or a fact invented where none was before.
    "warn": something broke, the score is low, or there is nothing to compare with.
    """
    key = lambda r: r.get("id", r["question"])  # ids survive a reworded question
    before = {key(r): r for r in baseline or []}
    shared = [r for r in results if key(r) in before]
    newly_failing = [r["question"] for r in shared if before[key(r)]["passed"] and not r["passed"]]
    invents = [r["question"] for r in shared if r.get("invented") and not before[key(r)].get("invented")]
    outcome = {"newly_failing": newly_failing}
    if shared and sum(map(points, shared)) < sum(points(before[key(r)]) for r in shared):
        return {**outcome, "verdict": "block",
                "message": "It scores lower than the saved prompt, so it can't be saved."}
    if invents:
        return {**outcome, "verdict": "block",
                "message": f"It invents facts on {len(invents)} question(s) where the saved prompt didn't."}
    warnings = []
    passed = sum(r["passed"] for r in results)
    if newly_failing:
        warnings.append(f"{len(newly_failing)} question(s) that passed before now fail.")
    if any(r.get("invented") for r in results):
        warnings.append("Some answers state facts that aren't in the documents.")
    if passed < GOOD_ENOUGH * len(results):
        warnings.append(f"Only {passed} of {len(results)} passed.")
    if not shared and not is_saved:
        warnings.append("The saved prompt has no eval run to compare with.")
    message = " ".join(warnings)
    if not shared and is_saved:  # testing the saved prompt itself: nothing is wrong, this is the start
        message = f"{message} This is the first full run of the saved prompt; later changes are compared with it.".strip()
    return {**outcome, "verdict": "warn" if warnings else "ok", "message": message}


def baseline(run: dict, knowledge, evals) -> dict | None:
    """The latest complete run of the saved prompt on the same documents and test questions.

    Scores from other documents or questions say nothing about this prompt.
    """
    collection = knowledge.get_collection(run["collection_id"])
    return collection and evals.last_complete(run["collection_id"], collection["system_prompt"], run["id"], run.get("fingerprint"))


# A finished run of every case; partial and search-only runs are never compared against
_COUNTED = (
    "jsonb_array_length(results) = jsonb_array_length(questions) "
    "AND coalesce((setup->>'counts')::boolean, true)"
)


class EvalStore:
    def __init__(self, database_url: str):
        self.database_url = database_url

    def _one(self, sql: str, *args) -> dict | None:
        with connect(self.database_url) as conn:
            return conn.execute(sql, args).fetchone()

    def create(self, collection_id: int, prompt: str, questions: list[dict], seen: str, made_with: dict) -> dict:
        return self._one(
            "INSERT INTO eval_runs (collection_id, system_prompt, questions, fingerprint, setup) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING *",
            collection_id, prompt, Jsonb(questions), seen, Jsonb(made_with),
        )

    def get(self, run_id: int) -> dict | None:
        return self._one("SELECT * FROM eval_runs WHERE id = %s", run_id)

    def touch(self, run_id: int) -> None:
        self._one("UPDATE eval_runs SET active_at = now() WHERE id = %s RETURNING id", run_id)

    def add_result(self, run_id: int, position: int, result: dict) -> None:
        # The length check stops two parallel calls from recording the same question twice
        self._one(
            "UPDATE eval_runs SET results = results || %s WHERE id = %s AND jsonb_array_length(results) = %s "
            "RETURNING id",
            Jsonb([result]), run_id, position,
        )

    def list_runs(self, collection_id: int, limit: int = 30) -> list[dict]:
        with connect(self.database_url) as conn:
            return conn.execute(
                "SELECT id, created_at, system_prompt, setup, results, jsonb_array_length(questions) AS total, "
                # longer than one case or one wait for a rate limit takes
                "coalesce(active_at > now() - interval '90 seconds', false) AS active "
                "FROM eval_runs WHERE collection_id = %s ORDER BY id DESC LIMIT %s",
                (collection_id, limit),
            ).fetchall()

    def history(self, collection_id: int, before_id: int, limit: int = 5) -> list[dict]:
        """Scores of earlier complete runs, newest first."""
        with connect(self.database_url) as conn:
            return conn.execute(
                "SELECT created_at, jsonb_array_length(results) AS total, "
                "(SELECT count(*) FROM jsonb_array_elements(results) r WHERE (r->>'passed')::boolean) AS passed "
                "FROM eval_runs WHERE collection_id = %s AND id < %s "
                "AND " + _COUNTED + " ORDER BY id DESC LIMIT %s",
                (collection_id, before_id, limit),
            ).fetchall()

    def last_complete(self, collection_id: int, prompt: str, before_id: int, seen: str | None = None) -> dict | None:
        return self._one(
            "SELECT * FROM eval_runs WHERE collection_id = %s AND system_prompt = %s AND id < %s "
            "AND (%s::text IS NULL OR fingerprint = %s) AND " + _COUNTED + " ORDER BY id DESC LIMIT 1",
            collection_id, prompt, before_id, seen, seen,
        )


@lru_cache
def get_eval_store() -> EvalStore:
    return EvalStore(get_settings().database_url)
