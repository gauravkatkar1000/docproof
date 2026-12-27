"""Every way the collection, document and eval routes can refuse or fail."""
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.embeddings import get_embedder
from app.evaluation import get_eval_store
from app.knowledge import DuplicateName, get_knowledge
from app.main import app
from app.providers import ProviderError, RateLimited, get_provider_factory
from app.rerank import Reranker, get_reranker
from app.routes.collections import MAX_BYTES
from tests.conftest import PASSWORD
from tests.test_evals import Embedder, Evals, Knowledge

client = TestClient(app, headers={"X-Admin-Password": PASSWORD})


class Store(Knowledge):
    """Knows collection 1 and document 7; anything else is missing."""

    def list_collections(self):
        return [self.collection]

    def create_collection(self, name, prompt, owner_key=None):
        if name == "Taken":
            raise DuplicateName(name)
        return {"id": 2, "name": name, "system_prompt": prompt, "documents": 0}

    def delete_collection(self, collection_id):
        return collection_id == 1

    def list_documents(self, collection_id):
        return []

    def find_same(self, *args):
        return None

    def get_file(self, document_id):
        return {"name": "a.txt", "file": memoryview(b"hello")} if document_id == 7 else None

    def delete_document(self, document_id):
        return document_id == 7

    def progress(self, document_id):
        return {"id": 7, "name": "a.md", "chunks": 1, "ready": 0} if document_id == 7 else None

    def pending_chunks(self, document_id, limit):
        return [{"id": 1, "heading": "", "content": "x"}]


class Failing(Embedder):
    api_key = "x"

    def __init__(self, error):
        self.error = error

    def embed_documents(self, texts):
        raise self.error

    embed_query = embed_documents


@pytest.fixture
def store():
    knowledge, evals = Store(), Evals()
    knowledge.evals = evals
    app.dependency_overrides.update({
        get_knowledge: lambda: knowledge,
        get_eval_store: lambda: evals,
        get_embedder: Embedder,
        get_reranker: lambda: Reranker("", "m"),
        get_settings: lambda: Settings(_env_file=None, database_url="unused", gemini_api_key="x", groq_api_key=""),
    })
    yield knowledge
    app.dependency_overrides.clear()


def test_create_uses_a_default_prompt_and_trims_the_name(store):
    body = client.post("/collections", json={"name": "  Finance  "}).json()
    assert body["name"] == "Finance" and "Finance documents" in body["system_prompt"]


@pytest.mark.parametrize("name, status", [("Taken", 409), ("   ", 422), ("x" * 61, 422)])
def test_bad_collection_names(store, name, status):
    assert client.post("/collections", json={"name": name}).status_code == status


@pytest.mark.parametrize(
    "method, path, status",
    [
        ("get", "/collections", 200),
        ("get", "/collections/1/documents", 200),
        ("delete", "/collections/1", 204),
        ("delete", "/collections/9", 404),
        ("get", "/documents/7/file", 200),
        ("get", "/documents/9/file", 404),
        ("delete", "/documents/7", 204),
        ("delete", "/documents/9", 404),
        ("post", "/documents/9/process", 404),
        ("post", "/evals/9/next", 404),
    ],
)
def test_found_and_missing(store, method, path, status):
    assert client.request(method, path).status_code == status


def upload(collection_id=1, name="a.txt", data=b"hello"):
    return client.post(f"/collections/{collection_id}/documents", files={"file": (name, data)})


@pytest.mark.parametrize(
    "arguments, status",
    [
        ({"collection_id": 9}, 404),
        ({"data": b"x" * (MAX_BYTES + 1)}, 413),
        ({"data": b"word " * 100_000}, 413),  # too many chunks
        ({"name": "a.exe"}, 400),
    ],
)
def test_uploads_that_are_refused(store, arguments, status):
    assert upload(**arguments).status_code == status


def test_upload_needs_a_gemini_key(store):
    class NoKey(Embedder):
        api_key = ""

    app.dependency_overrides[get_embedder] = NoKey
    assert upload().status_code == 400
    assert client.post("/documents/7/process").status_code == 400


@pytest.mark.parametrize("error, status", [(RateLimited("x"), 429), (ProviderError("x"), 502)])
def test_embedding_failures_while_indexing(store, error, status):
    app.dependency_overrides[get_embedder] = lambda: Failing(error)
    assert client.post("/documents/7/process").status_code == status


def start(prompt="new"):
    return client.post("/collections/1/evals", json={"system_prompt": prompt})


def test_evals_need_a_known_collection_with_ready_documents(store):
    assert client.post("/collections/9/evals", json={"system_prompt": "x"}).status_code == 404
    store.unready = lambda collection_id: ["big.pdf"]
    assert start().status_code == 400
    store.unready = lambda collection_id: []
    store.collection["documents"] = 0
    assert start().status_code == 400


@pytest.mark.parametrize("error, status", [(RateLimited("x"), 429), (ProviderError("x"), 502)])
def test_a_failed_eval_step_records_nothing(store, error, status):
    class Model:
        def generate(self, prompt, system=""):
            raise error

    app.dependency_overrides[get_provider_factory] = lambda: lambda name, model: Model()
    run = start().json()
    assert client.post(f"/evals/{run['id']}/next").status_code == status
    assert store.evals.get(run["id"])["results"] == []


def test_a_refused_upload_saves_nothing(store):
    class NoKey(Embedder):
        api_key = ""

    saved = []
    store.save_document = lambda *args: saved.append(args)
    app.dependency_overrides[get_embedder] = NoKey
    upload()
    assert saved == []  # so the earlier version of the file survives


def test_a_document_removed_during_a_batch(store):
    class Ready(Embedder):
        api_key = "x"

        def embed_documents(self, texts):
            store.progress = lambda document_id: None  # deleted meanwhile
            return [[0.0] for _ in texts]

    app.dependency_overrides[get_embedder] = Ready
    store.save_vectors = lambda *args: None
    assert client.post("/documents/7/process").status_code == 404


def test_reuploading_an_identical_file_drops_a_half_done_newer_version(store):
    dropped = []
    store.find_same = lambda *args: 7
    store.drop_unfinished = lambda collection_id, name, keep: dropped.append((name, keep))
    assert upload().status_code == 200
    assert dropped == [("a.txt", 7)]
