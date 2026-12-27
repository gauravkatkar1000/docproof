-- pgvector adds the "vector" column type and the distance operators
CREATE EXTENSION IF NOT EXISTS vector;

-- One row per documentation page
CREATE TABLE IF NOT EXISTS documents (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    path         text NOT NULL UNIQUE,   -- used to cite the source
    title        text NOT NULL,
    content      text NOT NULL,
    content_hash text NOT NULL,          -- unchanged hash means no need to re-embed
    created_at   timestamptz NOT NULL DEFAULT now()
);

-- Many rows per page: the pieces that get searched
CREATE TABLE IF NOT EXISTS chunks (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id bigint NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    chunk_index int  NOT NULL,           -- position within the page
    heading     text,
    content     text NOT NULL,
    embedding   vector(768),             -- empty until the chunk is embedded
    UNIQUE (document_id, chunk_index)
);

-- One row per question sent to the model, including failed ones
CREATE TABLE IF NOT EXISTS requests (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at    timestamptz NOT NULL DEFAULT now(),
    question      text    NOT NULL,
    answer        text,                  -- empty when the request failed
    error         text,
    status_code   int     NOT NULL,
    model         text    NOT NULL,
    input_tokens  int     NOT NULL DEFAULT 0,
    output_tokens int     NOT NULL DEFAULT 0,  -- includes thinking tokens
    cost_usd      numeric(12, 8) NOT NULL DEFAULT 0,  -- at paid-tier prices, when asked
    latency_ms    int     NOT NULL
);

-- Added later: CREATE TABLE IF NOT EXISTS won't change a table that already exists
ALTER TABLE requests ADD COLUMN IF NOT EXISTS system_prompt text;

-- Collections: separate sets of documents, each with its own instructions
CREATE TABLE IF NOT EXISTS collections (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name          text NOT NULL UNIQUE,
    system_prompt text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- A file name only needs to be unique inside its collection
ALTER TABLE documents ADD COLUMN IF NOT EXISTS collection_id bigint
    NOT NULL REFERENCES collections (id) ON DELETE CASCADE;
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_path_key;
-- Not unique: an old version stays searchable while its replacement is being indexed
DROP INDEX IF EXISTS documents_collection_path;
CREATE INDEX IF NOT EXISTS documents_collection_name ON documents (collection_id, path);

ALTER TABLE requests ADD COLUMN IF NOT EXISTS collection text;  -- name at the time of asking
ALTER TABLE requests ADD COLUMN IF NOT EXISTS sources jsonb;
-- The id, so a project's history isn't mixed with a later project of the same name.
-- No foreign key: history stays after a project is deleted.
ALTER TABLE requests ADD COLUMN IF NOT EXISTS collection_id bigint;
UPDATE requests r SET collection_id = c.id FROM collections c
    WHERE r.collection_id IS NULL AND r.collection = c.name AND r.created_at >= c.created_at;

-- The uploaded file itself, so it can be opened again
ALTER TABLE documents ADD COLUMN IF NOT EXISTS file bytea;

-- One row per attempt that counts towards a limit
CREATE TABLE IF NOT EXISTS hits (
    kind       text        NOT NULL,   -- "ask" or "bad_password"
    client     text        NOT NULL,   -- hash of the caller's address, not the address
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hits_recent ON hits (kind, created_at);

-- One test run of a prompt. A prompt can only be saved after its run is complete.
CREATE TABLE IF NOT EXISTS eval_runs (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at    timestamptz NOT NULL DEFAULT now(),
    collection_id bigint NOT NULL REFERENCES collections (id) ON DELETE CASCADE,
    system_prompt text NOT NULL,
    questions     jsonb NOT NULL,
    results       jsonb NOT NULL DEFAULT '[]'
);
-- Which documents and questions the run saw, so an outdated run can't allow a save
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS fingerprint text NOT NULL DEFAULT '';
-- Models and chunking used, so a changed score can be explained
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS setup jsonb NOT NULL DEFAULT '{}';

-- Test cases edited in the app; NULL means use app/evals/<project>.json
ALTER TABLE collections ADD COLUMN IF NOT EXISTS eval_cases jsonb;

-- Milliseconds spent in each step of answering; empty for requests saved before this existed
ALTER TABLE requests ADD COLUMN IF NOT EXISTS timings jsonb;

-- When a run last asked for a case, so a run that is still going isn't offered for resuming
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS active_at timestamptz;

-- The chat a question belongs to, so follow-ups can be given the earlier turns
ALTER TABLE requests ADD COLUMN IF NOT EXISTS session_id uuid;
CREATE INDEX IF NOT EXISTS requests_session ON requests (session_id);

-- Hash of the key held by the browser that created a project; NULL means only the admin can change it
ALTER TABLE collections ADD COLUMN IF NOT EXISTS owner_key text;

-- Which browser asked (a hash of its random id), so visitors see only their own history
ALTER TABLE requests ADD COLUMN IF NOT EXISTS visitor text;
CREATE INDEX IF NOT EXISTS requests_visitor ON requests (visitor);

-- History and past runs are listed per project
CREATE INDEX IF NOT EXISTS requests_collection ON requests (collection_id, id);
CREATE INDEX IF NOT EXISTS eval_runs_collection ON eval_runs (collection_id, id);
