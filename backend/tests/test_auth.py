import os
import pathlib
from contextlib import asynccontextmanager

import pytest

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")
os.environ.setdefault("CLAUDEAGENTSDK_ADMIN_TOKEN", "admin-secret")

from httpx import ASGITransport, AsyncClient  # noqa: E402
from app import _resolve_workspace_api_key, app  # noqa: E402
from claudeagentsdk.db import SessionLocal  # noqa: E402
from claudeagentsdk.models import Workspace  # noqa: E402


pytestmark = pytest.mark.anyio


def setup_module(module):  # noqa: D401
    """Ensure a clean database before running tests."""
    db_path = pathlib.Path("test_app.db")
    if db_path.exists():
        db_path.unlink()


@asynccontextmanager
async def build_client():
    transport = ASGITransport(app=app)
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=transport,
            base_url="http://testserver",
            follow_redirects=True,
        ) as client:
            yield client


def auth_headers(identifier="tester@example.com"):
    return {"Authorization": f"Bearer test-user:{identifier}"}


def admin_headers():
    return {"X-Admin-Token": "admin-secret"}


async def test_profile_and_workspace_flow():
    async with build_client() as client:
        headers = auth_headers()

        profile_resp = await client.get("/api/auth/profile", headers=headers)
        assert profile_resp.status_code == 200
        assert profile_resp.json()["email"] == "tester@example.com"

        ws_response = await client.post(
            "/api/workspaces",
            json={"name": "Test Workspace", "description": "Auth flow workspace"},
            headers=headers,
        )
        assert ws_response.status_code == 201, ws_response.text
        workspace_id = ws_response.json()["id"]

        session_resp = await client.post(
            "/api/sessions",
            json={"title": "Test Session", "workspace_id": workspace_id},
            headers=headers,
        )
        assert session_resp.status_code == 201, session_resp.text
        session_id = session_resp.json()["id"]

        list_resp = await client.get("/api/sessions", headers=headers)
        assert list_resp.status_code == 200
        assert any(item["id"] == session_id for item in list_resp.json())

        tree_resp = await client.get(
            "/api/files/tree",
            params={"workspace_id": workspace_id},
            headers=headers,
        )
        assert tree_resp.status_code == 200
        assert tree_resp.json()["is_dir"] is True


async def test_requires_authentication():
    async with build_client() as client:
        response = await client.get("/api/sessions")
        assert response.status_code == 401


async def test_file_content_prevents_escape():
    async with build_client() as client:
        headers = auth_headers("files@example.com")

        ws_response = await client.post(
            "/api/workspaces",
            json={"name": "Test Workspace", "description": "Auth flow workspace"},
            headers=headers,
        )
        assert ws_response.status_code == 201, ws_response.text
        workspace_id = ws_response.json()["id"]

        response = await client.get(
            "/api/files/content",
            params={"workspace_id": workspace_id, "path": "../../etc/passwd"},
            headers=headers,
        )
        assert response.status_code == 400
        assert response.json()["detail"] == "Invalid path"


async def test_api_key_crud():
    async with build_client() as client:
        headers = auth_headers("api@example.com")

        ws_response = await client.post(
            "/api/workspaces",
            json={"name": "Key Workspace", "description": "API key test"},
            headers=headers,
        )
        assert ws_response.status_code == 201, ws_response.text
        workspace_id = ws_response.json()["id"]

        resp = await client.get(f"/api/workspaces/{workspace_id}/api-key", headers=headers)
        assert resp.status_code == 200
        assert resp.json() is None

        openrouter_key = "sk-" + "or-" + "placeholder-ABCD"
        resp = await client.post(
            f"/api/workspaces/{workspace_id}/api-key",
            json={"provider": "openrouter", "api_key": openrouter_key},
            headers=headers,
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["last_four"] == "ABCD"
        assert body["provider"] == "openrouter"

        resp = await client.get(f"/api/workspaces/{workspace_id}/api-key", headers=headers)
        assert resp.status_code == 200
        assert resp.json()["last_four"] == "ABCD"

        resp = await client.delete(f"/api/workspaces/{workspace_id}/api-key", headers=headers)
        assert resp.status_code == 204

        resp = await client.get(f"/api/workspaces/{workspace_id}/api-key", headers=headers)
        assert resp.status_code == 200
        assert resp.json() is None


async def test_api_key_crud_with_admin_token():
    async with build_client() as client:
        headers = auth_headers("api-admin@example.com")
        ws_response = await client.post(
            "/api/workspaces",
            json={"name": "Key Workspace Admin", "description": "Admin API key test"},
            headers=headers,
        )
        assert ws_response.status_code == 201, ws_response.text
        workspace_id = ws_response.json()["id"]

        openrouter_key = "sk-" + "or-" + "placeholder-EFGH"
        resp = await client.post(
            f"/api/workspaces/{workspace_id}/api-key",
            json={"provider": "openrouter", "api_key": openrouter_key},
            headers=admin_headers(),
        )
        assert resp.status_code == 201
        body = resp.json()
        assert body["last_four"] == "EFGH"
        assert body["provider"] == "openrouter"

        resp = await client.get(
            f"/api/workspaces/{workspace_id}/api-key",
            headers=admin_headers(),
        )
        assert resp.status_code == 200
        assert resp.json()["last_four"] == "EFGH"

        resp = await client.delete(
            f"/api/workspaces/{workspace_id}/api-key",
            headers=admin_headers(),
        )
        assert resp.status_code == 204

        resp = await client.get(
            f"/api/workspaces/{workspace_id}/api-key",
            headers=admin_headers(),
        )
        assert resp.status_code == 200
        assert resp.json() is None


async def test_resolve_workspace_api_key_requires_key():
    async with build_client() as client:
        headers = auth_headers("require-check@example.com")

        profile_resp = await client.get("/api/auth/profile", headers=headers)
        assert profile_resp.status_code == 200

        ws_response = await client.post(
            "/api/workspaces",
            json={"name": "Require Workspace", "description": "Auth flow workspace"},
            headers=headers,
        )
        assert ws_response.status_code == 201, ws_response.text
        workspace_id = ws_response.json()["id"]

        with SessionLocal() as session:
            workspace = session.get(Workspace, workspace_id)
            env, message = _resolve_workspace_api_key(session, workspace)
            assert env is None
            assert message and "API key is required" in message


async def test_resolve_workspace_api_key_returns_env_when_present():
    async with build_client() as client:
        headers = auth_headers("resolve-present@example.com")

        profile_resp = await client.get("/api/auth/profile", headers=headers)
        assert profile_resp.status_code == 200

        ws_response = await client.post(
            "/api/workspaces",
            json={"name": "Resolve Workspace", "description": "Auth flow workspace"},
            headers=headers,
        )
        assert ws_response.status_code == 201, ws_response.text
        workspace_id = ws_response.json()["id"]

        resp = await client.post(
            f"/api/workspaces/{workspace_id}/api-key",
            json={"provider": "anthropic", "api_key": "sk-ant-placeholder-USER"},
            headers=headers,
        )
        assert resp.status_code == 201

        with SessionLocal() as session:
            workspace = session.get(Workspace, workspace_id)
            env, message = _resolve_workspace_api_key(session, workspace)
            assert message is None
            assert env == {"ANTHROPIC_API_KEY": "sk-ant-placeholder-USER"}
