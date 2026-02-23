import { Sandbox } from '@vercel/sandbox';
import { parseDurationMs } from '../lib/timeout.js';
import { extendSandboxTimeout } from '../lib/sandbox.js';

const BACKEND_URL = process.env.BACKEND_URL;
const RUNNER_TOKEN = process.env.RUNNER_TOKEN;
const RUNNER_INVOKE_TOKEN = process.env.RUNNER_INVOKE_TOKEN;
const SANDBOX_SNAPSHOT_ID = (process.env.SANDBOX_SNAPSHOT_ID || '').trim();
const HEARTBEAT_INTERVAL_MS = (() => {
  const parsed = Number.parseInt(process.env.RUNNER_HEARTBEAT_MS || '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 30000;
  return parsed;
})();

function getBackendApiBase() {
  if (!BACKEND_URL) return '';

  // Allow BACKEND_URL to be either the backend origin (recommended) or
  // already include /api. Normalize to origin.
  let base = BACKEND_URL.replace(/\/+$/, '');
  if (base.endsWith('/api')) base = base.slice(0, -4);
  return base;
}

function backendUrl(pathname) {
  const base = getBackendApiBase();
  return `${base}${pathname}`;
}

async function fetchJson(url, options) {
  const resp = await fetch(url, options);
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Request failed (${resp.status}) for ${url}: ${text}`);
  }
  return resp.json();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  if (!BACKEND_URL || !RUNNER_TOKEN || !RUNNER_INVOKE_TOKEN) {
    res.status(500).json({ error: 'BACKEND_URL, RUNNER_TOKEN, and RUNNER_INVOKE_TOKEN must be set' });
    return;
  }

  const invokeHeader = req.headers['x-runner-invoke-token'];
  if (!invokeHeader || invokeHeader !== RUNNER_INVOKE_TOKEN) {
    res.status(401).json({ error: 'Invalid runner invoke token' });
    return;
  }

  const { runId, timeout = '3h5m', vcpus = 2 } = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  const sandboxTimeoutMs = parseDurationMs(timeout);
  if (!runId) {
    res.status(400).json({ error: 'runId is required' });
    return;
  }

  const BACKEND_API_BASE = getBackendApiBase();
  console.log('[runner] invoked', {
    backendUrl: BACKEND_URL,
    backendApiBase: BACKEND_API_BASE,
    method: req.method,
    runId,
  });

  const headers = {
    'X-Runner-Token': RUNNER_TOKEN,
  };

  const run = await fetchJson(backendUrl(`/api/runs/${runId}/internal`), { headers });
  let sandbox;
  let reusedSandbox = false;
  let sandboxRetry = false;
  let snapshotUsed = false;

  const createSandbox = async ({ useSnapshot } = {}) => {
    const options = {
      resources: { vcpus },
      timeout: sandboxTimeoutMs,
      runtime: 'node22',
    };
    if (useSnapshot && SANDBOX_SNAPSHOT_ID) {
      options.source = { type: 'snapshot', snapshotId: SANDBOX_SNAPSHOT_ID };
    }
    return Sandbox.create(options);
  };

  const persistSandboxId = async () => fetch(backendUrl(`/api/runs/${runId}/status`), {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status: 'running', sandbox_id: sandbox.sandboxId, error_message: '' }),
  }).catch(() => null);

  const logRunnerEvent = async (content) => fetch(backendUrl(`/api/runs/${runId}/events`), {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ events: [{ type: 'log', payload: { content } }] }),
  }).catch(() => null);

  const isSandboxGone = (error) => {
    const status = error?.status || error?.statusCode || error?.code;
    if (status === 404 || status === 410) return true;
    const message = String(error?.message || '');
    return /(?:^|\s)(404|410)(?:\s|$)/.test(message) || /gone/i.test(message);
  };

  const writeSandboxFiles = async (files, fallbackFiles = files) => {
    try {
      await sandbox.writeFiles(files);
    } catch (error) {
      if (sandboxRetry || !isSandboxGone(error)) {
        throw error;
      }
      sandboxRetry = true;
      await logRunnerEvent('Sandbox expired. Recreating sandbox...\n');
      sandbox = await createSandbox();
      reusedSandbox = false;
      await persistSandboxId();
      await sandbox.writeFiles(fallbackFiles);
    }
  };

  if (run.sandbox_id) {
    try {
      sandbox = await Sandbox.get({ sandboxId: run.sandbox_id });
      reusedSandbox = true;
    } catch {
      sandbox = undefined;
    }
  }

  if (sandbox && reusedSandbox) {
    await extendSandboxTimeout(sandbox, sandboxTimeoutMs, async (message) => {
      await logRunnerEvent(`${message}\n`);
    });
  }

  if (!sandbox) {
    if (SANDBOX_SNAPSHOT_ID) {
      try {
        sandbox = await createSandbox({ useSnapshot: true });
        snapshotUsed = true;
      } catch (error) {
        const detail = error?.message ? ` (${error.message})` : '';
        await logRunnerEvent(`Sandbox snapshot ${SANDBOX_SNAPSHOT_ID} failed${detail}. Falling back to a fresh sandbox.\n`);
        sandbox = await createSandbox({ useSnapshot: false });
      }
    } else {
      sandbox = await createSandbox({ useSnapshot: false });
    }
  }

  // Persist sandbox_id for future runs (best-effort).
  await persistSandboxId();

  let shouldStopSandbox = true;

  try {
    const snapshotResp = await fetch(backendUrl(`/api/workspaces/${run.workspace_id}/snapshot/internal?include_hidden=true`), {
      headers,
    });
    if (!snapshotResp.ok) {
      throw new Error(`Failed to download snapshot (${snapshotResp.status})`);
    }

    const snapshotBytes = Buffer.from(await snapshotResp.arrayBuffer());

    await writeSandboxFiles([
      { path: '/vercel/sandbox/workspace.zip', content: snapshotBytes },
    ]);

const runAgentScript = String.raw`
import { query } from '@anthropic-ai/claude-agent-sdk';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';

const BACKEND_URL = ${JSON.stringify(BACKEND_API_BASE)};
const RUNNER_TOKEN = ${JSON.stringify(RUNNER_TOKEN)};
const RUN_ID = ${JSON.stringify(runId)};
const WORKSPACE_ID = ${JSON.stringify(run.workspace_id)};
const WORKSPACE_SESSION_ID = ${JSON.stringify(run.workspace_session_id || null)};
const PROMPT = ${JSON.stringify(run.input_message || '')};
const HEARTBEAT_INTERVAL_MS = ${JSON.stringify(HEARTBEAT_INTERVAL_MS)};
const SNAPSHOT_PATH = '/vercel/sandbox/workspace.zip';
const WORKSPACE_DIR = '/vercel/sandbox/workspace';
const TRIMMED_PROMPT = PROMPT.trim();
const SLASH_COMMAND = TRIMMED_PROMPT.startsWith('/') ? TRIMMED_PROMPT.split(/\s+/)[0] : null;
const IS_SLASH_COMMAND = Boolean(SLASH_COMMAND);
const WORKSPACE_ID_LOWER = String(WORKSPACE_ID || '').toLowerCase();
const SCHEDULE_ENDPOINT_PATTERN = /\/api\/workspaces\/([0-9a-fA-F-]{36})\/schedules(?:[/?#]|$)/g;

function findMismatchedScheduleWorkspaceId(toolName, toolInput) {
  if (toolName !== 'Bash') return null;
  const command = toolInput && typeof toolInput.command === 'string' ? toolInput.command : '';
  if (!command) return null;

  SCHEDULE_ENDPOINT_PATTERN.lastIndex = 0;
  let match = null;
  while ((match = SCHEDULE_ENDPOINT_PATTERN.exec(command)) !== null) {
    const candidate = String(match[1] || '').toLowerCase();
    if (!candidate || !WORKSPACE_ID_LOWER) continue;
    if (candidate !== WORKSPACE_ID_LOWER) {
      return String(match[1] || '');
    }
  }
  return null;
}

function buildWorkspaceMismatchMessage(foundWorkspaceId) {
  return (
    'Blocked tool call: schedule endpoint workspace ID ' + foundWorkspaceId
    + ' does not match this run workspace ID ' + WORKSPACE_ID + '. '
    + 'Use $CLAUDEAGENTSDK_SCHEDULES_URL or $CLAUDEAGENTSDK_WORKSPACE_ID.'
  );
}

function buildBlockedPreToolResponse(reason) {
  return {
    continue: false,
    decision: 'block',
    reason,
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
      additionalContext: 'Use workspace-scoped scheduling env vars to avoid cross-workspace writes.',
    },
  };
}

async function fetchJson(url, options) {
  const resp = await fetchWithRetry(url, options);
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error('Request failed (' + resp.status + '): ' + text);
  }
  return resp.json();
}

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(
  url,
  options,
  { retries = 4, backoffMs = 500, timeoutMs = 10000 } = {},
) {
  let attempt = 0;
  while (true) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...options, signal: controller.signal });
      if (!resp.ok && RETRYABLE_STATUSES.has(resp.status) && attempt < retries) {
        throw new Error('Retryable response ' + resp.status);
      }
      return resp;
    } catch (error) {
      if (attempt >= retries) {
        throw error;
      }
      const delay = Math.min(backoffMs * (2 ** attempt), 8000);
      await sleep(delay);
      attempt += 1;
    } finally {
      clearTimeout(timeout);
    }
  }
}

