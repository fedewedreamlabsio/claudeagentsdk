import logging
from pathlib import Path
from typing import List
from uuid import UUID
import shutil
import re

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_session
from ..dependencies import get_current_user
from ..models import User, Workspace, WorkspaceFile
from ..schemas import WorkspaceCreate, WorkspaceRead, WorkspaceFileRead


router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])

logger = logging.getLogger(__name__)


def sanitize_filename(filename: str) -> str:
    """Sanitize filename to prevent directory traversal"""
    # Remove path components
    filename = filename.split("/")[-1].split("\\")[-1]
    # Allow only alphanumeric, dots, dashes, underscores
    filename = re.sub(r'[^\w\.\-]', '_', filename)
    return filename[:255]  # Limit length


@router.post("/", response_model=WorkspaceRead, status_code=status.HTTP_201_CREATED)
def create_workspace(
    payload: WorkspaceCreate,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Create a new workspace with its own directory"""
    settings = get_settings()
    base_dir = Path(settings.workspace_root)

    # Create workspace in database first to get ID
    workspace = Workspace(
        name=payload.name,
        description=payload.description,
        owner_id=current_user.id,
        directory_path="",  # Set after creation
    )
    session.add(workspace)
    session.flush()  # Get the ID without committing

    # Create directory: /data/workspaces/{workspace_id}/
    workspace_dir = base_dir / str(workspace.id)
    workspace_dir.mkdir(parents=True, exist_ok=True)

    # Update directory path
    workspace.directory_path = str(workspace_dir)
    session.commit()
    session.refresh(workspace)

    return _to_workspace_read(workspace, session)


@router.get("/", response_model=List[WorkspaceRead])
def list_workspaces(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """List user's workspaces"""
    workspaces = (
        session.query(Workspace)
        .filter(Workspace.owner_id == current_user.id)
        .order_by(Workspace.updated_at.desc())
        .all()
    )
    return [_to_workspace_read(w, session) for w in workspaces]


@router.get("/{workspace_id}", response_model=WorkspaceRead)
def get_workspace(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Get workspace details"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    return _to_workspace_read(workspace, session)


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workspace(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Delete workspace and all its files"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    # Delete directory and all files
    workspace_dir = Path(workspace.directory_path)
    if workspace_dir.exists():
        shutil.rmtree(workspace_dir)

    # Delete from database (cascade deletes files)
    session.delete(workspace)
    session.commit()


@router.post("/{workspace_id}/files", response_model=WorkspaceFileRead, status_code=status.HTTP_201_CREATED)
async def upload_file(
    workspace_id: UUID,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Upload a file to workspace"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    # Sanitize filename
    safe_filename_str = sanitize_filename(file.filename)
    if not safe_filename_str:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid filename")

    # Save file to workspace directory
    workspace_dir = Path(workspace.directory_path)
    file_path = workspace_dir / safe_filename_str

    # Write file
    with file_path.open("wb") as buffer:
        content = await file.read()
        buffer.write(content)

    # Create database record
    workspace_file = WorkspaceFile(
        workspace_id=workspace_id,
        filename=safe_filename_str,
        original_filename=file.filename,
        file_size=len(content),
        mime_type=file.content_type,
        uploaded_by=current_user.id,
    )
    session.add(workspace_file)
    session.commit()
    session.refresh(workspace_file)

    return WorkspaceFileRead(
        id=workspace_file.id,
        filename=workspace_file.filename,
        original_filename=workspace_file.original_filename,
        file_size=workspace_file.file_size,
        mime_type=workspace_file.mime_type,
        uploaded_at=workspace_file.created_at,
    )


@router.get("/{workspace_id}/files", response_model=List[WorkspaceFileRead])
def list_workspace_files(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """List files in workspace - scans directory and syncs with database"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_dir = Path(workspace.directory_path)

    # Get existing database records
    existing_files = {
        f.filename: f
        for f in session.query(WorkspaceFile)
        .filter(WorkspaceFile.workspace_id == workspace_id)
        .all()
    }

    # Scan workspace directory recursively and sync with database
    if workspace_dir.exists():
        for file_path in workspace_dir.rglob('*'):
            if file_path.is_file():
                # Get relative path from workspace root (e.g., "src/utils/helper.py")
                try:
                    relative_path = file_path.relative_to(workspace_dir)
                    filename = str(relative_path).replace('\\', '/')  # Normalize to forward slashes
                except ValueError:
                    # Skip files outside workspace dir
                    continue

                # Skip if already tracked in database
                if filename in existing_files:
                    continue

                # Create database record for agent-created or orphaned files
                try:
                    file_size = file_path.stat().st_size
                    workspace_file = WorkspaceFile(
                        workspace_id=workspace_id,
                        filename=filename,
                        original_filename=filename,
                        file_size=file_size,
                        mime_type="text/plain",  # Default, could improve with mimetypes
                        uploaded_by=current_user.id,
                    )
                    session.add(workspace_file)
                    existing_files[filename] = workspace_file
                except Exception as e:
                    # Log but don't fail the whole listing
                    logger.warning(f"Failed to track file {filename}: {e}")

    session.commit()

    # Return all files sorted by creation time
    files = sorted(existing_files.values(), key=lambda f: f.created_at, reverse=True)

    return [
        WorkspaceFileRead(
            id=f.id,
            filename=f.filename,
            original_filename=f.original_filename,
            file_size=f.file_size,
            mime_type=f.mime_type,
            uploaded_at=f.created_at,
        )
        for f in files
    ]


@router.get("/{workspace_id}/files/{file_id}/content", response_class=PlainTextResponse)
def get_file_content(
    workspace_id: UUID,
    file_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Get file content from workspace"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_file = session.get(WorkspaceFile, file_id)
    if not workspace_file or workspace_file.workspace_id != workspace_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    # Read file content
    file_path = Path(workspace.directory_path) / workspace_file.filename

    # Security: Ensure file is within workspace directory (prevent path traversal)
    try:
        file_path = file_path.resolve()
        workspace_root = Path(workspace.directory_path).resolve()
        file_path.relative_to(workspace_root)  # Raises ValueError if not within workspace
    except ValueError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")

    if not file_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found on disk")

    try:
        # Try UTF-8 first for text files
        content = file_path.read_text(encoding='utf-8')
        return content
    except UnicodeDecodeError:
        # If it fails, return binary as base64 or error
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="File is binary and cannot be displayed as text"
        )


@router.delete("/{workspace_id}/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(
    workspace_id: UUID,
    file_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """Delete a file from workspace"""
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    workspace_file = session.get(WorkspaceFile, file_id)
    if not workspace_file or workspace_file.workspace_id != workspace_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")

    # Delete physical file
    file_path = Path(workspace.directory_path) / workspace_file.filename

    # Security: Ensure file is within workspace directory (prevent path traversal)
    try:
        file_path = file_path.resolve()
        workspace_root = Path(workspace.directory_path).resolve()
        file_path.relative_to(workspace_root)  # Raises ValueError if not within workspace
    except ValueError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied")

    if file_path.exists():
        file_path.unlink()

    # Delete from database
    session.delete(workspace_file)
    session.commit()


def _to_workspace_read(workspace: Workspace, session: Session) -> WorkspaceRead:
    """Convert Workspace model to WorkspaceRead schema"""
    file_count = session.query(WorkspaceFile).filter(WorkspaceFile.workspace_id == workspace.id).count()

    return WorkspaceRead(
        id=workspace.id,
        name=workspace.name,
        description=workspace.description,
        owner_id=workspace.owner_id,
        created_at=workspace.created_at,
        updated_at=workspace.updated_at,
        file_count=file_count,
    )
