import pytest

from app.timing import Timings


def test_a_step_is_timed_even_when_it_fails_and_repeats_add_up(monkeypatch):
    clock = iter([0.0, 0.2, 1.0, 1.3])
    monkeypatch.setattr("app.timing.time.perf_counter", lambda: next(clock))
    timings = Timings()
    with timings.step("model"):
        pass
    with pytest.raises(RuntimeError), timings.step("model"):
        raise RuntimeError
    assert timings == {"model": 500}
