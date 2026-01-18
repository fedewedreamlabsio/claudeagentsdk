from __future__ import annotations

import hashlib
import re
from typing import Dict, List, Set, Tuple


_INVALID_CHARS = re.compile(r"[^A-Za-z0-9_.:-]")
_STARTS_OK = re.compile(r"^[A-Za-z_]")
DEFAULT_MCP_SERVER_NAME_MAX_LEN = 24


def sanitize_mcp_server_name(
    name: str,
    used: Set[str],
    max_len: int = DEFAULT_MCP_SERVER_NAME_MAX_LEN,
) -> str:
    raw = (name or "").strip() or "mcp"
    safe = _INVALID_CHARS.sub("_", raw)
    if not safe:
        safe = "mcp"
    if not _STARTS_OK.match(safe):
        safe = f"mcp_{safe}"
    if len(safe) > max_len:
        digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:6]
        keep = max(1, max_len - 7)
        safe = f"{safe[:keep]}_{digest}"

    candidate = safe
    if candidate in used:
        digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:6]
        keep = max(1, max_len - 7)
        candidate = f"{safe[:keep]}_{digest}"
        suffix = 1
        while candidate in used:
            suffix_text = str(suffix)
            keep_len = max(1, max_len - (len(suffix_text) + 1))
            candidate = f"{safe[:keep_len]}_{suffix_text}"
            suffix += 1

    return candidate


def sanitize_mcp_servers(
    servers: Dict[str, dict],
    max_len: int = DEFAULT_MCP_SERVER_NAME_MAX_LEN,
) -> Tuple[Dict[str, dict], List[Tuple[str, str]]]:
    used: Set[str] = set()
    sanitized: Dict[str, dict] = {}
    mapping: List[Tuple[str, str]] = []

    for name, cfg in servers.items():
        safe_name = sanitize_mcp_server_name(name, used, max_len=max_len)
        sanitized[safe_name] = cfg
        used.add(safe_name)
        if safe_name != name:
            mapping.append((name, safe_name))

    return sanitized, mapping
