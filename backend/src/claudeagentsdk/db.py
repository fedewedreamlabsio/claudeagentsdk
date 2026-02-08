from contextlib import contextmanager
from typing import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlmodel import SQLModel

from .config import get_settings


settings = get_settings()


def _build_engine():
    connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
    return create_engine(settings.database_url, echo=False, connect_args=connect_args)


engine = _build_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def init_db() -> None:
    SQLModel.metadata.create_all(engine)
    _ensure_api_provider_enum()
    _ensure_workspace_session_workspace_column()
    _ensure_user_clerk_column()
    _ensure_api_key_table()
    _ensure_workspace_api_key_table()
    _ensure_agent_runs_sandbox_id_column()
    _ensure_agent_runs_last_event_seq_column()
    _ensure_agent_runs_schedule_id_column()
    _ensure_workspace_prompt_columns()
    _ensure_workspace_ephemeral_columns()


def _ensure_agent_runs_sandbox_id_column() -> None:
    inspector = inspect(engine)

    try:
        columns = {column["name"] for column in inspector.get_columns("agent_runs")}
    except Exception:  # pragma: no cover
        return

    if "sandbox_id" in columns:
        return

    with engine.begin() as connection:
        connection.execute(text("ALTER TABLE agent_runs ADD COLUMN sandbox_id TEXT"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_agent_runs_sandbox_id ON agent_runs (sandbox_id)"))


def _ensure_agent_runs_last_event_seq_column() -> None:
    inspector = inspect(engine)

    try:
        columns = {column["name"] for column in inspector.get_columns("agent_runs")}
    except Exception:  # pragma: no cover
        return

    if "last_event_seq" in columns:
        return

    with engine.begin() as connection:
        connection.execute(text("ALTER TABLE agent_runs ADD COLUMN last_event_seq INTEGER"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_agent_runs_last_event_seq ON agent_runs (last_event_seq)"))
        connection.execute(
            text(
                """
                UPDATE agent_runs
                SET last_event_seq = COALESCE(
                    (SELECT MAX(seq) FROM run_events WHERE run_events.run_id = agent_runs.id),
                    0
                )
                """
            )
        )


def _ensure_agent_runs_schedule_id_column() -> None:
    inspector = inspect(engine)

    try:
        columns = {column["name"] for column in inspector.get_columns("agent_runs")}
    except Exception:  # pragma: no cover
        return

    if "schedule_id" in columns:
        return

    column_type = "TEXT"
    if engine.dialect.name in {"postgresql", "postgres"}:
        column_type = "UUID"

    with engine.begin() as connection:
        connection.execute(text(f"ALTER TABLE agent_runs ADD COLUMN schedule_id {column_type}"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_agent_runs_schedule_id ON agent_runs (schedule_id)"))


def _ensure_workspace_session_workspace_column() -> None:
    inspector = inspect(engine)

    try:
        columns = {column["name"] for column in inspector.get_columns("workspace_sessions")}
    except Exception:  # pragma: no cover - inspector may fail for missing table
        return

    if "workspace_id" in columns:
        return

    column_type = "TEXT"
    if engine.dialect.name in {"postgresql", "postgres"}:
        column_type = "UUID"

    with engine.begin() as connection:
        connection.execute(text(f"ALTER TABLE workspace_sessions ADD COLUMN workspace_id {column_type}"))


def _ensure_user_clerk_column() -> None:
    inspector = inspect(engine)

    try:
        columns = {column["name"] for column in inspector.get_columns("users")}
    except Exception:
        return

    if "clerk_user_id" in columns:
        return

    column_type = "TEXT"
    with engine.begin() as connection:
        connection.execute(text(f"ALTER TABLE users ADD COLUMN clerk_user_id {column_type}"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_clerk_user_id ON users (clerk_user_id)"))


def _ensure_api_provider_enum() -> None:
    if engine.dialect.name not in {"postgresql", "postgres"}:
        return

    with engine.begin() as connection:
        try:
            result = connection.execute(
                text(
                    """
                    SELECT enumlabel
                    FROM pg_enum
                    JOIN pg_type ON pg_enum.enumtypid = pg_type.oid
                    WHERE pg_type.typname = 'apiprovider'
                    """
                )
            )
            labels = {row[0] for row in result}
        except Exception:
            return

        if "OPENROUTER" not in labels:
            connection.execute(text("ALTER TYPE apiprovider ADD VALUE IF NOT EXISTS 'OPENROUTER'"))


def _ensure_api_key_table() -> None:
    inspector = inspect(engine)

    try:
        inspector.get_columns("user_api_keys")
    except Exception:
        with engine.begin() as connection:
            connection.execute(
                text(
                    """
                    CREATE TABLE IF NOT EXISTS user_api_keys (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        provider TEXT NOT NULL,
                        encrypted_key TEXT NOT NULL,
                        last_four TEXT NOT NULL,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
            )
            connection.execute(text("CREATE INDEX IF NOT EXISTS ix_user_api_keys_user_id ON user_api_keys (user_id)"))


def _ensure_workspace_api_key_table() -> None:
    inspector = inspect(engine)

    try:
        inspector.get_columns("workspace_api_keys")
    except Exception:
        with engine.begin() as connection:
            connection.execute(
                text(
                    """
                    CREATE TABLE IF NOT EXISTS workspace_api_keys (
                        id TEXT PRIMARY KEY,
                        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                        provider TEXT NOT NULL,
                        encrypted_key TEXT NOT NULL,
                        last_four TEXT NOT NULL,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
            )
            connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_workspace_api_keys_workspace_id ON workspace_api_keys (workspace_id)"))


def _ensure_workspace_prompt_columns() -> None:
    inspector = inspect(engine)

    try:
        columns = {column["name"] for column in inspector.get_columns("workspaces")}
    except Exception:  # pragma: no cover
        return

    column_type = "TEXT"
    with engine.begin() as connection:
        if "system_prompt_mode" not in columns:
            connection.execute(
                text(
                    f"ALTER TABLE workspaces ADD COLUMN system_prompt_mode {column_type} DEFAULT 'default'"
                )
            )
        if "system_prompt_append" not in columns:
            connection.execute(
                text(f"ALTER TABLE workspaces ADD COLUMN system_prompt_append {column_type}")
            )
        if "system_prompt_custom" not in columns:
            connection.execute(
                text(f"ALTER TABLE workspaces ADD COLUMN system_prompt_custom {column_type}")
            )
        if "model" not in columns:
            connection.execute(
                text(f"ALTER TABLE workspaces ADD COLUMN model {column_type}")
            )
        if "thinking_budget" not in columns:
            connection.execute(
                text("ALTER TABLE workspaces ADD COLUMN thinking_budget INTEGER")
            )


def _ensure_workspace_ephemeral_columns() -> None:
    inspector = inspect(engine)

    try:
        columns = {column["name"] for column in inspector.get_columns("workspaces")}
    except Exception:  # pragma: no cover
        return

    bool_type = "BOOLEAN"
    timestamp_type = "TIMESTAMP"
    if engine.dialect.name in {"postgresql", "postgres"}:
        timestamp_type = "TIMESTAMPTZ"

    with engine.begin() as connection:
        if "is_ephemeral" not in columns:
            connection.execute(
                text(f"ALTER TABLE workspaces ADD COLUMN is_ephemeral {bool_type} DEFAULT FALSE")
            )
        else:
            connection.execute(text("UPDATE workspaces SET is_ephemeral = FALSE WHERE is_ephemeral IS NULL"))

        if "expires_at" not in columns:
            connection.execute(
                text(f"ALTER TABLE workspaces ADD COLUMN expires_at {timestamp_type}")
            )
        if "ephemeral_ttl_hours" not in columns:
            connection.execute(
                text("ALTER TABLE workspaces ADD COLUMN ephemeral_ttl_hours INTEGER")
            )


def get_session() -> Generator:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
