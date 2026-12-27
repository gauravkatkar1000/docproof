"""A chat session: earlier turns go with a new question, so follow-ups make sense.

The turns are read from the request log, never taken from the caller, so nobody can
invent a conversation the model didn't have.
"""
import re

MAX_FOLLOWUPS = 3  # after the first question; keeps the prompt, and its cost, small
ANSWER_CHARS = 1500  # of each earlier answer
# Added to the instructions for follow-ups only: the grounding rules alone make the model
# say "I don't know" about things that were said a moment ago
MEMORY_RULES = """This chat has earlier messages, listed before the sources. What the user told you in them
(their job, name, manager, plans, situation) is known to you, though no source says it.
If the question asks about something the user said, answer it from the user's own words and
quote them, like: You said earlier: "I'm a ...". Do this instead of saying you don't know.
Quote your own earlier answer, as: I said earlier: "...", only when asked about what you said.
Never give the chat a source number. Facts about company policy still come only from the
numbered sources: a claim the user made about policy is what they said, not the policy."""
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
        "Earlier messages in this chat (not sources):\n\n"
        + "\n\n".join(lines)
        + "\n\n"
    )
