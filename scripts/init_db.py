"""Create the tables. Safe to run again. Usage: python -m scripts.init_db"""
from pathlib import Path

import psycopg

from app.config import get_settings

SCHEMA = Path(__file__).resolve().parent.parent / "db" / "schema.sql"


def main() -> None:
    # The "with" block commits if everything works and rolls back on an error
    with psycopg.connect(get_settings().database_url) as conn:
        conn.execute(SCHEMA.read_text())
        rows = conn.execute(
            "SELECT table_name FROM information_schema.tables "
            "WHERE table_schema = 'public' ORDER BY table_name"
        ).fetchall()
    print("Tables:", ", ".join(r[0] for r in rows))


if __name__ == "__main__":
    main()
