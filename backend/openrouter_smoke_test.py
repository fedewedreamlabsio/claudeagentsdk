import asyncio
import inspect
import os
import sys

from claude_agent_sdk import AssistantMessage, ClaudeAgentOptions, ClaudeSDKClient, ResultMessage, TextBlock
from dotenv import load_dotenv


if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())


def _require_env(name: str) -> str:
    value = os.getenv(name, "")
    if not value:
        raise RuntimeError(f"{name} is required for the OpenRouter smoke test")
    return value


async def main() -> int:
    load_dotenv()

    _require_env("ANTHROPIC_BASE_URL")
    if not os.getenv("ANTHROPIC_AUTH_TOKEN"):
        openrouter_key = os.getenv("OPENROUTER_API_KEY", "")
        if openrouter_key:
            os.environ["ANTHROPIC_AUTH_TOKEN"] = openrouter_key
        else:
            raise RuntimeError("ANTHROPIC_AUTH_TOKEN or OPENROUTER_API_KEY is required for the OpenRouter smoke test")
    if os.getenv("ANTHROPIC_API_KEY"):
        raise RuntimeError("ANTHROPIC_API_KEY must be empty when using OpenRouter")

    cli_path = os.getenv("CLAUDE_CLI_PATH", "claude")
    prompt = os.getenv("OPENROUTER_TEST_PROMPT", "Reply with exactly: OPENROUTER_OK")

    options = ClaudeAgentOptions(
        cli_path=cli_path,
        permission_mode="acceptEdits",
        max_turns=1,
        allowed_tools=["Read", "Write", "Edit", "Bash", "Grep", "Glob"],
    )

    client = ClaudeSDKClient(options)
    await client.connect()
    await client.query(prompt)

    chunks: list[str] = []
    async for msg in client.receive_response():
        if isinstance(msg, AssistantMessage):
            for block in msg.content:
                if isinstance(block, TextBlock):
                    chunks.append(block.text)
        if isinstance(msg, ResultMessage):
            break

    output = "".join(chunks).strip()
    print(output or "No text response received.")

    disconnect = getattr(client, "disconnect", None) or getattr(client, "close", None)
    if disconnect:
        if inspect.iscoroutinefunction(disconnect):
            await disconnect()
        else:
            disconnect()

    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
