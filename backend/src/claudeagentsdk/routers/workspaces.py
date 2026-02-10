import io
import json
import logging
import re
import shutil
import subprocess
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Dict, List
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, PlainTextResponse
from sqlalchemy import or_
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..api_keys import validate_api_key
from ..cli import run_claude_cli
from ..config import get_settings
from ..crypto import encrypt_secret
from ..db import get_session, init_db
from ..dependencies import get_current_user, get_current_user_or_admin
from ..internal_auth import require_runner_token, verify_admin_token
from ..models import (
    AgentRun,
    APIProvider,
    Message,
    RunEvent,
    ToolEvent,
    User,
    Workspace,
    WorkspaceAPIKey,
    WorkspaceFile,
    WorkspaceSession,
)
from ..schemas import (
    CLICommandResponse,
    MarketplaceAddRequest,
    MarketplaceRemoveRequest,
    MarketplaceUpdateRequest,
    PluginActionRequest,
    WorkspaceCreate,
    WorkspaceFileRead,
    WorkspaceMCPConfig,
    WorkspaceMCPConfigUpdate,
    WorkspaceRead,
    WorkspaceAPIKeyRead,
    WorkspaceAPIKeyWrite,
    WorkspaceSettingsRead,
    WorkspaceSettingsUpdate,
)


router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])

logger = logging.getLogger(__name__)


MCP_CONFIG_FILENAME = ".mcp.json"
DEFAULT_SNAPSHOT_EXCLUDE_DIRS = {".git", "node_modules", "__pycache__"}
DEFAULT_SNAPSHOT_MAX_MB = 50
CLI_TIMEOUT_SECONDS = 120
CLI_MARKETPLACE_TIMEOUT_SECONDS = 300
PLUGIN_SCOPE = "project"


def sanitize_filename(filename: str) -> str:
    """Sanitize filename to prevent directory traversal"""
    # Remove path components
    filename = filename.split("/")[-1].split("\\")[-1]
    # Allow only alphanumeric, dots, dashes, underscores
    filename = re.sub(r'[^\w\.\-]', '_', filename)
    return filename[:255]  # Limit length


def _ensure_within_workspace(workspace: Workspace, path: Path) -> Path:
    """Ensure *path* is inside the workspace directory.

    Raises HTTPException if the resolved path escapes the workspace root.
    """

    workspace_root = Path(workspace.directory_path).resolve()
    resolved = Path(path).resolve()
    try:
        resolved.relative_to(workspace_root)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid path")
    return resolved


def _run_cli(workspace: Workspace, args: list[str], *, timeout: int = CLI_TIMEOUT_SECONDS) -> subprocess.CompletedProcess[str]:
    Path(workspace.directory_path).mkdir(parents=True, exist_ok=True)
    try:
        return run_claude_cli(workspace, args, timeout=timeout)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Claude CLI not found. Check CLAUDE_CLI_PATH on the backend host.",
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=status.HTTP_504_GATEWAY_TIMEOUT, detail="Claude CLI timed out") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or "Claude CLI command failed").strip()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail) from exc


def _run_cli_json(workspace: Workspace, args: list[str], *, timeout: int = CLI_TIMEOUT_SECONDS) -> Any:
    result = _run_cli(workspace, args, timeout=timeout)
    output = result.stdout.strip()
    if not output:
        return {}
    try:
        return json.loads(output)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Claude CLI returned invalid JSON") from exc


def _cli_output(result: subprocess.CompletedProcess[str]) -> str:
    output = (result.stdout or result.stderr or "").strip()
    return output or "OK"


def _load_mcp_entries(config_path: Path) -> Dict[str, Any]:
    """Load MCP server entries from config file.

    Supports both formats:
      - Official docs format: {"mcpServers": {"server-name": {...}}}
      - Legacy format: {"server-name": {...}}

    Returns the server entries dict (without the mcpServers wrapper).
    """
    if not config_path.exists():
        return {}

    try:
        data = json.loads(config_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Existing .mcp.json is invalid JSON")

    if not isinstance(data, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=".mcp.json must contain an object")

    # Support both formats: wrapped in "mcpServers" or direct server entries
    if "mcpServers" in data and isinstance(data["mcpServers"], dict):
        entries = data["mcpServers"]
    else:
        entries = data

    _validate_mcp_entries(entries)
    return entries


def _validate_mcp_entries(entries: Dict[str, Any]) -> None:
    if not isinstance(entries, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="MCP config must be a JSON object")

    for key, value in entries.items():
        if not isinstance(key, str):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="MCP entry keys must be strings")
        if not isinstance(value, dict):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"MCP entry '{key}' must be an object with server configuration",
            )


