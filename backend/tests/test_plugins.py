import os
import subprocess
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


def auth_headers(email="plugins@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def _create_workspace(client, headers, name="Plugins WS"):
    resp = await client.post(
        "/api/workspaces",
        json={"name": name, "description": "Workspace for plugin tests"},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def _completed(stdout: str = "", stderr: str = "") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(args=["claude"], returncode=0, stdout=stdout, stderr=stderr)


async def test_list_plugins_uses_cli(monkeypatch):
    calls: list[list[str]] = []

    def fake_run_claude_cli(_workspace, args, timeout=120, extra_env=None):
        calls.append(args)
        return _completed(stdout='[{"name":"demo-plugin","version":"1.0.0","enabled":true}]')

    from claudeagentsdk.routers import workspaces as workspaces_router

    monkeypatch.setattr(workspaces_router, "run_claude_cli", fake_run_claude_cli)

    async with build_client() as client:
        headers = auth_headers()
        workspace_id = await _create_workspace(client, headers)

        resp = await client.get(f"/api/workspaces/{workspace_id}/plugins", headers=headers)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body[0]["name"] == "demo-plugin"
        assert ["plugin", "list", "--json"] in calls


async def test_plugin_actions_use_cli(monkeypatch):
    calls: list[list[str]] = []

    def fake_run_claude_cli(_workspace, args, timeout=120, extra_env=None):
        calls.append(args)
        return _completed(stdout="OK")

    from claudeagentsdk.routers import workspaces as workspaces_router

    monkeypatch.setattr(workspaces_router, "run_claude_cli", fake_run_claude_cli)

    async with build_client() as client:
        headers = auth_headers(email="actions@example.com")
        workspace_id = await _create_workspace(client, headers, name="Actions WS")

        install = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/install",
            json={"plugin": "demo-plugin@demo-marketplace"},
            headers=headers,
        )
        assert install.status_code == 200, install.text

        enable = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/enable",
            json={"plugin": "demo-plugin"},
            headers=headers,
        )
        assert enable.status_code == 200, enable.text

        disable = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/disable",
            json={"plugin": "demo-plugin"},
            headers=headers,
        )
        assert disable.status_code == 200, disable.text

        uninstall = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/uninstall",
            json={"plugin": "demo-plugin"},
            headers=headers,
        )
        assert uninstall.status_code == 200, uninstall.text

        assert ["plugin", "install", "demo-plugin@demo-marketplace", "--scope", "project"] in calls
        assert ["plugin", "enable", "demo-plugin", "--scope", "project"] in calls
        assert ["plugin", "disable", "demo-plugin", "--scope", "project"] in calls
        assert ["plugin", "uninstall", "demo-plugin", "--scope", "project"] in calls


async def test_marketplace_endpoints_use_cli(monkeypatch):
    calls: list[list[str]] = []

    def fake_run_claude_cli(_workspace, args, timeout=120, extra_env=None):
        calls.append(args)
        if args[:3] == ["plugin", "marketplace", "list"]:
            return _completed(stdout='[{"name":"demo","source":"https://example.com"}]')
        return _completed(stdout="OK")

    from claudeagentsdk.routers import workspaces as workspaces_router

    monkeypatch.setattr(workspaces_router, "run_claude_cli", fake_run_claude_cli)

    async with build_client() as client:
        headers = auth_headers(email="marketplace@example.com")
        workspace_id = await _create_workspace(client, headers, name="Marketplace WS")

        list_resp = await client.get(f"/api/workspaces/{workspace_id}/plugins/marketplaces", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        assert list_resp.json()[0]["name"] == "demo"

        add_resp = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/marketplaces/add",
            json={"source": "https://example.com/marketplace.json"},
            headers=headers,
        )
        assert add_resp.status_code == 200, add_resp.text

        remove_resp = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/marketplaces/remove",
            json={"name": "demo"},
            headers=headers,
        )
        assert remove_resp.status_code == 200, remove_resp.text

        update_resp = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/marketplaces/update",
            json={"name": None},
            headers=headers,
        )
        assert update_resp.status_code == 200, update_resp.text

        assert ["plugin", "marketplace", "list", "--json"] in calls
        assert ["plugin", "marketplace", "add", "https://example.com/marketplace.json"] in calls
        assert ["plugin", "marketplace", "remove", "demo"] in calls
        assert ["plugin", "marketplace", "update"] in calls
