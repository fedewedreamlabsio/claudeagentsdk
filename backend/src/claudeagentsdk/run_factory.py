from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from .models import (
    AgentRun,
    AgentRunStatus,
    Message,
    MessageRole,
    RunEvent,
    Workspace,
    WorkspaceSession,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def create_run_record(
    session: Session,
    *,
    workspace: Workspace,
    user_id: UUID,
    message: str,
    workspace_session_id: Optional[UUID] = None,
    schedule_id: Optional[UUID] = None,
    session_title: Optional[str] = None,
    create_session_if_missing: bool = True,
) -> tuple[AgentRun, WorkspaceSession | None]:
    workspace_session: WorkspaceSession | None = None
    if workspace_session_id:
        candidate = session.get(WorkspaceSession, workspace_session_id)
        if not candidate or candidate.user_id != user_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
        if candidate.workspace_id and candidate.workspace_id != workspace.id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Session workspace mismatch")
        if candidate.workspace_id is None:
            candidate.workspace_id = workspace.id
        workspace_session = candidate
    elif create_session_if_missing:
        workspace_session = WorkspaceSession(
            user_id=user_id,
            workspace_id=workspace.id,
            title=session_title or f"Session in {workspace.name}",
        )
        session.add(workspace_session)
        session.flush()

    now = _utc_now()
    sandbox_id: str | None = None
    cutoff = now - timedelta(hours=3, minutes=5)
    reusable_statuses = {
        AgentRunStatus.COMPLETED,
        AgentRunStatus.ERROR,
        AgentRunStatus.CANCELLED,
    }
    if workspace_session and workspace_session.id:
        previous = (
            session.query(AgentRun)
            .filter(
                AgentRun.workspace_session_id == workspace_session.id,
                AgentRun.sandbox_id.isnot(None),
                AgentRun.created_at >= cutoff,
                AgentRun.status.in_(reusable_statuses),
            )
            .order_by(AgentRun.created_at.desc())
            .first()
        )
        if previous and previous.sandbox_id:
            sandbox_id = previous.sandbox_id

    if sandbox_id is None:
        previous = (
            session.query(AgentRun)
            .filter(
                AgentRun.workspace_id == workspace.id,
                AgentRun.user_id == user_id,
                AgentRun.sandbox_id.isnot(None),
                AgentRun.created_at >= cutoff,
                AgentRun.status.in_(reusable_statuses),
            )
            .order_by(AgentRun.created_at.desc())
            .first()
        )
        if previous and previous.sandbox_id:
            sandbox_id = previous.sandbox_id

    if workspace_session:
        session.add(
            Message(
                session_id=workspace_session.id,
                role=MessageRole.USER,
                content=message,
            )
        )

        workspace_session.updated_at = now
        session.add(workspace_session)

    run = AgentRun(
        workspace_id=workspace.id,
        user_id=user_id,
        workspace_session_id=workspace_session.id if workspace_session else None,
        schedule_id=schedule_id,
        status=AgentRunStatus.QUEUED,
        input_message=message,
        sandbox_id=sandbox_id,
        last_event_seq=1,
    )
    session.add(run)
    session.flush()

    session.add(
        RunEvent(
            run_id=run.id,
            seq=1,
            type="status",
            payload={"status": run.status},
        )
    )

    session.commit()
    session.refresh(run)
    return run, workspace_session
