import logging
import time
from datetime import datetime
from collections.abc import Callable
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from pydantic import BaseModel, StringConstraints

from app.auth import is_admin
from app.config import ProviderName, Settings, get_settings
from app.conversation import MAX_FOLLOWUPS, MEMORY_RULES, UNCLEAR_RULE, earlier, points_at_nothing, search_text
from app.embeddings import GeminiEmbedder, get_embedder
from app.knowledge import KnowledgeStore, get_knowledge
from app.limits import Caps, Limiter, client_id, get_limiter, visitor_id
from app.models import MODELS, cost_usd, find_model
from app.prompts import with_rules, with_sources
from app.rerank import CANDIDATES, Reranker, get_reranker
from app.providers.base import why
from app.providers import (
    Provider,
    ProviderError,
    ProviderTimeout,
    RateLimited,
    Reply,
    available_providers,
    get_provider_factory,
)
from app.routes import collections, evals
from app.timing import Timings
from app.store import RequestStore, get_store

logger = logging.getLogger(__name__)

app = FastAPI(title="DocProof")
app.include_router(collections.router)
app.include_router(evals.router)


class AskRequest(BaseModel):
    # FastAPI answers 422 by itself when these rules are broken
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    provider: ProviderName | None = None  # empty means the default from settings
    model: str | None = None  # empty means that provider's default
    collection_id: int  # required: this answers from documents, it isn't a general chatbot
    # Left out means the default prompt; "" means send no system prompt
    system_prompt: Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)] | None = None
    session_id: UUID | None = None  # the same id on each question of one chat
    # How follow-ups use the earlier messages. Left out means the default; "" means no rule.
    memory_rules: Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)] | None = None


class ModelOption(BaseModel):
    provider: ProviderName
    id: str
    label: str
    blocked: str | None  # why it can't be picked


class ProviderList(BaseModel):
    default: ProviderName
    available: list[ProviderName]
    default_models: dict[ProviderName, str]
    models: list[ModelOption]
    default_memory_rules: str


class Usage(BaseModel):
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float


class Source(BaseModel):
    document_id: int | None = None  # for the link; missing on older requests
    document: str
    heading: str
    excerpt: str


class AskResponse(Usage):
    answer: str
    sources: list[Source] = []
    not_searched: list[str] = []  # documents still being indexed
    reranked: bool = False
    followups_left: int | None = None  # None without a session


class LoggedRequest(Usage):
    id: int
    created_at: datetime
    question: str
    answer: str | None
    error: str | None
    system_prompt: str | None  # None for requests saved before this existed
    collection: str | None
    sources: list[Source] | None
    status_code: int
    latency_ms: int
    timings: dict[str, int] | None = None  # None for requests saved before this existed


class Totals(BaseModel):
    requests: int
    input_tokens: int
    output_tokens: int
    cost_usd: float


class RequestLog(BaseModel):
    totals: Totals
    items: list[LoggedRequest]


@app.get("/health")
def health() -> dict[str, str]:
    # Only says the process is up. It skips the database on purpose, so frequent
    # health checks don't keep Neon awake and use up free compute hours.
    return {"status": "ok"}


def default_models(settings: Settings) -> dict[ProviderName, str]:
    return {"gemini": settings.gemini_model, "groq": settings.groq_model}


@app.get("/providers")
def list_providers(settings: Annotated[Settings, Depends(get_settings)]) -> ProviderList:
    # Names only: keys never leave the server
    available = available_providers(settings)
    return ProviderList(
        default=settings.default_llm_provider,
        available=available,
        default_models=default_models(settings),
        default_memory_rules=MEMORY_RULES,
        models=[
            ModelOption(provider=m.provider, id=m.id, label=m.label, blocked=m.blocked)
            for m in MODELS
            if m.provider in available
        ],
    )


LIMIT_MESSAGES = {
    "per_minute": "Too many questions. Wait a minute and try again.",
    "per_day": "You've reached today's question limit for this demo.",
    "total_per_day": (
        "DocProof has answered all its questions for today. It runs on free AI quotas, "
        "so please come back tomorrow."
    ),
}


def excerpt(text: str, limit: int = 300) -> str:
    """The start of a passage, ending on a whole word."""
    if len(text) <= limit:
        return text
    cut = text[: limit + 1]
    end = max(cut.rfind(" "), cut.rfind("\n"))
    return text[: end if end > 0 else limit].rstrip() + "…"


def check_limits(limiter: Limiter, client: str, settings: Settings) -> None:
    caps = Caps(
        per_minute=settings.visitor_per_minute,
        per_day=settings.visitor_per_day,
        total_per_day=settings.visitor_total_per_day,
    )
    if reached := limiter.attempt("ask", client, caps):
        raise HTTPException(429, LIMIT_MESSAGES[reached])


