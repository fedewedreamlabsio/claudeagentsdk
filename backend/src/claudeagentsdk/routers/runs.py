import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import AsyncGenerator
from uuid import UUID

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..config import get_settings
from ..crypto import decrypt_secret
from ..db import get_session
from ..dependencies import get_current_user
from ..internal_auth import require_runner_token
from ..api_keys import build_provider_env
from ..models import (
    AgentRun,
    AgentRunStatus,
    Message,
    MessageRole,
    RunEvent,
    SessionStatus,
    User,
    Workspace,
    WorkspaceAPIKey,
    WorkspaceSession,
)
from ..schemas import RunAssistantMessageWrite, RunCreate, RunEventAppend, RunRead, RunStatusUpdate
from ..secrets import build_secret_env_key, load_user_secrets


router = APIRouter(prefix="/api/runs", tags=["runs"])

logger = logging.getLogger(__name__)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _to_run_read(run: AgentRun) -> RunRead:
    return RunRead(
        id=run.id,
        workspace_id=run.workspace_id,
        user_id=run.user_id,
        workspace_session_id=run.workspace_session_id,
        status=run.status,
        input_message=run.input_message,
        created_at=run.created_at,
        updated_at=run.updated_at,
        started_at=run.started_at,
        finished_at=run.finished_at,
        total_cost_usd=run.total_cost_usd,
        error_message=run.error_message,
        snapshot_in_key=run.snapshot_in_key,
        snapshot_out_key=run.snapshot_out_key,
        sandbox_id=run.sandbox_id,
    )


def _allocate_event_seqs(session: Session, run_id: UUID, count: int) -> tuple[int, int]:
    if count <= 0:
        return 0, -1

    session.execute(
        update(AgentRun)
        .where(AgentRun.id == run_id)
        .values(last_event_seq=func.coalesce(AgentRun.last_event_seq, 0) + count)
    )

    new_seq = session.execute(
        select(AgentRun.last_event_seq).where(AgentRun.id == run_id)
    ).scalar_one_or_none()
    if new_seq is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    end_seq = int(new_seq)
    start_seq = end_seq - count + 1
    return start_seq, end_seq


def _dispatch_run(run_id: UUID) -> None:
    settings = get_settings()
    if not settings.runner_dispatch_url or not settings.runner_invoke_token:
        logger.warning("Runner dispatch URL or token not configured, run %s will not be dispatched", run_id)
        return

    try:
        response = httpx.post(
            settings.runner_dispatch_url,
            json={"runId": str(run_id)},
            headers={"X-Runner-Invoke-Token": settings.runner_invoke_token},
            timeout=10.0,
        )
        if response.status_code >= 400:
            logger.error(
                "Runner dispatch failed for run %s: status=%d body=%s",
                run_id,
                response.status_code,
                response.text[:500] if response.text else "(empty)",
            )
    except httpx.TimeoutException:
        logger.error("Runner dispatch timeout for run %s after 10s", run_id)
    except Exception as exc:
        logger.error("Runner dispatch error for run %s: %s", run_id, exc)


