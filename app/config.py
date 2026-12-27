from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


ProviderName = Literal["gemini", "groq"]


class Settings(BaseSettings):
    """Each field is read from an environment variable of the same name, or from .env."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    # Used when a request doesn't name a provider. A typo here fails at startup.
    default_llm_provider: ProviderName = "gemini"

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"  # default; see app/models.py

    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"


@lru_cache  # read the settings once, then reuse them
def get_settings() -> Settings:
    return Settings()
