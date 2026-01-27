import os
import shutil
from pathlib import Path
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

CLI_PATH = os.environ.get("CLAUDE_CLI_PATH") or shutil.which("claude")
if not CLI_PATH or (not Path(CLI_PATH).exists() and not shutil.which(CLI_PATH)):
    pytest.skip(
        "Claude CLI not found. Install Claude Code and set CLAUDE_CLI_PATH or ensure `claude` is on PATH.",
        allow_module_level=True,
    )

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")
os.environ.setdefault("CLAUDE_CLI_PATH", CLI_PATH)

from app import app  # noqa: E402


pytestmark = pytest.mark.anyio

MARKETPLACE_SOURCE = "https://github.com/REMI-Agents/remi-engineering-marketplace.git"
MARKETPLACE_NAME = "remi-engineering"
PLUGIN_SPEC = "helloremi@remi-engineering"
PLUGIN_NAME = "helloremi"


@asynccontextmanager
async def build_client():
    transport = ASGITransport(app=app)
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=transport,
            base_url="http://testserver",
            follow_redirects=True,
            timeout=120.0,
        ) as client:
            yield client


def auth_headers(email="plugins-e2e@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def _safe_post(client, url, json=None, headers=None):
    try:
        return await client.post(url, json=json, headers=headers)
    except Exception:
        return None


async def _safe_delete(client, url, headers=None):
    try:
        return await client.delete(url, headers=headers)
    except Exception:
        return None


async def test_marketplace_plugin_flow():
    async with build_client() as client:
        headers = auth_headers()

        ws_resp = await client.post(
            "/api/workspaces",
            json={"name": "Plugins E2E", "description": "Workspace for plugin marketplace E2E"},
            headers=headers,
        )
        assert ws_resp.status_code == 201, ws_resp.text
        workspace_id = ws_resp.json()["id"]

        try:
            add_resp = await client.post(
                f"/api/workspaces/{workspace_id}/plugins/marketplaces/add",
                json={"source": MARKETPLACE_SOURCE},
                headers=headers,
            )
            assert add_resp.status_code == 200, add_resp.text

            list_marketplaces = await client.get(
                f"/api/workspaces/{workspace_id}/plugins/marketplaces",
                headers=headers,
            )
            assert list_marketplaces.status_code == 200, list_marketplaces.text
            marketplaces = list_marketplaces.json()
            assert any(item.get("name") == MARKETPLACE_NAME for item in marketplaces)

            install_resp = await client.post(
                f"/api/workspaces/{workspace_id}/plugins/install",
                json={"plugin": PLUGIN_SPEC},
                headers=headers,
            )
            assert install_resp.status_code == 200, install_resp.text

            list_plugins = await client.get(
                f"/api/workspaces/{workspace_id}/plugins",
                headers=headers,
            )
            assert list_plugins.status_code == 200, list_plugins.text
            plugins = list_plugins.json()
            assert any(
                PLUGIN_NAME in (item.get("id") or item.get("name") or "")
                for item in plugins
            )

            disable_resp = await client.post(
                f"/api/workspaces/{workspace_id}/plugins/disable",
                json={"plugin": PLUGIN_NAME},
                headers=headers,
            )
            assert disable_resp.status_code == 200, disable_resp.text

            enable_resp = await client.post(
                f"/api/workspaces/{workspace_id}/plugins/enable",
                json={"plugin": PLUGIN_NAME},
                headers=headers,
            )
            assert enable_resp.status_code == 200, enable_resp.text

            update_resp = await client.post(
                f"/api/workspaces/{workspace_id}/plugins/marketplaces/update",
                json={"name": None},
                headers=headers,
            )
            assert update_resp.status_code == 200, update_resp.text
        finally:
            await _safe_post(
                client,
                f"/api/workspaces/{workspace_id}/plugins/uninstall",
                json={"plugin": PLUGIN_NAME},
                headers=headers,
            )
            await _safe_post(
                client,
                f"/api/workspaces/{workspace_id}/plugins/marketplaces/remove",
                json={"name": MARKETPLACE_NAME},
                headers=headers,
            )
            await _safe_delete(
                client,
                f"/api/workspaces/{workspace_id}",
                headers=headers,
            )
