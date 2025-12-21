import json
import os
from pathlib import Path

from fastapi.testclient import TestClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from app import app, _transform_mcp_config  # noqa: E402
from claudeagentsdk.config import get_settings  # noqa: E402


def get_client():
    return TestClient(app)


def auth_headers(email="mcp@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


def test_mcp_config_flow():
    settings = get_settings()

    with get_client() as client:
        headers = auth_headers()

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
        headers = auth_headers(email="invalid-mcp@example.com")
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


def test_mcp_config_transformation():
    """Test that MCP config is properly transformed for Claude SDK."""
    settings = get_settings()
    
    with get_client() as client:
        headers = auth_headers(email="mcp-transform@example.com")
        
        # Create workspace
        ws_resp = client.post(
            "/api/workspaces",
            json={"name": "MCP Transform Test"},
            headers=headers,
        )
        assert ws_resp.status_code == 201
        workspace_id = ws_resp.json()["id"]
        
        # Add SSE-type server (URL-based, no explicit type)
        sse_payload = {
            "entries": {
                "n8n-mcp": {
                    "url": "https://api.n8n-mcp.com",
                    "headers": {"Authorization": "Bearer test-token"}
                }
            }
        }
        resp = client.post(f"/api/workspaces/{workspace_id}/mcp", json=sse_payload, headers=headers)
        assert resp.status_code == 200
        
        # Read the raw file and verify it's stored as-is
        workspace_dir = Path(settings.workspace_root) / workspace_id
        config_path = workspace_dir / ".mcp.json"
        assert config_path.exists()
        
        raw_config = json.loads(config_path.read_text(encoding="utf-8"))
        assert "n8n-mcp" in raw_config
        assert raw_config["n8n-mcp"]["url"] == "https://api.n8n-mcp.com"
        # Type should NOT be in raw file (we add it at runtime)
        assert "type" not in raw_config["n8n-mcp"]
        
        # Now test the transformation logic directly
        from app import _transform_mcp_config
        transformed = _transform_mcp_config(raw_config)
        
        # After transformation, type should be added
        assert transformed["n8n-mcp"]["type"] == "sse"
        assert transformed["n8n-mcp"]["url"] == "https://api.n8n-mcp.com"


def test_mcp_stdio_type_detection():
    """Test that command-based servers get type: stdio."""
    raw_config = {
        "local-server": {
            "command": "python",
            "args": ["-m", "my_mcp_server"],
            "env": {"API_KEY": "test"}
        }
    }

    transformed = _transform_mcp_config(raw_config)

    assert transformed["local-server"]["type"] == "stdio"
    assert transformed["local-server"]["command"] == "python"


def test_mcp_config_official_format():
    """Test that official docs format (mcpServers wrapper) is supported."""
    # Official docs format with mcpServers wrapper
    official_format = {
        "mcpServers": {
            "n8n-mcp": {
                "url": "https://api.n8n-mcp.com",
                "headers": {"Authorization": "Bearer test"}
            }
        }
    }

    transformed = _transform_mcp_config(official_format)

    assert "n8n-mcp" in transformed
    assert transformed["n8n-mcp"]["type"] == "sse"
    assert transformed["n8n-mcp"]["url"] == "https://api.n8n-mcp.com"


def test_mcp_config_legacy_format():
    """Test that legacy format (no wrapper) is still supported."""
    # Legacy format without wrapper
    legacy_format = {
        "n8n-mcp": {
            "url": "https://api.n8n-mcp.com",
            "headers": {"Authorization": "Bearer test"}
        }
    }

    transformed = _transform_mcp_config(legacy_format)

    assert "n8n-mcp" in transformed
    assert transformed["n8n-mcp"]["type"] == "sse"
    assert transformed["n8n-mcp"]["url"] == "https://api.n8n-mcp.com"
