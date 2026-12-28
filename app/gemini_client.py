"""Builds the Gemini client. With a second key, a call that the first key can't make is retried with it."""
import logging
from types import SimpleNamespace

from google import genai
from google.genai import errors, types

logger = logging.getLogger(__name__)


def key_failed(error: errors.APIError) -> bool:
    """Out of quota, or refused. A busy or slow model is not the key's fault."""
    return error.code in (401, 403, 429) or (error.code == 400 and "API key" in str(error.message))


def one_client(api_key: str) -> genai.Client:
    return genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=30_000))  # milliseconds


class WithFallback:
    """Looks like a genai.Client, for the two calls this app makes."""

    def __init__(self, main, spare):
        self.main, self.spare = main, spare
        self.models = SimpleNamespace(
            generate_content=lambda **request: self._call("generate_content", request),
            embed_content=lambda **request: self._call("embed_content", request),
        )

    def _call(self, name: str, request: dict):
        try:
            return getattr(self.main.models, name)(**request)
        except errors.APIError as error:
            if not key_failed(error):
                raise
            logger.warning("Gemini key failed with %s, using the fallback key", error.code)
            return getattr(self.spare.models, name)(**request)


def build_client(api_key: str, fallback_key: str = ""):
    if not fallback_key or fallback_key == api_key:
        return one_client(api_key)
    return WithFallback(one_client(api_key), one_client(fallback_key))
