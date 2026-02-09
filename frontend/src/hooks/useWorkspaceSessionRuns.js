import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';

import { api } from '../api/client.js';
import useWorkspaceSessionStore from '../store/useWorkspaceSessionStore.js';
import { normalizeSlashCommands } from '../utils/slashCommands.js';

const apiBase =
  import.meta.env.VITE_API_URL ||
  (typeof __API_URL__ !== 'undefined' ? __API_URL__ : 'http://localhost:8000');

const convertMessage = (message) => ({
  id: message.id,
  role: message.role,
  content: message.content,
  createdAt: message.created_at,
  streaming: false,
});

const convertToolEvent = (event) => ({
  id: event.id,
  toolName: event.tool_name,
  status: event.status,
  createdAt: event.created_at,
  input: event.input,
  output: event.output,
});

const TOOL_EVENT_CAP = 20;
const DEFAULT_MESSAGE_LIMIT = 50;
const MAX_MESSAGE_LIMIT = 500;
const ACTIVE_RUN_STORAGE_KEY = 'workspace-active-runs';
const IDLE_RECONNECT_MS = 30000;
const IDLE_STATUS_CHECK_MS = 20000;
const IDLE_CHECK_INTERVAL_MS = 5000;
const readEnvMs = (value, fallback) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
};

const STALE_QUEUED_TIMEOUT_MS = 60000; // Runs stuck in QUEUED for > 60s are considered failed
const STALE_RUNNING_NO_EVENTS_MS = readEnvMs(
  import.meta.env.VITE_RUN_STALE_HARD_MS,
  10 * 60 * 1000,
); // Hard cap for long-running runs with no events
const STALE_RUNNING_NO_STREAM_MS = readEnvMs(
  import.meta.env.VITE_RUN_STALE_SOFT_MS,
  2 * 60 * 1000,
); // Soft cap if stream is also silent
const MAX_SSE_BUFFER = 4 * 1024 * 1024;
const MAX_RECONNECT_ATTEMPTS = 10;
const storage =
  typeof window !== 'undefined' ? window.localStorage : undefined;
const SLASH_COMMANDS_STORAGE_PREFIX = 'workspace-slash-commands:';

const slashCommandsKeyFor = (workspaceId) =>
  workspaceId ? `${SLASH_COMMANDS_STORAGE_PREFIX}${workspaceId}` : null;

const loadCachedSlashCommands = (workspaceId) => {
  if (!storage) return [];
  const key = slashCommandsKeyFor(workspaceId);
  if (!key) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return normalizeSlashCommands(parsed);
  } catch {
    return [];
  }
};

const storeSlashCommands = (workspaceId, commands) => {
  if (!storage) return;
  const key = slashCommandsKeyFor(workspaceId);
  if (!key) return;
  try {
    storage.setItem(key, JSON.stringify(commands));
  } catch {
    // Ignore storage write errors.
  }
};

const sanitizeLimit = (value, fallback) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
};

const normalizeOptions = (input) => {
  const base = {
    workspaceId: null,
    sessionId: null,
    requireUserApiKey: false,
    userHasKey: false,
    userKeyStatusReady: true,
    messageLimit: DEFAULT_MESSAGE_LIMIT,
    messageLimitStep: DEFAULT_MESSAGE_LIMIT,
  };

  if (!input) {
    return base;
  }

  if (typeof input === 'string') {
    return {
      ...base,
      sessionId: input,
    };
  }

  const messageLimit = sanitizeLimit(
    input.messageLimit,
    base.messageLimit,
  );
  const messageLimitStep = sanitizeLimit(
    input.messageLimitStep,
    messageLimit,
  );

  return {
    workspaceId: input.workspaceId ?? base.workspaceId,
    sessionId: input.sessionId ?? base.sessionId,
    requireUserApiKey: input.requireUserApiKey ?? base.requireUserApiKey,
    userHasKey: input.userHasKey ?? base.userHasKey,
    userKeyStatusReady: input.userKeyStatusReady ?? base.userKeyStatusReady,
    messageLimit,
    messageLimitStep,
  };
};

const isTerminalStatus = (status) => ['completed', 'error', 'cancelled'].includes(status);

const isStaleQueuedRun = (run) => {
  if (run?.status !== 'queued') return false;
  const createdAt = Date.parse(run.created_at);
  if (!Number.isFinite(createdAt)) return false;
  return Date.now() - createdAt > STALE_QUEUED_TIMEOUT_MS;
};

