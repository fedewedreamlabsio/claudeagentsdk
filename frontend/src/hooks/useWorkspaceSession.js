import { useEffect, useRef, useState } from 'react';

import { api, buildWebSocketUrl } from '../api/client.js';
import useAuthStore from '../store/useAuthStore.js';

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

export const useWorkspaceSession = (sessionId) => {
  const token = useAuthStore((state) => state.token);
  const [messages, setMessages] = useState([]);
  const [toolEvents, setToolEvents] = useState([]);
  const [connectionStatus, setConnectionStatus] = useState('idle');
  const [isProcessing, setIsProcessing] = useState(false);
  const [totalCostUsd, setTotalCostUsd] = useState(0);
  const wsRef = useRef(null);

  useEffect(() => {
    if (!sessionId || !token) return undefined;

    let cancelled = false;
    setConnectionStatus('loading');

    api
      .getSessionDetail(sessionId)
      .then(({ data }) => {
        if (cancelled) return;
        setMessages(data.messages.map(convertMessage));
        setToolEvents(data.tool_events.map(convertToolEvent));
        setTotalCostUsd(data.total_cost_usd || 0);
        setConnectionStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setConnectionStatus('error');
      });

    return () => {
      cancelled = true;
      setMessages([]);
      setToolEvents([]);
      setTotalCostUsd(0);
      setIsProcessing(false);
    };
  }, [sessionId, token]);

  useEffect(() => {
    if (!sessionId || !token) return undefined;

    const url = buildWebSocketUrl(sessionId, token);
    const ws = new WebSocket(url);
    wsRef.current = ws;
    setConnectionStatus('connecting');

    ws.addEventListener('open', () => {
      setConnectionStatus('connected');
    });

    ws.addEventListener('close', () => {
      setConnectionStatus('disconnected');
      wsRef.current = null;
      setIsProcessing(false);
    });

    ws.addEventListener('error', () => {
      setConnectionStatus('error');
    });

    ws.addEventListener('message', (event) => {
      try {
        const data = JSON.parse(event.data);
        switch (data.type) {
          case 'ready':
            setConnectionStatus('connected');
            break;
          case 'text':
            setIsProcessing(true);
            setConnectionStatus('streaming');
            setMessages((prev) => {
              if (!prev.length || prev[prev.length - 1].role !== 'assistant' || !prev[prev.length - 1].streaming) {
                return [
                  ...prev,
                  {
                    id: `assistant-stream-${Date.now()}`,
                    role: 'assistant',
                    content: data.content,
                    createdAt: new Date().toISOString(),
                    streaming: true,
                  },
                ];
              }
              const updated = [...prev];
              updated[updated.length - 1] = {
                ...updated[updated.length - 1],
                content: `${updated[updated.length - 1].content}${data.content}`,
              };
              return updated;
            });
            break;
          case 'tool_event':
            setToolEvents((prev) => {
              const existing = prev.find((eventItem) => eventItem.id === data.event_id);
              if (existing) {
                return prev.map((eventItem) =>
                  eventItem.id === data.event_id
                    ? {
                        ...eventItem,
                        status: data.status || eventItem.status,
                        input: data.tool_input ?? eventItem.input,
                      }
                    : eventItem,
                );
              }
              return [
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
            });
            break;
          case 'complete':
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
            break;
          default:
            break;
        }
      } catch (error) {
        console.error('Failed to parse websocket message', error);
      }
    });

    return () => {
      ws.close(1000, 'switching session');
      wsRef.current = null;
    };
  }, [sessionId, token]);

  const sendMessage = (content) => {
    const trimmed = content.trim();
    if (!trimmed || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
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

    wsRef.current.send(JSON.stringify({ message: trimmed }));
    setIsProcessing(true);
    return true;
  };

  return {
    messages,
    toolEvents,
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
  };
};
