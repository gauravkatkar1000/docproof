import pytest

from app.limits import Limiter, exceeded

PASSWORD = "test-password"


@pytest.fixture(autouse=True)
def no_database_limits(monkeypatch):
    """Tests run without a database: limits are counted in memory."""
    hits: list[tuple[str, str]] = []

    def attempt(self, kind, client, caps, counts_as_hit=lambda: True):
        mine = sum(1 for k, c in hits if (k, c) == (kind, client))
        everyone = sum(1 for k, _ in hits if k == kind)
        counts = {"per_minute": mine, "per_day": mine, "total_per_minute": everyone, "total_per_day": everyone}
        reached = exceeded(counts, caps)
        if reached is None and counts_as_hit():
            hits.append((kind, client))
        return reached

    monkeypatch.setattr(Limiter, "attempt", attempt)
    monkeypatch.setenv("ADMIN_PASSWORD", PASSWORD)
    monkeypatch.setenv("DATABASE_URL", "unused")
    return hits
