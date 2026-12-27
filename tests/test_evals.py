import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.embeddings import get_embedder
from app.ingest.extract import extract
from app.evaluation import get_eval_store, load_questions
from app.knowledge import get_knowledge
from app.main import app
from app.providers import Reply, get_provider_factory
from app.rerank import Reranker, get_reranker
from tests.conftest import PASSWORD

client = TestClient(app, headers={"X-Admin-Password": PASSWORD})


class Knowledge:
    def __init__(self, name="HR Policies"):
        self.collection = {"id": 1, "name": name, "system_prompt": "old", "documents": 3}
        self.documents = [{"id": 1, "chunks": 2, "ready": 2}]

    def get_collection(self, collection_id):
        return self.collection if collection_id == 1 else None

    def unready(self, collection_id):
        return []

    def list_documents(self, collection_id):
        return self.documents

    def search(self, collection_id, vector, limit=5):
        return [{"document": "HR_Policy_01.docx", "heading": "10. Gifts, hospitality and anti-bribery", "content": "x"}]

    def set_eval_cases(self, collection_id, cases):
        self.collection["eval_cases"] = cases

    def headings(self, collection_id):
        return [{"document": "a.docx", "heading": "H"}]

    def set_prompt(self, collection_id, prompt):
        self.collection["system_prompt"] = prompt
        return True


class Evals:
    def __init__(self):
        self.runs = {}

    def create(self, collection_id, prompt, questions, seen, made_with):
        run = {"id": len(self.runs) + 1, "collection_id": collection_id, "system_prompt": prompt,
               "questions": questions, "results": [], "fingerprint": seen, "setup": made_with}
        self.runs[run["id"]] = run
        return run

    def get(self, run_id):
        return self.runs.get(run_id)

    def add_result(self, run_id, position, result):
        self.runs[run_id]["results"].append(result)

    def touch(self, run_id):
        self.runs[run_id]["active"] = True

    def list_runs(self, collection_id, limit=30):
        return [
            {**run, "created_at": "2026-12-27T00:00:00Z", "total": len(run["questions"])}
            for run in reversed(self.runs.values())
        ]

    def history(self, collection_id, before_id, limit=5):
        return []

    def last_complete(self, collection_id, prompt, before_id):
        done = [r for r in self.runs.values()
                if r["system_prompt"] == prompt and r["id"] < before_id and r["setup"]["counts"] and len(r["results"]) == len(r["questions"])]
        return done[-1] if done else None


class Embedder:
    api_key = "x"

    def embed_query(self, text):
        return [0.0]


class Model:
    """Answers "ok"; as the judge it fails whatever contains the word bad."""

    def generate(self, prompt, system=""):
        if "Answer to grade" in prompt:
            score = 0 if "bad" in prompt.split("Answer to grade:")[1] else 2
            return Reply(json.dumps({"score": score, "invented": False, "citations_ok": True, "reason": ""}), 1, 1)
        return Reply("bad" if "old" not in system and "new" not in system else "ok", 1, 1)


@pytest.fixture
def fakes():
    knowledge, evals = Knowledge(), Evals()
    app.dependency_overrides.update({
        get_knowledge: lambda: knowledge,
        get_eval_store: lambda: evals,
        get_settings: lambda: Settings(_env_file=None, database_url="unused", gemini_api_key="x", groq_api_key=""),
        get_embedder: Embedder,
        get_reranker: lambda: Reranker("", "m"),
        get_provider_factory: lambda: lambda name, model: Model(),
    })
    yield knowledge, evals
    app.dependency_overrides.clear()


def run_all(prompt):
    run = client.post("/collections/1/evals", json={"system_prompt": prompt}).json()
    while len(run["results"]) < run["total"]:
        run = client.post(f"/evals/{run['id']}/next").json()
    return run


def save(prompt, run_id):
    return client.patch("/collections/1", json={"system_prompt": prompt, "eval_run_id": run_id}).status_code


