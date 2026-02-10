import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")
os.environ.setdefault("RUNNER_TOKEN", "runner-secret")
os.environ.setdefault("CLAUDEAGENTSDK_ADMIN_TOKEN", "admin-secret")

from app import app  # noqa: E402
from claudeagentsdk.db import SessionLocal  # noqa: E402
from claudeagentsdk.models import AgentRun, Workspace, WorkspaceSchedule  # noqa: E402


pytestmark = pytest.mark.anyio


@asynccontextmanager
async def build_client():
    transport = ASGITransport(app=app)
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=transport,
            base_url="http://testserver",
            follow_redirects=True,
        ) as client:
            yield client


def auth_headers(email="schedule@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def _create_workspace(client, headers):
    resp = await client.post(
        "/api/workspaces",
        json={"name": "Schedules WS", "description": "Workspace for schedule tests"},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def _set_workspace_api_key(client, headers, workspace_id):
    resp = await client.post(
        f"/api/workspaces/{workspace_id}/api-key",
        json={"provider": "anthropic", "api_key": "sk-ant-test-1234567890"},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text


async def test_create_and_list_schedules():
    async with build_client() as client:
        headers = auth_headers()
        workspace_id = await _create_workspace(client, headers)

        create_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "Daily summary",
                "prompt_template": "Summarize today's updates.",
                "cron": "0 9 * * *",
                "timezone": "UTC",
            },
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        body = create_resp.json()
        assert body["name"] == "Daily summary"
        assert body["next_run_at"]

        list_resp = await client.get(
            f"/api/workspaces/{workspace_id}/schedules",
            headers=headers,
        )
        assert list_resp.status_code == 200, list_resp.text
        schedules = list_resp.json()
        assert len(schedules) == 1
        assert schedules[0]["name"] == "Daily summary"


async def test_admin_token_can_manage_workspace_schedules_for_other_owner():
    async with build_client() as client:
        first_headers = auth_headers(email="aaa-first@example.com")
        owner_headers = auth_headers(email="zzz-owner@example.com")

        # Ensure the "first user" differs from the workspace owner.
        profile_resp = await client.get("/api/auth/profile", headers=first_headers)
        assert profile_resp.status_code == 200, profile_resp.text

        workspace_id = await _create_workspace(client, owner_headers)

        create_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "Admin-created schedule",
                "prompt_template": "Run as admin-created schedule.",
                "cron": "*/10 * * * *",
                "timezone": "UTC",
            },
            headers={"X-Admin-Token": "admin-secret"},
        )
        assert create_resp.status_code == 201, create_resp.text
        schedule_id = create_resp.json()["id"]

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            workspace = db.get(Workspace, workspace_id)
            assert schedule is not None
            assert workspace is not None
            assert str(schedule.user_id) == str(workspace.owner_id)

        list_resp = await client.get(
            f"/api/workspaces/{workspace_id}/schedules",
            headers={"X-Admin-Token": "admin-secret"},
        )
        assert list_resp.status_code == 200, list_resp.text
        schedule_ids = {item["id"] for item in list_resp.json()}
        assert schedule_id in schedule_ids


async def test_background_delivery_dispatches_without_creating_session(monkeypatch):
    async with build_client() as client:
        headers = auth_headers(email="background@example.com")
        workspace_id = await _create_workspace(client, headers)
        await _set_workspace_api_key(client, headers, workspace_id)

        create_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "Background run",
                "prompt_template": "Do the work in the background.",
                "cron": "*/5 * * * *",
                "timezone": "UTC",
                "metadata": {"delivery_mode": "background"},
            },
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        schedule_id = create_resp.json()["id"]
        assert create_resp.json()["workspace_session_id"] is None

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            schedule.next_run_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            db.add(schedule)
            db.commit()

        from claudeagentsdk.routers import schedules as schedules_router

        monkeypatch.setattr(schedules_router, "dispatch_run", lambda _run_id: None)

        dispatch_resp = await client.post(
            "/api/schedules/dispatch",
            headers={"X-Runner-Token": "runner-secret"},
        )
        assert dispatch_resp.status_code == 200, dispatch_resp.text
        payload = dispatch_resp.json()
        assert payload["dispatched"] >= 1
        assert schedule_id in payload["schedule_ids"]

        with SessionLocal() as db:
            run = db.query(AgentRun).filter(AgentRun.schedule_id == schedule_id).first()
            assert run is not None
            assert run.workspace_session_id is None
            schedule = db.get(WorkspaceSchedule, schedule_id)
            assert schedule is not None
            assert schedule.workspace_session_id is None


async def test_dispatch_due_schedules(monkeypatch):
    async with build_client() as client:
        headers = auth_headers(email="dispatch@example.com")
        workspace_id = await _create_workspace(client, headers)
        await _set_workspace_api_key(client, headers, workspace_id)

        create_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "Quick run",
                "prompt_template": "Run scheduled task.",
                "cron": "*/5 * * * *",
                "timezone": "UTC",
            },
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        schedule_id = create_resp.json()["id"]

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            schedule.next_run_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            db.add(schedule)
            db.commit()

        from claudeagentsdk.routers import schedules as schedules_router

        monkeypatch.setattr(schedules_router, "dispatch_run", lambda _run_id: None)

        dispatch_resp = await client.post(
            "/api/schedules/dispatch",
            headers={"X-Runner-Token": "runner-secret"},
        )
        assert dispatch_resp.status_code == 200, dispatch_resp.text
        payload = dispatch_resp.json()
        assert payload["dispatched"] >= 1
        assert schedule_id in payload["schedule_ids"]

        with SessionLocal() as db:
            run = db.query(AgentRun).filter(AgentRun.schedule_id == schedule_id).first()
            assert run is not None


