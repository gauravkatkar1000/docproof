import pytest
from tests.conftest import PASSWORD
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import app, default_models, excerpt
from app.models import find_model
from app.prompts import DEFAULT_SYSTEM_PROMPT
from app.providers import ProviderError, ProviderTimeout, RateLimited, Reply, get_provider_factory
from app.store import get_store

client = TestClient(app, headers={"X-Admin-Password": PASSWORD})


class FakeStore:
    def __init__(self):
        self.saved = []

    def save(self, record):
        self.saved.append(record)

    def session_turns(self, session_id, collection_id):
        return [
            r for r in self.saved
            if r["session_id"] == session_id and r["collection_id"] == collection_id and r["answer"]
        ]


store = FakeStore()
chosen = []  # provider names the route asked for
systems = []  # system prompts the provider received


class FakeProvider:
    def __init__(self, model, reply, error):
        self.model, self.reply, self.error = model, reply, error

    def generate(self, prompt, system=""):
        systems.append(system)
        if self.error:
            raise self.error
        return Reply(text=self.reply or "", input_tokens=1000, output_tokens=200)


def use_fake_model(reply=None, error=None):
    store.saved.clear()
    chosen.clear()
    systems.clear()

    def make(name, model):
        chosen.append(name)
        return FakeProvider(model, reply, error)

    app.dependency_overrides[get_provider_factory] = lambda: make
    # _env_file=None so tests never read your real keys
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url="unused", gemini_api_key="x", groq_api_key=""
    )
    app.dependency_overrides[get_store] = lambda: store


@pytest.fixture(autouse=True)
def reset_overrides():
    yield
    app.dependency_overrides.clear()


def ask(question="What is FastAPI?"):
    return client.post("/ask", json={"question": question})


def test_returns_answer():
    use_fake_model(reply="A Python web framework.")
    response = ask()
    assert response.status_code == 200
    assert response.json()["answer"] == "A Python web framework."


def test_counts_tokens_and_cost():
    use_fake_model(reply="Yes.")
    body = ask().json()
    assert body["input_tokens"] == 1000
    assert body["output_tokens"] == 200
    assert body["cost_usd"] == pytest.approx(0.0008)  # 0.0003 in + 0.0005 out
    assert store.saved[0]["status_code"] == 200


def test_saves_failed_requests():
    use_fake_model(error=RateLimited("slow down"))
    ask()
    assert store.saved[0]["status_code"] == 429
    assert store.saved[0]["answer"] is None


def test_answers_even_if_saving_fails(monkeypatch):
    use_fake_model(reply="Yes.")

    def broken(record):
        raise RuntimeError("database down")

    monkeypatch.setattr(store, "save", broken)
    assert ask().status_code == 200


@pytest.mark.parametrize("question", ["", "   ", "x" * 2001])
def test_rejects_bad_question(question):
    use_fake_model(reply="unused")
    assert ask(question).status_code == 422


@pytest.mark.parametrize("error, expected", [(RateLimited("slow"), 429), (ProviderError("boom"), 502), (ProviderTimeout("late"), 504)])
def test_maps_provider_errors(error, expected):
    use_fake_model(error=error)
    assert ask().status_code == expected


def test_empty_reply():
    use_fake_model(reply=None)
    assert ask().status_code == 502


@pytest.mark.parametrize("body, expected", [({}, "gemini"), ({"provider": "gemini"}, "gemini")])
def test_picks_provider(body, expected):
    use_fake_model(reply="Yes.")
    client.post("/ask", json={"question": "Hi", **body})
    assert chosen == [expected]


@pytest.mark.parametrize("name, status", [("groq", 400), ("openai", 422)])
def test_refuses_unusable_provider(name, status):
    use_fake_model(reply="unused")
    response = client.post("/ask", json={"question": "Hi", "provider": name})
    assert response.status_code == status
    assert chosen == []


def test_lists_only_providers_with_keys():
    use_fake_model()
    body = client.get("/providers").json()
    assert body["available"] == ["gemini"]
    assert {m["provider"] for m in body["models"]} == {"gemini"}


def test_uses_the_chosen_model_and_its_price():
    use_fake_model(reply="Yes.")
    body = client.post("/ask", json={"question": "Hi", "model": "gemini-3.1-flash-lite"}).json()
    assert body["model"] == "gemini-3.1-flash-lite"
    assert body["cost_usd"] == pytest.approx(0.00055)  # 0.00025 in + 0.0003 out


@pytest.mark.parametrize("model", ["gemini-3.8-flash", "made-up", "openai/gpt-oss-120b"])
def test_refuses_blocked_or_unknown_model(model):
    use_fake_model(reply="unused")
    response = client.post("/ask", json={"question": "Hi", "model": model})
    assert response.status_code == 400
    assert chosen == []


def test_every_default_model_can_be_used():
    settings = Settings(_env_file=None, database_url="unused")
    for provider, model_id in default_models(settings).items():
        assert find_model(provider, model_id).blocked is None


@pytest.mark.parametrize(
    "body, expected",
    [({}, DEFAULT_SYSTEM_PROMPT), ({"system_prompt": "Be brief."}, "Be brief."), ({"system_prompt": ""}, "")],
)
def test_sends_and_saves_the_system_prompt(body, expected):
    use_fake_model(reply="Yes.")
    client.post("/ask", json={"question": "Hi", **body})
    assert systems == [expected]
    assert store.saved[0]["system_prompt"] == expected


def test_rejects_a_very_long_system_prompt():
    use_fake_model(reply="unused")
    response = client.post("/ask", json={"question": "Hi", "system_prompt": "x" * 4001})
    assert response.status_code == 422


def test_excerpts_end_on_a_whole_word():
    assert excerpt("short") == "short"
    assert excerpt("alpha beta gamma", 12) == "alpha beta…"
    assert excerpt("x" * 20, 5) == "xxxxx…"
