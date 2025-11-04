import sys
import asyncio
import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env FIRST before anything else
env_path = Path(__file__).parent / ".env"
load_dotenv(dotenv_path=env_path)

# Verify API key is loaded
api_key = os.getenv("ANTHROPIC_API_KEY")
if api_key:
    print(f"✅ ANTHROPIC_API_KEY loaded (starts with: {api_key[:15]}...)")
else:
    print("❌ WARNING: ANTHROPIC_API_KEY not found!")

# MUST be set before uvicorn imports anything
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())
    print("✅ Windows ProactorEventLoop policy set")

import uvicorn

if __name__ == "__main__":
    port = int(os.getenv("PORT", 8000))

    # Import app directly to avoid reload subprocess issue on Windows
    from src.app import app

    print(f"🚀 Starting server on port {port}...")

    uvicorn.run(
        app,  # Pass app object directly, not string
        host="0.0.0.0",
        port=port,
        reload=False,  # Disable reload for Windows compatibility
        log_level="debug"
    )
