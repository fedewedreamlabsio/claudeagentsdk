import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';

import { api } from '../api/client.js';
import useWorkspaceSessionStore from '../store/useWorkspaceSessionStore.js';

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

const normalizeOptions = (input) => {
  if (!input) {
    return {
      workspaceId: null,
      sessionId: null,
      requireUserApiKey: false,
      userHasKey: false,
      userKeyStatusReady: true,
    };
  }

  if (typeof input === 'string') {
    return {
      workspaceId: null,
      sessionId: input,
      requireUserApiKey: false,
      userHasKey: false,
      userKeyStatusReady: true,
    };
  }

  return {
    workspaceId: input.workspaceId ?? null,
    sessionId: input.sessionId ?? null,
    requireUserApiKey: input.requireUserApiKey ?? false,
    userHasKey: input.userHasKey ?? false,
    userKeyStatusReady: input.userKeyStatusReady ?? true,
  };
};

const isTerminalStatus = (status) => ['completed', 'error', 'cancelled'].includes(status);

const parseSseChunk = (chunk, onEvent) => {
  const parts = chunk.split('\n\n');
  const remainder = parts.pop() || '';
  for (const rawEvent of parts) {
    const lines = rawEvent.split('\n');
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
  return remainder;
};

async function streamEvents({ runId, token, onEvent }) {
  const resp = await fetch(`${apiBase}/api/runs/${runId}/events`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'text/event-stream',
    },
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
  const pendingTextRef = useRef('');
  const flushTimerRef = useRef(null);

  const resumeSessionIdRef = useRef(resumeSessionId);
  const workspaceIdRef = useRef(workspaceId);
  const lastFetchedSessionIdRef = useRef(null);

  useEffect(() => {
    resumeSessionIdRef.current = resumeSessionId;
  }, [resumeSessionId]);

  useEffect(() => {
    workspaceIdRef.current = workspaceId;
  }, [workspaceId]);

  useEffect(() => {
    if (resumeSessionId !== currentSessionId) {
      setCurrentSessionId(resumeSessionId);
    }
  }, [resumeSessionId, currentSessionId]);

  useEffect(() => {
    if (!workspaceId) {
      setMessages([]);
      setToolEvents([]);
      setTotalCostUsd(0);
      setIsProcessing(false);
      setConnectionStatus('idle');
      setRunnerStatus(null);
      lastFetchedSessionIdRef.current = null;
      pendingTextRef.current = '';
      if (flushTimerRef.current) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!currentSessionId) {
      setMessages([]);
      setToolEvents([]);
      setTotalCostUsd(0);
      setIsProcessing(false);
      setRunnerStatus(null);
      lastFetchedSessionIdRef.current = null;
      pendingTextRef.current = '';
      if (flushTimerRef.current) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    }
  }, [currentSessionId]);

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
        return [
          ...prev,
          {
            id: `assistant-stream-${Date.now()}`,
            role: 'assistant',
            content: pending,
            createdAt: new Date().toISOString(),
            streaming: true,
          },
        ];
      }
      const updated = [...prev];
      updated[updated.length - 1] = {
        ...updated[updated.length - 1],
        content: `${updated[updated.length - 1].content}${pending}`,
      };
      return updated;
    });
  }, []);

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current) return;
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      flushPendingText();
    }, 120);
  }, [flushPendingText]);

  useEffect(() => {
    return () => {
      if (flushTimerRef.current) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isSignedIn || !currentSessionId) {
      return undefined;
    }

    if (lastFetchedSessionIdRef.current === currentSessionId) {
      return undefined;
    }

    lastFetchedSessionIdRef.current = currentSessionId;
    let cancelled = false;
    setConnectionStatus((status) => (status === 'streaming' ? status : 'loading'));

    api
      .getSessionDetail(currentSessionId)
      .then(({ data }) => {
        if (cancelled) return;
        setMessages(data.messages.map(convertMessage));
        setToolEvents(data.tool_events.map(convertToolEvent).slice(-TOOL_EVENT_CAP));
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
      });

    return () => {
      cancelled = true;
    };
  }, [currentSessionId, isSignedIn, clearPersistedSessionId]);

  const sendMessage = (content) => {
    const trimmed = content.trim();
    if (!trimmed) return false;

    if (requireUserApiKey && (!userHasKey || !userKeyStatusReady)) {
      setMessages((prev) => [
        ...prev,
        {
          id: `error-${Date.now()}`,
          role: 'system',
          content: 'Add your Anthropic API key before sending messages.',
          createdAt: new Date().toISOString(),
          streaming: false,
        },
      ]);
      return false;
    }

    setMessages((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}`,
        role: 'user',
        content: trimmed,
        createdAt: new Date().toISOString(),
        streaming: false,
      },
    ]);

    setIsProcessing(true);
    setConnectionStatus('streaming');
    setRunnerStatus(null);
    pendingTextRef.current = '';
    if (flushTimerRef.current) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    (async () => {
      try {
        const token = await getToken();
        if (!token) throw new Error('Missing auth token');

        const sessionIdForRun = currentSessionId || resumeSessionIdRef.current || undefined;

        const { data: run } = await api.createRun({
          workspace_id: workspaceIdRef.current,
          workspace_session_id: sessionIdForRun,
          message: trimmed,
        });

        if (run.workspace_session_id && workspaceIdRef.current) {
          resumeSessionIdRef.current = run.workspace_session_id;
          persistSessionId(workspaceIdRef.current, run.workspace_session_id);
          setCurrentSessionId(run.workspace_session_id);
        }

        let lastStatus = null;

        await streamEvents({
          runId: run.id,
          token,
          onEvent: (eventType, event) => {
            const payload = event.payload || {};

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

            if (eventType === 'status') {
              const statusValue = payload.status;
              if (!statusValue) return;
              lastStatus = statusValue;
              if (payload.total_cost_usd != null) {
                setTotalCostUsd(payload.total_cost_usd);
              }
              if (isTerminalStatus(statusValue)) {
                flushPendingText();
                setRunnerStatus(null);
                setIsProcessing(false);
                setConnectionStatus(statusValue === 'completed' ? 'connected' : 'error');
                setMessages((prev) =>
                  prev.map((message, index) =>
                    index === prev.length - 1 && message.role === 'assistant'
                      ? { ...message, streaming: false }
                      : message,
                  ),
                );
              }
            }

            if (eventType === 'error') {
              flushPendingText();
              setRunnerStatus(null);
              setIsProcessing(false);
              setConnectionStatus('error');
              setMessages((prev) => [
                ...prev,
                {
                  id: `error-${Date.now()}`,
                  role: 'system',
                  content: payload.message || 'Runner failed.',
                  createdAt: new Date().toISOString(),
                  streaming: false,
                },
              ]);
            }
          },
        });

        if (lastStatus && isTerminalStatus(lastStatus)) {
          return;
        }

        setIsProcessing(false);
        setConnectionStatus('error');
      } catch (error) {
        setIsProcessing(false);
        setConnectionStatus('error');
        setMessages((prev) => [
          ...prev,
          {
            id: `error-${Date.now()}`,
            role: 'system',
            content: error?.message || 'Unknown error occurred.',
            createdAt: new Date().toISOString(),
            streaming: false,
          },
        ]);
      }
    })();

    return true;
  };

  return {
    sessionId: currentSessionId,
    messages,
    toolEvents,
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
    reconnect: () => {
      if (typeof window !== 'undefined' && window.location) {
        window.location.reload();
      }
    },
    requiresUserApiKey: requireUserApiKey,
    userHasApiKey: userHasKey,
    runnerStatus,
  };
};