async function postEvents(events) {
  if (!events.length) return;
  try {
    const resp = await fetchWithRetry(
      BACKEND_URL + '/api/runs/' + RUN_ID + '/events',
      {
        method: 'POST',
        headers: {
          'X-Runner-Token': RUNNER_TOKEN,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ events })
      },
      { retries: 3, backoffMs: 500, timeoutMs: 10000 },
    );
    if (!resp.ok) {
      throw new Error('Run event post failed (' + resp.status + ')');
    }
  } catch (error) {
    console.warn('[runner] failed to post events', error?.message || error);
  }
}

let hasCommandFeedback = false;

async function postSystemEvent(payload) {
  if (!payload) return;
  const content = typeof payload.content === 'string' ? payload.content.trim() : '';
  if (content) {
    hasCommandFeedback = true;
  }
  await postEvents([{ type: 'system', payload }]);
}

async function setStatus(status, extra = {}) {
  try {
    const resp = await fetchWithRetry(
      BACKEND_URL + '/api/runs/' + RUN_ID + '/status',
      {
        method: 'POST',
        headers: {
          'X-Runner-Token': RUNNER_TOKEN,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ status, ...extra })
      },
      { retries: 5, backoffMs: 750, timeoutMs: 10000 },
    );
    if (!resp.ok) {
      throw new Error('Status update failed (' + resp.status + ')');
    }
  } catch (error) {
    console.warn('[runner] failed to update status', error?.message || error);
  }
}

