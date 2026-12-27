"""Database access for the request log. SQL lives here, not in the routes."""
import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.config import get_settings


class RequestStore:
    def __init__(self, database_url: str):
        self.database_url = database_url

    def _connect(self):
        return psycopg.connect(self.database_url, row_factory=dict_row, connect_timeout=10)

    def save(self, record: dict) -> None:
        # %(name)s placeholders: values are sent separately from the SQL,
        # so a question can never be run as SQL (no SQL injection)
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO requests (question, system_prompt, collection, sources, answer, error, status_code, model,
                    input_tokens, output_tokens, cost_usd, latency_ms)
                VALUES (%(question)s, %(system_prompt)s, %(collection)s, %(sources)s, %(answer)s, %(error)s, %(status_code)s, %(model)s,
                    %(input_tokens)s, %(output_tokens)s, %(cost_usd)s, %(latency_ms)s)
                """,
                {**record, "sources": Jsonb(record["sources"])},
            )

    def recent(self, limit: int) -> tuple[dict, list[dict]]:
        with self._connect() as conn:
            totals = conn.execute(
                """
                SELECT count(*) AS requests,
                       coalesce(sum(input_tokens), 0) AS input_tokens,
                       coalesce(sum(output_tokens), 0) AS output_tokens,
                       coalesce(sum(cost_usd), 0) AS cost_usd
                FROM requests
                """
            ).fetchone()
            items = conn.execute(
                "SELECT * FROM requests ORDER BY id DESC LIMIT %s", (limit,)
            ).fetchall()
        return totals, items


def get_store() -> RequestStore:
    return RequestStore(get_settings().database_url)
