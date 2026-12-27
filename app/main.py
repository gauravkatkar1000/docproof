import logging
import time
from datetime import datetime
from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Query
from pydantic import BaseModel, StringConstraints

from app.config import ProviderName, Settings, get_settings
from app.models import MODELS, cost_usd, find_model
from app.providers import (
    Provider,
    ProviderError,
    ProviderTimeout,
    RateLimited,
    Reply,
    available_providers,
    get_provider_factory,
)
from app.store import RequestStore, get_store

logger = logging.getLogger(__name__)

app = FastAPI(title="FastAPI Docs Assistant")


class AskRequest(BaseModel):
    # FastAPI answers 422 by itself when these rules are broken
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    provider: ProviderName | None = None  # empty means the default from settings
    model: str | None = None  # empty means that provider's default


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


class Usage(BaseModel):
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float


class AskResponse(Usage):
    answer: str


class LoggedRequest(Usage):
    id: int
    created_at: datetime
    question: str
    answer: str | None
    error: str | None
    status_code: int
    latency_ms: int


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
        models=[
            ModelOption(provider=m.provider, id=m.id, label=m.label, blocked=m.blocked)
            for m in MODELS
            if m.provider in available
        ],
    )


# Plain "def": the model call blocks, so FastAPI runs this in a thread pool.
# Depends() lets the tests swap in fakes. Nothing here knows which provider it is.
@app.post("/ask")
def ask(
    request: AskRequest,
    make_provider: Annotated[Callable[[ProviderName, str], Provider], Depends(get_provider_factory)],
    settings: Annotated[Settings, Depends(get_settings)],
    store: Annotated[RequestStore, Depends(get_store)],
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
    started = time.perf_counter()
    reply = Reply(text="", input_tokens=0, output_tokens=0)
    status, problem = 200, None
    try:
        reply = provider.generate(request.question)
        if not reply.text:  # e.g. the reply was blocked
            status, problem = 502, "The model returned no answer."
    except RateLimited as error:
        logger.warning("%s", error)
        status, problem = 429, "Rate limit reached. Try again shortly."
    except ProviderTimeout as error:  # before ProviderError, which would also match it
        logger.warning("%s", error)
        status, problem = 504, "The model took too long to answer."
    except ProviderError as error:
        # Log the detail for yourself; don't send it to the caller
        logger.warning("%s", error)
        status, problem = 502, "The model request failed."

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
                "answer": None if problem else reply.text,
                "error": problem,
                "status_code": status,
                "latency_ms": round((time.perf_counter() - started) * 1000),
            }
        )
    except Exception:  # a broken log must not lose the user's answer
        logger.exception("Could not save the request")

    if problem:
        raise HTTPException(status, problem)
    return AskResponse(answer=reply.text, **usage.model_dump())


# Shows everyone's questions: protect or remove this before deploying publicly
@app.get("/requests")
def list_requests(
    store: Annotated[RequestStore, Depends(get_store)],
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> RequestLog:
    totals, items = store.recent(limit)
    return RequestLog(totals=totals, items=items)
