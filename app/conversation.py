"""A chat session: earlier turns go with a new question, so follow-ups make sense.

The turns are read from the request log, never taken from the caller, so nobody can
invent a conversation the model didn't have.
"""
import re

MAX_FOLLOWUPS = 3  # after the first question; keeps the prompt, and its cost, small
ANSWER_CHARS = 1500  # of each earlier answer
_CITATION = re.compile(r"\s*\[\d+(?:\s*,\s*\d+)*\]")


def search_text(question: str, turns: list[dict]) -> str:
    """"And for sick leave?" finds nothing alone, so search with the earlier questions too."""
    return "\n".join([turn["question"] for turn in turns] + [question])


def earlier(turns: list[dict]) -> str:
    """The conversation so far. Old citation numbers are dropped: the sources are new each time."""
    if not turns:
        return ""
    lines = [
        f"User: {turn['question']}\nAssistant: {_CITATION.sub('', turn['answer'])[:ANSWER_CHARS]}"
        for turn in turns
    ]
    return (
        "Earlier in this conversation, for context only. It is not a source, so don't cite it:\n\n"
        + "\n\n".join(lines)
        + "\n\n"
    )
