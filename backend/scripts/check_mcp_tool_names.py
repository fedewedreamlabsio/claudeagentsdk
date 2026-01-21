#!/usr/bin/env python3
from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Tuple

import httpx

SCRIPT_DIR = Path(__file__).resolve().parent
BACKEND_ROOT = SCRIPT_DIR.parent
SRC_ROOT = BACKEND_ROOT / "src"
if str(SRC_ROOT) not in sys.path:
    sys.path.insert(0, str(SRC_ROOT))

from claudeagentsdk.mcp import DEFAULT_MCP_SERVER_NAME_MAX_LEN, sanitize_mcp_servers  # noqa: E402
SECRET_PATTERN = re.compile(r"\$\{secret:([a-z0-9][a-z0-9-]{0,63})\}")


VALID_CHARS_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.:-]*$")


def _transform_mcp_config(mcp_data: Dict[str, Any]) -> Dict[str, dict]:
    if "mcpServers" in mcp_data and isinstance(mcp_data["mcpServers"], dict):
        entries = mcp_data["mcpServers"]
    else:
        entries = mcp_data

    processed: Dict[str, dict] = {}
    for name, config in entries.items():
        if not isinstance(config, dict):
            continue
        cfg = dict(config)
        if "type" not in cfg:
            if "url" in cfg:
                url = cfg["url"]
                if "n8n-mcp" in url or "n8n" in name.lower():
                    cfg["type"] = "http"
                elif "/sse" in url or url.endswith("/sse"):
                    cfg["type"] = "sse"
                else:
                    cfg["type"] = "http"
            elif "command" in cfg:
                cfg["type"] = "stdio"
        processed[name] = cfg
    return processed


def _load_secrets(raw: str | None) -> Dict[str, str]:
    if not raw:
        raw = os.getenv("MCP_SECRETS_JSON")
    if not raw:
        return {}
    if raw.startswith("@"):
        raw = Path(raw[1:]).read_text(encoding="utf-8")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        raise SystemExit("Invalid secrets JSON. Provide a JSON object or @path/to/file.json")
    if not isinstance(data, dict):
        raise SystemExit("Secrets JSON must be an object mapping secret names to values.")
    return {str(k): str(v) for k, v in data.items()}


def resolve_secret_placeholders(value: Any, secrets: Dict[str, str], missing: set[str]) -> Any:
    if isinstance(value, str):
        def repl(match: re.Match[str]) -> str:
            key = match.group(1)
            if key not in secrets:
                missing.add(key)
                return match.group(0)
            return secrets[key]

        return SECRET_PATTERN.sub(repl, value)

    if isinstance(value, dict):
        return {key: resolve_secret_placeholders(val, secrets, missing) for key, val in value.items()}

    if isinstance(value, list):
        return [resolve_secret_placeholders(item, secrets, missing) for item in value]

    return value


def _validate_name(name: str, max_len: int) -> List[str]:
    reasons: List[str] = []
    if not name:
        return ["empty"]
    if len(name) > max_len:
        reasons.append(f"too long ({len(name)}/{max_len})")
    if not (name[0].isalpha() or name[0] == "_"):
        reasons.append("must start with a letter or underscore")
    invalid = sorted({ch for ch in name if not (ch.isalnum() or ch in "_.:-")})
    if invalid:
        reasons.append(f"invalid chars: {''.join(invalid)}")
    if not VALID_CHARS_RE.match(name):
        reasons.append("regex mismatch")
    return reasons


def _parse_mcp_response(resp: httpx.Response) -> Dict[str, Any]:
    text = resp.text
    if "event: message" in text:
        for line in text.split("\n"):
            if line.startswith("data: "):
                return json.loads(line[6:])
        raise ValueError("No data payload found in SSE response.")
    return resp.json()


