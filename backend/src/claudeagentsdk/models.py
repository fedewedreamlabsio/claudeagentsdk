from datetime import datetime, timezone
from enum import Enum
from typing import List, Optional
from uuid import UUID, uuid4

from sqlalchemy import JSON, Column
from sqlmodel import Field, Relationship, SQLModel


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class TimestampMixin(SQLModel, table=False):
    created_at: datetime = Field(default_factory=_utc_now, nullable=False)
    updated_at: datetime = Field(default_factory=_utc_now, nullable=False)


class User(TimestampMixin, table=True):
    __tablename__ = "users"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    email: str = Field(unique=True, index=True)
    hashed_password: str = Field(default="", nullable=False)
    clerk_user_id: Optional[str] = Field(default=None, unique=True, index=True)

    workspaces: List["Workspace"] = Relationship(back_populates="owner")
    sessions: List["WorkspaceSession"] = Relationship(back_populates="user")
    api_keys: List["UserAPIKey"] = Relationship(back_populates="user", sa_relationship_kwargs={"cascade": "all, delete-orphan"})
    secrets: List["UserSecret"] = Relationship(back_populates="user", sa_relationship_kwargs={"cascade": "all, delete-orphan"})
    schedules: List["WorkspaceSchedule"] = Relationship(
        back_populates="user",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )


class APIProvider(str, Enum):
    ANTHROPIC = "anthropic"
    OPENROUTER = "openrouter"


class UserAPIKey(TimestampMixin, table=True):
    __tablename__ = "user_api_keys"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    user_id: UUID = Field(foreign_key="users.id", index=True)
    provider: APIProvider = Field(default=APIProvider.ANTHROPIC)
    encrypted_key: str = Field()
    last_four: str = Field(max_length=8)

    user: Optional[User] = Relationship(back_populates="api_keys")


class UserSecret(TimestampMixin, table=True):
    __tablename__ = "user_secrets"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    user_id: UUID = Field(foreign_key="users.id", index=True)
    name: str = Field(max_length=100, index=True)
    encrypted_value: str = Field()
    last_four: str = Field(max_length=8)

    user: Optional[User] = Relationship(back_populates="secrets")


class Workspace(TimestampMixin, table=True):
    """Persistent project workspace with its own directory and files"""
    __tablename__ = "workspaces"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    name: str = Field(max_length=200, index=True)
    description: Optional[str] = Field(default=None, max_length=1000)
    owner_id: UUID = Field(foreign_key="users.id", index=True)
    directory_path: str = Field(max_length=500, unique=True)  # /data/workspaces/{workspace_id}
    system_prompt_mode: str = Field(default="default", max_length=20)
    system_prompt_append: Optional[str] = Field(default=None)
    system_prompt_custom: Optional[str] = Field(default=None)
    model: Optional[str] = Field(default=None, max_length=100)
    thinking_budget: Optional[int] = Field(default=None)
    is_ephemeral: bool = Field(default=False)
    expires_at: Optional[datetime] = Field(default=None)
    ephemeral_ttl_hours: Optional[int] = Field(default=None)

    owner: Optional[User] = Relationship(back_populates="workspaces")
    files: List["WorkspaceFile"] = Relationship(back_populates="workspace", sa_relationship_kwargs={"cascade": "all, delete-orphan"})
    sessions: List["WorkspaceSession"] = Relationship(back_populates="workspace")
    api_keys: List["WorkspaceAPIKey"] = Relationship(back_populates="workspace", sa_relationship_kwargs={"cascade": "all, delete-orphan"})
    schedules: List["WorkspaceSchedule"] = Relationship(
        back_populates="workspace",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )


class WorkspaceAPIKey(TimestampMixin, table=True):
    __tablename__ = "workspace_api_keys"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    workspace_id: UUID = Field(foreign_key="workspaces.id", index=True, unique=True)
    provider: APIProvider = Field(default=APIProvider.ANTHROPIC)
    encrypted_key: str = Field()
    last_four: str = Field(max_length=8)

    workspace: Optional[Workspace] = Relationship(back_populates="api_keys")


class WorkspaceFile(TimestampMixin, table=True):
    """Track files uploaded to workspaces"""
    __tablename__ = "workspace_files"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    workspace_id: UUID = Field(foreign_key="workspaces.id", index=True)
    filename: str = Field(max_length=255)  # Sanitized filename
    original_filename: str = Field(max_length=255)  # User's original filename
    file_size: int  # Bytes
    mime_type: Optional[str] = Field(default=None, max_length=100)
    uploaded_by: UUID = Field(foreign_key="users.id")

    workspace: Optional[Workspace] = Relationship(back_populates="files")


