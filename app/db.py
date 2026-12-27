"""Database connections, kept open and reused.

Opening one costs several round trips (TCP, TLS, login), far more than a query.
"""
import atexit
from functools import lru_cache

from psycopg.rows import dict_row, tuple_row
from psycopg_pool import ConnectionPool


@lru_cache
def _pool(database_url: str, row_factory) -> ConnectionPool:
    pool = ConnectionPool(
        database_url,
        min_size=0,  # hold nothing while idle, so a serverless database can sleep
        max_size=5,
        max_idle=60,
        check=ConnectionPool.check_connection,  # the server may have dropped a quiet one
        timeout=15,
        # prepare_threshold=None: Neon's pooled address doesn't keep prepared statements
        kwargs={"row_factory": row_factory, "connect_timeout": 10, "prepare_threshold": None},
        open=True,
    )
    atexit.register(pool.close)  # or a script would end with "couldn't stop thread"
    return pool


def connect(database_url: str, rows=dict_row):
    """Use in "with": commits at the end, rolls back on an error, then returns the connection."""
    return _pool(database_url, rows).connection()
