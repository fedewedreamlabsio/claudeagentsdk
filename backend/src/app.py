import asyncio
import json
import logging
import os
import re
import sys
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from uuid import UUID

import httpx

from dotenv import load_dotenv

# Load local dev .env file (Railway should use service variables, not repo .env).
if not os.getenv("RAILWAY_ENVIRONMENT"):
    env_path = Path(__file__).parent.parent / ".env"
    load_dotenv(dotenv_path=env_path)

# Fix for Windows: Set event loop policy to support subprocesses
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    ResultMessage,
    SystemMessage,
    TextBlock,
    ToolUseBlock,
)
from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security.utils import get_authorization_scheme_param
from sqlalchemy.orm import Session

from claudeagentsdk.api_keys import build_provider_env
from claudeagentsdk.clerk import verify_clerk_token
from claudeagentsdk.cli import get_workspace_cli_home
from claudeagentsdk.config import get_settings, runtime_warnings
from claudeagentsdk.crypto import decrypt_secret
from claudeagentsdk.db import get_session, init_db
from claudeagentsdk.models import (
    Message,
    MessageRole,
    SessionStatus,
    ToolEvent,
    User,
    Workspace,
    WorkspaceAPIKey,
    WorkspaceSession,
)
from claudeagentsdk.routers import auth as auth_router
from claudeagentsdk.routers import files as files_router
from claudeagentsdk.routers import runs as runs_router
from claudeagentsdk.routers import schedules as schedules_router
from claudeagentsdk.routers import secrets as secrets_router
from claudeagentsdk.routers import sessions as sessions_router
from claudeagentsdk.routers import workspaces as workspaces_router
from claudeagentsdk.mcp import sanitize_mcp_servers
from claudeagentsdk.secrets import load_user_secrets, resolve_secret_placeholders


logger = logging.getLogger(__name__)

settings = get_settings()


async def _fetch_mcp_tools(server_name: str, config: dict) -> List[str]:
    """Fetch tool names from an HTTP MCP server.

    Returns list of tool names in format mcp__<server>__<tool>.
    """
    if config.get("type") != "http":
        return []

    url = config.get("url")
    headers = config.get("headers", {})
    if not url:
        return []

    tools = []
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            # Initialize MCP session
            init_resp = await client.post(
                url,
                headers={
                    **headers,
                    "Content-Type": "application/json",
                    "Accept": "application/json, text/event-stream",
                },
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "protocolVersion": "2024-11-05",
                        "capabilities": {},
                        "clientInfo": {"name": "claudeagentsdk", "version": "1.0"}
                    }
                }
            )

            # Parse SSE-style response
            init_text = init_resp.text
            if "event: message" in init_text:
                # Extract JSON from SSE format
                for line in init_text.split("\n"):
                    if line.startswith("data: "):
                        init_data = json.loads(line[6:])
                        break
            else:
                init_data = init_resp.json()

            if "error" in init_data:
                logger.warning("MCP init error for %s: %s", server_name, init_data["error"])
                return []

            # Get session ID from response header (MCP spec)
            session_id = init_resp.headers.get("Mcp-Session-Id")

            # List tools
            list_headers = {
                **headers,
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            }
            if session_id:
                list_headers["Mcp-Session-Id"] = session_id

            list_resp = await client.post(
                url,
                headers=list_headers,
                json={
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/list",
                    "params": {}
                }
            )

            list_text = list_resp.text
            if "event: message" in list_text:
                for line in list_text.split("\n"):
                    if line.startswith("data: "):
                        list_data = json.loads(line[6:])
                        break
            else:
                list_data = list_resp.json()

            if "result" in list_data and "tools" in list_data["result"]:
                for tool in list_data["result"]["tools"]:
                    tool_name = tool.get("name")
                    if tool_name:
                        tools.append(f"mcp__{server_name}__{tool_name}")
                logger.info("Fetched %d tools from MCP server '%s': %s",
                           len(tools), server_name, tools[:5])  # Log first 5
            else:
                logger.warning("No tools in MCP response for %s: %s", server_name, list_data)

    except Exception as e:
        logger.warning("Failed to fetch MCP tools from %s: %s", server_name, e)

    return tools