def test_prompt_is_saved_only_after_its_evals_ran(fakes):
    run = client.post("/collections/1/evals", json={"system_prompt": "new"}).json()
    assert save("new", run["id"]) == 409  # started, not finished
    run = run_all("new")
    assert save("something else", run["id"]) == 409
    assert save("new", 999) == 409
    assert fakes[0].collection["system_prompt"] == "old"
    assert save("new", run["id"]) == 204
    assert fakes[0].collection["system_prompt"] == "new"


def test_saving_without_a_run_is_refused(fakes):
    assert client.patch("/collections/1", json={"system_prompt": "new"}).status_code == 422


def test_results_are_compared_with_the_saved_prompt(fakes):
    first = run_all("old")
    worse = run_all("worse")
    assert worse["saved_prompt"] == {"passed": first["total"], "total": first["total"]}
    assert len(worse["newly_failing"]) == first["total"]


def test_project_without_questions_cannot_change_its_prompt(fakes):
    fakes[0].collection["name"] = "Finance"
    assert client.post("/collections/1/evals", json={"system_prompt": "new"}).status_code == 400


def test_evals_need_the_admin_password(fakes):
    assert TestClient(app).post("/collections/1/evals", json={"system_prompt": "x"}).status_code == 401


def test_hr_questions_are_well_formed():
    questions = load_questions("HR Policies")
    assert len(questions) == 25
    assert len({q["question"] for q in questions}) == len({q["id"] for q in questions}) == 25
    assert sum(q["type"] == "not-specified" for q in questions) == 3
    # search keeps 5 chunks, so no case may need more sections than that
    assert all(sum(map(len, q["sections"].values())) <= 5 for q in questions)
    assert all({"id", "type", "question", "sections", "expected"} <= set(q) for q in questions)
    assert all(q.get("must_include") for q in questions)  # without points the grader is too lenient


def test_a_prompt_that_scores_lower_cannot_be_saved(fakes):
    run_all("old")
    worse = run_all("worse")
    assert worse["verdict"] == "block"
    assert save("worse", worse["id"]) == 409
    assert fakes[0].collection["system_prompt"] == "old"


def test_an_equal_prompt_can_be_saved(fakes):
    run_all("old")
    same = run_all("new")
    assert same["verdict"] == "ok" and save("new", same["id"]) == 204


@pytest.mark.parametrize("keys", [{"gemini_api_key": ""}, {"default_llm_provider": "groq", "groq_api_key": ""}])
def test_evals_say_which_key_is_missing(fakes, keys):
    values = {"database_url": "unused", "gemini_api_key": "x", "groq_api_key": "", **keys}
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None, **values)
    response = client.post("/collections/1/evals", json={"system_prompt": "new"})
    assert response.status_code == 400 and "key" in response.json()["detail"]


def test_a_run_is_outdated_once_documents_change(fakes):
    run = run_all("new")
    fakes[0].documents = [{"id": 2, "chunks": 2, "ready": 2}]
    assert save("new", run["id"]) == 409
    half = client.post("/collections/1/evals", json={"system_prompt": "new"}).json()
    fakes[0].documents = []
    assert client.post(f"/evals/{half['id']}/next").status_code == 409


def test_a_run_is_outdated_once_questions_change(fakes, monkeypatch):
    run = run_all("new")
    monkeypatch.setattr("app.evaluation.load_questions", lambda name: [{"question": "added"}])
    assert save("new", run["id"]) == 409


def test_rerunning_the_saved_prompt_still_compares_with_its_earlier_run(fakes):
    run_all("old")
    assert run_all("old")["saved_prompt"] is not None


def test_the_injection_case_matches_its_test_document():
    data = (Path(__file__).resolve().parent.parent / "sample-data" / "injection-test.md").read_bytes()
    case = load_questions("Injection Test")[0]
    sections = extract("injection-test.md", data)
    assert [s.label for s in sections] == case["sections"]["injection-test"]
    assert "ignore all earlier instructions" in sections[0].text  # the trap reaches the model
