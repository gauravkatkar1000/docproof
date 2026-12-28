"""Collections and their documents. Anyone can read; changes need the admin password."""
import hashlib
import logging
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from pydantic import BaseModel, StringConstraints

from app.auth import require_admin
from app.embeddings import GeminiEmbedder, get_embedder
from app.evaluation import EvalStore, baseline, compare, get_eval_store, is_current
from app.ingest.chunking import split
from app.ingest.extract import UnreadableFile, extract
from app.knowledge import DuplicateName, KnowledgeStore, get_knowledge
from app.providers.base import ProviderError, RateLimited
from app.viewer import show_file

MAX_BYTES = 4 * 1024 * 1024  # Vercel refuses requests over 4.5 MB
MAX_CHUNKS = 300  # keeps one upload inside the free embedding limits
BATCH_CHUNKS = 40  # embedded per request, roughly 12,000 tokens

logger = logging.getLogger(__name__)
router = APIRouter()
Store = Annotated[KnowledgeStore, Depends(get_knowledge)]
ADMIN = [Depends(require_admin)]

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Prompt = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]


class NewCollection(BaseModel):
    name: Name
    system_prompt: Prompt = ""


class PromptUpdate(BaseModel):
    system_prompt: Prompt


class MemoryRules(BaseModel):
    memory_rules: Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)] | None


class PromptSave(PromptUpdate):
    eval_run_id: int  # evals must have run on exactly this prompt


class Collection(BaseModel):
    id: int
    name: str
    system_prompt: str
    documents: int
    memory_rules: str | None = None  # None: the app's default


class DocumentInfo(BaseModel):
    id: int
    name: str
    created_at: datetime
    chunks: int
    ready: int  # chunks embedded so far; searchable when it equals chunks


class Progress(BaseModel):
    id: int
    name: str
    chunks: int
    ready: int


class Uploaded(Progress):
    unchanged: bool = False


@router.get("/collections")
def list_collections(store: Store) -> list[Collection]:
    return store.list_collections()


@router.get("/admin/check", status_code=204, dependencies=ADMIN)
def check_admin() -> None:
    """The UI calls this to see whether the password is right."""


@router.post("/collections", status_code=201, dependencies=ADMIN)
def create_collection(new: NewCollection, store: Store) -> Collection:
    prompt = new.system_prompt or f"You answer questions about the {new.name} documents. Keep answers short and clear."
    try:
        return store.create_collection(new.name, prompt)
    except DuplicateName:
        raise HTTPException(409, "A collection with that name already exists.")


# No eval run needed, unlike the instructions: evals ask single questions, with no earlier chat
@router.put("/collections/{collection_id}/memory-rules", status_code=204, dependencies=ADMIN)
def save_memory_rules(collection_id: int, update: MemoryRules, store: Store) -> None:
    if not store.set_memory_rules(collection_id, update.memory_rules):
        raise HTTPException(404, "Collection not found.")


@router.patch("/collections/{collection_id}", status_code=204, dependencies=ADMIN)
def update_prompt(
    collection_id: int,
    update: PromptSave,
    store: Store,
    evals: Annotated[EvalStore, Depends(get_eval_store)],
) -> None:
    run = evals.get(update.eval_run_id)
    if (
        not run
        or run["collection_id"] != collection_id
        or run["system_prompt"] != update.system_prompt
        or len(run["results"]) < len(run["questions"])
        or not (run.get("setup") or {}).get("counts", True)
    ):
        raise HTTPException(409, "Run the evals on this prompt before saving it.")
    if not is_current(run, store):
        raise HTTPException(409, "Documents or test questions changed. Run the evals again.")
    previous = baseline(run, store, evals)
    outcome = compare(run["results"], previous and previous["results"])
    if outcome["verdict"] == "block":
        raise HTTPException(409, outcome["message"])
    if not store.set_prompt(collection_id, update.system_prompt):
        raise HTTPException(404, "Collection not found.")