def _transform_mcp_config(mcp_data: dict) -> dict:
    """Transform MCP config, adding type field based on server configuration.

    Supports both formats:
      - Official docs format: {"mcpServers": {"server-name": {...}}}
      - Legacy format: {"server-name": {...}}

    Returns processed servers dict with type fields added.

    Note: We intentionally default URL-based servers to HTTP unless they explicitly
    include an /sse path. n8n-mcp is forced to HTTP because their endpoint is not SSE.
    Adjust or override in config if a server requires SSE.
    """
    # Support both formats: wrapped in "mcpServers" or direct server entries
    if "mcpServers" in mcp_data and isinstance(mcp_data["mcpServers"], dict):
        mcp_entries = mcp_data["mcpServers"]
    else:
        mcp_entries = mcp_data

    processed_servers = {}
    for name, config in mcp_entries.items():
        if isinstance(config, dict):
            # Make a copy to avoid mutating the original
            config = dict(config)
            # Auto-detect server type if not specified
            if "type" not in config:
                if "url" in config:
                    url = config["url"]
                    # n8n-mcp uses HTTP, not SSE
                    if "n8n-mcp" in url or "n8n" in name.lower():
                        config["type"] = "http"
                    elif url.endswith("/sse") or "/sse" in url:
                        config["type"] = "sse"
                    else:
                        # Default to HTTP for unknown URL-based servers
                        # Most MCP servers use HTTP POST, SSE is less common
                        config["type"] = "http"
                        logger.info(
                            "MCP server '%s' using default type 'http'. "
                            "Set 'type' explicitly if this is wrong. URL: %s",
                            name, url
                        )
                elif "command" in config:
                    config["type"] = "stdio"  # Command-based servers are stdio

            processed_servers[name] = config

    return processed_servers


def _normalize_origin(origin: str) -> str:
    value = origin.strip()
    if value.endswith("/") and len(value) > len("https://"):
        value = value.rstrip("/")
    return value


def _build_cors_configuration(origins: List[str]) -> Tuple[List[str], Optional[str]]:
    allow_origins: List[str] = []
    regex_parts: List[str] = []

    for origin in origins:
        cleaned = _normalize_origin(origin)
        if not cleaned:
            continue

        if cleaned == "*":
            return ["*"], None

        if "*" in cleaned:
            regex_parts.append(re.escape(cleaned).replace(r"\*", ".*"))
        else:
            allow_origins.append(cleaned)

    seen = set()
    allow_origins = [origin for origin in allow_origins if origin and not (origin in seen or seen.add(origin))]

    allow_origin_regex = None
    if regex_parts:
        allow_origin_regex = f"(?:{'|'.join(regex_parts)})"

    return allow_origins, allow_origin_regex


def _resolve_workspace_api_key(
    session: Session,
    workspace: Workspace,
) -> Tuple[Optional[Dict[str, str]], Optional[str]]:
    api_key_entry = (
        session.query(WorkspaceAPIKey)
        .filter(WorkspaceAPIKey.workspace_id == workspace.id)
        .first()
    )

    env: Dict[str, str] = {}

    if api_key_entry:
        try:
            api_key = decrypt_secret(api_key_entry.encrypted_key)
        except ValueError:
            logger.warning("Failed to decrypt workspace API key for workspace %s", workspace.id)
            return None, "Stored API key could not be decrypted. Remove it and add a new key."
        env.update(build_provider_env(api_key_entry.provider, api_key))
    elif settings.require_byok:
        return None, "A workspace API key is required. Add one in Settings -> API Keys to continue."

    if workspace.model:
        env["ANTHROPIC_MODEL"] = workspace.model.strip()
    if workspace.thinking_budget is not None:
        env["MAX_THINKING_TOKENS"] = str(workspace.thinking_budget)

    return env, None


