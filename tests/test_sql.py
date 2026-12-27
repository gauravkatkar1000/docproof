"""The SQL itself, against a real Postgres with pgvector. Skipped unless you provide one:

    TEST_DATABASE_URL=postgresql://postgres:test@localhost:5433/postgres pytest tests/test_sql.py

It erases that database first, so only a database on this machine is accepted.
"""
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse

import psycopg
from uuid import uuid4

import pytest

from app.evaluation import EvalStore
from app.knowledge import DuplicateName, KnowledgeStore
from app.limits import Caps, Limiter
from app.store import RequestStore

URL = os.environ.get("TEST_DATABASE_URL", "")
REAL_ATTEMPT = Limiter.__dict__["attempt"]  # conftest swaps in a fake during tests

pytestmark = pytest.mark.skipif(not URL, reason="set TEST_DATABASE_URL to run the SQL tests")


@pytest.fixture(autouse=True)
def database(monkeypatch):
    assert urlparse(URL).hostname in ("localhost", "127.0.0.1"), "Only a local test database may be erased"
    schema = (Path(__file__).parent.parent / "db" / "schema.sql").read_text()
    with psycopg.connect(URL) as conn:
        conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
        conn.execute(schema)
        conn.execute(schema)  # running it twice must be safe
    monkeypatch.setattr(Limiter, "attempt", REAL_ATTEMPT)


def vector(first: float) -> list[float]:
    return [first, 1.0] + [0.0] * 766


def add(store, collection_id, name, texts, vectors=None):
    document = store.save_document(collection_id, name, b"file", "text", name, [("H", t) for t in texts])
    ids = [c["id"] for c in store.pending_chunks(document, 100)]
    if vectors:
        store.save_vectors(document, [(i, vector(v)) for i, v in zip(ids, vectors)])
    return document


def test_collections_are_unique_and_counted():
    store = KnowledgeStore(URL)
    made = store.create_collection("HR", "p")
    with pytest.raises(DuplicateName):
        store.create_collection("HR", "p")
    add(store, made["id"], "a.txt", ["x"])
    assert store.list_collections()[0]["documents"] == 1
    assert store.set_prompt(made["id"], "new") and store.get_collection(made["id"])["system_prompt"] == "new"
    assert not store.set_prompt(999, "new")


def test_search_is_nearest_first_and_stays_inside_the_collection():
    store = KnowledgeStore(URL)
    hr, other = store.create_collection("HR", "p")["id"], store.create_collection("Other", "p")["id"]
    add(store, hr, "a.txt", ["far", "near"], [-5, 5])
    add(store, other, "b.txt", ["secret"], [5])
    assert [h["content"] for h in store.search(hr, vector(5), limit=5)] == ["near", "far"]


def test_half_indexed_documents_are_left_out_and_named():
    store = KnowledgeStore(URL)
    hr = store.create_collection("HR", "p")["id"]
    add(store, hr, "done.txt", ["a"], [1])
    half = add(store, hr, "half.txt", ["b", "c"])
    first = store.pending_chunks(half, 1)[0]["id"]
    store.save_vectors(half, [(first, vector(1))])
    assert [h["content"] for h in store.search(hr, vector(1))] == ["a"]
    assert store.unready(hr) == ["half.txt"]
    assert store.progress(half)["ready"] == 1


def test_the_old_version_is_searchable_until_the_new_one_is_ready():
    store = KnowledgeStore(URL)
    hr = store.create_collection("HR", "p")["id"]
    old = add(store, hr, "a.txt", ["old"], [1])
    abandoned = add(store, hr, "a.txt", ["never finished"])
    new = add(store, hr, "a.txt", ["new one", "new two"])
    assert store.progress(abandoned) is None  # replaced before it was ever used
    assert [h["content"] for h in store.search(hr, vector(1))] == ["old"]
    ids = [c["id"] for c in store.pending_chunks(new, 10)]
    store.save_vectors(new, [(ids[0], vector(1))])
    assert store.progress(old) is not None
    store.save_vectors(new, [(ids[1], vector(1))])
    assert store.progress(old) is None
    assert {h["content"] for h in store.search(hr, vector(1))} == {"new one", "new two"}


def test_dropping_unfinished_versions_keeps_the_one_asked_for():
    store = KnowledgeStore(URL)
    hr = store.create_collection("HR", "p")["id"]
    old = add(store, hr, "a.txt", ["old"], [1])
    new = add(store, hr, "a.txt", ["new"])
    store.drop_unfinished(hr, "a.txt", keep=old)
    assert store.progress(new) is None and store.progress(old) is not None


def test_files_are_kept_and_deleting_cascades():
    store = KnowledgeStore(URL)
    hr = store.create_collection("HR", "p")["id"]
    document = add(store, hr, "a.txt", ["x", "y"])
    assert [d["chunks"] for d in store.list_documents(hr)] == [2]
    assert store.find_same(hr, "a.txt", "a.txt") == document
    assert bytes(store.get_file(document)["file"]) == b"file"
    assert store.delete_collection(hr) and store.progress(document) is None


def record(collection_id, question):
    return {
        "question": question, "system_prompt": "p", "collection": "HR", "collection_id": collection_id,
        "sources": [], "answer": "a", "error": None, "status_code": 200, "model": "m",
        "input_tokens": 10, "output_tokens": 5, "cost_usd": 0.001, "latency_ms": 3,
    }


