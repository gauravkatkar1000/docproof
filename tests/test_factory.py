import pytest

from app.config import Settings
from app.providers import available_providers, get_provider, get_provider_factory
from app.providers.gemini import GeminiProvider
from app.providers.groq import GroqProvider


def settings(**keys):
    return Settings(_env_file=None, database_url="unused", **{"gemini_api_key": "", "groq_api_key": "", "groq_enabled": True, **keys})


@pytest.mark.parametrize(
    "keys, expected",
    [({}, []), ({"gemini_api_key": "x"}, ["gemini"]), ({"groq_api_key": "x"}, ["groq"]),
     ({"gemini_api_key": "x", "groq_api_key": "y"}, ["gemini", "groq"])],
)
def test_only_providers_with_a_key_are_offered(keys, expected):
    assert available_providers(settings(**keys)) == expected


def test_factory_builds_each_provider_once(monkeypatch):
    monkeypatch.setattr("app.providers.get_settings", lambda: settings(gemini_api_key="x", groq_api_key="y"))
    get_provider.cache_clear()
    make = get_provider_factory()
    assert isinstance(make("gemini", "m"), GeminiProvider) and isinstance(make("groq", "m"), GroqProvider)
    assert make("groq", "m") is make("groq", "m")
    get_provider.cache_clear()


def test_groq_is_off_unless_switched_on():
    values = settings(gemini_api_key="x", groq_api_key="y", groq_enabled=False)
    assert available_providers(values) == ["gemini"]
    assert Settings.model_fields["groq_enabled"].default is False
