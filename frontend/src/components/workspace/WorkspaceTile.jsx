import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../../api/client.js';
import { useWorkspaceSession } from '../../hooks/useWorkspaceSession.js';
import ChatPanel from './ChatPanel.jsx';
import Composer from './Composer.jsx';
import WorkspaceFilesPanel from './WorkspaceFilesPanel.jsx';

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
  onMetricsChange,
}) => {
  const [activeView, setActiveView] = useState('chat');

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

  const { data: workspaceApiKey, isLoading: loadingWorkspaceApiKey } = useQuery({
    queryKey: ['workspace-api-key', workspaceId],
    queryFn: async () => {
      const { data } = await api.getWorkspaceApiKey(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });

  const resumeSessionId = sessionsError ? null : pickLatestSessionId(sessions);
  const canConnectSession = Boolean(workspaceId) && (!loadingSessions || sessionsError);
  const userHasKey = Boolean(workspaceApiKey);
  const userKeyStatusReady = !loadingWorkspaceApiKey;

  const {
    messages,
    hasMoreMessages,
    isHistoryLoading,
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
    loadOlderMessages,
    reconnect,
    runnerStatus,
    slashCommands = [],
  } = useWorkspaceSession(
    canConnectSession
      ? {
          workspaceId,
          sessionId: resumeSessionId,
          requireUserApiKey: true,
          userHasKey,
          userKeyStatusReady,
          messageLimit: 30,
          messageLimitStep: 30,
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
        <div className="flex items-center gap-2 rounded-xl bg-white/5 p-1 text-[11px] text-white/70">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setActiveView('chat');
            }}
            className={clsx(
              'rounded-lg px-2.5 py-1 font-medium transition-colors',
              activeView === 'chat' ? 'bg-accent text-white shadow-accent-glow' : 'hover:bg-white/10'
            )}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setActiveView('files');
            }}
            className={clsx(
              'rounded-lg px-2.5 py-1 font-medium transition-colors',
              activeView === 'files' ? 'bg-accent text-white shadow-accent-glow' : 'hover:bg-white/10'
            )}
          >
            Files
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        {activeView === 'chat' ? (
          <>
            <div className="min-h-0 flex-1">
              <ChatPanel
                messages={messages}
                isProcessing={isProcessing}
                connectionStatus={connectionStatus}
                onReconnect={reconnect}
                runnerStatus={runnerStatus}
                onLoadOlder={loadOlderMessages}
                hasMoreMessages={hasMoreMessages}
                isHistoryLoading={isHistoryLoading}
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
              slashCommands={slashCommands}
            />
          </>
        ) : (
          <WorkspaceFilesPanel workspaceId={workspaceId} compact />
        )}
      </div>
    </section>
  );
};

export default WorkspaceTile;
