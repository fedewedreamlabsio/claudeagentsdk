import json
import os
from pathlib import Path
from contextlib import asynccontextmanager

import pytest

from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from app import app, _transform_mcp_config  # noqa: E402
from claudeagentsdk.config import get_settings  # noqa: E402
from claudeagentsdk.mcp import sanitize_mcp_servers  # noqa: E402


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


def auth_headers(email="mcp@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def test_mcp_config_flow():
    settings = get_settings()

    async with build_client() as client:
        headers = auth_headers()

        ws_resp = await client.post(
            "/api/workspaces",
            json={"name": "Workspace with MCP"},
            headers=headers,
        )
        assert ws_resp.status_code == 201, ws_resp.text
        workspace_id = ws_resp.json()["id"]

        list_resp = await client.get(f"/api/workspaces/{workspace_id}/mcp", headers=headers)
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
        upsert_resp = await client.post(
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
        merge_resp = await client.post(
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
        replace_resp = await client.post(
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


async def test_invalid_mcp_entry_rejected():
    async with build_client() as client:
        headers = auth_headers(email="invalid-mcp@example.com")
        ws_resp = await client.post(
            "/api/workspaces",
            json={"name": "Invalid MCP"},
            headers=headers,
        )
        assert ws_resp.status_code == 201
        workspace_id = ws_resp.json()["id"]

        bad_payload = {"entries": {"bad": "not-an-object"}}
        resp = await client.post(f"/api/workspaces/{workspace_id}/mcp", json=bad_payload, headers=headers)
        assert resp.status_code == 400
        assert "must be an object" in resp.json()["detail"]


async def test_mcp_config_transformation():
    """Test that MCP config is properly transformed for Claude SDK."""
    settings = get_settings()
 
    async with build_client() as client:
        headers = auth_headers(email="mcp-transform@example.com")
        
        # Create workspace
        ws_resp = await client.post(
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
        resp = await client.post(f"/api/workspaces/{workspace_id}/mcp", json=sse_payload, headers=headers)
        assert resp.status_code == 200
        
        workspace_dir = Path(settings.workspace_root) / workspace_id
        config_path = workspace_dir / ".mcp.json"
        assert config_path.exists()
        
        raw_config = json.loads(config_path.read_text(encoding="utf-8"))
        assert "n8n-mcp" in raw_config
        assert raw_config["n8n-mcp"]["url"] == "https://api.n8n-mcp.com"
        assert "type" not in raw_config["n8n-mcp"]
        
        transformed = _transform_mcp_config(raw_config)
        assert transformed["n8n-mcp"]["type"] == "http"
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
    # n8n defaults to HTTP because their endpoint is not SSE
    assert transformed["n8n-mcp"]["type"] == "http"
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
    # n8n defaults to HTTP because their endpoint is not SSE
    assert transformed["n8n-mcp"]["type"] == "http"
    assert transformed["n8n-mcp"]["url"] == "https://api.n8n-mcp.com"


def _is_valid_tool_segment(name: str) -> bool:
    if not name:
        return False
    if not (name[0].isalpha() or name[0] == "_"):
        return False
    return all(ch.isalnum() or ch in "_.:-" for ch in name)


def test_mcp_server_name_sanitization():
    servers = {
        "@remi/engineering-marketplace": {"url": "https://example.com"},
        "123tool": {"command": "tool"},
        "safe-name": {"command": "ok"},
        "safe/name": {"command": "ok2"},
    }
    sanitized, mapping = sanitize_mcp_servers(servers, max_len=24)
    assert len(sanitized) == len(servers)
    assert mapping
    for name in sanitized:
        assert len(name) <= 24
        assert _is_valid_tool_segment(name)


def test_mcp_server_name_collision_disambiguation():
    servers = {
        "foo/bar": {"url": "https://example.com"},
        "foo_bar": {"url": "https://example.com/2"},
    }
    sanitized, _ = sanitize_mcp_servers(servers, max_len=24)
    assert len(sanitized) == 2
    assert len(set(sanitized.keys())) == 2
