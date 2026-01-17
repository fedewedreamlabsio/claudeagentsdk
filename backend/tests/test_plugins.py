import io
import os
import zipfile
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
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


def _build_plugin_zip() -> bytes:
    """Create an in-memory ZIP file containing a minimal plugin."""

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        # Plugin root folder
        zf.writestr("demo-plugin/.claude-plugin/plugin.json", '{"name": "demo-plugin", "version": "0.1.0"}')
        zf.writestr("demo-plugin/skills/example/SKILL.md", "# Example Skill\n\nDemo skill.")
    return buf.getvalue()


def _build_skill_zip() -> bytes:
    """Create an in-memory ZIP file mimicking a Claude skill export.

    Structure:

    my-skill/
      SKILL.md
      assets/info.txt
    """

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("my-skill/SKILL.md", "# My Skill\n\nExample skill exported from Claude.")
        zf.writestr("my-skill/assets/info.txt", "Some asset content")
    return buf.getvalue()


@pytest.mark.parametrize("path_variant", ["/api/workspaces", "/api/workspaces/"])
async def test_upload_list_delete_plugin(path_variant):
    content = _build_plugin_zip()

    async with build_client() as client:
        headers = auth_headers()

        ws_resp = await client.post(
            path_variant,
            json={"name": "Plugins WS", "description": "Workspace for plugin tests"},
            headers=headers,
        )
        assert ws_resp.status_code == 201, ws_resp.text
        workspace_id = ws_resp.json()["id"]

        upload_resp = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/upload",
            files={"file": ("demo-plugin.zip", content, "application/zip")},
            headers=headers,
        )
        assert upload_resp.status_code == 201, upload_resp.text
        body = upload_resp.json()
        assert body["plugin_name"] == "demo-plugin"
        assert body["manifest"]["name"] == "demo-plugin"

        list_resp = await client.get(f"/api/workspaces/{workspace_id}/plugins", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        plugins = list_resp.json()
        names = [p["plugin_name"] for p in plugins]
        assert "demo-plugin" in names

        delete_resp = await client.delete(
            f"/api/workspaces/{workspace_id}/plugins/demo-plugin",
            headers=headers,
        )
        assert delete_resp.status_code == 204, delete_resp.text

        list_resp = await client.get(f"/api/workspaces/{workspace_id}/plugins", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        plugins = list_resp.json()
        names = [p["plugin_name"] for p in plugins]
        assert "demo-plugin" not in names


async def test_upload_skill_zip_converted_to_plugin():
    """Uploading a skill-only ZIP should be wrapped into a minimal plugin."""

    content = _build_skill_zip()

    async with build_client() as client:
        headers = auth_headers(email="skills@example.com")

        ws_resp = await client.post(
            "/api/workspaces",
            json={"name": "Skills WS", "description": "Workspace for skill tests"},
            headers=headers,
        )
        assert ws_resp.status_code == 201, ws_resp.text
        workspace_id = ws_resp.json()["id"]

        upload_resp = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/upload",
            files={"file": ("my-skill.zip", content, "application/zip")},
            headers=headers,
        )
        assert upload_resp.status_code == 201, upload_resp.text
        body = upload_resp.json()
        assert body["plugin_name"] == "my-skill"
        assert body["manifest"]["name"] == "my-skill"
        skills_manifest = body["manifest"].get("skills") or []
        assert skills_manifest, "Skill manifest entry should be present"
        assert skills_manifest[0]["path"] == "skills/my-skill/SKILL.md"

        list_resp = await client.get(f"/api/workspaces/{workspace_id}/plugins", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        plugins = list_resp.json()
        names = [p["plugin_name"] for p in plugins]
        assert "my-skill" in names


async def test_install_marketplace_plugin(monkeypatch, tmp_path):
    async with build_client() as client:
        headers = auth_headers(email="marketplace@example.com")

        ws_resp = await client.post(
            "/api/workspaces",
            json={"name": "Marketplace WS", "description": "Workspace for marketplace tests"},
            headers=headers,
        )
        assert ws_resp.status_code == 201, ws_resp.text
        workspace_id = ws_resp.json()["id"]

        marketplace_root = tmp_path / "marketplace"
        plugin_root = marketplace_root / "plugins" / "demo-plugin"
        manifest_dir = plugin_root / ".claude-plugin"
        manifest_dir.mkdir(parents=True, exist_ok=True)
        (manifest_dir / "plugin.json").write_text('{"name": "demo-plugin", "version": "1.0.0"}')

        marketplace_json = {
            "name": "demo-marketplace",
            "owner": {"name": "Demo"},
            "plugins": [
                {
                    "name": "demo-plugin",
                    "source": "./plugins/demo-plugin",
                    "description": "Demo plugin",
                }
            ],
        }

        from claudeagentsdk.routers import workspaces as workspaces_router

        def fake_load_marketplace_catalog(_url, _tempdirs):
            return marketplace_json, marketplace_root, None

        monkeypatch.setattr(workspaces_router, "_load_marketplace_catalog", fake_load_marketplace_catalog)

        resp = await client.post(
            f"/api/workspaces/{workspace_id}/plugins/marketplace",
            json={
                "marketplace_url": "https://github.com/EveryInc/compound-engineering-plugin.git",
                "plugin": "demo-plugin",
            },
            headers=headers,
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["success"] is True
        assert "Installed" in body["output"]

        list_resp = await client.get(f"/api/workspaces/{workspace_id}/plugins", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        plugin_names = [item["plugin_name"] for item in list_resp.json()]
        assert "demo-plugin" in plugin_names
