"""Live test to verify MCP server registration with Claude Agent SDK."""
import asyncio
import json
import os
import sys
from pathlib import Path

# Setup env
os.environ.setdefault("ANTHROPIC_API_KEY", os.environ.get("ANTHROPIC_API_KEY", ""))

from claude_agent_sdk import ClaudeSDKClient, ClaudeAgentOptions, SystemMessage, AssistantMessage, ResultMessage


async def test_mcp_connection():
    """Test MCP server registration with Claude."""

    # The actual MCP config (SSE server)
    mcp_config = {
        "n8n-mcp": {
            "type": "sse",
            "url": "https://api.n8n-mcp.com",
            "headers": {
                "Authorization": "Bearer YOUR_TOKEN_HERE"  # Replace with real token
            }
        }
    }

    print("=" * 60)
    print("MCP Config being passed to SDK:")
    print(json.dumps(mcp_config, indent=2))
    print("=" * 60)

    options = ClaudeAgentOptions(
        mcp_servers=mcp_config,
        # IMPORTANT: For debugging, allow everything
        allowed_tools=[],
        disallowed_tools=[],
        permission_mode="bypassPermissions",  # Use bypass for testing
        max_turns=5,
    )

    print("\nClaudeAgentOptions:")
    print(f"  mcp_servers: {options.mcp_servers}")
    print(f"  allowed_tools: {options.allowed_tools}")
    print(f"  disallowed_tools: {options.disallowed_tools}")
    print(f"  permission_mode: {options.permission_mode}")
    print("=" * 60)

    client = ClaudeSDKClient(options)

    try:
        print("\nConnecting to Claude...")
        await client.connect()
        print("Connected!")

        # Check server info for MCP status
        server_info = await client.get_server_info()
        print("\n" + "=" * 60)
        print("Server Info:")
        print(json.dumps(server_info, indent=2, default=str) if server_info else "None")
        print("=" * 60)

        if server_info and "mcp_servers" in server_info:
            print("\nMCP Servers Status:")
            for mcp in server_info["mcp_servers"]:
                print(f"  - {mcp.get('name')}: {mcp.get('status')} {mcp.get('error', '')}")

        # Send a test query that should trigger MCP tool usage
        print("\n" + "=" * 60)
        print("Sending test query...")
        await client.query("What MCP tools do you have available? Please list them.")

        print("\nReceiving messages...")
        async for msg in client.receive_response():
            if isinstance(msg, SystemMessage):
                print(f"\n[SystemMessage] subtype={msg.subtype}")
                print(f"  data: {json.dumps(msg.data, indent=2, default=str)}")

            elif isinstance(msg, AssistantMessage):
                for block in msg.content:
                    if hasattr(block, 'text'):
                        print(f"\n[Assistant] {block.text[:500]}...")
                    elif hasattr(block, 'name'):
                        print(f"\n[ToolUse] {block.name}: {block.input}")

            elif isinstance(msg, ResultMessage):
                print(f"\n[Result] turns={msg.num_turns}, cost=${msg.total_cost_usd}")
                break

    except Exception as e:
        print(f"\nERROR: {type(e).__name__}: {e}")
        import traceback
        traceback.print_exc()
    finally:
        await client.disconnect()
        print("\nDisconnected.")


if __name__ == "__main__":
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("ERROR: Set ANTHROPIC_API_KEY environment variable")
        sys.exit(1)

    asyncio.run(test_mcp_connection())
