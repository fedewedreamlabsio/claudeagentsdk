from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from typing import Any, Sequence

from .config import get_settings
from .models import Workspace


def get_workspace_cli_home(workspace: Workspace) -> Path:
    workspace_root = Path(workspace.directory_path).resolve()
    workspace_root.mkdir(parents=True, exist_ok=True)
    return workspace_root


def build_cli_env(workspace: Workspace, extra_env: dict[str, str] | None = None) -> dict[str, str]:
    env = os.environ.copy()
    if extra_env:
        env.update(extra_env)
    env["HOME"] = str(get_workspace_cli_home(workspace))
    env.setdefault("DISABLE_AUTOUPDATER", "true")
    return env


def run_claude_cli(
    workspace: Workspace,
    args: Sequence[str],
    *,
    timeout: int = 120,
    extra_env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    settings = get_settings()
    cmd = [settings.claude_cli_path, *args]
    return subprocess.run(
        cmd,
        cwd=workspace.directory_path,
        env=build_cli_env(workspace, extra_env),
        capture_output=True,
        text=True,
        check=True,
        timeout=timeout,
    )


def run_claude_cli_json(
    workspace: Workspace,
    args: Sequence[str],
    *,
    timeout: int = 120,
    extra_env: dict[str, str] | None = None,
) -> Any:
    result = run_claude_cli(workspace, args, timeout=timeout, extra_env=extra_env)
    output = result.stdout.strip()
    if not output:
        return {}
    try:
        return json.loads(output)
    except json.JSONDecodeError as exc:
        raise ValueError("Claude CLI returned invalid JSON") from exc
