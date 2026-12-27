"""What the Evals screen calls: test cases, past runs, and runs with options."""
import pytest
from fastapi.testclient import TestClient

from app.auth import is_admin
from app.evaluation import load_questions
from app.knowledge import get_knowledge
from app.evaluation import get_eval_store
from app.main import app
from app.providers.base import RateLimited
from app.routes.evals import limited_service
from tests.conftest import PASSWORD
from tests.test_evals import Knowledge, fakes, save  # noqa: F401  (fakes is a fixture)

client = TestClient(app, headers={"X-Admin-Password": PASSWORD})
CASE = {"id": "E01", "question": "q?", "expected": "e"}


def start(**options):
    return client.post("/collections/1/evals", json={"system_prompt": "new", **options})


def finish(run):
    while len(run["results"]) < run["total"]:
        run = client.post(f"/evals/{run['id']}/next").json()
    return run


def test_cases_come_from_the_file_until_edited(fakes):
    body = client.get("/collections/1/eval-cases").json()
    assert body["source"] == "file" and len(body["cases"]) == 30
    assert body["headings"] == [{"document": "a.docx", "heading": "H"}]
    saved = client.put("/collections/1/eval-cases", json={"cases": [CASE]}).json()
    assert saved["source"] == "project" and [c["id"] for c in saved["cases"]] == ["E01"]
    assert start().json()["total"] == 1  # runs use the edited cases
    reset = client.delete("/collections/1/eval-cases").json()
    assert reset["source"] == "file" and len(reset["cases"]) == 30


def test_removing_every_case_is_not_the_same_as_reset(fakes):
    assert client.put("/collections/1/eval-cases", json={"cases": []}).json()["source"] == "project"
    assert start().status_code == 400


@pytest.mark.parametrize(
    "cases, status",
    [
        ([CASE, CASE], 400),
        ([{**CASE, "question": "  "}], 422),
        ([{**CASE, "expected": ""}], 422),
        ([{**CASE, "id": f"E{n}"} for n in range(61)], 422),
    ],
)
def test_bad_cases_are_refused(fakes, cases, status):
    assert client.put("/collections/1/eval-cases", json={"cases": cases}).status_code == status


def test_reset_needs_a_file_and_unknown_projects_are_missing(fakes):
    assert client.get("/collections/9/eval-cases").status_code == 404
    fakes[0].collection["name"] = "Finance"
    assert client.get("/collections/1/eval-cases").json()["source"] == "none"
    assert client.delete("/collections/1/eval-cases").status_code == 400


def test_a_new_project_can_get_cases_and_run_them(fakes):
    fakes[0].collection["name"] = "Finance"
    client.put("/collections/1/eval-cases", json={"cases": [CASE]})
    assert finish(start().json())["verdict"] is not None


@pytest.mark.parametrize("options", [{"limit": 2}, {"rerank": False}, {"mode": "search"}])
def test_trial_runs_give_no_verdict_and_cannot_approve_a_prompt(fakes, options):
    run = finish(start(**options).json())
    assert run["verdict"] is None and run["setup"]["counts"] is False
    assert save("new", run["id"]) == 409


def test_search_only_asks_no_model(fakes):
    from app.providers import get_provider_factory

    app.dependency_overrides[get_provider_factory] = lambda: lambda *a: pytest.fail("no model should be built")
    run = finish(start(mode="search", limit=3).json())
    assert run["total"] == 3 and all(r["answer"] == "" for r in run["results"])
    assert run["setup"]["answer_model"] == "none/none"


@pytest.mark.parametrize(
    "options, status",
    [
        ({"model": "nope"}, 400),
        ({"provider": "groq"}, 400),  # no key
        ({"limit": 0}, 422),
        ({"mode": "other"}, 422),
    ],
)
def test_bad_run_options(fakes, options, status):
    assert start(**options).status_code == status


def test_past_runs_are_listed_and_can_be_opened(fakes):
    first = finish(start(limit=2).json())
    half = start().json()
    fakes[1].runs[half["id"]]["active"] = False  # nobody is running it
    app.dependency_overrides[is_admin] = lambda: False
    assert [r["id"] for r in client.get("/collections/1/evals").json()] == [first["id"]]  # not the stopped one
    app.dependency_overrides[is_admin] = lambda: True
    listed = client.get("/collections/1/evals").json()
    assert [(r["id"], r["done"], r["total"]) for r in listed] == [(half["id"], 0, 30), (first["id"], 2, 2)]
    assert listed[1]["points"] == 2 * listed[1]["passed"]
    assert client.get(f"/evals/{first['id']}").json()["system_prompt"] == "new"
    assert client.get("/evals/999").status_code == 404


@pytest.mark.parametrize(
    "message, service",
    [
        ("The reranker did not answer", "Cohere rerank"),
        ("Embedding 429: quota", "Gemini embedding"),
        ("Gemini 429: quota", "Gemini answer model"),
        ("Groq 429: limit reached", "Groq"),
        ("something else", "Model"),
    ],
)
def test_a_limit_message_names_the_service(message, service):
    assert limited_service(RateLimited(message)) == service


@pytest.mark.parametrize("mode, steps", [("search", {"embed", "search", "rerank"}), ("full", {"embed", "search", "rerank", "model", "judge"})])
def test_each_case_records_how_long_its_steps_took(fakes, mode, steps):
    run = finish(start(mode=mode, limit=1).json())
    assert set(run["results"][0]["timings"]) == steps


def test_results_are_full_runs_only_oldest_first_without_answers():
    result = {"question": "q", "answer": "long text", "passed": True, "reason": ""}

    def run(number, setup, done=1):
        return {"id": number, "created_at": "2026-12-27T10:00:00Z", "total": 1, "setup": setup, "results": [result] * done}

    class Runs:
        def list_runs(self, collection_id):  # newest first, as the database returns them
            return [run(4, {"mode": "full"}, done=0), run(3, {"mode": "full", "counts": False}), run(2, {"mode": "full"}), run(1, {"mode": "full", "counts": True})]

    app.dependency_overrides[get_eval_store] = Runs
    body = TestClient(app).get("/collections/1/eval-results").json()
    assert [(r["id"], r["passed"], r["results"][0]["answer"]) for r in body] == [(1, 1, ""), (2, 1, "")]
    app.dependency_overrides.clear()
