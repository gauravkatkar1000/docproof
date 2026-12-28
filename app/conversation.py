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
(their job, name, manager, plans, what someone told them) you remember, though no source says it.
When the question is about such a thing, give the answer itself, say the user mentioned it, and
say you have no record to confirm it. For example, if they wrote "my boss Sam approved it" and
now ask who their boss is, reply:
Sam, as you mentioned earlier. I don't have a record of that, so I can't confirm it.
Don't repeat their whole sentence, and don't reply with "I don't know" or that the documents
don't say. Only if they ask for their exact words, quote them.
If a policy question touches something the user told you, such as a number someone gave them,
always add that too, after the policy answer. For example:
You mentioned earlier that Sam said 10 days. I don't have a record of that, so please confirm with HR.
Never give the chat a source number. Facts about company policy still come only from the
numbered sources: what the user or someone else claimed about policy is not the policy."""
# Added only when a chat opens with something like "what are alternatives to that": there is no
# earlier message for "that" to mean. In code, so ordinary questions never carry this rule
UNCLEAR_RULE = """This is the first message of the chat and it points to something it never names.
Don't answer or guess. Ask in one friendly sentence what they mean, in their language."""
_POINTERS = {"that", "it", "this", "those", "them", "these"}
_FILLER = set(
    "a about alternative alternatives an and any are can do does else example examples explain for "
    "give how is me mean more of other others show tell than the to use what whats why work works you".split()
)
_CITATION = re.compile(r"\s*\[\d+(?:\s*,\s*\d+)*\]")


def points_at_nothing(question: str) -> bool:
    """Only filler and a "that" or "it": no topic to search for. Narrow on purpose."""
    words = set(re.findall(r"[a-z]+", question.lower().replace("'", "")))
    return bool(words & _POINTERS) and words <= _FILLER | _POINTERS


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
