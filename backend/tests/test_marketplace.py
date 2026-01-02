import io
import zipfile
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

import os

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("CLERK_TEST_MODE", "true")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")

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


def auth_headers(email="marketplace@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


def _build_plugin_zip() -> bytes:
    """Create an in-memory ZIP file containing a minimal plugin."""

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        # Plugin root folder
        zf.writestr("demo-plugin/.claude-plugin/plugin.json", '{"name": "demo-plugin", "version": "0.1.0", "description": "Demo plugin"}')
        zf.writestr("demo-plugin/skills/example/SKILL.md", "# Example Skill\n\nDemo skill.")
    return buf.getvalue()


async def _create_workspace(client, headers, name="WS", description="desc"):
    resp = await client.post(
        "/api/workspaces",
        json={"name": name, "description": description},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def _upload_plugin(client, workspace_id, headers):
    content = _build_plugin_zip()
    upload_resp = await client.post(
        f"/api/workspaces/{workspace_id}/plugins/upload",
        files={"file": ("demo-plugin.zip", content, "application/zip")},
        headers=headers,
    )
    assert upload_resp.status_code == 201, upload_resp.text


async def test_publish_and_list_marketplace_skill():
    async with build_client() as client:
        headers = auth_headers()
        workspace_id = await _create_workspace(client, headers)
        await _upload_plugin(client, workspace_id, headers)

        publish_resp = await client.post(
            "/api/marketplace/skills/publish",
            json={"workspace_id": workspace_id, "plugin_name": "demo-plugin"},
            headers=headers,
        )
        assert publish_resp.status_code == 201, publish_resp.text
        body = publish_resp.json()
        assert body["display_name"] == "demo-plugin"

        list_resp = await client.get("/api/marketplace/skills", headers=headers)
        assert list_resp.status_code == 200
        skills = list_resp.json()
        assert any(skill["plugin_name"] == "demo-plugin" for skill in skills)


async def test_import_marketplace_skill_into_workspace():
    async with build_client() as client:
        headers = auth_headers("marketplace-import@example.com")
        source_workspace_id = await _create_workspace(client, headers, name="Source WS")
        await _upload_plugin(client, source_workspace_id, headers)

        publish_resp = await client.post(
            "/api/marketplace/skills/publish",
            json={"workspace_id": source_workspace_id, "plugin_name": "demo-plugin"},
            headers=headers,
        )
        assert publish_resp.status_code == 201, publish_resp.text
        skill_id = publish_resp.json()["id"]

        target_workspace_id = await _create_workspace(client, headers, name="Target WS")

        import_resp = await client.post(
            f"/api/marketplace/skills/{skill_id}/import",
            json={"workspace_id": target_workspace_id},
            headers=headers,
        )
        assert import_resp.status_code == 201, import_resp.text
        assert import_resp.json()["plugin_name"] == "demo-plugin"

        list_resp = await client.get(
            f"/api/workspaces/{target_workspace_id}/plugins",
            headers=headers,
        )
        assert list_resp.status_code == 200
        plugins = list_resp.json()
        assert any(plugin["plugin_name"] == "demo-plugin" for plugin in plugins)
