# DocProof

Upload documents into collections and ask questions answered from them, with sources.

**Live demo:** <https://docproof-ai.vercel.app>. Open the HR Policies project and ask a question.
Visitors get a few questions a day, because it runs on free model quotas.

> **Status: live demo, actively improved.** The latest full eval runs on the live site (28 December 2026,
> 3.5 Flash-Lite, with the current instructions) passed 29 of 30 HR test cases (59 of 60 answer
> points) and 19 of 20 SDE onboarding cases (39 of 40), with no invented facts and no citation
> problems. One HR answer left out part of the termination rules, and one SDE answer replied in
> English to a Hinglish question. Treat the score as optimistic: search
> settings, prompt and grader were tuned against the cases themselves, on one small document set.

## What works today

- Separate projects (collections in the API), each with its own documents and instructions
- No sign-up: visitors ask, read and browse the eval results. Only the admin creates projects,
  uploads or deletes files, edits test cases, runs evals and saves instructions. The home page
  has a one-line link that emails a request for access
- Each browser sees its own question history; the admin sees everyone's
- Open any uploaded file beside the chat; DOCX is shown as a preview
- Click a citation such as [1] to open the document at that section, highlighted (DOCX and
  Markdown; a PDF opens at the cited page, without highlighting)
- A loader covers the page until the projects arrive, and another the scores, so nothing
  appears half filled; deleting a document, project or test case shows one too
- One page shows every project's latest eval score, with a link into each one's results
- A short "How it works, and why" section on the home page, with scores read from stored runs
- A second demo button for an SDE Best Practices project, shown when that project exists
- Sample questions on the HR demo, a Back button on inner screens, and a compact phone layout
- Upload PDF, DOCX, Markdown or text; each file shows its indexing status
- Answers show which documents they cited and which were only searched
- A public **Results** page per project, built from stored eval runs: score over time, kinds of
  case, failures and step timings
- An **Evals** screen per project: opens on the results, with earlier runs and the test cases; the admin runs them
- A changed project prompt can only be saved after its evals have run. It is
  refused if it passes fewer questions than the saved one, with a warning for smaller problems
- Each project has a History panel of its questions; each entry keeps its tokens, cost and
  timings under **How this was answered**. Totals are on the Usage page
- Runs that stopped part way are listed for the admin only
- Past eval runs open in a side panel, with green, red and grey bars for passed, failed and not
  run. Test cases explain what each one expects and how it is judged
- When the model is busy or slow, the chat and the eval screens say so; eval runs retry by
  themselves
- History and eval runs show the time spent on embedding, database search, reranking and the model
- Search takes the 20 closest chunks, and Cohere Rerank picks the best 10 (optional)
- Says in plain words when the documents don't cover a question. If a chat opens with only
  "that" or "it" to go on ("what are alternatives to that"), it asks what you mean
- Follow-up questions: a chat remembers its earlier turns, for up to 3 follow-ups, and quotes
  what was said earlier when asked (policy facts still come only from the documents). The
  **Memory rules** button shows the rule behind this, and lets you change it for your own chat.
  Each project can have its own, saved by the admin
- First-time visitors agree that their questions are saved before they can ask
- Ask from a chat-style web page or through the API
- Choose the model. Groq support is in the code but switched off (`GROQ_ENABLED`): its free
  limit was reached often and requests failed
