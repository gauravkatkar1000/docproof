"""Groq speaks the OpenAI chat format, so plain HTTP is enough (no extra package)."""
import httpx2

from app.providers.base import Overloaded, ProviderError, ProviderTimeout, RateLimited, Reply


class GroqProvider:
    def __init__(self, api_key: str, model: str, client: httpx2.Client | None = None):
        self.model = model
        self.api_key = api_key
        self.client = client or httpx2.Client(timeout=30)  # seconds

    def generate(self, prompt: str, system: str = "") -> Reply:
        messages = [{"role": "system", "content": system}] if system else []
        messages.append({"role": "user", "content": prompt})
        try:
            response = self.client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                json={"model": self.model, "messages": messages},
            )
        except httpx2.TimeoutException as error:
            raise ProviderTimeout(f"Groq timed out: {error!r}") from error
        except httpx2.HTTPError as error:
            raise ProviderError(f"Could not reach Groq: {error!r}") from error

        if response.status_code == 429:
            raise RateLimited("Groq 429: limit reached")
        if response.status_code == 503:
            raise Overloaded("Groq 503: busy")
        if response.status_code == 504:
            raise ProviderTimeout("Groq 504: gateway timeout")
        if response.status_code != 200:
            raise ProviderError(f"Groq {response.status_code}: {response.text[:300]}")

        body = response.json()
        return Reply(
            text=body["choices"][0]["message"].get("content") or "",
            input_tokens=body["usage"]["prompt_tokens"],
            output_tokens=body["usage"]["completion_tokens"],
        )