async function storeAssistant(content) {
  if (!WORKSPACE_SESSION_ID) {
    return;
  }
  try {
    const resp = await fetchWithRetry(
      BACKEND_URL + '/api/runs/' + RUN_ID + '/assistant/internal',
      {
        method: 'POST',
        headers: {
          'X-Runner-Token': RUNNER_TOKEN,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ content })
      },
      { retries: 4, backoffMs: 750, timeoutMs: 10000 },
    );
    if (!resp.ok) {
      throw new Error('Assistant store failed (' + resp.status + ')');
    }
  } catch (error) {
    console.warn('[runner] failed to store assistant message', error?.message || error);
  }
}

function extractText(message) {
  const content = message?.content;
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('');
  }
  return '';
}

function extractResultText(result) {
  if (!result) return '';
  if (typeof result === 'string') return result;
  if (typeof result === 'object') {
    if (typeof result.text === 'string') return result.text;
    if (typeof result.message === 'string') return result.message;
    const content = result.message?.content ?? result.content;
    const extracted = extractText({ content });
    if (extracted) return extracted;
  }
  try {
    return JSON.stringify(result, null, 2);
  } catch {
    return '';
  }
}

let lastSlashCommandsKey = null;

const MCP_SERVER_NAME_MAX_LEN = Number.parseInt(process.env.MCP_SERVER_NAME_MAX_LEN || '', 10) || 24;

function sanitizeMcpServerName(rawName, used) {
  const raw = String(rawName || '').trim() || 'mcp';
  let safe = raw.replace(/[^A-Za-z0-9_.:-]/g, '_');
  if (!safe) {
    safe = 'mcp';
  }
  if (!/^[A-Za-z_]/.test(safe)) {
    safe = 'mcp_' + safe;
  }
  if (safe.length > MCP_SERVER_NAME_MAX_LEN) {
    const digest = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 6);
    const keep = Math.max(1, MCP_SERVER_NAME_MAX_LEN - 7);
    safe = safe.slice(0, keep) + '_' + digest;
  }
  let candidate = safe;
  if (used.has(candidate)) {
    const digest = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 6);
    const keep = Math.max(1, MCP_SERVER_NAME_MAX_LEN - 7);
    candidate = safe.slice(0, keep) + '_' + digest;
    let suffix = 1;
    while (used.has(candidate)) {
      const suffixText = String(suffix);
      const keepLen = Math.max(1, MCP_SERVER_NAME_MAX_LEN - (suffixText.length + 1));
      candidate = safe.slice(0, keepLen) + '_' + suffixText;
      suffix += 1;
    }
  }
  used.add(candidate);
  return candidate;
}

function sanitizeMcpServers(servers) {
  const used = new Set();
  const mapping = [];
  const sanitized = {};
  for (const [name, cfg] of Object.entries(servers || {})) {
    const safeName = sanitizeMcpServerName(name, used);
    sanitized[safeName] = cfg;
    if (safeName !== name) {
      mapping.push({ from: name, to: safeName });
    }
  }
  return { sanitized, mapping };
}

function extractSlashCommands(msg) {
  const candidates = [
    msg?.slash_commands,
    msg?.slashCommands,
    msg?.message?.slash_commands,
    msg?.message?.slashCommands,
    msg?.result?.slash_commands,
    msg?.result?.slashCommands,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate) && candidate.length) {
      return candidate;
    }
  }
  return null;
}

