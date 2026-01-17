import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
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
import WorkspaceTile from '../components/workspace/WorkspaceTile.jsx';
import WorkspaceSelector from '../components/workspace/WorkspaceSelector.jsx';
import WorkspacePluginsPanel from '../components/workspace/WorkspacePluginsPanel.jsx';
import WorkspacePersonalizationPanel from '../components/workspace/WorkspacePersonalizationPanel.jsx';
import WorkspaceApiKeyPanel from '../components/settings/UserApiKeyPanel.jsx';
import WorkspaceSchedulesPanel from '../components/workspace/WorkspaceSchedulesPanel.jsx';
import WorkspaceScheduleResultsPanel from '../components/workspace/WorkspaceScheduleResultsPanel.jsx';

const isScheduleSession = (session) => {
  const title = session?.title || '';
  return title.startsWith('Schedule:');
};

const pickLatestSessionId = (sessions) => {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  const liveSession = sessions.find((session) => !isScheduleSession(session));
  return (liveSession || sessions[0])?.id || null;
};

const parseWorkspaceIds = (value) => {
  if (!value) return [];
  return value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
};

const buildGodModeSearch = (ids, focusId) => {
  const params = new window.URLSearchParams();
  params.set('mode', 'god');
  if (ids.length) {
    params.set('workspaces', ids.join(','));
  }
  if (focusId) {
    params.set('focus', focusId);
  }
  return params.toString();
};

