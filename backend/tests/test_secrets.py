import os
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_app.db")
os.environ.setdefault("JWT_SECRET_KEY", "super-secret")
os.environ.setdefault("FERNET_KEY", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
os.environ.setdefault("CLERK_TEST_MODE", "true")

from app import app  # noqa: E402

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


def auth_headers(email="secrets@example.com"):
    return {"Authorization": f"Bearer test-user:{email}"}


async def test_mcp_secrets_crud_and_slugify():
    async with build_client() as client:
        headers = auth_headers()

        list_resp = await client.get("/api/mcp-secrets", headers=headers)
        assert list_resp.status_code == 200
        assert list_resp.json() == []

        create_resp = await client.post(
            "/api/mcp-secrets",
            json={"name": "My API Key", "value": "supersecretvalue"},
            headers=headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        body = create_resp.json()
        assert body["name"] == "my-api-key"
        assert body["placeholder"] == "${secret:my-api-key}"
        assert body["env_key"] == "MY_API_KEY"
        assert body["last_four"] == "alue"

        update_resp = await client.post(
            "/api/mcp-secrets",
            json={"name": "My API Key", "value": "updated-secret"},
            headers=headers,
        )
        assert update_resp.status_code == 201, update_resp.text
        assert update_resp.json()["last_four"] == "cret"

        list_after = await client.get("/api/mcp-secrets", headers=headers)
        assert list_after.status_code == 200
        assert len(list_after.json()) == 1

        secret_id = list_after.json()[0]["id"]
        delete_resp = await client.delete(
            f"/api/mcp-secrets/{secret_id}",
            headers=headers,
        )
        assert delete_resp.status_code == 204

        list_empty = await client.get("/api/mcp-secrets", headers=headers)
        assert list_empty.status_code == 200
        assert list_empty.json() == []
