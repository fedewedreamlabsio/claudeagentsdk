from datetime import datetime
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from ..db import get_session
from ..dependencies import get_current_user
from ..models import Message, ToolEvent, User, Workspace, WorkspaceSession
from ..schemas import (
    MessageRead,
    SessionCreate,
    SessionRead,
    ToolEventRead,
    WorkspaceSessionDetail,
)


router = APIRouter(prefix="/api/sessions", tags=["sessions"])


@router.post("/", response_model=SessionRead, status_code=status.HTTP_201_CREATED)
def create_session(
    payload: SessionCreate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    workspace = session.get(Workspace, payload.workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_session = WorkspaceSession(
        user_id=current_user.id,
        workspace_id=payload.workspace_id,
        title=payload.title or "New Workspace",
    )
    session.add(workspace_session)
    session.commit()
    session.refresh(workspace_session)
    return _to_session_read(workspace_session)


@router.get("/", response_model=List[SessionRead])
def list_sessions(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
    limit: int = Query(20, ge=1, le=100),
    workspace_id: Optional[UUID] = Query(default=None),
):
    query = (
        session.query(WorkspaceSession)
        .filter(WorkspaceSession.user_id == current_user.id)
    )

    if workspace_id:
        query = query.filter(WorkspaceSession.workspace_id == workspace_id)

    rows = (
        query
        .order_by(WorkspaceSession.updated_at.desc())
        .limit(limit)
        .all()
    )
    return [_to_session_read(row) for row in rows]


@router.get("/{session_id}", response_model=WorkspaceSessionDetail)
def get_session_detail(
    session_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
    message_limit: int = Query(100, ge=1, le=500),
    tool_limit: int = Query(50, ge=1, le=200),
):
    workspace_session = session.get(WorkspaceSession, session_id)
    if not workspace_session or workspace_session.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")

    if workspace_session.workspace_id:
        workspace = session.get(Workspace, workspace_session.workspace_id)
        if not workspace or workspace.owner_id != current_user.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session workspace mismatch")

    messages = (
        session.query(Message)
        .filter(Message.session_id == session_id)
        .order_by(Message.created_at.desc())
        .limit(message_limit)
        .all()
    )

    messages = list(reversed(messages))

    tool_events = (
        session.query(ToolEvent)
        .filter(ToolEvent.session_id == session_id)
        .order_by(ToolEvent.created_at.desc())
        .limit(tool_limit)
        .all()
    )

    tool_events = list(reversed(tool_events))

    return WorkspaceSessionDetail(
        **_to_session_read(workspace_session).model_dump(),
        messages=[
            MessageRead(
                id=row.id,
                role=row.role,
                content=row.content,
                created_at=row.created_at,
                context=row.context,
            )
            for row in messages
        ],
        tool_events=[
            ToolEventRead(
                id=row.id,
                tool_name=row.tool_name,
                status=row.status,
                created_at=row.created_at,
                input=row.input,
                output=row.output,
            )
            for row in tool_events
        ],
    )


def _to_session_read(row: WorkspaceSession) -> SessionRead:
    return SessionRead(
        id=row.id,
        title=row.title,
        status=row.status,
        created_at=row.created_at,
        updated_at=row.updated_at,
        total_cost_usd=row.total_cost_usd,
        workspace_id=row.workspace_id,
    )
