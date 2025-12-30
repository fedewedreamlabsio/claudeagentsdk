import { useMemo, useState, useCallback, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';

import { api } from '../api/client.js';
import MobileAccountSheet from './MobileAccountSheet.jsx';
import useSelectedWorkspaceStore from '../store/useSelectedWorkspaceStore.js';

const MobileWorkspacesScreen = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const selectedWorkspaceId = useSelectedWorkspaceStore((state) => state.selectedWorkspaceId);
  const setSelectedWorkspaceId = useSelectedWorkspaceStore((state) => state.setSelectedWorkspaceId);

  const [showCreate, setShowCreate] = useState(false);
  const [sheetClosing, setSheetClosing] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [newWorkspaceDesc, setNewWorkspaceDesc] = useState('');
  const [createError, setCreateError] = useState(null);
  const dragStartY = useRef(0);

  const { data: workspaces = [], isLoading } = useQuery({
    queryKey: ['workspaces'],
    queryFn: async () => {
      const { data } = await api.listWorkspaces();
      return data;
    },
  });

  const createMutation = useMutation({
    mutationFn: (payload) => api.createWorkspace(payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      const id = response?.data?.id;
      if (id) {
        setSelectedWorkspaceId(id);
        navigate('/m/chat');
      }
      closeSheet();
      setNewWorkspaceName('');
      setNewWorkspaceDesc('');
      setCreateError(null);
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to create workspace.';
      setCreateError(detail);
    },
  });

  const handleSelect = (workspaceId) => {
    setSelectedWorkspaceId(workspaceId);
    navigate('/m/chat');
  };

  const closeSheet = useCallback(() => {
    setSheetClosing(true);
    setTimeout(() => {
      setShowCreate(false);
      setSheetClosing(false);
      setCreateError(null);
    }, 250);
  }, []);

  const handleTouchStart = (e) => {
    dragStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e) => {
    const dragEndY = e.changedTouches[0].clientY;
    const dragDistance = dragEndY - dragStartY.current;
    if (dragDistance > 100) {
      closeSheet();
    }
  };

  const sorted = useMemo(() => {
    return [...workspaces].sort((a, b) => {
      const nameA = String(a?.name || '').toLowerCase();
      const nameB = String(b?.name || '').toLowerCase();
      return nameA.localeCompare(nameB);
    });
  }, [workspaces]);

  return (
    <div className="flex h-full w-full min-h-0 flex-col gap-2 px-3 pb-2 safe-area-top safe-area-x">
      {/* Glass header bar */}
      <div className="flex items-center justify-between gap-2 rounded-2xl glass px-3 py-2">
        <div className="text-sm font-medium text-white/90">Workspaces</div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate('/m/chat')}
            className="flex h-8 w-8 items-center justify-center rounded-xl glass-subtle text-white/70 active:bg-white/10 transition-colors"
            aria-label="Chat"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 10h8m-8 4h5m-7 7l4-4h10a2 2 0 002-2V7a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white shadow-accent-glow active:opacity-80 transition-opacity"
            aria-label="Create workspace"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
          </button>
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

      <div className="flex-1 min-h-0 overflow-y-auto scroll-native pb-2 pt-2" data-scrollable>
        {isLoading ? (
          <div className="flex items-center justify-center gap-3 rounded-2xl glass p-6 text-sm text-white/60 animate-fade-in">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-accent" />
            Loading workspaces…
          </div>
        ) : sorted.length === 0 ? (
          <div className="rounded-2xl glass-gradient p-8 text-center animate-fade-in">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl glass-light">
              <svg className="h-8 w-8 text-white/40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
              </svg>
            </div>
            <div className="text-lg font-semibold text-white">No workspaces yet</div>
            <p className="mt-2 text-sm text-white/50">Create one to start chatting with Claude.</p>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="mt-6 rounded-2xl bg-accent px-6 py-3.5 text-sm font-medium text-white shadow-accent-glow active:opacity-80 transition-opacity"
            >
              Create your first workspace
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {sorted.map((workspace, index) => {
              const isActive = String(workspace.id) === String(selectedWorkspaceId);
              return (
                <button
                  key={workspace.id}
                  type="button"
                  onClick={() => handleSelect(workspace.id)}
                  className={clsx(
                    'w-full rounded-2xl px-4 py-3 text-left message-appear active:scale-[0.98] transition-transform',
                    isActive
                      ? 'glass-light border-accent/30'
                      : 'glass-subtle'
                  )}
                  style={{ animationDelay: `${index * 50}ms` }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-white/90">{workspace.name}</div>
                      {workspace.description ? (
                        <div className="mt-1 line-clamp-2 text-xs text-white/50">{workspace.description}</div>
                      ) : (
                        <div className="mt-1 text-xs text-white/30">No description</div>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1.5 text-xs text-white/40">
                        <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        {workspace.file_count}
                      </div>
                      {isActive && (
                        <span className="rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-medium text-accent">
                          Active
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {showCreate && (
        <div
          className={clsx('fixed inset-0 z-50', sheetClosing ? 'animate-fade-out' : 'animate-fade-in')}
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/50 backdrop-blur-md"
            onClick={closeSheet}
            aria-label="Close"
          />
          <div
            data-scrollable
            className={clsx(
              'sheet-container scroll-native absolute bottom-0 left-0 right-0 mx-auto w-full max-h-[85dvh] overflow-y-auto rounded-t-3xl glass-gradient p-5',
              sheetClosing ? 'animate-slide-down' : 'animate-slide-up-sheet'
            )}
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div className="sheet-handle mb-5" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-lg font-semibold text-white">Create workspace</div>
                <div className="mt-1 text-sm text-white/50">Set up the rest on desktop.</div>
              </div>
              <button
                type="button"
                onClick={closeSheet}
                className="flex h-10 w-10 items-center justify-center rounded-full glass-subtle text-white/60 active:bg-white/10 transition-colors"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <form
              className="mt-6 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                const trimmed = newWorkspaceName.trim();
                if (!trimmed || createMutation.isPending) return;
                setCreateError(null);
                createMutation.mutate({
                  name: trimmed,
                  description: newWorkspaceDesc.trim() || null,
                });
              }}
            >
              <div className="space-y-2">
                <label className="text-sm font-medium text-white/70">Name</label>
                <input
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  className="w-full rounded-2xl glass-subtle px-4 py-3.5 text-sm text-white placeholder:text-white/40 transition-colors focus:bg-white/[0.06] focus:border-white/15 focus:outline-none"
                  placeholder="My Workspace"
                  autoFocus
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-white/70">Description (optional)</label>
                <textarea
                  value={newWorkspaceDesc}
                  onChange={(e) => setNewWorkspaceDesc(e.target.value)}
                  className="h-24 w-full resize-none rounded-2xl glass-subtle px-4 py-3.5 text-sm text-white placeholder:text-white/40 transition-colors focus:bg-white/[0.06] focus:border-white/15 focus:outline-none"
                  placeholder="What is this workspace for?"
                />
              </div>

              {createError && <div className="rounded-2xl bg-rose-500/15 border border-rose-500/20 p-3 text-sm text-rose-300">{createError}</div>}

              <button
                type="submit"
                disabled={!newWorkspaceName.trim() || createMutation.isPending}
                className="w-full rounded-2xl bg-accent px-4 py-4 text-sm font-medium text-white shadow-accent-glow active:opacity-80 transition-opacity disabled:opacity-50 disabled:shadow-none"
              >
                {createMutation.isPending ? (
                  <span className="flex items-center justify-center gap-2">
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                    Creating…
                  </span>
                ) : (
                  'Create and open chat'
                )}
              </button>
            </form>
          </div>
        </div>
      )}

      <MobileAccountSheet open={showAccount} onClose={() => setShowAccount(false)} />
    </div>
  );
};

export default MobileWorkspacesScreen;
