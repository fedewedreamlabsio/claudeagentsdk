#!/usr/bin/env python3
"""Run backend and frontend validators sequentially."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def run_command(title: str, cmd: list[str] | str, cwd: Path, *, use_shell: bool = False) -> None:
    printable_cmd = cmd if isinstance(cmd, str) else ' '.join(cmd)
    print(f"\n==> {title}")
    print(f"$ {printable_cmd} (cwd={cwd})")
    try:
        result = subprocess.run(cmd, cwd=str(cwd), check=False, shell=use_shell)
    except FileNotFoundError as exc:  # pragma: no cover - setup issue
        print(f"Command failed to start: {exc}")
        raise SystemExit(1) from exc

    if result.returncode != 0:
        raise SystemExit(result.returncode)


def main() -> None:
    is_windows = os.name == "nt"

    run_command(
        "Backend tests (pytest)",
        "poetry run pytest" if is_windows else ["poetry", "run", "pytest"],
        ROOT / "backend",
        use_shell=is_windows,
    )

    frontend_cmd: list[str] | str
    use_shell = False
    if is_windows:
        frontend_cmd = "npx vitest run"
        use_shell = True
    else:
        frontend_cmd = ["npx", "vitest", "run"]

    run_command(
        "Frontend tests (vitest)",
        frontend_cmd,
        ROOT / "frontend",
        use_shell=use_shell,
    )

    runner_tests_dir = ROOT / "runner" / "tests"
    runner_tests = sorted(str(path) for path in runner_tests_dir.glob("*.test.js"))
    if not runner_tests:
        raise SystemExit("No runner tests found under runner/tests")

    run_command(
        "Runner tests (node --test)",
        ["node", "--test", *runner_tests],
        ROOT,
        use_shell=False,
    )


if __name__ == "__main__":
    main()