def _snapshot_max_bytes() -> int:
    settings = get_settings()
    max_mb = settings.snapshot_max_mb or DEFAULT_SNAPSHOT_MAX_MB
    return max_mb * 1024 * 1024


def _snapshot_exclude_dirs() -> set[str]:
    settings = get_settings()
    extra = set(settings.snapshot_exclude_dirs or [])
    return DEFAULT_SNAPSHOT_EXCLUDE_DIRS | extra


def _iter_workspace_files(workspace_dir: Path, *, include_hidden: bool) -> List[Path]:
    results: List[Path] = []
    if not workspace_dir.exists():
        return results

    exclude_dirs = _snapshot_exclude_dirs()
    for path in workspace_dir.rglob("*"):
        rel_parts = path.relative_to(workspace_dir).parts
        if not include_hidden and any(part.startswith(".") for part in rel_parts):
            continue
        if any(part in exclude_dirs for part in rel_parts):
            continue
        if path.is_file():
            results.append(path)
    return results


def _is_visible_workspace_filename(filename: str) -> bool:
    normalized = filename.replace("\\", "/")
    parts = PurePosixPath(normalized).parts
    if any(part.startswith(".") for part in parts):
        return False
    if any(part in {".git", "node_modules", "__pycache__"} for part in parts):
        return False
    return True


def _build_snapshot_zip(workspace_dir: Path, *, include_hidden: bool) -> Path:
    files = _iter_workspace_files(workspace_dir, include_hidden=include_hidden)
    total_size = 0
    max_bytes = _snapshot_max_bytes()
    for file_path in files:
        try:
            total_size += file_path.stat().st_size
        except OSError:
            continue
        if total_size > max_bytes:
            raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Workspace snapshot too large")

    tmp = tempfile.NamedTemporaryFile(prefix="workspace-snapshot-", suffix=".zip", delete=False)
    tmp_path = Path(tmp.name)
    tmp.close()

    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for file_path in files:
                rel = file_path.relative_to(workspace_dir)
                zf.write(file_path, arcname=str(rel).replace("\\", "/"))
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    return tmp_path


def _apply_snapshot_zip(content: bytes, workspace_dir: Path) -> None:
    if len(content) > _snapshot_max_bytes():
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Workspace snapshot too large")

    workspace_dir.mkdir(parents=True, exist_ok=True)

    try:
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            for info in zf.infolist():
                name = info.filename
                if name.startswith("/") or name.startswith("\\"):
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid archive path")
                parts = Path(name).parts
                if any(part in ("..", "") for part in parts):
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid archive path")

            with tempfile.TemporaryDirectory() as tmpdir:
                extract_root = Path(tmpdir)
                zf.extractall(path=extract_root)

                candidates = [p for p in extract_root.iterdir()]
                content_root = extract_root
                if len(candidates) == 1 and candidates[0].is_dir():
                    content_root = candidates[0]

                for child in workspace_dir.iterdir():
                    if child.is_dir():
                        shutil.rmtree(child)
                    else:
                        child.unlink()

                for item in content_root.iterdir():
                    shutil.move(str(item), str(workspace_dir / item.name))
    except HTTPException:
        raise
    except zipfile.BadZipFile:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid archive (file is not a valid ZIP)")
    except Exception as exc:  # pragma: no cover
        logger.exception("Failed to apply workspace snapshot")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to apply snapshot") from exc