async function maybePublishSlashCommands(msg) {
  const slashCommands = extractSlashCommands(msg);
  if (!slashCommands) return;
  let key = '';
  try {
    key = JSON.stringify(slashCommands);
  } catch {
    key = String(slashCommands.length);
  }
  if (key && key === lastSlashCommandsKey) return;
  lastSlashCommandsKey = key;
  await postSystemEvent({ subtype: 'init', slash_commands: slashCommands });
}

function transformMcpConfig(data) {
  const entries = (data && typeof data === 'object' && data.mcpServers && typeof data.mcpServers === 'object') ? data.mcpServers : data;
  if (!entries || typeof entries !== 'object') return undefined;
  const processed = {};
  for (const [name, cfg] of Object.entries(entries)) {
    if (!cfg || typeof cfg !== 'object') continue;
    const copy = { ...cfg };
    if (!copy.type) {
      if (copy.url) copy.type = 'http';
      else if (copy.command) copy.type = 'stdio';
    }
    processed[name] = copy;
  }
  return processed;
}

const MCP_SECRET_PATTERN = /\$\{secret:([a-z0-9][a-z0-9-]{0,63})\}/g;

function resolveSecretValue(value, secrets, missing) {
  if (typeof value === 'string') {
    return value.replace(MCP_SECRET_PATTERN, (match, key) => {
      if (!Object.prototype.hasOwnProperty.call(secrets, key)) {
        missing.add(key);
        return match;
      }
      return secrets[key];
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveSecretValue(item, secrets, missing));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, val]) => [key, resolveSecretValue(val, secrets, missing)])
    );
  }
  return value;
}

function resolveMcpServers(servers, secrets) {
  const resolved = {};
  const missing = [];
  for (const [name, cfg] of Object.entries(servers || {})) {
    const missingNames = new Set();
    const resolvedCfg = resolveSecretValue(cfg, secrets, missingNames);
    if (missingNames.size > 0) {
      missing.push({ name, missing: Array.from(missingNames) });
      continue;
    }
    resolved[name] = resolvedCfg;
  }
  return { resolved, missing };
}

function buildSystemPrompt(mode, appendText, customText) {
  const normalizedMode = String(mode || 'default').toLowerCase();
  const append = String(appendText || '').trim();
  const custom = String(customText || '').trim();

  if (normalizedMode === 'custom' && custom) {
    return custom;
  }
  if (normalizedMode === 'append' && append) {
    return { type: 'preset', preset: 'claude_code', append };
  }
  return { type: 'preset', preset: 'claude_code' };
}

function formatCompactMessage(meta) {
  const preTokens = meta?.pre_tokens;
  const trigger = meta?.trigger;
  const parts = [];
  parts.push('Compaction completed.');
  if (preTokens) {
    parts.push('Previous tokens: ' + preTokens + '.');
  }
  if (trigger) {
    parts.push('Trigger: ' + trigger + '.');
  }
  return parts.join(' ');
}

