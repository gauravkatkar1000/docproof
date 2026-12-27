import httpx2
from google import genai
from google.genai import errors, types

from app.providers.base import Overloaded, ProviderError, ProviderTimeout, RateLimited, Reply


class GeminiProvider:
    def __init__(self, api_key: str, model: str, client: genai.Client | None = None):
        self.model = model
        self.client = client or genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=30_000),  # milliseconds
        )

    def generate(self, prompt: str, system: str = "") -> Reply:
        try:
            response = self.client.models.generate_content(
                model=self.model,
                contents=prompt,
                config=types.GenerateContentConfig(system_instruction=system or None),
            )
        except errors.APIError as error:
            # Gemini can report its own deadline as a 504 reply
            kind = {429: RateLimited, 503: Overloaded, 504: ProviderTimeout}.get(error.code, ProviderError)
            raise kind(f"Gemini {error.code}: {error.message}") from error
        except httpx2.TimeoutException as error:  # our 30s limit ran out
            raise ProviderTimeout(f"Gemini timed out: {error!r}") from error
        except httpx2.HTTPError as error:  # other network failures
            raise ProviderError(f"Could not reach Gemini: {error!r}") from error

        usage = response.usage_metadata
        # Any count can be None, for example when the model did no thinking
        return Reply(
            text=response.text or "",
            input_tokens=(usage and usage.prompt_token_count) or 0,
            output_tokens=((usage and usage.candidates_token_count) or 0)
            + ((usage and usage.thoughts_token_count) or 0),
        )
