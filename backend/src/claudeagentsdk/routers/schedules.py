from __future__ import annotations

import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import List
from uuid import UUID

from croniter import croniter
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ..config import get_settings
from ..db import get_session
from ..dependencies import get_current_user_or_admin
from ..internal_auth import require_runner_token, verify_admin_token
from ..models import Workspace, WorkspaceAPIKey, WorkspaceSchedule, WorkspaceSession
from ..run_dispatch import dispatch_run
from ..run_factory import create_run_record
from ..schemas import (
    ScheduleDispatchResponse,
    WorkspaceScheduleCreate,
    WorkspaceScheduleRead,
    WorkspaceScheduleUpdate,
)


router = APIRouter(prefix="/api", tags=["schedules"])

logger = logging.getLogger(__name__)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _resolve_timezone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid timezone") from exc


def _compute_next_run(cron_expr: str, tz_name: str, base_time: datetime | None = None) -> datetime:
    base = base_time or _utc_now()
    tz = _resolve_timezone(tz_name)
    localized = base.astimezone(tz)
    try:
        iterator = croniter(cron_expr, localized)
        next_local = iterator.get_next(datetime)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid cron expression") from exc
    if next_local.tzinfo is None:
        next_local = next_local.replace(tzinfo=tz)
    return next_local.astimezone(timezone.utc)


def _is_fixed_numeric(token: str, minimum: int, maximum: int) -> bool:
    if not token.isdigit():
        return False
    value = int(token)
    return minimum <= value <= maximum


def _infer_run_once_from_cron(cron_expr: str) -> bool:
    parts = cron_expr.split()
    if len(parts) != 5:
        return False

    minute, hour, day, month, weekday = parts
    return (
        _is_fixed_numeric(minute, 0, 59)
        and _is_fixed_numeric(hour, 0, 23)
        and _is_fixed_numeric(day, 1, 31)
        and _is_fixed_numeric(month, 1, 12)
        and weekday in {"*", "?"}
    )


def _normalize_schedule_metadata(metadata: object | None, cron_expr: str) -> dict | None:
    if metadata is None:
        normalized: dict = {}
    elif isinstance(metadata, dict):
        normalized = dict(metadata)
    else:
        return None

    if "run_once" not in normalized and _infer_run_once_from_cron(cron_expr):
        normalized["run_once"] = True

    delivery_mode = normalized.get("delivery_mode")
    if delivery_mode is not None:
        normalized_delivery = str(delivery_mode).strip().lower()
        if normalized_delivery in {"chat", "background"}:
            normalized["delivery_mode"] = normalized_delivery
        else:
            normalized.pop("delivery_mode", None)

    return normalized or None


def _schedule_runs_once(schedule: WorkspaceSchedule) -> bool:
    metadata = schedule.metadata_json if isinstance(schedule.metadata_json, dict) else {}
    run_once = metadata.get("run_once")
    if run_once is None:
        return _infer_run_once_from_cron(schedule.cron)
    return bool(run_once)


def _schedule_delivery_mode(schedule: WorkspaceSchedule) -> str:
    metadata = schedule.metadata_json if isinstance(schedule.metadata_json, dict) else {}
    delivery_mode = str(metadata.get("delivery_mode") or "").strip().lower()
    if delivery_mode == "background":
        return "background"
    return "chat"


def _record_schedule_failure(
    session: Session,
    schedule: WorkspaceSchedule,
    *,
    detail: object,
    now: datetime,
) -> None:
    detail_text = str(detail).strip() or "Schedule dispatch failed"
    schedule.last_run_at = now
    schedule.last_status = f"error:{detail_text}"
    if _schedule_runs_once(schedule):
        schedule.enabled = False
        schedule.next_run_at = None
    elif schedule.enabled:
        schedule.next_run_at = _compute_next_run(schedule.cron, schedule.timezone, now)
    session.add(schedule)


def _ensure_workspace_api_key_if_required(session: Session, workspace_id: UUID) -> None:
    if not get_settings().require_byok:
        return
    api_key_entry = (
        session.query(WorkspaceAPIKey)
        .filter(WorkspaceAPIKey.workspace_id == workspace_id)
        .first()
    )
    if api_key_entry is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Workspace API key is required",
        )


