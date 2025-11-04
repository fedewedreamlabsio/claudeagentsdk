"""
Claude Code Web - Multi-Workspace Backend API
Each workspace works in its own isolated directory
"""

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from claude_agent_sdk import ClaudeSDKClient, ClaudeAgentOptions
from claude_agent_sdk import AssistantMessage, TextBlock, ToolUseBlock, ResultMessage
import os
from typing import Dict
from pathlib import Path
from dotenv import load_dotenv
import json

# Load environment variables
load_dotenv()

CLAUDE_CLI_PATH = os.getenv("CLAUDE_CLI_PATH", "/app/node_modules/.bin/claude")

# Base directory for all workspaces
# On Railway: Use /app/workspaces (ephemeral) or mount a volume for persistence
WORKSPACES_BASE = Path(os.getenv("WORKSPACES_BASE", "/app/workspaces"))

# Ensure base directory exists
WORKSPACES_BASE.mkdir(parents=True, exist_ok=True)

print(f"📁 Workspaces base directory: {WORKSPACES_BASE}")

# Create FastAPI app
app = FastAPI(
    title="Claude Code Web API - Multi-Workspace",
    description="Backend API with isolated workspace directories",
    version="0.2.0"
)

# CORS configuration
FRONTEND_URL = os.getenv("FRONTEND_URL", "*")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if FRONTEND_URL == "*" else [FRONTEND_URL],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Store active Claude SDK clients by workspace_id
active_workspaces: Dict[str, ClaudeSDKClient] = {}

def get_workspace_path(user_id: str, workspace_name: str) -> Path:
    """
    Get the absolute path for a workspace, ensuring it's within allowed boundaries

    Structure: /app/workspaces/{user_id}/{workspace_name}/
    Example: /app/workspaces/user123/social-media/
    """
    # Sanitize inputs to prevent directory traversal
    safe_user_id = "".join(c for c in user_id if c.isalnum() or c in "_-")
    safe_workspace = "".join(c for c in workspace_name if c.isalnum() or c in "_-")

    workspace_path = WORKSPACES_BASE / safe_user_id / safe_workspace

    # Ensure the path is within WORKSPACES_BASE (security check)
    try:
        workspace_path = workspace_path.resolve()
        if not str(workspace_path).startswith(str(WORKSPACES_BASE.resolve())):
            raise ValueError("Invalid workspace path")
    except:
        raise ValueError("Invalid workspace path")

    return workspace_path

def ensure_workspace_exists(workspace_path: Path) -> None:
    """Create workspace directory if it doesn't exist"""
    workspace_path.mkdir(parents=True, exist_ok=True)

    # Create a README in the workspace
    readme = workspace_path / "README.md"
    if not readme.exists():
        readme.write_text(f"""# Workspace: {workspace_path.name}

This is your isolated workspace directory.
All files and operations will be contained within this folder.

Created by Claude Code Web
""")

@app.get("/")
async def root():
    """Health check endpoint"""
    return {
        "status": "healthy",
        "service": "Claude Code Web API - Multi-Workspace",
        "version": "0.2.0",
        "active_workspaces": len(active_workspaces),
        "workspaces_base": str(WORKSPACES_BASE)
    }

@app.get("/workspaces/{user_id}")
async def list_workspaces(user_id: str):
    """List all workspaces for a user"""
    safe_user_id = "".join(c for c in user_id if c.isalnum() or c in "_-")
    user_dir = WORKSPACES_BASE / safe_user_id

    if not user_dir.exists():
        return {"workspaces": []}

    workspaces = []
    for workspace_dir in user_dir.iterdir():
        if workspace_dir.is_dir():
            workspaces.append({
                "name": workspace_dir.name,
                "path": str(workspace_dir),
                "files_count": len(list(workspace_dir.rglob("*")))
            })

    return {"workspaces": workspaces}

@app.post("/workspaces/{user_id}/{workspace_name}")
async def create_workspace(user_id: str, workspace_name: str):
    """Create a new workspace directory"""
    workspace_path = get_workspace_path(user_id, workspace_name)
    ensure_workspace_exists(workspace_path)

    return {
        "status": "created",
        "workspace": workspace_name,
        "path": str(workspace_path)
    }

@app.websocket("/ws/{user_id}/{workspace_name}")
async def websocket_endpoint(websocket: WebSocket, user_id: str, workspace_name: str):
    """
    WebSocket endpoint for workspace-specific Claude Code agent

    Args:
        websocket: WebSocket connection
        user_id: User identifier (e.g., "user123")
        workspace_name: Workspace name (e.g., "social-media", "notes", "personal-website")
    """
    workspace_id = f"{user_id}:{workspace_name}"

    await websocket.accept()
    print(f"✅ User {user_id} connected to workspace '{workspace_name}'")

    try:
        # Get and create workspace directory
        workspace_path = get_workspace_path(user_id, workspace_name)
        ensure_workspace_exists(workspace_path)

        print(f"📁 Workspace path: {workspace_path}")

        # Create Claude SDK client with workspace-specific directory
        options = ClaudeAgentOptions(
            cli_path=CLAUDE_CLI_PATH,
            allowed_tools=[
                "Read", "Write", "Edit", "Bash",
                "Grep", "Glob", "WebSearch", "WebFetch"
            ],
            permission_mode="acceptEdits",
            max_turns=30,
            cwd=str(workspace_path),  # 🎯 Each workspace has its own directory!
            system_prompt=f"""You are a helpful AI assistant with access to development tools.

**IMPORTANT CONTEXT:**
- You are working in workspace: "{workspace_name}"
- Working directory: {workspace_path}
- All files you create/edit will be in this isolated workspace
- This workspace is separate from other workspaces

You can read, write, and edit files, run bash commands, search the web, and more.
Be concise and helpful in your responses."""
        )

        # Create and connect client
        client = ClaudeSDKClient(options)
        await client.connect()
        active_workspaces[workspace_id] = client

        # Send ready signal with workspace info
        await websocket.send_json({
            "type": "ready",
            "workspace": {
                "name": workspace_name,
                "path": str(workspace_path),
                "user_id": user_id
            }
        })
        print(f"🚀 Claude Code ready for workspace '{workspace_name}'")

        # Main chat loop
        while True:
            data = await websocket.receive_json()
            message = data.get("message", "")

            if not message:
                continue

            print(f"💬 [{workspace_name}] User {user_id}: {message[:50]}{'...' if len(message) > 50 else ''}")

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
                    print(f"✅ [{workspace_name}] Turn complete | Cost: ${msg.total_cost_usd:.4f}")

    except WebSocketDisconnect:
        print(f"🔌 User {user_id} disconnected from workspace '{workspace_name}'")

    except Exception as e:
        print(f"❌ Error in workspace '{workspace_name}': {e}")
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
        if workspace_id in active_workspaces:
            try:
                await active_workspaces[workspace_id].disconnect()
            except:
                pass
            del active_workspaces[workspace_id]
            print(f"🧹 Cleaned up workspace '{workspace_name}'")

# For local development
if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8000))
    uvicorn.run(
        "app_multiworkspace:app",
        host="0.0.0.0",
        port=port,
        reload=True
    )
