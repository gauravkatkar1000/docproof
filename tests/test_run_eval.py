"""The terminal eval runner, with fake models and a fake database."""
import json

import pytest

from app.providers.base import RateLimited
from app.rerank import Reranker
from scripts import run_eval
from tests.test_evals import Embedder, Evals, Knowledge, Model


class Store(Knowledge):
    def list_collections(self):
        return [self.collection]


@pytest.fixture
def runner(monkeypatch, tmp_path):
    knowledge, evals = Store(), Evals()
    monkeypatch.setattr(run_eval, "REPORTS", tmp_path)
    monkeypatch.setattr(run_eval, "get_knowledge", lambda: knowledge)
    monkeypatch.setattr(run_eval, "get_eval_store", lambda: evals)
    monkeypatch.setattr(run_eval, "get_embedder", Embedder)
    monkeypatch.setattr(run_eval, "get_reranker", lambda: Reranker("", "m"))
    monkeypatch.setattr(run_eval, "get_provider", lambda name, model: Model())
    return knowledge, evals, tmp_path


def test_search_only_asks_no_model_and_saves_a_report(runner, monkeypatch, capsys):
    monkeypatch.setattr(run_eval, "get_provider", lambda *a: pytest.fail("no model should be built"))
    assert run_eval.main(["--search-only"]) == 0
    assert "Retrieval:" in capsys.readouterr().out
    report = json.loads(next(runner[2].glob("*.json")).read_text())
    assert len(report["scores"]) == 25 and report["setup"]["reranker"] == "off"
    run_eval.main(["--search-only"])
    assert "Worse than last time: none" in capsys.readouterr().out


def test_full_run_stores_every_result(runner, capsys):
    assert run_eval.main([]) == 0
    assert len(runner[1].runs[1]["results"]) == 25
    assert "Verdict:" in capsys.readouterr().out


def test_a_worse_prompt_file_exits_with_an_error(runner, tmp_path):
    run_eval.main([])
    prompt = tmp_path / "new.txt"
    prompt.write_text("worse")
    assert run_eval.main(["--prompt-file", str(prompt)]) == 1


def test_unknown_project_and_unready_documents(runner):
    assert run_eval.main(["--project", "Nope"]) == 2
    runner[0].unready = lambda collection_id: ["a.pdf"]
    assert run_eval.main([]) == 2


def test_rate_limits_are_waited_out():
    calls, waits = [], []

    def step():
        calls.append(1)
        if len(calls) < 3:
            raise RateLimited("slow")
        return "done"

    assert run_eval.with_retries(step, sleep=waits.append) == "done" and waits == [30, 30]


def test_a_limited_run_is_never_stored(runner, capsys):
    assert run_eval.main(["--limit", "3"]) == 0
    assert runner[1].runs == {}
    assert "of 3, " in capsys.readouterr().out
    assert len(list(runner[2].glob("hr-policies-first3-*.json"))) == 1
