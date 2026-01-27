# Backend API

## Overview
This backend exposes a stable "agent engine" API that multiple frontends can consume. It supports:
- Workspace mode (persistent workspaces, sessions, plugins, schedules).
- One-off mode (ephemeral runs with file upload; spec forthcoming).

OpenAPI is served by FastAPI at:
- `GET /openapi.json`
- `GET /docs` (Swagger UI)

## Base URLs
- Production: `https://<backend-host>`
- Local: `http://localhost:8000`

## Authentication
All public endpoints require `Authorization: Bearer <token>`.

Default auth provider is Clerk:
- Backend verifies the Clerk session token.
- The backend maps the Clerk `sub` to its internal `User` record.

Example header:
```
Authorization: Bearer <clerk_session_token>
```

For local/dev, `CLERK_TEST_MODE=true` accepts a test token format:
- `Authorization: Bearer test-user:<user_id>:<email>`

## Versioning
Current API paths are rooted at `/api`. A `/api/v1` prefix is planned when the contract is frozen.

## Public Endpoints (Auth Required)

### Auth
- `GET /api/auth/profile`
- `GET /api/auth/api-key`
- `POST /api/auth/api-key`
- `DELETE /api/auth/api-key`

### Workspaces
- `GET /api/workspaces` (optional `include_ephemeral=true`)
- `POST /api/workspaces`
- `GET /api/workspaces/{workspace_id}`
- `PATCH /api/workspaces/{workspace_id}`
- `DELETE /api/workspaces/{workspace_id}`
- `GET /api/workspaces/{workspace_id}/files`
- `POST /api/workspaces/{workspace_id}/files`
- `GET /api/workspaces/{workspace_id}/snapshot`
- `POST /api/workspaces/{workspace_id}/snapshot`

### Sessions
- `GET /api/sessions`
- `POST /api/sessions`
- `GET /api/sessions/{session_id}`
- `DELETE /api/sessions/{session_id}`

### Runs
- `POST /api/runs`
- `POST /api/runs/one-off`
- `POST /api/runs/one-off/files` (multipart form)
- `GET /api/runs/{run_id}`
- `GET /api/runs/{run_id}/events` (SSE stream)
- `POST /api/runs/{run_id}/start`

### One-off Runs
One-off runs create ephemeral workspaces that are hidden from default workspace listings.
- TTL defaults to `EPHEMERAL_TTL_HOURS` and can be overridden per request.
- Expiration is set on run completion; cleanup is performed via internal maintenance.
- File uploads use `POST /api/runs/one-off/files` and are limited by `SNAPSHOT_MAX_MB` per file.

### Secrets
- `GET /api/secrets`
- `POST /api/secrets`
- `DELETE /api/secrets/{secret_id}`

### Schedules
- `GET /api/schedules`
- `POST /api/schedules`
- `GET /api/schedules/{schedule_id}`
- `PATCH /api/schedules/{schedule_id}`
- `DELETE /api/schedules/{schedule_id}`

## Internal Endpoints (Runner/cron only)
These endpoints are protected by `X-Runner-Token` and are not intended for frontend use.
They are excluded from the OpenAPI schema.

### Runs (internal)
- `GET /api/runs/{run_id}/internal`
- `GET /api/runs/{run_id}/env/internal`
- `POST /api/runs/{run_id}/events`
- `POST /api/runs/{run_id}/status`
- `POST /api/runs/{run_id}/assistant/internal`

### Workspaces (internal)
- `GET /api/workspaces/{workspace_id}/snapshot/internal`
- `POST /api/workspaces/{workspace_id}/snapshot/internal`
- `POST /api/workspaces/cleanup/internal`

### Schedules (internal)
- `POST /api/schedules/dispatch`

## Run Events (SSE)
Runs stream events via `GET /api/runs/{run_id}/events` with `text/event-stream`.
- Clients should reconnect with `Last-Event-ID` and `after` query param.
- Each event includes `id` (sequence), `event`, and JSON `data`:
  ```json
  {
    "id": "<uuid>",
    "run_id": "<uuid>",
    "seq": 12,
    "type": "text",
    "payload": { "content": "..." },
    "created_at": "2026-01-01T12:00:00Z"
  }
  ```
- Reconnect behavior:
  - Send `Last-Event-ID: <seq>` and/or `?after=<seq>`.
  - The server resumes from the highest of the two values.
  - Comment pings (`: ping`) may appear every ~15s during idle periods.

### Event Catalog
- `status`: `{ status, error_message?, total_cost_usd? }`
- `log`: `{ content }`
- `text`: `{ content }`
- `tool_event`: `{ event_id, tool_name, tool_input, tool_output?, status, error? }`
- `heartbeat`: `{ at }`
- `system`: `{ subtype, ... }` (e.g. init payload with slash command metadata)
- `error`: `{ message }`

## Error Envelope
Errors use standard HTTP status codes with JSON payloads:
```json
{
  "detail": "Human readable error"
}
```
