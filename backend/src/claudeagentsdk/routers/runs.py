import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import AsyncGenerator
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..config import get_settings
from ..crypto import decrypt_secret
from ..db import get_session
from ..dependencies import get_current_user
from ..internal_auth import require_runner_token
from ..api_keys import build_provider_env
from ..emailer import (
    build_email_payload,
    build_output_attachment,
    default_subject_context,
    parse_schedule_email_settings,
    render_subject,
    send_resend_email,
)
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
    WorkspaceFile,
    WorkspaceSchedule,
    WorkspaceSession,
)
from ..schemas import RunAssistantMessageWrite, RunCreate, RunEventAppend, RunOneOffCreate, RunRead, RunStatusUpdate
from ..run_dispatch import dispatch_run
from ..run_factory import create_run_record
from ..secrets import build_secret_env_key, load_user_secrets
from ..workspace_ops import cleanup_expired_workspaces, create_workspace_record, sanitize_filename


router = APIRouter(prefix="/api/runs", tags=["runs"])

logger = logging.getLogger(__name__)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _build_schedule_email_payload(
    session: Session,
    run: AgentRun,
    status_value: str,
) -> dict | None:
    if not run.schedule_id:
        return None
    schedule = session.get(WorkspaceSchedule, run.schedule_id)
    if not schedule:
        return None
    email_settings = parse_schedule_email_settings(schedule.metadata_json)
    if not email_settings:
        return None
    if status_value != AgentRunStatus.COMPLETED.value and not email_settings.send_on_error:
        return None

    workspace = session.get(Workspace, run.workspace_id)
    if not workspace:
        return None

    recipients = list(email_settings.recipients)
    if not recipients:
        user = session.get(User, schedule.user_id)
        if user and user.email:
            recipients = [user.email]
    if not recipients:
        return None

    assistant_text = None
    if run.workspace_session_id:
        assistant_message = (
            session.query(Message)
            .filter(
                Message.session_id == run.workspace_session_id,
                Message.role == MessageRole.ASSISTANT,
            )
            .order_by(Message.created_at.desc())
            .first()
        )
        if assistant_message:
            assistant_text = assistant_message.content

    body_lines = [
        f"Workspace: {workspace.name}",
        f"Schedule: {schedule.name}",
        f"Status: {status_value}",
    ]
    if run.error_message:
        body_lines.append(f"Error: {run.error_message}")
    body_lines.append("")
    if assistant_text:
        body_lines.append(assistant_text)
    else:
        body_lines.append("No assistant output was captured for this run.")

    attachments: list[dict] = []
    notes: list[str] = []
    metadata = schedule.metadata_json if isinstance(schedule.metadata_json, dict) else {}
    if email_settings.include_output_file:
        attachment, note = build_output_attachment(
            Path(workspace.directory_path),
            metadata.get("output_file"),
        )
        if attachment:
            attachments.append(attachment)
        if note:
            notes.append(note)
    if notes:
        body_lines.append("")
        body_lines.extend(notes)

    subject_context = default_subject_context(
        workspace=workspace.name,
        schedule=schedule.name,
        status=status_value,
    )
    subject = render_subject(email_settings.subject_template, subject_context)
    body = "\n".join(body_lines).strip()
    return build_email_payload(
        to=recipients,
        subject=subject,
        text=body,
        attachments=attachments,
    )


