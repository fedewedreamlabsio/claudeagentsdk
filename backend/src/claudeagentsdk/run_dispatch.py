from __future__ import annotations

import logging
from uuid import UUID

import httpx

from .config import get_settings


logger = logging.getLogger(__name__)


def dispatch_run(run_id: UUID) -> None:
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
