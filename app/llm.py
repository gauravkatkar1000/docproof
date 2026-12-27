from functools import lru_cache

from google import genai
from google.genai import types

from app.config import get_settings


@lru_cache  # one client, reused by every request
def get_client() -> genai.Client:
    return genai.Client(
        api_key=get_settings().gemini_api_key,
        # Milliseconds. Without a limit, a stuck call could hang a request.
        http_options=types.HttpOptions(timeout=30_000),
    )