def _to_run_read(run: AgentRun) -> RunRead:
    return RunRead(
        id=run.id,
        workspace_id=run.workspace_id,
        user_id=run.user_id,
        workspace_session_id=run.workspace_session_id,
        schedule_id=getattr(run, "schedule_id", None),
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

    run, _ = create_run_record(
        session,
        workspace=workspace,
        user_id=current_user.id,
        message=message,
        workspace_session_id=payload.workspace_session_id,
        schedule_id=None,
        session_title=f"Session in {workspace.name}",
    )

    background_tasks.add_task(dispatch_run, run.id)
    return _to_run_read(run)


@router.post("/one-off", response_model=RunRead, status_code=status.HTTP_201_CREATED)
def create_one_off_run(
    payload: RunOneOffCreate,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message is required")

    cleanup_expired_workspaces(session)
    settings = get_settings()

    ttl_hours = payload.ttl_hours if payload.ttl_hours is not None else settings.ephemeral_ttl_hours
    if ttl_hours <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="ttl_hours must be positive")

    workspace_name = (payload.workspace_name or "").strip()
    if not workspace_name:
        workspace_name = f"One-off {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')}"

    workspace = create_workspace_record(
        session,
        owner_id=current_user.id,
        name=workspace_name,
        description=payload.workspace_description,
        is_ephemeral=True,
        ttl_hours=ttl_hours,
    )

    run, _ = create_run_record(
        session,
        workspace=workspace,
        user_id=current_user.id,
        message=message,
        workspace_session_id=None,
        schedule_id=None,
        session_title=f"One-off: {workspace_name}",
    )

    background_tasks.add_task(dispatch_run, run.id)
    return _to_run_read(run)


@router.post("/one-off/files", response_model=RunRead, status_code=status.HTTP_201_CREATED)
async def create_one_off_run_with_files(
    message: str = Form(...),
    files: list[UploadFile] = File(...),
    ttl_hours: int | None = Form(None),
    workspace_name: str | None = Form(None),
    workspace_description: str | None = Form(None),
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    text = message.strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message is required")
    if not files:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="At least one file is required")

    cleanup_expired_workspaces(session)
    settings = get_settings()

    effective_ttl = ttl_hours if ttl_hours is not None else settings.ephemeral_ttl_hours
    if effective_ttl <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="ttl_hours must be positive")

    name = (workspace_name or "").strip()
    if not name:
        name = f"One-off {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')}"

    workspace = create_workspace_record(
        session,
        owner_id=current_user.id,
        name=name,
        description=workspace_description,
        is_ephemeral=True,
        ttl_hours=effective_ttl,
    )

    max_bytes = settings.snapshot_max_mb * 1024 * 1024
    workspace_dir = Path(workspace.directory_path)
    for upload in files:
        safe_filename = sanitize_filename(upload.filename)
        if not safe_filename:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid filename")
        content = await upload.read()
        if len(content) > max_bytes:
            raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="File too large")
        file_path = workspace_dir / safe_filename
        with file_path.open("wb") as buffer:
            buffer.write(content)

        session.add(
            WorkspaceFile(
                workspace_id=workspace.id,
                filename=safe_filename,
                original_filename=upload.filename,
                file_size=len(content),
                mime_type=upload.content_type,
                uploaded_by=current_user.id,
            )
        )
    session.commit()

    run, _ = create_run_record(
        session,
        workspace=workspace,
        user_id=current_user.id,
        message=text,
        workspace_session_id=None,
        schedule_id=None,
        session_title=f"One-off: {name}",
    )

    background_tasks.add_task(dispatch_run, run.id)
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


@router.get("/{run_id}/internal", response_model=RunRead, include_in_schema=False)
def get_run_internal(
    run_id: UUID,
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
    return _to_run_read(run)


@router.get("/{run_id}/env/internal", include_in_schema=False)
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


@router.post("/{run_id}/events", status_code=status.HTTP_204_NO_CONTENT, include_in_schema=False)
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


@router.post("/{run_id}/status", response_model=RunRead, include_in_schema=False)
def update_run_status(
    run_id: UUID,
    payload: RunStatusUpdate,
    background_tasks: BackgroundTasks,
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    run = session.get(AgentRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")

    terminal_statuses = {AgentRunStatus.COMPLETED, AgentRunStatus.ERROR, AgentRunStatus.CANCELLED}
    was_finished = run.finished_at is not None
    now = _utc_now()
    if payload.status == AgentRunStatus.RUNNING and run.started_at is None:
        run.started_at = now
    if payload.status in terminal_statuses:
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

    status_value = payload.status.value if hasattr(payload.status, "value") else str(payload.status)
    email_payload = None
    if payload.status in terminal_statuses and not was_finished:
        email_payload = _build_schedule_email_payload(session, run, status_value)

    if run.workspace_session_id:
        workspace_session = session.get(WorkspaceSession, run.workspace_session_id)
        if workspace_session:
            workspace_session.updated_at = now
            if payload.total_cost_usd is not None:
                workspace_session.total_cost_usd = payload.total_cost_usd
            session.add(workspace_session)

    if payload.status in terminal_statuses:
        workspace = session.get(Workspace, run.workspace_id)
        if workspace and workspace.is_ephemeral and workspace.expires_at is None:
            ttl_hours = workspace.ephemeral_ttl_hours or get_settings().ephemeral_ttl_hours
            workspace.expires_at = now + timedelta(hours=ttl_hours)
            session.add(workspace)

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

    if email_payload:
        background_tasks.add_task(send_resend_email, email_payload)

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


@router.post("/{run_id}/assistant/internal", status_code=status.HTTP_204_NO_CONTENT, include_in_schema=False)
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
