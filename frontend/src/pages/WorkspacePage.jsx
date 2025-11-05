import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../api/client.js';
import { useWorkspaceSession } from '../hooks/useWorkspaceSession.js';
import useAuthStore from '../store/useAuthStore.js';
import ChatPanel from '../components/workspace/ChatPanel.jsx';
import Composer from '../components/workspace/Composer.jsx';
import FilePreview from '../components/workspace/FilePreview.jsx';
import FileTree from '../components/workspace/FileTree.jsx';
import SessionSidebar from '../components/workspace/SessionSidebar.jsx';
import ToolTimeline from '../components/workspace/ToolTimeline.jsx';
import TopBar from '../components/workspace/TopBar.jsx';

const WorkspacePage = () => {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const token = useAuthStore((state) => state.token);
  const queryClient = useQueryClient();

  const [selectedSessionId, setSelectedSessionId] = useState(null);
  const [selectedFilePath, setSelectedFilePath] = useState('');
  const [creatingSession, setCreatingSession] = useState(false);

  const sessionLookup = useMemo(() => {
    const map = new Map();
    sessions.forEach((item) => {
      map.set(item.id, item);
    });
    return map;
  }, [sessions]);

  const selectedSession = selectedSessionId ? sessionLookup.get(selectedSessionId) : null;
  const activeWorkspaceId = selectedSession?.workspace_id ?? null;

  const {
    data: sessions = [],
    isLoading: loadingSessions,
  } = useQuery({
    queryKey: ['sessions'],
    queryFn: async () => {
      const { data } = await api.listSessions();
      return data;
    },
    enabled: Boolean(token),
  });

  const {
    data: fileTree,
    isLoading: loadingFileTree,
  } = useQuery({
    queryKey: ['file-tree'],
    queryFn: async () => {
      const { data } = await api.getFileTree();
      return data;
    },
    staleTime: 60_000,
    enabled: Boolean(token),
  });

  const {
    data: fileContent,
    isFetching: loadingFileContent,
  } = useQuery({
    queryKey: ['file-content', selectedFilePath],
    queryFn: async () => {
      if (!selectedFilePath) return null;
      const { data } = await api.getFileContent(selectedFilePath);
      return data;
    },
    enabled: Boolean(selectedFilePath && token),
  });

  useEffect(() => {
    if (sessions.length > 0 && !selectedSessionId) {
      setSelectedSessionId(sessions[0].id);
    }
  }, [sessions, selectedSessionId]);

  const {
    messages,
    toolEvents,
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
  } = useWorkspaceSession({ workspaceId: activeWorkspaceId, sessionId: selectedSessionId });

  const handleCreateSession = async () => {
    const fallbackWorkspaceId = activeWorkspaceId || sessions.find((row) => row.workspace_id)?.workspace_id;
    if (!fallbackWorkspaceId) {
      return;
    }
    setCreatingSession(true);
    try {
      const { data } = await api.createSession({
        workspace_id: fallbackWorkspaceId,
        title: `Workspace ${new Date().toLocaleTimeString()}`,
      });
      await queryClient.invalidateQueries({ queryKey: ['sessions'] });
      setSelectedSessionId(data.id);
    } finally {
      setCreatingSession(false);
    }
  };

  const handleSelectSession = (sessionId) => {
    setSelectedSessionId(sessionId);
  };

  const handleSendMessage = (content) => sendMessage(content);

  useEffect(() => {
    if (!isProcessing && selectedSessionId) {
      queryClient.invalidateQueries({ queryKey: ['sessions'] }).catch(() => {});
    }
  }, [isProcessing, selectedSessionId, queryClient]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <TopBar connectionStatus={connectionStatus} totalCostUsd={totalCostUsd || 0} user={user} onLogout={logout} />

      <div className="flex flex-1 overflow-hidden">
        <div className="flex h-full w-72 flex-col border-r border-slate-800 bg-slate-900/40">
          <SessionSidebar
            sessions={sessions}
            selectedSessionId={selectedSessionId}
            onSelect={handleSelectSession}
            onCreate={handleCreateSession}
            isCreating={creatingSession}
            isLoading={loadingSessions}
          />
          <div className="h-0 flex-1 overflow-y-auto border-t border-slate-800 px-3 py-4">
            <h2 className="px-2 text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">Files</h2>
            {loadingFileTree ? (
              <div className="mt-4 text-sm text-slate-500">Building tree…</div>
            ) : (
              <FileTree
                tree={fileTree}
                onSelectFile={(path) => setSelectedFilePath(path)}
                selectedPath={selectedFilePath}
              />
            )}
          </div>
        </div>

        <main className="flex flex-1 flex-col gap-4 overflow-hidden p-6">
          <ChatPanel messages={messages} />
          <Composer
            onSend={handleSendMessage}
            disabled={!selectedSessionId || isProcessing || connectionStatus === 'connecting' || connectionStatus === 'loading'}
          />
        </main>

        <aside className="flex w-80 flex-col gap-4 border-l border-slate-800 bg-slate-900/40 p-6">
          <ToolTimeline events={toolEvents} />
          <FilePreview
            path={selectedFilePath}
            content={fileContent?.content || ''}
            isLoading={loadingFileContent}
          />
        </aside>
      </div>
    </div>
  );
};

export default WorkspacePage;
