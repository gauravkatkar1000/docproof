"""Re-scores search hits by reading the question and each passage together."""
import logging
from functools import lru_cache

import httpx2

from app.config import get_settings

logger = logging.getLogger(__name__)

URL = "https://api.cohere.com/v2/rerank"
CANDIDATES = 20  # taken from vector search
KEEP = 10  # sent to the model


class Reranker:
    def __init__(self, api_key: str, model: str, http: httpx2.Client | None = None):
        self.api_key = api_key
        self.model = model
        self.http = http or httpx2.Client(timeout=10)

    def rerank(self, question: str, hits: list[dict], keep: int = KEEP) -> tuple[list[dict], bool]:
        """Returns the best hits, and whether they were really reranked.

        Without a key, or if the call fails, the vector search order is kept:
        a slightly worse answer is better than no answer.
        """
        if not self.api_key or len(hits) < 2:
            return hits[:keep], False
        try:
            response = self.http.post(
                URL,
                headers={"Authorization": f"Bearer {self.api_key}"},
                json={
                    "model": self.model,
                    "query": question,
                    "documents": [f"{h['document']} - {h['heading'] or ''}\n{h['content']}" for h in hits],
                    "top_n": keep,
                },
            )
            response.raise_for_status()
            return [hits[result["index"]] for result in response.json()["results"]], True
        except (httpx2.HTTPError, ValueError, KeyError, IndexError, TypeError) as error:
            logger.warning("Rerank failed, keeping vector order: %s", error)
            return hits[:keep], False


@lru_cache
def get_reranker() -> Reranker:
    settings = get_settings()
    return Reranker(settings.cohere_api_key, settings.cohere_rerank_model)
