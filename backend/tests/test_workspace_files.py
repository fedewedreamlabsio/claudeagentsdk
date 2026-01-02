import io
import os
import pathlib
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from app import app  # noqa: E402
from claudeagentsdk.config import get_settings  # noqa: E402
from claudeagentsdk.db import SessionLocal  # noqa: E402
from claudeagentsdk.models import AgentRun, RunEvent, Workspace, WorkspaceSession  # noqa: E402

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


def auth_headers(email="files@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def _create_workspace(client, headers):
    response = await client.post(
        "/api/workspaces",
        json={"name": "Files Workspace", "description": "File tests"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def test_workspace_file_crud_and_visibility():
    async with build_client() as client:
        headers = auth_headers()
        workspace_id = await _create_workspace(client, headers)

        upload_visible = await client.post(
            f"/api/workspaces/{workspace_id}/files",
            files={"file": ("notes.txt", b"hello world", "text/plain")},
            headers=headers,
        )
        assert upload_visible.status_code == 201, upload_visible.text
        visible_id = upload_visible.json()["id"]

        upload_hidden = await client.post(
            f"/api/workspaces/{workspace_id}/files",
            files={"file": (".env", b"SECRET=1", "text/plain")},
            headers=headers,
        )
        assert upload_hidden.status_code == 201, upload_hidden.text

        list_resp = await client.get(
            f"/api/workspaces/{workspace_id}/files",
            headers=headers,
        )
        assert list_resp.status_code == 200, list_resp.text
        filenames = [item["filename"] for item in list_resp.json()]
        assert "notes.txt" in filenames
        assert ".env" not in filenames

        workspace_resp = await client.get(
            f"/api/workspaces/{workspace_id}",
            headers=headers,
        )
        assert workspace_resp.status_code == 200
        assert workspace_resp.json()["file_count"] == 1

        content_resp = await client.get(
            f"/api/workspaces/{workspace_id}/files/{visible_id}/content",
            headers=headers,
        )
        assert content_resp.status_code == 200
        assert content_resp.text == "hello world"

        download_resp = await client.get(
            f"/api/workspaces/{workspace_id}/files/{visible_id}/download",
            headers=headers,
        )
        assert download_resp.status_code == 200
        assert download_resp.content == b"hello world"

        delete_resp = await client.delete(
            f"/api/workspaces/{workspace_id}/files/{visible_id}",
            headers=headers,
        )
        assert delete_resp.status_code == 204

        list_after = await client.get(
            f"/api/workspaces/{workspace_id}/files",
            headers=headers,
        )
        assert list_after.status_code == 200
        filenames = [item["filename"] for item in list_after.json()]
        assert "notes.txt" not in filenames


async def test_workspace_file_scan_and_content_limits():
    async with build_client() as client:
        headers = auth_headers("scan@example.com")
        workspace_id = await _create_workspace(client, headers)

        settings = get_settings()
        workspace_dir = pathlib.Path(settings.workspace_root) / workspace_id
        nested_dir = workspace_dir / "src"
        nested_dir.mkdir(parents=True, exist_ok=True)
        nested_file = nested_dir / "main.py"
        nested_file.write_text("print('hello')", encoding="utf-8")
        hidden_file = workspace_dir / ".hidden"
        hidden_file.write_text("secret", encoding="utf-8")

        list_resp = await client.get(
            f"/api/workspaces/{workspace_id}/files",
            headers=headers,
        )
        assert list_resp.status_code == 200, list_resp.text
        filenames = [item["filename"] for item in list_resp.json()]
        assert "src/main.py" in filenames
        assert ".hidden" not in filenames

        tree_resp = await client.get(
            "/api/files/tree",
            params={"workspace_id": workspace_id, "include_hidden": False},
            headers=headers,
        )
        assert tree_resp.status_code == 200
        tree = tree_resp.json()
        child_names = {child["name"] for child in tree.get("children", [])}
        assert "src" in child_names
        assert ".hidden" not in child_names

        long_content = "x" * 3000
        long_file = workspace_dir / "long.txt"
        long_file.write_text(long_content, encoding="utf-8")
        content_resp = await client.get(
            "/api/files/content",
            params={"workspace_id": workspace_id, "path": "long.txt", "max_bytes": 1000},
            headers=headers,
        )
        assert content_resp.status_code == 200
        returned = content_resp.json()["content"]
        assert len(returned.encode("utf-8")) <= 1000


async def test_workspace_file_content_rejects_binary():
    async with build_client() as client:
        headers = auth_headers("binary@example.com")
        workspace_id = await _create_workspace(client, headers)

        binary_payload = io.BytesIO(b"\xff\xfe\x00\x00")
        upload_resp = await client.post(
            f"/api/workspaces/{workspace_id}/files",
            files={"file": ("image.bin", binary_payload, "application/octet-stream")},
            headers=headers,
        )
        assert upload_resp.status_code == 201, upload_resp.text
        file_id = upload_resp.json()["id"]

        content_resp = await client.get(
            f"/api/workspaces/{workspace_id}/files/{file_id}/content",
            headers=headers,
        )
        assert content_resp.status_code == 415
        assert content_resp.json()["detail"] == "File is binary and cannot be displayed as text"


async def test_delete_workspace_with_invalid_directory_path():
    async with build_client() as client:
        headers = auth_headers("delete@example.com")
        workspace_id = await _create_workspace(client, headers)

        with SessionLocal() as session:
            workspace = session.get(Workspace, workspace_id)
            workspace.directory_path = ""
            session.add(workspace)
            session.commit()

        delete_resp = await client.delete(
            f"/api/workspaces/{workspace_id}",
            headers=headers,
        )
        assert delete_resp.status_code == 204, delete_resp.text

        get_resp = await client.get(
            f"/api/workspaces/{workspace_id}",
            headers=headers,
        )
        assert get_resp.status_code == 404


async def test_delete_workspace_cleans_related_records():
    async with build_client() as client:
        headers = auth_headers("cleanup@example.com")
        workspace_id = await _create_workspace(client, headers)

        run_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "cleanup run"},
            headers=headers,
        )
        assert run_resp.status_code == 201, run_resp.text
        run_id = run_resp.json()["id"]
        session_id = run_resp.json()["workspace_session_id"]

        delete_resp = await client.delete(
            f"/api/workspaces/{workspace_id}",
            headers=headers,
        )
        assert delete_resp.status_code == 204, delete_resp.text

        with SessionLocal() as session:
            assert session.get(Workspace, workspace_id) is None
            assert session.get(WorkspaceSession, session_id) is None
            assert session.get(AgentRun, run_id) is None
            assert session.query(RunEvent).filter(RunEvent.run_id == run_id).count() == 0
