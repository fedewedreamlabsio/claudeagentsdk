import os
import pathlib

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from fastapi.testclient import TestClient  # noqa: E402

from app import _resolve_user_api_key, app  # noqa: E402
from claudeagentsdk.db import SessionLocal  # noqa: E402
from claudeagentsdk.models import User  # noqa: E402


def setup_module(module):  # noqa: D401
    """Ensure a clean database before running tests."""
    db_path = pathlib.Path("test_app.db")
    if db_path.exists():
        db_path.unlink()


def get_client():
    return TestClient(app)


def auth_headers(identifier="tester@example.com"):
    return {"Authorization": f"Bearer test-user:{identifier}"}


def test_profile_and_workspace_flow():
    with get_client() as client:
        headers = auth_headers()

        profile_resp = client.get("/api/auth/profile", headers=headers)
        assert profile_resp.status_code == 200
        assert profile_resp.json()["email"] == "tester@example.com"

        ws_response = client.post(
            "/api/workspaces",
            json={"name": "Test Workspace", "description": "Auth flow workspace"},
            headers=headers,
        )
        assert ws_response.status_code == 201, ws_response.text
        workspace_id = ws_response.json()["id"]

        session_resp = client.post(
            "/api/sessions",
            json={"title": "Test Session", "workspace_id": workspace_id},
            headers=headers,
        )
        assert session_resp.status_code == 201, session_resp.text
        session_id = session_resp.json()["id"]

        list_resp = client.get("/api/sessions", headers=headers)
        assert list_resp.status_code == 200
        assert any(item["id"] == session_id for item in list_resp.json())

        tree_resp = client.get("/api/files/tree", headers=headers)
        assert tree_resp.status_code == 200
        assert tree_resp.json()["is_dir"] is True


def test_requires_authentication():
    with get_client() as client:
        response = client.get("/api/sessions")
        assert response.status_code == 401

        try:
            client.websocket_connect("/ws/00000000-0000-0000-0000-000000000000")
        except RuntimeError as exc:  # starlette converts HTTP errors to runtime errors for websocket
            assert "401" in str(exc) or "403" in str(exc)


def test_file_content_prevents_escape():
    with get_client() as client:
        headers = auth_headers("files@example.com")

        response = client.get(
            "/api/files/content",
            params={"path": "../../etc/passwd"},
            headers=headers,
        )
        assert response.status_code == 400
        assert response.json()["detail"] == "Invalid path"


def test_api_key_crud():
    with get_client() as client:
        headers = auth_headers("api@example.com")

        # Initially none
        resp = client.get("/api/auth/api-key", headers=headers)
        assert resp.status_code == 200
        assert resp.json() is None

        # Create key
        resp = client.post(
            "/api/auth/api-key",
            json={"provider": "anthropic", "api_key": "sk-ant-placeholder-ABCD"},
            headers=headers,
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["last_four"] == "ABCD"

        # Fetch again
        resp = client.get("/api/auth/api-key", headers=headers)
        assert resp.status_code == 200
        assert resp.json()["last_four"] == "ABCD"

        # Delete
        resp = client.delete("/api/auth/api-key", headers=headers)
        assert resp.status_code == 204

        resp = client.get("/api/auth/api-key", headers=headers)
        assert resp.status_code == 200
        assert resp.json() is None


def test_resolve_user_api_key_requires_personal_key():
    with get_client() as client:
        headers = auth_headers("require-check@example.com")

        profile_resp = client.get("/api/auth/profile", headers=headers)
        assert profile_resp.status_code == 200

        with SessionLocal() as session:
            user = session.query(User).filter(User.email == "require-check@example.com").first()
            env, message = _resolve_user_api_key(session, user)
            assert env is None
            assert message and "Anthropic API key is required" in message


def test_resolve_user_api_key_returns_env_when_present():
    with get_client() as client:
        headers = auth_headers("resolve-present@example.com")

        profile_resp = client.get("/api/auth/profile", headers=headers)
        assert profile_resp.status_code == 200

        resp = client.post(
            "/api/auth/api-key",
            json={"provider": "anthropic", "api_key": "sk-ant-placeholder-USER"},
            headers=headers,
        )
        assert resp.status_code == 201

        with SessionLocal() as session:
            user = session.query(User).filter(User.email == "resolve-present@example.com").first()
            env, message = _resolve_user_api_key(session, user)
            assert message is None
            assert env == {"ANTHROPIC_API_KEY": "sk-ant-placeholder-USER"}


