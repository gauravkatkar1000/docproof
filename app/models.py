"""The model list: what can be picked, what it costs, and why some are blocked.

Prices are paid-tier USD per 1M tokens, checked 27 Dec 2026. Limits are this
project's free-tier limits from AI Studio on the same day.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Model:
    provider: str
    id: str
    label: str
    input_price: float = 0
    output_price: float = 0
    blocked: str | None = None  # shown to the user; None means it can be used


MODELS = [
    Model("gemini", "gemini-3.5-flash-lite", "3.5 Flash-Lite", 0.30, 2.50),
    Model("gemini", "gemini-3.1-flash-lite", "3.1 Flash-Lite", 0.25, 1.50),
    Model("gemini", "gemini-2.5-flash-lite", "2.5 Flash-Lite",
          blocked="Not available to new accounts"),
    Model("gemini", "gemini-3.8-flash", "3.8 Flash",
          blocked="Free tier allows only 20 requests a day"),
    Model("gemini", "gemini-3.6-flash", "3.6 Flash",
          blocked="Free tier allows only 20 requests a day"),
    Model("gemini", "gemini-3.1-pro-preview", "3.1 Pro", blocked="Not on the free tier"),
    Model("groq", "openai/gpt-oss-120b", "GPT-OSS 120B", 0.33, 0.71),
    Model("groq", "openai/gpt-oss-20b", "GPT-OSS 20B", 0.17, 0.36),
    Model("groq", "qwen/qwen3.8-27b", "Qwen 3.8 27B", 0.80, 4.00,
          blocked="Costs much more than the others"),
]


def find_model(provider: str, model_id: str) -> Model | None:
    return next((m for m in MODELS if m.provider == provider and m.id == model_id), None)


def cost_usd(model: Model, input_tokens: int, output_tokens: int) -> float:
    return (input_tokens * model.input_price + output_tokens * model.output_price) / 1_000_000
