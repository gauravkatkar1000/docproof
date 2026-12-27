import logging
from typing import Annotated

import httpx2
from fastapi import Depends, FastAPI, HTTPException
from google import genai
from google.genai import errors
from pydantic import BaseModel, StringConstraints

from app.config import Settings, get_settings
from app.llm import get_client

logger = logging.getLogger(__name__)

app = FastAPI(title="FastAPI Docs Assistant")


class AskRequest(BaseModel):
    # FastAPI answers 422 by itself when these rules are broken
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class AskResponse(BaseModel):
    answer: str


@app.get("/health")
def health() -> dict[str, str]:
    # Only says the process is up. It skips the database on purpose, so frequent
    # health checks don't keep Neon awake and use up free compute hours.
    return {"status": "ok"}


# Plain "def": the Gemini call blocks, so FastAPI runs this in a thread pool.
# Depends() lets the tests swap in a fake client.
@app.post("/ask")
def ask(
    request: AskRequest,
    client: Annotated[genai.Client, Depends(get_client)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> AskResponse:
    try:
        response = client.models.generate_content(
            model=settings.gemini_model, contents=request.question
        )
    except errors.APIError as error:
        # Log the detail for yourself; don't send it to the caller
        logger.warning("Gemini error %s: %s", error.code, error.message)
        if error.code == 429:
            raise HTTPException(429, "Rate limit reached. Try again shortly.")
        raise HTTPException(502, "The model request failed.")
    except httpx2.HTTPError as error:  # timeouts and network failures
        logger.warning("Could not reach Gemini: %r", error)
        raise HTTPException(502, "Could not reach the model.")

    if not response.text:  # e.g. the reply was blocked
        raise HTTPException(502, "The model returned no answer.")
    return AskResponse(answer=response.text)
