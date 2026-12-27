from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from google.genai import errors

from app.config import Settings, get_settings
from app.llm import get_client
from app.main import app

client = TestClient(app)


def use_fake_gemini(reply=None, error=None):
    def generate_content(**kwargs):
        if error:
            raise error
        return SimpleNamespace(text=reply)

    fake = SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    app.dependency_overrides[get_client] = lambda: fake
    app.dependency_overrides[get_settings] = lambda: Settings(database_url="unused")


@pytest.fixture(autouse=True)
def reset_overrides():
    yield
    app.dependency_overrides.clear()


def ask(question="What is FastAPI?"):
    return client.post("/ask", json={"question": question})


def test_returns_answer():
    use_fake_gemini(reply="A Python web framework.")
    response = ask()
    assert response.status_code == 200
    assert response.json() == {"answer": "A Python web framework."}


@pytest.mark.parametrize("question", ["", "   ", "x" * 2001])
def test_rejects_bad_question(question):
    use_fake_gemini(reply="unused")
    assert ask(question).status_code == 422


@pytest.mark.parametrize("code, expected", [(429, 429), (400, 502), (500, 502)])
def test_maps_gemini_errors(code, expected):
    use_fake_gemini(error=errors.APIError(code, {"error": {"message": "boom"}}))
    assert ask().status_code == expected


def test_empty_reply():
    use_fake_gemini(reply=None)
    assert ask().status_code == 502
