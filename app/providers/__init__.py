"""Builds providers by name. To add one: write a class, add it here and to ProviderName."""
from functools import lru_cache

from app.config import ProviderName, Settings, get_settings
from app.providers.base import Provider, ProviderError, ProviderTimeout, RateLimited, Reply

__all__ = [
    "Provider", "ProviderError", "ProviderTimeout", "RateLimited", "Reply",
    "available_providers", "get_provider", "get_provider_factory",
]


def available_providers(settings: Settings) -> list[ProviderName]:
    """Only the providers that have an API key and are switched on."""
    keys: dict[ProviderName, str] = {
        "gemini": settings.gemini_api_key,
        "groq": settings.groq_api_key if settings.groq_enabled else "",
    }
    return [name for name, key in keys.items() if key]


@lru_cache  # one client per provider and model, reused by every request
def get_provider(name: ProviderName, model: str) -> Provider:
    settings = get_settings()
    # Imported here so that only the libraries in use get loaded
    if name == "groq":
        from app.providers.groq import GroqProvider

        return GroqProvider(settings.groq_api_key, model)

    from app.providers.gemini import GeminiProvider

    return GeminiProvider(settings.gemini_api_key, model, fallback_key=settings.gemini_api_key_fallback)


def get_provider_factory():
    """The route asks for this, so tests can replace how providers are built."""
    return get_provider