def _normalize_output_file(value: object | None) -> str | None:
    if not value:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    if raw.startswith(("/", "~")):
        return None
    if ".." in Path(raw).parts:
        return None
    return raw


def _compose_schedule_message(schedule: WorkspaceSchedule) -> str:
    message = schedule.prompt_template
    metadata = schedule.metadata_json if isinstance(schedule.metadata_json, dict) else {}
    output_file = _normalize_output_file(metadata.get("output_file"))
    if output_file:
        message = (
            f"{message}\n\n"
            f"Write the final output to `{output_file}` in the workspace. "
            "Use Markdown with clear sections."
        )
    return message


def _resolve_workspace_session(
    session: Session,
    workspace_id: UUID,
    user_id: UUID,
    workspace_session_id: UUID | None,
) -> WorkspaceSession | None:
    if not workspace_session_id:
        return None
    workspace_session = session.get(WorkspaceSession, workspace_session_id)
    if not workspace_session or workspace_session.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    if workspace_session.workspace_id and workspace_session.workspace_id != workspace_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Session workspace mismatch")
    if workspace_session.workspace_id is None:
        workspace_session.workspace_id = workspace_id
        session.add(workspace_session)
    return workspace_session


def _to_schedule_read(schedule: WorkspaceSchedule) -> WorkspaceScheduleRead:
    return WorkspaceScheduleRead(
        id=schedule.id,
        workspace_id=schedule.workspace_id,
        user_id=schedule.user_id,
        name=schedule.name,
        prompt_template=schedule.prompt_template,
        cron=schedule.cron,
        timezone=schedule.timezone,
        enabled=schedule.enabled,
        next_run_at=schedule.next_run_at,
        last_run_at=schedule.last_run_at,
        last_status=schedule.last_status,
        model_override=schedule.model_override,
        thinking_budget_override=schedule.thinking_budget_override,
        run_once=_schedule_runs_once(schedule),
        workspace_session_id=schedule.workspace_session_id,
        metadata=schedule.metadata_json,
        created_at=schedule.created_at,
        updated_at=schedule.updated_at,
    )


def _is_admin_request(admin_token: str | None) -> bool:
    return bool(admin_token)


