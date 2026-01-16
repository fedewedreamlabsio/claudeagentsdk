import json
import os
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from app import app  # noqa: E402
from claudeagentsdk.internal_auth import require_runner_token  # noqa: E402

pytestmark = pytest.mark.anyio


@asynccontextmanager
async def build_client(*, override_runner_token: bool = False):
    if override_runner_token:
        app.dependency_overrides[require_runner_token] = lambda: "test-token"
    transport = ASGITransport(app=app)
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=transport,
            base_url="http://testserver",
            follow_redirects=True,
        ) as client:
            yield client
    if override_runner_token:
        app.dependency_overrides.pop(require_runner_token, None)


def auth_headers(email="runs@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def _create_workspace(client, headers, name="Runs Workspace"):
    response = await client.post(
        "/api/workspaces",
        json={"name": name, "description": "Runs tests"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def test_create_run_stores_message_and_session():
    async with build_client() as client:
        headers = auth_headers()
        workspace_id = await _create_workspace(client, headers)

        create_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "Hello runner"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run = create_resp.json()
        assert run["status"] == "queued"
        assert run["workspace_session_id"]

        session_resp = await client.get(
            f"/api/sessions/{run['workspace_session_id']}",
            headers=headers,
        )
        assert session_resp.status_code == 200
        messages = session_resp.json()["messages"]
        assert messages
        assert messages[-1]["role"] == "user"
        assert messages[-1]["content"] == "Hello runner"


async def test_create_run_rejects_invalid_input():
    async with build_client() as client:
        headers = auth_headers("invalid@example.com")
        workspace_id = await _create_workspace(client, headers, name="Invalid Runs")

        empty_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "   "},
            headers=headers,
        )
        assert empty_resp.status_code == 400

        other_workspace = await _create_workspace(client, headers, name="Other Workspace")
        session_resp = await client.post(
            "/api/sessions",
            json={"title": "Session", "workspace_id": other_workspace},
            headers=headers,
        )
        assert session_resp.status_code == 201
        session_id = session_resp.json()["id"]

        mismatch_resp = await client.post(
            "/api/runs",
            json={
                "workspace_id": workspace_id,
                "message": "Hello",
                "workspace_session_id": session_id,
            },
            headers=headers,
        )
        assert mismatch_resp.status_code == 400


async def test_run_env_internal_with_api_key_and_secrets():
    async with build_client(override_runner_token=True) as client:
        headers = auth_headers("env@example.com")
        workspace_id = await _create_workspace(client, headers, name="Env Workspace")

        create_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "Env check"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run_id = create_resp.json()["id"]

        missing_key = await client.get(
            f"/api/runs/{run_id}/env/internal",
        )
        assert missing_key.status_code == 409

        openrouter_key = "sk-" + "or-" + "testkey-1234"
        api_key_resp = await client.post(
            f"/api/workspaces/{workspace_id}/api-key",
            json={"provider": "openrouter", "api_key": openrouter_key},
            headers=headers,
        )
        assert api_key_resp.status_code == 201

        secret_resp = await client.post(
            "/api/mcp-secrets",
            json={"name": "demo-secret", "value": "secret-value"},
            headers=headers,
        )
        assert secret_resp.status_code == 201

        env_resp = await client.get(
            f"/api/runs/{run_id}/env/internal",
        )
        assert env_resp.status_code == 200
        env = env_resp.json()
        assert env["ANTHROPIC_BASE_URL"] == "https://openrouter.ai/api"
        assert env["ANTHROPIC_AUTH_TOKEN"] == openrouter_key
        assert env["ANTHROPIC_API_KEY"] == ""
        secrets = json.loads(env["MCP_SECRETS_JSON"])
        assert secrets["demo-secret"] == "secret-value"


async def test_run_status_updates_and_events_stream():
    async with build_client(override_runner_token=True) as client:
        headers = auth_headers("status@example.com")
        workspace_id = await _create_workspace(client, headers, name="Status Workspace")

        create_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "Status check"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run_id = create_resp.json()["id"]

        events_resp = await client.post(
            f"/api/runs/{run_id}/events",
            json={"events": [{"type": "text", "payload": {"content": "hello"}}]},
        )
        assert events_resp.status_code == 204

        status_resp = await client.post(
            f"/api/runs/{run_id}/status",
            json={"status": "completed", "total_cost_usd": 0.42},
        )
        assert status_resp.status_code == 200, status_resp.text
        assert status_resp.json()["status"] == "completed"
        assert status_resp.json()["total_cost_usd"] == 0.42

        stream_resp = await client.get(
            f"/api/runs/{run_id}/events",
            params={"after": 1},
            headers=headers,
        )
        assert stream_resp.status_code == 200
        assert stream_resp.headers["content-type"].startswith("text/event-stream")
