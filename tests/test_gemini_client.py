from types import SimpleNamespace

import pytest
from google.genai import errors

from app.gemini_client import WithFallback, build_client


def client(result=None, code=None, message="no"):
    calls = []

    def call(**request):
        calls.append(request)
        if code:
            raise errors.APIError(code, {"error": {"message": message}})
        return result

    return SimpleNamespace(models=SimpleNamespace(generate_content=call, embed_content=call), calls=calls)


@pytest.mark.parametrize("code,message", [(429, "quota"), (403, "denied"), (401, "no"), (400, "API key not valid")])
def test_a_failed_key_hands_over_to_the_fallback(code, message):
    main, spare = client(code=code, message=message), client("answered")
    both = WithFallback(main, spare)
    assert both.models.generate_content(model="m", contents="q") == "answered"
    assert both.models.embed_content(model="m", contents="q") == "answered"
    assert spare.calls[0] == {"model": "m", "contents": "q"}


@pytest.mark.parametrize("code", [400, 500, 503, 504])
def test_other_errors_do_not(code):
    spare = client("answered")
    with pytest.raises(errors.APIError):
        WithFallback(client(code=code), spare).models.generate_content(model="m")
    assert spare.calls == []


def test_a_working_key_is_the_only_one_used():
    spare = client("b")
    assert WithFallback(client("a"), spare).models.generate_content(model="m") == "a"
    assert spare.calls == []


def test_when_both_fail_the_error_still_shows():
    with pytest.raises(errors.APIError) as failed:
        WithFallback(client(code=429), client(code=429)).models.embed_content(model="m")
    assert failed.value.code == 429


def test_without_a_second_key_it_is_a_plain_client():
    assert not isinstance(build_client("a"), WithFallback)
    assert isinstance(build_client("a", "b"), WithFallback)