- Edit the system prompt; the rules to answer only from the documents are always added
- Every request is saved with its tokens, latency and cost at paid-tier prices
- Clear errors for bad input, rate limits, provider failures and timeouts. A failed answer says
  this is a demo on free plans and links to the test results; the home page says answers can be wrong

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
docker build -t docproof .
docker run --rm --env-file .env -p 8000:8000 docproof
```

## Deploy

Two Vercel projects from this repository, and a separate Neon branch for production.

1. **Database:** create a Neon branch named `production`. A branch starts with a copy of its
   parent's data. Use its pooled connection string.
2. **API project:** root directory `./`. Vercel finds FastAPI in `app/main.py`. Set
   `DATABASE_URL`, `GEMINI_API_KEY`, `ADMIN_PASSWORD` (a new one), and optionally
   `GEMINI_API_KEY_FALLBACK`, `COHERE_API_KEY_FALLBACK`,
   `COHERE_API_KEY` and `VISITOR_TOTAL_PER_DAY`.
3. **Web project:** root directory `web`. Set `API_URL` to the API project's address before
   building, then redeploy if it changes.

`vercel.json` runs the API in Singapore (`sin1`), next to the database. A question makes
several database trips, so keep the two in the same region.

Visitors can read every document and ask questions, so upload only public or made-up files.
Questions use the same free quotas as evals.

GitHub Actions (`.github/workflows/tests.yml`) runs the backend tests with a throwaway
database, and the web lint, tests and build, on every push and pull request. Vercel deploys
`main` separately and doesn't wait for them, so work on a branch and merge when they pass.

## Settings

| Variable | Needed | Meaning |
|---|---|---|
| `DATABASE_URL` | Yes | Neon connection string (use the pooled one) |
| `GEMINI_API_KEY` | For Gemini | |
| `GEMINI_API_KEY_FALLBACK` | No | Used when the first key is out of quota or refused, for answers, search and evals |
| `GROQ_API_KEY` | For Groq | |
| `GROQ_ENABLED` | No | `false`; set `true` to offer Groq again |
| `COHERE_API_KEY` | No | Turns on reranking. Without it, vector search order is used |
| `COHERE_API_KEY_FALLBACK` | No | Used when the first Cohere key is out of quota or refused |
| `COHERE_RERANK_MODEL` | No | `rerank-v5.0-fast` |
| `ADMIN_PASSWORD` | For changes | Sent as `X-Admin-Password`. If empty, nothing can be changed |
| `DEFAULT_LLM_PROVIDER` | No | `gemini` (default) or `groq` |
| `VISITOR_PER_MINUTE`, `VISITOR_PER_DAY` | No | Questions per visitor (5 and 30) |
| `VISITOR_TOTAL_PER_DAY` | No | Questions from all visitors together (300) |
| `API_URL` | When deployed | Set for the web app: where FastAPI runs |

Only providers with a key are offered in the UI.

## Evals

Open a project and click **Evals** to run them, look at earlier runs or edit the test cases.
Cases start from `app/evals/<project-name>.json` (lowercase, with dashes). Once edited in the
app they are stored in the database, until **Reset to file**. A project with no cases can't
change its prompt. Search-only, first-N and no-rerank runs are trials: they can't approve a
prompt and nothing is compared against them.

Each case has an `id` (keep it stable), a `type`, the `expected` behaviour, essential
`sections` by document, and optionally `optional` sections, `must_include` and
`must_not_include`. Search keeps 10 chunks, so don't require more than 10 sections.

| Score | Meaning |
|---|---|
| Retrieval 0, 1, 2 | None, some or all essential sections were retrieved |
| Answer 0, 1, 2 | Wrong, partly right, right (graded by a second model call) |
| Invented, citations | Flagged separately; either one fails the case |

A new prompt is refused if it scores fewer points than the saved one or invents a fact
where that one didn't. Only runs on the same documents and test cases are compared; after either
changes, there is a warning and nothing to block against. Each run records the models and chunking used.

```bash
python -m scripts.run_eval --search-only              # embeddings and reranking only
python -m scripts.run_eval --search-only --no-rerank  # what does reranking add?
python -m scripts.run_eval                            # also answers and grades
python -m scripts.run_eval --prompt-file new.txt      # try a prompt before saving it
```

Reports go to `eval-results/`. Read a few answers there to check the grader, and repeat
close results: model grading varies. A full run of 30 cases makes about 30 embedding, 30
rerank and 60 model calls, which aren't counted in History. It waits at rate limits, and tries again when the
model is busy.

`sample-data/injection-test.md` holds hidden instructions. To test that they are ignored,
upload it to a separate project named **Injection Test**.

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
| `POST /ask` | `{"question": "...", "collection_id": 1, "provider": "...", "model": "...", "system_prompt": "..."}`; `question` and `collection_id` are required |
| `GET /requests` | Totals and recent requests for your `X-Visitor-Key` (admin: all); `?collection_id=` for one project |
| `GET /admin/check` | 204 if the password is right (**admin**) |
| `GET /collections` | List collections |
| `POST /collections` | Create one (**admin**) |
| `PATCH /collections/{id}` | Save instructions, needs `eval_run_id` (**admin**) |
| `PUT /collections/{id}/memory-rules` | Save the project's memory rules; `null` for the default (**admin**) |
| `DELETE /collections/{id}` | Delete (**admin**) |
| `POST /collections/{id}/evals` | Start a run: `system_prompt`, optional `mode`, `rerank`, `limit`, `model` (**admin**) |
| `GET /collections/{id}/evals`, `GET /evals/{id}` | Past runs, and one run |
| `GET /collections/{id}/eval-results` | Full runs with their cases, for the results page |
| `POST /evals/{id}/next` | Run the next test case (**admin**) |
| `GET /collections/{id}/eval-cases` | Test cases |
| `PUT /collections/{id}/eval-cases` | Edit them (**admin**) |
| `DELETE /collections/{id}/eval-cases` | Reset to the file (**admin**) |
| `GET /collections/{id}/documents` | List documents |
| `POST /collections/{id}/documents` | Upload, up to 4 MB and 300 chunks; a new version replaces the old (**admin**) |
| `POST /documents/{id}/process` | Embed the next 40 chunks; repeat until `ready` equals `chunks` (**admin**) |
| `GET /documents/{id}/file` | View the uploaded file (`?download=1` to save it, `?section=` to highlight one) |
| `DELETE /documents/{id}` | Remove a document (**admin**) |

All visitors together get `VISITOR_TOTAL_PER_DAY` questions in 24 hours, after which they are
told to come back tomorrow. The admin isn't limited.

Send the same `session_id` (a UUID) to ask follow-ups; a fifth question returns 409.
Search uses the earlier questions too, and the evals don't cover follow-ups yet.

`POST /ask` needs a `collection_id`: it answers from that project's documents, not as a general
chatbot.
A `system_prompt` sent with a question applies to that question only, and so does `memory_rules`
(follow-ups only; `""` sends none).

| Status | When |
|---|---|
| 400 | Blocked or unknown model, a provider without a key, or an empty collection |
| 401 | Missing or wrong admin password |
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
| `app/prompts.py` | The shared rules and the grader prompt |
| `app/timing.py` | Times each step of an answer |
| `app/store.py` | SQL for the request log |
| `app/db.py` | Pooled database connections |
| `app/auth.py`, `app/limits.py` | Admin password and request limits |
| `app/viewer.py` | Safe display of uploaded files |
| `app/evaluation.py`, `app/evals/` | Grading, and each project's test questions |
| `app/conversation.py` | What a follow-up question is given from earlier in the chat |
| `app/rerank.py` | Reorders search results, keeps the best 10 |
| `db/schema.sql` | Tables |
| `web/` | Next.js page, and the social preview image |
| `tests/`, `web/tests/` | Backend and frontend tests |

To add a provider, write a class with `model` and `generate()`, add it in
`app/providers/__init__.py` and `app/config.py`, and list its models in `app/models.py`.

## Known limits

- No user accounts: one shared admin password.
- Nothing is private. Everyone can see every project and read its files.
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

1. Keyword plus vector search
2. More test questions, kept aside and not used for tuning
3. A results table comparing vector, hybrid and reranked search (recall@k, MRR)
4. Private documents