async def test_dispatch_due_one_shot_schedule_disables_itself(monkeypatch):
    async with build_client() as client:
        headers = auth_headers(email="oneshot@example.com")
        workspace_id = await _create_workspace(client, headers)
        await _set_workspace_api_key(client, headers, workspace_id)

        create_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "One shot",
                "prompt_template": "Run once in the future.",
                "cron": "20 14 7 2 *",
                "timezone": "UTC",
            },
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        schedule_id = create_resp.json()["id"]
        assert create_resp.json()["run_once"] is True

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            schedule.next_run_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            db.add(schedule)
            db.commit()

        from claudeagentsdk.routers import schedules as schedules_router

        monkeypatch.setattr(schedules_router, "dispatch_run", lambda _run_id: None)

        dispatch_resp = await client.post(
            "/api/schedules/dispatch",
            headers={"X-Runner-Token": "runner-secret"},
        )
        assert dispatch_resp.status_code == 200, dispatch_resp.text
        payload = dispatch_resp.json()
        assert payload["dispatched"] >= 1
        assert schedule_id in payload["schedule_ids"]

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            assert schedule is not None
            assert schedule.enabled is False
            assert schedule.next_run_at is None


async def test_schedule_delivery_settings():
    async with build_client() as client:
        headers = auth_headers(email="delivery@example.com")
        workspace_id = await _create_workspace(client, headers)

        session_resp = await client.post(
            "/api/sessions",
            json={"workspace_id": workspace_id, "title": "Live Chat"},
            headers=headers,
        )
        assert session_resp.status_code == 201, session_resp.text
        session_id = session_resp.json()["id"]

        create_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "Inbox + file",
                "prompt_template": "Draft content ideas.",
                "cron": "*/5 * * * *",
                "timezone": "UTC",
                "workspace_session_id": session_id,
                "metadata": {"output_file": "reports/daily.md"},
            },
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        payload = create_resp.json()
        assert payload["workspace_session_id"] == session_id
        assert payload["metadata"]["output_file"] == "reports/daily.md"

        update_resp = await client.patch(
            f"/api/schedules/{payload['id']}",
            json={"workspace_session_id": None, "metadata": None},
            headers=headers,
        )
        assert update_resp.status_code == 200, update_resp.text
        updated = update_resp.json()
        assert updated["workspace_session_id"] is None
        assert updated["metadata"] is None


async def test_dispatch_due_schedules_missing_api_key_marks_error_and_skips_run(monkeypatch):
    async with build_client() as client:
        headers = auth_headers(email="missing-key-dispatch@example.com")
        workspace_id = await _create_workspace(client, headers)

        create_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "Needs BYOK",
                "prompt_template": "Attempt run without workspace key.",
                "cron": "*/5 * * * *",
                "timezone": "UTC",
            },
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        schedule_id = create_resp.json()["id"]

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            schedule.next_run_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            db.add(schedule)
            db.commit()

        from claudeagentsdk.routers import schedules as schedules_router

        monkeypatch.setattr(schedules_router, "dispatch_run", lambda _run_id: None)

        dispatch_resp = await client.post(
            "/api/schedules/dispatch",
            headers={"X-Runner-Token": "runner-secret"},
        )
        assert dispatch_resp.status_code == 200, dispatch_resp.text
        payload = dispatch_resp.json()
        assert payload["dispatched"] == 0
        assert payload["schedule_ids"] == []

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            assert schedule is not None
            assert schedule.last_run_at is not None
            assert schedule.last_status == "error:Workspace API key is required"
            assert schedule.enabled is True
            assert schedule.next_run_at is not None

            run = db.query(AgentRun).filter(AgentRun.schedule_id == schedule_id).first()
            assert run is None


async def test_run_schedule_now_missing_api_key_fails_fast_and_records_status():
    async with build_client() as client:
        headers = auth_headers(email="missing-key-run-now@example.com")
        workspace_id = await _create_workspace(client, headers)

        create_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "One shot without key",
                "prompt_template": "Try run now.",
                "cron": "20 14 7 2 *",
                "timezone": "UTC",
            },
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        schedule_id = create_resp.json()["id"]

        run_resp = await client.post(
            f"/api/schedules/{schedule_id}/run",
            headers=headers,
        )
        assert run_resp.status_code == 409, run_resp.text
        assert run_resp.json()["detail"] == "Workspace API key is required"

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            assert schedule is not None
            assert schedule.last_run_at is not None
            assert schedule.last_status == "error:Workspace API key is required"
            assert schedule.enabled is False
            assert schedule.next_run_at is None

            run = db.query(AgentRun).filter(AgentRun.schedule_id == schedule_id).first()
            assert run is None
