import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useClerk } from '@clerk/clerk-react';
import clsx from 'clsx';

import { api } from '../api/client.js';
import ChatPanel from '../components/workspace/ChatPanel.jsx';
import MobileAccountSheet from './MobileAccountSheet.jsx';
import MobileComposer from './MobileComposer.jsx';
import { useWorkspaceSession } from '../hooks/useWorkspaceSession.js';
import useSelectedWorkspaceStore from '../store/useSelectedWorkspaceStore.js';

const isScheduleSession = (session) => {
  const title = session?.title || '';
  return title.startsWith('Schedule:');
};

const pickLatestSessionId = (sessions) => {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  const liveSession = sessions.find((session) => !isScheduleSession(session));
  return (liveSession || sessions[0])?.id || null;
};

const MobileChatInner = ({ workspaceId, workspaceName, userApiKey, loadingUserApiKey, sessionId }) => {
  const navigate = useNavigate();
  const { signOut } = useClerk();
  const [showAccount, setShowAccount] = useState(false);

  const {
    messages,
    hasMoreMessages,
    isHistoryLoading,
    connectionStatus,
    isProcessing,
    sendMessage,
    loadOlderMessages,
    reconnect,
    syncNow,
    runnerStatus,
    slashCommands = [],
  } = useWorkspaceSession({
    workspaceId,
    sessionId,
    requireUserApiKey: true,
    userHasKey: Boolean(userApiKey),
    userKeyStatusReady: !loadingUserApiKey,
    messageLimit: 50,
    messageLimitStep: 50,
  });

  const canSend = useMemo(() => {
    return !(
      isProcessing ||
      connectionStatus === 'connecting' ||
      connectionStatus === 'loading' ||
      connectionStatus === 'requires-api-key' ||
      connectionStatus === 'disconnected' ||
      connectionStatus === 'error'
    );
  }, [connectionStatus, isProcessing]);

  const statusColor = useMemo(() => {
    if (connectionStatus === 'connected') return 'bg-emerald-400';
    if (connectionStatus === 'streaming') return 'bg-accent glow-pulse';
    if (connectionStatus === 'connecting' || connectionStatus === 'loading') return 'bg-amber-400 animate-pulse';
    return 'bg-slate-500';
  }, [connectionStatus]);

  const statusLabel = useMemo(() => {
    if (connectionStatus === 'connected') return 'Online';
    if (connectionStatus === 'streaming') return 'Generating';
    if (connectionStatus === 'connecting') return 'Connecting';
    if (connectionStatus === 'loading') return 'Loading';
    return connectionStatus;
  }, [connectionStatus]);

  if (connectionStatus === 'requires-api-key') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center animate-fade-in">
        <div className="w-full max-w-md rounded-2xl bg-slate-900/50 p-6 shadow-elevated">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10">
            <svg className="h-7 w-7 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
            </svg>
          </div>
          <div className="text-lg font-semibold text-slate-100">Finish setup on desktop</div>
          <p className="mt-2 text-sm text-slate-400">
            Add your API key on desktop to start chatting.
          </p>
          <div className="mt-6 flex flex-col gap-3">
            <button
              type="button"
              onClick={() => navigate('/m/workspaces')}
              className="touch-target rounded-xl bg-slate-800/50 px-4 py-3.5 text-sm font-medium text-slate-200 btn-press"
            >
              Switch workspace
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="touch-target rounded-xl bg-rose-500/10 px-4 py-3.5 text-sm font-medium text-rose-300 btn-press"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full min-h-0 flex-col gap-2 px-3 pb-2 safe-area-top safe-area-x">
      {/* Glass header bar */}
      <div className="flex items-center justify-between gap-2 rounded-2xl glass px-3 py-2">
        <div className="min-w-0 flex items-center gap-2">
          <div className="truncate text-sm font-medium text-white/90">{workspaceName || 'Workspace'}</div>
          <div className="flex items-center gap-1.5 text-[11px] text-white/50">
            <span className={clsx('h-1.5 w-1.5 rounded-full', statusColor)} />
            {statusLabel}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate('/m/workspaces')}
            className="flex h-8 w-8 items-center justify-center rounded-xl glass-subtle text-white/70 active:bg-white/10 transition-colors"
            aria-label="Workspaces"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
            </svg>
          </button>
          <button
            type="button"
            onClick={syncNow}
            className="flex h-8 w-8 items-center justify-center rounded-xl glass-subtle text-white/70 active:bg-white/10 transition-colors"
            aria-label="Sync"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </button>
          {(connectionStatus === 'disconnected' || connectionStatus === 'error') && (
            <button
              type="button"
              onClick={reconnect}
              className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/20 text-amber-300 active:bg-amber-500/25 transition-colors"
              aria-label="Reconnect"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAccount(true)}
            className="flex h-8 w-8 items-center justify-center rounded-xl glass-subtle text-white/70 active:bg-white/10 transition-colors"
            aria-label="Account"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
            </svg>
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
          enableViewportSync
        />
      </div>

      <MobileComposer
        onSend={(content) => sendMessage(content)}
        disabled={!canSend}
        isProcessing={isProcessing}
        slashCommands={slashCommands}
      />

      <MobileAccountSheet open={showAccount} onClose={() => setShowAccount(false)} />
    </div>
  );
};

