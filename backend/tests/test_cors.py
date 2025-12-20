import os

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from fastapi.testclient import TestClient  # noqa: E402

from app import app  # noqa: E402


def test_cors_preflight_allows_vercel_frontend():
    with TestClient(app) as client:
        response = client.options(
            "/api/workspaces",
            headers={
                "Origin": "https://claudeagentsdk.vercel.app",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )

        assert response.status_code == 200, response.text
        assert response.headers.get("access-control-allow-origin") == "https://claudeagentsdk.vercel.app"