class SessionStatus(str, Enum):
    ACTIVE = "active"
    COMPLETED = "completed"
    ERROR = "error"


class WorkspaceSession(TimestampMixin, table=True):
    __tablename__ = "workspace_sessions"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    user_id: UUID = Field(foreign_key="users.id")
    workspace_id: Optional[UUID] = Field(default=None, foreign_key="workspaces.id", index=True)
    title: str = Field(default="Untitled Session", max_length=200)
    status: SessionStatus = Field(default=SessionStatus.ACTIVE)
    last_tool_name: Optional[str] = Field(default=None, max_length=100)
    total_cost_usd: float = Field(default=0.0)

    user: Optional[User] = Relationship(back_populates="sessions")
    workspace: Optional[Workspace] = Relationship(back_populates="sessions")
    messages: List["Message"] = Relationship(back_populates="session")
    tool_events: List["ToolEvent"] = Relationship(back_populates="session")


class MessageRole(str, Enum):
    USER = "user"
    ASSISTANT = "assistant"
    SYSTEM = "system"


class Message(TimestampMixin, table=True):
    __tablename__ = "messages"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    session_id: UUID = Field(foreign_key="workspace_sessions.id", index=True)
    role: MessageRole = Field()
    content: str
    context: Optional[dict] = Field(default=None, sa_column=Column(JSON))

    session: Optional[WorkspaceSession] = Relationship(back_populates="messages")


class ToolEvent(TimestampMixin, table=True):
    __tablename__ = "tool_events"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    session_id: UUID = Field(foreign_key="workspace_sessions.id", index=True)
    tool_name: str
    status: str = Field(default="started")
    input: Optional[dict] = Field(default=None, sa_column=Column(JSON))
    output: Optional[dict] = Field(default=None, sa_column=Column(JSON))

    session: Optional[WorkspaceSession] = Relationship(back_populates="tool_events")


class AgentRunStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    ERROR = "error"
    CANCELLED = "cancelled"


class AgentRun(TimestampMixin, table=True):
    __tablename__ = "agent_runs"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    workspace_id: UUID = Field(foreign_key="workspaces.id", index=True)
    user_id: UUID = Field(foreign_key="users.id", index=True)
    workspace_session_id: Optional[UUID] = Field(default=None, foreign_key="workspace_sessions.id", index=True)
    schedule_id: Optional[UUID] = Field(default=None, foreign_key="workspace_schedules.id", index=True)

    status: AgentRunStatus = Field(default=AgentRunStatus.QUEUED, index=True)
    input_message: str = Field(default="")

    started_at: Optional[datetime] = Field(default=None)
    finished_at: Optional[datetime] = Field(default=None)
    total_cost_usd: float = Field(default=0.0)
    error_message: Optional[str] = Field(default=None)

    snapshot_in_key: Optional[str] = Field(default=None, max_length=500)
    snapshot_out_key: Optional[str] = Field(default=None, max_length=500)

    sandbox_id: Optional[str] = Field(default=None, index=True)
    last_event_seq: int = Field(default=0)

    events: List["RunEvent"] = Relationship(
        back_populates="run",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )


class RunEvent(TimestampMixin, table=True):
    __tablename__ = "run_events"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    run_id: UUID = Field(foreign_key="agent_runs.id", index=True)
    seq: int = Field(index=True)
    type: str = Field(max_length=50)
    payload: Optional[dict] = Field(default=None, sa_column=Column(JSON))

    run: Optional[AgentRun] = Relationship(back_populates="events")


class WorkspaceSchedule(TimestampMixin, table=True):
    __tablename__ = "workspace_schedules"

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    workspace_id: UUID = Field(foreign_key="workspaces.id", index=True)
    user_id: UUID = Field(foreign_key="users.id", index=True)
    name: str = Field(max_length=200)
    prompt_template: str = Field(default="")
    cron: str = Field(max_length=100)
    timezone: str = Field(default="UTC", max_length=64)
    enabled: bool = Field(default=True, index=True)
    next_run_at: Optional[datetime] = Field(default=None, index=True)
    last_run_at: Optional[datetime] = Field(default=None)
    last_status: Optional[str] = Field(default=None, max_length=50)
    model_override: Optional[str] = Field(default=None, max_length=100)
    thinking_budget_override: Optional[int] = Field(default=None)
    metadata_json: Optional[dict] = Field(default=None, sa_column=Column(JSON))
    workspace_session_id: Optional[UUID] = Field(default=None, foreign_key="workspace_sessions.id")

    workspace: Optional[Workspace] = Relationship(back_populates="schedules")
    user: Optional[User] = Relationship(back_populates="schedules")
