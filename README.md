# Claude Agent Workspace

Claude Agent Workspace is an open-source, multi-workspace agentic development platform built around the Anthropic Agent SDK. It combines a FastAPI backend, a React/Vite frontend, and an optional runner service so teams can manage files, run tool-enabled coding sessions, and use bring-your-own provider API keys per workspace.

> Disclaimer: This project is not affiliated with, endorsed by, or sponsored by Anthropic.

## Key Features

- Workspace-scoped chats with tool execution
- File upload + browsing per workspace
- One-click workspace ZIP export
- MCP servers and plugins per workspace
- BYOK per workspace with provider selection (Anthropic or OpenRouter)
- Streaming responses (WebSocket) or sandboxed runs (Runner)

## Repository Layout

- `backend/` — FastAPI API, workspace storage, Agent SDK integration
- `frontend/` — React/Vite UI
- `runner/` — Sandbox runner for async runs
- `scripts/` — Project tooling (validators, etc.)

## Quickstart

### Prerequisites

- Python 3.12+
- Poetry
- Node.js 18+ / npm
- Claude CLI installed (`claude --version`)

### Backend

```bash
cd backend
poetry install
poetry run python run.py
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

### Environment Variables (Backend)

Typical development settings (set via `backend/.env` or deployment secrets):

```
DATABASE_URL=sqlite:///./app.db
JWT_SECRET_KEY=change-me
FERNET_KEY=<base64-32-byte-key>
CLAUDE_CLI_PATH=/path/to/claude
WORKSPACE_ROOT=/path/to/workspaces
FRONTEND_URL=http://localhost:5173
BYOK_REQUIRED=true

# Optional (CORS allowlist)
EXTRA_CORS_ORIGINS=https://your-frontend-domain

# Optional (OpenRouter routing)
OPENROUTER_BASE_URL=https://openrouter.ai/api
```

## BYOK + Model Selection

- API keys are **saved per workspace** in the UI (sidebar → API Key).
- Choose **Anthropic** (`sk-ant-...`) or **OpenRouter** (`sk-or-...`).
- Set a **model** in workspace settings; it maps to `ANTHROPIC_MODEL`.
  - For OpenRouter, use the OpenRouter model ID (e.g., `google/gemini-3-pro-preview`).
  - Leaving the model blank lets the Claude CLI defaults apply (e.g., `ANTHROPIC_DEFAULT_*_MODEL`).

## Security / Secrets

- This project uses BYOK: users provide their own provider keys for each workspace.
- Never commit credentials to git (API keys, tokens, private keys, `.env` files with real values).
- Store local development secrets in untracked local env files (for example, `backend/.env`) and production secrets in your deployment secret manager (for example, Railway/Vercel/GitHub Actions secrets).
- If a credential is exposed, remove it from the repo, rotate it at the provider, and redeploy with a new value.

## Runner Mode (Optional)

To use sandboxed runs, set these in the runner environment:

```
BACKEND_URL=https://your-backend
RUNNER_TOKEN=<match backend RUNNER_TOKEN>
RUNNER_INVOKE_TOKEN=<match backend RUNNER_INVOKE_TOKEN>
```

## Tests

From repo root:

```bash
python scripts/run_validators.py
```

This runs:
- Backend: `poetry run pytest`
- Frontend: `npx vitest run`

## Additional Docs

- `TESTING_GUIDE.md`
- `DEPLOYMENT_CHECKLIST.md`
- `RAILWAY_DEPLOYMENT.md`
- `MULTI_WORKSPACE_GUIDE.md`
