"""Debug script to test MCP configuration flow."""
import json
import os
import sys
from pathlib import Path

# Add src to path
sys.path.insert(0, str(Path(__file__).parent / "src"))

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from app import _transform_mcp_config
from claude_agent_sdk import ClaudeAgentOptions
from claude_agent_sdk._internal.transport.subprocess_cli import SubprocessCLITransport


def test_mcp_config_to_cli_command():
    """Test the full flow from .mcp.json to CLI command."""

    # Simulate what would be in .mcp.json (user's actual config)
    mcp_json_content = {
        "n8n-mcp": {
            "url": "https://api.n8n-mcp.com",
            "headers": {
                "Authorization": "Bearer nmcp_test_token_here"
            }
        }
    }

    print("=" * 60)
    print("1. RAW .mcp.json content:")
    print(json.dumps(mcp_json_content, indent=2))

    # Transform like app.py does
    transformed = _transform_mcp_config(mcp_json_content)

    print("\n" + "=" * 60)
    print("2. After _transform_mcp_config():")
    print(json.dumps(transformed, indent=2))

    # Create SDK options like app.py does
    options = ClaudeAgentOptions(
        cli_path="claude",
        permission_mode="acceptEdits",
        max_turns=30,
        cwd="/tmp/test",
        mcp_servers=transformed,
    )

    print("\n" + "=" * 60)
    print("3. ClaudeAgentOptions.mcp_servers:")
    print(json.dumps(options.mcp_servers, indent=2))

    # Create transport to see the actual CLI command
    transport = SubprocessCLITransport(
        prompt="test",
        options=options,
    )

    cmd = transport._build_command()

    print("\n" + "=" * 60)
    print("4. CLI command that would be executed:")
    print(" ".join(cmd[:10]) + " ...")  # First 10 args

    # Find --mcp-config in command
    if "--mcp-config" in cmd:
        idx = cmd.index("--mcp-config")
        mcp_arg = cmd[idx + 1]
        print("\n" + "=" * 60)
        print("5. --mcp-config argument value:")
        print(mcp_arg)

        # Parse and pretty print
        try:
            parsed = json.loads(mcp_arg)
            print("\n" + "=" * 60)
            print("6. Parsed --mcp-config (what CLI receives):")
            print(json.dumps(parsed, indent=2))

            # Check structure
            if "mcpServers" in parsed:
                print("\n✅ mcpServers wrapper present")
                servers = parsed["mcpServers"]
                for name, config in servers.items():
                    print(f"\n   Server: {name}")
                    print(f"   - type: {config.get('type', 'MISSING!')}")
                    print(f"   - url: {config.get('url', 'N/A')}")
                    print(f"   - headers: {'present' if config.get('headers') else 'none'}")
            else:
                print("\n❌ mcpServers wrapper MISSING!")
        except json.JSONDecodeError as e:
            print(f"Failed to parse: {e}")
    else:
        print("\n❌ --mcp-config NOT FOUND in command!")
        print("Full command:", cmd)


def test_official_format():
    """Test with official docs format."""
    print("\n\n" + "=" * 60)
    print("TESTING OFFICIAL DOCS FORMAT")
    print("=" * 60)

    mcp_json_content = {
        "mcpServers": {
            "n8n-mcp": {
                "type": "sse",
                "url": "https://api.n8n-mcp.com",
                "headers": {
                    "Authorization": "Bearer nmcp_test_token_here"
                }
            }
        }
    }

    print("1. RAW .mcp.json content (official format):")
    print(json.dumps(mcp_json_content, indent=2))

    transformed = _transform_mcp_config(mcp_json_content)

    print("\n2. After _transform_mcp_config():")
    print(json.dumps(transformed, indent=2))


if __name__ == "__main__":
    test_mcp_config_to_cli_command()
    test_official_format()
