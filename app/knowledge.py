"""SQL for collections, documents and search."""
import psycopg
from psycopg.types.json import Jsonb

from app.config import get_settings
from app.db import connect

TOP_K = 5


_DROP_UNFINISHED = (
    "DELETE FROM documents d WHERE d.collection_id = %s AND d.path = %s AND d.id <> %s "
    "AND EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = d.id AND c.embedding IS NULL)"
)


class DuplicateName(ValueError):
    pass


def _vector(values: list[float]) -> str:
    return "[" + ",".join(map(str, values)) + "]"  # pgvector's text form


class KnowledgeStore:
    def __init__(self, database_url: str):
        self.database_url = database_url

    def _connect(self):
        return connect(self.database_url)

    def _all(self, sql: str, *args) -> list[dict]:
        with self._connect() as conn:
            return conn.execute(sql, args).fetchall()

    def _one(self, sql: str, *args) -> dict | None:
        with self._connect() as conn:
            return conn.execute(sql, args).fetchone()

    def list_collections(self) -> list[dict]:
        return self._all(
            "SELECT c.id, c.name, c.system_prompt, c.memory_rules, count(d.id) AS documents "
            "FROM collections c LEFT JOIN documents d ON d.collection_id = c.id "
            "GROUP BY c.id ORDER BY c.name"
        )

    def get_collection(self, collection_id: int) -> dict | None:
        return self._one("SELECT id, name, system_prompt, memory_rules, eval_cases, "
            "(SELECT count(*) FROM documents WHERE collection_id = c.id) AS documents "
            "FROM collections c WHERE id = %s",
            collection_id,
        )

    def set_eval_cases(self, collection_id: int, cases: list[dict] | None) -> None:
        self._one(
            "UPDATE collections SET eval_cases = %s WHERE id = %s RETURNING id",
            None if cases is None else Jsonb(cases), collection_id,
        )

    def headings(self, collection_id: int) -> list[dict]:
        return self._all(
            "SELECT d.path AS document, c.heading FROM chunks c JOIN documents d ON d.id = c.document_id "
            "WHERE d.collection_id = %s AND c.heading <> '' "
            "GROUP BY d.path, c.heading ORDER BY d.path, min(c.chunk_index)",
            collection_id,
        )

    def create_collection(self, name: str, system_prompt: str) -> dict:
        try:
            return self._one(
                "INSERT INTO collections (name, system_prompt) VALUES (%s, %s) "
                "RETURNING id, name, system_prompt, 0 AS documents",
                name, system_prompt,
            )
        except psycopg.errors.UniqueViolation as error:
            raise DuplicateName(name) from error

    def set_prompt(self, collection_id: int, system_prompt: str) -> bool:
        return self._one(
            "UPDATE collections SET system_prompt = %s WHERE id = %s RETURNING id",
            system_prompt, collection_id,
        ) is not None

    def set_memory_rules(self, collection_id: int, rules: str | None) -> bool:
        return self._one(
            "UPDATE collections SET memory_rules = %s WHERE id = %s RETURNING id", rules, collection_id
        ) is not None

    def delete_collection(self, collection_id: int) -> bool:
        return self._one("DELETE FROM collections WHERE id = %s RETURNING id", collection_id) is not None

    def list_documents(self, collection_id: int) -> list[dict]:
        return self._all(
            "SELECT d.id, d.path AS name, d.created_at, count(c.id) AS chunks, count(c.embedding) AS ready "
            "FROM documents d LEFT JOIN chunks c ON c.document_id = d.id "
            "WHERE d.collection_id = %s GROUP BY d.id ORDER BY d.path",
            collection_id,
        )

    def progress(self, document_id: int) -> dict | None:
        return self._one(
            "SELECT d.id, d.path AS name, count(c.id) AS chunks, count(c.embedding) AS ready "
            "FROM documents d LEFT JOIN chunks c ON c.document_id = d.id "
            "WHERE d.id = %s GROUP BY d.id",
            document_id,
        )

    def find_same(self, collection_id: int, name: str, content_hash: str) -> int | None:
        """The id of an identical earlier upload, if there is one."""
        found = self._one(
            "SELECT id FROM documents WHERE collection_id = %s AND path = %s AND content_hash = %s "
            "AND file IS NOT NULL ORDER BY id DESC LIMIT 1",
            collection_id, name, content_hash,
        )
        return found["id"] if found else None

    def save_document(self, collection_id, name, file, content, content_hash, chunks) -> int:
        """Stores the file and its chunks. They get embeddings later, in batches."""
        with self._connect() as conn:  # one transaction
            # An earlier upload that never finished is useless now. A finished one stays for now.
            conn.execute(_DROP_UNFINISHED, (collection_id, name, 0))
            document = conn.execute(
                "INSERT INTO documents (collection_id, path, title, file, content, content_hash) "
                "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                (collection_id, name, name, file, content, content_hash),
            ).fetchone()
            conn.cursor().executemany(
                "INSERT INTO chunks (document_id, chunk_index, heading, content) VALUES (%s, %s, %s, %s)",
                [(document["id"], i, heading, text) for i, (heading, text) in enumerate(chunks)],
            )
        return document["id"]

    def pending_chunks(self, document_id: int, limit: int) -> list[dict]:
        return self._all(
            "SELECT id, heading, content FROM chunks WHERE document_id = %s AND embedding IS NULL "
            "ORDER BY chunk_index LIMIT %s",
            document_id, limit,
        )

    def drop_unfinished(self, collection_id: int, name: str, keep: int) -> None:
        with self._connect() as conn:
            conn.execute(_DROP_UNFINISHED, (collection_id, name, keep))

    def save_vectors(self, document_id: int, vectors: list[tuple[int, list[float]]]) -> None:
        with self._connect() as conn:
            conn.cursor().executemany(
                "UPDATE chunks SET embedding = %s::vector WHERE id = %s",
                [(_vector(vector), chunk_id) for chunk_id, vector in vectors],
            )
            # Once nothing is left to embed, the new version takes over from the old, in one step
            conn.execute(
                "DELETE FROM documents old USING documents new WHERE new.id = %s "
                "AND old.collection_id = new.collection_id AND old.path = new.path AND old.id < new.id "
                "AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = new.id AND c.embedding IS NULL)",
                (document_id,),
            )

    def unready(self, collection_id: int) -> list[str]:
        rows = self._all(
            "SELECT d.path FROM documents d WHERE d.collection_id = %s AND EXISTS "
            "(SELECT 1 FROM chunks c WHERE c.document_id = d.id AND c.embedding IS NULL) ORDER BY d.path",
            collection_id,
        )
        return [row["path"] for row in rows]

    def get_file(self, document_id: int) -> dict | None:
        return self._one(
            "SELECT path AS name, file FROM documents WHERE id = %s AND file IS NOT NULL", document_id
        )

    def delete_document(self, document_id: int) -> bool:
        return self._one("DELETE FROM documents WHERE id = %s RETURNING id", document_id) is not None

    def search(self, collection_id: int, vector: list[float], limit: int = TOP_K) -> list[dict]:
        # <=> is cosine distance. The WHERE keeps other collections out of the results.
        return self._all(
            "SELECT d.id AS document_id, d.path AS document, c.heading, c.content "
            "FROM chunks c JOIN documents d ON d.id = c.document_id "
            # Half-indexed documents are left out entirely, so an answer never rests on part of one
            "WHERE d.collection_id = %s AND NOT EXISTS "
            "(SELECT 1 FROM chunks p WHERE p.document_id = d.id AND p.embedding IS NULL) "
            "ORDER BY c.embedding <=> %s::vector LIMIT %s",
            collection_id, _vector(vector), limit,
        )


def get_knowledge() -> KnowledgeStore:
    return KnowledgeStore(get_settings().database_url)