async function main() {
  if (!TRIMMED_PROMPT) {
    throw new Error('Missing prompt');
  }

  await fs.mkdir(WORKSPACE_DIR, { recursive: true });

  const zip = new AdmZip(SNAPSHOT_PATH);
  zip.extractAllTo(WORKSPACE_DIR, true);

  const env = await fetchJson(BACKEND_URL + '/api/runs/' + RUN_ID + '/env/internal', {
    headers: { 'X-Runner-Token': RUNNER_TOKEN }
  });
  const {
    SYSTEM_PROMPT_MODE,
    SYSTEM_PROMPT_APPEND,
    SYSTEM_PROMPT_CUSTOM,
    ...envVars
  } = env || {};
  envVars.CLAUDEAGENTSDK_WORKSPACE_ID = envVars.CLAUDEAGENTSDK_WORKSPACE_ID || WORKSPACE_ID;
  envVars.CLAUDEAGENTSDK_BACKEND_URL = envVars.CLAUDEAGENTSDK_BACKEND_URL || BACKEND_URL;
  envVars.CLAUDEAGENTSDK_SCHEDULES_URL = envVars.CLAUDEAGENTSDK_SCHEDULES_URL || (BACKEND_URL + '/api/workspaces/' + WORKSPACE_ID + '/schedules');

  let mcpSecrets = {};
  if (env.MCP_SECRETS_JSON) {
    try {
      mcpSecrets = JSON.parse(env.MCP_SECRETS_JSON);
    } catch {
      mcpSecrets = {};
    }
  }

  const homeDir = WORKSPACE_DIR;

  let mcpServers;
  try {
    const mcpRaw = await fs.readFile(path.join(WORKSPACE_DIR, '.mcp.json'), 'utf-8');
    mcpServers = transformMcpConfig(JSON.parse(mcpRaw));
  } catch {
    mcpServers = undefined;
  }

  if (mcpServers) {
    const resolved = resolveMcpServers(mcpServers, mcpSecrets);
    mcpServers = Object.keys(resolved.resolved).length ? resolved.resolved : undefined;
    if (resolved.missing.length) {
      const detail = resolved.missing
        .map((entry) => entry.name + ' (' + entry.missing.join(', ') + ')')
        .join('; ');
      await postEvents([{ type: 'log', payload: { content: 'Skipping MCP server(s) with missing secrets: ' + detail + '\n' } }]);
    }
    if (mcpServers) {
      const normalized = sanitizeMcpServers(mcpServers);
      mcpServers = Object.keys(normalized.sanitized).length ? normalized.sanitized : undefined;
      if (normalized.mapping.length) {
        const preview = normalized.mapping
          .slice(0, 5)
          .map((entry) => entry.from + ' -> ' + entry.to)
          .join(', ');
        const suffix = normalized.mapping.length > 5
          ? ', +' + (normalized.mapping.length - 5) + ' more'
          : '';
        await postEvents([
          {
            type: 'log',
            payload: { content: 'Adjusted MCP server names for tool compatibility: ' + preview + suffix + '\n' },
          },
        ]);
      }
    }
  }

  const baseUrl = envVars.ANTHROPIC_BASE_URL || '';
  const baseHost = baseUrl ? (() => {
    try {
      return new URL(baseUrl).host;
    } catch {
      return baseUrl;
    }
  })() : '';
  const isOpenRouter = baseHost.includes('openrouter.ai');
  if (mcpServers && isOpenRouter) {
    await postEvents([
      {
        type: 'log',
        payload: {
          content: 'OpenRouter detected. MCP servers are disabled to avoid tool schema incompatibilities.\n',
        },
      },
    ]);
    mcpServers = undefined;
  }
  const providerSummary = [
    'ANTHROPIC_API_KEY=' + (envVars.ANTHROPIC_API_KEY ? 'set' : 'unset'),
    'ANTHROPIC_AUTH_TOKEN=' + (envVars.ANTHROPIC_AUTH_TOKEN ? 'set' : 'unset'),
    'ANTHROPIC_BASE_URL=' + (baseHost || 'unset'),
    'ANTHROPIC_MODEL=' + (envVars.ANTHROPIC_MODEL || 'unset'),
    'MAX_THINKING_TOKENS=' + (envVars.MAX_THINKING_TOKENS || 'unset'),
  ].join(' ');
  await postEvents([{ type: 'log', payload: { content: 'Provider env: ' + providerSummary + '\n' } }]);

  await setStatus('running', { error_message: '' });
  await postEvents([{ type: 'log', payload: { content: 'Sandbox hydrated. Starting agent...\n' } }]);

  const systemPromptConfig = buildSystemPrompt(
    SYSTEM_PROMPT_MODE,
    SYSTEM_PROMPT_APPEND,
    SYSTEM_PROMPT_CUSTOM,
  );

  const q = query({
    prompt: PROMPT,
    options: {
      cwd: WORKSPACE_DIR,
      // Hotfix: stale transcript state can trigger Anthropic 400
      // invalid data in redacted_thinking block and abort runs.
      // Prefer fresh execution until transcript migration is handled.
      continue: false,
      permissionMode: 'bypassPermissions',
      includePartialMessages: false,
      mcpServers,
      env: {
        ...process.env,
        ...envVars,
        HOME: homeDir,
        DISABLE_AUTOUPDATER: 'true',
      },
      systemPrompt: systemPromptConfig,
      settingSources: ['project'],  // Load CLAUDE.md and skills from workspace
      tools: { type: 'preset', preset: 'claude_code' },
      allowedTools: ['*'],  // Enable all tools including Skill
      hooks: {
        PreToolUse: [{
          hooks: [async (input, toolUseID) => {
            const eventId = toolUseID || ('tool-' + Date.now());
            const mismatchedWorkspaceId = findMismatchedScheduleWorkspaceId(input?.tool_name, input?.tool_input);
            if (mismatchedWorkspaceId) {
              const reason = buildWorkspaceMismatchMessage(mismatchedWorkspaceId);
              await postEvents([
                {
                  type: 'tool_event',
                  payload: {
                    event_id: eventId,
                    tool_name: input.tool_name,
                    tool_input: input.tool_input,
                    error: reason,
                    status: 'error',
                  },
                },
                {
                  type: 'system',
                  payload: {
                    subtype: 'workspace_guard',
                    content: reason,
                  },
                },
              ]);
              return buildBlockedPreToolResponse(reason);
            }
            await postEvents([{ type: 'tool_event', payload: { event_id: eventId, tool_name: input.tool_name, tool_input: input.tool_input, status: 'running' } }]);
            return { continue: true };
          }]
        }],
        PostToolUse: [{
          hooks: [async (input, toolUseID) => {
            const eventId = toolUseID || ('tool-' + Date.now());
            await postEvents([{ type: 'tool_event', payload: { event_id: eventId, tool_name: input.tool_name, tool_input: input.tool_input, tool_output: input.tool_response, status: 'completed' } }]);
            return { continue: true };
          }]
        }],
        PostToolUseFailure: [{
          hooks: [async (input, toolUseID) => {
            const eventId = toolUseID || ('tool-' + Date.now());
            await postEvents([{ type: 'tool_event', payload: { event_id: eventId, tool_name: input.tool_name, tool_input: input.tool_input, error: input.error, status: 'error' } }]);
            return { continue: true };
          }]
        }]
      }
    }
  });

  let assistantText = '';
  let totalCostUsd = 0;
  let isError = false;
  let errors = [];

  let compactNoticeSent = false;
  let clearNoticeSent = false;

  const heartbeatTimer = HEARTBEAT_INTERVAL_MS > 0
    ? setInterval(() => {
      void postEvents([{ type: 'heartbeat', payload: { at: new Date().toISOString() } }]);
    }, HEARTBEAT_INTERVAL_MS)
    : null;

  try {
    for await (const msg of q) {
      await maybePublishSlashCommands(msg);
      if (msg.type === 'assistant') {
        const chunk = extractText(msg.message);
        if (chunk) {
          assistantText += chunk;
          if (IS_SLASH_COMMAND) {
            hasCommandFeedback = true;
          }
          await postEvents([{ type: 'text', payload: { content: chunk } }]);
        }
      }

      if (msg.type === 'system') {
        if (IS_SLASH_COMMAND && msg.subtype === 'compact_boundary' && !compactNoticeSent) {
          compactNoticeSent = true;
          await postSystemEvent({
            subtype: msg.subtype,
            content: formatCompactMessage(msg.compact_metadata),
          });
        }
        if (IS_SLASH_COMMAND && SLASH_COMMAND === '/clear' && msg.subtype === 'init' && !clearNoticeSent) {
          clearNoticeSent = true;
          await postSystemEvent({
            subtype: msg.subtype,
            content: 'Conversation cleared.',
          });
        }
      }

      if (msg.type === 'result') {
        totalCostUsd = msg.total_cost_usd || 0;
        isError = !!msg.is_error;
        if (msg.subtype !== 'success') {
          errors = msg.errors || [];
        }
        if (IS_SLASH_COMMAND) {
          const resultText = extractResultText(msg.result).trim();
          if (resultText) {
            assistantText = assistantText
              ? assistantText + '\n' + resultText
              : resultText;
            hasCommandFeedback = true;
            await postEvents([{ type: 'text', payload: { content: resultText } }]);
          }
          if (msg.is_error && errors.length) {
            await postSystemEvent({ content: errors.join('\n'), command: SLASH_COMMAND });
          }
        }
      }
    }
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
  }

  if (IS_SLASH_COMMAND && !assistantText.trim() && !hasCommandFeedback) {
    await postSystemEvent({
      content: 'Command ' + SLASH_COMMAND + ' completed.',
      command: SLASH_COMMAND,
    });
  }

  const finalText = assistantText.trim();
  if (finalText) {
    await storeAssistant(finalText);
  }

  const outZip = new AdmZip();
  outZip.addLocalFolder(WORKSPACE_DIR);
  const outBytes = outZip.toBuffer();

  const form = new FormData();
  form.append('file', new Blob([outBytes]), 'workspace.zip');
  await fetch(BACKEND_URL + '/api/workspaces/' + WORKSPACE_ID + '/snapshot/internal', {
    method: 'POST',
    headers: { 'X-Runner-Token': RUNNER_TOKEN },
    body: form
  });

  if (isError) {
    await setStatus('error', { error_message: errors.join('\n') || 'Agent run failed', total_cost_usd: totalCostUsd });
  } else {
    await setStatus('completed', { total_cost_usd: totalCostUsd, error_message: '' });
  }
}

