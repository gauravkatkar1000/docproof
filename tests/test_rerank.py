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


def keyed(statuses):
    """Answers each key with its own status, and records which keys were used."""
    used = []

    def handler(request):
        key = request.headers["authorization"].removeprefix("Bearer ")
        used.append(key)
        return httpx2.Response(statuses[key], json={"results": [{"index": 1}, {"index": 0}]})

    client = httpx2.Client(transport=httpx2.MockTransport(handler))
    return Reranker("main", "model", client, fallback_key="spare"), used


@pytest.mark.parametrize("status", [401, 403, 429])
def test_a_failed_key_hands_over_to_the_fallback(status):
    both, used = keyed({"main": status, "spare": 200})
    assert both.rerank("q", HITS)[1] and used == ["main", "spare"]


@pytest.mark.parametrize("statuses,used_keys", [({"main": 200}, ["main"]), ({"main": 500}, ["main"]), ({"main": 429, "spare": 429}, ["main", "spare"])])
def test_the_fallback_is_only_for_a_failed_key(statuses, used_keys):
    both, used = keyed(statuses)
    hits, reranked = both.rerank("q", HITS)
    assert used == used_keys and reranked == (statuses["main"] == 200)