async def _fetch_mcp_tools(server_name: str, config: dict, timeout: float) -> List[str]:
    url = config.get("url")
    if not url:
        return []

    headers = config.get("headers", {})
    tools: List[str] = []

    async with httpx.AsyncClient(timeout=timeout) as client:
        init_resp = await client.post(
            url,
            headers={
                **headers,
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "claudeagentsdk-diagnostic", "version": "1.0"},
                },
            },
        )
        init_data = _parse_mcp_response(init_resp)
        if "error" in init_data:
            raise RuntimeError(f"{server_name} init error: {init_data['error']}")

        session_id = init_resp.headers.get("Mcp-Session-Id")
        list_headers = {
            **headers,
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if session_id:
            list_headers["Mcp-Session-Id"] = session_id

        list_resp = await client.post(
            url,
            headers=list_headers,
            json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        )
        list_data = _parse_mcp_response(list_resp)
        if "result" in list_data and "tools" in list_data["result"]:
            for tool in list_data["result"]["tools"]:
                tool_name = tool.get("name")
                if tool_name:
                    tools.append(str(tool_name))

    return tools


async def main() -> None:
    parser = argparse.ArgumentParser(description="Validate MCP tool names against provider limits.")
    parser.add_argument("--mcp", required=True, help="Path to .mcp.json (or another MCP config file).")
    parser.add_argument("--secrets-json", help="JSON string or @path for MCP secrets resolution.")
    parser.add_argument("--max-tool-name-len", type=int, default=64)
    parser.add_argument("--server-name-max-len", type=int, default=DEFAULT_MCP_SERVER_NAME_MAX_LEN)
    parser.add_argument("--timeout", type=float, default=10.0)
    args = parser.parse_args()

    config_path = Path(args.mcp).expanduser()
    if not config_path.exists():
        raise SystemExit(f"MCP config not found: {config_path}")

    config = json.loads(config_path.read_text(encoding="utf-8"))
    servers = _transform_mcp_config(config)
    if not servers:
        raise SystemExit("No MCP servers found in config.")

    secrets = _load_secrets(args.secrets_json)
    sanitized, mapping = sanitize_mcp_servers(servers, max_len=args.server_name_max_len)
    mapping_lookup = {src: dest for src, dest in mapping}

    if mapping:
        preview = ", ".join(f"{src} -> {dest}" for src, dest in mapping[:5])
        suffix = f", +{len(mapping) - 5} more" if len(mapping) > 5 else ""
        print(f"Sanitized server names: {preview}{suffix}")

    invalid_entries: List[Tuple[str, str, str, List[str]]] = []
    missing_secrets: List[Tuple[str, List[str]]] = []

    for server_name, cfg in servers.items():
        missing: set[str] = set()
        resolved = resolve_secret_placeholders(cfg, secrets, missing)
        if missing:
            missing_secrets.append((server_name, sorted(missing)))
            print(f"Skipping {server_name}: missing secrets {sorted(missing)}")
            continue

        server_type = resolved.get("type")
        if server_type not in {"http", "sse"}:
            print(f"Skipping {server_name}: MCP type {server_type} is not HTTP/SSE.")
            continue

        try:
            tools = await _fetch_mcp_tools(server_name, resolved, args.timeout)
        except Exception as exc:
            print(f"Failed to fetch tools from {server_name}: {exc}")
            continue

        sanitized_name = mapping_lookup.get(server_name, server_name)
        print(f"{server_name} ({server_type}) -> {len(tools)} tools")

        for tool_name in tools:
            tool_reasons = _validate_name(tool_name, args.max_tool_name_len)
            full_name = f"mcp__{sanitized_name}__{tool_name}"
            full_reasons = _validate_name(full_name, args.max_tool_name_len)
            reasons = tool_reasons + [f"full: {r}" for r in full_reasons]
            if reasons:
                invalid_entries.append((server_name, tool_name, full_name, reasons))

    if invalid_entries:
        print("\nInvalid tool names detected:")
        for server_name, tool_name, full_name, reasons in invalid_entries:
            reason_text = "; ".join(reasons)
            print(f"- {server_name}: {tool_name} -> {full_name} ({reason_text})")
        raise SystemExit(1)

    print("\nAll MCP tool names pass validation.")


if __name__ == "__main__":
    asyncio.run(main())
