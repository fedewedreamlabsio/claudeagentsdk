import os
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from app import app  # noqa: E402

pytestmark = pytest.mark.anyio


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


def auth_headers(email="settings@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def _create_workspace(client, headers):
    response = await client.post(
        "/api/workspaces",
        json={"name": "Settings Workspace", "description": "Settings tests"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def test_workspace_settings_roundtrip():
    async with build_client() as client:
        headers = auth_headers()
        workspace_id = await _create_workspace(client, headers)

        get_resp = await client.get(
            f"/api/workspaces/{workspace_id}/settings",
            headers=headers,
        )
        assert get_resp.status_code == 200, get_resp.text
        data = get_resp.json()
        assert data["system_prompt_mode"] == "default"
        assert data["system_prompt_append"] is None
        assert data["system_prompt_custom"] is None
        assert data["model"] is None
        assert data["thinking_budget"] is None

        update_resp = await client.patch(
            f"/api/workspaces/{workspace_id}/settings",
            json={
                "system_prompt_mode": "append",
                "system_prompt_append": "Be brief.",
                "model": "claude-sonnet",
                "thinking_budget": 512,
            },
            headers=headers,
        )
        assert update_resp.status_code == 200, update_resp.text
        updated = update_resp.json()
        assert updated["system_prompt_mode"] == "append"
        assert updated["system_prompt_append"] == "Be brief."
        assert updated["model"] == "claude-sonnet"
        assert updated["thinking_budget"] == 512

        invalid_resp = await client.patch(
            f"/api/workspaces/{workspace_id}/settings",
            json={
                "system_prompt_mode": "custom",
                "system_prompt_custom": "",
            },
            headers=headers,
        )
        assert invalid_resp.status_code == 400

        custom_resp = await client.patch(
            f"/api/workspaces/{workspace_id}/settings",
            json={
                "system_prompt_mode": "custom",
                "system_prompt_custom": "You are a focused assistant.",
            },
            headers=headers,
        )
        assert custom_resp.status_code == 200, custom_resp.text
        custom_data = custom_resp.json()
        assert custom_data["system_prompt_mode"] == "custom"
        assert custom_data["system_prompt_custom"] == "You are a focused assistant."
