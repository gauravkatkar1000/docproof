"""Deciding whether a new prompt is good enough to save, and grading one question."""
import json

import pytest

from app.evaluation import baseline, compare, run_question, search, slug
from app.providers import ProviderError, RateLimited, Reply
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
        def last_complete(self, i, prompt, before_id, seen=None):
            return {"id": 3} if before_id > 3 else None

    assert baseline({"id": 3, "collection_id": 1}, Knowledge(), Evals()) is None
    assert baseline({"id": 4, "collection_id": 1}, Knowledge(), Evals()) == {"id": 3}


class Search:
    def search(self, collection_id, vector, limit=5):
        return [{"document": "HR_Policy_01.docx", "heading": "Gifts", "content": "no cash"}]


class Embedder:
    def embed_query(self, text):
        return [0.0]


def judged(**changes):
    return json.dumps({"score": 2, "invented": False, "citations_ok": True, "reason": "", **changes})


class Model:
    def __init__(self, verdict, answer):
        self.verdict, self.answer, self.systems, self.graded = verdict, answer, [], ""

    def generate(self, prompt, system=""):
        self.systems.append(system)
        if "Answer to grade" not in prompt:
            return Reply(self.answer, 1, 1)
        self.graded = prompt
        return Reply(self.verdict, 1, 1)


def grade(verdict, sections={"Policy_01": ["Gifts"]}, answer="No [1]."):
    case = {"id": "E01", "question": "q", "type": "direct", "expected": "e", "sections": sections,
            "must_include": ["a date"], "must_not_include": ["guess"]}
    model = Model(verdict, answer)
    return run_question(case, 1, "PROMPT", Search(), Embedder(), Reranker("", "m"), model), model


@pytest.mark.parametrize(
    "grade_given, passed",
    [
        ({}, True),
        ({"score": 1}, False),
        ({"score": 0}, False),
        ({"invented": True}, False),
        ({"citations_ok": False}, False),
    ],
)
def test_passing_needs_full_marks_no_inventions_and_good_citations(grade_given, passed):
    result, _ = grade(judged(**grade_given))
    assert result["passed"] is passed


@pytest.mark.parametrize("reply", ["PASS", "{not json}", '{"score": 5, "invented": false, "citations_ok": true}', "{}"])
def test_an_unreadable_grade_is_an_error_not_a_failure(reply):
    with pytest.raises(ProviderError):
        grade(reply)


def test_a_grade_wrapped_in_text_is_still_read():
    assert grade(f"```json\n{judged()}\n```")[0]["passed"]


def test_citing_a_source_that_was_not_given_fails():
    result, _ = grade(judged(), answer="Yes [4].")
    assert not result["citations_ok"] and not result["passed"]


def test_the_grader_sees_the_checklist():
    _, model = grade(judged())
    assert "Must include: a date" in model.graded and "Must not: guess" in model.graded


@pytest.mark.parametrize(
    "sections, score",
    [
        ({"Policy_01": ["Gifts"]}, 2),
        ({"Policy_01": ["Gifts", "Leave"]}, 1),
        ({"Policy_01": ["Gifts"], "Policy_03": ["Pay"]}, 1),  # one document of two
        ({"Policy_02": ["Gifts"]}, 0),
        ({}, None),
    ],
)
def test_retrieval_is_scored_on_essential_sections(sections, score):
    assert grade(judged(), sections)[0]["retrieval"] == score


def test_an_eval_never_continues_without_the_reranker_it_expects():
    class Down:
        api_key, model = "x", "m"

        def rerank(self, question, hits):
            return hits, False

    class Two(Search):
        def search(self, collection_id, vector, limit=5):
            return super().search(collection_id, vector) * 2

    with pytest.raises(RateLimited):
        search({"question": "q"}, 1, Two(), Embedder(), Down())


def test_comparison_follows_ids_not_wording():
    old = [{"id": "E01", "question": "old words", "passed": True, "score": 2}]
    new = [{"id": "E01", "question": "new words", "passed": False, "score": 0}]
    assert compare(new, old)["verdict"] == "block"


def test_a_partial_answer_counts_for_less_than_a_full_one():
    old = [{"id": "E01", "question": "q", "passed": False, "score": 1}]
    assert compare([{**old[0], "score": 0}], old)["verdict"] == "block"
    assert compare([{**old[0], "score": 2, "passed": True}], old)["verdict"] == "ok"


def test_a_new_invented_fact_blocks_even_at_the_same_score():
    old = [{"id": "E01", "question": "q", "passed": True, "score": 2}]
    assert compare([{**old[0], "invented": True}], old)["verdict"] == "block"


def test_the_answer_uses_the_tested_prompt_plus_the_fixed_rules():
    _, model = grade(judged())
    assert model.systems[0].startswith("PROMPT") and "numbered sources" in model.systems[0]


def test_project_names_become_file_names():
    assert slug("HR Policies") == "hr-policies"
    assert slug(" R&D: 2026! ") == "r-d-2026"


def test_an_empty_answer_fails_without_asking_the_judge():
    class Silent:
        def generate(self, prompt, system=""):
            assert "Answer to grade" not in prompt
            return Reply("  ", 1, 0)

    case = {"question": "q", "expected": "Declines.", "sections": {}}
    result = run_question(case, 1, "p", Search(), Embedder(), Reranker("", "m"), Silent())
    assert not result["passed"]


def test_a_listed_gap_caps_the_score_whatever_the_grader_says():
    result, _ = grade(judged(missing=["a date"]))
    assert result["score"] == 1 and not result["passed"] and result["reason"] == "Missing: a date."


def test_a_wrong_answer_with_gaps_stays_at_zero():
    assert grade(judged(score=0, missing=["a date"]))[0]["score"] == 0


def test_the_first_run_of_the_saved_prompt_is_not_a_warning():
    results = [{"question": "q", "passed": True}]
    first = compare(results, None, is_saved=True)
    assert first["verdict"] == "ok" and "first full run" in first["message"]
    changed = compare(results, None)
    assert changed["verdict"] == "warn" and "no eval run to compare" in changed["message"]
