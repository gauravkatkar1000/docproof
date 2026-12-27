"""What every LLM provider must offer. The rest of the app depends only on this file."""
from dataclasses import dataclass
from typing import Protocol


@dataclass
class Reply:
    text: str  # empty if the model returned nothing
    input_tokens: int
    output_tokens: int  # includes thinking/reasoning tokens


class ProviderError(Exception):
    """The provider failed. Each provider turns its own errors into this."""


class RateLimited(ProviderError):
    """A free limit was hit. Separate, because retrying later or switching helps."""


class ProviderTimeout(ProviderError):
    """The provider didn't answer in time."""


class Provider(Protocol):
    model: str

    # system: instructions kept apart from the user's question; empty means none
    def generate(self, prompt: str, system: str = "") -> Reply: ...
