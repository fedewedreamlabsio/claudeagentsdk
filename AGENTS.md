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
