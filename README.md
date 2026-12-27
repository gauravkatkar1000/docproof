# Docs Assistant

Upload documents into collections and ask questions answered from them, with sources.

> **Status: work in progress.** Search quality hasn't been measured yet, and the evals have
> only been run with fake models.

## What works today

- Separate projects (collections in the API), each with its own documents and instructions
- Visitors can ask and read; an admin password is needed to change anything or see history
- Open any uploaded file beside the chat; DOCX is shown as a preview
- Upload PDF, DOCX, Markdown or text; each file shows its indexing status
- Answers show which documents they cited and which were only searched
- A changed project prompt can only be saved after its evals have run (admin). It is
  refused if it passes fewer questions than the saved one, with a warning for smaller problems
- Each project has a History panel with its own questions, tokens and cost (admin)
- Search takes the 10 closest chunks, and Cohere Rerank picks the best 5 (optional)
- Says it doesn't know when the documents don't cover a question
- Ask from a chat-style web page or through the API
- Choose the provider (Gemini or Groq) and model
- Edit the system prompt, or clear it to compare answers without one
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
    A --> E[Gemini embeddings]
    A -. optional .-> C[Cohere Rerank]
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

cp .env.example .env          # fill in DATABASE_URL, GEMINI_API_KEY, ADMIN_PASSWORD
python -m scripts.init_db     # creates the tables; safe to run again

uvicorn app.main:app --reload --reload-dir app
```

In a second terminal:

```bash
cd web
npm install
npm run dev
```

Open <http://localhost:3000> and click **Admin** to sign in before creating a project.
Run `init_db` again after pulling changes to `db/schema.sql`. The API's own docs are at <http://localhost:8000/docs>.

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
| `COHERE_API_KEY` | No | Turns on reranking. Without it, vector search order is used |
| `COHERE_RERANK_MODEL` | No | `rerank-v5.0-fast` |
| `ADMIN_PASSWORD` | For changes | Sent as `X-Admin-Password`. If empty, nothing can be changed |
| `DEFAULT_LLM_PROVIDER` | No | `gemini` (default) or `groq` |
| `VISITOR_PER_MINUTE`, `VISITOR_PER_DAY` | No | Questions per visitor (5 and 30) |
| `VISITOR_TOTAL_PER_DAY` | No | Questions from all visitors together (300) |
| `API_URL` | When deployed | Set for the web app: where FastAPI runs |

Only providers with a key are offered in the UI.

## Evals

Test questions for a project live in `app/evals/<project-name>.json` (lowercase, with
dashes). Each run searches and answers as the app does; a second model call grades the
answer. A project without a test file can't change its prompt. A run of 10 questions makes
about 10 embedding, 10 rerank and 20 model calls; these aren't counted in History.

## Tests

```
pytest --cov=app                    # backend
cd web && npm run test:coverage     # frontend
```

Neither calls a model or uses a key: network access is blocked and the API is faked.

The SQL tests are skipped unless you give them a throwaway local database, which they erase:

```
docker run -d --name test-db -e POSTGRES_PASSWORD=test -p 127.0.0.1:5433:5432 pgvector/pgvector:pg17   # later: docker start test-db
TEST_DATABASE_URL=postgresql://postgres:test@localhost:5433/postgres pytest tests/test_sql.py
```

## API

Routes marked **admin** need the `X-Admin-Password` header.

| Route | Does |
|---|---|
| `GET /health` | Says the process is up; doesn't touch the database |
| `GET /providers` | Providers and models that can be picked, and why others can't |
| `POST /ask` | `{"question": "...", "provider": "...", "model": "...", "system_prompt": "..."}`; only `question` is required |
| `GET /requests` | Totals and recent requests; `?collection_id=` for one project (**admin**) |
| `GET /admin/check` | 204 if the password is right (**admin**) |
| `GET /collections` | List collections |
| `POST /collections` | Create one (**admin**) |
| `PATCH`, `DELETE /collections/{id}` | Save instructions (needs `eval_run_id`), or delete (**admin**) |
| `POST /collections/{id}/evals` | Start an eval of a prompt (**admin**) |
| `POST /evals/{id}/next` | Run the next test question (**admin**) |
| `GET /collections/{id}/documents` | List documents |
| `POST /collections/{id}/documents` | Upload, up to 4 MB and 300 chunks (**admin**) |
| `POST /documents/{id}/process` | Embed the next 40 chunks; repeat until `ready` equals `chunks` (**admin**) |
| `GET /documents/{id}/file` | View the uploaded file (`?download=1` to save it) |
| `DELETE /documents/{id}` | Remove a document (**admin**) |

`POST /ask` also takes `collection_id`. Without it, the model answers from its own knowledge.
Sending `system_prompt` is admin only.

| Status | When |
|---|---|
| 400 | Blocked or unknown model, a provider without a key, or an empty collection |
| 401 | Missing or wrong admin password |
| 403 | A visitor tried to change the system prompt |
| 404 | Unknown collection or document |
| 409 | Collection name already taken |
| 413 | File or document too large |
| 422 | Empty or over 2,000 character question, or an unknown provider |
| 429 | A provider limit, visitor limit or wrong-password limit was hit |
| 502 | The provider failed or returned nothing |
| 504 | The provider took too long |

## Project layout

| Path | Holds |
|---|---|
| `app/main.py` | Routes |
| `app/providers/` | One interface, one file per provider |
| `app/ingest/` | Text extraction and chunking |
| `app/embeddings.py`, `app/knowledge.py` | Embeddings, and SQL for documents and search |
| `app/models.py` | Model list, prices and why some are blocked |
| `app/prompts.py` | The default system prompt |
| `app/store.py` | SQL for the request log |
| `app/auth.py`, `app/limits.py` | Admin password and request limits |
| `app/viewer.py` | Safe display of uploaded files |
| `app/evaluation.py`, `app/evals/` | Grading, and each project's test questions |
| `app/rerank.py` | Reorders search results, keeps the best 5 |
| `db/schema.sql` | Tables |
| `web/` | Next.js page |
| `tests/`, `web/tests/` | Backend and frontend tests |

To add a provider, write a class with `model` and `generate()`, add it in
`app/providers/__init__.py` and `app/config.py`, and list its models in `app/models.py`.

## Known limits

- One shared admin password, not user accounts. Visitors can ask and read all documents.
- Per-visitor limits use the forwarded IP address, which can be faked. The shared daily
  limit is the real protection. A flood of wrong passwords can lock the admin out
  for as long as it lasts.
- Document text is sent to the model providers. `sample-data/` is fictional.
- Scanned PDFs aren't read (no OCR).
- A document isn't searched until it is fully indexed. When you upload a new version of a
  file, the old one stays in use until the new one is ready.
- Indexing is driven by the page. If it is closed midway, press Resume.
- Free tiers can use prompts to improve their products, so don't send private data.
- Prices and model limits in `app/models.py` were checked on 27 December 2026.

## Roadmap

1. Review the test questions, then run the first real eval
2. A command that scores search alone, to measure what reranking adds
3. Keyword plus vector search
4. Per-project permissions, then deployment
