"""No accounts: the browser that made a project holds its key, and only the admin deletes."""
import pytest
from fastapi.testclient import TestClient

from app.access import hash_key
from app.config import Settings, get_settings
from app.embeddings import get_embedder
from app.evaluation import get_eval_store
from app.knowledge import get_knowledge
from app.main import app
from app.store import get_store
from tests.conftest import PASSWORD

visitor = TestClient(app)
admin = {"X-Admin-Password": PASSWORD}
mine = {"X-Project-Keys": "other,secret"}


class Knowledge:
    """Project 1 is the demo; project 2 belongs to the holder of "secret"."""

    def __init__(self):
        self.created = []
        self.cases = {1: None, 2: [{"id": "E01", "question": "q", "expected": "e"}]}

    def owner_key(self, collection_id):
        return {2: hash_key("secret")}.get(collection_id)

    def get_collection(self, collection_id):
        if collection_id not in (1, 2):
            return None
        return {"id": collection_id, "name": "HR Policies", "system_prompt": "p", "documents": 1,
                "eval_cases": self.cases[collection_id]}

    def list_collections(self):
        return [{"name": "HR Policies copy"}]

    def create_collection(self, name, prompt, owner_key=None):
        self.created.append(owner_key)
        return {"id": 3, "name": name, "system_prompt": prompt, "documents": 0, "demo": owner_key is None}

    def copy_collection(self, source_id, name, owner_key, cases):
        self.created.append((name, owner_key, len(cases)))
        return {"id": 3, "name": name, "system_prompt": "p", "documents": 3, "demo": False}

    def set_eval_cases(self, collection_id, cases):
        self.cases[collection_id] = cases

    def headings(self, collection_id):
        return []

    def find_same(self, *args):
        return None

    def list_documents(self, collection_id):
        return [{"name": "leave.md"}]


class Evals:
    def get(self, run_id):
        return {"id": run_id, "collection_id": 1, "results": [], "questions": [{}]}


@pytest.fixture(autouse=True)
def knowledge():
    fake = Knowledge()
    app.dependency_overrides = {
        get_knowledge: lambda: fake,
        get_eval_store: Evals,
        get_store: lambda: None,
        get_embedder: lambda: type("E", (), {"api_key": "x"})(),
        get_settings: lambda: Settings(_env_file=None, gemini_api_key="x", visitor_projects_per_day=2),
    }
    yield fake
    app.dependency_overrides = {}


def upload(collection_id, name, headers=None):
    return visitor.post(f"/collections/{collection_id}/documents", files={"file": (name, b"x")}, headers=headers)


def cases(collection_id, items, headers=None):
    return visitor.put(f"/collections/{collection_id}/eval-cases", json={"cases": items}, headers=headers)


CASE = {"id": "E01", "question": "q", "expected": "e"}


def test_a_visitor_gets_a_key_once_and_only_its_hash_is_stored(knowledge):
    body = visitor.post("/collections", json={"name": "Mine"}).json()
    assert len(body["key"]) > 30 and knowledge.created == [hash_key(body["key"])]
    assert visitor.post("/collections", json={"name": "Demo"}, headers=admin).json()["key"] is None


def test_new_projects_share_a_daily_allowance():
    codes = [visitor.post("/collections", json={"name": f"p{n}"}).status_code for n in range(3)]
    assert codes == [201, 201, 403]
    assert visitor.post("/collections", json={"name": "x"}, headers=admin).status_code == 201


def test_only_the_admin_runs_evals_or_saves_instructions():
    for response in (
        visitor.post("/collections/2/evals", json={"system_prompt": "x"}, headers=mine),
        visitor.post("/evals/5/next", headers=mine),
        visitor.patch("/collections/2", json={"system_prompt": "x", "eval_run_id": 1}, headers=mine),
    ):
        assert response.status_code == 401


def test_the_demo_can_be_read_but_not_changed():
    assert visitor.get("/collections/1/eval-cases").status_code == 200
    for response in (
        upload(1, "new.md", mine),
        cases(1, [CASE], mine),
    ):
        assert response.status_code == 403


def test_the_key_opens_only_its_own_project():
    assert cases(2, [CASE], mine).status_code == 200
    assert cases(2, [CASE], {"X-Project-Keys": "wrong"}).status_code == 403
    assert cases(2, [CASE]).status_code == 403
    assert cases(2, [CASE], admin).status_code == 200


def test_an_owner_cannot_delete_by_leaving_things_out_or_replacing():
    assert cases(2, [], mine).status_code == 403
    replaced = upload(2, "leave.md", mine)
    assert replaced.status_code == 403 and "replace" in replaced.json()["detail"]
    assert visitor.delete("/collections/2", headers=mine).status_code == 401


def test_copying_the_demo_gives_a_project_of_your_own(knowledge):
    body = visitor.post("/collections/1/copy").json()
    assert body["key"] and knowledge.created[0] == ("HR Policies copy 2", hash_key(body["key"]), 25)
    assert visitor.post("/collections/2/copy").status_code == 403
    assert visitor.post("/collections/9/copy").status_code == 404


def test_history_is_your_own_unless_you_are_the_admin():
    seen = []

    class Store:
        def recent(self, limit, collection_id=None, visitor=None):
            seen.append(visitor)
            return {"requests": 0, "input_tokens": 0, "output_tokens": 0, "cost_usd": 0}, []

    app.dependency_overrides[get_store] = Store
    browser = "0f8b2c1e-1111-2222-3333-444455556666"
    for headers in ({"X-Visitor-Key": browser}, None, {"X-Visitor-Key": "guess"}, admin):
        assert visitor.get("/requests", headers=headers).status_code == 200
    assert seen == [hash_key(browser), "", "", None]
