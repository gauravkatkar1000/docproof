import socket

import pytest

from app.limits import Limiter, exceeded

PASSWORD = "test-password"


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """No test can reach a model, Cohere or a remote database, so none can spend tokens."""
    real = socket.socket.connect

    def connect(sock, address):
        host = address[0] if isinstance(address, tuple) else "local"
        if host not in ("127.0.0.1", "::1", "localhost", "local"):
            raise RuntimeError(f"A test tried to reach {host}")
        return real(sock, address)

    monkeypatch.setattr(socket.socket, "connect", connect)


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
    for key in ("GEMINI_API_KEY", "GEMINI_API_KEY_FALLBACK", "GROQ_API_KEY", "COHERE_API_KEY", "COHERE_API_KEY_FALLBACK"):
        monkeypatch.setenv(key, "")  # never the real keys from .env
    monkeypatch.setenv("ADMIN_PASSWORD", PASSWORD)
    monkeypatch.setenv("DATABASE_URL", "unused")
    return hits
