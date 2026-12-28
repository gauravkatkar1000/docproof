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
    gemini_api_key_fallback: str = ""  # used when the first is out of quota or refused
    gemini_model: str = "gemini-3.5-flash-lite"  # default; see app/models.py

    groq_enabled: bool = False  # off: its free limit is reached often and requests fail
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"

    # Reranks search results. Without a key, the vector search order is used.
    cohere_api_key: str = ""
    cohere_api_key_fallback: str = ""  # used when the first is out of quota or refused
    cohere_rerank_model: str = "rerank-v5.0-fast"

    # Needed to create, upload, delete or see history. Empty means nobody can.
    admin_password: str = ""
    # Questions from visitors (the admin isn't limited)
    visitor_per_minute: int = 5
    visitor_per_day: int = 30
    visitor_total_per_day: int = 300  # keeps the free quota from being used up


@lru_cache  # read the settings once, then reuse them
def get_settings() -> Settings:
    return Settings()