def test_history_totals_per_collection_and_questions_stay_plain_text():
    store = RequestStore(URL)
    store.save(record(1, "'; DROP TABLE requests; --"))
    store.save(record(2, "b"))
    assert store.recent(10)[0]["requests"] == 2
    totals, items = store.recent(10, 1)
    assert totals["input_tokens"] == 10 and items[0]["question"].startswith("';")


def test_parallel_requests_cannot_pass_a_limit():
    limiter = Limiter(URL)
    with ThreadPoolExecutor(10) as pool:
        reached = list(pool.map(lambda _: limiter.attempt("ask", "c", Caps(per_day=3)), range(10)))
    assert reached.count(None) == 3


def test_eval_runs_record_each_question_once():
    hr = KnowledgeStore(URL).create_collection("HR", "p")["id"]
    evals = EvalStore(URL)
    run = evals.create(hr, "p", [{"question": "q"}], "seen", {"kept": 5})
    assert run["setup"] == {"kept": 5}
    later = run["id"] + 1
    assert evals.last_complete(hr, "p", later) is None
    evals.add_result(run["id"], 0, {"passed": True})
    evals.add_result(run["id"], 0, {"passed": False})  # a duplicate call changes nothing
    assert evals.get(run["id"])["results"] == [{"passed": True}]
    assert evals.last_complete(hr, "p", later)["id"] == run["id"]
    assert evals.last_complete(hr, "p", run["id"]) is None
    assert evals.history(hr, run["id"] + 1)[0]["passed"] == 1


def test_edited_cases_and_headings():
    store = KnowledgeStore(URL)
    hr = store.create_collection("HR", "p")["id"]
    assert store.get_collection(hr)["eval_cases"] is None
    store.set_eval_cases(hr, [{"id": "E01"}])
    assert store.get_collection(hr)["eval_cases"] == [{"id": "E01"}]
    store.set_eval_cases(hr, [])
    assert store.get_collection(hr)["eval_cases"] == []
    store.set_eval_cases(hr, None)
    assert store.get_collection(hr)["eval_cases"] is None
    store.save_document(hr, "a.txt", b"f", "t", "h", [("Second", "x"), ("", "y"), ("First", "z")])
    assert [h["heading"] for h in store.headings(hr)] == ["Second", "First"]  # in document order


def test_trial_runs_are_listed_but_never_compared_against():
    hr = KnowledgeStore(URL).create_collection("HR", "p")["id"]
    evals = EvalStore(URL)
    trial = evals.create(hr, "p", [{"question": "q"}], "s", {"counts": False})
    evals.add_result(trial["id"], 0, {"passed": True})
    assert evals.last_complete(hr, "p", trial["id"] + 1) is None
    assert evals.history(hr, trial["id"] + 1) == []
    assert [(r["id"], r["total"]) for r in evals.list_runs(hr)] == [(trial["id"], 1)]


def test_session_turns_are_answered_questions_of_that_chat_only():
    store, session = RequestStore(URL), uuid4()
    record = {
        "question": "a", "system_prompt": "", "collection": None, "collection_id": None, "sources": [],
        "answer": "b", "error": None, "status_code": 200, "model": "m", "input_tokens": 0,
        "output_tokens": 0, "cost_usd": 0, "latency_ms": 1, "session_id": session,
    }
    store.save(record)
    store.save({**record, "question": "failed", "answer": None})
    store.save({**record, "question": "other chat", "session_id": uuid4()})
    store.save({**record, "question": "other project", "collection_id": 7})
    assert [t["question"] for t in store.session_turns(session, None)] == ["a"]


def test_a_copy_has_the_searchable_documents_and_its_own_owner():
    store = KnowledgeStore(URL)
    source = store.create_collection("HR", "p")["id"]
    add(store, source, "done.txt", ["a"], [1])
    add(store, source, "half.txt", ["b"])
    made = store.copy_collection(source, "HR copy", "hash", [{"id": "E01"}])
    assert made["documents"] == 1 and not made["demo"]
    assert store.owner_key(made["id"]) == "hash" and store.owner_key(source) is None
    assert store.get_collection(made["id"])["eval_cases"] == [{"id": "E01"}]
    assert [h["content"] for h in store.search(made["id"], vector(1))] == ["a"]
    document = store.list_documents(made["id"])[0]["id"]
    assert store.collection_of(document) == made["id"] and bytes(store.get_file(document)["file"]) == b"file"
    with pytest.raises(DuplicateName):
        store.copy_collection(source, "HR copy", None, [])


def test_history_can_be_limited_to_one_browser():
    store = RequestStore(URL)
    record = {
        "question": "mine", "system_prompt": "", "collection": None, "collection_id": None, "sources": [],
        "answer": "b", "error": None, "status_code": 200, "model": "m", "input_tokens": 1,
        "output_tokens": 0, "cost_usd": 0, "latency_ms": 1, "visitor": "abc",
    }
    store.save(record)
    store.save({**record, "question": "theirs", "visitor": "xyz"})
    store.save({**record, "question": "old", "visitor": None})
    totals, items = store.recent(10, None, "abc")
    assert totals["requests"] == 1 and [i["question"] for i in items] == ["mine"]
    assert store.recent(10, None, "")[1] == [] and len(store.recent(10)[1]) == 3
