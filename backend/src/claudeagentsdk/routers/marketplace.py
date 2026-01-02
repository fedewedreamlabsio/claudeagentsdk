import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import List
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..db import get_session
from ..dependencies import get_current_user
from ..models import MarketplaceSkill, User, Workspace
from ..plugins import build_plugin_archive, discover_plugins, get_workspace_plugins_root, load_plugin_manifest
from ..schemas import (
    MarketplaceSkillImport,
    MarketplaceSkillPublish,
    MarketplaceSkillRead,
)
from .workspaces import _ensure_within_workspace, _install_plugin_archive


router = APIRouter(prefix="/api/marketplace", tags=["marketplace"])

logger = logging.getLogger(__name__)


def _resolve_plugin_root(workspace: Workspace, plugin_name: str) -> Path:
    """Find a plugin within the workspace by folder or manifest name."""

    plugins = discover_plugins(workspace)
    for root in plugins:
        manifest = load_plugin_manifest(root) or {}
        manifest_name = manifest.get("name")

        if root.name == plugin_name or manifest_name == plugin_name:
            return root

    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plugin not found in workspace")


def _to_marketplace_skill_read(skill: MarketplaceSkill) -> MarketplaceSkillRead:
    return MarketplaceSkillRead(
        id=skill.id,
        plugin_name=skill.plugin_name,
        display_name=skill.display_name,
        description=skill.description,
        version=skill.version,
        owner_id=skill.owner_id,
        created_at=skill.created_at,
        updated_at=skill.updated_at,
    )


@router.get("/skills", response_model=List[MarketplaceSkillRead])
def list_marketplace_skills(
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
):
    skills = (
        session.query(MarketplaceSkill)
        .order_by(MarketplaceSkill.created_at.desc())
        .all()
    )
    return [_to_marketplace_skill_read(skill) for skill in skills]


@router.post("/skills/publish", response_model=MarketplaceSkillRead, status_code=status.HTTP_201_CREATED)
def publish_marketplace_skill(
    payload: MarketplaceSkillPublish,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
):
    workspace = session.get(Workspace, payload.workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    plugin_root = _resolve_plugin_root(workspace, payload.plugin_name)
    manifest = load_plugin_manifest(plugin_root) or {}
    display_name = manifest.get("name") or plugin_root.name

    try:
        archive = build_plugin_archive(plugin_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    skill = (
        session.query(MarketplaceSkill)
        .filter(
            MarketplaceSkill.owner_id == current_user.id,
            MarketplaceSkill.plugin_name == plugin_root.name,
        )
        .first()
    )

    if skill:
        skill.display_name = display_name
        skill.description = manifest.get("description")
        skill.version = manifest.get("version")
        skill.manifest = manifest
        skill.archive = archive
        skill.updated_at = datetime.now(timezone.utc)
    else:
        skill = MarketplaceSkill(
            plugin_name=plugin_root.name,
            display_name=display_name,
            description=manifest.get("description"),
            version=manifest.get("version"),
            manifest=manifest,
            owner_id=current_user.id,
            archive=archive,
        )
        session.add(skill)

    session.commit()
    session.refresh(skill)
    return _to_marketplace_skill_read(skill)


@router.post("/skills/{skill_id}/import", status_code=status.HTTP_201_CREATED)
def import_marketplace_skill(
    skill_id: UUID,
    payload: MarketplaceSkillImport,
    session: Session = Depends(get_session),
    current_user: User = Depends(get_current_user),
):
    workspace = session.get(Workspace, payload.workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    skill = session.get(MarketplaceSkill, skill_id)
    if not skill:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Marketplace skill not found")

    plugins_root = get_workspace_plugins_root(workspace)
    _ensure_within_workspace(workspace, plugins_root)

    plugin_name, manifest, _ = _install_plugin_archive(
        skill.archive,
        workspace=workspace,
        plugins_root=plugins_root,
    )

    logger.info("Imported marketplace skill %s into workspace %s", skill.id, workspace.id)

    return {
        "plugin_name": plugin_name,
        "manifest": manifest,
    }
