from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, EmailStr

from .models import AgentRunStatus, MessageRole, SessionStatus


class UserRead(BaseModel):
    id: UUID
    email: EmailStr
    created_at: datetime
    clerk_user_id: Optional[str] = None


class SessionCreate(BaseModel):
    workspace_id: UUID
    title: Optional[str] = None


class SessionRead(BaseModel):
    id: UUID
    title: str
    status: SessionStatus
    created_at: datetime
    updated_at: datetime
    total_cost_usd: float
    workspace_id: Optional[UUID]


class MessageRead(BaseModel):
    id: UUID
    role: MessageRole
    content: str
    created_at: datetime
    context: Optional[dict] = None


class ToolEventRead(BaseModel):
    id: UUID
    tool_name: str
    status: str
    created_at: datetime
    input: Optional[dict] = None
    output: Optional[dict] = None


class WorkspaceSessionDetail(SessionRead):
    messages: List[MessageRead] = []
    tool_events: List[ToolEventRead] = []


class WorkspaceCreate(BaseModel):
    name: str
    description: Optional[str] = None


class WorkspaceRead(BaseModel):
    id: UUID
    name: str
    description: Optional[str]
    owner_id: UUID
    created_at: datetime
    updated_at: datetime
    is_ephemeral: bool = False
    expires_at: Optional[datetime] = None
    ephemeral_ttl_hours: Optional[int] = None
    file_count: int = 0  # Computed field


class WorkspaceSettingsRead(BaseModel):
    system_prompt_mode: Literal["default", "append", "custom"]
    system_prompt_append: Optional[str] = None
    system_prompt_custom: Optional[str] = None
    model: Optional[str] = None
    thinking_budget: Optional[int] = None


class WorkspaceSettingsUpdate(BaseModel):
    system_prompt_mode: Optional[Literal["default", "append", "custom"]] = None
    system_prompt_append: Optional[str] = None
    system_prompt_custom: Optional[str] = None
    model: Optional[str] = None
    thinking_budget: Optional[int] = None


class WorkspaceScheduleCreate(BaseModel):
    name: str
    prompt_template: str
    cron: str
    timezone: Optional[str] = "UTC"
    enabled: Optional[bool] = True
    model_override: Optional[str] = None
    thinking_budget_override: Optional[int] = None
    workspace_session_id: Optional[UUID] = None
    metadata: Optional[dict] = None


class WorkspaceScheduleUpdate(BaseModel):
    name: Optional[str] = None
    prompt_template: Optional[str] = None
    cron: Optional[str] = None
    timezone: Optional[str] = None
    enabled: Optional[bool] = None
    model_override: Optional[str] = None
    thinking_budget_override: Optional[int] = None
    workspace_session_id: Optional[UUID] = None
    metadata: Optional[dict] = None


class WorkspaceScheduleRead(BaseModel):
    id: UUID
    workspace_id: UUID
    user_id: UUID
    name: str
    prompt_template: str
    cron: str
    timezone: str
    enabled: bool
    next_run_at: Optional[datetime] = None
    last_run_at: Optional[datetime] = None
    last_status: Optional[str] = None
    model_override: Optional[str] = None
    thinking_budget_override: Optional[int] = None
    workspace_session_id: Optional[UUID] = None
    metadata: Optional[dict] = None
    created_at: datetime
    updated_at: datetime


class ScheduleDispatchResponse(BaseModel):
    dispatched: int
    schedule_ids: List[UUID]


class WorkspaceFileRead(BaseModel):
    id: UUID
    filename: str
    original_filename: str
    file_size: int
    mime_type: Optional[str]
    uploaded_at: datetime


class FileNode(BaseModel):
    name: str
    path: str
    is_dir: bool
    children: Optional[List["FileNode"]] = None


FileNode.model_rebuild()


class WorkspaceMCPConfig(BaseModel):
    path: str
    entries: Dict[str, Any]
    exists: bool = False


class WorkspaceMCPConfigUpdate(BaseModel):
    entries: Dict[str, Any]
    mode: Literal["merge", "replace"] = "merge"


class UserAPIKeyRead(BaseModel):
    provider: str
    last_four: str
    created_at: datetime
    updated_at: datetime


class UserAPIKeyWrite(BaseModel):
    provider: str
    api_key: str


class WorkspaceAPIKeyRead(BaseModel):
    provider: str
    last_four: str
    created_at: datetime
    updated_at: datetime


class WorkspaceAPIKeyWrite(BaseModel):
    provider: str
    api_key: str


class PluginActionRequest(BaseModel):
    plugin: str


class MarketplaceAddRequest(BaseModel):
    source: str


class MarketplaceRemoveRequest(BaseModel):
    name: str


class MarketplaceUpdateRequest(BaseModel):
    name: Optional[str] = None


class CLICommandResponse(BaseModel):
    success: bool
    output: str


class UserSecretRead(BaseModel):
    id: UUID
    name: str
    placeholder: str
    env_key: str
    last_four: str
    created_at: datetime
    updated_at: datetime


class UserSecretWrite(BaseModel):
    name: str
    value: str


class RunCreate(BaseModel):
    workspace_id: UUID
    workspace_session_id: Optional[UUID] = None
    message: str


class RunOneOffCreate(BaseModel):
    message: str
    ttl_hours: Optional[int] = None
    workspace_name: Optional[str] = None
    workspace_description: Optional[str] = None


class RunRead(BaseModel):
    id: UUID
    workspace_id: UUID
    user_id: UUID
    workspace_session_id: Optional[UUID]
    schedule_id: Optional[UUID]
    status: AgentRunStatus
    input_message: str
    created_at: datetime
    updated_at: datetime
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    total_cost_usd: float = 0.0
    error_message: Optional[str] = None
    snapshot_in_key: Optional[str] = None
    snapshot_out_key: Optional[str] = None
    sandbox_id: Optional[str] = None


class RunEventRead(BaseModel):
    id: UUID
    run_id: UUID
    seq: int
    type: str
    payload: Optional[dict] = None
    created_at: datetime


class RunEventAppendItem(BaseModel):
    type: str
    payload: Optional[dict] = None


class RunEventAppend(BaseModel):
    events: List[RunEventAppendItem]


class RunStatusUpdate(BaseModel):
    status: AgentRunStatus
    error_message: Optional[str] = None
    total_cost_usd: Optional[float] = None
    sandbox_id: Optional[str] = None


class RunAssistantMessageWrite(BaseModel):
    content: str
