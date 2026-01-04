import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/clerk-react';

import { api, buildWebSocketUrl } from '../api/client.js';
import useWorkspaceSessionStore from '../store/useWorkspaceSessionStore.js';

// Legacy WebSocket-based session hook (pre-runner).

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
  const [messageLimit, setMessageLimit] = useState(initialMessageLimit);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const wsRef = useRef(null);
  const connectRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const retryCountRef = useRef(0);
  const resumeSessionIdRef = useRef(resumeSessionId);
  const workspaceIdRef = useRef(workspaceId);
  const lastFetchedKeyRef = useRef(null);
  const warnedWorkspaceRef = useRef(null);
  const pendingTextRef = useRef('');
  const flushTimerRef = useRef(null);
  const messageLimitRef = useRef(initialMessageLimit);
  const messageLimitStepRef = useRef(messageLimitStep);

  const clearReconnectTimer = () => {
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  };

  const scheduleReconnect = () => {
    if (reconnectTimerRef.current) return;
    const attempt = retryCountRef.current;
    const delay = Math.min(10000, 500 * Math.pow(2, attempt));
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      retryCountRef.current += 1;
      connectRef.current?.();
    }, delay);
  };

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
  }, [workspaceId, initialMessageLimit]);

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
      setHasMoreMessages(false);
      setIsHistoryLoading(false);
      lastFetchedKeyRef.current = null;
      warnedWorkspaceRef.current = null;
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
      setHasMoreMessages(false);
      setIsHistoryLoading(false);
      lastFetchedKeyRef.current = null;
      pendingTextRef.current = '';
      if (flushTimerRef.current) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    }
  }, [currentSessionId]);

  const applyMessageCap = useCallback((nextMessages) => {
    const limit = messageLimitRef.current;
    if (!limit || nextMessages.length <= limit) return nextMessages;
    return nextMessages.slice(-limit);
  }, []);

  const pushMessage = useCallback((message) => {
    setMessages((prev) => applyMessageCap([...prev, message]));
  }, [applyMessageCap]);

  const flushPendingText = useCallback(() => {
    if (flushTimerRef.current) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const pending = pendingTextRef.current;
    if (!pending) return;
    pendingTextRef.current = '';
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

  useEffect(() => {
    return () => {
      if (flushTimerRef.current) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!workspaceId || !requireUserApiKey) {
      return;
    }

    if (!userKeyStatusReady) {
      setConnectionStatus((status) => (status === 'streaming' ? status : 'loading'));
      return;
    }

    if (!userHasKey) {
      if (wsRef.current) {
        wsRef.current.close(1000, 'missing api key');
        wsRef.current = null;
      }
      setConnectionStatus('requires-api-key');
      setIsProcessing(false);
      if (warnedWorkspaceRef.current !== workspaceId) {
        warnedWorkspaceRef.current = workspaceId;
        pushMessage({
          id: `system-byok-${Date.now()}`,
          role: 'system',
          content: 'Add your Anthropic API key in the sidebar settings before starting this workspace.',
          createdAt: new Date().toISOString(),
          streaming: false,
        });
      }
    } else if (warnedWorkspaceRef.current === workspaceId) {
      warnedWorkspaceRef.current = null;
    }
  }, [workspaceId, requireUserApiKey, userHasKey, userKeyStatusReady, pushMessage]);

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
    setConnectionStatus((status) => (status === 'connected' || status === 'streaming' ? status : 'loading'));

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

  const loadOlderMessages = useCallback(() => {
    if (isHistoryLoading || !hasMoreMessages) return;
    setMessageLimit((prev) => prev + messageLimitStepRef.current);
  }, [isHistoryLoading, hasMoreMessages]);

  const syncNow = useCallback(async () => {
    if (!currentSessionId) return;
    setConnectionStatus((status) => (status === 'streaming' ? status : 'loading'));
    try {
      const { data } = await api.getSessionDetail(currentSessionId, {
        message_limit: messageLimitRef.current,
        tool_limit: TOOL_EVENT_CAP,
      });
      const nextMessages = data.messages.map(convertMessage);
      setMessages(applyMessageCap(nextMessages));
      setToolEvents(data.tool_events.map(convertToolEvent).slice(-TOOL_EVENT_CAP));
      setHasMoreMessages(nextMessages.length >= messageLimitRef.current);
      setTotalCostUsd(data.total_cost_usd || 0);
      setConnectionStatus((status) => (status === 'streaming' ? status : 'ready'));
    } catch {
      setConnectionStatus('error');
    }
  }, [applyMessageCap, currentSessionId]);

  useEffect(() => {
    const awaitingKey = requireUserApiKey && (!userKeyStatusReady || !userHasKey);

    retryCountRef.current = 0;
    clearReconnectTimer();

    if (!workspaceId || !sessionsHydrated || !isSignedIn || awaitingKey) {
      if (awaitingKey && userKeyStatusReady && !userHasKey) {
        setConnectionStatus('requires-api-key');
      }
      return undefined;
    }

    let cancelled = false;
    let ws;

    const connect = async () => {
      if (cancelled) return;
      if (wsRef.current) return;

      clearReconnectTimer();
      setConnectionStatus((status) => (status === 'streaming' ? status : 'connecting'));

      try {
        const token = await getToken();
        if (!token || cancelled) {
          setConnectionStatus('error');
          scheduleReconnect();
          return;
        }

        const resumeIdForConnection = resumeSessionIdRef.current;
        const url = buildWebSocketUrl(workspaceId, token, resumeIdForConnection || undefined);
        ws = new WebSocket(url);
        wsRef.current = ws;

        ws.addEventListener('open', () => {
          if (cancelled) return;
          retryCountRef.current = 0;
          clearReconnectTimer();
          setConnectionStatus('connected');
        });

        ws.addEventListener('close', () => {
          if (cancelled) return;
          setConnectionStatus('disconnected');
          wsRef.current = null;
          setIsProcessing(false);
          pendingTextRef.current = '';
          if (flushTimerRef.current) {
            window.clearTimeout(flushTimerRef.current);
            flushTimerRef.current = null;
          }
          scheduleReconnect();
        });

        ws.addEventListener('error', () => {
          if (cancelled) return;
          setConnectionStatus('error');
          pendingTextRef.current = '';
          if (flushTimerRef.current) {
            window.clearTimeout(flushTimerRef.current);
            flushTimerRef.current = null;
          }
          scheduleReconnect();
        });

        ws.addEventListener('message', (event) => {
          try {
            const data = JSON.parse(event.data);
            switch (data.type) {
              case 'ready': {
                setConnectionStatus('connected');
                if (data.session_id) {
                  setCurrentSessionId((prev) => {
                    if (data.session_id !== prev) {
                      const activeWorkspaceId = workspaceIdRef.current;
                      if (activeWorkspaceId) {
                        persistSessionId(activeWorkspaceId, data.session_id);
                      }
                    }
                    return data.session_id;
                  });
                }
                break;
              }
              case 'text':
                setIsProcessing(true);
                setConnectionStatus('streaming');
                if (data.content) {
                  pendingTextRef.current += data.content;
                  scheduleFlush();
                }
                break;
              case 'tool_event':
                setToolEvents((prev) => {
                  const existing = prev.find((eventItem) => eventItem.id === data.event_id);
                  if (existing) {
                    const updated = prev.map((eventItem) =>
                      eventItem.id === data.event_id
                        ? {
                            ...eventItem,
                            status: data.status || eventItem.status,
                            input: data.tool_input ?? eventItem.input,
                          }
                        : eventItem,
                    );
                    return updated.length > TOOL_EVENT_CAP ? updated.slice(-TOOL_EVENT_CAP) : updated;
                  }
                  const next = [
                    ...prev,
                    {
                      id: data.event_id,
                      toolName: data.tool_name,
                      status: data.status || 'running',
                      createdAt: new Date().toISOString(),
                      input: data.tool_input,
                      output: null,
                    },
                  ];
                  return next.length > TOOL_EVENT_CAP ? next.slice(-TOOL_EVENT_CAP) : next;
                });
                break;
              case 'complete':
                flushPendingText();
                setIsProcessing(false);
                setConnectionStatus('connected');
                setTotalCostUsd(data.cost_usd || 0);
                setMessages((prev) =>
                  applyMessageCap(
                    prev.map((message, index) =>
                      index === prev.length - 1 && message.role === 'assistant'
                        ? { ...message, streaming: false }
                        : message,
                    ),
                  ),
                );
                setToolEvents((prev) =>
                  prev.map((eventItem) =>
                    eventItem.status === 'running'
                      ? {
                          ...eventItem,
                          status: 'completed',
                        }
                      : eventItem,
                  ),
                );
                break;
              case 'error':
                setIsProcessing(false);
                setConnectionStatus('error');
                pushMessage({
                  id: `error-${Date.now()}`,
                  role: 'system',
                  content: data.message || 'Unknown error occurred.',
                  createdAt: new Date().toISOString(),
                  streaming: false,
                });
                scheduleReconnect();
                break;
              default:
                break;
            }
          } catch (error) {
            console.error('Failed to parse websocket message', error);
          }
        });
      } catch (err) {
        console.error('Failed to establish websocket connection', err);
        setConnectionStatus('error');
        scheduleReconnect();
      }
    };

    connectRef.current = connect;
    connect();

    return () => {
      cancelled = true;
      clearReconnectTimer();
      retryCountRef.current = 0;
      if (ws) {
        ws.close(1000, 'switching session');
      }
      wsRef.current = null;
    };
  }, [
    workspaceId,
    persistSessionId,
    clearPersistedSessionId,
    sessionsHydrated,
    getToken,
    isSignedIn,
    requireUserApiKey,
    userHasKey,
    userKeyStatusReady,
    applyMessageCap,
    flushPendingText,
    pushMessage,
    scheduleFlush,
  ]);

  useEffect(() => {
    const handleFocus = () => {
      if (connectionStatus === 'disconnected' || connectionStatus === 'error') {
        retryCountRef.current = 0;
        clearReconnectTimer();
        connectRef.current?.();
      }
    };

    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [connectionStatus]);

  const sendMessage = (content) => {
    const trimmed = content.trim();
    if (!trimmed) return false;

    if (requireUserApiKey && (!userHasKey || !userKeyStatusReady)) {
      pushMessage({
        id: `error-${Date.now()}`,
        role: 'system',
        content: 'Add your Anthropic API key before sending messages.',
        createdAt: new Date().toISOString(),
        streaming: false,
      });
      return false;
    }

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setConnectionStatus('disconnected');
      setIsProcessing(false);
      pushMessage({
        id: `error-${Date.now()}`,
        role: 'system',
        content:
          'Connection was lost. Attempting to reconnect. Use the Reconnect button or try again shortly.',
        createdAt: new Date().toISOString(),
        streaming: false,
      });
      scheduleReconnect();
      return false;
    }

    pushMessage({
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
      streaming: false,
    });

    pendingTextRef.current = '';
    if (flushTimerRef.current) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    ws.send(JSON.stringify({ message: trimmed }));
    setIsProcessing(true);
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
      retryCountRef.current = 0;
      clearReconnectTimer();
      setConnectionStatus((status) => (status === 'streaming' ? status : 'connecting'));
      connectRef.current?.();
    },
    requiresUserApiKey: requireUserApiKey,
    userHasApiKey: userHasKey,
    runnerStatus: null,
  };
};