// Sidebar toggle button component
const SidebarToggle = ({ collapsed, onClick, side, label }) => (
  <button
    type="button"
    onClick={onClick}
    className={clsx(
      'absolute top-1/2 z-20 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full glass-light text-white/60 transition-all hover:bg-white/15 hover:text-white/90',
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
  const location = useLocation();
  const { workspaceId: routeWorkspaceId } = useParams();
  const [searchParams] = useSearchParams();
  const { user } = useUser();
  const { signOut } = useClerk();
  const userEmail =
    user?.primaryEmailAddress?.emailAddress ||
    user?.emailAddresses?.[0]?.emailAddress ||
    user?.username ||
    user?.id ||
    null;

  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(null);
  const [selectedWorkspaceIds, setSelectedWorkspaceIds] = useState([]);
  const [focusedWorkspaceId, setFocusedWorkspaceId] = useState(null);
  const [tileMetrics, setTileMetrics] = useState({});
  const [isGodMode, setIsGodMode] = useState(false);
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState(false);
  const [rightSidebarCollapsed, setRightSidebarCollapsed] = useState(true);
  const [automationsCollapsed, setAutomationsCollapsed] = useState(false);
  const [settingsCollapsed, setSettingsCollapsed] = useState(true);
  const syncingFromUrlRef = useRef(true);
  const searchValue = searchParams.toString();

  useEffect(() => {
    const params = new window.URLSearchParams(searchValue);
    const workspaceIds = parseWorkspaceIds(params.get('workspaces'));
    const focusId = params.get('focus') || workspaceIds[0] || null;
    const shouldUseGodMode =
      !routeWorkspaceId && (params.get('mode') === 'god' || workspaceIds.length > 0);

    syncingFromUrlRef.current = true;

    if (routeWorkspaceId) {
      setIsGodMode(false);
      setSelectedWorkspaceId(routeWorkspaceId);
      setSelectedWorkspaceIds([routeWorkspaceId]);
      setFocusedWorkspaceId(routeWorkspaceId);
      return;
    }

    if (shouldUseGodMode) {
      setIsGodMode(true);
      setSelectedWorkspaceId(null);
      setSelectedWorkspaceIds(workspaceIds);
      setFocusedWorkspaceId(focusId);
      return;
    }

    setIsGodMode(false);
    setSelectedWorkspaceId(null);
    setSelectedWorkspaceIds([]);
    setFocusedWorkspaceId(null);
  }, [routeWorkspaceId, searchValue]);

  useEffect(() => {
    if (syncingFromUrlRef.current) {
      syncingFromUrlRef.current = false;
      return;
    }

    if (isGodMode) {
      const ids = selectedWorkspaceIds.filter(Boolean);
      const nextSearch = buildGodModeSearch(ids, focusedWorkspaceId);
      const nextQuery = nextSearch ? `?${nextSearch}` : '';
      if (location.pathname !== '/' || location.search !== nextQuery) {
        navigate({ pathname: '/', search: nextQuery }, { replace: true });
      }
      return;
    }

    if (selectedWorkspaceId) {
      const nextPath = `/workspace/${selectedWorkspaceId}`;
      if (location.pathname !== nextPath) {
        navigate(nextPath, { replace: true });
      }
      return;
    }

    if (location.pathname !== '/' || location.search) {
      navigate('/', { replace: true });
    }
  }, [
    isGodMode,
    selectedWorkspaceId,
    selectedWorkspaceIds,
    focusedWorkspaceId,
    location.pathname,
    location.search,
    navigate,
  ]);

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

  useEffect(() => {
    document.documentElement.classList.add('workspace-desktop');
    return () => document.documentElement.classList.remove('workspace-desktop');
  }, []);

  const handleToggleGodMode = () => {
    if (!isGodMode) {
      setIsGodMode(true);
      setSelectedWorkspaceIds((prev) =>
        prev.length ? prev : selectedWorkspaceId ? [selectedWorkspaceId] : []
      );
      setFocusedWorkspaceId(
        (prev) => prev ?? selectedWorkspaceId ?? selectedWorkspaceIds[0] ?? null
      );
      setRightSidebarCollapsed(true);
      return;
    }
    setIsGodMode(false);
    setSelectedWorkspaceId(focusedWorkspaceId || selectedWorkspaceIds[0] || null);
  };

  const handleFocusWorkspace = (workspaceId) => {
    if (!workspaceId) return;
    setSelectedWorkspaceIds((prev) =>
      prev.includes(workspaceId) ? prev : [...prev, workspaceId]
    );
    setFocusedWorkspaceId(workspaceId);
  };

  const handleToggleWorkspace = (workspaceId) => {
    if (!workspaceId) return;
    setSelectedWorkspaceIds((prev) => {
      const exists = prev.includes(workspaceId);
      const next = exists ? prev.filter((id) => id !== workspaceId) : [...prev, workspaceId];
      setFocusedWorkspaceId((current) => {
        if (!exists) return workspaceId;
        if (current !== workspaceId) return current;
        return next[0] || null;
      });
      return next;
    });
  };

  const handleDeleteWorkspace = (workspaceId) => {
    if (!workspaceId) return;
    setSelectedWorkspaceIds((prev) => {
      const next = prev.filter((id) => id !== workspaceId);
      setFocusedWorkspaceId((current) => {
        if (current !== workspaceId) return current;
        return next[0] || null;
      });
      return next;
    });
    setTileMetrics((prev) => {
      if (!prev[workspaceId]) return prev;
      const next = { ...prev };
      delete next[workspaceId];
      return next;
    });
  };

  const handleTileMetrics = (workspaceId, metrics) => {
    setTileMetrics((prev) => ({
      ...prev,
      [workspaceId]: { ...(prev[workspaceId] || {}), ...metrics },
    }));
  };

  const singleWorkspaceId = isGodMode ? null : selectedWorkspaceId;
  const uploadWorkspaceId = isGodMode ? focusedWorkspaceId : selectedWorkspaceId;
  const gridWorkspaceIds = selectedWorkspaceIds.filter(Boolean);
  const gridColumns =
    gridWorkspaceIds.length <= 2 ? Math.max(gridWorkspaceIds.length, 1) : 2;
  const gridRows =
    gridColumns > 0 ? Math.ceil(gridWorkspaceIds.length / gridColumns) : 1;

  const {
    data: workspace,
    isLoading: loadingWorkspace,
  } = useQuery({
    queryKey: ['workspace', singleWorkspaceId],
    queryFn: async () => {
      const { data } = await api.getWorkspace(singleWorkspaceId);
      return data;
    },
    enabled: Boolean(singleWorkspaceId),
  });

  const {
    data: workspaceApiKey,
    isLoading: loadingWorkspaceApiKey,
  } = useQuery({
    queryKey: ['workspace-api-key', singleWorkspaceId],
    queryFn: async () => {
      const { data } = await api.getWorkspaceApiKey(singleWorkspaceId);
      return data;
    },
    enabled: Boolean(singleWorkspaceId),
  });

  const {
    data: sessions,
    isLoading: loadingSessions,
    isError: sessionsError,
  } = useQuery({
    queryKey: ['sessions', singleWorkspaceId],
    queryFn: async () => {
      const { data } = await api.listSessions(singleWorkspaceId, { limit: 50 });
      return data;
    },
    enabled: Boolean(singleWorkspaceId),
  });

  const resumeSessionId = sessionsError ? null : pickLatestSessionId(sessions);
  const canConnectSession = Boolean(singleWorkspaceId) && (!loadingSessions || sessionsError);
  const [sessionOverrideId, setSessionOverrideId] = useState(null);

  useEffect(() => {
    setSessionOverrideId(null);
  }, [singleWorkspaceId]);

  const scheduleSessions = useMemo(
    () => (Array.isArray(sessions) ? sessions.filter(isScheduleSession) : []),
    [sessions],
  );

  const activeSessionId = sessionOverrideId || resumeSessionId;
  const activeSession = useMemo(
    () => (Array.isArray(sessions) ? sessions.find((session) => session.id === activeSessionId) : null),
    [sessions, activeSessionId],
  );
  const isViewingSchedule = Boolean(activeSession && isScheduleSession(activeSession));

  const {
    messages,
    toolEvents,
    hasMoreMessages,
    isHistoryLoading,
    connectionStatus,
    isProcessing,
    totalCostUsd,
    sendMessage,
    loadOlderMessages,
    reconnect,
    syncNow,
    runnerStatus,
    slashCommands = [],
  } = useWorkspaceSession({
    workspaceId: canConnectSession ? singleWorkspaceId : null,
    sessionId: activeSessionId,
    requireUserApiKey: true,
    userHasKey: Boolean(workspaceApiKey),
    userKeyStatusReady: !loadingWorkspaceApiKey,
    messageLimit: 50,
    messageLimitStep: 50,
  });

  const handleSelectWorkspace = (workspaceId) => {
    if (isGodMode) {
      handleFocusWorkspace(workspaceId);
    } else {
      setSelectedWorkspaceId(workspaceId);
    }
  };

  const handleSendMessage = (content) => sendMessage(content);

  const focusedMetrics = focusedWorkspaceId ? tileMetrics[focusedWorkspaceId] : null;
  const topBarStatus = isGodMode ? focusedMetrics?.status || 'idle' : connectionStatus;
  const topBarCost = isGodMode ? focusedMetrics?.cost || 0 : totalCostUsd || 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas text-white/90 ambient-glow overflow-x-hidden">
      <TopBar
        connectionStatus={topBarStatus}
        totalCostUsd={topBarCost}
        userEmail={userEmail}
        onLogout={() => signOut()}
        godMode={isGodMode}
        onToggleGodMode={handleToggleGodMode}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Sidebar - Workspace Selector */}
        <div
          className={clsx(
            'sticky top-[76px] relative flex h-[calc(100vh-76px)] flex-shrink-0 flex-col border-r border-glass-border glass transition-all duration-300 ease-in-out',
            leftSidebarCollapsed ? 'w-0 overflow-hidden border-r-0' : 'w-72 overflow-y-auto'
          )}
        >
          <SidebarToggle
            collapsed={leftSidebarCollapsed}
            onClick={() => setLeftSidebarCollapsed(!leftSidebarCollapsed)}
            side="left"
            label="workspaces"
          />
          <div className={clsx('flex flex-col flex-1', leftSidebarCollapsed ? 'opacity-0 w-0' : 'min-w-[288px]')}>
            <WorkspaceSelector
              selectedWorkspaceId={selectedWorkspaceId}
              selectedWorkspaceIds={selectedWorkspaceIds}
              focusedWorkspaceId={focusedWorkspaceId}
              multiSelect={isGodMode}
              onSelect={handleSelectWorkspace}
              onToggleSelect={handleToggleWorkspace}
              onFocus={handleFocusWorkspace}
              onDelete={handleDeleteWorkspace}
            />
            {uploadWorkspaceId && (
              <div className="flex-1 overflow-y-auto border-t border-glass-border p-3">
                <h2 className="mb-1 px-2 text-xs font-medium text-white/50">
                  Upload Files
                </h2>
                {isGodMode && (
                  <p className="mb-3 px-2 text-[11px] text-white/40">
                    Uploads go to the focused workspace.
                  </p>
                )}
                <FileUpload workspaceId={uploadWorkspaceId} />
              </div>
            )}
          </div>
        </div>

        {/* Collapsed Left Sidebar Indicator */}
        {leftSidebarCollapsed && (
          <div className="sticky top-[76px] flex h-[calc(100vh-76px)] w-12 flex-shrink-0 flex-col items-center border-r border-glass-border glass py-4">
            <button
              type="button"
              onClick={() => setLeftSidebarCollapsed(false)}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-white/50 transition-colors hover:bg-white/10 hover:text-white/80"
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
          {isGodMode ? (
            <div className="flex-1 min-h-0 overflow-hidden p-4">
              {gridWorkspaceIds.length === 0 ? (
                <div className="flex h-full items-center justify-center p-6">
                  <div className="text-center animate-fade-in max-w-sm">
                    <h3 className="mb-2 text-lg font-medium text-white/90">Pick workspaces to open</h3>
                    <p className="text-sm text-white/50 leading-relaxed">
                      Select workspaces from the sidebar to run multiple sessions at once.
                    </p>
                    {leftSidebarCollapsed && (
                      <button
                        type="button"
                        onClick={() => setLeftSidebarCollapsed(false)}
                        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white shadow-accent-glow transition-all hover:bg-accent/90"
                      >
                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                        </svg>
                        Show workspaces
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  className="grid h-full min-h-0 gap-4"
                  style={{
                    gridTemplateColumns: `repeat(${gridColumns}, minmax(360px, 1fr))`,
                    gridTemplateRows: `repeat(${gridRows}, minmax(0, 1fr))`,
                  }}
                >
                  {gridWorkspaceIds.map((workspaceId) => (
                    <WorkspaceTile
                      key={workspaceId}
                      workspaceId={workspaceId}
                      isFocused={workspaceId === focusedWorkspaceId}
                      onFocus={handleFocusWorkspace}
                      userHasKey={Boolean(workspaceApiKey)}
                      userKeyStatusReady={!loadingWorkspaceApiKey}
                      onMetricsChange={handleTileMetrics}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : !singleWorkspaceId ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="text-center animate-fade-in max-w-sm">
                {/* Minimal geometric illustration */}
                <div className="mx-auto mb-6 relative w-20 h-20">
                  <div className="absolute inset-0 rounded-2xl glass rotate-6" />
                  <div className="absolute inset-0 rounded-2xl glass-light -rotate-3" />
                  <div className="absolute inset-0 rounded-2xl glass-gradient flex items-center justify-center">
                    <svg className="h-8 w-8 text-white/40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                    </svg>
                  </div>
                </div>
                <h3 className="mb-2 text-lg font-medium text-white/90">No workspace selected</h3>
                <p className="text-sm text-white/50 leading-relaxed">
                  Select a workspace from the sidebar or create a new one to start collaborating with Claude.
                </p>
                {leftSidebarCollapsed && (
                  <button
                    type="button"
                    onClick={() => setLeftSidebarCollapsed(false)}
                    className="mt-5 inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white shadow-accent-glow transition-all hover:bg-accent/90"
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
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-accent" />
                <span className="text-sm text-white/50">Loading workspace...</span>
              </div>
            </div>
          ) : loadingSessions ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-accent" />
            </div>
          ) : (
            <div className="flex flex-1 min-h-0 flex-col gap-4 p-6">
              {/* Workspace header - constrained width */}
              <div className="mx-auto w-full max-w-4xl">
                <div className="flex items-center justify-between rounded-2xl glass px-5 py-4">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-white/90 truncate">{workspace?.name}</h2>
                    {workspace?.description && (
                      <p className="mt-1 text-sm text-white/50 truncate">{workspace.description}</p>
                    )}
                  </div>
                  <button
                    onClick={() => navigate(`/workspace/${singleWorkspaceId}/files`)}
                    className="ml-4 flex flex-shrink-0 items-center gap-2 rounded-xl glass-subtle px-4 py-2 text-sm font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white/90"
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
                {isViewingSchedule && activeSession ? (
                  <div className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        Viewing scheduled output: <span className="font-semibold">{activeSession.title}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSessionOverrideId(null)}
                        className="rounded-lg border border-amber-200/40 px-3 py-1 text-xs text-amber-50 transition hover:bg-amber-500/20"
                      >
                        Back to live chat
                      </button>
                    </div>
                  </div>
                ) : null}
                <ChatPanel
                  messages={messages}
                  isProcessing={isProcessing}
                  connectionStatus={connectionStatus}
                  onReconnect={reconnect}
                  onSync={syncNow}
                  runnerStatus={runnerStatus}
                  onLoadOlder={loadOlderMessages}
                  hasMoreMessages={hasMoreMessages}
                  isHistoryLoading={isHistoryLoading}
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
                    connectionStatus === 'error' ||
                    isViewingSchedule
                  }
                  slashCommands={slashCommands}
                />
              </div>
            </div>
          )}
        </main>

        {/* Right Sidebar - Tool Timeline */}
        {singleWorkspaceId && (
          <>
            {/* Collapsed Right Sidebar Indicator */}
            {rightSidebarCollapsed && (
              <div className="sticky top-[76px] flex h-[calc(100vh-76px)] w-12 flex-shrink-0 flex-col items-center border-l border-glass-border glass py-4">
                <button
                  type="button"
                  onClick={() => setRightSidebarCollapsed(false)}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-white/50 transition-colors hover:bg-white/10 hover:text-white/80"
                  title="Expand sidebar (⌘])"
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
                'sticky top-[76px] relative flex h-[calc(100vh-76px)] flex-shrink-0 flex-col gap-4 border-l border-glass-border glass transition-all duration-300 ease-in-out',
                rightSidebarCollapsed
                  ? 'w-0 overflow-hidden border-l-0 p-0'
                  : 'w-[360px] overflow-y-auto p-6 sm:w-[420px] lg:w-[520px]'
              )}
            >
              <SidebarToggle
                collapsed={rightSidebarCollapsed}
                onClick={() => setRightSidebarCollapsed(!rightSidebarCollapsed)}
                side="right"
                label="sidebar"
              />
              <div className={clsx('flex flex-col gap-5', rightSidebarCollapsed ? 'opacity-0 w-0' : 'min-w-[340px]')}>
                <div className="rounded-2xl border border-glass-border/70 bg-white/[0.03] shadow-[0_12px_28px_rgba(0,0,0,0.22)]">
                  <button
                    type="button"
                    onClick={() => setAutomationsCollapsed((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                  >
                    <div>
                      <div className="text-sm font-semibold text-white/90">Automations</div>
                      <div className="text-xs text-white/40">Schedules, inbox, and recurring runs.</div>
                    </div>
                    <svg
                      className={clsx(
                        'h-4 w-4 text-white/60 transition-transform',
                        automationsCollapsed ? '' : 'rotate-180'
                      )}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  <div className={clsx('px-5 pb-6', automationsCollapsed ? 'hidden' : 'block')}>
                    <div className="flex flex-col gap-5">
                      <WorkspaceScheduleResultsPanel
                        sessions={sessions || []}
                        activeSessionId={activeSessionId}
                        onSelectSession={setSessionOverrideId}
                        onReturnToLive={() => setSessionOverrideId(null)}
                        variant="embedded"
                      />
                      <WorkspaceSchedulesPanel
                        workspaceId={singleWorkspaceId}
                        currentSessionId={resumeSessionId}
                        variant="embedded"
                      />
                    </div>
                  </div>
                </div>
                <ToolTimeline events={toolEvents} />
                <div className="rounded-2xl border border-glass-border/70 bg-white/[0.03] shadow-[0_12px_28px_rgba(0,0,0,0.22)]">
                  <button
                    type="button"
                    onClick={() => setSettingsCollapsed((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                  >
                    <div>
                      <div className="text-sm font-semibold text-white/90">Settings</div>
                      <div className="text-xs text-white/40">Configure once per workspace.</div>
                    </div>
                    <svg
                      className={clsx(
                        'h-4 w-4 text-white/60 transition-transform',
                        settingsCollapsed ? '' : 'rotate-180'
                      )}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  <div className={clsx('px-5 pb-6', settingsCollapsed ? 'hidden' : 'block')}>
                    <div className="flex flex-col gap-5">
                      <WorkspaceApiKeyPanel workspaceId={singleWorkspaceId} />
                      <WorkspacePersonalizationPanel workspaceId={singleWorkspaceId} />
                      <WorkspacePluginsPanel workspaceId={singleWorkspaceId} />
                    </div>
                  </div>
                </div>
              </div>
            </aside>
          </>
        )}
      </div>
    </div>
  );
};

export default WorkspacePageNew;
