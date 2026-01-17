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
from urllib.parse import urlparse
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, PlainTextResponse
import httpx
from sqlalchemy import or_
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..api_keys import validate_api_key
from ..config import get_settings
from ..crypto import encrypt_secret
from ..db import get_session, init_db
from ..dependencies import get_current_user
from ..internal_auth import require_runner_token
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
from ..plugins import discover_plugins, get_workspace_plugins_root, load_plugin_manifest
from ..schemas import (
    WorkspaceCreate,
    WorkspaceFileRead,
    WorkspaceMCPConfig,
    WorkspaceMCPConfigUpdate,
    WorkspaceRead,
    WorkspaceAPIKeyRead,
    WorkspaceAPIKeyWrite,
    MarketplacePluginInstallRequest,
    MarketplacePluginInstallResponse,
    WorkspaceSettingsRead,
    WorkspaceSettingsUpdate,
)


router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])

logger = logging.getLogger(__name__)


MAX_PLUGIN_ARCHIVE_SIZE_BYTES = 50 * 1024 * 1024  # 50MB
MCP_CONFIG_FILENAME = ".mcp.json"
MAX_SNAPSHOT_SIZE_BYTES = 50 * 1024 * 1024  # 50MB
MARKETPLACE_MANIFEST_PATH = Path(".claude-plugin") / "marketplace.json"
PLUGIN_MANIFEST_FIELDS = {
    "name",
    "description",
    "version",
    "author",
    "homepage",
    "repository",
    "license",
    "keywords",
    "commands",
    "agents",
    "hooks",
    "mcpServers",
    "lspServers",
}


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


def _normalize_marketplace_url(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace URL is required")
    if any(ch.isspace() for ch in trimmed):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace URL cannot contain spaces")
    if re.fullmatch(r"[\w.-]+/[\w.-]+", trimmed):
        return trimmed
    if trimmed.startswith("git@"):
        return trimmed

    parsed = urlparse(trimmed)
    if parsed.scheme in {"http", "https", "ssh", "git", "git+ssh", "git+https"}:
        return trimmed

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace URL must be a valid http(s) or git URL")


def _parse_plugin_spec(plugin: str, version: str | None) -> tuple[str, str | None]:
    trimmed = plugin.strip()
    if any(ch.isspace() for ch in trimmed):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin name cannot contain spaces")
    if "@" in trimmed:
        name, spec_version = trimmed.split("@", 1)
    else:
        name, spec_version = trimmed, None
    resolved_version = version or spec_version
    if not name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin name is required")
    return name, resolved_version


def _build_manifest_from_entry(entry: dict, base_manifest: dict | None) -> dict:
    entry_manifest = {key: entry[key] for key in PLUGIN_MANIFEST_FIELDS if key in entry}
    if base_manifest:
        merged = {**base_manifest, **entry_manifest}
    else:
        merged = entry_manifest
    merged.setdefault("name", entry.get("name"))
    return merged


def _write_plugin_manifest(plugin_root: Path, manifest: dict) -> None:
    manifest_dir = plugin_root / ".claude-plugin"
    manifest_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = manifest_dir / "plugin.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def _load_json_from_file(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace JSON is invalid") from exc


def _fetch_marketplace_json(url: str) -> dict:
    try:
        response = httpx.get(url, timeout=20.0)
    except httpx.RequestError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Failed to fetch marketplace") from exc
    if response.status_code >= 400:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Marketplace fetch failed")
    if response.content and len(response.content) > MAX_PLUGIN_ARCHIVE_SIZE_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Marketplace file too large")
    try:
        return response.json()
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace JSON is invalid") from exc


def _clone_git_repo(repo_url: str, ref: str | None, tempdirs: list[tempfile.TemporaryDirectory]) -> Path:
    tmp = tempfile.TemporaryDirectory()
    tempdirs.append(tmp)
    dest = Path(tmp.name) / "repo"
    command = ["git", "clone", "--depth", "1"]
    if ref:
        command.extend(["--branch", ref])
    command.extend([repo_url, str(dest)])
    try:
        subprocess.run(command, capture_output=True, text=True, check=True, timeout=120)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="git is not installed") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or "Failed to clone repository").strip()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail) from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=status.HTTP_504_GATEWAY_TIMEOUT, detail="Repository clone timed out") from exc
    return dest