def _build_system_prompt(workspace: Workspace) -> object:
    mode = (workspace.system_prompt_mode or "default").lower()
    append_text = (workspace.system_prompt_append or "").strip()
    custom_text = (workspace.system_prompt_custom or "").strip()

    if mode == "custom" and custom_text:
        return custom_text
    if mode == "append" and append_text:
        return {"type": "preset", "preset": "claude_code", "append": append_text}
    return {"type": "preset", "preset": "claude_code"}


class ActiveClaudeSession:
    def __init__(self, client: ClaudeSDKClient, user_id: UUID) -> None:
        self.client = client
        self.user_id = user_id
        self.pending_tool_event_ids: List[UUID] = []


active_sessions: Dict[UUID, ActiveClaudeSession] = {}
active_sessions_lock = asyncio.Lock()


@asynccontextmanager
async def lifespan(_: FastAPI):
    for warning in runtime_warnings(settings):
        logger.warning(warning)
    init_db()
    yield


app = FastAPI(
    title="Claude Agent Workspace API",
    description="Backend API powering the Claude agent workspace",
    version="1.0.0",
    lifespan=lifespan,
)


default_origins = {
    "http://localhost:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://claudeagentsdk.vercel.app",
    "https://claudeagentsdk-*.vercel.app",
    "https://*.vercel.app",
}

configured_origins = os.getenv("ALLOWED_ORIGINS") or os.getenv("FRONTEND_URL", "")
if configured_origins:
    for origin in configured_origins.split(","):
        cleaned = _normalize_origin(origin)
        if cleaned:
            default_origins.add(cleaned)

allow_origins = list(default_origins)

if settings.extra_cors_origins:
    allow_origins.extend(settings.extra_cors_origins)

allow_origins, allow_origin_regex = _build_cors_configuration(allow_origins)

cors_kwargs = {
    "allow_origins": allow_origins,
    "allow_credentials": True,
    "allow_methods": ["*"],
    "allow_headers": ["*"],
}
if allow_origin_regex:
    cors_kwargs["allow_origin_regex"] = allow_origin_regex

app.add_middleware(CORSMiddleware, **cors_kwargs)

app.include_router(auth_router.router)
app.include_router(workspaces_router.router)
app.include_router(sessions_router.router)
app.include_router(files_router.router)
app.include_router(runs_router.router)
app.include_router(secrets_router.router)
app.include_router(schedules_router.router)


@app.get("/")
async def root():
    async with active_sessions_lock:
        active_count = len(active_sessions)
    return {
        "status": "healthy",
        "service": "Claude Agent Workspace API",
        "version": "1.0.0",
        "active_sessions": active_count,
    }


@app.get("/health")
async def health():
    async with active_sessions_lock:
        active_count = len(active_sessions)
    return {
        "status": "healthy",
        "active_sessions": active_count,
        "environment": "production" if os.getenv("RAILWAY_ENVIRONMENT") else "development",
    }


