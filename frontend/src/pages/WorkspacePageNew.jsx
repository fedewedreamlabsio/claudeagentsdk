import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useClerk, useUser } from '@clerk/clerk-react';

import { api } from '../api/client.js';
import { useWorkspaceSession } from '../hooks/useWorkspaceSession.js';
import ChatPanel from '../components/workspace/ChatPanel.jsx';
import Composer from '../components/workspace/Composer.jsx';
import FileUpload from '../components/workspace/FileUpload.jsx';
import ToolTimeline from '../components/workspace/ToolTimeline.jsx';
import TopBar from '../components/workspace/TopBar.jsx';
import WorkspaceSelector from '../components/workspace/WorkspaceSelector.jsx';
import WorkspacePluginsPanel from '../components/workspace/WorkspacePluginsPanel.jsx';
import UserApiKeyPanel from '../components/settings/UserApiKeyPanel.jsx';

const pickLatestSessionId = (sessions) => {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  return sessions[0]?.id || null;
};

const WorkspacePageNew = () => {
  const navigate = useNavigate();
  const { user } = useUser();
  const { signOut } = useClerk();
  const userEmail =
    user?.primaryEmailAddress?.emailAddress ||
    user?.emailAddresses?.[0]?.emailAddress ||
    user?.username ||
    user?.id ||
    null;

  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(null);

  const {
    data: workspace,
    isLoading: loadingWorkspace,
  } = useQuery({
    queryKey: ['workspace', selectedWorkspaceId],
    queryFn: async () => {
      const { data } = await api.getWorkspace(selectedWorkspaceId);
      return data;
    },
    enabled: Boolean(selectedWorkspaceId),
  });

  const {
    data: userApiKey,
    isLoading: loadingUserApiKey,
  } = useQuery({
    queryKey: ['user-api-key'],
    queryFn: async () => {
      const { data } = await api.getUserApiKey();
      return data;
    },
  });

  const {
    data: sessions,
    isLoading: loadingSessions,
    isError: sessionsError,
  } = useQuery({
    queryKey: ['sessions', selectedWorkspaceId],
    queryFn: async () => {
      const { data } = await api.listSessions(selectedWorkspaceId);
      return data;
    },
    enabled: Boolean(selectedWorkspaceId),
  });

  const resumeSessionId = sessionsError ? null : pickLatestSessionId(sessions);
  const canConnectSession = Boolean(selectedWorkspaceId) && (!loadingSessions || sessionsError);

  const {
    messages,
    toolEvents,
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
    reconnect,
  } = useWorkspaceSession({
    workspaceId: canConnectSession ? selectedWorkspaceId : null,
    sessionId: resumeSessionId,
    requireUserApiKey: true,
    userHasKey: Boolean(userApiKey),
    userKeyStatusReady: !loadingUserApiKey,
  });

  const handleSelectWorkspace = (workspaceId) => {
    setSelectedWorkspaceId(workspaceId);
  };

  const handleSendMessage = (content) => sendMessage(content);

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <TopBar
        connectionStatus={connectionStatus}
        totalCostUsd={totalCostUsd || 0}
        userEmail={userEmail}
        onLogout={() => signOut()}
      />

      <div className="flex flex-1 min-h-0">
        {/* Left Sidebar - Workspace Selector */}
        <div className="sticky top-[76px] flex h-[calc(100vh-76px)] w-72 flex-shrink-0 flex-col overflow-y-auto border-r border-slate-800 bg-slate-900/40">
          <WorkspaceSelector
            selectedWorkspaceId={selectedWorkspaceId}
            onSelect={handleSelectWorkspace}
          />
          {selectedWorkspaceId && (
            <div className="flex-1 overflow-y-auto border-t border-slate-800 p-3">
              <h2 className="mb-3 px-2 text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
                Upload Files
              </h2>
              <FileUpload workspaceId={selectedWorkspaceId} />
            </div>
          )}
        </div>

        {/* Main Content Area */}
        <main className="flex flex-1 min-h-0 flex-col gap-4 overflow-hidden p-6">
          {!selectedWorkspaceId ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="text-center">
                <svg
                  className="mx-auto mb-4 h-16 w-16 text-slate-700"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                  />
                </svg>
                <h3 className="mb-2 text-lg font-medium text-slate-400">No Workspace Selected</h3>
                <p className="text-sm text-slate-600">
                  Select a workspace from the sidebar or create a new one to get started.
                </p>
              </div>
            </div>
          ) : loadingWorkspace ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400" />
            </div>
          ) : loadingSessions ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400" />
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/40 px-4 py-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-200">{workspace?.name}</h2>
                  {workspace?.description && (
                    <p className="mt-1 text-sm text-slate-500">{workspace.description}</p>
                  )}
                </div>
                <button
                  onClick={() => navigate(`/workspace/${selectedWorkspaceId}/files`)}
                  className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors flex items-center gap-2"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  View Files
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <ChatPanel
                  messages={messages}
                  isProcessing={isProcessing}
                  connectionStatus={connectionStatus}
                  onReconnect={reconnect}
                />
              </div>
              <Composer
                onSend={handleSendMessage}
                disabled={
                  isProcessing ||
                  connectionStatus === 'connecting' ||
                  connectionStatus === 'loading' ||
                  connectionStatus === 'requires-api-key' ||
                  connectionStatus === 'disconnected' ||
                  connectionStatus === 'error'
                }
              />
            </>
          )}
        </main>

        {/* Right Sidebar - Tool Timeline */}
        {selectedWorkspaceId && (
          <aside className="sticky top-[76px] flex h-[calc(100vh-76px)] w-80 flex-shrink-0 flex-col gap-4 overflow-y-auto border-l border-slate-800 bg-slate-900/40 p-6">
            <ToolTimeline events={toolEvents} />
            <WorkspacePluginsPanel workspaceId={selectedWorkspaceId} />
            <UserApiKeyPanel />
          </aside>
        )}
      </div>
    </div>
  );
};

export default WorkspacePageNew;
