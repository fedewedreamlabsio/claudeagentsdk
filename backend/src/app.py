# app.py
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from claude_agent_sdk import ClaudeSDKClient, ClaudeAgentOptions
from claude_agent_sdk import AssistantMessage, TextBlock, ToolUseBlock, ResultMessage
import asyncio
import uvicorn
from typing import Dict

app = FastAPI()

# CORS for local development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Store active clients (in production: use Redis)
active_clients: Dict[str, ClaudeSDKClient] = {}

@app.websocket("/ws/{user_id}")
async def websocket_endpoint(websocket: WebSocket, user_id: str):
    """Single WebSocket connection per user for chat"""
    await websocket.accept()
    
    print(f"User {user_id} connected")
    
    try:
        # Create Claude SDK client for this user
        options = ClaudeAgentOptions(
            allowed_tools=["Read", "Write", "Edit", "Bash", "Grep", "Glob", "WebSearch", "WebFetch"],
            permission_mode="acceptEdits",  # Auto-approve edits for smooth UX
            max_turns=30
        )
        
        client = ClaudeSDKClient(options)
        await client.connect()
        active_clients[user_id] = client
        
        # Send ready signal
        await websocket.send_json({"type": "ready"})
        
        # Main chat loop
        while True:
            # Wait for message from frontend
            data = await websocket.receive_json()
            message = data.get("message", "")
            
            if not message:
                continue
            
            print(f"User {user_id}: {message}")
            
            # Send to Claude Code
            await client.query(message)
            
            # Stream response back to frontend
            async for msg in client.receive_response():
                
                # Text chunks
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
                
                # Final result
                if isinstance(msg, ResultMessage):
                    await websocket.send_json({
                        "type": "complete",
                        "cost_usd": msg.total_cost_usd,
                        "turns": msg.num_turns,
                        "duration_ms": msg.duration_ms
                    })
    
    except WebSocketDisconnect:
        print(f"User {user_id} disconnected")
    
    except Exception as e:
        print(f"Error for user {user_id}: {e}")
        await websocket.send_json({
            "type": "error",
            "message": str(e)
        })
    
    finally:
        # Cleanup
        if user_id in active_clients:
            await active_clients[user_id].disconnect()
            del active_clients[user_id]
            print(f"Cleaned up user {user_id}")

@app.get("/health")
async def health():
    return {
        "status": "healthy",
        "active_users": len(active_clients)
    }

if __name__ == "__main__":
    print("🚀 Starting Claude Code Web Server...")
    print("📍 WebSocket: ws://localhost:8000/ws/{user_id}")
    print("📍 Health: http://localhost:8000/health")
    uvicorn.run(app, host="0.0.0.0", port=8000)