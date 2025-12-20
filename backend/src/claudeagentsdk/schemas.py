from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, EmailStr

from .models import MessageRole, SessionStatus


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
    file_count: int = 0  # Computed field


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
