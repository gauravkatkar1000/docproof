import io

import pytest
from docx import Document
from tests.conftest import PASSWORD
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.embeddings import get_embedder
from app.ingest.chunking import split
from app.ingest.extract import Section, UnreadableFile, extract
from app.knowledge import get_knowledge
from app.auth import is_admin, require_admin
from app.main import app
from app.providers import RateLimited, Reply, get_provider_factory
from app.store import get_store

client = TestClient(app, headers={"X-Admin-Password": PASSWORD})


class FakeKnowledge:
    def __init__(self):
        self.saved, self.hits, self.searched = [], [], []
        self.documents = 1
        self.not_ready = []

    def get_collection(self, collection_id):
        found = {"id": 1, "name": "HR", "system_prompt": "You are HR.", "documents": self.documents}
        return found if collection_id == 1 else None

    def find_same(self, *args):
        return None

    def save_document(self, *args):
        self.saved.append(args)
        return 7

    def unready(self, collection_id):
        return self.not_ready

    def search(self, collection_id, vector, limit=5):
        self.searched.append(collection_id)
        return self.hits


class FakeEmbedder:
    api_key = "x"

    def embed_documents(self, texts):
        return [[0.0] for _ in texts]

    def embed_query(self, text):
        return [0.0]


class FakeProvider:
    model = "gemini-3.5-flash-lite"

    def __init__(self):
        self.calls = []

    def generate(self, prompt, system=""):
        self.calls.append((prompt, system))
        return Reply("20 days [1]", 10, 5)


class FakeLog:
    def save(self, record):
        pass


@pytest.fixture
def fakes():
    knowledge, provider = FakeKnowledge(), FakeProvider()
    app.dependency_overrides = {
        get_knowledge: lambda: knowledge,
        get_embedder: lambda: FakeEmbedder(),
        get_store: lambda: FakeLog(),
        get_provider_factory: lambda: lambda name, model: provider,
        get_settings: lambda: Settings(_env_file=None, database_url="unused", gemini_api_key="x"),
    }
    yield knowledge, provider
    app.dependency_overrides.clear()


def test_answers_from_the_collection_with_sources(fakes):
    knowledge, provider = fakes
    knowledge.hits = [{"document": "leave.docx", "heading": "Annual leave", "content": "20 days a year."}]
    body = client.post("/ask", json={"question": "How much leave?", "collection_id": 1}).json()

    assert body["sources"][0]["document"] == "leave.docx"
    assert knowledge.searched == [1]
    prompt, system = provider.calls[0]
    assert "20 days a year." in prompt and "How much leave?" in prompt
    assert system.startswith("You are HR.") and "only the numbered sources" in system


def test_grounding_rules_survive_an_edited_prompt(fakes):
    knowledge, provider = fakes
    knowledge.hits = [{"document": "a", "heading": "", "content": "b"}]
    client.post("/ask", json={"question": "q", "collection_id": 1, "system_prompt": ""})
    assert "only the numbered sources" in provider.calls[0][1]


@pytest.mark.parametrize("collection_id, status", [(1, 400), (99, 404)])
def test_no_model_call_without_documents(fakes, collection_id, status, no_database_limits):
    fakes[0].documents = 0
    response = client.post("/ask", json={"question": "q", "collection_id": collection_id})
    assert response.status_code == status
    assert fakes[1].calls == []
    assert no_database_limits == []  # no quota was used up


def test_upload_chunks_and_saves(fakes):
    files = {"file": ("policy.md", b"# Leave\nEveryone gets 20 days.")}
    response = client.post("/collections/1/documents", files=files)
    assert response.json() == {"id": 7, "name": "policy.md", "chunks": 1, "ready": 0, "unchanged": False}
    assert len(fakes[0].saved) == 1


@pytest.mark.parametrize(
    "name, data, status",
    [("a.exe", b"x", 400), ("a.pdf", b"not a pdf", 400), ("a.txt", b"   ", 400), ("a.txt", b"x" * (4 * 1024 * 1024 + 1), 413)],
)
def test_upload_rejects_bad_files(fakes, name, data, status):
    response = client.post("/collections/1/documents", files={"file": (name, data)})
    assert response.status_code == status
    assert fakes[0].saved == []


def test_docx_headings_and_tables_are_read():
    doc = Document()
    doc.add_heading("Leave", level=1)
    doc.add_paragraph("Paid leave rules.")
    row = doc.add_table(rows=1, cols=2).rows[0]
    row.cells[0].text, row.cells[1].text = "Annual", "20"
    buffer = io.BytesIO()
    doc.save(buffer)
    assert extract("a.docx", buffer.getvalue()) == [Section("Leave", "Paid leave rules.\n\nAnnual | 20")]