def _resolve_github_repo(value: str) -> str | None:
    if re.fullmatch(r"[\w.-]+/[\w.-]+", value):
        return value
    parsed = urlparse(value)
    if parsed.netloc.endswith("github.com"):
        parts = [part for part in parsed.path.split("/") if part]
        if len(parts) >= 2:
            repo = f"{parts[0]}/{parts[1].removesuffix('.git')}"
            return repo
    return None


def _load_marketplace_catalog(
    marketplace_url: str,
    tempdirs: list[tempfile.TemporaryDirectory],
) -> tuple[dict, Path | None, str | None]:
    parsed = urlparse(marketplace_url)
    if parsed.scheme in {"http", "https"} and parsed.path.lower().endswith(".json"):
        base_url = marketplace_url.split("#", 1)[0]
        catalog = _fetch_marketplace_json(base_url)
        plugin_root_setting = (catalog.get("metadata") or {}).get("pluginRoot") if isinstance(catalog, dict) else None
        return catalog, None, plugin_root_setting

    base_url, _, ref = marketplace_url.partition("#")
    repo = _resolve_github_repo(base_url)
    if repo:
        repo_url = f"https://github.com/{repo}.git"
    else:
        repo_url = base_url

    repo_root = _clone_git_repo(repo_url, ref or None, tempdirs)
    marketplace_path = repo_root / MARKETPLACE_MANIFEST_PATH
    if not marketplace_path.exists():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace file not found")
    catalog = _load_json_from_file(marketplace_path)
    plugin_root_setting = (catalog.get("metadata") or {}).get("pluginRoot") if isinstance(catalog, dict) else None
    return catalog, repo_root, plugin_root_setting


def _resolve_relative_plugin_source(source: str, marketplace_root: Path, plugin_root_setting: str | None) -> Path:
    base = marketplace_root
    if plugin_root_setting:
        plugin_root_path = Path(plugin_root_setting)
        if plugin_root_path.is_absolute():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace pluginRoot must be relative")
        base = (base / plugin_root_setting).resolve()
        try:
            base.relative_to(marketplace_root.resolve())
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace pluginRoot escapes repository") from exc
        if not base.exists():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace pluginRoot not found")
    resolved = (base / source).resolve()
    try:
        resolved.relative_to(base)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin source escapes marketplace root") from exc
    return resolved


def _resolve_plugin_source(
    entry: dict,
    marketplace_root: Path | None,
    plugin_root_setting: str | None,
    requested_ref: str | None,
    tempdirs: list[tempfile.TemporaryDirectory],
) -> Path:
    source = entry.get("source")
    if isinstance(source, str):
        if marketplace_root is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Marketplace must be a git repository when using relative plugin sources",
            )
        return _resolve_relative_plugin_source(source, marketplace_root, plugin_root_setting)

    if not isinstance(source, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin source is invalid")

    source_type = source.get("source")
    if source_type == "github":
        repo = source.get("repo")
        if not repo:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin repo is required")
        repo_url = f"https://github.com/{repo}.git"
    elif source_type == "url":
        repo_url = source.get("url")
        if not repo_url:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin URL is required")
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported plugin source type")

    ref = requested_ref or source.get("ref")
    repo_root = _clone_git_repo(repo_url, ref, tempdirs)
    plugin_path = source.get("path")
    if plugin_path:
        plugin_path_obj = Path(plugin_path)
        if plugin_path_obj.is_absolute():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin path must be relative")
        resolved = (repo_root / plugin_path).resolve()
        try:
            resolved.relative_to(repo_root.resolve())
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin path escapes repository") from exc
        return resolved
    return repo_root


def _import_skill_archive(extract_root: Path, plugins_root: Path, workspace: Workspace) -> tuple[str, Path]:
    """Convert a skill-only export archive into a minimal plugin.

    This handles the case where the archive does not contain a
    ``.claude-plugin/plugin.json`` manifest but instead consists of a
    single folder with a ``SKILL.md`` (and potentially other assets)
    inside. We wrap that folder as a plugin:

    plugins_root/
      <skill-folder>/
        .claude-plugin/plugin.json
        skills/<skill-folder>/SKILL.md
    """

    # Expect exactly one top-level directory in the archive
    children = [child for child in extract_root.iterdir() if child.is_dir()]
    if len(children) != 1:
      raise HTTPException(
          status_code=status.HTTP_400_BAD_REQUEST,
          detail="No plugin manifest found in archive",
      )

    skill_root = children[0]

    # Ensure there is a SKILL.md (or skills.md) somewhere under the
    # exported folder so we don't accidentally treat arbitrary zips as
    # plugins.
    skill_file_rel: Path | None = None
    for path in skill_root.rglob("*"):
        if path.is_file() and path.name.lower() in {"skill.md", "skills.md"}:
            skill_file_rel = path.relative_to(skill_root)
            break

    if skill_file_rel is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No skill definition found in archive",
        )

    plugin_name = skill_root.name
    dest = plugins_root / plugin_name
    dest = _ensure_within_workspace(workspace, dest)

    if dest.exists():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Plugin already installed")

    dest.mkdir(parents=True, exist_ok=False)

    skill_name = skill_root.name
    skill_dest = dest / "skills" / skill_name
    skill_dest.mkdir(parents=True, exist_ok=True)

    # Move everything from the exported skill folder into the
    # skills/<skill_name>/ directory.
    for item in skill_root.iterdir():
        shutil.move(str(item), str(skill_dest / item.name))

    # Create a minimal plugin manifest so the Agent SDK treats this as
    # a proper plugin.
    manifest_dir = dest / ".claude-plugin"
    manifest_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = manifest_dir / "plugin.json"
    if not manifest_path.exists():
        manifest_data = {
            "name": plugin_name,
            "version": "0.1.0",
            "description": f"Imported skill '{skill_name}' from Claude export",
            "skills": [
                {
                    "name": skill_name,
                    "path": str(Path("skills") / skill_name / skill_file_rel).replace("\\", "/"),
                }
            ],
        }
        manifest_path.write_text(json.dumps(manifest_data, indent=2), encoding="utf-8")

    return plugin_name, dest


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