@app.websocket("/ws/{workspace_id}")
async def websocket_endpoint(
    websocket: WebSocket,
    workspace_id: UUID,
    session: Session = Depends(get_session),
):
    token = _extract_token(websocket)
    user = _authenticate_token(token, session)

    # Verify user owns workspace
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != user.id:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    environment, byok_error_message = _resolve_workspace_api_key(session, workspace)

    if byok_error_message:
        await websocket.accept()
        await websocket.send_json(
            {
                "type": "error",
                "message": byok_error_message,
            }
        )
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    cli_home = get_workspace_cli_home(workspace)
    environment["HOME"] = str(cli_home)
    environment.setdefault("DISABLE_AUTOUPDATER", "true")

    requested_session_id = websocket.query_params.get("session_id")
    requested_uuid: Optional[UUID] = None
    workspace_session: WorkspaceSession | None = None

    if requested_session_id:
        try:
            requested_uuid = UUID(str(requested_session_id))
        except (ValueError, TypeError):
            requested_uuid = None

        if requested_uuid:
            candidate = session.get(WorkspaceSession, requested_uuid)
            if candidate and candidate.user_id == user.id:
                if candidate.workspace_id and candidate.workspace_id != workspace.id:
                    logger.warning("Session %s requested for mismatched workspace %s", candidate.id, workspace.id)
                else:
                    if candidate.workspace_id is None:
                        candidate.workspace_id = workspace.id
                    candidate.status = SessionStatus.ACTIVE
                    candidate.updated_at = datetime.now(timezone.utc)
                    session.add(candidate)
                    session.commit()
                    session.refresh(candidate)
                    workspace_session = candidate

    if workspace_session is None:
        workspace_session = WorkspaceSession(
            user_id=user.id,
            workspace_id=workspace.id,
            title=f"Session in {workspace.name}",
        )
        session.add(workspace_session)
        session.commit()
        session.refresh(workspace_session)

    await websocket.accept()

    if mcp_secret_errors:
        for server_name, missing in mcp_secret_errors:
            missing_list = ", ".join(missing)
            await websocket.send_json(
                {
                    "type": "mcp_status",
                    "server": server_name,
                    "status": "missing_secret",
                    "error": f"Missing MCP secret(s): {missing_list}",
                }
            )

    # Check if there's existing conversation history for this session.
    # If so, use --continue flag to resume the most recent Claude session
    # for this workspace directory. Claude stores sessions per-directory in ~/.claude/projects/
    existing_messages = session.query(Message).filter(Message.session_id == workspace_session.id).count()
    is_resuming_session = existing_messages > 0
    resume_session_id = None  # Using --continue instead of --resume <id>

    # Check for MCP server configuration in workspace
    mcp_servers_config = None
    mcp_secret_errors: List[Tuple[str, List[str]]] = []
    mcp_config_path = Path(workspace.directory_path) / ".mcp.json"
    if mcp_config_path.exists():
        try:
            with open(mcp_config_path, "r", encoding="utf-8") as f:
                mcp_data = json.load(f)
            if mcp_data:
                processed_servers = _transform_mcp_config(mcp_data)
                if processed_servers:
                    secrets, secret_failures = load_user_secrets(session, user.id)
                    if secret_failures:
                        logger.warning("Failed to decrypt MCP secrets for user %s: %s", user.id, secret_failures)

                    resolved_servers: Dict[str, dict] = {}
                    for name, cfg in processed_servers.items():
                        missing: set[str] = set()
                        resolved_cfg = resolve_secret_placeholders(cfg, secrets, missing)
                        if missing:
                            logger.warning("Skipping MCP server '%s' missing secrets: %s", name, sorted(missing))
                            mcp_secret_errors.append((name, sorted(missing)))
                            continue
                        resolved_servers[name] = resolved_cfg

                    if resolved_servers:
                        sanitized_servers, mapping = sanitize_mcp_servers(resolved_servers)
                        mcp_servers_config = sanitized_servers
                        logger.info("Loading MCP config with %d servers for workspace %s: %s",
                                   len(mcp_servers_config), workspace_id, list(mcp_servers_config.keys()))
                        if mapping:
                            preview = ", ".join(f"{src} -> {dest}" for src, dest in mapping[:5])
                            suffix = f", +{len(mapping) - 5} more" if len(mapping) > 5 else ""
                            logger.info("Adjusted MCP server names for tool compatibility: %s%s", preview, suffix)
                        # Log full config (redact auth headers)
                        for name, cfg in mcp_servers_config.items():
                            safe_cfg = {k: v for k, v in cfg.items() if k != "headers"}
                            safe_cfg["headers"] = "REDACTED" if "headers" in cfg else None
                            logger.info("  MCP server '%s' config: %s", name, safe_cfg)
        except (json.JSONDecodeError, IOError) as e:
            logger.warning("Failed to load MCP config from %s: %s", mcp_config_path, e)

    # Create Claude SDK client - working in workspace directory
    def log_stderr(line: str):
        logger.info("[Claude CLI stderr] %s", line)

    # Fetch MCP tools before connecting so we can add them to allowed_tools
    # This is required because Claude CLI needs explicit tool allowlist
    allowed_tools_list = [
        # Built-in Claude Code tools
        "Task", "TaskOutput", "Bash", "Glob", "Grep", "ExitPlanMode",
        "Read", "Edit", "Write", "MultiEdit", "NotebookEdit",
        "WebFetch", "TodoRead", "TodoWrite", "WebSearch",
        "KillShell", "AskUserQuestion", "Skill", "EnterPlanMode", "LSP", "Notebook", "LS",
    ]

    # Pre-fetch MCP tool names from each server
    if mcp_servers_config:
        for server_name, server_config in mcp_servers_config.items():
            try:
                mcp_tools = await _fetch_mcp_tools(server_name, server_config)
                if mcp_tools:
                    allowed_tools_list.extend(mcp_tools)
                    logger.info("Added %d MCP tools from '%s' to allowed_tools", len(mcp_tools), server_name)
                else:
                    logger.warning("No MCP tools fetched from '%s', agent may not be able to use them", server_name)
            except Exception as e:
                logger.warning("Failed to pre-fetch MCP tools from '%s': %s", server_name, e)

    logger.info("Creating ClaudeAgentOptions with mcp_servers=%s, allowed_tools=%d tools",
                list(mcp_servers_config.keys()) if mcp_servers_config else None,
                len(allowed_tools_list))

    options = ClaudeAgentOptions(
        cli_path=settings.claude_cli_path,
        permission_mode="acceptEdits",
        max_turns=30,
        cwd=workspace.directory_path,
        system_prompt=_build_system_prompt(workspace),
        continue_conversation=is_resuming_session,
        resume=resume_session_id,
        setting_sources=["project"],
        include_partial_messages=True,  # Enable token-by-token streaming
        mcp_servers=mcp_servers_config,  # Load MCP servers from workspace .mcp.json
        allowed_tools=allowed_tools_list,  # Explicitly allow built-in + MCP tools
        env=environment,
        stderr=log_stderr,     # Capture CLI stderr for debugging
    )

    client = ClaudeSDKClient(options)

    try:
        await client.connect()
    except Exception as exc:  # pragma: no cover - connectivity failure
        logger.exception("Failed to connect to Claude SDK for workspace %s", workspace_id)
        error_message = str(exc) if str(exc) else f"{type(exc).__name__}"
        await websocket.send_json({"type": "error", "message": f"Failed to start Claude Code: {error_message}"})
        await websocket.close(code=status.WS_1011_INTERNAL_ERROR)
        return

    # Log MCP server connection status
    try:
        server_info = await client.get_server_info()
        logger.info("Claude server_info type=%s, value=%s", type(server_info), server_info)
        if server_info:
            logger.info("server_info keys: %s", list(server_info.keys()) if isinstance(server_info, dict) else "not a dict")
            mcp_status = server_info.get("mcp_servers", [])
            if mcp_status:
                for mcp in mcp_status:
                    status_str = mcp.get("status", "unknown")
                    name = mcp.get("name", "unknown")
                    error = mcp.get("error", "")
                    if status_str != "connected":
                        logger.warning("MCP server '%s' status: %s - %s", name, status_str, error)
                        await websocket.send_json({
                            "type": "mcp_status",
                            "server": name,
                            "status": status_str,
                            "error": error
                        })
                    else:
                        logger.info("MCP server '%s' connected successfully", name)
            elif mcp_servers_config:
                logger.warning("MCP servers configured but none reported in server info. server_info=%s", server_info)
        else:
            logger.warning("server_info is None/empty, mcp_servers_config=%s",
                          list(mcp_servers_config.keys()) if mcp_servers_config else None)
    except Exception as e:
        logger.exception("Could not get server info: %s", e)

    async with active_sessions_lock:
        previous_runtime = active_sessions.pop(workspace_session.id, None)
        active_sessions[workspace_session.id] = ActiveClaudeSession(client=client, user_id=user.id)

    if previous_runtime:
        try:
            _finalize_tool_events(session, workspace_session, final_status="cancelled", runtime=previous_runtime)
        except Exception:  # pragma: no cover - best effort cleanup
            logger.exception("Failed to finalize tool events for previous runtime %s", workspace_session.id)

        try:
            await previous_runtime.client.disconnect()
        except Exception:  # pragma: no cover - best effort cleanup
            logger.warning("Failed to disconnect previous runtime for session %s", workspace_session.id)

    workspace_session.status = SessionStatus.ACTIVE
    workspace_session.updated_at = datetime.now(timezone.utc)
    session.add(workspace_session)
    session.commit()
    session.refresh(workspace_session)

    await websocket.send_json({
        "type": "ready",
        "session_id": str(workspace_session.id),
        "workspace_session_id": str(workspace_session.id),
        "workspace_id": str(workspace_id),
        "workspace_name": workspace.name
    })

    # Load conversation history as fallback context for first message.
    # Even with Claude's native session resumption (--continue flag), we prepend
    # history on the first message as a fallback in case the Claude session
    # was lost (e.g., container restart before volume sync).
    conversation_history = _load_conversation_history(session, workspace_session) if is_resuming_session else ""
    is_first_message = True

    try:
        while True:
            payload = await websocket.receive_json()
            message_text = payload.get("message", "").strip()
            if not message_text:
                continue

            _store_message(session, workspace_session, MessageRole.USER, message_text)

            # On first message of this connection, prepend conversation history
            # so Claude has context from previous messages
            if is_first_message and conversation_history:
                message_with_context = f"{conversation_history}\n\nUser: {message_text}"
                is_first_message = False
            else:
                message_with_context = message_text
                is_first_message = False

            session_identifier = str(workspace_session.id)
            await client.query(message_with_context, session_id=session_identifier)

            assistant_chunks: List[str] = []
            async for msg in client.receive_response():
                # Log SystemMessage for debugging MCP and other system events
                if isinstance(msg, SystemMessage):
                    logger.info("SystemMessage [%s]: %s", msg.subtype, msg.data)
                    if msg.subtype == "init" and "mcp_servers" in msg.data:
                        for mcp in msg.data.get("mcp_servers", []):
                            logger.info("MCP server status: %s = %s", mcp.get("name"), mcp.get("status"))

                if isinstance(msg, AssistantMessage):
                    for block in msg.content:
                        if isinstance(block, TextBlock):
                            assistant_chunks.append(block.text)
                            await websocket.send_json({"type": "text", "content": block.text})
                        elif isinstance(block, ToolUseBlock):
                            event = _store_tool_event(session, workspace_session, block)
                            await websocket.send_json(
                                {
                                    "type": "tool_event",
                                    "tool_name": block.name,
                                    "tool_input": block.input,
                                    "event_id": str(event.id),
                                    "status": event.status,
                                }
                            )
                if isinstance(msg, ResultMessage):
                    assistant_response = "".join(assistant_chunks).strip()
                    if assistant_response:
                        _store_message(session, workspace_session, MessageRole.ASSISTANT, assistant_response)

                    _finalize_tool_events(session, workspace_session)

                    workspace_session.total_cost_usd = msg.total_cost_usd or workspace_session.total_cost_usd
                    workspace_session.updated_at = datetime.now(timezone.utc)
                    session.add(workspace_session)
                    session.commit()
                    session.refresh(workspace_session)

                    await websocket.send_json(
                        {
                            "type": "complete",
                            "cost_usd": msg.total_cost_usd,
                            "turns": msg.num_turns,
                            "duration_ms": msg.duration_ms,
                        }
                    )
    except WebSocketDisconnect:
        logger.info("Websocket disconnected for session %s", workspace_session.id)
    except Exception as exc:
        logger.exception("Unhandled websocket error for session %s", workspace_session.id)
        await websocket.send_json({"type": "error", "message": str(exc)})
    finally:
        await _cleanup_session(workspace_session.id, session, workspace_session)


