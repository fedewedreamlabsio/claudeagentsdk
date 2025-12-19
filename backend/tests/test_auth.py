import os
import pathlib

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")

from fastapi.testclient import TestClient  # noqa: E402

from app import app  # noqa: E402


def setup_module(module):  # noqa: D401
    """Ensure a clean database before running tests."""
    db_path = pathlib.Path("test_app.db")
    if db_path.exists():
        db_path.unlink()


def get_client():
    return TestClient(app)


def authenticate(client, email="tester@example.com", password="password123"):
    register_response = client.post(
        "/api/auth/register",
        json={"email": email, "password": password},
    )
    assert register_response.status_code in {201, 400}, register_response.text
    response = client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert response.status_code == 200, response.text
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_register_and_login_flow():
    with get_client() as client:
        response = client.post(
            "/api/auth/register",
            json={"email": "tester@example.com", "password": "password123"},
        )
        assert response.status_code == 201, response.text
        assert response.json()["email"] == "tester@example.com"

        response = client.post(
            "/api/auth/login",
            json={"email": "tester@example.com", "password": "password123"},
        )
        assert response.status_code == 200, response.text
        token = response.json()["access_token"]
        assert token

        headers = {"Authorization": f"Bearer {token}"}

        # Create a workspace for this user
        ws_response = client.post(
            "/api/workspaces",
            json={"name": "Test Workspace", "description": "Auth flow workspace"},
            headers=headers,
        )
        assert ws_response.status_code == 201, ws_response.text
        workspace_id = ws_response.json()["id"]

        # Create a session attached to that workspace
        response = client.post(
            "/api/sessions",
            json={"title": "Test Session", "workspace_id": workspace_id},
            headers=headers,
        )
        assert response.status_code == 201, response.text
        session_id = response.json()["id"]

        response = client.get("/api/sessions", headers=headers)
        assert response.status_code == 200
        assert any(row["id"] == session_id for row in response.json())

        # Legacy file tree endpoint should still be accessible
        response = client.get("/api/files/tree", headers=headers)
        assert response.status_code == 200
        tree = response.json()
        assert tree["is_dir"] is True


def test_requires_authentication():
    with get_client() as client:
        response = client.get("/api/sessions")
        assert response.status_code == 401

        try:
            client.websocket_connect("/ws/00000000-0000-0000-0000-000000000000")
        except RuntimeError as exc:  # starlette converts HTTP errors to runtime errors for websocket
            assert "401" in str(exc) or "403" in str(exc)


def test_duplicate_registration_rejected():
    with get_client() as client:
        first = client.post(
            "/api/auth/register",
            json={"email": "duplicate@example.com", "password": "password123"},
        )
        assert first.status_code == 201, first.text

        duplicate = client.post(
            "/api/auth/register",
            json={"email": "duplicate@example.com", "password": "password123"},
        )
        assert duplicate.status_code == 400
        assert duplicate.json()["detail"] == "Email already registered"


def test_login_rejects_invalid_credentials():
    with get_client() as client:
        authenticate(client, email="invalid@example.com")

        response = client.post(
            "/api/auth/login",
            json={"email": "invalid@example.com", "password": "wrong-password"},
        )
        assert response.status_code == 401
        assert response.json()["detail"] == "Incorrect email or password"


def test_file_content_prevents_escape():
    with get_client() as client:
        headers = authenticate(client, email="files@example.com")

        response = client.get(
            "/api/files/content",
            params={"path": "../../etc/passwd"},
            headers=headers,
        )
        assert response.status_code == 400
        assert response.json()["detail"] == "Invalid path"
