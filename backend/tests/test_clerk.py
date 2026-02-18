import os

import pytest
from fastapi import HTTPException

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")
from claudeagentsdk import config  # noqa: E402

config.get_settings.cache_clear()

from claudeagentsdk import clerk as clerk_module  # noqa: E402


def test_verify_clerk_token_wraps_constructor_failures(monkeypatch):
    monkeypatch.setattr(clerk_module.settings, "clerk_test_mode", False)
    monkeypatch.setattr(clerk_module.settings, "clerk_secret_key", "sk_test_dummy")

    class ExplodingClerk:
        def __init__(self, bearer_auth):
            _ = bearer_auth
            raise RuntimeError("broken constructor")

    monkeypatch.setattr(clerk_module, "Clerk", ExplodingClerk)

    with pytest.raises(HTTPException) as exc:
        clerk_module.verify_clerk_token("dummy-token")

    assert exc.value.status_code == 502
    assert "Failed to verify token with Clerk" in exc.value.detail


def test_verify_clerk_token_wraps_authenticate_failures(monkeypatch):
    monkeypatch.setattr(clerk_module.settings, "clerk_test_mode", False)
    monkeypatch.setattr(clerk_module.settings, "clerk_secret_key", "sk_test_dummy")

    class ExplodingAuthClerk:
        def __init__(self, bearer_auth):
            _ = bearer_auth

        def authenticate_request(self, *_args, **_kwargs):
            raise RuntimeError("broken authenticate_request")

    monkeypatch.setattr(clerk_module, "Clerk", ExplodingAuthClerk)

    with pytest.raises(HTTPException) as exc:
        clerk_module.verify_clerk_token("dummy-token")

    assert exc.value.status_code == 502
    assert "Failed to verify token with Clerk" in exc.value.detail


def test_verify_clerk_token_handles_malformed_request_state(monkeypatch):
    monkeypatch.setattr(clerk_module.settings, "clerk_test_mode", False)
    monkeypatch.setattr(clerk_module.settings, "clerk_secret_key", "sk_test_dummy")

    class MalformedStateClerk:
        def __init__(self, bearer_auth):
            _ = bearer_auth

        def authenticate_request(self, *_args, **_kwargs):
            return object()

    monkeypatch.setattr(clerk_module, "Clerk", MalformedStateClerk)

    with pytest.raises(HTTPException) as exc:
        clerk_module.verify_clerk_token("dummy-token")

    assert exc.value.status_code == 401


def test_verify_clerk_token_coerces_reason_to_string(monkeypatch):
    monkeypatch.setattr(clerk_module.settings, "clerk_test_mode", False)
    monkeypatch.setattr(clerk_module.settings, "clerk_secret_key", "sk_test_dummy")

    class FakeReason:
        def __str__(self):
            return "TOKEN_INVALID"

    class SignedOutClerk:
        def __init__(self, bearer_auth):
            _ = bearer_auth

        def authenticate_request(self, *_args, **_kwargs):
            class State:
                is_signed_in = False
                reason = FakeReason()

            return State()

    monkeypatch.setattr(clerk_module, "Clerk", SignedOutClerk)

    with pytest.raises(HTTPException) as exc:
        clerk_module.verify_clerk_token("dummy-token")

    assert exc.value.status_code == 401
    assert exc.value.detail == "TOKEN_INVALID"
