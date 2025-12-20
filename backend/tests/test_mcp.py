import json
import os
from pathlib import Path

from fastapi.testclient import TestClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")

from app import app  # noqa: E402
from claudeagentsdk.config import get_settings  # noqa: E402


def get_client():
    return TestClient(app)


def authenticate(client, email="mcp@example.com", password="password123"):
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


def test_mcp_config_flow():
    settings = get_settings()

    with get_client() as client:
        headers = authenticate(client)

        ws_resp = client.post(
            "/api/workspaces",
            json={"name": "Workspace with MCP"},
            headers=headers,
        )
        assert ws_resp.status_code == 201, ws_resp.text
        workspace_id = ws_resp.json()["id"]

        list_resp = client.get(f"/api/workspaces/{workspace_id}/mcp", headers=headers)
        assert list_resp.status_code == 200, list_resp.text
        body = list_resp.json()
        assert body["entries"] == {}
        assert body["exists"] is False

        first_payload = {
            "entries": {
                "n8n-mcp": {
                    "url": "https://api.n8n-mcp.com",
                    "headers": {"Authorization": "Bearer test"},
                }
            }
        }
        upsert_resp = client.post(
            f"/api/workspaces/{workspace_id}/mcp",
            json=first_payload,
            headers=headers,
        )
        assert upsert_resp.status_code == 200, upsert_resp.text
        assert upsert_resp.json()["entries"]["n8n-mcp"]["url"].startswith("https://")

        second_payload = {
            "entries": {
                "notion-mcp": {
                    "command": "notion-mcp",
                    "env": {"NOTION_KEY": "abc"},
                }
            },
            "mode": "merge",
        }
        merge_resp = client.post(
            f"/api/workspaces/{workspace_id}/mcp",
            json=second_payload,
            headers=headers,
        )
        assert merge_resp.status_code == 200, merge_resp.text
        merged_entries = merge_resp.json()["entries"]
        assert set(merged_entries.keys()) == {"n8n-mcp", "notion-mcp"}

        replace_payload = {
            "entries": {
                "fresh": {"url": "https://fresh.example"}
            },
            "mode": "replace",
        }
        replace_resp = client.post(
            f"/api/workspaces/{workspace_id}/mcp",
            json=replace_payload,
            headers=headers,
        )
        assert replace_resp.status_code == 200, replace_resp.text
        assert list(replace_resp.json()["entries"].keys()) == ["fresh"]

        workspace_dir = Path(settings.workspace_root) / workspace_id
        config_path = workspace_dir / ".mcp.json"
        assert config_path.exists()
        saved = json.loads(config_path.read_text(encoding="utf-8"))
        assert saved == replace_payload["entries"]


def test_invalid_mcp_entry_rejected():
    with get_client() as client:
        headers = authenticate(client, email="invalid-mcp@example.com")
        ws_resp = client.post(
            "/api/workspaces",
            json={"name": "Invalid MCP"},
            headers=headers,
        )
        assert ws_resp.status_code == 201
        workspace_id = ws_resp.json()["id"]

        bad_payload = {"entries": {"bad": "not-an-object"}}
        resp = client.post(f"/api/workspaces/{workspace_id}/mcp", json=bad_payload, headers=headers)
        assert resp.status_code == 400
        assert "must be an object" in resp.json()["detail"]
