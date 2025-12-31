import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../../api/client.js';
import { useWorkspaceSession } from '../../hooks/useWorkspaceSession.js';
import ChatPanel from './ChatPanel.jsx';
import Composer from './Composer.jsx';

const STATUS_DOT = {
  connected: 'bg-emerald-400',
  ready: 'bg-emerald-400',
  streaming: 'bg-accent animate-pulse',
  loading: 'bg-amber-400 animate-pulse',
  connecting: 'bg-amber-400 animate-pulse',
  disconnected: 'bg-slate-500',
  error: 'bg-rose-500',
  idle: 'bg-slate-500',
};

const pickLatestSessionId = (sessions) => {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  return sessions[0]?.id || null;
};

const WorkspaceTile = ({
  workspaceId,
  isFocused,
  onFocus,
  userHasKey,
  userKeyStatusReady,
  onMetricsChange,
}) => {
  const navigate = useNavigate();

  const { data: workspace, isLoading: loadingWorkspace } = useQuery({
    queryKey: ['workspace', workspaceId],
    queryFn: async () => {
      const { data } = await api.getWorkspace(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });

  const { data: sessions, isLoading: loadingSessions, isError: sessionsError } = useQuery({
    queryKey: ['sessions', workspaceId],
    queryFn: async () => {
      const { data } = await api.listSessions(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });

  const resumeSessionId = sessionsError ? null : pickLatestSessionId(sessions);
  const canConnectSession = Boolean(workspaceId) && (!loadingSessions || sessionsError);

  const {
    messages,
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
    reconnect,
    runnerStatus,
  } = useWorkspaceSession(
    canConnectSession
      ? {
          workspaceId,
          sessionId: resumeSessionId,
          requireUserApiKey: true,
          userHasKey,
          userKeyStatusReady,
        }
      : null,
  );

  useEffect(() => {
    if (!workspaceId || !onMetricsChange) return;
    onMetricsChange(workspaceId, {
      status: connectionStatus,
      cost: totalCostUsd,
    });
  }, [workspaceId, connectionStatus, totalCostUsd, onMetricsChange]);

  const handleSendMessage = (content) => sendMessage(content);
  const statusClass = STATUS_DOT[connectionStatus] || STATUS_DOT.idle;

  return (
    <section
      className={clsx(
        'flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border bg-white/5 shadow-soft transition-all',
        isFocused ? 'border-accent/40 shadow-accent-glow' : 'border-glass-border'
      )}
      onClick={() => onFocus?.(workspaceId)}
      aria-busy={loadingWorkspace}
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={clsx('h-2 w-2 rounded-full', statusClass)} title={`Status: ${connectionStatus}`} />
            <h3 className="truncate text-sm font-semibold text-white/90">
              {workspace?.name || 'Workspace'}
            </h3>
          </div>
          {workspace?.description && (
            <p className="mt-1 truncate text-xs text-white/40">{workspace.description}</p>
          )}
        </div>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            navigate(`/workspace/${workspaceId}/files`);
          }}
          className="flex items-center gap-2 rounded-xl glass-subtle px-3 py-2 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white/90"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
          Files
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        <div className="min-h-0 flex-1">
          <ChatPanel
            messages={messages}
            isProcessing={isProcessing}
            connectionStatus={connectionStatus}
            onReconnect={reconnect}
            runnerStatus={runnerStatus}
            compact
          />
        </div>
        <Composer
          onSend={handleSendMessage}
          compact
          disabled={
            isProcessing ||
            connectionStatus === 'connecting' ||
            connectionStatus === 'loading' ||
            connectionStatus === 'requires-api-key' ||
            connectionStatus === 'disconnected' ||
            connectionStatus === 'error'
          }
        />
      </div>
    </section>
  );
};

export default WorkspaceTile;