main().catch(async (error) => {
  await postEvents([{ type: 'error', payload: { message: error?.message || 'Runner failed' } }]);
  await setStatus('error', { error_message: error?.message || 'Runner failed' });
  process.exit(1);
});
`;

    const bootstrapScript = String.raw`
import { execSync } from 'node:child_process';

const BACKEND_URL = ${JSON.stringify(BACKEND_API_BASE)};
const RUNNER_TOKEN = ${JSON.stringify(RUNNER_TOKEN)};
const RUN_ID = ${JSON.stringify(runId)};

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(
  url,
  options,
  { retries = 3, backoffMs = 500, timeoutMs = 10000 } = {},
) {
  let attempt = 0;
  while (true) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...options, signal: controller.signal });
      if (!resp.ok && RETRYABLE_STATUSES.has(resp.status) && attempt < retries) {
        throw new Error('Retryable response ' + resp.status);
      }
      return resp;
    } catch (error) {
      if (attempt >= retries) {
        throw error;
      }
      const delay = Math.min(backoffMs * (2 ** attempt), 8000);
      await sleep(delay);
      attempt += 1;
    } finally {
      clearTimeout(timeout);
    }
  }
}

async function postEvents(events) {
  if (!events.length) return;
  try {
    const resp = await fetchWithRetry(
      BACKEND_URL + '/api/runs/' + RUN_ID + '/events',
      {
        method: 'POST',
        headers: {
          'X-Runner-Token': RUNNER_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ events }),
      },
    );
    if (!resp.ok) {
      throw new Error('Run event post failed (' + resp.status + ')');
    }
  } catch (error) {
    console.warn('[runner] failed to post bootstrap events', error?.message || error);
  }
}

