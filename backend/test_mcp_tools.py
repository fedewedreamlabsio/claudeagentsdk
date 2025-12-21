"""Test MCP tool visibility - run this to debug MCP issues."""
import asyncio
import json
import os
import sys
from pathlib import Path

# Ensure we can import from src
sys.path.insert(0, str(Path(__file__).parent / "src"))

from claude_agent_sdk import ClaudeSDKClient, ClaudeAgentOptions, SystemMessage, AssistantMessage, ResultMessage


async def test_mcp_tools(mcp_config: dict, test_name: str, allowed_tools: list = None):
    """Test if MCP tools are visible with given config."""
    print(f"\n{'='*60}")
    print(f"TEST: {test_name}")
    print(f"{'='*60}")
    print(f"MCP Config: {json.dumps(mcp_config, indent=2)}")
    print(f"Allowed Tools: {allowed_tools}")

    options = ClaudeAgentOptions(
        mcp_servers=mcp_config,
        allowed_tools=allowed_tools,
        permission_mode="bypassPermissions",
        max_turns=3,
    )

    client = ClaudeSDKClient(options)

    try:
        print("\nConnecting...")
        await client.connect()
        print("Connected!")

        # Get server info
        server_info = await client.get_server_info()
        print(f"\nServer Info: {json.dumps(server_info, indent=2, default=str)}")

        # Ask Claude to list MCP tools
        print("\nAsking Claude to list MCP tools...")
        await client.query("List all MCP tools you have access to. Just list the tool names, nothing else.")

        mcp_tools_found = []
        response_text = ""

        async for msg in client.receive_response():
            if isinstance(msg, SystemMessage):
                print(f"[System] {msg.subtype}: {msg.data}")
                # Check for MCP status in system messages
                if msg.subtype == "init" and isinstance(msg.data, dict):
                    if "tools" in msg.data:
                        for tool in msg.data.get("tools", []):
                            if tool.startswith("mcp__"):
                                mcp_tools_found.append(tool)
                    if "mcp_servers" in msg.data:
                        print(f"MCP Servers in init: {msg.data['mcp_servers']}")

            elif isinstance(msg, AssistantMessage):
                for block in msg.content:
                    if hasattr(block, 'text'):
                        response_text += block.text
                    elif hasattr(block, 'name'):
                        print(f"[Tool Use] {block.name}")
                        if block.name.startswith("mcp__"):
                            mcp_tools_found.append(block.name)

            elif isinstance(msg, ResultMessage):
                print(f"\n[Result] turns={msg.num_turns}, cost=${msg.total_cost_usd}")
                break

        print(f"\nClaude's response:\n{response_text[:1000]}")
        print(f"\nMCP tools found in messages: {mcp_tools_found}")

        # Check if any mcp__ tools mentioned in response
        if "mcp__" in response_text:
            print("\n>>> SUCCESS: MCP tools mentioned in response!")
            return True
        elif mcp_tools_found:
            print("\n>>> SUCCESS: MCP tools found in system messages!")
            return True
        else:
            print("\n>>> FAILED: No MCP tools visible")
            return False

    except Exception as e:
        print(f"\n>>> ERROR: {type(e).__name__}: {e}")
        import traceback
        traceback.print_exc()
        return False
    finally:
        await client.disconnect()


async def main():
    # Get token from env or use placeholder
    token = os.environ.get("N8N_MCP_TOKEN", "")
    if not token:
        print("WARNING: N8N_MCP_TOKEN not set - using placeholder")
        token = "nmcp_placeholder"

    # Test configurations to try
    configs = [
        # Test 1: Direct format (what we've been using)
        {
            "name": "Direct format with /sse path",
            "config": {
                "n8n-mcp": {
                    "type": "sse",
                    "url": "https://api.n8n-mcp.com/sse",
                    "headers": {"Authorization": f"Bearer {token}"}
                }
            },
            "allowed_tools": None,  # Try None = allow all?
        },
        # Test 2: Direct format without explicit type
        {
            "name": "Direct format, no type (auto-detect)",
            "config": {
                "n8n-mcp": {
                    "url": "https://api.n8n-mcp.com/sse",
                    "headers": {"Authorization": f"Bearer {token}"}
                }
            },
            "allowed_tools": None,
        },
        # Test 3: With explicit allowed_tools list
        {
            "name": "With explicit allowed_tools",
            "config": {
                "n8n-mcp": {
                    "type": "sse",
                    "url": "https://api.n8n-mcp.com/sse",
                    "headers": {"Authorization": f"Bearer {token}"}
                }
            },
            "allowed_tools": [
                "Read", "Write", "Bash",
                "mcp__n8n-mcp__tools_documentation",
                "mcp__n8n-mcp__execute_workflow",
                "mcp__n8n-mcp__list_workflows",
            ],
        },
        # Test 4: Empty allowed_tools (should block all)
        {
            "name": "Empty allowed_tools (expect failure)",
            "config": {
                "n8n-mcp": {
                    "type": "sse",
                    "url": "https://api.n8n-mcp.com/sse",
                    "headers": {"Authorization": f"Bearer {token}"}
                }
            },
            "allowed_tools": [],  # This should block everything
        },
        # Test 5: Without /sse in URL
        {
            "name": "Without /sse path (might fail)",
            "config": {
                "n8n-mcp": {
                    "type": "sse",
                    "url": "https://api.n8n-mcp.com",
                    "headers": {"Authorization": f"Bearer {token}"}
                }
            },
            "allowed_tools": None,
        },
    ]

    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("ERROR: ANTHROPIC_API_KEY not set")
        sys.exit(1)

    results = {}

    for cfg in configs:
        success = await test_mcp_tools(
            cfg["config"],
            cfg["name"],
            cfg.get("allowed_tools")
        )
        results[cfg["name"]] = success
        print("\n" + "-"*60)

    # Summary
    print("\n" + "="*60)
    print("SUMMARY")
    print("="*60)
    for name, success in results.items():
        status = "PASS" if success else "FAIL"
        print(f"  [{status}] {name}")


if __name__ == "__main__":
    asyncio.run(main())
