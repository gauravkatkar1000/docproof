"""Collections and their documents. Anyone can read; changes need the admin password."""
import hashlib
import logging
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from pydantic import BaseModel, StringConstraints

from app.auth import require_admin
from app.embeddings import GeminiEmbedder, get_embedder
from app.ingest.chunking import split
from app.ingest.extract import UnreadableFile, extract
from app.knowledge import DuplicateName, KnowledgeStore, get_knowledge
from app.providers.base import ProviderError, RateLimited
from app.viewer import show_file

MAX_BYTES = 4 * 1024 * 1024  # Vercel refuses requests over 4.5 MB
MAX_CHUNKS = 300  # keeps one upload inside the free embedding limits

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


class Collection(BaseModel):
    id: int
    name: str
    system_prompt: str
    documents: int


class DocumentInfo(BaseModel):
    id: int
    name: str
    created_at: datetime
    chunks: int


class Uploaded(BaseModel):
    name: str
    chunks: int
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


@router.patch("/collections/{collection_id}", status_code=204, dependencies=ADMIN)
def update_prompt(collection_id: int, update: PromptUpdate, store: Store) -> None:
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
    if not store.get_collection(collection_id):
        raise HTTPException(404, "Collection not found.")
    if not embedder.api_key:
        raise HTTPException(400, "Uploading needs a Gemini API key.")
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "The file is larger than 4 MB.")
    name = (file.filename or "document")[:200]
    digest = hashlib.sha256(data).hexdigest()
    if store.find_unchanged(collection_id, name, digest):
        return Uploaded(name=name, chunks=0, unchanged=True)  # no quota spent

    try:
        sections = extract(name, data)
    except UnreadableFile as error:
        raise HTTPException(400, str(error))
    chunks = split(sections)
    if len(chunks) > MAX_CHUNKS:
        raise HTTPException(413, f"The document is too long ({len(chunks)} chunks, limit {MAX_CHUNKS}).")

    try:
        # The file name and heading give each chunk context when it is embedded
        vectors = embedder.embed_documents([f"{name} - {heading}\n{text}" for heading, text in chunks])
    except RateLimited as error:
        logger.warning("%s", error)
        raise HTTPException(429, "Embedding limit reached. Wait a minute and try again.")
    except ProviderError as error:
        logger.warning("%s", error)
        raise HTTPException(502, "The embedding model failed. Try again.")

    content = "\n\n".join(s.text for s in sections).replace("\x00", "")
    chunks = [(heading, text.replace("\x00", "")) for heading, text in chunks]  # Postgres refuses NUL
    store.replace_document(collection_id, name, data, content, digest, chunks, vectors)
    return Uploaded(name=name, chunks=len(chunks))


@router.get("/documents/{document_id}/file")
def view_document(document_id: int, store: Store, download: bool = False) -> Response:
    found = store.get_file(document_id)
    if not found:
        raise HTTPException(404, "File not found.")
    return show_file(found["name"], bytes(found["file"]), download)


@router.delete("/documents/{document_id}", status_code=204, dependencies=ADMIN)
def delete_document(document_id: int, store: Store) -> None:
    if not store.delete_document(document_id):
        raise HTTPException(404, "Document not found.")