const readActiveRunMap = () => {
  if (!storage) return {};
  try {
    const raw = storage.getItem(ACTIVE_RUN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed;
  } catch {
    return {};
  }
};

const writeActiveRunMap = (map) => {
  if (!storage) return;
  try {
    storage.setItem(ACTIVE_RUN_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage failures
  }
};

const loadActiveRun = (workspaceId) => {
  if (!workspaceId) return null;
  const map = readActiveRunMap();
  const entry = map[workspaceId];
  if (!entry || typeof entry !== 'object') return null;
  if (!entry.runId) return null;
  return entry;
};

const saveActiveRun = (workspaceId, data) => {
  if (!workspaceId || !data) return;
  const map = readActiveRunMap();
  map[workspaceId] = data;
  writeActiveRunMap(map);
};

const clearActiveRun = (workspaceId) => {
  if (!workspaceId) return;
  const map = readActiveRunMap();
  if (!(workspaceId in map)) return;
  delete map[workspaceId];
  writeActiveRunMap(map);
};

const parseSseChunk = (chunk, onEvent) => {
  const parts = chunk.split(/\r?\n\r?\n/);
  let remainder = parts.pop() || '';
  for (const rawEvent of parts) {
    if (!rawEvent) continue;
    const lines = rawEvent.split(/\r?\n/);
    let eventName = null;
    const dataLines = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim());
      }
    }

    if (!eventName || !dataLines.length) continue;
    const dataStr = dataLines.join('\n');
    try {
      const payload = JSON.parse(dataStr);
      onEvent(eventName, payload);
    } catch {
      // ignore
    }
  }
  if (remainder.length > MAX_SSE_BUFFER) {
    // Buffer overflow indicates catastrophically malformed SSE data.
    // Clear entirely rather than keeping unparseable fragments.
    console.warn('[SSE] Buffer overflow, clearing', remainder.length, 'bytes');
    return '';
  }
  return remainder;
};

