"""How long each step of an answer takes."""
import time
from contextlib import contextmanager


class Timings(dict):
    """Milliseconds by step name: embed, search, rerank, model, judge."""

    @contextmanager
    def step(self, name: str):
        started = time.perf_counter()
        try:
            yield
        finally:  # a step that fails or times out is the one worth knowing about
            self[name] = self.get(name, 0) + round((time.perf_counter() - started) * 1000)
