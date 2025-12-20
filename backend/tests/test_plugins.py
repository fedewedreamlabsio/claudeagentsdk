import io
import os
import pathlib
import zipfile

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")

from app import app  # noqa: E402


def get_client():
    return TestClient(app)


def authenticate(client, email="plugins@example.com", password="password123"):
    register_response = client.post(
        "/api/auth/register",
        json={"email": email, "password": password},
    )
    assert register_response.status_code in {201, 400}, register_response.text
    response = client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert response.status_code == 200, response.text
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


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
def test_upload_list_delete_plugin(path_variant):
    content = _build_plugin_zip()

    with get_client() as client:
        headers = authenticate(client)

        # Create workspace
        ws_resp = client.post(
            path_variant,
            json={"name": "Plugins WS", "description": "Workspace for plugin tests"},
            headers=headers,
        )
        assert ws_resp.status_code == 201, ws_resp.text
        workspace_id = ws_resp.json()["id"]

        # Upload plugin
        upload_resp = client.post(
            f"/api/workspaces/{workspace_id}/plugins/upload",
            files={"file": ("demo-plugin.zip", content, "application/zip")},
            headers=headers,
        )
        assert upload_resp.status_code == 201, upload_resp.text
        body = upload_resp.json()
        assert body["plugin_name"] == "demo-plugin"
        assert body["manifest"]["name"] == "demo-plugin"

        # List plugins
        list_resp = client.get(f"/api/workspaces/{workspace_id}/plugins", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        plugins = list_resp.json()
        names = [p["plugin_name"] for p in plugins]
        assert "demo-plugin" in names

        # Delete plugin
        delete_resp = client.delete(
            f"/api/workspaces/{workspace_id}/plugins/demo-plugin",
            headers=headers,
        )
        assert delete_resp.status_code == 204, delete_resp.text

        # Ensure it no longer appears
        list_resp = client.get(f"/api/workspaces/{workspace_id}/plugins", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        plugins = list_resp.json()
        names = [p["plugin_name"] for p in plugins]
        assert "demo-plugin" not in names


def test_upload_skill_zip_converted_to_plugin():
    """Uploading a skill-only ZIP should be wrapped into a minimal plugin."""

    content = _build_skill_zip()

    with get_client() as client:
        headers = authenticate(client, email="skills@example.com")

        ws_resp = client.post(
            "/api/workspaces",
            json={"name": "Skills WS", "description": "Workspace for skill tests"},
            headers=headers,
        )
        assert ws_resp.status_code == 201, ws_resp.text
        workspace_id = ws_resp.json()["id"]

        upload_resp = client.post(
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

        list_resp = client.get(f"/api/workspaces/{workspace_id}/plugins", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        plugins = list_resp.json()
        names = [p["plugin_name"] for p in plugins]
        assert "my-skill" in names
