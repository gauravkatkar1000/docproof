"""Each provider must turn its own replies and errors into the shared shape."""
import json
from types import SimpleNamespace

import httpx2
import pytest
from google.genai import errors

from app.providers.base import Overloaded, ProviderError, ProviderTimeout, RateLimited, Reply, why
from app.providers.gemini import GeminiProvider
from app.providers.groq import GroqProvider


def gemini(reply=None, error=None):
    def generate_content(**kwargs):
        if error:
            raise error
        return reply

    client = SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    return GeminiProvider("key", "model", client=client)


def groq(status, body):
    transport = httpx2.MockTransport(lambda request: httpx2.Response(status, json=body))
    return GroqProvider("key", "model", client=httpx2.Client(transport=transport))


def test_gemini_reply_counts_thinking_as_output():
    usage = SimpleNamespace(prompt_token_count=10, candidates_token_count=5, thoughts_token_count=2)
    provider = gemini(SimpleNamespace(text="Hi", usage_metadata=usage))
    assert provider.generate("q") == Reply("Hi", 10, 7)


def test_groq_reply():
    body = {
        "choices": [{"message": {"content": "Hi"}}],
        "usage": {"prompt_tokens": 10, "completion_tokens": 7},
    }
    assert groq(200, body).generate("q") == Reply("Hi", 10, 7)


@pytest.mark.parametrize("code, expected", [(429, RateLimited), (500, ProviderError), (503, Overloaded), (504, ProviderTimeout)])
def test_errors_are_translated(code, expected):
    error = errors.APIError(code, {"error": {"message": "boom"}})
    for provider in (gemini(error=error), groq(code, {"error": "boom"})):
        with pytest.raises(expected) as raised:
            provider.generate("q")
        assert type(raised.value) is expected


def test_network_timeouts_are_translated():
    error = httpx2.ReadTimeout("too slow")

    def time_out(request):
        raise error

    client = httpx2.Client(transport=httpx2.MockTransport(time_out))
    for provider in (gemini(error=error), GroqProvider("key", "model", client=client)):
        with pytest.raises(ProviderTimeout):
            provider.generate("q")


def test_system_prompt_is_kept_apart_from_the_question():
    sent = {}

    def generate_content(**kwargs):
        sent["gemini"] = kwargs
        return SimpleNamespace(text="Hi", usage_metadata=None)

    def handle(request):
        sent["groq"] = json.loads(request.content)
        usage = {"prompt_tokens": 1, "completion_tokens": 1}
        return httpx2.Response(200, json={"choices": [{"message": {"content": "Hi"}}], "usage": usage})

    fake = SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))
    GeminiProvider("key", "model", client=fake).generate("q", "rules")
    GroqProvider("key", "model", client=httpx2.Client(transport=httpx2.MockTransport(handle))).generate("q", "rules")

    assert sent["gemini"]["contents"] == "q"
    assert sent["gemini"]["config"].system_instruction == "rules"
    assert sent["groq"]["messages"] == [
        {"role": "system", "content": "rules"},
        {"role": "user", "content": "q"},
    ]


def test_network_failures_are_translated():
    error = httpx2.ConnectError("down")

    def fail(request):
        raise error

    client = httpx2.Client(transport=httpx2.MockTransport(fail))
    for provider in (gemini(error=error), GroqProvider("key", "model", client=client)):
        with pytest.raises(ProviderError) as raised:
            provider.generate("q")
        assert type(raised.value) is ProviderError


def test_the_caller_is_told_why_without_the_providers_own_words():
    assert "high demand" in why(Overloaded("Gemini 503: secret detail"))
    assert "30 seconds" in why(ProviderTimeout("x"))
    assert why(ProviderError("secret detail")) == "The model request failed."