# Plain "def": the model call blocks, so FastAPI runs this in a thread pool.
# Depends() lets the tests swap in fakes. Nothing here knows which provider it is.
@app.post("/ask")
def ask(
    request: AskRequest,
    make_provider: Annotated[Callable[[ProviderName, str], Provider], Depends(get_provider_factory)],
    settings: Annotated[Settings, Depends(get_settings)],
    store: Annotated[RequestStore, Depends(get_store)],
    knowledge: Annotated[KnowledgeStore, Depends(get_knowledge)],
    reranker: Annotated[Reranker, Depends(get_reranker)],
    embedder: Annotated[GeminiEmbedder, Depends(get_embedder)],
    admin: Annotated[bool, Depends(is_admin)],
    limiter: Annotated[Limiter, Depends(get_limiter)],
    http: Request,
) -> AskResponse:
    name = request.provider or settings.default_llm_provider
    if name not in available_providers(settings):
        raise HTTPException(400, f"No API key is set for {name}.")
    # The UI greys these out, but anyone can call the API directly, so check here too
    model = find_model(name, request.model or default_models(settings)[name])
    if model is None:
        raise HTTPException(400, "That model isn't in the list for this provider.")
    if model.blocked:
        raise HTTPException(400, f"{model.label} can't be used: {model.blocked}.")
    provider = make_provider(name, model.id)
    collection = knowledge.get_collection(request.collection_id)
    if not collection:
        raise HTTPException(404, "Collection not found.")
    if not settings.gemini_api_key:
        raise HTTPException(400, "Searching documents needs a Gemini API key.")
    if not collection["documents"]:
        raise HTTPException(400, "This collection has no documents yet.")
    system = request.system_prompt
    if system is None:
        system = collection["system_prompt"]
    system = with_rules(system)
    sources: list[Source] = []
    not_searched: list[str] = []
    reranked = False
    turns: list[dict] = []
    if request.session_id:
        turns = store.session_turns(request.session_id, collection["id"])
        if len(turns) > MAX_FOLLOWUPS:  # before the limits, so it costs the visitor nothing
            raise HTTPException(409, f"This chat has used its {MAX_FOLLOWUPS} follow-up questions. Start a new chat.")
    memory_rules = request.memory_rules  # the visitor's own, then the project's, then the default
    if memory_rules is None:
        memory_rules = collection.get("memory_rules")
    if memory_rules is None:
        memory_rules = MEMORY_RULES
    if turns and memory_rules:
        system = f"{system}\n\n{memory_rules}"
    if not turns and points_at_nothing(request.question):
        system = f"{system}\n\n{UNCLEAR_RULE}"
    if not admin:
        check_limits(limiter, client_id(http), settings)
    started = time.perf_counter()
    timings = Timings()
    reply = Reply(text="", input_tokens=0, output_tokens=0)
    status, problem = 200, None
    try:
        query = search_text(request.question, turns)
        with timings.step("embed"):
            vector = embedder.embed_query(query)
        with timings.step("search"):
            hits = knowledge.search(collection["id"], vector, limit=CANDIDATES)
        if not hits:
            raise HTTPException(400, "No document here is ready yet. Check their status.")
        with timings.step("rerank"):
            hits, reranked = reranker.rerank(query, hits)
        not_searched = knowledge.unready(collection["id"])
        prompt = earlier(turns) + with_sources(request.question, hits)
        sources = [
            Source(document_id=h.get("document_id"), document=h["document"], heading=h["heading"] or "", excerpt=excerpt(h["content"]))
            for h in hits
        ]
        with timings.step("model"):
            reply = provider.generate(prompt, system)
        if not reply.text:  # e.g. the reply was blocked
            status, problem = 502, "The model returned no answer."
    except RateLimited as error:
        logger.warning("%s", error)
        status, problem = 429, "The free AI limit is used up for now. Please try again later."
    except ProviderTimeout as error:  # before ProviderError, which would also match it
        logger.warning("%s", error)
        status, problem = 504, why(error)
    except ProviderError as error:
        # Log the detail for yourself; don't send it to the caller
        logger.warning("%s", error)
        status, problem = 502, why(error)

    usage = Usage(
        model=provider.model,
        input_tokens=reply.input_tokens,
        output_tokens=reply.output_tokens,
        cost_usd=cost_usd(model, reply.input_tokens, reply.output_tokens),
    )
    try:
        store.save(
            {
                **usage.model_dump(),
                "question": request.question,
                "session_id": request.session_id,
                "visitor": visitor_id(http.headers.get("x-visitor-key")),
                "system_prompt": system,
                "collection": collection["name"],
                "collection_id": collection["id"],
                "sources": [s.model_dump() for s in sources],
                "answer": None if problem else reply.text,
                "error": problem,
                "status_code": status,
                "latency_ms": round((time.perf_counter() - started) * 1000),
                "timings": timings,
            }
        )
    except Exception:  # a broken log must not lose the user's answer
        logger.exception("Could not save the request")

    if problem:
        raise HTTPException(status, problem)
    return AskResponse(
        answer=reply.text, sources=sources, not_searched=not_searched, reranked=reranked,
        followups_left=MAX_FOLLOWUPS - len(turns) if request.session_id else None, **usage.model_dump(),
    )


# A visitor sees what their own browser asked; the admin sees everything
@app.get("/requests")
def list_requests(
    store: Annotated[RequestStore, Depends(get_store)],
    admin: Annotated[bool, Depends(is_admin)],
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    collection_id: int | None = None,
    x_visitor_key: Annotated[str | None, Header()] = None,
) -> RequestLog:
    visitor = None
    if not admin:
        visitor = visitor_id(x_visitor_key) or ""  # "" matches nothing
    totals, items = store.recent(limit, collection_id, visitor)
    for item in items:  # knowing it would let someone continue another person's chat
        item.pop("session_id", None)
    return RequestLog(totals=totals, items=items)
