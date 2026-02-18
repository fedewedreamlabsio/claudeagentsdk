from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import httpx
from clerk_backend_api import Clerk
from clerk_backend_api.security import AuthenticateRequestOptions
from fastapi import HTTPException, status

from .config import get_settings


settings = get_settings()


@dataclass
class ClerkIdentity:
    user_id: str
    email: Optional[str]
    session_id: Optional[str]


def _verify_test_token(token: str) -> ClerkIdentity:
    # Expected format: "test-user:<user_id>:<email>" or "test-user:<email>"
    prefix = "test-user:"
    if not token.startswith(prefix):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid test token")

    remainder = token[len(prefix):]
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

    if not settings.clerk_secret_key:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Clerk secret key not configured")

    try:
        # Use official Clerk SDK to verify the token.
        sdk = Clerk(bearer_auth=settings.clerk_secret_key)

        # Build a mock httpx request with the token in Authorization header.
        mock_request = httpx.Request("GET", "http://localhost", headers={"Authorization": f"Bearer {token}"})

        request_state = sdk.authenticate_request(
            mock_request,
            AuthenticateRequestOptions()
        )

        if not getattr(request_state, "is_signed_in", False):
            raw_reason = getattr(request_state, "reason", None)
            reason_text = str(raw_reason).strip() if raw_reason is not None else ""
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=reason_text or "Invalid Clerk session token"
            )

        payload = getattr(request_state, "payload", None) or {}
        if not isinstance(payload, dict):
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to verify token with Clerk",
            )
        user_id = payload.get("sub", "")
        if not user_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Clerk token missing user id")

        return ClerkIdentity(
            user_id=user_id,
            email=payload.get("email"),
            session_id=payload.get("sid"),
        )
    except HTTPException:
        raise
    except Exception as exc:  # pragma: no cover - SDK errors
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Failed to verify token with Clerk") from exc
