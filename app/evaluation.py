"""Runs a project's test questions against a prompt and grades the answers."""
import hashlib
import json
import re
from functools import lru_cache
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.config import get_settings
from app.prompts import JUDGE_PROMPT, with_rules, with_sources
from app.rerank import CANDIDATES

QUESTIONS_DIR = Path(__file__).parent / "evals"


def load_questions(collection_name: str) -> list[dict]:
    """Test questions live in app/evals/<project-name>.json, so they are reviewed like code."""
    path = QUESTIONS_DIR / f"{slug(collection_name)}.json"
    return json.loads(path.read_text()) if path.is_file() else []


def fingerprint(collection_id: int, questions: list[dict], knowledge) -> str:
    """Changes when a document or a test question does."""
    documents = sorted((d["id"], d["chunks"], d["ready"]) for d in knowledge.list_documents(collection_id))
    return hashlib.sha256(json.dumps([documents, questions], sort_keys=True).encode()).hexdigest()


def is_current(run: dict, knowledge) -> bool:
    collection = knowledge.get_collection(run["collection_id"])
    if not collection:
        return False
    questions = load_questions(collection["name"])
    return run["fingerprint"] == fingerprint(run["collection_id"], questions, knowledge)


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


GOOD_ENOUGH = 0.8  # below this share of passes, warn even if nothing got worse


def compare(results: list[dict], baseline: list[dict] | None) -> dict:
    """Decides whether a prompt may replace the saved one.

    "block": passes fewer of the same questions than the saved prompt.
    "warn": something broke, the score is low, or there is nothing to compare with.
    """
    passed = sum(r["passed"] for r in results)
    before = {r["question"]: r["passed"] for r in baseline or []}
    shared = [r for r in results if r["question"] in before]
    newly_failing = [r["question"] for r in shared if before[r["question"]] and not r["passed"]]
    warnings = []
    if shared and sum(r["passed"] for r in shared) < sum(before[r["question"]] for r in shared):
        return {"verdict": "block", "newly_failing": newly_failing,
                "message": "It passes fewer questions than the saved prompt, so it can't be saved."}
    if newly_failing:
        warnings.append(f"{len(newly_failing)} question(s) that passed before now fail.")
    if passed < GOOD_ENOUGH * len(results):
        warnings.append(f"Only {passed} of {len(results)} passed.")
    if not shared:
        warnings.append("The saved prompt has no eval run to compare with.")
    return {"verdict": "warn" if warnings else "ok", "newly_failing": newly_failing, "message": " ".join(warnings)}


def baseline(run: dict, knowledge, evals) -> dict | None:
    """The latest complete run of the prompt that is saved now."""
    collection = knowledge.get_collection(run["collection_id"])
    return collection and evals.last_complete(run["collection_id"], collection["system_prompt"], run["id"])


def run_question(case: dict, collection_id: int, prompt: str, knowledge, embedder, reranker, provider) -> dict:
    """Searches and answers the way /ask does, then grades the result."""
    hits = knowledge.search(collection_id, embedder.embed_query(case["question"]), limit=CANDIDATES)
    hits, _ = reranker.rerank(case["question"], hits)
    found = None  # not every question has a right section
    if case["sections"]:
        found = any(case["document"] in h["document"] and h["heading"] in case["sections"] for h in hits)

    message = with_sources(case["question"], hits)
    answer = provider.generate(message, with_rules(prompt)).text
    if not answer.strip():  # /ask treats this as a failure, so evals must too
        return {"question": case["question"], "answer": "", "passed": False,
                "reason": "The model returned no answer.", "found": found}
    verdict = provider.generate(
        f"{message}\n\nExpected behaviour: {case['expected']}\n\nAnswer to grade:\n{answer}", JUDGE_PROMPT
    ).text.strip()
    graded = re.match(r"\W*(?:verdict\W+)?(pass|fail)\b[\W_]*(.*)", verdict, re.I | re.S)
    passed = bool(graded) and graded[1].lower() == "pass"
    return {
        "question": case["question"],
        "answer": answer,
        "passed": passed,
        "reason": "" if passed else (graded and graded[2].strip()) or verdict,
        "found": found,
    }


class EvalStore:
    def __init__(self, database_url: str):
        self.database_url = database_url

    def _one(self, sql: str, *args) -> dict | None:
        with psycopg.connect(self.database_url, row_factory=dict_row, connect_timeout=10) as conn:
            return conn.execute(sql, args).fetchone()

    def create(self, collection_id: int, prompt: str, questions: list[dict], seen: str) -> dict:
        return self._one(
            "INSERT INTO eval_runs (collection_id, system_prompt, questions, fingerprint) "
            "VALUES (%s, %s, %s, %s) RETURNING *",
            collection_id, prompt, Jsonb(questions), seen,
        )

    def get(self, run_id: int) -> dict | None:
        return self._one("SELECT * FROM eval_runs WHERE id = %s", run_id)

    def add_result(self, run_id: int, position: int, result: dict) -> None:
        # The length check stops two parallel calls from recording the same question twice
        self._one(
            "UPDATE eval_runs SET results = results || %s WHERE id = %s AND jsonb_array_length(results) = %s "
            "RETURNING id",
            Jsonb([result]), run_id, position,
        )

    def history(self, collection_id: int, before_id: int, limit: int = 5) -> list[dict]:
        """Scores of earlier complete runs, newest first."""
        with psycopg.connect(self.database_url, row_factory=dict_row, connect_timeout=10) as conn:
            return conn.execute(
                "SELECT created_at, jsonb_array_length(results) AS total, "
                "(SELECT count(*) FROM jsonb_array_elements(results) r WHERE (r->>'passed')::boolean) AS passed "
                "FROM eval_runs WHERE collection_id = %s AND id < %s "
                "AND jsonb_array_length(results) = jsonb_array_length(questions) ORDER BY id DESC LIMIT %s",
                (collection_id, before_id, limit),
            ).fetchall()

    def last_complete(self, collection_id: int, prompt: str, before_id: int) -> dict | None:
        return self._one(
            "SELECT * FROM eval_runs WHERE collection_id = %s AND system_prompt = %s AND id < %s "
            "AND jsonb_array_length(results) = jsonb_array_length(questions) ORDER BY id DESC LIMIT 1",
            collection_id, prompt, before_id,
        )


@lru_cache
def get_eval_store() -> EvalStore:
    return EvalStore(get_settings().database_url)
