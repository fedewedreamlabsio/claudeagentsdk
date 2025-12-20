from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import httpx
from fastapi import HTTPException, status
from jose import JWTError, jwt

from .config import get_settings


settings = get_settings()


@dataclass
class ClerkIdentity:
    user_id: str
    email: Optional[str]
    session_id: Optional[str]


def _verify_remote_session(token: str) -> dict:
    if not settings.clerk_secret_key:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Clerk secret key not configured")

    base_url = settings.clerk_api_base_url.rstrip("/")
    url = f"{base_url}/v1/sessions/verify"
    headers = {"Authorization": f"Bearer {settings.clerk_secret_key}"}

    try:
        response = httpx.post(url, json={"token": token}, headers=headers, timeout=5.0)
    except httpx.HTTPError as exc:  # pragma: no cover - network failure
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Failed to contact Clerk") from exc

    if response.status_code != 200:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Clerk session token")

    return response.json()


def _claims_from_token(token: str) -> dict:
    try:
        return jwt.get_unverified_claims(token)
    except JWTError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Clerk token") from exc


def _verify_test_token(token: str) -> ClerkIdentity:
    # Expected format: "test-user:<user_id>:<email>" or "test-user:<email>"
    prefix = "test-user:"
    if not token.startswith(prefix):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid test token")

    remainder = token[len(prefix) :]
    parts = remainder.split(":", 1)
    if len(parts) == 1:
        user_id = remainder
        email = remainder
    else:
        user_id, email = parts

    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid test token")

    return ClerkIdentity(user_id=user_id, email=email or None, session_id="test-session")


def verify_clerk_token(token: str) -> ClerkIdentity:
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing authorization token")

    if settings.clerk_test_mode:
        return _verify_test_token(token)

    session_payload = _verify_remote_session(token)
    claims = _claims_from_token(token)

    user_id = session_payload.get("user_id") or claims.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Clerk token missing user id")

    email = claims.get("email") or claims.get("email_address")

    return ClerkIdentity(
        user_id=user_id,
        email=email,
        session_id=session_payload.get("id") or claims.get("sid"),
    )
