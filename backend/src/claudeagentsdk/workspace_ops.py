from __future__ import annotations

import logging
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable
from uuid import UUID

from sqlalchemy import or_
from sqlalchemy.orm import Session

from .config import get_settings
from .models import (
    AgentRun,
    Message,
    RunEvent,
    ToolEvent,
    Workspace,
    WorkspaceFile,
    WorkspaceSession,
)

logger = logging.getLogger(__name__)


def sanitize_filename(filename: str) -> str:
    filename = filename.split("/")[-1].split("\\")[-1]
    filename = re.sub(r"[^\w\.\-]", "_", filename)
    return filename[:255]


def create_workspace_record(
    session: Session,
    *,
    owner_id: UUID,
    name: str,
    description: str | None = None,
    is_ephemeral: bool = False,
    ttl_hours: int | None = None,
) -> Workspace:
    settings = get_settings()
    base_dir = Path(settings.workspace_root)

    workspace = Workspace(
        name=name,
        description=description,
        owner_id=owner_id,
        directory_path="",
        is_ephemeral=is_ephemeral,
        ephemeral_ttl_hours=ttl_hours,
    )
    session.add(workspace)
    session.flush()

    workspace_dir = base_dir / str(workspace.id)
    workspace_dir.mkdir(parents=True, exist_ok=True)
    workspace.directory_path = str(workspace_dir)
    session.commit()
    session.refresh(workspace)
    return workspace


def delete_workspace_data(session: Session, workspace: Workspace) -> None:
    workspace_id = workspace.id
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
        raise RuntimeError("Failed to delete workspace data") from exc

    _delete_workspace_directory(workspace)
    session.delete(workspace)
    session.commit()


def _delete_workspace_directory(workspace: Workspace) -> None:
    if not workspace.directory_path:
        return

    workspace_dir = Path(workspace.directory_path)
    settings = get_settings()
    base_dir = Path(settings.workspace_root).resolve()
    try:
        resolved_dir = workspace_dir.resolve()
        resolved_dir.relative_to(base_dir)
    except Exception as exc:
        logger.warning(
            "Skipping workspace directory cleanup for %s: %s",
            workspace.id,
            exc,
        )
        return

    if resolved_dir.exists():
        try:
            shutil.rmtree(resolved_dir)
        except Exception as exc:
            logger.warning("Failed to remove workspace directory %s: %s", resolved_dir, exc)


def cleanup_expired_workspaces(session: Session, *, now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)
    expired: Iterable[Workspace] = (
        session.query(Workspace)
        .filter(
            Workspace.is_ephemeral.is_(True),
            Workspace.expires_at.isnot(None),
            Workspace.expires_at <= now,
        )
        .all()
    )
    deleted = 0
    for workspace in expired:
        try:
            delete_workspace_data(session, workspace)
        except RuntimeError:
            continue
        deleted += 1
    return deleted