def _extract_token(websocket: WebSocket) -> Optional[str]:
    token = websocket.query_params.get("token")
    if token:
        return token

    auth_header = websocket.headers.get("Authorization")
    if auth_header:
        scheme, credentials = get_authorization_scheme_param(auth_header)
        if scheme.lower() == "bearer":
            return credentials

    return None


def _authenticate_token(token: Optional[str], session: Session) -> User:
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing token")

    identity = verify_clerk_token(token)

    user = session.query(User).filter(User.clerk_user_id == identity.user_id).first()
    if user:
        return user

    email = (identity.email or f"{identity.user_id}@clerk.local").lower()
    existing = session.query(User).filter(User.email == email).first()
    if existing:
        existing.clerk_user_id = identity.user_id
        session.add(existing)
        session.commit()
        session.refresh(existing)
        return existing

    user = User(email=email, clerk_user_id=identity.user_id, hashed_password="")
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def _load_conversation_history(session: Session, workspace_session: WorkspaceSession, max_messages: int = 20) -> str:
    """Load recent conversation history and format it as context for Claude.
    
    Returns a formatted string with the conversation history that can be
    prepended to the first message to give Claude context about the prior
    conversation.
    """
    messages = (
        session.query(Message)
        .filter(Message.session_id == workspace_session.id)
        .order_by(Message.created_at.desc())
        .limit(max_messages)
        .all()
    )
    
    if not messages:
        return ""
    
    # Reverse to get chronological order
    messages = list(reversed(messages))
    
    history_parts = ["[Previous conversation history:]"]
    for msg in messages:
        role_label = "User" if msg.role == MessageRole.USER else "Assistant"
        # Truncate very long messages to avoid token limits
        content = msg.content[:2000] + "..." if len(msg.content) > 2000 else msg.content
        history_parts.append(f"{role_label}: {content}")
    
    history_parts.append("[End of history. Continue the conversation:]")
    return "\n\n".join(history_parts)


