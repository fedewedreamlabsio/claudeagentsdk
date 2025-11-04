"""
Minimal test matching the working implementation
Run this to see if it works without all the complexity
"""
import sys
import asyncio

# Windows fix BEFORE any imports
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from claude_agent_sdk import ClaudeSDKClient, ClaudeAgentOptions
from claude_agent_sdk import AssistantMessage, TextBlock, ToolUseBlock, ResultMessage
import os
from dotenv import load_dotenv

# Load .env exactly like working version
load_dotenv()

print(f"🔑 API Key loaded: {bool(os.getenv('ANTHROPIC_API_KEY'))}")
print(f"🔑 API Key starts with: {os.getenv('ANTHROPIC_API_KEY', '')[:15]}...")

CLAUDE_CLI_PATH = os.getenv("CLAUDE_CLI_PATH", "C:/Users/cosmo/AppData/Roaming/npm/claude.cmd")
print(f"📁 CLI Path: {CLAUDE_CLI_PATH}")

app = FastAPI(title="Simple Test")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/")
async def root():
    return {"status": "healthy"}

@app.websocket("/ws/{user_id}")
async def websocket_endpoint(websocket: WebSocket, user_id: str):
    """Exactly matching working implementation"""
    await websocket.accept()
    print(f"✅ User {user_id} connected")

    try:
        # Exactly like working version
        options = ClaudeAgentOptions(
            cli_path=CLAUDE_CLI_PATH,
            allowed_tools=["Read", "Write", "Edit", "Bash", "Grep", "Glob", "WebSearch", "WebFetch"],
            permission_mode="acceptEdits",
            max_turns=30,
            system_prompt="""You are a helpful AI assistant with access to development tools.
            You can read, write, and edit files, run bash commands, search the web, and more.
            Be concise and helpful in your responses."""
        )

        client = ClaudeSDKClient(options)
        print(f"🔄 Connecting client for {user_id}...")
        await client.connect()
        print(f"✅ Client connected for {user_id}")

        await websocket.send_json({"type": "ready"})
        print(f"📤 Ready signal sent for {user_id}")

        while True:
            data = await websocket.receive_json()
            message = data.get("message", "")

            if not message:
                continue

            print(f"💬 User {user_id}: {message[:50]}")

            await client.query(message)

            async for msg in client.receive_response():
                if isinstance(msg, AssistantMessage):
                    for block in msg.content:
                        if isinstance(block, TextBlock):
                            await websocket.send_json({
                                "type": "text",
                                "content": block.text
                            })
                        elif isinstance(block, ToolUseBlock):
                            await websocket.send_json({
                                "type": "tool_use",
                                "tool_name": block.name,
                                "tool_input": block.input
                            })

                if isinstance(msg, ResultMessage):
                    await websocket.send_json({
                        "type": "complete",
                        "cost_usd": msg.total_cost_usd,
                        "turns": msg.num_turns,
                        "duration_ms": msg.duration_ms
                    })
                    print(f"✅ Turn complete for {user_id}")

    except Exception as e:
        print(f"❌ Error for {user_id}: {e}")
        import traceback
        traceback.print_exc()
        try:
            await websocket.send_json({"type": "error", "message": str(e)})
        except:
            pass

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8000))

    print(f"🚀 Starting simple test server on port {port}...")

    uvicorn.run(
        "simple_test:app",  # STRING reference like working version
        host="0.0.0.0",
        port=port,
        reload=False,  # Keep false for Windows
        log_level="info"
    )
