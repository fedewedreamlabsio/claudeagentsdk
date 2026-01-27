import json
import os
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")
os.environ.setdefault("RESEND_API_KEY", "test-resend-key")
os.environ.setdefault("RESEND_FROM", "reports@example.com")

from app import app  # noqa: E402
from claudeagentsdk.db import SessionLocal  # noqa: E402
from claudeagentsdk.internal_auth import require_runner_token  # noqa: E402
from claudeagentsdk.models import AgentRunStatus, Message, MessageRole, User, Workspace, WorkspaceSchedule  # noqa: E402
from claudeagentsdk.run_factory import create_run_record  # noqa: E402

pytestmark = pytest.mark.anyio


@asynccontextmanager
async def build_client(*, override_runner_token: bool = False):
    if override_runner_token:
        app.dependency_overrides[require_runner_token] = lambda: "test-token"
    transport = ASGITransport(app=app)
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=transport,
            base_url="http://testserver",
            follow_redirects=True,
        ) as client:
            yield client
    if override_runner_token:
        app.dependency_overrides.pop(require_runner_token, None)


def auth_headers(email="runs@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def _create_workspace(client, headers, name="Runs Workspace"):
    response = await client.post(
        "/api/workspaces",
        json={"name": name, "description": "Runs tests"},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


async def test_create_run_stores_message_and_session():
    async with build_client() as client:
        headers = auth_headers()
        workspace_id = await _create_workspace(client, headers)

        create_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "Hello runner"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run = create_resp.json()
        assert run["status"] == "queued"
        assert run["workspace_session_id"]

        session_resp = await client.get(
            f"/api/sessions/{run['workspace_session_id']}",
            headers=headers,
        )
        assert session_resp.status_code == 200
        messages = session_resp.json()["messages"]
        assert messages
        assert messages[-1]["role"] == "user"
        assert messages[-1]["content"] == "Hello runner"


async def test_create_run_rejects_invalid_input():
    async with build_client() as client:
        headers = auth_headers("invalid@example.com")
        workspace_id = await _create_workspace(client, headers, name="Invalid Runs")

        empty_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "   "},
            headers=headers,
        )
        assert empty_resp.status_code == 400

        other_workspace = await _create_workspace(client, headers, name="Other Workspace")
        session_resp = await client.post(
            "/api/sessions",
            json={"title": "Session", "workspace_id": other_workspace},
            headers=headers,
        )
        assert session_resp.status_code == 201
        session_id = session_resp.json()["id"]

        mismatch_resp = await client.post(
            "/api/runs",
            json={
                "workspace_id": workspace_id,
                "message": "Hello",
                "workspace_session_id": session_id,
            },
            headers=headers,
        )
        assert mismatch_resp.status_code == 400


async def test_run_env_internal_with_api_key_and_secrets():
    async with build_client(override_runner_token=True) as client:
        headers = auth_headers("env@example.com")
        workspace_id = await _create_workspace(client, headers, name="Env Workspace")

        create_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "Env check"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run_id = create_resp.json()["id"]

        missing_key = await client.get(
            f"/api/runs/{run_id}/env/internal",
        )
        assert missing_key.status_code == 409

        openrouter_key = "sk-" + "or-" + "testkey-1234"
        api_key_resp = await client.post(
            f"/api/workspaces/{workspace_id}/api-key",
            json={"provider": "openrouter", "api_key": openrouter_key},
            headers=headers,
        )
        assert api_key_resp.status_code == 201

        secret_resp = await client.post(
            "/api/mcp-secrets",
            json={"name": "demo-secret", "value": "secret-value"},
            headers=headers,
        )
        assert secret_resp.status_code == 201

        env_resp = await client.get(
            f"/api/runs/{run_id}/env/internal",
        )
        assert env_resp.status_code == 200
        env = env_resp.json()
        assert env["ANTHROPIC_BASE_URL"] == "https://openrouter.ai/api"
        assert env["ANTHROPIC_AUTH_TOKEN"] == openrouter_key
        assert env["ANTHROPIC_API_KEY"] == ""
        secrets = json.loads(env["MCP_SECRETS_JSON"])
        assert secrets["demo-secret"] == "secret-value"


async def test_run_status_updates_and_events_stream():
    async with build_client(override_runner_token=True) as client:
        headers = auth_headers("status@example.com")
        workspace_id = await _create_workspace(client, headers, name="Status Workspace")

        create_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "Status check"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run_id = create_resp.json()["id"]

        events_resp = await client.post(
            f"/api/runs/{run_id}/events",
            json={"events": [{"type": "text", "payload": {"content": "hello"}}]},
        )
        assert events_resp.status_code == 204

        status_resp = await client.post(
            f"/api/runs/{run_id}/status",
            json={"status": "completed", "total_cost_usd": 0.42},
        )
        assert status_resp.status_code == 200, status_resp.text
        assert status_resp.json()["status"] == "completed"
        assert status_resp.json()["total_cost_usd"] == 0.42

        stream_resp = await client.get(
            f"/api/runs/{run_id}/events",
            params={"after": 1},
            headers=headers,
        )
        assert stream_resp.status_code == 200
        assert stream_resp.headers["content-type"].startswith("text/event-stream")


