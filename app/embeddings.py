"""Turns text into vectors. Separate from the chat providers on purpose:
changing this model means re-embedding every document."""
from functools import cached_property, lru_cache

import httpx2
from google import genai
from google.genai import errors, types

from app.config import get_settings
from app.gemini_client import build_client
from app.providers.base import Overloaded, ProviderError, ProviderTimeout, RateLimited

MODEL = "gemini-embedding-001"
DIMENSIONS = 768  # must match vector(768) in db/schema.sql
BATCH = 50


class GeminiEmbedder:
    def __init__(self, api_key: str, fallback_key: str = ""):
        self.api_key, self.fallback_key = api_key, fallback_key

    @cached_property  # built on first use: it raises if there is no key
    def client(self) -> genai.Client:
        return build_client(self.api_key, self.fallback_key)

    def _embed(self, texts: list[str], task: str) -> list[list[float]]:
        config = types.EmbedContentConfig(task_type=task, output_dimensionality=DIMENSIONS)
        vectors = []
        try:
            for start in range(0, len(texts), BATCH):
                response = self.client.models.embed_content(
                    model=MODEL, contents=texts[start : start + BATCH], config=config
                )
                vectors += [e.values for e in response.embeddings]
        except errors.APIError as error:
            kind = {429: RateLimited, 503: Overloaded, 504: ProviderTimeout}.get(error.code, ProviderError)
            raise kind(f"Embedding {error.code}: {error.message}") from error
        except httpx2.TimeoutException as error:
            raise ProviderTimeout(f"Embedding timed out: {error!r}") from error
        except httpx2.HTTPError as error:
            raise ProviderError(f"Could not reach the embedding model: {error!r}") from error
        return vectors

    # The model places documents and questions so that matching pairs sit close
    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self._embed(texts, "RETRIEVAL_DOCUMENT")

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text], "RETRIEVAL_QUERY")[0]


@lru_cache
def get_embedder() -> GeminiEmbedder:
    settings = get_settings()
    return GeminiEmbedder(settings.gemini_api_key, settings.gemini_api_key_fallback)
