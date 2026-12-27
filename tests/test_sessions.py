"""Follow-up questions: earlier turns go to the model, up to a limit."""
from uuid import uuid4

import pytest

from app.conversation import MEMORY_RULES, earlier, search_text
from tests.test_ask import client, store, systems, use_fake_model

SESSION = str(uuid4())


def ask(question, session=SESSION):
    body = {"question": question, "collection_id": 1}
    if session:
        body["session_id"] = session
    return client.post("/ask", json=body)


def test_three_followups_then_a_new_chat_is_needed():
    use_fake_model(reply="Because [1].")
    assert [ask(f"q{n}").json()["followups_left"] for n in range(4)] == [3, 2, 1, 0]
    refused = ask("q4")
    assert refused.status_code == 409 and "Start a new chat" in refused.json()["detail"]
    assert len(store.saved) == 4  # the refused one reached no model and isn't logged
    assert ask("q4", str(uuid4())).status_code == 200


def test_without_a_session_there_is_no_history_or_limit():
    use_fake_model(reply="ok")
    assert all(ask("q", None).json()["followups_left"] is None for _ in range(6))


def test_a_bad_session_id_is_refused():
    use_fake_model(reply="ok")
    assert ask("q", "not-a-uuid").status_code == 422


def test_history_is_context_without_its_old_citation_numbers():
    turns = [{"question": "Sick leave?", "answer": "Yes [1, 3]. " + "x" * 3000}]
    text = earlier(turns)
    assert "Sick leave?" in text and "[1" not in text and len(text) < 1800
    assert earlier([]) == ""
    assert search_text("And then?", turns) == "Sick leave?\nAnd then?"


def test_memory_rules_apply_to_followups_only():
    use_fake_model(reply="ok")
    session = str(uuid4())
    ask("I am a developer", session)
    ask("What is my job?", session)
    assert MEMORY_RULES not in systems[0] and systems[1].endswith(MEMORY_RULES)


@pytest.mark.parametrize("sent, expected", [("Answer in one word.", "Answer in one word."), ("", None)])
def test_the_memory_rules_can_be_changed_or_cleared(sent, expected):
    use_fake_model(reply="ok")
    body = {"collection_id": 1, "session_id": str(uuid4()), "memory_rules": sent}
    client.post("/ask", json={"question": "a", **body})
    client.post("/ask", json={"question": "b", **body})
    assert MEMORY_RULES not in systems[1]
    assert systems[1] == systems[0] + (f"\n\n{expected}" if expected else "")