async def test_one_off_run_creates_ephemeral_workspace():
    async with build_client() as client:
        headers = auth_headers("oneoff@example.com")

        create_resp = await client.post(
            "/api/runs/one-off",
            json={"message": "Quick one-off"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run = create_resp.json()
        workspace_id = run["workspace_id"]

        workspace_resp = await client.get(
            f"/api/workspaces/{workspace_id}",
            headers=headers,
        )
        assert workspace_resp.status_code == 200
        workspace = workspace_resp.json()
        assert workspace["is_ephemeral"] is True

        list_resp = await client.get("/api/workspaces", headers=headers)
        assert list_resp.status_code == 200
        listed_ids = {item["id"] for item in list_resp.json()}
        assert workspace_id not in listed_ids

        list_with_ephemeral = await client.get(
            "/api/workspaces",
            params={"include_ephemeral": "true"},
            headers=headers,
        )
        assert list_with_ephemeral.status_code == 200
        listed_with_ephemeral = {item["id"] for item in list_with_ephemeral.json()}
        assert workspace_id in listed_with_ephemeral


async def test_one_off_run_with_files():
    async with build_client() as client:
        headers = auth_headers("oneoff-files@example.com")
        files = [
            ("files", ("hello.txt", b"hello world", "text/plain")),
        ]
        create_resp = await client.post(
            "/api/runs/one-off/files",
            data={"message": "Process the file"},
            files=files,
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run = create_resp.json()
        workspace_id = run["workspace_id"]

        files_resp = await client.get(
            f"/api/workspaces/{workspace_id}/files",
            headers=headers,
        )
        assert files_resp.status_code == 200
        returned_files = files_resp.json()
        assert returned_files
        assert returned_files[0]["filename"] == "hello.txt"


async def test_schedule_email_delivery(monkeypatch):
    async with build_client(override_runner_token=True) as client:
        headers = auth_headers("notify@example.com")
        workspace_id = await _create_workspace(client, headers, name="Notify Workspace")

        schedule_resp = await client.post(
            f"/api/workspaces/{workspace_id}/schedules",
            json={
                "name": "Daily brief",
                "prompt_template": "Summarize updates.",
                "cron": "0 9 * * *",
                "timezone": "UTC",
                "metadata": {
                    "email": {
                        "recipients": ["ops@example.com"],
                        "subject": "Briefing {{schedule}}",
                    }
                },
            },
            headers=headers,
        )
        assert schedule_resp.status_code == 201, schedule_resp.text
        schedule_id = schedule_resp.json()["id"]

        with SessionLocal() as db:
            schedule = db.get(WorkspaceSchedule, schedule_id)
            run, workspace_session = create_run_record(
                session=db,
                workspace=schedule.workspace,
                user_id=schedule.user_id,
                message="Scheduled prompt",
                schedule_id=schedule.id,
                session_title=f"Schedule: {schedule.name}",
            )
            run_id = run.id
            db.add(
                Message(
                    session_id=workspace_session.id,
                    role=MessageRole.ASSISTANT,
                    content="Daily report content.",
                )
            )
            db.commit()

        sent_payloads = []

        def fake_send(payload):
            sent_payloads.append(payload)
            return True

        from claudeagentsdk.routers import runs as runs_router

        monkeypatch.setattr(runs_router, "send_resend_email", fake_send)

        status_resp = await client.post(
            f"/api/runs/{run_id}/status",
            json={"status": "completed"},
        )
        assert status_resp.status_code == 200, status_resp.text
        assert sent_payloads
        payload = sent_payloads[0]
        assert payload["to"] == ["ops@example.com"]
        assert "Briefing" in payload["subject"]
        assert "Daily report content." in payload["text"]


async def test_sandbox_reuse_across_workspace_sessions():
    async with build_client() as client:
        headers = auth_headers("reuse@example.com")
        workspace_id = await _create_workspace(client, headers, name="Reuse Workspace")

        with SessionLocal() as db:
            user = db.query(User).filter(User.email == "reuse@example.com").first()
            workspace = db.get(Workspace, workspace_id)
            run, _ = create_run_record(
                session=db,
                workspace=workspace,
                user_id=user.id,
                message="Initial run",
                session_title="Session 1",
            )
            run.sandbox_id = "sandbox-123"
            run.status = AgentRunStatus.COMPLETED
            db.add(run)
            db.commit()

        create_resp = await client.post(
            "/api/runs",
            json={"workspace_id": workspace_id, "message": "Follow-up run"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        run_payload = create_resp.json()
        assert run_payload["sandbox_id"] == "sandbox-123"
