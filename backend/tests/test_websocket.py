import os
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import WebSocketDisconnect

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

import app as app_module  # noqa: E402
from claudeagentsdk.db import SessionLocal, init_db  # noqa: E402
from claudeagentsdk.models import User, Workspace  # noqa: E402

pytestmark = pytest.mark.anyio


class FakeWebSocket:
    def __init__(self, token: str) -> None:
        self.query_params = {"token": token}
        self.headers = {}
        self.sent: list[dict] = []
        self.accepted = False

    async def accept(self) -> None:
        self.accepted = True

    async def close(self, code: int | None = None) -> None:
        _ = code

    async def send_json(self, payload: dict) -> None:
        self.sent.append(payload)

    async def receive_json(self) -> dict:
        raise WebSocketDisconnect(code=1000)


class FakeClaudeSDKClient:
    def __init__(self, _options) -> None:
        self.options = _options

    async def connect(self) -> None:
        return None

    async def get_server_info(self) -> dict:
        return {}

    async def disconnect(self) -> None:
        return None


async def test_websocket_sends_ready_event_without_local_variable_errors(monkeypatch, tmp_path):
    init_db()
    with SessionLocal() as session:
        email = f"ws-{uuid4().hex}@example.com"
        user = User(email=email, clerk_user_id=email, hashed_password="")
        session.add(user)
        session.commit()
        session.refresh(user)

        workspace_dir = tmp_path / "workspace"
        workspace_dir.mkdir(parents=True, exist_ok=True)
        workspace = Workspace(
            name="WS Regression",
            description="websocket smoke",
            owner_id=user.id,
            directory_path=str(workspace_dir),
        )
        session.add(workspace)
        session.commit()
        session.refresh(workspace)

        monkeypatch.setattr(app_module, "_authenticate_token", lambda _token, _session: user)
        monkeypatch.setattr(
            app_module,
            "_resolve_workspace_api_key",
            lambda _session, _workspace: ({}, None),
        )
        monkeypatch.setattr(
            app_module,
            "get_workspace_cli_home",
            lambda _workspace: Path(workspace_dir),
        )
        monkeypatch.setattr(app_module, "ClaudeAgentOptions", lambda **kwargs: kwargs)
        monkeypatch.setattr(app_module, "ClaudeSDKClient", FakeClaudeSDKClient)

        websocket = FakeWebSocket(token=f"test-user:{email}")
        await app_module.websocket_endpoint(websocket, workspace.id, session)

        assert websocket.accepted
        assert websocket.sent
        assert websocket.sent[0]["type"] == "ready"
        assert websocket.sent[0]["workspace_id"] == str(workspace.id)
