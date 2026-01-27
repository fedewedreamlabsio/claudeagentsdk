# AGENTS

## Dependency management

- **Backend**: use **Poetry** (do not `pip install -r backend/requirements.txt` for local dev).
  - Install: `cd backend && poetry install`
  - Run: `cd backend && poetry run python run.py`

- **Frontend**: use npm.
  - Install: `cd frontend && npm install`

## Testing pipeline

- Full local validation (matches CI intent):
  - From repo root: `python scripts/run_validators.py`
  - This runs:
    - Backend: `poetry run pytest` (from `backend/`)
    - Frontend: `npx vitest run` (from `frontend/`)
    - Runner: `node --test runner/tests`

## Claude Code plugins

- Plugins and marketplaces are managed by the Claude CLI and stored in each workspace under `.claude/`.
- Plugin scope is workspace/project (`--scope project`).
- Auto-updater is disabled by default; use the UI "Update plugins" action or `claude plugin marketplace update`.
- Backend E2E test `backend/tests/test_plugins_e2e.py` requires network access and a Claude CLI:
  - Set `CLAUDE_CLI_PATH` or ensure `claude` is on `PATH`.

## Scheduled runs

- Schedule dispatch endpoint: `POST /api/schedules/dispatch` (requires `X-Runner-Token`).
- Railway cron minimum interval is 5 minutes; use `*/5 * * * *` and expect up to ~5 minutes drift.
- `railway/functions/dispatch-schedules.ts` can be deployed as a Railway Function; set `BACKEND_URL`, `RUNNER_TOKEN`, and optional `DISPATCH_LIMIT`.
- Tests: `backend/tests/test_schedules.py` covers schedule creation and dispatch.
- Email reports (optional):
  - Set `RESEND_API_KEY` and `RESEND_FROM` in the backend environment.
  - Schedule metadata supports `email.recipients`, `email.subject`, and `email.send_on_error`.
  - Subject templates support `{{workspace}}`, `{{schedule}}`, `{{status}}`, `{{date}}`, `{{timestamp}}`.

## Workspace snapshots

- Snapshots are capped by `SNAPSHOT_MAX_MB` (default 50 MB).
- Optional `SNAPSHOT_EXCLUDE_DIRS` can add comma-separated directory names to skip during snapshotting.

## Vercel sandbox snapshots

- Runner can start from a Vercel sandbox snapshot when `SANDBOX_SNAPSHOT_ID` is set.
- Create a snapshot with `scripts/create_sandbox_snapshot.mjs` (requires `@vercel/sandbox` access).
  - Environment: `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID`, `VERCEL_TOKEN`.
  - Defaults: installs `curl ca-certificates`, `@anthropic-ai/claude-agent-sdk`, `adm-zip`, and `@anthropic-ai/claude-code`.
  - Optional overrides: `SNAPSHOT_SYSTEM_PACKAGES`, `SNAPSHOT_NPM_PACKAGES`, `SNAPSHOT_GLOBAL_NPM_PACKAGES`, `SNAPSHOT_VCPUS`, `SNAPSHOT_TIMEOUT_MS`.
  - Optional automation: set `SNAPSHOT_UPDATE_VERCEL=1` to update `SANDBOX_SNAPSHOT_ID` on Vercel.
    - Controls: `VERCEL_ENV_KEY`, `VERCEL_ENV_TARGET`, `VERCEL_ENV_TYPE`, `VERCEL_REDEPLOY`.
    - Optional redeploy hook: set `VERCEL_DEPLOY_HOOK_URL` (and optional `VERCEL_DEPLOY_HOOK_METHOD`) to trigger a deploy hook instead of the API redeploy.
    - Use `DRY_RUN=1` to print actions without calling the Vercel API.
- GitHub Action: `.github/workflows/sandbox-snapshot.yml` runs twice weekly.
  - Requires repo secrets: `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID`, `VERCEL_TOKEN`.
  - Uses Node 20 to satisfy `@vercel/sandbox`/undici globals.

## Landing the Plane (Session Completion)

**When ending a work session**, you MUST complete ALL steps below. Work is NOT complete until `git push` succeeds.

**MANDATORY WORKFLOW:**

1. **File issues for remaining work** - Create issues for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **PUSH TO REMOTE** - This is MANDATORY:
   ```bash
   git pull --rebase
   bd sync
   git push
   git status  # MUST show "up to date with origin"
   ```
5. **Clean up** - Clear stashes, prune remote branches
6. **Verify** - All changes committed AND pushed
7. **Hand off** - Provide context for next session

**CRITICAL RULES:**
- Work is NOT complete until `git push` succeeds
- NEVER stop before pushing - that leaves work stranded locally
- NEVER say "ready to push when you are" - YOU must push
- If push fails, resolve and retry until it succeeds