const MobileChatScreen = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const selectedWorkspaceId = useSelectedWorkspaceStore((state) => state.selectedWorkspaceId);
  const setSelectedWorkspaceId = useSelectedWorkspaceStore((state) => state.setSelectedWorkspaceId);

  const workspaceIdFromQuery = searchParams.get('workspaceId');
  const effectiveWorkspaceId = selectedWorkspaceId || workspaceIdFromQuery || null;

  useEffect(() => {
    if (!workspaceIdFromQuery) return;
    if (workspaceIdFromQuery === selectedWorkspaceId) return;
    setSelectedWorkspaceId(workspaceIdFromQuery);
  }, [selectedWorkspaceId, setSelectedWorkspaceId, workspaceIdFromQuery]);

  const { data: workspaceApiKey, isLoading: loadingWorkspaceApiKey } = useQuery({
    queryKey: ['workspace-api-key', effectiveWorkspaceId],
    queryFn: async () => {
      const { data } = await api.getWorkspaceApiKey(effectiveWorkspaceId);
      return data;
    },
    enabled: Boolean(effectiveWorkspaceId),
  });

  const { data: workspace } = useQuery({
    queryKey: ['workspace', effectiveWorkspaceId],
    queryFn: async () => {
      const { data } = await api.getWorkspace(effectiveWorkspaceId);
      return data;
    },
    enabled: Boolean(effectiveWorkspaceId),
  });

  const { data: sessions, isLoading: loadingSessions } = useQuery({
    queryKey: ['sessions', effectiveWorkspaceId],
    queryFn: async () => {
      const { data } = await api.listSessions(effectiveWorkspaceId);
      return data;
    },
    enabled: Boolean(effectiveWorkspaceId),
  });

  if (!effectiveWorkspaceId) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center animate-fade-in">
        <div className="w-full max-w-sm rounded-2xl bg-slate-900/50 p-8 shadow-elevated">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-workspace-accent/10">
            <svg className="h-8 w-8 text-workspace-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 10h8m-8 4h5m-7 7l4-4h10a2 2 0 002-2V7a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </div>
          <div className="text-lg font-semibold text-slate-100">Select a workspace</div>
          <p className="mt-2 text-sm text-slate-500">
            Choose a workspace to start chatting with Claude.
          </p>
          <button
            type="button"
            onClick={() => navigate('/m/workspaces')}
            className="touch-target mt-6 w-full rounded-xl bg-workspace-accent px-4 py-3.5 text-sm font-medium text-white shadow-soft btn-press"
          >
            Choose workspace
          </button>
        </div>
      </div>
    );
  }

  if (loadingSessions) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center animate-fade-in">
        <div className="flex flex-col items-center gap-4 rounded-2xl bg-slate-900/50 p-8 text-sm text-slate-400 shadow-soft">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-600 border-t-workspace-accent" />
          <span>Loading chat history…</span>
        </div>
      </div>
    );
  }

  const resumeSessionId = pickLatestSessionId(sessions);

  return (
    <MobileChatInner
      workspaceId={effectiveWorkspaceId}
      workspaceName={workspace?.name}
        userApiKey={workspaceApiKey}
        loadingUserApiKey={loadingWorkspaceApiKey}
      sessionId={resumeSessionId}
    />
  );
};

export default MobileChatScreen;