async function setStatus(status, extra = {}) {
  try {
    const resp = await fetchWithRetry(
      BACKEND_URL + '/api/runs/' + RUN_ID + '/status',
      {
        method: 'POST',
        headers: {
          'X-Runner-Token': RUNNER_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status, ...extra }),
      },
      { retries: 4, backoffMs: 750, timeoutMs: 10000 },
    );
    if (!resp.ok) {
      throw new Error('Status update failed (' + resp.status + ')');
    }
  } catch (error) {
    console.warn('[runner] failed to update bootstrap status', error?.message || error);
  }
}

function run(cmd) {
  try {
    execSync(cmd, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });
  } catch (error) {
    const stdout = error?.stdout ? String(error.stdout) : '';
    const stderr = error?.stderr ? String(error.stderr) : '';
    const detail = [stdout, stderr].filter(Boolean).join('\n').trim();
    const message = detail ? cmd + ' failed:\n' + detail : cmd + ' failed';
    throw new Error(message);
  }
}

async function main() {
  await setStatus('running', { error_message: '' });
  await postEvents([{ type: 'log', payload: { content: 'Bootstrapping sandbox (npm install)...\n' } }]);

  process.chdir('/vercel/sandbox');

  // Ensure basic network tooling exists inside the sandbox.
  try {
    execSync('command -v curl', { stdio: 'ignore' });
  } catch {
    await postEvents([{ type: 'log', payload: { content: 'Installing curl (dnf)...\n' } }]);
    run('sudo dnf install -y curl ca-certificates');
  }

  // Quick outbound connectivity check.
  // Do not hard-fail here: some sandbox environments restrict arbitrary
  // egress domains even when backend + provider traffic is still allowed.
  await postEvents([{ type: 'log', payload: { content: 'Testing outbound network...\n' } }]);
  try {
    const status = execSync(
      "node -e \"fetch('https://example.com').then(r=>{console.log(r.status);process.exit(r.ok?0:2)}).catch(e=>{console.error(e&&e.message?e.message:String(e));process.exit(1)})\"",
      { stdio: ['ignore', 'pipe', 'pipe'], env: process.env },
    )
      .toString()
      .trim();
    await postEvents([{ type: 'log', payload: { content: 'Outbound network OK (example.com status ' + status + ').\n' } }]);
  } catch (error) {
    const stdout = error?.stdout ? String(error.stdout) : '';
    const stderr = error?.stderr ? String(error.stderr) : '';
    const detail = [stdout, stderr].filter(Boolean).join('\n').trim();
    await postEvents([
      {
        type: 'log',
        payload: {
          content: 'Outbound network check failed (' + (detail || 'unknown error') + '). Continuing bootstrap.\n',
        },
      },
    ]);
  }

  try {
    execSync('test -f /vercel/sandbox/package.json');
  } catch {
    run('npm init -y');
  }

  try {
    execSync('test -f /vercel/sandbox/node_modules/@anthropic-ai/claude-agent-sdk/package.json');
    await postEvents([{ type: 'log', payload: { content: 'Agent SDK deps already present. Skipping npm install.\n' } }]);
  } catch {
    await postEvents([{ type: 'log', payload: { content: 'Installing Agent SDK deps...\n' } }]);
    run('npm install @anthropic-ai/claude-agent-sdk adm-zip');
  }

  try {
    execSync('claude --version', { stdio: 'ignore' });
    await postEvents([{ type: 'log', payload: { content: 'claude-code already installed. Skipping.\n' } }]);
  } catch {
    await postEvents([{ type: 'log', payload: { content: 'Installing claude-code CLI...\n' } }]);
    run('sudo npm install -g @anthropic-ai/claude-code');
  }

  await postEvents([{ type: 'log', payload: { content: 'Starting agent...\n' } }]);
  run('node run-agent.mjs');
}

