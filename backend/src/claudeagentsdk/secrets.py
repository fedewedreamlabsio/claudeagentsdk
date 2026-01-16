from __future__ import annotations

import re
from typing import Any, Dict, Iterable, Tuple
from uuid import UUID

from sqlalchemy.orm import Session

from .crypto import decrypt_secret
from .models import UserSecret


SECRET_PATTERN = re.compile(r"\$\{secret:([a-z0-9][a-z0-9\-]{0,63})\}")
ENV_KEY_PREFIX = "CLOUD_"
ENV_KEY_RESERVED = {
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_MODEL",
    "HOME",
    "LANG",
    "LC_ALL",
    "MAX_THINKING_TOKENS",
    "MCP_SECRETS_JSON",
    "NODE_ENV",
    "PATH",
    "PWD",
    "SHELL",
    "SYSTEM_PROMPT_APPEND",
    "SYSTEM_PROMPT_CUSTOM",
    "SYSTEM_PROMPT_MODE",
    "TEMP",
    "TMP",
    "TMPDIR",
    "USER",
    "USERNAME",
}


def slugify_secret_name(name: str) -> str:
    value = name.strip().lower()
    value = re.sub(r"[^a-z0-9]+", "-", value)
    value = re.sub(r"-{2,}", "-", value)
    value = value.strip("-")
    if len(value) > 100:
        value = value[:100].rstrip("-")
    return value


def build_secret_placeholder(name: str) -> str:
    return f"${{secret:{name}}}"


def build_secret_env_key(name: str) -> str:
    value = name.strip().upper()
    value = re.sub(r"[^A-Z0-9]+", "_", value).strip("_")
    if not value:
        value = "CLOUD_KEY"
    if value[0].isdigit():
        value = f"{ENV_KEY_PREFIX}{value}"
    if value in ENV_KEY_RESERVED:
        value = f"{ENV_KEY_PREFIX}{value}"
    return value


def load_user_secrets(session: Session, user_id: UUID) -> Tuple[Dict[str, str], Iterable[str]]:
    secrets: Dict[str, str] = {}
    failures: list[str] = []
    rows = (
        session.query(UserSecret)
        .filter(UserSecret.user_id == user_id)
        .all()
    )
    for row in rows:
        try:
            secrets[row.name] = decrypt_secret(row.encrypted_value)
        except ValueError:
            failures.append(row.name)
    return secrets, failures


def resolve_secret_placeholders(value: Any, secrets: Dict[str, str], missing: set[str]) -> Any:
    if isinstance(value, str):
        def repl(match: re.Match[str]) -> str:
            key = match.group(1)
            if key not in secrets:
                missing.add(key)
                return match.group(0)
            return secrets[key]

        return SECRET_PATTERN.sub(repl, value)

    if isinstance(value, dict):
        return {key: resolve_secret_placeholders(val, secrets, missing) for key, val in value.items()}

    if isinstance(value, list):
        return [resolve_secret_placeholders(item, secrets, missing) for item in value]

    return value