async function streamEvents({ runId, token, onEvent, onActivity, after = 0, signal }) {
  const url = new URL(`${apiBase}/api/runs/${runId}/events`);
  if (after > 0) {
    url.searchParams.set('after', String(after));
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'text/event-stream',
  };
  if (after > 0) {
    headers['Last-Event-ID'] = String(after);
  }

  const resp = await fetch(url.toString(), {
    headers,
    signal,
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Failed to stream events (${resp.status}): ${text}`);
  }

  const reader = resp.body?.getReader();
  if (!reader) return;

  const decoder = new TextDecoder();
  let buffer = '';

  let done = false;
  while (!done) {
    const result = await reader.read();
    done = result.done;
    if (done) break;
    if (result.value?.length) {
      onActivity?.();
    }
    buffer += decoder.decode(result.value, { stream: true });
    buffer = parseSseChunk(buffer, onEvent);
  }
}

export const useWorkspaceSession = (options) => {
  const {
    workspaceId,
    sessionId: providedSessionId,
    requireUserApiKey,
    userHasKey,
    userKeyStatusReady,
    messageLimit: initialMessageLimit,
    messageLimitStep,
  } = normalizeOptions(options);

  const { getToken, isSignedIn } = useAuth();
  const sessionMap = useWorkspaceSessionStore((state) => state.sessionMap);
  const persistSessionId = useWorkspaceSessionStore((state) => state.setSessionId);
  const clearPersistedSessionId = useWorkspaceSessionStore((state) => state.clearSessionId);
  const sessionsHydrated = useWorkspaceSessionStore((state) => state.hydrated);

  const storedSessionId = workspaceId && sessionsHydrated ? sessionMap[workspaceId] ?? null : null;
  const resumeSessionId = providedSessionId || storedSessionId || null;

  const [currentSessionId, setCurrentSessionId] = useState(resumeSessionId);
  const [messages, setMessages] = useState([]);
  const [toolEvents, setToolEvents] = useState([]);
  const [connectionStatus, setConnectionStatus] = useState('idle');
  const [isProcessing, setIsProcessing] = useState(false);
  const [totalCostUsd, setTotalCostUsd] = useState(0);
  const [runnerStatus, setRunnerStatus] = useState(null);
  const [slashCommands, setSlashCommands] = useState([]);
  const [messageLimit, setMessageLimit] = useState(initialMessageLimit);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const pendingTextRef = useRef('');
  const flushTimerRef = useRef(null);
  const messageLimitRef = useRef(initialMessageLimit);
  const messageLimitStepRef = useRef(messageLimitStep);
  const activeRunRef = useRef(null);
  const lastEventSeqRef = useRef(0);
  const lastStatusRef = useRef(null);
  const streamAbortRef = useRef(null);
  const streamingRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef(null);
  const resumeActiveRunRef = useRef(null);
  const idleTimerRef = useRef(null);
  const lastEventAtRef = useRef(0); // Last SSE activity (including pings).
  const lastRunEventAtRef = useRef(0); // Last runner event payload.
  const lastStatusPollAtRef = useRef(0);
  const idleStatusCheckRef = useRef(false);
  const idleReconnectPendingRef = useRef(false);

  const resumeSessionIdRef = useRef(resumeSessionId);
  const workspaceIdRef = useRef(workspaceId);
  const lastFetchedKeyRef = useRef(null);

  useEffect(() => {
    resumeSessionIdRef.current = resumeSessionId;
  }, [resumeSessionId]);

  useEffect(() => {
    messageLimitRef.current = messageLimit;
  }, [messageLimit]);

  useEffect(() => {
    messageLimitStepRef.current = messageLimitStep;
  }, [messageLimitStep]);

  useEffect(() => {
    workspaceIdRef.current = workspaceId;
  }, [workspaceId]);

  useEffect(() => {
    setMessageLimit(initialMessageLimit);
    messageLimitRef.current = initialMessageLimit;
    setHasMoreMessages(false);
    setSlashCommands(loadCachedSlashCommands(workspaceId));
  }, [workspaceId, initialMessageLimit]);

  useEffect(() => {
    if (resumeSessionId !== currentSessionId) {
      setCurrentSessionId(resumeSessionId);
    }
  }, [resumeSessionId, currentSessionId]);

  useEffect(() => {
    if (!currentSessionId) {
      setMessages([]);
      setToolEvents([]);
      setTotalCostUsd(0);
      setIsProcessing(false);
      setRunnerStatus(null);
      setHasMoreMessages(false);
      setIsHistoryLoading(false);
      lastFetchedKeyRef.current = null;
      pendingTextRef.current = '';
      if (flushTimerRef.current) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (!workspaceId) {
        setConnectionStatus('idle');
      } else if (userKeyStatusReady) {
        setConnectionStatus('ready');
      } else {
        setConnectionStatus('loading');
      }
    }
  }, [currentSessionId, userKeyStatusReady, workspaceId]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const stopIdleMonitor = useCallback(() => {
    if (idleTimerRef.current) {
      window.clearInterval(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    idleStatusCheckRef.current = false;
    idleReconnectPendingRef.current = false;
  }, []);

  const abortStream = useCallback(() => {
    clearReconnectTimer();
    stopIdleMonitor();
    idleReconnectPendingRef.current = false;
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
  }, [clearReconnectTimer, stopIdleMonitor]);

  const resetLocalRunState = useCallback(() => {
    abortStream();
    streamingRef.current = false;
    activeRunRef.current = null;
    lastEventSeqRef.current = 0;
    lastStatusRef.current = null;
    lastEventAtRef.current = 0;
    lastRunEventAtRef.current = 0;
    lastStatusPollAtRef.current = 0;
    reconnectAttemptsRef.current = 0;
  }, [abortStream]);

  useEffect(() => {
    resetLocalRunState();
    // Always reset UI state when workspace changes (including switching between workspaces)
    // The active run loading effect will set isProcessing back to true if needed
    setMessages([]);
    setToolEvents([]);
    setTotalCostUsd(0);
    setIsProcessing(false);
    setConnectionStatus(workspaceId ? 'loading' : 'idle');
    setRunnerStatus(null);
    setHasMoreMessages(false);
    setIsHistoryLoading(false);
    lastFetchedKeyRef.current = null;
    pendingTextRef.current = '';
    if (flushTimerRef.current) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, [resetLocalRunState, workspaceId]);

  const scheduleReconnect = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (!activeRunRef.current || streamingRef.current) return;
    if (reconnectTimerRef.current) return;
    const attempt = reconnectAttemptsRef.current;
    const delay = Math.min(1000 * 2 ** attempt, 15000);
    reconnectAttemptsRef.current += 1;
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      resumeActiveRunRef.current?.();
    }, delay);
  }, []);

  const markStreamActivity = useCallback(() => {
    lastEventAtRef.current = Date.now();
  }, []);

  const persistActiveRunState = useCallback((overrides = {}) => {
    const workspaceKey = activeRunRef.current?.workspaceId || workspaceIdRef.current;
    if (!workspaceKey || !activeRunRef.current) return;
    const next = {
      ...activeRunRef.current,
      ...overrides,
      lastSeq: lastEventSeqRef.current,
      updatedAt: Date.now(),
    };
    activeRunRef.current = next;
    saveActiveRun(workspaceKey, next);
  }, []);

  const clearActiveRunState = useCallback(() => {
    const workspaceKey = activeRunRef.current?.workspaceId || workspaceIdRef.current;
    activeRunRef.current = null;
    lastEventSeqRef.current = 0;
    lastStatusRef.current = null;
    lastEventAtRef.current = 0;
    lastRunEventAtRef.current = 0;
    lastStatusPollAtRef.current = 0;
    reconnectAttemptsRef.current = 0;
    clearReconnectTimer();
    stopIdleMonitor();
    if (workspaceKey) {
      clearActiveRun(workspaceKey);
    }
  }, [clearReconnectTimer, stopIdleMonitor]);

  const applyMessageCap = useCallback((nextMessages) => {
    const limit = messageLimitRef.current;
    if (!limit || nextMessages.length <= limit) return nextMessages;
    return nextMessages.slice(-limit);
  }, []);

  const pushMessage = useCallback((message) => {
    setMessages((prev) => applyMessageCap([...prev, message]));
  }, [applyMessageCap]);

  const refreshSessionDetail = useCallback(async (sessionId, { silent = false } = {}) => {
    if (!sessionId) return;
    if (!silent) {
      setIsHistoryLoading(true);
      setConnectionStatus((status) => (status === 'streaming' ? status : 'loading'));
    }
    try {
      const { data } = await api.getSessionDetail(sessionId, {
        message_limit: messageLimitRef.current,
        tool_limit: TOOL_EVENT_CAP,
      });
      const nextMessages = data.messages.map(convertMessage);
      setMessages(applyMessageCap(nextMessages));
      setToolEvents(data.tool_events.map(convertToolEvent).slice(-TOOL_EVENT_CAP));
      setHasMoreMessages(nextMessages.length >= messageLimitRef.current);
      setTotalCostUsd(data.total_cost_usd || 0);
      setConnectionStatus((status) => (status === 'streaming' ? status : 'ready'));
    } catch (error) {
      if (!silent) {
        setConnectionStatus('error');
      }
    } finally {
      if (!silent) {
        setIsHistoryLoading(false);
      }
    }
  }, [applyMessageCap]);

  const resetStaleRun = useCallback(async (sessionId) => {
    clearActiveRunState();
    setIsProcessing(false);
    setRunnerStatus(null);
    setConnectionStatus('ready');
    if (sessionId) {
      await refreshSessionDetail(sessionId, { silent: true });
    }
  }, [clearActiveRunState, refreshSessionDetail]);

  const flushPendingText = useCallback(() => {
    if (flushTimerRef.current) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const pending = pendingTextRef.current;
    if (!pending) return;
    pendingTextRef.current = '';
    setRunnerStatus(null);
    setMessages((prev) => {
      if (!prev.length || prev[prev.length - 1].role !== 'assistant' || !prev[prev.length - 1].streaming) {
        return applyMessageCap([
          ...prev,
          {
            id: `assistant-stream-${Date.now()}`,
            role: 'assistant',
            content: pending,
            createdAt: new Date().toISOString(),
            streaming: true,
          },
        ]);
      }
      const updated = [...prev];
      updated[updated.length - 1] = {
        ...updated[updated.length - 1],
        content: `${updated[updated.length - 1].content}${pending}`,
      };
      return applyMessageCap(updated);
    });
  }, [applyMessageCap]);

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current) return;
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      flushPendingText();
    }, 120);
  }, [flushPendingText]);

  const finalizeRun = useCallback((status, totalCostUsd) => {
    flushPendingText();
    setRunnerStatus(null);
    setIsProcessing(false);
    // Always set 'ready' - user should be able to send new messages regardless of run outcome
    setConnectionStatus('ready');
    if (typeof totalCostUsd === 'number') {
      setTotalCostUsd(totalCostUsd);
    }
    setMessages((prev) =>
      applyMessageCap(
        prev.map((message, index) =>
          index === prev.length - 1 && message.role === 'assistant'
            ? { ...message, streaming: false }
            : message,
        ),
      ),
    );
    clearActiveRunState();
  }, [applyMessageCap, clearActiveRunState, flushPendingText]);

  const handleRunEvent = useCallback((eventType, event) => {
    const payload = event?.payload || {};
    lastEventAtRef.current = Date.now();
    lastRunEventAtRef.current = Date.now();
    const seq = Number(event?.seq);
    if (Number.isFinite(seq)) {
      if (seq <= lastEventSeqRef.current) {
        return;
      }
      lastEventSeqRef.current = seq;
      persistActiveRunState();
    }
    reconnectAttemptsRef.current = 0;
    clearReconnectTimer();

    if (eventType === 'text') {
      const text = payload.content || '';
      if (!text) return;
      pendingTextRef.current += text;
      scheduleFlush();
      return;
    }

    if (eventType === 'log') {
      const text = payload.content || '';
      const trimmedText = text.trim();
      if (!trimmedText) return;
      setRunnerStatus(trimmedText);
      return;
    }

    if (eventType === 'tool_event') {
      const eventId = payload.event_id;
      if (!eventId) return;
      setToolEvents((prev) => {
        const existing = prev.find((item) => item.id === eventId);
        if (existing) {
          const updated = prev.map((item) =>
            item.id === eventId
              ? {
                  ...item,
                  status: payload.status || item.status,
                  input: payload.tool_input ?? item.input,
                  output: payload.tool_output ?? item.output,
                }
              : item,
          );
          return updated.length > TOOL_EVENT_CAP ? updated.slice(-TOOL_EVENT_CAP) : updated;
        }
        const next = [
          ...prev,
          {
            id: eventId,
            toolName: payload.tool_name,
            status: payload.status || 'running',
            createdAt: new Date().toISOString(),
            input: payload.tool_input,
            output: payload.tool_output ?? null,
          },
        ];
        return next.length > TOOL_EVENT_CAP ? next.slice(-TOOL_EVENT_CAP) : next;
      });
      return;
    }

    if (eventType === 'system') {
      const availableCommands = normalizeSlashCommands(payload.slash_commands || payload.slashCommands);
      if (availableCommands.length) {
        setSlashCommands(availableCommands);
        storeSlashCommands(workspaceIdRef.current, availableCommands);
      }
      const content = payload.content || payload.message || '';
      const trimmedContent = typeof content === 'string' ? content.trim() : '';
      if (trimmedContent) {
        pushMessage({
          id: `system-${Date.now()}`,
          role: 'system',
          content: trimmedContent,
          createdAt: new Date().toISOString(),
          streaming: false,
        });
      }
      return;
    }

    if (eventType === 'status') {
      const statusValue = payload.status;
      if (!statusValue) return;
      lastStatusRef.current = statusValue;
      if (payload.total_cost_usd != null) {
        setTotalCostUsd(payload.total_cost_usd);
      }
      if (isTerminalStatus(statusValue)) {
        // Capture sessionId before finalizeRun clears activeRunRef
        const sessionId = activeRunRef.current?.sessionId;
        finalizeRun(statusValue, payload.total_cost_usd);
        if (sessionId) {
          refreshSessionDetail(sessionId, { silent: true });
        }
      }
      return;
    }

    if (eventType === 'error') {
      finalizeRun('error');
      pushMessage({
        id: `error-${Date.now()}`,
        role: 'system',
        content: payload.message || 'Runner failed.',
        createdAt: new Date().toISOString(),
        streaming: false,
      });
    }
  }, [
    clearReconnectTimer,
    finalizeRun,
    persistActiveRunState,
    pushMessage,
    refreshSessionDetail,
    scheduleFlush,
  ]);

  const startIdleMonitor = useCallback((runId, sessionId) => {
    stopIdleMonitor();
    if (typeof window === 'undefined') return;
    markStreamActivity();
    lastRunEventAtRef.current = Date.now();
    lastStatusPollAtRef.current = Date.now();
    idleTimerRef.current = window.setInterval(async () => {
      if (!activeRunRef.current || !streamingRef.current) return;
      const now = Date.now();
      const streamIdleMs = now - lastEventAtRef.current;
      const eventIdleMs = now - lastRunEventAtRef.current;
      const pollIdleMs = now - lastStatusPollAtRef.current;
      if (
        eventIdleMs >= IDLE_STATUS_CHECK_MS
        && pollIdleMs >= IDLE_STATUS_CHECK_MS
        && !idleStatusCheckRef.current
      ) {
        idleStatusCheckRef.current = true;
        lastStatusPollAtRef.current = now;
        try {
          const { data: run } = await api.getRun(runId);
          if (run?.status && isTerminalStatus(run.status)) {
            finalizeRun(run.status, run.total_cost_usd);
            if (sessionId) {
              await refreshSessionDetail(sessionId, { silent: true });
            }
            return;
          }
          // Detect stale QUEUED runs - runner failed to start
          if (isStaleQueuedRun(run)) {
            console.warn('[IdleMonitor] Run stuck in QUEUED for too long, treating as failed');
            pushMessage({
              id: `stale-error-${Date.now()}`,
              role: 'system',
              content: 'Runner failed to start. Please try again.',
              createdAt: new Date().toISOString(),
              streaming: false,
            });
            finalizeRun('error');
            if (sessionId) {
              await refreshSessionDetail(sessionId, { silent: true });
            }
            return;
          }
          // Detect stale RUNNING runs - runner crashed without reporting error
          if (run?.status === 'running') {
            const hardStale = eventIdleMs > STALE_RUNNING_NO_EVENTS_MS;
            const softStale = eventIdleMs > STALE_RUNNING_NO_STREAM_MS
              && streamIdleMs > STALE_RUNNING_NO_STREAM_MS;
            if (hardStale || softStale) {
              console.warn('[IdleMonitor] Run stuck in RUNNING with no events, treating as failed');
              pushMessage({
                id: `stale-error-${Date.now()}`,
                role: 'system',
                content: 'Runner stopped responding. Please try again.',
                createdAt: new Date().toISOString(),
                streaming: false,
              });
              finalizeRun('error');
              if (sessionId) {
                await refreshSessionDetail(sessionId, { silent: true });
              }
              return;
            }
          }
        } catch {
          // ignore and let reconnect logic handle it
        } finally {
          idleStatusCheckRef.current = false;
        }
      }
      if (streamIdleMs >= IDLE_RECONNECT_MS && !idleReconnectPendingRef.current) {
        idleReconnectPendingRef.current = true;
        streamAbortRef.current?.abort();
      }
    }, IDLE_CHECK_INTERVAL_MS);
  }, [finalizeRun, markStreamActivity, pushMessage, refreshSessionDetail, stopIdleMonitor]);

  useEffect(() => {
    return () => {
      if (flushTimerRef.current) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => () => abortStream(), [abortStream]);

  useEffect(() => {
    if (!isSignedIn || !currentSessionId) {
      return undefined;
    }

    const fetchKey = `${currentSessionId}:${messageLimit}`;
    if (lastFetchedKeyRef.current === fetchKey) {
      return undefined;
    }

    lastFetchedKeyRef.current = fetchKey;
    let cancelled = false;
    setIsHistoryLoading(true);
    setConnectionStatus((status) => (status === 'streaming' ? status : 'loading'));

    api
      .getSessionDetail(currentSessionId, {
        message_limit: messageLimit,
        tool_limit: TOOL_EVENT_CAP,
      })
      .then(({ data }) => {
        if (cancelled) return;
        const nextMessages = data.messages.map(convertMessage);
        setMessages(applyMessageCap(nextMessages));
        setToolEvents(data.tool_events.map(convertToolEvent).slice(-TOOL_EVENT_CAP));
        setHasMoreMessages(nextMessages.length >= messageLimit);
        setTotalCostUsd(data.total_cost_usd || 0);
        setConnectionStatus((status) => (status === 'streaming' ? status : 'ready'));
      })
      .catch((error) => {
        if (cancelled) return;
        setConnectionStatus('error');
        const statusCode = error?.response?.status;
        if (statusCode === 404 && workspaceIdRef.current) {
          clearPersistedSessionId(workspaceIdRef.current);
        }
      })
      .finally(() => {
        if (cancelled) return;
        setIsHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    currentSessionId,
    isSignedIn,
    messageLimit,
    applyMessageCap,
    clearPersistedSessionId,
  ]);

  const resumeActiveRun = useCallback(async ({ token: providedToken } = {}) => {
    if (!activeRunRef.current || streamingRef.current) return;
    if (!isSignedIn) return;

    // Give up after too many failed reconnect attempts
    if (reconnectAttemptsRef.current >= MAX_RECONNECT_ATTEMPTS) {
      console.warn('[Runner] Max reconnect attempts reached, clearing stale run');
      const sessionId = activeRunRef.current?.sessionId;
      await resetStaleRun(sessionId);
      return;
    }

    const authToken = providedToken || (await getToken());
    if (!authToken) {
      setConnectionStatus('disconnected');
      scheduleReconnect();
      return;
    }

    streamingRef.current = true;
    setConnectionStatus('streaming');
    abortStream();
    const controller = new globalThis.AbortController();
    streamAbortRef.current = controller;

    const { runId, sessionId } = activeRunRef.current;
    idleReconnectPendingRef.current = false;

    let runSnapshot = null;
    try {
      const { data: run } = await api.getRun(runId);
      runSnapshot = run;
      if (run?.status && isTerminalStatus(run.status)) {
        finalizeRun(run.status, run.total_cost_usd);
        if (sessionId) {
          await refreshSessionDetail(sessionId, { silent: true });
        }
        return;
      }
    } catch (error) {
      const statusCode = error?.response?.status;
      if (statusCode === 404 || statusCode === 403) {
        await resetStaleRun(sessionId);
        return;
      }
    }

    if (sessionId && runSnapshot?.status === 'running') {
      try {
        const { data: detail } = await api.getSessionDetail(sessionId, {
          message_limit: 1,
          tool_limit: 1,
        });
        const latestMessage = detail?.messages?.[detail.messages.length - 1];
        const latestTime = Date.parse(latestMessage?.created_at || '');
        const runAnchor = Date.parse(runSnapshot?.started_at || runSnapshot?.created_at || '');
        if (
          latestMessage?.role === 'assistant'
          && Number.isFinite(latestTime)
          && Number.isFinite(runAnchor)
          && latestTime >= runAnchor
        ) {
          await resetStaleRun(sessionId);
          return;
        }
      } catch {
        // ignore and continue streaming
      }
    }

    startIdleMonitor(runId, sessionId);

    try {
      await streamEvents({
        runId,
        token: authToken,
        after: lastEventSeqRef.current,
        signal: controller.signal,
        onEvent: handleRunEvent,
        onActivity: markStreamActivity,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        if (!idleReconnectPendingRef.current) {
          streamingRef.current = false;
          streamAbortRef.current = null;
          stopIdleMonitor();
          return;
        }
        idleReconnectPendingRef.current = false;
      }
    } finally {
      streamingRef.current = false;
      streamAbortRef.current = null;
      stopIdleMonitor();
    }

    if (lastStatusRef.current && isTerminalStatus(lastStatusRef.current)) {
      return;
    }

    try {
      const { data: run } = await api.getRun(runId);
      if (run?.total_cost_usd != null) {
        setTotalCostUsd(run.total_cost_usd);
      }
      if (run?.status && isTerminalStatus(run.status)) {
        finalizeRun(run.status, run.total_cost_usd);
        if (sessionId) {
          await refreshSessionDetail(sessionId, { silent: true });
        }
        return;
      }
    } catch {
      // ignore, we'll let the UI show disconnected
    }

    setConnectionStatus('disconnected');
    scheduleReconnect();
  }, [
    abortStream,
    finalizeRun,
    getToken,
    handleRunEvent,
    isSignedIn,
    markStreamActivity,
    refreshSessionDetail,
    resetStaleRun,
    scheduleReconnect,
    startIdleMonitor,
    stopIdleMonitor,
  ]);

  useEffect(() => {
    resumeActiveRunRef.current = resumeActiveRun;
  }, [resumeActiveRun]);

  useEffect(() => {
    if (!workspaceId || !isSignedIn) return;
    const stored = loadActiveRun(workspaceId);
    if (!stored || stored.runId === activeRunRef.current?.runId) return;

    // Don't set isProcessing until we verify the run is actually still running
    let cancelled = false;
    const currentWorkspaceId = workspaceId;

    (async () => {
      try {
        const { data: run } = await api.getRun(stored.runId);
        if (cancelled) return;

        if (run?.status && isTerminalStatus(run.status)) {
          // Run already completed - just load final state
          clearActiveRun(currentWorkspaceId);
          if (stored.sessionId) {
            await refreshSessionDetail(stored.sessionId, { silent: true });
          }
          setConnectionStatus('ready');
          return;
        }

        // Run is actually still running - now set processing and resume
        activeRunRef.current = {
          ...stored,
          workspaceId: stored.workspaceId || currentWorkspaceId,
        };
        lastEventSeqRef.current = Number(stored.lastSeq) || 0;
        setIsProcessing(true);
        setConnectionStatus('streaming');
        resumeActiveRunRef.current?.();
      } catch (error) {
        if (cancelled) return;
        const statusCode = error?.response?.status;
        if (statusCode === 404 || statusCode === 403) {
          // Run doesn't exist or not authorized - clear stale state
          clearActiveRun(currentWorkspaceId);
          if (stored.sessionId) {
            await refreshSessionDetail(stored.sessionId, { silent: true });
          }
          setConnectionStatus('ready');
        } else {
          // Backend unreachable - clear stale state but try to load session
          console.warn('[Runner] Cannot verify run status, clearing stale state');
          clearActiveRun(currentWorkspaceId);
          // Try to load session anyway - run might have completed
          if (stored.sessionId) {
            try {
              await refreshSessionDetail(stored.sessionId, { silent: true });
              setConnectionStatus('ready');
            } catch {
              setConnectionStatus('error');
            }
          } else {
            setConnectionStatus('ready');
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [workspaceId, isSignedIn, refreshSessionDetail]);

  useEffect(() => {
    if (!workspaceId || !isSignedIn) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        persistActiveRunState();
        return;
      }
      if (document.visibilityState === 'visible') {
        // Use ref to avoid re-registering listeners when resumeActiveRun changes
        resumeActiveRunRef.current?.();
      }
    };
    const handleOnline = () => {
      resumeActiveRunRef.current?.();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [persistActiveRunState, isSignedIn, workspaceId]);

  const loadOlderMessages = useCallback(() => {
    if (isHistoryLoading || !hasMoreMessages) return;
    setMessageLimit((prev) => Math.min(prev + messageLimitStepRef.current, MAX_MESSAGE_LIMIT));
  }, [isHistoryLoading, hasMoreMessages]);

  const syncNow = useCallback(async () => {
    if (!isSignedIn) return;
    const sessionId =
      activeRunRef.current?.sessionId
      || currentSessionId
      || resumeSessionIdRef.current
      || null;
    const runId = activeRunRef.current?.runId;

    // If isProcessing is true but we have no runId, force clear the stuck state
    if (!runId && isProcessing) {
      console.warn('[Sync] No active run but isProcessing=true, forcing reset');
      setIsProcessing(false);
      setRunnerStatus(null);
      setConnectionStatus('ready');
      if (sessionId) {
        await refreshSessionDetail(sessionId, { silent: true });
      }
      return;
    }

    if (!sessionId && !runId) return;

    if (runId) {
      try {
        const { data: run } = await api.getRun(runId);
        if (run?.total_cost_usd != null) {
          setTotalCostUsd(run.total_cost_usd);
        }
        if (run?.status && isTerminalStatus(run.status)) {
          finalizeRun(run.status, run.total_cost_usd);
          if (sessionId) {
            await refreshSessionDetail(sessionId, { silent: true });
          }
          return;
        }
        if (sessionId && run?.status === 'running') {
          const { data: detail } = await api.getSessionDetail(sessionId, {
            message_limit: 1,
            tool_limit: 1,
          });
          const latestMessage = detail?.messages?.[detail.messages.length - 1];
          const latestTime = Date.parse(latestMessage?.created_at || '');
          const runAnchor = Date.parse(run?.started_at || run?.created_at || '');
          if (
            latestMessage?.role === 'assistant'
            && Number.isFinite(latestTime)
            && Number.isFinite(runAnchor)
            && latestTime >= runAnchor
          ) {
            await resetStaleRun(sessionId);
            return;
          }
        }
      } catch (error) {
        const statusCode = error?.response?.status;
        if (statusCode === 404 || statusCode === 403) {
          // Run doesn't exist - clear stale state
          await resetStaleRun(sessionId);
          return;
        }
        // Backend unreachable - clear stale state rather than staying stuck
        console.warn('[Sync] Cannot verify run status, clearing stale state');
        await resetStaleRun(sessionId);
        return;
      }
    }

    if (sessionId) {
      await refreshSessionDetail(sessionId, { silent: true });
    }

    if (activeRunRef.current && !streamingRef.current) {
      resumeActiveRun();
    }
  }, [
    currentSessionId,
    finalizeRun,
    isProcessing,
    isSignedIn,
    refreshSessionDetail,
    resetStaleRun,
    resumeActiveRun,
  ]);

  const sendMessage = (content) => {
    const trimmed = content.trim();
    if (!trimmed) return false;
    const workspaceIdForRun = workspaceId;
    if (!workspaceIdForRun) return false;
    const command = trimmed.split(/\s+/)[0];
    const isClearCommand = command === '/clear';

    if (requireUserApiKey && (!userHasKey || !userKeyStatusReady)) {
      pushMessage({
        id: `error-${Date.now()}`,
        role: 'system',
        content: 'Add your API key before sending messages.',
        createdAt: new Date().toISOString(),
        streaming: false,
      });
      return false;
    }

    if (isClearCommand) {
      setMessages([]);
      setToolEvents([]);
      setHasMoreMessages(false);
      setMessageLimit(initialMessageLimit);
      messageLimitRef.current = initialMessageLimit;
      clearPersistedSessionId(workspaceIdForRun);
      resumeSessionIdRef.current = null;
      setCurrentSessionId(null);
      clearActiveRunState();
    }

    pushMessage({
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
      streaming: false,
    });

    setIsProcessing(true);
    setConnectionStatus('streaming');
    setRunnerStatus(null);
    pendingTextRef.current = '';
    lastStatusRef.current = null;
    reconnectAttemptsRef.current = 0;
    if (flushTimerRef.current) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    (async () => {
      try {
        const token = await getToken();
        if (!token) throw new Error('Missing auth token');

        const sessionIdForRun = isClearCommand
          ? undefined
          : (currentSessionId || resumeSessionIdRef.current || undefined);

        const { data: run } = await api.createRun({
          workspace_id: workspaceIdForRun,
          workspace_session_id: sessionIdForRun,
          message: trimmed,
        });

        if (run.workspace_session_id) {
          resumeSessionIdRef.current = run.workspace_session_id;
          persistSessionId(workspaceIdForRun, run.workspace_session_id);
          setCurrentSessionId(run.workspace_session_id);
        }

        activeRunRef.current = {
          runId: run.id,
          workspaceId: workspaceIdForRun,
          sessionId: run.workspace_session_id || sessionIdForRun || null,
          lastSeq: 0,
        };
        lastEventSeqRef.current = 0;
        persistActiveRunState();

        await resumeActiveRun({ token });

        if (lastStatusRef.current && isTerminalStatus(lastStatusRef.current)) {
          return;
        }
      } catch (error) {
        setIsProcessing(false);
        // Set 'ready' so user can retry sending - error is shown in message
        setConnectionStatus('ready');
        clearActiveRunState();
        pushMessage({
          id: `error-${Date.now()}`,
          role: 'system',
          content: error?.message || 'Unknown error occurred.',
          createdAt: new Date().toISOString(),
          streaming: false,
        });
      }
    })();

    return true;
  };

  return {
    sessionId: currentSessionId,
    messages,
    toolEvents,
    hasMoreMessages,
    isHistoryLoading,
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
    loadOlderMessages,
    syncNow,
    reconnect: () => {
      if (typeof window !== 'undefined' && window.location) {
        window.location.reload();
      }
    },
    requiresUserApiKey: requireUserApiKey,
    userHasApiKey: userHasKey,
    runnerStatus,
    slashCommands,
  };
};
