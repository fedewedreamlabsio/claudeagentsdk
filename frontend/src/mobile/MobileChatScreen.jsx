import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useClerk } from '@clerk/clerk-react';

import { api } from '../api/client.js';
import ChatPanel from '../components/workspace/ChatPanel.jsx';
import Composer from '../components/workspace/Composer.jsx';
import { useWorkspaceSession } from '../hooks/useWorkspaceSession.js';
import useSelectedWorkspaceStore from '../store/useSelectedWorkspaceStore.js';

const pickLatestSessionId = (sessions) => {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  const first = sessions[0];
  return first?.id || null;
};

const MobileChatInner = ({ workspaceId, workspaceName, userApiKey, loadingUserApiKey, sessionId }) => {
  const navigate = useNavigate();
  const { signOut } = useClerk();

  const {
    messages,
    connectionStatus,
    isProcessing,
    sendMessage,
    reconnect,
  } = useWorkspaceSession({
    workspaceId,
    sessionId,
    requireUserApiKey: true,
    userHasKey: Boolean(userApiKey),
    userKeyStatusReady: !loadingUserApiKey,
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

  if (connectionStatus === 'requires-api-key') {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/40 p-6">
          <div className="text-sm font-semibold text-slate-100">Finish setup on desktop</div>
          <p className="mt-2 text-xs text-slate-400">
            This account needs API key setup before chats can start. Configure it on desktop, then come back here.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => navigate('/m/workspaces')}
              className="rounded-lg border border-slate-800 bg-slate-950/40 px-4 py-2 text-sm font-semibold text-slate-200"
            >
              Switch workspace
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm font-semibold text-rose-200"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full min-h-0 flex-col gap-3 px-3 py-3">
      <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-200">{workspaceName || 'Workspace'}</div>
          <div className="mt-0.5 text-xs text-slate-500">Status: {connectionStatus}</div>
        </div>
        {(connectionStatus === 'disconnected' || connectionStatus === 'error') ? (
          <button
            type="button"
            onClick={reconnect}
            className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200"
          >
            Reconnect
          </button>
        ) : (
          <button
            type="button"
            onClick={() => navigate('/m/workspaces')}
            className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-xs font-semibold text-slate-200"
          >
            Workspaces
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1">
        <ChatPanel
          messages={messages}
          isProcessing={isProcessing}
          connectionStatus={connectionStatus}
          onReconnect={reconnect}
        />
      </div>

      <Composer
        onSend={(content) => sendMessage(content)}
        disabled={!canSend}
      />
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

  const { data: userApiKey, isLoading: loadingUserApiKey } = useQuery({
    queryKey: ['user-api-key'],
    queryFn: async () => {
      const { data } = await api.getUserApiKey();
      return data;
    },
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
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-6">
          <div className="text-sm font-semibold text-slate-100">Select a workspace</div>
          <p className="mt-2 text-xs text-slate-500">
            Mobile is focused on chatting in existing workspaces.
          </p>
          <button
            type="button"
            onClick={() => navigate('/m/workspaces')}
            className="mt-4 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
          >
            Choose workspace
          </button>
        </div>
      </div>
    );
  }

  if (loadingSessions) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-6 text-sm text-slate-400">
          Loading chat history…
        </div>
      </div>
    );
  }

  const resumeSessionId = pickLatestSessionId(sessions);

  return (
    <MobileChatInner
      workspaceId={effectiveWorkspaceId}
      workspaceName={workspace?.name}
      userApiKey={userApiKey}
      loadingUserApiKey={loadingUserApiKey}
      sessionId={resumeSessionId}
    />
  );
};

export default MobileChatScreen;