def test_long_text_is_split_with_overlap():
    chunks = split([Section("H", "a" * 2500)], size=1000, overlap=100)
    assert [len(text) for _, text in chunks] == [1000, 1000, 700]


def test_unreadable_message_is_clear():
    with pytest.raises(UnreadableFile, match="PDF, DOCX"):
        extract("a.xlsx", b"x")


def serve(fakes, name, data, query=""):
    fakes[0].get_file = lambda document_id: {"name": name, "file": data} if document_id == 1 else None
    return client.get(f"/documents/1/file{query}")


def test_uploaded_html_is_never_served_as_html(fakes):
    response = serve(fakes, "a.md", b"<script>alert(1)</script>")
    assert response.headers["content-type"].startswith("text/plain")
    assert response.headers["x-content-type-options"] == "nosniff"


def test_docx_preview_escapes_text(fakes):
    doc = Document()
    doc.add_paragraph("<script>alert(1)</script>")
    buffer = io.BytesIO()
    doc.save(buffer)
    response = serve(fakes, "a.docx", buffer.getvalue())
    assert "<script>" not in response.text and "&lt;script&gt;" in response.text


def test_pdf_opens_inline_and_can_be_downloaded(fakes):
    assert serve(fakes, "a.pdf", b"%PDF").headers["content-disposition"].startswith("inline")
    assert serve(fakes, "a.pdf", b"%PDF", "?download=1").headers["content-disposition"].startswith("attachment")


def test_missing_file(fakes):
    assert serve(fakes, "a.pdf", b"x").status_code == 200
    assert client.get("/documents/2/file").status_code == 404


def test_comments_in_code_blocks_are_not_headings():
    text = b"# Setup\n```bash\n# install deps\npip install x\n```\n## Next\nDone."
    sections = extract("a.md", text)
    assert [s.label for s in sections] == ["Setup", "Next"]
    assert "# install deps" in sections[0].text


def indexing(fakes, total, embedder=None):
    """A document with "total" chunks that remembers what has been embedded."""
    done: list = []
    fake = fakes[0]
    fake.progress = lambda i: {"id": i, "name": "a.md", "chunks": total, "ready": len(done)} if i == 7 else None
    fake.pending_chunks = lambda i, limit: [
        {"id": n, "heading": "", "content": "x"} for n in range(len(done), min(total, len(done) + limit))
    ]
    fake.save_vectors = lambda document_id, vectors: done.extend(vectors)
    if embedder:
        app.dependency_overrides[get_embedder] = lambda: embedder


def test_processing_goes_batch_by_batch_until_ready(fakes):
    indexing(fakes, total=90)
    assert [client.post("/documents/7/process").json()["ready"] for _ in range(4)] == [40, 80, 90, 90]


def test_rate_limit_keeps_the_progress_made(fakes):
    class Limited(FakeEmbedder):
        def embed_documents(self, texts):
            raise RateLimited("slow down")

    indexing(fakes, total=10, embedder=Limited())
    assert client.post("/documents/7/process").status_code == 429


def test_processing_an_unknown_document(fakes):
    indexing(fakes, total=1)
    assert client.post("/documents/8/process").status_code == 404


def test_answer_reports_documents_not_searched(fakes):
    fakes[0].hits = [{"document": "a", "heading": "", "content": "b"}]
    fakes[0].not_ready = ["big.pdf"]
    body = client.post("/ask", json={"question": "q", "collection_id": 1}).json()
    assert body["not_searched"] == ["big.pdf"]


def test_memory_rules_are_saved_per_project(monkeypatch):
    saved = {}

    def keep(self, collection_id, rules):
        saved[collection_id] = rules
        return collection_id == 1

    monkeypatch.setattr(FakeKnowledge, "set_memory_rules", keep, raising=False)
    app.dependency_overrides[get_knowledge] = FakeKnowledge
    app.dependency_overrides[require_admin] = lambda: None
    put = lambda i, rules: client.put(f"/collections/{i}/memory-rules", json={"memory_rules": rules}).status_code
    assert (put(1, " mine "), saved[1]) == (204, "mine")
    assert (put(1, None), saved[1]) == (204, None)
    assert put(9, "x") == 404
    del app.dependency_overrides[require_admin]
    app.dependency_overrides[is_admin] = lambda: False  # a visitor
    assert put(1, "x") == 401
    app.dependency_overrides.clear()  # or later tests would still see a visitor
