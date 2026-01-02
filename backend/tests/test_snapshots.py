import io
import os
import pathlib
import zipfile
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from app import app  # noqa: E402
from claudeagentsdk.config import get_settings  # noqa: E402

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


def auth_headers(email="snapshot@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def _create_workspace(client, headers):
    response = await client.post(
        "/api/workspaces",
        json={"name": "Snapshot Workspace", "description": "Snapshot tests"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def test_snapshot_download_respects_hidden_flag():
    async with build_client() as client:
        headers = auth_headers()
        workspace_id = await _create_workspace(client, headers)

        settings = get_settings()
        workspace_dir = pathlib.Path(settings.workspace_root) / workspace_id
        workspace_dir.mkdir(parents=True, exist_ok=True)
        (workspace_dir / "visible.txt").write_text("visible", encoding="utf-8")
        (workspace_dir / ".env").write_text("SECRET=1", encoding="utf-8")

        resp = await client.get(
            f"/api/workspaces/{workspace_id}/snapshot",
            params={"include_hidden": False},
            headers=headers,
        )
        assert resp.status_code == 200, resp.text

        with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
            names = set(zf.namelist())
        assert "visible.txt" in names
        assert ".env" not in names


async def test_snapshot_upload_replaces_workspace_contents():
    async with build_client() as client:
        headers = auth_headers("upload@example.com")
        workspace_id = await _create_workspace(client, headers)

        settings = get_settings()
        workspace_dir = pathlib.Path(settings.workspace_root) / workspace_id
        workspace_dir.mkdir(parents=True, exist_ok=True)
        (workspace_dir / "old.txt").write_text("old", encoding="utf-8")

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("new.txt", "new content")
        buf.seek(0)

        upload_resp = await client.post(
            f"/api/workspaces/{workspace_id}/snapshot",
            files={"file": ("snapshot.zip", buf.read(), "application/zip")},
            headers=headers,
        )
        assert upload_resp.status_code == 204, upload_resp.text

        list_resp = await client.get(
            f"/api/workspaces/{workspace_id}/files",
            headers=headers,
        )
        assert list_resp.status_code == 200, list_resp.text
        filenames = [item["filename"] for item in list_resp.json()]
        assert "new.txt" in filenames
        assert "old.txt" not in filenames