def _iter_workspace_files(workspace_dir: Path, *, include_hidden: bool) -> List[Path]:
    results: List[Path] = []
    if not workspace_dir.exists():
        return results

    for path in workspace_dir.rglob("*"):
        if not include_hidden and any(part.startswith(".") for part in path.relative_to(workspace_dir).parts):
            continue
        if any(part in {".git", "node_modules", "__pycache__"} for part in path.relative_to(workspace_dir).parts):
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
    for file_path in files:
        try:
            total_size += file_path.stat().st_size
        except OSError:
            continue
        if total_size > MAX_SNAPSHOT_SIZE_BYTES:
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
    if len(content) > MAX_SNAPSHOT_SIZE_BYTES:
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
    current_user: User = Depends(get_current_user),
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
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    try:
        init_db()
    except Exception:
        logger.exception("Failed to initialize database for workspace API keys")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Database is not ready")

    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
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
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    try:
        init_db()
    except Exception:
        logger.exception("Failed to initialize database for workspace API keys")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Database is not ready")

    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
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
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    try:
        init_db()
    except Exception:
        logger.exception("Failed to initialize database for workspace API keys")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Database is not ready")

    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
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
    """List installed plugins for a workspace."""

    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    plugin_roots = discover_plugins(workspace)

    items = []
    for root in plugin_roots:
        manifest = load_plugin_manifest(root) or {}
        name = manifest.get("name") or root.name
        items.append(
            {
                "plugin_name": name,
                "manifest": manifest,
            }
        )

    return items


ALLOWED_PLUGIN_EXTENSIONS = {".zip", ".skill"}


