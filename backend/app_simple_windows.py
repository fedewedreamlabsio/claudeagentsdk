"""
Claude Code Web - Backend API (Windows Compatible)
Based on last stable version but adapted for Windows
"""
import sys
import asyncio

# Windows fix - MUST be before any other imports
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from claude_agent_sdk import ClaudeSDKClient, ClaudeAgentOptions
from claude_agent_sdk import AssistantMessage, TextBlock, ToolUseBlock, ResultMessage
import os
from typing import Dict
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

# CRITICAL: Check for API key
api_key = os.getenv("ANTHROPIC_API_KEY")
if not api_key:
    print("❌ ERROR: ANTHROPIC_API_KEY not found in environment!")
    print("📝 Please add ANTHROPIC_API_KEY to your .env file")
    sys.exit(1)
else:
    print(f"✅ ANTHROPIC_API_KEY loaded (starts with: {api_key[:15]}...)")

# Windows-specific Claude CLI path
CLAUDE_CLI_PATH = "C:/Users/cosmo/AppData/Roaming/npm/claude.cmd"
print(f"📁 Claude CLI path: {CLAUDE_CLI_PATH}")

# Create FastAPI app
app = FastAPI(
    title="Claude Code Web API",
    description="Backend API for Claude Code Web interface",
    version="0.1.0"
)

# CORS configuration
FRONTEND_URL = os.getenv("FRONTEND_URL", "*")
ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://localhost:5173",
    "http://localhost:8000",
    FRONTEND_URL
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if FRONTEND_URL == "*" else [FRONTEND_URL],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Store active Claude SDK clients
active_clients: Dict[str, ClaudeSDKClient] = {}

@app.get("/")
async def root():
    """Health check endpoint"""
    return {
        "status": "healthy",
        "service": "Claude Code Web API",
        "version": "0.1.0",
        "active_users": len(active_clients)
    }

@app.get("/health")
async def health():
    """Detailed health check"""
    return {
        "status": "healthy",
        "active_users": len(active_clients),
        "claude_code_available": True,
        "environment": "development"
    }

@app.websocket("/ws/{user_id}")
async def websocket_endpoint(websocket: WebSocket, user_id: str):
    """
    WebSocket endpoint for real-time chat with Claude Code agent
    """
    await websocket.accept()
    print(f"✅ User {user_id} connected")

    try:
        # Create Claude SDK client - exactly like working version
        options = ClaudeAgentOptions(
            cli_path=CLAUDE_CLI_PATH,
            allowed_tools=[
                "Read", "Write", "Edit", "Bash",
                "Grep", "Glob", "WebSearch", "WebFetch"
            ],
            permission_mode="acceptEdits",
            max_turns=30,
            system_prompt="""You are a helpful AI assistant with access to development tools.
You can read, write, and edit files, run bash commands, search the web, and more.
Be concise and helpful in your responses."""
        )

        # Create and connect client
        client = ClaudeSDKClient(options)
        print(f"🔄 Connecting client for {user_id}...")
        await client.connect()
        active_clients[user_id] = client
        print(f"✅ Client connected for {user_id}")

        # Send ready signal to frontend
        await websocket.send_json({"type": "ready"})
        print(f"🚀 Claude Code ready for user {user_id}")

        # Main chat loop
        while True:
            # Receive message from frontend
            data = await websocket.receive_json()
            message = data.get("message", "")

            if not message:
                continue

            print(f"💬 User {user_id}: {message[:50]}{'...' if len(message) > 50 else ''}")

            # Send message to Claude Code
            await client.query(message)

            # Stream response back to frontend
            async for msg in client.receive_response():

                # Handle assistant text messages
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

                # Handle completion
                if isinstance(msg, ResultMessage):
                    await websocket.send_json({
                        "type": "complete",
                        "cost_usd": msg.total_cost_usd,
                        "turns": msg.num_turns,
                        "duration_ms": msg.duration_ms
                    })
                    print(f"✅ Turn complete for {user_id} | Cost: ${msg.total_cost_usd:.4f}")

    except WebSocketDisconnect:
        print(f"🔌 User {user_id} disconnected")

    except Exception as e:
        print(f"❌ Error for user {user_id}: {e}")
        import traceback
        traceback.print_exc()
        try:
            await websocket.send_json({
                "type": "error",
                "message": str(e)
            })
        except:
            pass

    finally:
        # Cleanup
        if user_id in active_clients:
            try:
                await active_clients[user_id].disconnect()
            except:
                pass
            del active_clients[user_id]
            print(f"🧹 Cleaned up user {user_id}")

# For local development
if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8000))

    print(f"🚀 Starting server on port {port}...")
    print(f"🌍 Platform: {sys.platform}")
    print(f"🔧 Event Loop Policy: {type(asyncio.get_event_loop_policy()).__name__}")

    uvicorn.run(
        app,  # Pass app object directly for Windows
        host="0.0.0.0",
        port=port,
        reload=False,  # Disable for Windows compatibility
        log_level="info"
    )
