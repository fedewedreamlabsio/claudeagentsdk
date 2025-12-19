from __future__ import annotations

import json
from pathlib import Path
from typing import List, Optional

from .config import get_settings
from .models import Workspace


def get_workspace_plugins_root(workspace: Workspace) -> Path:
    """Return the plugins root directory for a workspace.

    All plugins for a workspace live under a fixed subdirectory of the
    workspace directory (e.g. ``<workspace_dir>/.claude-plugins``).
    """

    settings = get_settings()
    workspace_root = Path(workspace.directory_path).resolve()
    plugins_root = (workspace_root / getattr(settings, "workspace_plugins_subdir", ".claude-plugins")).resolve()

    # Ensure plugins_root is inside the workspace directory
    try:
        plugins_root.relative_to(workspace_root)
    except ValueError:  # pragma: no cover - configuration error
        raise ValueError("Plugins directory escapes workspace root")

    plugins_root.mkdir(parents=True, exist_ok=True)
    return plugins_root


def load_plugin_manifest(plugin_root: Path) -> Optional[dict]:
    """Load a plugin's manifest if present and valid.

    Returns the parsed JSON dictionary or ``None`` if the manifest is
    missing or invalid. Errors are intentionally non-fatal so that a
    broken plugin cannot crash the server.
    """

    manifest_path = plugin_root / ".claude-plugin" / "plugin.json"
    if not manifest_path.exists():
        return None

    try:
        text = manifest_path.read_text(encoding="utf-8")
        return json.loads(text)
    except Exception:
        return None


def discover_plugins(workspace: Workspace) -> List[Path]:
    """Discover valid plugin roots for a workspace.

    A plugin root is any direct child directory of the workspace
    plugins root that contains ``.claude-plugin/plugin.json``.
    """

    plugins_root = get_workspace_plugins_root(workspace)
    results: List[Path] = []

    for child in plugins_root.iterdir():
        if not child.is_dir():
            continue

        manifest = load_plugin_manifest(child)
        if manifest is None:
            continue

        results.append(child)

    return results