@router.post("/{workspace_id}/plugins/upload", status_code=status.HTTP_201_CREATED)
async def upload_plugin(
    workspace_id: UUID,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Upload an Agent SDK plugin or skill for a workspace.

    Accepts .zip or .skill files. The archive must contain either:
    - A plugin with a ``.claude-plugin/plugin.json`` manifest
    - A skill folder with a ``SKILL.md`` file (will be auto-wrapped as a plugin)
    """

    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    if not file.filename:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Filename is required")

    file_ext = Path(file.filename).suffix.lower()
    if file_ext not in ALLOWED_PLUGIN_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only {', '.join(ALLOWED_PLUGIN_EXTENSIONS)} files are supported"
        )

    plugins_root = get_workspace_plugins_root(workspace)
    _ensure_within_workspace(workspace, plugins_root)

    # Read the full content once so we can enforce size limits and hand
    # it to zipfile.ZipFile safely.
    content = await file.read()
    if len(content) > MAX_PLUGIN_ARCHIVE_SIZE_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Plugin archive too large")

    try:
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            # Basic zip-slip prevention and size accounting
            total_size = 0
            for info in zf.infolist():
                name = info.filename
                if name.startswith("/") or name.startswith("\\"):
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid archive path")

                parts = Path(name).parts
                if any(part in ("..", "") for part in parts):
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid archive path")

                total_size += info.file_size
                if total_size > MAX_PLUGIN_ARCHIVE_SIZE_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail="Plugin archive too large",
                    )

            with tempfile.TemporaryDirectory() as tmpdir:
                extract_root = Path(tmpdir)
                zf.extractall(path=extract_root)

                candidates = []

                # Case 1: manifest at archive root
                if (extract_root / ".claude-plugin" / "plugin.json").exists():
                    candidates.append(extract_root)

                # Case 2: manifest in a single top-level folder
                for child in extract_root.iterdir():
                    if not child.is_dir():
                        continue
                    if (child / ".claude-plugin" / "plugin.json").exists():
                        candidates.append(child)

                # Deduplicate candidates
                unique_candidates = []
                seen = set()
                for c in candidates:
                    key = str(c.resolve())
                    if key not in seen:
                        seen.add(key)
                        unique_candidates.append(c)

                if unique_candidates:
                    if len(unique_candidates) > 1:
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Archive contains multiple plugins; upload one at a time",
                        )

                    plugin_root = unique_candidates[0]
                    manifest = load_plugin_manifest(plugin_root)
                    plugin_name = (manifest or {}).get("name") or plugin_root.name

                    dest = plugins_root / plugin_name
                    dest = _ensure_within_workspace(workspace, dest)

                    if dest.exists():
                        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Plugin already installed")

                    shutil.move(str(plugin_root), str(dest))
                else:
                    # No plugin manifest present; try treating this as a
                    # skill-only export from Claude and wrap it into a
                    # minimal plugin.
                    plugin_name, dest = _import_skill_archive(extract_root, plugins_root, workspace)

    except HTTPException:
        raise
    except zipfile.BadZipFile:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid archive (file is not a valid ZIP)")
    except Exception as exc:  # pragma: no cover - unexpected failure
        logger.exception("Failed to upload plugin for workspace %s", workspace_id)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to process plugin archive") from exc

    manifest = load_plugin_manifest(dest) or {}
    return {
        "plugin_name": plugin_name,
        "manifest": manifest,
    }


@router.post("/{workspace_id}/plugins/marketplace", response_model=MarketplacePluginInstallResponse)
def install_marketplace_plugin(
    workspace_id: UUID,
    payload: MarketplacePluginInstallRequest,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    marketplace_url = _normalize_marketplace_url(payload.marketplace_url)
    plugin_name, requested_ref = _parse_plugin_spec(payload.plugin, payload.version)

    plugins_root = get_workspace_plugins_root(workspace)
    _ensure_within_workspace(workspace, plugins_root)

    tempdirs: list[tempfile.TemporaryDirectory] = []
    try:
        catalog, marketplace_root, plugin_root_setting = _load_marketplace_catalog(marketplace_url, tempdirs)
        if not isinstance(catalog, dict):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace catalog is invalid")
        entries = catalog.get("plugins")
        if not isinstance(entries, list):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Marketplace catalog has no plugins")

        entry = next(
            (item for item in entries if isinstance(item, dict) and item.get("name") == plugin_name),
            None,
        )
        if not entry:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plugin not found in marketplace")

        plugin_root = _resolve_plugin_source(entry, marketplace_root, plugin_root_setting, requested_ref, tempdirs)
        if not plugin_root.exists() or not plugin_root.is_dir():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin source is missing")

        dest = plugins_root / plugin_name
        dest = _ensure_within_workspace(workspace, dest)
        if dest.exists():
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Plugin already installed")

        shutil.copytree(plugin_root, dest)

        strict_mode = entry.get("strict", True)
        manifest = load_plugin_manifest(dest)
        if manifest is None and strict_mode:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Plugin manifest not found")

        merged_manifest = _build_manifest_from_entry(entry, manifest)
        _write_plugin_manifest(dest, merged_manifest)

        output = f"Installed {plugin_name}"
        return MarketplacePluginInstallResponse(success=True, output=output)
    finally:
        for tmp in tempdirs:
            tmp.cleanup()


@router.delete("/{workspace_id}/plugins/{plugin_name}", status_code=status.HTTP_204_NO_CONTENT)
def delete_plugin(
    workspace_id: UUID,
    plugin_name: str,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Delete a plugin and all of its contents from a workspace."""

    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    plugins_root = get_workspace_plugins_root(workspace)
    dest = plugins_root / plugin_name
    dest = _ensure_within_workspace(workspace, dest)

    if dest.exists() and dest.is_dir():
        shutil.rmtree(dest)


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