@router.get("/workspaces/{workspace_id}/schedules", response_model=List[WorkspaceScheduleRead])
def list_schedules(
    workspace_id: UUID,
    current_user=Depends(get_current_user_or_admin),
    admin_token: str | None = Depends(verify_admin_token),
    session: Session = Depends(get_session),
):
    is_admin = _is_admin_request(admin_token)
    workspace = session.get(Workspace, workspace_id)
    if not workspace or (not is_admin and workspace.owner_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    query = session.query(WorkspaceSchedule).filter(WorkspaceSchedule.workspace_id == workspace_id)
    if not is_admin:
        query = query.filter(WorkspaceSchedule.user_id == current_user.id)
    schedules = query.order_by(WorkspaceSchedule.created_at.desc()).all()
    return [_to_schedule_read(schedule) for schedule in schedules]


@router.post("/workspaces/{workspace_id}/schedules", response_model=WorkspaceScheduleRead, status_code=status.HTTP_201_CREATED)
def create_schedule(
    workspace_id: UUID,
    payload: WorkspaceScheduleCreate,
    current_user=Depends(get_current_user_or_admin),
    admin_token: str | None = Depends(verify_admin_token),
    session: Session = Depends(get_session),
):
    is_admin = _is_admin_request(admin_token)
    workspace = session.get(Workspace, workspace_id)
    if not workspace or (not is_admin and workspace.owner_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")
    schedule_user_id = workspace.owner_id if is_admin else current_user.id

    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Schedule name is required")
    cron_expr = payload.cron.strip()
    if not cron_expr:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cron expression is required")

    timezone_name = (payload.timezone or "UTC").strip()
    if not timezone_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Timezone is required")

    metadata_json = _normalize_schedule_metadata(payload.metadata, cron_expr)
    next_run = _compute_next_run(cron_expr, timezone_name)
    enabled = payload.enabled if payload.enabled is not None else True
    if not enabled:
        next_run = None

    delivery_mode = str((metadata_json or {}).get("delivery_mode") or "").strip().lower()
    target_workspace_session_id = payload.workspace_session_id if delivery_mode != "background" else None

    if target_workspace_session_id:
        _resolve_workspace_session(session, workspace_id, schedule_user_id, target_workspace_session_id)

    schedule = WorkspaceSchedule(
        workspace_id=workspace_id,
        user_id=schedule_user_id,
        name=name,
        prompt_template=payload.prompt_template,
        cron=cron_expr,
        timezone=timezone_name,
        enabled=enabled,
        next_run_at=next_run,
        model_override=payload.model_override,
        thinking_budget_override=payload.thinking_budget_override,
        workspace_session_id=target_workspace_session_id,
        metadata_json=metadata_json,
    )
    session.add(schedule)
    session.commit()
    session.refresh(schedule)
    return _to_schedule_read(schedule)


@router.patch("/schedules/{schedule_id}", response_model=WorkspaceScheduleRead)
def update_schedule(
    schedule_id: UUID,
    payload: WorkspaceScheduleUpdate,
    current_user=Depends(get_current_user_or_admin),
    admin_token: str | None = Depends(verify_admin_token),
    session: Session = Depends(get_session),
):
    is_admin = _is_admin_request(admin_token)
    schedule = session.get(WorkspaceSchedule, schedule_id)
    if not schedule or (not is_admin and schedule.user_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Schedule not found")

    fields = payload.model_fields_set
    if "name" in fields and payload.name is not None:
        name = payload.name.strip()
        if not name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Schedule name is required")
        schedule.name = name
    if "prompt_template" in fields and payload.prompt_template is not None:
        schedule.prompt_template = payload.prompt_template
    if "cron" in fields and payload.cron is not None:
        cron_expr = payload.cron.strip()
        if not cron_expr:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cron expression is required")
        schedule.cron = cron_expr
    if "timezone" in fields and payload.timezone is not None:
        timezone_name = payload.timezone.strip()
        if not timezone_name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Timezone is required")
        schedule.timezone = timezone_name
    if "enabled" in fields and payload.enabled is not None:
        schedule.enabled = payload.enabled
    if "model_override" in fields:
        schedule.model_override = payload.model_override
    if "thinking_budget_override" in fields:
        schedule.thinking_budget_override = payload.thinking_budget_override
    if "metadata" in fields:
        schedule.metadata_json = payload.metadata if isinstance(payload.metadata, dict) else None
    if "workspace_session_id" in fields:
        if payload.workspace_session_id:
            _resolve_workspace_session(
                session,
                schedule.workspace_id,
                schedule.user_id,
                payload.workspace_session_id,
            )
        schedule.workspace_session_id = payload.workspace_session_id

    schedule.metadata_json = _normalize_schedule_metadata(schedule.metadata_json, schedule.cron)
    if _schedule_delivery_mode(schedule) == "background":
        schedule.workspace_session_id = None

    if schedule.enabled:
        schedule.next_run_at = _compute_next_run(schedule.cron, schedule.timezone)
    else:
        schedule.next_run_at = None

    session.add(schedule)
    session.commit()
    session.refresh(schedule)
    return _to_schedule_read(schedule)


@router.delete("/schedules/{schedule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_schedule(
    schedule_id: UUID,
    current_user=Depends(get_current_user_or_admin),
    admin_token: str | None = Depends(verify_admin_token),
    session: Session = Depends(get_session),
):
    is_admin = _is_admin_request(admin_token)
    schedule = session.get(WorkspaceSchedule, schedule_id)
    if not schedule or (not is_admin and schedule.user_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Schedule not found")

    session.delete(schedule)
    session.commit()


@router.post("/schedules/{schedule_id}/run", response_model=ScheduleDispatchResponse)
def run_schedule_now(
    schedule_id: UUID,
    background_tasks: BackgroundTasks,
    current_user=Depends(get_current_user_or_admin),
    admin_token: str | None = Depends(verify_admin_token),
    session: Session = Depends(get_session),
):
    is_admin = _is_admin_request(admin_token)
    schedule = session.get(WorkspaceSchedule, schedule_id)
    if not schedule or (not is_admin and schedule.user_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Schedule not found")

    workspace = session.get(Workspace, schedule.workspace_id)
    if not workspace or (not is_admin and workspace.owner_id != current_user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    now = _utc_now()
    delivery_mode = _schedule_delivery_mode(schedule)
    create_session_if_missing = delivery_mode != "background"
    target_session_id = schedule.workspace_session_id if delivery_mode != "background" else None
    try:
        _ensure_workspace_api_key_if_required(session, schedule.workspace_id)
        run, workspace_session = create_run_record(
            session,
            workspace=workspace,
            user_id=schedule.user_id,
            message=_compose_schedule_message(schedule),
            workspace_session_id=target_session_id,
            schedule_id=schedule.id,
            session_title=f"Schedule: {schedule.name}",
            create_session_if_missing=create_session_if_missing,
        )
    except HTTPException as exc:
        _record_schedule_failure(session, schedule, detail=exc.detail, now=now)
        session.commit()
        raise

    if create_session_if_missing and not schedule.workspace_session_id and workspace_session:
        schedule.workspace_session_id = workspace_session.id

    schedule.last_run_at = now
    schedule.last_status = run.status
    if _schedule_runs_once(schedule):
        schedule.enabled = False
        schedule.next_run_at = None
    elif schedule.enabled:
        schedule.next_run_at = _compute_next_run(schedule.cron, schedule.timezone)
    session.add(schedule)
    session.commit()

    background_tasks.add_task(dispatch_run, run.id)
    return ScheduleDispatchResponse(dispatched=1, schedule_ids=[schedule.id])


@router.post("/schedules/dispatch", response_model=ScheduleDispatchResponse)
def dispatch_due_schedules(
    background_tasks: BackgroundTasks,
    limit: int = Query(25, ge=1, le=200),
    _: str = Depends(require_runner_token),
    session: Session = Depends(get_session),
):
    now = _utc_now()
    schedules = (
        session.query(WorkspaceSchedule)
        .filter(
            WorkspaceSchedule.enabled.is_(True),
            WorkspaceSchedule.next_run_at.isnot(None),
            WorkspaceSchedule.next_run_at <= now,
        )
        .order_by(WorkspaceSchedule.next_run_at.asc())
        .limit(limit)
        .all()
    )

    dispatched: list[UUID] = []
    for schedule in schedules:
        workspace = session.get(Workspace, schedule.workspace_id)
        if not workspace:
            continue

        delivery_mode = _schedule_delivery_mode(schedule)
        create_session_if_missing = delivery_mode != "background"
        target_session_id = schedule.workspace_session_id if delivery_mode != "background" else None
        try:
            _ensure_workspace_api_key_if_required(session, schedule.workspace_id)
            run, workspace_session = create_run_record(
                session,
                workspace=workspace,
                user_id=schedule.user_id,
                message=_compose_schedule_message(schedule),
                workspace_session_id=target_session_id,
                schedule_id=schedule.id,
                session_title=f"Schedule: {schedule.name}",
                create_session_if_missing=create_session_if_missing,
            )
        except HTTPException as exc:
            _record_schedule_failure(session, schedule, detail=exc.detail, now=now)
            session.commit()
            continue

        if create_session_if_missing and not schedule.workspace_session_id and workspace_session:
            schedule.workspace_session_id = workspace_session.id

        schedule.last_run_at = now
        schedule.last_status = run.status
        if _schedule_runs_once(schedule):
            schedule.enabled = False
            schedule.next_run_at = None
        else:
            schedule.next_run_at = _compute_next_run(schedule.cron, schedule.timezone, now)
        session.add(schedule)
        session.commit()

        background_tasks.add_task(dispatch_run, run.id)
        dispatched.append(schedule.id)

    return ScheduleDispatchResponse(dispatched=len(dispatched), schedule_ids=dispatched)