@router.post("/", response_model=RunRead, status_code=status.HTTP_201_CREATED)
def create_run(
    payload: RunCreate,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message is required")

    workspace = session.get(Workspace, payload.workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_session: WorkspaceSession | None = None
    if payload.workspace_session_id:
        candidate = session.get(WorkspaceSession, payload.workspace_session_id)
        if not candidate or candidate.user_id != current_user.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
        if candidate.workspace_id and candidate.workspace_id != workspace.id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Session workspace mismatch")
        if candidate.workspace_id is None:
            candidate.workspace_id = workspace.id
        workspace_session = candidate
    else:
        workspace_session = WorkspaceSession(
            user_id=current_user.id,
            workspace_id=workspace.id,
            title=f"Session in {workspace.name}",
        )
        session.add(workspace_session)
        session.flush()

    now = _utc_now()

    sandbox_id: str | None = None
    if workspace_session and workspace_session.id:
        cutoff = _utc_now() - timedelta(hours=3, minutes=5)
        previous = (
            session.query(AgentRun)
            .filter(
                AgentRun.workspace_session_id == workspace_session.id,
                AgentRun.sandbox_id.isnot(None),
                AgentRun.created_at >= cutoff,
            )
            .order_by(AgentRun.created_at.desc())
            .first()
        )
        if previous and previous.sandbox_id:
            sandbox_id = previous.sandbox_id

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
        user_id=current_user.id,
        workspace_session_id=workspace_session.id,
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

    background_tasks.add_task(_dispatch_run, run.id)
    return _to_run_read(run)


@router.get("/{run_id}", response_model=RunRead)
def get_run(
    run_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run or run.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
    return _to_run_read(run)


@router.get("/{run_id}/internal", response_model=RunRead)
def get_run_internal(
    run_id: UUID,
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
    return _to_run_read(run)


@router.get("/{run_id}/env/internal")
def get_run_env_internal(
    run_id: UUID,
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    env: dict[str, str] = {}

    workspace = session.get(Workspace, run.workspace_id)
    if not workspace:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    api_key_entry = (
        session.query(WorkspaceAPIKey)
        .filter(WorkspaceAPIKey.workspace_id == run.workspace_id)
        .first()
    )
    if api_key_entry:
        try:
            api_key = decrypt_secret(api_key_entry.encrypted_key)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Stored API key could not be decrypted")
        env.update(build_provider_env(api_key_entry.provider, api_key))

    settings = get_settings()
    if settings.require_byok and not api_key_entry:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Workspace API key is required")

    secrets, secret_failures = load_user_secrets(session, run.user_id)
    if secret_failures:
        logger.warning("Failed to decrypt MCP secrets for user %s: %s", run.user_id, secret_failures)
    if secrets:
        for name, value in secrets.items():
            env_key = build_secret_env_key(name)
            if env_key in env:
                env_key = (
                    f"CLOUD_{env_key}"
                    if not env_key.startswith("CLOUD_")
                    else f"CLOUD_ALT_{env_key}"
                )
            env[env_key] = value
        env["MCP_SECRETS_JSON"] = json.dumps(secrets)

    prompt_mode = "default"
    if workspace:
        prompt_mode = (workspace.system_prompt_mode or prompt_mode).lower()
        if workspace.system_prompt_append:
            env["SYSTEM_PROMPT_APPEND"] = workspace.system_prompt_append
        if workspace.system_prompt_custom:
            env["SYSTEM_PROMPT_CUSTOM"] = workspace.system_prompt_custom
        if getattr(workspace, 'model', None):
            env["ANTHROPIC_MODEL"] = workspace.model.strip()
        if getattr(workspace, 'thinking_budget', None) is not None:
            env["MAX_THINKING_TOKENS"] = str(workspace.thinking_budget)
    env["SYSTEM_PROMPT_MODE"] = prompt_mode

    return env


@router.get("/{run_id}/events")
async def stream_run_events(
    run_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
    after: int = 0,
):
    run = session.get(AgentRun, run_id)
    if not run or run.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    last_event_id = request.headers.get("Last-Event-ID")
    start_seq = after
    if last_event_id:
        try:
            start_seq = max(start_seq, int(last_event_id))
        except ValueError:
            pass

    async def event_stream() -> AsyncGenerator[bytes, None]:
        last_seq = start_seq
        last_ping = _utc_now()

        while True:
            if await request.is_disconnected():
                break

            session.expire_all()
            rows = (
                session.query(RunEvent)
                .filter(RunEvent.run_id == run_id, RunEvent.seq > last_seq)
                .order_by(RunEvent.seq.asc())
                .limit(100)
                .all()
            )

            if rows:
                for row in rows:
                    last_seq = row.seq
                    payload = row.payload or {}
                    data = json.dumps(
                        {
                            "id": str(row.id),
                            "run_id": str(row.run_id),
                            "seq": row.seq,
                            "type": row.type,
                            "payload": payload,
                            "created_at": row.created_at.isoformat(),
                        }
                    )
                    yield (
                        f"id: {row.seq}\n"
                        f"event: {row.type}\n"
                        f"data: {data}\n\n"
                    ).encode("utf-8")

                await asyncio.sleep(0)
                continue

            now = _utc_now()
            if (now - last_ping).total_seconds() >= 15:
                last_ping = now
                yield b": ping\n\n"

            latest = session.get(AgentRun, run_id)
            if latest and latest.status in {AgentRunStatus.COMPLETED, AgentRunStatus.ERROR, AgentRunStatus.CANCELLED}:
                max_seq = session.query(func.max(RunEvent.seq)).filter(RunEvent.run_id == run_id).scalar()
                if max_seq is None or last_seq >= int(max_seq):
                    break

            await asyncio.sleep(0.25)

    headers = {
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers=headers,
    )


@router.post("/{run_id}/events", status_code=status.HTTP_204_NO_CONTENT)
def append_run_events(
    run_id: UUID,
    payload: RunEventAppend,
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    if not payload.events:
        return

    start_seq, _ = _allocate_event_seqs(session, run_id, len(payload.events))
    seq = start_seq - 1

    for item in payload.events:
        seq += 1
        session.add(
            RunEvent(
                run_id=run_id,
                seq=seq,
                type=item.type,
                payload=item.payload,
            )
        )

    run.updated_at = _utc_now()
    session.add(run)
    session.commit()


@router.post("/{run_id}/status", response_model=RunRead)
def update_run_status(
    run_id: UUID,
    payload: RunStatusUpdate,
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    now = _utc_now()
    if payload.status == AgentRunStatus.RUNNING and run.started_at is None:
        run.started_at = now
    if payload.status in {AgentRunStatus.COMPLETED, AgentRunStatus.ERROR, AgentRunStatus.CANCELLED}:
        run.finished_at = run.finished_at or now
    if payload.total_cost_usd is not None:
        run.total_cost_usd = payload.total_cost_usd
    if payload.error_message is not None:
        run.error_message = payload.error_message
    if payload.sandbox_id is not None:
        run.sandbox_id = payload.sandbox_id
    run.status = payload.status
    run.updated_at = now
    session.add(run)

    if run.workspace_session_id:
        workspace_session = session.get(WorkspaceSession, run.workspace_session_id)
        if workspace_session:
            workspace_session.updated_at = now
            if payload.total_cost_usd is not None:
                workspace_session.total_cost_usd = payload.total_cost_usd
            session.add(workspace_session)

    seq, _ = _allocate_event_seqs(session, run.id, 1)
    session.add(
        RunEvent(
            run_id=run.id,
            seq=seq,
            type="status",
            payload={
                "status": run.status,
                "error_message": run.error_message,
                "total_cost_usd": run.total_cost_usd,
            },
        )
    )
    session.commit()
    session.refresh(run)

    return _to_run_read(run)


@router.post("/{run_id}/start", response_model=RunRead)
def start_run(
    run_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run or run.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    _dispatch_run(run.id)
    session.refresh(run)
    return _to_run_read(run)


@router.post("/{run_id}/assistant/internal", status_code=status.HTTP_204_NO_CONTENT)
def store_assistant_message_internal(
    run_id: UUID,
    payload: RunAssistantMessageWrite,
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
    if not run.workspace_session_id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Run has no workspace session")

    content = payload.content.strip()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Content is required")

    session.add(
        Message(
            session_id=run.workspace_session_id,
            role=MessageRole.ASSISTANT,
            content=content,
        )
    )

    workspace_session = session.get(WorkspaceSession, run.workspace_session_id)
    if workspace_session:
        workspace_session.updated_at = _utc_now()
        session.add(workspace_session)

    session.commit()
