import pytest
from tests.conftest import PASSWORD
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.knowledge import get_knowledge
from app.limits import visitor_id
from app.main import app
from app.providers import Reply, get_provider_factory
from app.store import get_store
from tests.test_ask import use_fake_project

visitor = TestClient(app)
admin = {"X-Admin-Password": PASSWORD}


class Fake:
    model = "gemini-3.5-flash-lite"

    def generate(self, prompt, system=""):
        return Reply("ok", 1, 1)

    def save(self, record):
        pass

    def get_collection(self, collection_id):
        return {"id": 1, "name": "HR", "system_prompt": "p", "documents": 1}

    def search(self, collection_id, vector, limit=5):
        return [{"document_id": 1, "document": "a.md", "heading": "Leave", "content": "Five days."}]

    def unready(self, collection_id):
        return []

    def delete_collection(self, collection_id):
        return True


@pytest.fixture(autouse=True)
def fakes():
    fake = Fake()
    app.dependency_overrides = {
        get_store: lambda: fake,
        get_knowledge: lambda: fake,
        get_provider_factory: lambda: lambda name, model: fake,
        get_settings: lambda: Settings(_env_file=None, gemini_api_key="x"),
    }
    use_fake_project()
    app.dependency_overrides[get_knowledge] = lambda: fake  # also knows how to delete
    yield
    app.dependency_overrides = {}


@pytest.mark.parametrize(
    "method, path",
    [
        ("post", "/collections"),
        ("patch", "/collections/1"),
        ("delete", "/collections/1"),
        ("post", "/collections/1/documents"),
        ("post", "/documents/1/process"),
        ("delete", "/documents/1"),
        ("put", "/collections/1/eval-cases"),
        ("post", "/collections/1/evals"),
        ("post", "/evals/1/next"),
        ("delete", "/collections/1/eval-cases"),
        ("get", "/admin/check"),
    ],
)
def test_only_the_admin_can_change_anything(method, path):
    assert visitor.request(method, path).status_code == 401
    assert visitor.request(method, path, headers={"X-Admin-Password": "guess"}).status_code == 401


def test_admin_password_is_accepted():
    assert visitor.delete("/collections/1", headers=admin).status_code == 204
    assert visitor.get("/admin/check", headers=admin).status_code == 204


def test_no_password_configured_means_locked():
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None, admin_password="")
    assert visitor.get("/admin/check", headers={"X-Admin-Password": ""}).status_code == 401


def guess(password, address="10.0.0.1"):
    headers = {"X-Admin-Password": password, "X-Forwarded-For": address}
    return visitor.get("/admin/check", headers=headers).status_code


def test_password_guessing_is_limited_per_visitor():
    codes = [guess("no") for _ in range(12)]
    assert codes[:10] == [401] * 10 and codes[10:] == [429, 429]
    assert guess(PASSWORD) == 429


def test_faking_a_new_address_does_not_give_unlimited_guesses():
    codes = [guess("no", f"10.0.1.{n}") for n in range(15)]
    assert codes.count(401) == 10 and codes[-1] == 429


def test_correct_password_is_never_counted():
    assert [guess(PASSWORD) for _ in range(20)] == [204] * 20


def ask(headers=None, **body):
    return visitor.post("/ask", json={"question": "hi", "collection_id": 1, **body}, headers=headers)


def test_visitors_are_limited_but_admin_is_not():
    assert [ask().status_code for _ in range(6)] == [200] * 5 + [429]
    assert ask(headers=admin).status_code == 200


def test_there_is_a_limit_for_all_visitors_together():
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None, gemini_api_key="x", visitor_total_per_day=2)
    codes = [ask(headers={"X-Forwarded-For": f"10.0.0.{n}"}).status_code for n in range(3)]
    assert codes == [200, 200, 429]


def test_anyone_can_try_other_instructions_on_their_own_question():
    assert ask(system_prompt="Be brief").status_code == 200


def test_groq_can_answer_but_searching_still_needs_gemini():
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None, gemini_api_key="", groq_api_key="x", groq_enabled=True)
    response = ask(provider="groq")
    assert response.status_code == 400 and "Gemini API key" in response.json()["detail"]


def test_history_can_be_limited_to_one_collection():
    asked = []

    class Store:
        def recent(self, limit, collection_id=None, visitor=None):
            asked.append(collection_id)
            return {"requests": 0, "input_tokens": 0, "output_tokens": 0, "cost_usd": 0}, []

    app.dependency_overrides[get_store] = Store
    headers = {"X-Admin-Password": PASSWORD}
    assert visitor.get("/requests?collection_id=3", headers=headers).status_code == 200
    assert visitor.get("/requests", headers=headers).status_code == 200
    assert asked == [3, None]


def test_a_visitor_sees_only_their_own_history():
    seen = []

    class Store:
        def recent(self, limit, collection_id=None, visitor=None):
            seen.append(visitor)
            return {"requests": 0, "input_tokens": 0, "output_tokens": 0, "cost_usd": 0}, []

    app.dependency_overrides[get_store] = Store
    browser = "0f8b2c1e-1111-2222-3333-444455556666"
    for headers in ({"X-Visitor-Key": browser}, None, {"X-Visitor-Key": "guess"}, admin):
        assert visitor.get("/requests", headers=headers).status_code == 200
    assert seen == [visitor_id(browser), "", "", None]


def test_the_daily_limit_for_everyone_says_so_kindly():
    app.dependency_overrides[get_settings] = lambda: Settings(_env_file=None, gemini_api_key="x", visitor_total_per_day=1)
    ask(headers={"X-Forwarded-For": "10.0.0.1"})
    refused = ask(headers={"X-Forwarded-For": "10.0.0.2"})
    assert refused.status_code == 429 and "come back tomorrow" in refused.json()["detail"]