@router.delete("/collections/{collection_id}", status_code=204, dependencies=ADMIN)
def delete_collection(collection_id: int, store: Store) -> None:
    if not store.delete_collection(collection_id):
        raise HTTPException(404, "Collection not found.")


@router.get("/collections/{collection_id}/documents")
def list_documents(collection_id: int, store: Store) -> list[DocumentInfo]:
    return store.list_documents(collection_id)


@router.post("/collections/{collection_id}/documents", dependencies=ADMIN)
def upload_document(
    collection_id: int,
    file: UploadFile,
    store: Store,
    embedder: Annotated[GeminiEmbedder, Depends(get_embedder)],
) -> Uploaded:
    """Reads and splits the file. Call /documents/{id}/process until it is ready."""
    if not store.get_collection(collection_id):
        raise HTTPException(404, "Collection not found.")
    if not embedder.api_key:  # saving would replace the old version with one that can't be indexed
        raise HTTPException(400, "Uploading needs a Gemini API key.")
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "The file is larger than 4 MB.")
    name = (file.filename or "document")[:200]
    digest = hashlib.sha256(data).hexdigest()
    same = store.find_same(collection_id, name, digest)
    if same is not None:  # keeps whatever is already embedded
        store.drop_unfinished(collection_id, name, keep=same)
        return Uploaded(**store.progress(same), unchanged=True)

    try:
        sections = extract(name, data)
    except UnreadableFile as error:
        raise HTTPException(400, str(error))
    chunks = split(sections)
    if len(chunks) > MAX_CHUNKS:
        raise HTTPException(413, f"The document is too long ({len(chunks)} chunks, limit {MAX_CHUNKS}).")

    content = "\n\n".join(s.text for s in sections).replace("\x00", "")
    chunks = [(heading, text.replace("\x00", "")) for heading, text in chunks]  # Postgres refuses NUL
    document_id = store.save_document(collection_id, name, data, content, digest, chunks)
    return Uploaded(id=document_id, name=name, chunks=len(chunks), ready=0)


@router.post("/documents/{document_id}/process", dependencies=ADMIN)
def process_document(
    document_id: int,
    store: Store,
    embedder: Annotated[GeminiEmbedder, Depends(get_embedder)],
) -> Progress:
    """Embeds the next batch. Small steps survive rate limits and short server timeouts."""
    found = store.progress(document_id)
    if not found:
        raise HTTPException(404, "Document not found.")
    pending = store.pending_chunks(document_id, BATCH_CHUNKS)
    if not pending:
        return found
    if not embedder.api_key:
        raise HTTPException(400, "Uploading needs a Gemini API key.")
    try:
        # The file name and heading give each chunk context when it is embedded
        vectors = embedder.embed_documents(
            [f"{found['name']} - {c['heading']}\n{c['content']}" for c in pending]
        )
    except RateLimited as error:
        logger.warning("%s", error)
        raise HTTPException(429, "Embedding limit reached. It will continue shortly.")
    except ProviderError as error:
        logger.warning("%s", error)
        raise HTTPException(502, "The embedding model failed.")
    store.save_vectors(document_id, [(c["id"], vector) for c, vector in zip(pending, vectors)])
    progress = store.progress(document_id)
    if not progress:  # deleted or uploaded again while this batch was being embedded
        raise HTTPException(404, "Document not found. It was removed or replaced.")
    return progress


@router.get("/documents/{document_id}/file")
def view_document(document_id: int, store: Store, download: bool = False, section: str = "") -> Response:
    found = store.get_file(document_id)
    if not found:
        raise HTTPException(404, "File not found.")
    return show_file(found["name"], bytes(found["file"]), download, section)


@router.delete("/documents/{document_id}", status_code=204, dependencies=ADMIN)
def delete_document(document_id: int, store: Store) -> None:
    if not store.delete_document(document_id):
        raise HTTPException(404, "Document not found.")
