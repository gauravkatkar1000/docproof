from types import SimpleNamespace

import httpx2
import pytest
from google.genai import errors

from app.embeddings import BATCH, GeminiEmbedder
from app.providers.base import ProviderError, ProviderTimeout, RateLimited


class FakeModels:
    def __init__(self, error=None):
        self.error, self.calls = error, []

    def embed_content(self, model, contents, config):
        if self.error:
            raise self.error
        self.calls.append((len(contents), config.task_type, config.output_dimensionality))
        return SimpleNamespace(embeddings=[SimpleNamespace(values=[float(len(t))]) for t in contents])


def embedder(error=None):
    made = GeminiEmbedder("x")
    models = FakeModels(error)
    made.__dict__["client"] = SimpleNamespace(models=models)  # replaces the lazy client
    return made, models


def test_documents_are_sent_in_batches_and_keep_their_order():
    made, models = embedder()
    vectors = made.embed_documents(["a" * n for n in range(1, BATCH * 2 + 6)])
    assert [call[0] for call in models.calls] == [BATCH, BATCH, 5]
    assert [v[0] for v in vectors] == [float(n) for n in range(1, BATCH * 2 + 6)]


def test_documents_and_questions_use_different_task_types():
    made, models = embedder()
    made.embed_documents(["a"])
    made.embed_query("b")
    assert [call[1:] for call in models.calls] == [("RETRIEVAL_DOCUMENT", 768), ("RETRIEVAL_QUERY", 768)]


@pytest.mark.parametrize(
    "error, expected",
    [
        (errors.APIError(429, {"error": {"message": "slow"}}), RateLimited),
        (errors.APIError(504, {"error": {"message": "late"}}), ProviderTimeout),
        (errors.APIError(500, {"error": {"message": "broken"}}), ProviderError),
        (httpx2.ReadTimeout("late"), ProviderTimeout),
        (httpx2.ConnectError("down"), ProviderError),
    ],
)
def test_errors_become_provider_errors(error, expected):
    made, _ = embedder(error)
    with pytest.raises(expected) as raised:
        made.embed_query("q")
    assert type(raised.value) is expected


def test_no_client_is_built_until_something_is_embedded():
    assert "client" not in GeminiEmbedder("").__dict__
