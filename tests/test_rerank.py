import httpx2
import pytest

from app.rerank import CANDIDATES, KEEP, Reranker

HITS = [{"document": "a", "heading": "", "content": str(n)} for n in range(CANDIDATES)]


def reranker(handler, key="x"):
    return Reranker(key, "model", httpx2.Client(transport=httpx2.MockTransport(handler)))


def test_keeps_what_the_reranker_scores_highest():
    def handler(request):
        return httpx2.Response(200, json={"results": [{"index": i} for i in (9, 3, 0, 7, 1)]})

    hits, reranked = reranker(handler).rerank("q", HITS)
    assert [h["content"] for h in hits] == ["9", "3", "0", "7", "1"] and reranked


@pytest.mark.parametrize("response", [httpx2.Response(429), httpx2.Response(500), httpx2.Response(200, json={})])
def test_a_failed_call_keeps_the_vector_order(response):
    hits, reranked = reranker(lambda request: response).rerank("q", HITS)
    assert hits == HITS[:KEEP] and not reranked


def test_without_a_key_nothing_is_called():
    def handler(request):
        raise AssertionError("should not be called")

    assert reranker(handler, key="").rerank("q", HITS) == (HITS[:KEEP], False)
