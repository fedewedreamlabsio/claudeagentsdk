from __future__ import annotations

from typing import Tuple

from cryptography.fernet import Fernet, InvalidToken

from .config import get_settings


settings = get_settings()


def _get_fernet() -> Fernet:
    return Fernet(settings.fernet_key)


def encrypt_secret(value: str) -> Tuple[str, str]:
    token = _get_fernet().encrypt(value.encode("utf-8")).decode("utf-8")
    last_four = value[-4:]
    return token, last_four


def decrypt_secret(token: str) -> str:
    try:
        decrypted = _get_fernet().decrypt(token.encode("utf-8"))
    except InvalidToken as exc:  # pragma: no cover
        raise ValueError("Invalid encryption token") from exc
    return decrypted.decode("utf-8")
