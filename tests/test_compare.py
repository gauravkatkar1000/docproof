"""Deciding whether a new prompt is good enough to save, and grading one question."""
import pytest

from app.evaluation import baseline, compare, run_question, slug
from app.providers import Reply
from app.rerank import Reranker


def results(*passed):
    return [{"question": f"q{n}", "passed": p} for n, p in enumerate(passed)]


@pytest.mark.parametrize(
    "new, old, verdict, broken",
    [
        ([1, 1, 1, 1, 1], [1, 1, 1, 1, 1], "ok", []),
        ([1, 1, 1, 1, 1], [1, 1, 1, 1, 0], "ok", []),  # better
        ([1, 1, 1, 1, 0], [1, 1, 1, 1, 1], "block", ["q4"]),  # worse
        ([1, 1, 1, 0, 1], [1, 1, 1, 1, 0], "warn", ["q3"]),  # same score, different failure
        ([1, 0, 0, 0, 0], [1, 0, 0, 0, 0], "warn", []),  # not worse, but poor
        ([1, 1, 1, 1, 1], None, "warn", []),  # nothing to compare with
    ],
)
def test_verdicts(new, old, verdict, broken):
    outcome = compare(results(*new), None if old is None else results(*old))
    assert (outcome["verdict"], outcome["newly_failing"]) == (verdict, broken)
    assert bool(outcome["message"]) == (verdict != "ok")


def test_only_shared_questions_are_compared():
    old = results(1, 1) + [{"question": "removed", "passed": True}]
    new = results(1, 1) + [{"question": "added", "passed": False}]
    assert compare(new, old)["verdict"] != "block"


def test_baseline_looks_only_at_earlier_runs():
    class Knowledge:
        def get_collection(self, i):
            return {"system_prompt": "p"}

    class Evals:
        def last_complete(self, i, prompt, before_id):
            return {"id": 3} if before_id > 3 else None

    assert baseline({"id": 3, "collection_id": 1}, Knowledge(), Evals()) is None
    assert baseline({"id": 4, "collection_id": 1}, Knowledge(), Evals()) == {"id": 3}


class Search:
    def search(self, collection_id, vector, limit=5):
        return [{"document": "HR_Policy_01.docx", "heading": "Gifts", "content": "no cash"}]


class Embedder:
    def embed_query(self, text):
        return [0.0]


class Model:
    def __init__(self, verdict):
        self.verdict, self.systems = verdict, []

    def generate(self, prompt, system=""):
        self.systems.append(system)
        return Reply(self.verdict if "Answer to grade" in prompt else "No [1].", 1, 1)


def grade(verdict, document="Policy_01", sections=("Gifts",)):
    case = {"question": "q", "expected": "e", "document": document, "sections": list(sections)}
    model = Model(verdict)
    return run_question(case, 1, "PROMPT", Search(), Embedder(), Reranker("", "m"), model), model


@pytest.mark.parametrize(
    "verdict, passed, reason",
    [("PASS", True, ""), ("pass", True, ""), ("**PASS**", True, ""), ("Verdict: PASS.", True, ""), ("Passable", False, "Passable"), ("FAIL: invented a number", False, "invented a number"), ("unsure", False, "unsure")],
)
def test_grading(verdict, passed, reason):
    result, _ = grade(verdict)
    assert (result["passed"], result["reason"]) == (passed, reason)


@pytest.mark.parametrize(
    "document, sections, found",
    [("Policy_01", ["Gifts"], True), ("Policy_02", ["Gifts"], False), ("Policy_01", ["Leave"], False), (None, [], None)],
)
def test_right_section_retrieved(document, sections, found):
    assert grade("PASS", document, sections)[0]["found"] is found


def test_the_answer_uses_the_tested_prompt_plus_the_fixed_rules():
    _, model = grade("PASS")
    assert model.systems[0].startswith("PROMPT") and "numbered sources" in model.systems[0]


def test_project_names_become_file_names():
    assert slug("HR Policies") == "hr-policies"
    assert slug(" R&D: 2026! ") == "r-d-2026"


def test_an_empty_answer_fails_without_asking_the_judge():
    class Silent:
        def generate(self, prompt, system=""):
            assert "Answer to grade" not in prompt
            return Reply("  ", 1, 0)

    case = {"question": "q", "expected": "Declines.", "document": None, "sections": []}
    result = run_question(case, 1, "p", Search(), Embedder(), Reranker("", "m"), Silent())
    assert not result["passed"]