def _store_message(session: Session, workspace_session: WorkspaceSession, role: MessageRole, content: str) -> None:
    message = Message(session_id=workspace_session.id, role=role, content=content)
    workspace_session.updated_at = datetime.now(timezone.utc)
    session.add(message)
    session.add(workspace_session)
    session.commit()
    session.refresh(workspace_session)


def _store_tool_event(session: Session, workspace_session: WorkspaceSession, block: ToolUseBlock) -> ToolEvent:
    event = ToolEvent(
        session_id=workspace_session.id,
        tool_name=block.name,
        status="running",
        input=block.input,
    )
    workspace_session.last_tool_name = block.name
    workspace_session.updated_at = datetime.now(timezone.utc)
    session.add(event)
    session.add(workspace_session)
    session.commit()
    session.refresh(workspace_session)
    async_session = active_sessions.get(workspace_session.id)
    if async_session:
        async_session.pending_tool_event_ids.append(event.id)
    return event


def _finalize_tool_events(
    session: Session,
    workspace_session: WorkspaceSession,
    *,
    final_status: str = "completed",
    runtime: Optional[ActiveClaudeSession] = None,
) -> None:
    session_runtime = runtime or active_sessions.get(workspace_session.id)
    if not session_runtime:
        return

    if not session_runtime.pending_tool_event_ids:
        return

    for event_id in session_runtime.pending_tool_event_ids:
        event = session.get(ToolEvent, event_id)
        if event:
            event.status = final_status
            session.add(event)
    session_runtime.pending_tool_event_ids.clear()
    session.commit()


async def _cleanup_session(session_id: UUID, session: Optional[Session], workspace_session: Optional[WorkspaceSession]) -> None:
    if session and workspace_session:
        try:
            _finalize_tool_events(session, workspace_session, final_status="cancelled")
        except Exception:  # pragma: no cover - best effort cleanup
            logger.exception("Failed to finalize tool events for session %s", session_id)

    async with active_sessions_lock:
        runtime = active_sessions.pop(session_id, None)

    if runtime:
        try:
            await runtime.client.disconnect()
        except Exception:  # pragma: no cover - best effort cleanup
            pass


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", 8000))
    uvicorn.run("app:app", host="0.0.0.0", port=port, reload=True)
