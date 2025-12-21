"""Test fetching MCP tools directly."""
import asyncio
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "src"))

import httpx


async def fetch_mcp_tools(server_name: str, url: str, headers: dict) -> list:
    """Fetch tool names from an HTTP MCP server."""
    tools = []
    async with httpx.AsyncClient(timeout=10.0) as client:
        # Initialize MCP session
        print(f"Initializing MCP session with {url}...")
        init_resp = await client.post(
            url,
            headers={
                **headers,
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "claudeagentsdk", "version": "1.0"}
                }
            }
        )

        print(f"Init response: {init_resp.text[:500]}")

        # Parse SSE-style response
        init_text = init_resp.text
        init_data = None
        if "event: message" in init_text:
            for line in init_text.split("\n"):
                if line.startswith("data: "):
                    init_data = json.loads(line[6:])
                    break
        else:
            init_data = init_resp.json()

        if not init_data or "error" in init_data:
            print(f"Init error: {init_data}")
            return []

        print(f"Init success: {init_data.get('result', {}).get('serverInfo')}")

        # Get session ID from response header (MCP spec)
        session_id = init_resp.headers.get("Mcp-Session-Id")
        print(f"Session ID (from header): {session_id}")

        # List tools
        list_headers = {
            **headers,
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if session_id:
            list_headers["Mcp-Session-Id"] = session_id

        print(f"\nListing tools...")
        list_resp = await client.post(
            url,
            headers=list_headers,
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/list",
                "params": {}
            }
        )

        print(f"List response: {list_resp.text[:1000]}")

        list_text = list_resp.text
        list_data = None
        if "event: message" in list_text:
            for line in list_text.split("\n"):
                if line.startswith("data: "):
                    list_data = json.loads(line[6:])
                    break
        else:
            list_data = list_resp.json()

        if list_data and "result" in list_data and "tools" in list_data["result"]:
            for tool in list_data["result"]["tools"]:
                tool_name = tool.get("name")
                if tool_name:
                    tools.append(f"mcp__{server_name}__{tool_name}")

    return tools


async def main():
    token = os.environ.get("N8N_MCP_TOKEN", "")
    if not token:
        print("ERROR: N8N_MCP_TOKEN not set")
        sys.exit(1)

    tools = await fetch_mcp_tools(
        "n8n-mcp",
        "https://api.n8n-mcp.com",
        {"Authorization": f"Bearer {token}"}
    )

    print(f"\n{'='*60}")
    print(f"Found {len(tools)} tools:")
    for tool in tools:
        print(f"  - {tool}")


if __name__ == "__main__":
    asyncio.run(main())
