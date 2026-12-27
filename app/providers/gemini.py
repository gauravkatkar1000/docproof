import httpx2
from google import genai
from google.genai import errors, types

from app.providers.base import ProviderError, RateLimited, Reply


class GeminiProvider:
    def __init__(self, api_key: str, model: str, client: genai.Client | None = None):
        self.model = model
        self.client = client or genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=30_000),  # milliseconds
        )

    def generate(self, prompt: str) -> Reply:
        try:
            response = self.client.models.generate_content(model=self.model, contents=prompt)
        except errors.APIError as error:
            kind = RateLimited if error.code == 429 else ProviderError
            raise kind(f"Gemini {error.code}: {error.message}") from error
        except httpx2.HTTPError as error:  # timeouts and network failures
            raise ProviderError(f"Could not reach Gemini: {error!r}") from error

        usage = response.usage_metadata
        # Any count can be None, for example when the model did no thinking
        return Reply(
            text=response.text or "",
            input_tokens=(usage and usage.prompt_token_count) or 0,
            output_tokens=((usage and usage.candidates_token_count) or 0)
            + ((usage and usage.thoughts_token_count) or 0),
        )
