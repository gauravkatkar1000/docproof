# FastAPI Docs Assistant

Ask questions about FastAPI and see what each answer cost in tokens and time.

> **Status: work in progress.** Answers currently come from the model's own training.
> Retrieval over the FastAPI documentation, with sources and "I don't know", is next.

## What works today

- Ask a question from a web page or through the API
- Choose the provider (Gemini or Groq) and model
- Every request is saved with its tokens, latency and cost at paid-tier prices
- Clear errors for bad input, rate limits, provider failures and timeouts

## How it fits together

```mermaid
flowchart LR
    B[Browser] --> W[Next.js :3000]
    W -- /api/* --> A[FastAPI :8000]
    A --> P{Provider interface}
    P --> G[Gemini]
    P --> Q[Groq]
    A --> D[(Neon Postgres + pgvector)]
```

The browser only talks to Next.js, which forwards `/api/*` to FastAPI. API keys stay on
the server.

## Run it locally

You need Python 3.13, Node 24, a [Neon](https://neon.com) database and a
[Gemini API key](https://aistudio.google.com/apikey). A
[Groq key](https://console.groq.com/keys) is optional.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt

cp .env.example .env          # then fill in DATABASE_URL and GEMINI_API_KEY
python -m scripts.init_db     # creates the tables; safe to run again

uvicorn app.main:app --reload --reload-dir app
```

In a second terminal:

```bash
cd web
npm install
npm run dev
```

Open <http://localhost:3000>. The API's own docs are at <http://localhost:8000/docs>.

To run the API in Docker instead:

```bash
docker build -t docs-assistant .
docker run --rm --env-file .env -p 8000:8000 docs-assistant
```

## Settings

| Variable | Needed | Meaning |
|---|---|---|
| `DATABASE_URL` | Yes | Neon connection string (use the pooled one) |
| `GEMINI_API_KEY` | For Gemini | |
| `GROQ_API_KEY` | For Groq | |
| `DEFAULT_LLM_PROVIDER` | No | `gemini` (default) or `groq` |

Only providers with a key are offered in the UI.

## API

| Route | Does |
|---|---|
| `GET /health` | Says the process is up; doesn't touch the database |
| `GET /providers` | Providers and models that can be picked, and why others can't |
| `POST /ask` | `{"question": "...", "provider": "...", "model": "..."}`; the last two are optional |
| `GET /requests` | Totals and recent requests |

| Status | When |
|---|---|
| 400 | Blocked or unknown model, or a provider without a key |
| 422 | Empty or over 2,000 character question, or an unknown provider |
| 429 | The provider's rate limit was hit |
| 502 | The provider failed or returned nothing |
| 504 | The provider took too long |

## Project layout

| Path | Holds |
|---|---|
| `app/main.py` | Routes |
| `app/providers/` | One interface, one file per provider |
| `app/models.py` | Model list, prices and why some are blocked |
| `app/store.py` | SQL for the request log |
| `db/schema.sql` | Tables |
| `web/` | Next.js page |
| `tests/` | Run with `python -m pytest`; no network or API keys needed |

To add a provider, write a class with `model` and `generate()`, add it in
`app/providers/__init__.py` and `app/config.py`, and list its models in `app/models.py`.

## Known limits

- `GET /requests` shows everyone's questions. It must be protected before any public
  deployment.
- Free tiers can use prompts to improve their products, so don't send private data.
- Prices and model limits in `app/models.py` were checked on 27 December 2026.

## Roadmap

1. Load the FastAPI docs, split them into chunks and embed them
2. Answer from the closest chunks, with sources
3. Keyword plus vector search, then reranking
4. A 50-question test set comparing the search methods
