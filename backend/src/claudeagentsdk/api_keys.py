from __future__ import annotations

import os
from typing import Dict

from .models import APIProvider


OPENROUTER_BASE_URL_DEFAULT = "https://openrouter.ai/api"


def get_openrouter_base_url() -> str:
    return os.getenv("OPENROUTER_BASE_URL", OPENROUTER_BASE_URL_DEFAULT)


def validate_api_key(provider: APIProvider, api_key: str) -> None:
    prefix = "sk-ant-" if provider == APIProvider.ANTHROPIC else "sk-or-"
    if not api_key or not api_key.startswith(prefix):
        raise ValueError(f"Invalid {provider.value} API key")


def build_provider_env(provider: APIProvider, api_key: str) -> Dict[str, str]:
    if provider == APIProvider.ANTHROPIC:
        return {
            "ANTHROPIC_API_KEY": api_key,
            "ANTHROPIC_AUTH_TOKEN": "",
            "ANTHROPIC_BASE_URL": "",
        }
    if provider == APIProvider.OPENROUTER:
        return {
            "ANTHROPIC_BASE_URL": get_openrouter_base_url(),
            "ANTHROPIC_AUTH_TOKEN": api_key,
            "ANTHROPIC_API_KEY": "",
        }
    raise ValueError(f"Unsupported provider: {provider}")
