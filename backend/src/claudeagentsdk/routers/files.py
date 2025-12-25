from pathlib import Path
from typing import List
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_session
from ..dependencies import get_current_user
from ..models import User, Workspace
from ..schemas import FileNode


router = APIRouter(prefix="/api/files", tags=["files"])


@router.get("/tree", response_model=FileNode)
def get_file_tree(
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),  # noqa: B008 - required for auth
    session: Session = Depends(get_session),  # noqa: B008
    max_depth: int = Query(3, ge=1, le=6),
    include_hidden: bool = Query(False),
):
    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    root = Path(workspace.directory_path)
    return _build_tree(root, root, max_depth=max_depth, include_hidden=include_hidden)


@router.get("/content")
def read_file_content(
    path: str,
    workspace_id: UUID,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: Session = Depends(get_session),  # noqa: B008
    max_bytes: int = Query(20000, ge=1000, le=200000),
):
    settings = get_settings()

    workspace = session.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    root = Path(workspace.directory_path)
    target = (root / path).resolve()

    try:
        target.relative_to(root.resolve())
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid path")

    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    if target.suffix and settings.permitted_static_extensions and target.suffix not in settings.permitted_static_extensions:
        raise HTTPException(status_code=400, detail="File type not permitted")

    content = target.read_text(encoding="utf-8", errors="replace")
    if len(content.encode("utf-8")) > max_bytes:
        content = content.encode("utf-8")[:max_bytes].decode("utf-8", errors="ignore")

    return {"path": str(target.relative_to(root)), "content": content}


def _build_tree(current: Path, root: Path, *, max_depth: int, include_hidden: bool) -> FileNode:
    relative_path = "" if current == root else str(current.relative_to(root))
    node = FileNode(name=current.name or current.as_posix(), path=relative_path, is_dir=current.is_dir())

    if node.is_dir and max_depth > 0:
        children: List[FileNode] = []
        for child in sorted(current.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
            if not include_hidden and child.name.startswith("."):
                continue
            if child.is_dir() and child.name in {".git", "node_modules", "__pycache__"}:
                continue
            children.append(_build_tree(child, root, max_depth=max_depth - 1, include_hidden=include_hidden))
        node.children = children

    return node
