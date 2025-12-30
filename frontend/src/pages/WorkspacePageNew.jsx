import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useClerk, useUser } from '@clerk/clerk-react';
import clsx from 'clsx';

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

// Sidebar toggle button component
const SidebarToggle = ({ collapsed, onClick, side, label }) => (
  <button
    type="button"
    onClick={onClick}
    className={clsx(
      'absolute top-1/2 z-20 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-slate-800 text-slate-400 shadow-elevated transition-all hover:bg-slate-700 hover:text-slate-200',
      side === 'left' ? '-right-3' : '-left-3'
    )}
    title={`${collapsed ? 'Expand' : 'Collapse'} ${label}`}
  >
    <svg
      className={clsx('h-3 w-3 transition-transform', {
        'rotate-180': side === 'left' ? !collapsed : collapsed,
      })}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
    </svg>
  </button>
);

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
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState(false);
  const [rightSidebarCollapsed, setRightSidebarCollapsed] = useState(false);

  // Keyboard shortcuts for sidebar toggle
  const handleKeyDown = useCallback((event) => {
    // Cmd/Ctrl + [ to toggle left sidebar
    if ((event.metaKey || event.ctrlKey) && event.key === '[') {
      event.preventDefault();
      setLeftSidebarCollapsed((prev) => !prev);
    }
    // Cmd/Ctrl + ] to toggle right sidebar
    if ((event.metaKey || event.ctrlKey) && event.key === ']') {
      event.preventDefault();
      setRightSidebarCollapsed((prev) => !prev);
    }
  }, []);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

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
    <div className="flex min-h-screen flex-col bg-surface-base text-slate-100">
      <TopBar
        connectionStatus={connectionStatus}
        totalCostUsd={totalCostUsd || 0}
        userEmail={userEmail}
        onLogout={() => signOut()}
      />

      <div className="flex flex-1 min-h-0">
        {/* Left Sidebar - Workspace Selector */}
        <div
          className={clsx(
            'sticky top-[76px] relative flex h-[calc(100vh-76px)] flex-shrink-0 flex-col border-r border-slate-800/50 bg-slate-900/50 transition-all duration-300 ease-in-out',
            leftSidebarCollapsed ? 'w-0 overflow-hidden border-r-0' : 'w-72 overflow-y-auto'
          )}
        >
          <SidebarToggle
            collapsed={leftSidebarCollapsed}
            onClick={() => setLeftSidebarCollapsed(!leftSidebarCollapsed)}
            side="left"
            label="workspaces"
          />
          <div className={clsx('flex flex-col flex-1 min-w-[288px]', leftSidebarCollapsed && 'opacity-0')}>
            <WorkspaceSelector
              selectedWorkspaceId={selectedWorkspaceId}
              onSelect={handleSelectWorkspace}
            />
            {selectedWorkspaceId && (
              <div className="flex-1 overflow-y-auto border-t border-slate-800/50 p-3">
                <h2 className="mb-3 px-2 text-xs font-medium text-slate-400">
                  Upload Files
                </h2>
                <FileUpload workspaceId={selectedWorkspaceId} />
              </div>
            )}
          </div>
        </div>

        {/* Collapsed Left Sidebar Indicator */}
        {leftSidebarCollapsed && (
          <div className="sticky top-[76px] flex h-[calc(100vh-76px)] w-12 flex-shrink-0 flex-col items-center border-r border-slate-800/50 bg-slate-900/30 py-4">
            <button
              type="button"
              onClick={() => setLeftSidebarCollapsed(false)}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-800/50 hover:text-slate-300"
              title="Expand workspaces (⌘[)"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
              </svg>
            </button>
          </div>
        )}

        {/* Main Content Area */}
        <main className="flex flex-1 min-h-0 flex-col overflow-hidden">
          {!selectedWorkspaceId ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="text-center animate-fade-in max-w-sm">
                {/* Minimal geometric illustration */}
                <div className="mx-auto mb-6 relative w-20 h-20">
                  <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-slate-700/40 to-slate-800/40 rotate-6" />
                  <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-slate-700/60 to-slate-800/60 -rotate-3" />
                  <div className="absolute inset-0 rounded-2xl bg-slate-800/80 flex items-center justify-center">
                    <svg className="h-8 w-8 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                    </svg>
                  </div>
                </div>
                <h3 className="mb-2 text-lg font-medium text-slate-200">No workspace selected</h3>
                <p className="text-sm text-slate-500 leading-relaxed">
                  Select a workspace from the sidebar or create a new one to start collaborating with Claude.
                </p>
                {leftSidebarCollapsed && (
                  <button
                    type="button"
                    onClick={() => setLeftSidebarCollapsed(false)}
                    className="mt-5 inline-flex items-center gap-2 rounded-lg bg-workspace-accent px-4 py-2 text-sm font-medium text-white shadow-soft transition-all hover:bg-workspace-accent/90"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                    </svg>
                    Show workspaces
                  </button>
                )}
              </div>
            </div>
          ) : loadingWorkspace ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="flex flex-col items-center gap-3 animate-fade-in">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-700 border-t-workspace-accent" />
                <span className="text-sm text-slate-500">Loading workspace…</span>
              </div>
            </div>
          ) : loadingSessions ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400" />
            </div>
          ) : (
            <div className="flex flex-1 min-h-0 flex-col gap-4 p-6">
              {/* Workspace header - constrained width */}
              <div className="mx-auto w-full max-w-4xl">
                <div className="flex items-center justify-between rounded-xl bg-slate-900/50 px-5 py-4 shadow-soft">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-100 truncate">{workspace?.name}</h2>
                    {workspace?.description && (
                      <p className="mt-1 text-sm text-slate-400 truncate">{workspace.description}</p>
                    )}
                  </div>
                  <button
                    onClick={() => navigate(`/workspace/${selectedWorkspaceId}/files`)}
                    className="ml-4 flex flex-shrink-0 items-center gap-2 rounded-lg bg-slate-800/80 px-4 py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-700/80 hover:text-slate-100"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    Files
                  </button>
                </div>
              </div>

              {/* Chat area - constrained width for readability */}
              <div className="flex-1 min-h-0 mx-auto w-full max-w-4xl">
                <ChatPanel
                  messages={messages}
                  isProcessing={isProcessing}
                  connectionStatus={connectionStatus}
                  onReconnect={reconnect}
                />
              </div>

              {/* Composer - constrained width */}
              <div className="mx-auto w-full max-w-4xl">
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
              </div>
            </div>
          )}
        </main>

        {/* Right Sidebar - Tool Timeline */}
        {selectedWorkspaceId && (
          <>
            {/* Collapsed Right Sidebar Indicator */}
            {rightSidebarCollapsed && (
              <div className="sticky top-[76px] flex h-[calc(100vh-76px)] w-12 flex-shrink-0 flex-col items-center border-l border-slate-800/50 bg-slate-900/30 py-4">
                <button
                  type="button"
                  onClick={() => setRightSidebarCollapsed(false)}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-800/50 hover:text-slate-300"
                  title="Expand tools (⌘])"
                >
                  <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => setRightSidebarCollapsed(false)}
                  className="mt-2 flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-800/50 hover:text-slate-300"
                  title="Expand settings (⌘])"
                >
                  <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                </button>
              </div>
            )}

            <aside
              className={clsx(
                'sticky top-[76px] relative flex h-[calc(100vh-76px)] flex-shrink-0 flex-col gap-4 border-l border-slate-800/50 bg-slate-900/50 transition-all duration-300 ease-in-out',
                rightSidebarCollapsed ? 'w-0 overflow-hidden border-l-0 p-0' : 'w-80 overflow-y-auto p-5'
              )}
            >
              <SidebarToggle
                collapsed={rightSidebarCollapsed}
                onClick={() => setRightSidebarCollapsed(!rightSidebarCollapsed)}
                side="right"
                label="tools"
              />
              <div className={clsx('flex flex-col gap-4 min-w-[300px]', rightSidebarCollapsed && 'opacity-0')}>
                <ToolTimeline events={toolEvents} />
                <WorkspacePluginsPanel workspaceId={selectedWorkspaceId} />
                <UserApiKeyPanel />
              </div>
            </aside>
          </>
        )}
      </div>
    </div>
  );
};

export default WorkspacePageNew;