main().catch(async (error) => {
  const message = error?.message || 'Runner bootstrap failed';
  try {
    await postEvents([{ type: 'error', payload: { message } }]);
    await setStatus('error', { error_message: message });
  } catch {}
  process.exit(1);
});
`;

    await writeSandboxFiles(
      [
        { path: '/vercel/sandbox/run-agent.mjs', content: Buffer.from(runAgentScript) },
        { path: '/vercel/sandbox/bootstrap.mjs', content: Buffer.from(bootstrapScript) },
      ],
      [
        { path: '/vercel/sandbox/workspace.zip', content: snapshotBytes },
        { path: '/vercel/sandbox/run-agent.mjs', content: Buffer.from(runAgentScript) },
        { path: '/vercel/sandbox/bootstrap.mjs', content: Buffer.from(bootstrapScript) },
      ],
    );

    // Best-effort: let the user know the runner was invoked.
    await fetch(backendUrl(`/api/runs/${runId}/events`), {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        events: [
          {
            type: 'log',
            payload: {
              content: reusedSandbox
                ? `Runner invoked. Reusing sandbox ${sandbox.sandboxId}.\n`
                : snapshotUsed
                  ? `Runner invoked (sandbox ${sandbox.sandboxId}) from snapshot ${SANDBOX_SNAPSHOT_ID}. Bootstrapping...\n`
                  : `Runner invoked (sandbox ${sandbox.sandboxId}). Bootstrapping...\n`,
            },
          },
        ],
      }),
    }).catch(() => null);

    const sandboxBackendPreflight = `
const https = require('https');
const http = require('http');
const { URL } = require('url');

const BACKEND = ${JSON.stringify(BACKEND_API_BASE)};
const RUN_ID = ${JSON.stringify(runId)};
const TOKEN = ${JSON.stringify(RUNNER_TOKEN)};

const payload = JSON.stringify({
  events: [
    {
      type: 'log',
      payload: { content: 'Sandbox network preflight OK. Launching bootstrap...\\n' },
    },
  ],
});

const target = new URL(BACKEND + '/api/runs/' + RUN_ID + '/events');
const lib = target.protocol === 'https:' ? https : http;

const req = lib.request(
  {
    method: 'POST',
    hostname: target.hostname,
    port: target.port || undefined,
    path: target.pathname + target.search,
    headers: {
      'X-Runner-Token': TOKEN,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
    },
  },
  (res) => {
    res.resume();
    res.on('end', () => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        console.error('preflight status', res.statusCode);
        process.exit(2);
      }
      console.log('preflight status', res.statusCode);
    });
  }
);

req.on('error', (err) => {
  console.error('preflight error', err && err.message ? err.message : String(err));
  process.exit(1);
});

req.write(payload);
req.end();
`;

    // If the sandbox can't call back to the backend, the run will appear stuck.
    // This preflight makes that failure mode visible immediately.
    await sandbox.runCommand({
      cmd: 'node',
      args: ['-e', sandboxBackendPreflight],
    });

    // Validate scripts parse before detaching (syntax errors would otherwise be silent).
    await sandbox.runCommand({ cmd: 'node', args: ['--check', '/vercel/sandbox/bootstrap.mjs'] });
    await sandbox.runCommand({ cmd: 'node', args: ['--check', '/vercel/sandbox/run-agent.mjs'] });

    // Launch bootstrap using Sandbox's detached command mode (preferred over shell "&").
    const bootstrapCmd = await sandbox.runCommand({
      cmd: 'node',
      args: ['bootstrap.mjs'],
      cwd: '/vercel/sandbox',
      detached: true,
    });

    await fetch(backendUrl(`/api/runs/${runId}/events`), {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        events: [
          {
            type: 'log',
            payload: {
              content: `Bootstrap command started (cmdId ${bootstrapCmd.cmdId}).\n`,
            },
          },
        ],
      }),
    }).catch(() => null);

    // If the command fails instantly (e.g. wrong cwd / missing file), surface that quickly.
    try {
      const maybeFinished = await bootstrapCmd.wait({ signal: AbortSignal.timeout(3000) });
      if (maybeFinished.exitCode != null && maybeFinished.exitCode !== 0) {
        const stdout = await maybeFinished.stdout().catch(() => '');
        const stderr = await maybeFinished.stderr().catch(() => '');
        const detail = [stdout, stderr].filter(Boolean).join('\n').trim();

        await fetch(backendUrl(`/api/runs/${runId}/events`), {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            events: [
              {
                type: 'error',
                payload: {
                  message: detail || `bootstrap.mjs exited with code ${maybeFinished.exitCode}`,
                },
              },
            ],
          }),
        }).catch(() => null);

        await fetch(backendUrl(`/api/runs/${runId}/status`), {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            status: 'error',
            error_message: detail || `bootstrap.mjs exited with code ${maybeFinished.exitCode}`,
          }),
        }).catch(() => null);
      }
    } catch {
      // Expected: still running.
    }

    shouldStopSandbox = false;

    res.status(202).json({ ok: true, sandboxId: sandbox.sandboxId });
  } catch (error) {
    await fetch(backendUrl(`/api/runs/${runId}/status`), {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'error', error_message: error?.message || 'Runner failed' }),
    }).catch(() => null);

    res.status(500).json({ error: error?.message || 'Runner failed' });
  } finally {
    if (shouldStopSandbox) {
      await sandbox.stop().catch(() => null);
    }
  }
}
