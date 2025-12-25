import os

import pytest

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from httpx import ASGITransport, AsyncClient  # noqa: E402

from app import app  # noqa: E402


pytestmark = pytest.mark.anyio


async def test_cors_preflight_allows_vercel_frontend():
    transport = ASGITransport(app=app)
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=transport,
            base_url="http://testserver",
            follow_redirects=True,
        ) as client:
            response = await client.options(
                "/api/workspaces",
                headers={
                    "Origin": "https://claudeagentsdk.vercel.app",
                    "Access-Control-Request-Method": "GET",
                    "Access-Control-Request-Headers": "authorization,content-type",
                },
            )

            assert response.status_code == 200, response.text
            assert response.headers.get("access-control-allow-origin") == "https://claudeagentsdk.vercel.app"


async def test_cors_preflight_allows_vercel_preview_frontend():
    transport = ASGITransport(app=app)
    async with app.router.lifespan_context(app):
        async with AsyncClient(
            transport=transport,
            base_url="http://testserver",
            follow_redirects=True,
        ) as client:
            preview_origin = "https://claudeagentsdk-cenf0f85h-fedewedreamlabsios-projects.vercel.app"
            response = await client.options(
                "/api/workspaces",
                headers={
                    "Origin": preview_origin,
                    "Access-Control-Request-Method": "GET",
                    "Access-Control-Request-Headers": "authorization,content-type",
                },
            )

            assert response.status_code == 200, response.text
            assert response.headers.get("access-control-allow-origin") == preview_origin
