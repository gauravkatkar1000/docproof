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
