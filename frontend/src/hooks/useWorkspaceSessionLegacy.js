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
  const wsRef = useRef(null);
  const connectRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const retryCountRef = useRef(0);
  const resumeSessionIdRef = useRef(resumeSessionId);
  const workspaceIdRef = useRef(workspaceId);
  const lastFetchedSessionIdRef = useRef(null);
  const warnedWorkspaceRef = useRef(null);
  const pendingTextRef = useRef('');
  const flushTimerRef = useRef(null);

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
      lastFetchedSessionIdRef.current = null;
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
        setMessages((prev) => [
          ...prev,
          {
            id: `system-byok-${Date.now()}`,
            role: 'system',
            content: 'Add your Anthropic API key in the sidebar settings before starting this workspace.',
            createdAt: new Date().toISOString(),
            streaming: false,
          },
        ]);
      }
    } else if (warnedWorkspaceRef.current === workspaceId) {
      warnedWorkspaceRef.current = null;
    }
  }, [workspaceId, requireUserApiKey, userHasKey, userKeyStatusReady]);

  useEffect(() => {
    if (!isSignedIn || !currentSessionId) {
      return undefined;
    }

    if (lastFetchedSessionIdRef.current === currentSessionId) {
      return undefined;
    }

    lastFetchedSessionIdRef.current = currentSessionId;

    let cancelled = false;
    setConnectionStatus((status) => (status === 'connected' || status === 'streaming' ? status : 'loading'));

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
                  prev.map((message, index) =>
                    index === prev.length - 1 && message.role === 'assistant'
                      ? { ...message, streaming: false }
                      : message,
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
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `error-${Date.now()}`,
                    role: 'system',
                    content: data.message || 'Unknown error occurred.',
                    createdAt: new Date().toISOString(),
                    streaming: false,
                  },
                ]);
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

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setConnectionStatus('disconnected');
      setIsProcessing(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `error-${Date.now()}`,
          role: 'system',
          content:
            'Connection was lost. Attempting to reconnect. Use the Reconnect button or try again shortly.',
          createdAt: new Date().toISOString(),
          streaming: false,
        },
      ]);
      scheduleReconnect();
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
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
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
