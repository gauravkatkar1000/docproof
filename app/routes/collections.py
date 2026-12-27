"""Collections and their documents. Anyone can read and create; app/access.py says who may change."""
import hashlib
import logging
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from pydantic import BaseModel, StringConstraints

from app.access import Caller, get_caller, hash_key, new_key
from app.auth import require_admin
from app.embeddings import GeminiEmbedder, get_embedder
from app.evaluation import EvalStore, baseline, cases_for, compare, get_eval_store, is_current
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
Who = Annotated[Caller, Depends(get_caller)]
PROJECT_LIMIT = "Visitors have created all the projects allowed today. Try tomorrow."

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Prompt = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]


class NewCollection(BaseModel):
    name: Name
    system_prompt: Prompt = ""


class PromptUpdate(BaseModel):
    system_prompt: Prompt


class PromptSave(PromptUpdate):
    eval_run_id: int  # evals must have run on exactly this prompt


class Collection(BaseModel):
    id: int
    name: str
    system_prompt: str
    documents: int
    demo: bool = False  # only the admin can change it


class Created(Collection):
    key: str | None = None  # sent once, to the browser that made the project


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


@router.post("/collections", status_code=201)
def create_collection(new: NewCollection, store: Store, caller: Who) -> Created:
    prompt = new.system_prompt or f"You answer questions about the {new.name} documents. Keep answers short and clear."
    caller.spend("new_project", caller.settings.visitor_projects_per_day, PROJECT_LIMIT)
    key = None if caller.admin else new_key()
    try:
        created = store.create_collection(new.name, prompt, key and hash_key(key))
    except DuplicateName:
        raise HTTPException(409, "A collection with that name already exists.")
    return Created(**created, key=key)


@router.post("/collections/{collection_id}/copy", status_code=201)
def copy_collection(collection_id: int, store: Store, caller: Who) -> Created:
    """A copy of a demo project that the caller can change and run evals on."""
    source = store.get_collection(collection_id)
    if not source:
        raise HTTPException(404, "Collection not found.")
    if not caller.admin and store.owner_key(collection_id):
        raise HTTPException(403, "Only the demo project can be copied.")
    caller.spend("new_project", caller.settings.visitor_projects_per_day, PROJECT_LIMIT)
    key = None if caller.admin else new_key()
    taken = {c["name"] for c in store.list_collections()}
    name, number = f"{source['name'][:50]} copy", 2
    while name in taken:
        name, number = f"{source['name'][:50]} copy {number}", number + 1
    try:
        created = store.copy_collection(collection_id, name, key and hash_key(key), cases_for(source))
    except DuplicateName:
        raise HTTPException(409, "Someone just made a copy with that name. Try again.")
    return Created(**created, key=key)


@router.patch("/collections/{collection_id}", status_code=204)
def update_prompt(
    collection_id: int,
    update: PromptSave,
    store: Store,
    evals: Annotated[EvalStore, Depends(get_eval_store)],
    caller: Who,
) -> None:
    caller.require_owner(collection_id, store)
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


@router.post("/collections/{collection_id}/documents")
def upload_document(
    collection_id: int,
    file: UploadFile,
    store: Store,
    embedder: Annotated[GeminiEmbedder, Depends(get_embedder)],
    caller: Who,
) -> Uploaded:
    """Reads and splits the file. Call /documents/{id}/process until it is ready."""
    if not store.get_collection(collection_id):
        raise HTTPException(404, "Collection not found.")
    caller.require_owner(collection_id, store)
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
    # A new version takes the old one's place, which is a deletion
    if not caller.admin and any(d["name"] == name for d in store.list_documents(collection_id)):
        raise HTTPException(403, "A file with that name is already here. Only the admin can replace it.")
    caller.spend("upload", caller.settings.visitor_uploads_per_day,
                 "Visitors have uploaded all the files allowed today. Try tomorrow.")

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


@router.post("/documents/{document_id}/process")
def process_document(
    document_id: int,
    store: Store,
    embedder: Annotated[GeminiEmbedder, Depends(get_embedder)],
    caller: Who,
) -> Progress:
    """Embeds the next batch. Small steps survive rate limits and short server timeouts."""
    found = store.progress(document_id)
    if not found:
        raise HTTPException(404, "Document not found.")
    if not caller.admin:
        caller.require_owner(store.collection_of(document_id), store)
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
