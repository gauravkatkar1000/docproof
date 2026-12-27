"""SQL for collections, documents and search."""
import psycopg
from psycopg.rows import dict_row

from app.config import get_settings

TOP_K = 5


class DuplicateName(ValueError):
    pass


def _vector(values: list[float]) -> str:
    return "[" + ",".join(map(str, values)) + "]"  # pgvector's text form


class KnowledgeStore:
    def __init__(self, database_url: str):
        self.database_url = database_url

    def _connect(self):
        return psycopg.connect(self.database_url, row_factory=dict_row, connect_timeout=10)

    def _all(self, sql: str, *args) -> list[dict]:
        with self._connect() as conn:
            return conn.execute(sql, args).fetchall()

    def _one(self, sql: str, *args) -> dict | None:
        with self._connect() as conn:
            return conn.execute(sql, args).fetchone()

    def list_collections(self) -> list[dict]:
        return self._all(
            "SELECT c.id, c.name, c.system_prompt, count(d.id) AS documents "
            "FROM collections c LEFT JOIN documents d ON d.collection_id = c.id "
            "GROUP BY c.id ORDER BY c.name"
        )

    def get_collection(self, collection_id: int) -> dict | None:
        return self._one("SELECT id, name, system_prompt, "
            "(SELECT count(*) FROM documents WHERE collection_id = c.id) AS documents "
            "FROM collections c WHERE id = %s",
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

    def delete_collection(self, collection_id: int) -> bool:
        return self._one("DELETE FROM collections WHERE id = %s RETURNING id", collection_id) is not None

    def list_documents(self, collection_id: int) -> list[dict]:
        return self._all(
            "SELECT d.id, d.path AS name, d.created_at, count(c.id) AS chunks "
            "FROM documents d LEFT JOIN chunks c ON c.document_id = d.id "
            "WHERE d.collection_id = %s GROUP BY d.id ORDER BY d.path",
            collection_id,
        )

    def find_unchanged(self, collection_id: int, name: str, content_hash: str) -> bool:
        return self._one(
            "SELECT id FROM documents WHERE collection_id = %s AND path = %s AND content_hash = %s AND file IS NOT NULL",
            collection_id, name, content_hash,
        ) is not None

    def replace_document(self, collection_id, name, file, content, content_hash, chunks, vectors) -> None:
        # One transaction: a failure leaves the old version untouched
        with self._connect() as conn:
            conn.execute("DELETE FROM documents WHERE collection_id = %s AND path = %s", (collection_id, name))
            document = conn.execute(
                "INSERT INTO documents (collection_id, path, title, file, content, content_hash) "
                "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                (collection_id, name, name, file, content, content_hash),
            ).fetchone()
            conn.cursor().executemany(
                "INSERT INTO chunks (document_id, chunk_index, heading, content, embedding) "
                "VALUES (%s, %s, %s, %s, %s::vector)",
                [
                    (document["id"], i, heading, text, _vector(vector))
                    for i, ((heading, text), vector) in enumerate(zip(chunks, vectors))
                ],
            )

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
            "WHERE d.collection_id = %s ORDER BY c.embedding <=> %s::vector LIMIT %s",
            collection_id, _vector(vector), limit,
        )


def get_knowledge() -> KnowledgeStore:
    return KnowledgeStore(get_settings().database_url)
