"""Database access for the request log. SQL lives here, not in the routes."""
import psycopg
from psycopg.types.json import Jsonb

from app.config import get_settings
from app.db import connect


class RequestStore:
    def __init__(self, database_url: str):
        self.database_url = database_url

    def _connect(self):
        return connect(self.database_url)

    def save(self, record: dict) -> None:
        # %(name)s placeholders: values are sent separately from the SQL,
        # so a question can never be run as SQL (no SQL injection)
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO requests (question, system_prompt, collection, collection_id, sources, answer, error, status_code, model,
                    input_tokens, output_tokens, cost_usd, latency_ms, timings, session_id, visitor)
                VALUES (%(question)s, %(system_prompt)s, %(collection)s, %(collection_id)s, %(sources)s, %(answer)s, %(error)s, %(status_code)s, %(model)s,
                    %(input_tokens)s, %(output_tokens)s, %(cost_usd)s, %(latency_ms)s, %(timings)s, %(session_id)s, %(visitor)s)
                """,
                {**record, "sources": Jsonb(record["sources"]), "timings": Jsonb(record.get("timings")),
                 "session_id": record.get("session_id"), "visitor": record.get("visitor")},
            )

    def session_turns(self, session_id, collection_id: int | None) -> list[dict]:
        """The answered questions of one chat, oldest first. Failed ones don't count."""
        with self._connect() as conn:
            return conn.execute(
                "SELECT question, answer FROM requests WHERE session_id = %s "
                "AND collection_id IS NOT DISTINCT FROM %s AND answer IS NOT NULL ORDER BY id",
                (session_id, collection_id),
            ).fetchall()

    def recent(self, limit: int, collection_id: int | None = None, visitor: str | None = None) -> tuple[dict, list[dict]]:
        """Totals and the latest requests. None means any collection, or any visitor."""
        where = (
            "WHERE (%(collection_id)s::bigint IS NULL OR collection_id = %(collection_id)s) "
            "AND (%(visitor)s::text IS NULL OR visitor = %(visitor)s)"
        )
        values = {"collection_id": collection_id, "visitor": visitor, "limit": limit}
        with self._connect() as conn:
            totals = conn.execute(
                f"""
                SELECT count(*) AS requests,
                       coalesce(sum(input_tokens), 0) AS input_tokens,
                       coalesce(sum(output_tokens), 0) AS output_tokens,
                       coalesce(sum(cost_usd), 0) AS cost_usd
                FROM requests {where}
                """,
                values,
            ).fetchone()
            items = conn.execute(
                f"SELECT * FROM requests {where} ORDER BY id DESC LIMIT %(limit)s", values
            ).fetchall()
        return totals, items


def get_store() -> RequestStore:
    return RequestStore(get_settings().database_url)