@router.post("/", response_model=WorkspaceRead, status_code=status.HTTP_201_CREATED)
def create_workspace(
    payload: WorkspaceCreate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Create a new workspace with its own directory"""
    settings = get_settings()
    base_dir = Path(settings.workspace_root)

    # Create workspace in database first to get ID
    workspace = Workspace(
        name=payload.name,
        description=payload.description,
        owner_id=current_user.id,
        directory_path="",  # Set after creation
    )
    session.add(workspace)
    session.flush()  # Get the ID without committing

    # Create directory: /data/workspaces/{workspace_id}/
    workspace_dir = base_dir / str(workspace.id)
    workspace_dir.mkdir(parents=True, exist_ok=True)

    # Update directory path
    workspace.directory_path = str(workspace_dir)
    session.commit()
    session.refresh(workspace)

    return _to_workspace_read(workspace, session)


@router.get("/", response_model=List[WorkspaceRead])
def list_workspaces(
    current_user: User = Depends(get_current_user_or_admin),
    session: Session = Depends(get_session),
):
    """List user's workspaces"""
    workspaces = (
        session.query(Workspace)
        .filter(Workspace.owner_id == current_user.id)
        .order_by(Workspace.updated_at.desc())
        .all()
    )
    return [_to_workspace_read(w, session) for w in workspaces]


@router.get("/{workspace_id}", response_model=WorkspaceRead)
def get_workspace(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Get workspace details"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    return _to_workspace_read(workspace, session)


@router.get("/{workspace_id}/settings", response_model=WorkspaceSettingsRead)
def get_workspace_settings(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    return _to_workspace_settings_read(workspace)


@router.patch("/{workspace_id}/settings", response_model=WorkspaceSettingsRead)
def update_workspace_settings(
    workspace_id: UUID,
    payload: WorkspaceSettingsUpdate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    fields_set = payload.model_fields_set
    if "system_prompt_mode" in fields_set:
        workspace.system_prompt_mode = payload.system_prompt_mode or "default"

    if "system_prompt_append" in fields_set:
        append_value = (payload.system_prompt_append or "").strip()
        workspace.system_prompt_append = append_value or None

    if "system_prompt_custom" in fields_set:
        custom_value = (payload.system_prompt_custom or "").strip()
        workspace.system_prompt_custom = custom_value or None

    if "model" in fields_set:
        model_value = (payload.model or "").strip()
        workspace.model = model_value or None

    if "thinking_budget" in fields_set:
        if payload.thinking_budget is None:
            workspace.thinking_budget = None
        elif payload.thinking_budget <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Thinking budget must be a positive number",
            )
        else:
            workspace.thinking_budget = payload.thinking_budget

    if workspace.system_prompt_mode == "custom" and not workspace.system_prompt_custom:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Custom system prompt is required",
        )

    workspace.updated_at = datetime.now(timezone.utc)
    session.add(workspace)
    session.commit()
    session.refresh(workspace)

    return _to_workspace_settings_read(workspace)


@router.get("/{workspace_id}/api-key", response_model=WorkspaceAPIKeyRead | None)
def get_workspace_api_key(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user_or_admin),
    admin_token: str | None = Depends(verify_admin_token),
    session: Session = Depends(get_session),
):
    try:
        init_db()
    except Exception:
        logger.exception("Failed to initialize database for workspace API keys")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Database is not ready")

    is_admin = bool(admin_token)
    workspace = session.get(Workspace, workspace_id)
    if not workspace or (not is_admin and workspace.owner_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    key = (
        session.query(WorkspaceAPIKey)
        .filter(WorkspaceAPIKey.workspace_id == workspace_id)
        .first()
    )
    if not key:
        return None

    return WorkspaceAPIKeyRead(
        provider=key.provider,
        last_four=key.last_four,
        created_at=key.created_at,
        updated_at=key.updated_at,
    )


@router.post("/{workspace_id}/api-key", response_model=WorkspaceAPIKeyRead, status_code=status.HTTP_201_CREATED)
def upsert_workspace_api_key(
    workspace_id: UUID,
    payload: WorkspaceAPIKeyWrite,
    current_user: User = Depends(get_current_user_or_admin),
    admin_token: str | None = Depends(verify_admin_token),
    session: Session = Depends(get_session),
):
    try:
        init_db()
    except Exception:
        logger.exception("Failed to initialize database for workspace API keys")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Database is not ready")

    is_admin = bool(admin_token)
    workspace = session.get(Workspace, workspace_id)
    if not workspace or (not is_admin and workspace.owner_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    try:
        provider = APIProvider(payload.provider.strip().lower())
    except ValueError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported provider")

    api_key = payload.api_key.strip()
    try:
        validate_api_key(provider, api_key)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    try:
        encrypted, last_four = encrypt_secret(api_key)

        key = (
            session.query(WorkspaceAPIKey)
            .filter(WorkspaceAPIKey.workspace_id == workspace_id)
            .first()
        )

        if key:
            key.provider = provider
            key.encrypted_key = encrypted
            key.last_four = last_four
            key.updated_at = datetime.now(timezone.utc)
        else:
            key = WorkspaceAPIKey(
                workspace_id=workspace_id,
                provider=provider,
                encrypted_key=encrypted,
                last_four=last_four,
            )
            session.add(key)

        session.commit()
        session.refresh(key)
    except SQLAlchemyError:
        session.rollback()
        logger.exception("Failed to store workspace API key")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to save API key")
    except Exception:
        session.rollback()
        logger.exception("Unexpected error while saving workspace API key")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to save API key")
    return WorkspaceAPIKeyRead(
        provider=key.provider,
        last_four=key.last_four,
        created_at=key.created_at,
        updated_at=key.updated_at,
    )


@router.delete("/{workspace_id}/api-key", status_code=status.HTTP_204_NO_CONTENT)
def delete_workspace_api_key(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user_or_admin),
    admin_token: str | None = Depends(verify_admin_token),
    session: Session = Depends(get_session),
):
    try:
        init_db()
    except Exception:
        logger.exception("Failed to initialize database for workspace API keys")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Database is not ready")

    is_admin = bool(admin_token)
    workspace = session.get(Workspace, workspace_id)
    if not workspace or (not is_admin and workspace.owner_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    key = (
        session.query(WorkspaceAPIKey)
        .filter(WorkspaceAPIKey.workspace_id == workspace_id)
        .first()
    )
    if key:
        session.delete(key)
        session.commit()


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workspace(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Delete workspace and all its files"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    session_ids = [
        row[0]
        for row in session.query(WorkspaceSession.id)
        .filter(WorkspaceSession.workspace_id == workspace_id)
        .all()
    ]

    run_query = session.query(AgentRun.id)
    if session_ids:
        run_query = run_query.filter(
            or_(
                AgentRun.workspace_id == workspace_id,
                AgentRun.workspace_session_id.in_(session_ids),
            )
        )
    else:
        run_query = run_query.filter(AgentRun.workspace_id == workspace_id)

    run_ids = [row[0] for row in run_query.all()]

    try:
        if run_ids:
            session.query(RunEvent).filter(RunEvent.run_id.in_(run_ids)).delete(
                synchronize_session=False
            )
            session.query(AgentRun).filter(AgentRun.id.in_(run_ids)).delete(
                synchronize_session=False
            )

        if session_ids:
            session.query(ToolEvent).filter(ToolEvent.session_id.in_(session_ids)).delete(
                synchronize_session=False
            )
            session.query(Message).filter(Message.session_id.in_(session_ids)).delete(
                synchronize_session=False
            )
            session.query(WorkspaceSession).filter(
                WorkspaceSession.id.in_(session_ids)
            ).delete(synchronize_session=False)

        session.query(WorkspaceFile).filter(WorkspaceFile.workspace_id == workspace_id).delete(
            synchronize_session=False
        )
    except Exception as exc:
        session.rollback()
        logger.exception("Failed to delete workspace data for %s", workspace_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to delete workspace data",
        ) from exc

    # Delete directory and all files
    if workspace.directory_path:
        workspace_dir = Path(workspace.directory_path)
        settings = get_settings()
        base_dir = Path(settings.workspace_root).resolve()
        try:
            resolved_dir = workspace_dir.resolve()
            resolved_dir.relative_to(base_dir)
        except Exception as exc:
            logger.warning(
                "Skipping workspace directory cleanup for %s: %s",
                workspace_id,
                exc,
            )
        else:
            if resolved_dir.exists():
                try:
                    shutil.rmtree(resolved_dir)
                except Exception as exc:
                    logger.warning(
                        "Failed to remove workspace directory %s: %s",
                        resolved_dir,
                        exc,
                    )

    # Delete from database (cascade deletes files)
    session.delete(workspace)
    session.commit()


@router.post("/{workspace_id}/files", response_model=WorkspaceFileRead, status_code=status.HTTP_201_CREATED)
async def upload_file(
    workspace_id: UUID,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Upload a file to workspace"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    # Sanitize filename
    safe_filename_str = sanitize_filename(file.filename)
    if not safe_filename_str:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid filename")

    # Save file to workspace directory
    workspace_dir = Path(workspace.directory_path)
    file_path = workspace_dir / safe_filename_str

    # Write file
    with file_path.open("wb") as buffer:
        content = await file.read()
        buffer.write(content)

    # Create database record
    workspace_file = WorkspaceFile(
        workspace_id=workspace_id,
        filename=safe_filename_str,
        original_filename=file.filename,
        file_size=len(content),
        mime_type=file.content_type,
        uploaded_by=current_user.id,
    )
    session.add(workspace_file)
    session.commit()
    session.refresh(workspace_file)

    return WorkspaceFileRead(
        id=workspace_file.id,
        filename=workspace_file.filename,
        original_filename=workspace_file.original_filename,
        file_size=workspace_file.file_size,
        mime_type=workspace_file.mime_type,
        uploaded_at=workspace_file.created_at,
    )


@router.get("/{workspace_id}/files", response_model=List[WorkspaceFileRead])
def list_workspace_files(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """List files in workspace - scans directory and syncs with database"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_dir = Path(workspace.directory_path)

    # Get existing database records
    existing_files = {
        f.filename: f
        for f in session.query(WorkspaceFile)
        .filter(WorkspaceFile.workspace_id == workspace_id)
        .all()
    }
    existing_files = {
        name: file
        for name, file in existing_files.items()
        if _is_visible_workspace_filename(name)
    }

    # Scan workspace directory recursively and sync with database
    if workspace_dir.exists():
        for file_path in _iter_workspace_files(workspace_dir, include_hidden=False):
            # Get relative path from workspace root (e.g., "src/utils/helper.py")
            try:
                relative_path = file_path.relative_to(workspace_dir)
                filename = str(relative_path).replace('\\', '/')  # Normalize to forward slashes
            except ValueError:
                # Skip files outside workspace dir
                continue

            # Skip if already tracked in database
            if filename in existing_files:
                continue

            # Create database record for agent-created or orphaned files
            try:
                file_size = file_path.stat().st_size
                workspace_file = WorkspaceFile(
                    workspace_id=workspace_id,
                    filename=filename,
                    original_filename=filename,
                    file_size=file_size,
                    mime_type="text/plain",  # Default, could improve with mimetypes
                    uploaded_by=current_user.id,
                )
                session.add(workspace_file)
                existing_files[filename] = workspace_file
            except Exception as e:
                # Log but don't fail the whole listing
                logger.warning(f"Failed to track file {filename}: {e}")

    session.commit()

    # Return all files sorted by creation time
    files = sorted(existing_files.values(), key=lambda f: f.created_at, reverse=True)

    return [
        WorkspaceFileRead(
            id=f.id,
            filename=f.filename,
            original_filename=f.original_filename,
            file_size=f.file_size,
            mime_type=f.mime_type,
            uploaded_at=f.created_at,
        )
        for f in files
    ]


@router.get("/{workspace_id}/plugins")
def list_plugins(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    return _run_cli_json(
        workspace,
        ["plugin", "list", "--json"],
    )


@router.post("/{workspace_id}/plugins/install", response_model=CLICommandResponse)
def install_plugin(
    workspace_id: UUID,
    payload: PluginActionRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    result = _run_cli(
        workspace,
        ["plugin", "install", payload.plugin, "--scope", PLUGIN_SCOPE],
        timeout=CLI_MARKETPLACE_TIMEOUT_SECONDS,
    )
    return CLICommandResponse(success=True, output=_cli_output(result))


@router.post("/{workspace_id}/plugins/uninstall", response_model=CLICommandResponse)
def uninstall_plugin(
    workspace_id: UUID,
    payload: PluginActionRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    result = _run_cli(
        workspace,
        ["plugin", "uninstall", payload.plugin, "--scope", PLUGIN_SCOPE],
    )
    return CLICommandResponse(success=True, output=_cli_output(result))


@router.post("/{workspace_id}/plugins/enable", response_model=CLICommandResponse)
def enable_plugin(
    workspace_id: UUID,
    payload: PluginActionRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    result = _run_cli(
        workspace,
        ["plugin", "enable", payload.plugin, "--scope", PLUGIN_SCOPE],
    )
    return CLICommandResponse(success=True, output=_cli_output(result))


@router.post("/{workspace_id}/plugins/disable", response_model=CLICommandResponse)
def disable_plugin(
    workspace_id: UUID,
    payload: PluginActionRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    result = _run_cli(
        workspace,
        ["plugin", "disable", payload.plugin, "--scope", PLUGIN_SCOPE],
    )
    return CLICommandResponse(success=True, output=_cli_output(result))


@router.get("/{workspace_id}/plugins/marketplaces")
def list_marketplaces(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    return _run_cli_json(
        workspace,
        ["plugin", "marketplace", "list", "--json"],
    )


@router.post("/{workspace_id}/plugins/marketplaces/add", response_model=CLICommandResponse)
def add_marketplace(
    workspace_id: UUID,
    payload: MarketplaceAddRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    result = _run_cli(
        workspace,
        ["plugin", "marketplace", "add", payload.source],
        timeout=CLI_MARKETPLACE_TIMEOUT_SECONDS,
    )
    return CLICommandResponse(success=True, output=_cli_output(result))


@router.post("/{workspace_id}/plugins/marketplaces/remove", response_model=CLICommandResponse)
def remove_marketplace(
    workspace_id: UUID,
    payload: MarketplaceRemoveRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    result = _run_cli(
        workspace,
        ["plugin", "marketplace", "remove", payload.name],
    )
    return CLICommandResponse(success=True, output=_cli_output(result))


@router.post("/{workspace_id}/plugins/marketplaces/update", response_model=CLICommandResponse)
def update_marketplaces(
    workspace_id: UUID,
    payload: MarketplaceUpdateRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    args = ["plugin", "marketplace", "update"]
    if payload.name:
        args.append(payload.name)
    result = _run_cli(
        workspace,
        args,
        timeout=CLI_MARKETPLACE_TIMEOUT_SECONDS,
    )
    return CLICommandResponse(success=True, output=_cli_output(result))


def _get_mcp_config_path(workspace: Workspace) -> Path:
    config_path = Path(workspace.directory_path) / MCP_CONFIG_FILENAME
    return _ensure_within_workspace(workspace, config_path)


@router.get("/{workspace_id}/mcp", response_model=WorkspaceMCPConfig)
def get_mcp_config(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> WorkspaceMCPConfig:
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    config_path = _get_mcp_config_path(workspace)
    exists = config_path.exists()
    entries = _load_mcp_entries(config_path)
    return WorkspaceMCPConfig(path=str(config_path), entries=entries, exists=exists)


@router.post("/{workspace_id}/mcp", response_model=WorkspaceMCPConfig)
def upsert_mcp_config(
    workspace_id: UUID,
    payload: WorkspaceMCPConfigUpdate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> WorkspaceMCPConfig:
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    config_path = _get_mcp_config_path(workspace)
    config_path.parent.mkdir(parents=True, exist_ok=True)

    _validate_mcp_entries(payload.entries)

    if payload.mode == "merge" and config_path.exists():
        existing = _load_mcp_entries(config_path)
        merged = {**existing, **payload.entries}
    else:
        merged = payload.entries

    config_path.write_text(json.dumps(merged, indent=2) + "\n", encoding="utf-8")

    return WorkspaceMCPConfig(path=str(config_path), entries=merged, exists=True)


@router.get("/{workspace_id}/snapshot")
def download_workspace_snapshot(
    workspace_id: UUID,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
    include_hidden: bool = Query(True),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_dir = Path(workspace.directory_path)
    if not workspace_dir.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace directory missing")

    tmp_path = _build_snapshot_zip(workspace_dir, include_hidden=include_hidden)
    background_tasks.add_task(lambda p: Path(p).unlink(missing_ok=True), str(tmp_path))

    return FileResponse(
        path=str(tmp_path),
        media_type="application/zip",
        filename=f"workspace-{workspace_id}.zip",
    )


@router.post("/{workspace_id}/snapshot", status_code=status.HTTP_204_NO_CONTENT)
async def upload_workspace_snapshot(
    workspace_id: UUID,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    content = await file.read()
    workspace_dir = Path(workspace.directory_path)
    _apply_snapshot_zip(content, workspace_dir)


@router.get("/{workspace_id}/snapshot/internal")
def download_workspace_snapshot_internal(
    workspace_id: UUID,
    background_tasks: BackgroundTasks,
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
    include_hidden: bool = Query(True),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_dir = Path(workspace.directory_path)
    if not workspace_dir.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace directory missing")

    tmp_path = _build_snapshot_zip(workspace_dir, include_hidden=include_hidden)
    background_tasks.add_task(lambda p: Path(p).unlink(missing_ok=True), str(tmp_path))

    return FileResponse(
        path=str(tmp_path),
        media_type="application/zip",
        filename=f"workspace-{workspace_id}.zip",
    )


@router.post("/{workspace_id}/snapshot/internal", status_code=status.HTTP_204_NO_CONTENT)
async def upload_workspace_snapshot_internal(
    workspace_id: UUID,
    file: UploadFile = File(...),
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    content = await file.read()
    workspace_dir = Path(workspace.directory_path)
    _apply_snapshot_zip(content, workspace_dir)



@router.get("/{workspace_id}/files/{file_id}/content", response_class=PlainTextResponse)
def get_file_content(
    workspace_id: UUID,
    file_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Get file content from workspace"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_file = session.get(WorkspaceFile, file_id)
    if not workspace_file or workspace_file.workspace_id != workspace_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    # Read file content
    file_path = Path(workspace.directory_path) / workspace_file.filename

    # Security: Ensure file is within workspace directory (prevent path traversal)
    try:
        file_path = file_path.resolve()
        workspace_root = Path(workspace.directory_path).resolve()
        file_path.relative_to(workspace_root)  # Raises ValueError if not within workspace
    except ValueError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")

    if not file_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found on disk")

    try:
        # Try UTF-8 first for text files
        content = file_path.read_text(encoding='utf-8')
        return content
    except UnicodeDecodeError:
        # If it fails, return binary as base64 or error
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="File is binary and cannot be displayed as text"
        )


@router.get("/{workspace_id}/files/{file_id}/download")
def download_file(
    workspace_id: UUID,
    file_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Download a file from workspace."""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_file = session.get(WorkspaceFile, file_id)
    if not workspace_file or workspace_file.workspace_id != workspace_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    file_path = Path(workspace.directory_path) / workspace_file.filename

    # Security: Ensure file is within workspace directory (prevent path traversal)
    try:
        file_path = file_path.resolve()
        workspace_root = Path(workspace.directory_path).resolve()
        file_path.relative_to(workspace_root)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")

    if not file_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found on disk")

    download_name = workspace_file.original_filename or workspace_file.filename
    return FileResponse(
        path=str(file_path),
        filename=download_name,
        media_type=workspace_file.mime_type or "application/octet-stream",
    )


@router.delete("/{workspace_id}/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(
    workspace_id: UUID,
    file_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Delete a file from workspace"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_file = session.get(WorkspaceFile, file_id)
    if not workspace_file or workspace_file.workspace_id != workspace_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    # Delete physical file
    file_path = Path(workspace.directory_path) / workspace_file.filename

    # Security: Ensure file is within workspace directory (prevent path traversal)
    try:
        file_path = file_path.resolve()
        workspace_root = Path(workspace.directory_path).resolve()
        file_path.relative_to(workspace_root)  # Raises ValueError if not within workspace
    except ValueError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")

    if file_path.exists():
        file_path.unlink()

    # Delete from database
    session.delete(workspace_file)
    session.commit()


def _to_workspace_read(workspace: Workspace, session: Session) -> WorkspaceRead:
    """Convert Workspace model to WorkspaceRead schema"""
    files = (
        session.query(WorkspaceFile)
        .filter(WorkspaceFile.workspace_id == workspace.id)
        .all()
    )
    file_count = sum(1 for file in files if _is_visible_workspace_filename(file.filename))

    return WorkspaceRead(
        id=workspace.id,
        name=workspace.name,
        description=workspace.description,
        owner_id=workspace.owner_id,
        created_at=workspace.created_at,
        updated_at=workspace.updated_at,
        is_ephemeral=workspace.is_ephemeral,
        expires_at=workspace.expires_at,
        ephemeral_ttl_hours=workspace.ephemeral_ttl_hours,
        file_count=file_count,
    )


def _to_workspace_settings_read(workspace: Workspace) -> WorkspaceSettingsRead:
    mode = (workspace.system_prompt_mode or "default").lower()
    if mode not in {"default", "append", "custom"}:
        mode = "default"

    return WorkspaceSettingsRead(
        system_prompt_mode=mode,
        system_prompt_append=workspace.system_prompt_append or None,
        system_prompt_custom=workspace.system_prompt_custom or None,
        model=workspace.model or None,
        thinking_budget=workspace.thinking_budget,
    )
