"""Request limits, counted in Postgres because serverless hosts keep no memory."""
import hashlib
from collections.abc import Callable
from dataclasses import dataclass

from fastapi import Request
from psycopg.rows import tuple_row

from app.config import get_settings
from app.db import connect


def visitor_id(header: str | None) -> str | None:
    """The browser's random id, hashed. Too short to be random means it is ignored."""
    if not header or len(header) < 20:
        return None
    return hashlib.sha256(header.encode()).hexdigest()


def client_id(request: Request) -> str:
    # Behind a proxy the socket address is the proxy's, so read the forwarded one.
    # A caller can fake this header, so every limit also has a cap for everyone.
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    address = forwarded or (request.client.host if request.client else "unknown")
    return hashlib.sha256(address.encode()).hexdigest()[:16]


@dataclass(frozen=True)
class Caps:
    """None means no cap."""

    per_minute: int | None = None  # one visitor
    per_day: int | None = None  # one visitor
    total_per_minute: int | None = None  # everyone together
    total_per_day: int | None = None  # everyone together


def exceeded(counts: dict[str, int], caps: Caps) -> str | None:
    """The name of the first cap already reached."""
    for name, used in counts.items():
        limit = getattr(caps, name)
        if limit is not None and used >= limit:
            return name
    return None


class Limiter:
    def __init__(self, database_url: str):
        self.database_url = database_url

    def attempt(self, kind: str, client: str, caps: Caps, counts_as_hit: Callable[[], bool] = lambda: True) -> str | None:
        """Checks the caps and records the hit as one step.

        Returns the cap that was reached, or None if the caller may go on.
        """
        with connect(self.database_url, tuple_row) as conn:
            # One at a time per kind until commit, so parallel requests can't all slip through
            conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (kind,))
            row = conn.execute(
                """
                SELECT count(*) FILTER (WHERE client = %(client)s AND created_at > statement_timestamp() - interval '1 minute'),
                       count(*) FILTER (WHERE client = %(client)s),
                       count(*) FILTER (WHERE created_at > statement_timestamp() - interval '1 minute'),
                       count(*)
                FROM hits WHERE kind = %(kind)s AND created_at > statement_timestamp() - interval '1 day'
                """,
                {"kind": kind, "client": client},
            ).fetchone()
            names = ["per_minute", "per_day", "total_per_minute", "total_per_day"]
            reached = exceeded(dict(zip(names, row)), caps)
            if reached is None and counts_as_hit():
                conn.execute(
                    "INSERT INTO hits (kind, client, created_at) VALUES (%s, %s, statement_timestamp())",
                    (kind, client),
                )
                conn.execute("DELETE FROM hits WHERE created_at < statement_timestamp() - interval '2 days'")
        return reached


def get_limiter() -> Limiter:
    return Limiter(get_settings().database_url)
