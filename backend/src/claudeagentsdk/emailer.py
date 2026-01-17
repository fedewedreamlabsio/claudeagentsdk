from __future__ import annotations

import base64
import logging
import mimetypes
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

import httpx
from email_validator import EmailNotValidError, validate_email

from .config import get_settings


logger = logging.getLogger(__name__)

RESEND_API_URL = "https://api.resend.com/emails"
MAX_ATTACHMENT_BYTES = 512 * 1024
MAX_BODY_CHARS = 20000


@dataclass
class ScheduleEmailSettings:
    recipients: list[str]
    subject_template: str | None
    send_on_error: bool
    include_output_file: bool

    @property
    def enabled(self) -> bool:
        return bool(self.recipients)


def _normalize_recipients(value: object) -> list[str]:
    if value is None:
        return []
    candidates: list[str] = []
    if isinstance(value, str):
        candidates.extend(entry.strip() for entry in value.split(","))
    elif isinstance(value, Iterable):
        for entry in value:
            if isinstance(entry, str):
                candidates.append(entry.strip())
    recipients: list[str] = []
    seen = set()
    for candidate in candidates:
        if not candidate:
            continue
        try:
            validated = validate_email(candidate, check_deliverability=False)
        except EmailNotValidError:
            continue
        email = validated.normalized
        if email in seen:
            continue
        seen.add(email)
        recipients.append(email)
    return recipients


def parse_schedule_email_settings(metadata: object) -> ScheduleEmailSettings | None:
    if not isinstance(metadata, dict):
        return None
    raw = metadata.get("email")
    if not raw:
        return None
    enabled = True
    subject = None
    send_on_error = False
    include_output_file = True
    recipients: list[str] = []
    if isinstance(raw, dict):
        enabled = raw.get("enabled", True)
        subject = raw.get("subject") or raw.get("subject_template")
        send_on_error = bool(raw.get("send_on_error"))
        include_output_file = bool(raw.get("include_output_file", True))
        recipients = _normalize_recipients(raw.get("recipients") or raw.get("to"))
        if not enabled:
            return None
    else:
        recipients = _normalize_recipients(raw)
        if not recipients:
            return None
    return ScheduleEmailSettings(
        recipients=recipients,
        subject_template=subject.strip() if isinstance(subject, str) and subject.strip() else None,
        send_on_error=send_on_error,
        include_output_file=include_output_file,
    )


def render_subject(template: str | None, context: dict[str, str]) -> str:
    fallback = f"{context.get('workspace', 'Workspace')} - {context.get('schedule', 'Schedule')} - {context.get('status', 'status')}"
    if not template:
        return fallback
    rendered = template
    for key, value in context.items():
        rendered = rendered.replace(f"{{{{{key}}}}}", value)
    rendered = rendered.strip()
    return rendered or fallback


def _truncate_text(text: str) -> str:
    if len(text) <= MAX_BODY_CHARS:
        return text
    return text[:MAX_BODY_CHARS].rstrip() + "\n\n[truncated]"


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


def build_output_attachment(workspace_dir: Path, output_file: object | None) -> tuple[dict | None, str | None]:
    normalized = _normalize_output_file(output_file)
    if not normalized:
        return None, None
    resolved_workspace = workspace_dir.resolve()
    target = (resolved_workspace / normalized).resolve()
    if resolved_workspace not in target.parents and resolved_workspace != target:
        return None, None
    if not target.exists() or not target.is_file():
        return None, f"Output file not found: {normalized}"
    data = target.read_bytes()
    if len(data) > MAX_ATTACHMENT_BYTES:
        return None, f"Output file too large to attach ({normalized})."
    mime_type, _ = mimetypes.guess_type(target.name)
    attachment = {
        "filename": target.name,
        "content": base64.b64encode(data).decode("ascii"),
        "content_type": mime_type or "text/plain",
    }
    return attachment, f"Output file attached: {normalized}"


def build_email_payload(
    *,
    to: list[str],
    subject: str,
    text: str,
    attachments: list[dict] | None = None,
) -> dict:
    payload = {
        "to": to,
        "subject": subject,
        "text": _truncate_text(text),
    }
    if attachments:
        payload["attachments"] = attachments
    return payload


def send_resend_email(payload: dict) -> bool:
    settings = get_settings()
    if not settings.resend_api_key or not settings.resend_from:
        logger.info("Resend not configured; skipping email delivery")
        return False
    data = dict(payload)
    data["from"] = settings.resend_from
    try:
        response = httpx.post(
            RESEND_API_URL,
            json=data,
            headers={"Authorization": f"Bearer {settings.resend_api_key}"},
            timeout=10.0,
        )
        response.raise_for_status()
    except Exception as exc:
        logger.warning("Failed to send email via Resend: %s", exc)
        return False
    return True


def default_subject_context(
    *,
    workspace: str,
    schedule: str,
    status: str,
) -> dict[str, str]:
    now = datetime.now(timezone.utc)
    return {
        "workspace": workspace,
        "schedule": schedule,
        "status": status,
        "date": now.strftime("%Y-%m-%d"),
        "timestamp": now.strftime("%Y-%m-%d %H:%M UTC"),
    }
