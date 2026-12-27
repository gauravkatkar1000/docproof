from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Each field is read from an environment variable of the same name, or from .env."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    gemini_api_key: str = ""  # empty until you add your key
    gemini_model: str = "gemini-3.5-flash-lite"  # override with GEMINI_MODEL


@lru_cache  # read the settings once, then reuse them
def get_settings() -> Settings:
    return Settings()
