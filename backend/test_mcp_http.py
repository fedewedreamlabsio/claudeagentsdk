"""Test MCP with HTTP transport (not SSE)."""
import asyncio
import json
import os
import sys

from claude_agent_sdk import ClaudeSDKClient, ClaudeAgentOptions, SystemMessage, AssistantMessage, ResultMessage


async def main():
    token = os.environ.get("N8N_MCP_TOKEN", "")
    if not token:
        print("ERROR: N8N_MCP_TOKEN not set")
        sys.exit(1)

    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("ERROR: ANTHROPIC_API_KEY not set")
        sys.exit(1)

    # Use HTTP transport instead of SSE!
    mcp_config = {
        "n8n-mcp": {
            "type": "http",  # <-- HTTP, not SSE!
            "url": "https://api.n8n-mcp.com",
            "headers": {"Authorization": f"Bearer {token}"}
        }
    }

    print(f"MCP Config: {json.dumps(mcp_config, indent=2)}")

    options = ClaudeAgentOptions(
        mcp_servers=mcp_config,
        allowed_tools=None,  # Allow all
        permission_mode="bypassPermissions",
        max_turns=3,
    )

    client = ClaudeSDKClient(options)

    try:
        print("\nConnecting...")
        await client.connect()
        print("Connected!")

        server_info = await client.get_server_info()
        print(f"\nServer Info: {json.dumps(server_info, indent=2, default=str)}")

        print("\nAsking about MCP tools...")
        await client.query("What MCP tools do you have? List them.")

        async for msg in client.receive_response():
            if isinstance(msg, SystemMessage):
                print(f"[System] {msg.subtype}: {json.dumps(msg.data, indent=2, default=str)}")

            elif isinstance(msg, AssistantMessage):
                for block in msg.content:
                    if hasattr(block, 'text'):
                        print(f"[Text] {block.text}")
                    elif hasattr(block, 'name'):
                        print(f"[Tool] {block.name}: {block.input}")

            elif isinstance(msg, ResultMessage):
                print(f"\n[Done] turns={msg.num_turns}, cost=${msg.total_cost_usd}")
                break

    except Exception as e:
        print(f"\nERROR: {type(e).__name__}: {e}")
        import traceback
        traceback.print_exc()
    finally:
        await client.disconnect()


if __name__ == "__main__":
    asyncio.run(main())
