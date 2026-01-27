# Claude Agent Engine Backend
Beads Epic: claudeagentsdk-azx

## Problem
We need to graduate the backend from a single-frontend playground into a stable, reusable "agent engine" that multiple frontends can plug into without custom backend rewrites. The engine must preserve the current Claude Agent SDK workflow (workspaces, personalization, runner, plugins, schedules) while adding a simpler one-off mode for non-persistent work.

## Goals
- Provide a stable, versioned API contract that multiple frontends can integrate with.
- Support two modes:
  - Workspace mode (persistent workspaces, sessions, plugins, schedules).
  - One-off mode (ephemeral run with file upload, no long-term user data).
- Keep SSE-based run streaming as the primary live update channel.
- Preserve existing runner/sandbox flow and personalization behavior.
- Document auth with Clerk and how prod webapp tokens map to backend users.

## Non-Goals
- Building the production frontend UX.
- Changing the Claude Agent SDK runner architecture.
- Adding new model providers beyond existing BYOK flows.
- Designing a separate data warehouse or analytics system.

## Users
- Frontend engineers integrating the agent engine into the production webapp.
- Product/ops owners configuring workspaces, schedules, and plugins.
- End users who want either persistent workspaces or quick one-off outcomes.

## Success Metrics
- Frontend integration time for a new client UI < 1 week.
- SSE run streams resume successfully after disconnects > 99% of the time.
- One-off runs complete with file upload support without creating persistent workspace artifacts.
- Clear public vs internal API separation with documented schemas.

## Scope
- In scope:
  - API contract freeze (public endpoints + schemas + SSE event catalog).
  - Clerk auth integration as the default identity provider.
  - One-off mode with file upload and TTL-based cleanup.
  - Documentation for frontend integration and internal runner endpoints.
- Out of scope:
  - Full frontend redesign or UX polish.
  - Multi-tenant org roles beyond current workspace ownership rules.
  - New orchestration features beyond schedules and existing runner capabilities.

## Prerequisites (Keys, Access, CLIs)
- Required secrets/keys:
  - DATABASE_URL (Postgres)
  - JWT_SECRET_KEY
  - FERNET_KEY
  - CLERK_SECRET_KEY
  - RUNNER_TOKEN / RUNNER_INVOKE_TOKEN
- Required services/accounts:
  - Railway (backend + database)
  - Vercel (runner sandbox)
  - Clerk (auth)
  - Resend (optional email reports)
- Required CLI tools:
  - Poetry
  - Node.js
  - Claude CLI (for plugin management)
  - Vercel CLI (optional)
  - Railway CLI (optional)
- E2E/preview access plan (if SSO/protection is enabled):
  - Provide a custom preview domain or disable protection for automated E2E runs.

## User Stories / JTBD
- As a frontend engineer, I can create a run and stream events via SSE with a stable schema.
- As a user, I can run a one-off task with file upload and see results without a persistent workspace.
- As a workspace owner, I can manage plugins and schedules per workspace.
- As an operator, I can dispatch schedules and receive email summaries when configured.

## UX / Flow Notes
- Workspace mode flow: authenticate → select workspace → create session/run → stream SSE events → persist results.
- One-off mode flow: authenticate (or guest token) → upload files → create run → stream SSE events → cleanup after TTL.
- SSE should support reconnect using `Last-Event-ID` and `after` query param.

## Technical Constraints
- SSE is the primary streaming protocol (no WebSocket requirement for the run stream).
- Runner endpoints remain protected by `X-Runner-Token` and should be treated as internal only.
- One-off artifacts must be cleaned without impacting persistent workspaces.
- BYOK remains required unless explicitly disabled.

## Risks & Open Questions
- Define TTL and retention for one-off runs (hours vs immediate cleanup).
- Clarify whether one-off mode allows anonymous access or requires Clerk auth.
- Decide if `/api/v1` versioning is introduced now or later.
- Confirm file upload size limits and how they map to snapshot limits.

## Milestones
- M1: Contract freeze + OpenAPI + public/internal endpoint documentation.
- M2: One-off mode with file upload and TTL cleanup.
- M3: Integration readiness (SSE reliability checklist + frontend integration guide).
