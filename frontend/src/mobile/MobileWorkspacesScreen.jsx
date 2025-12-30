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
    <div className="flex h-full w-full min-h-0 flex-col gap-2 px-2 pb-2 safe-area-top safe-area-x">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-slate-100">Workspaces</div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => navigate('/m/chat')}
            className="touch-target flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800/50 text-slate-300 btn-press"
            aria-label="Chat"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 10h8m-8 4h5m-7 7l4-4h10a2 2 0 002-2V7a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="touch-target flex h-8 w-8 items-center justify-center rounded-lg bg-workspace-accent text-white shadow-soft btn-press"
            aria-label="Create workspace"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setShowAccount(true)}
            className="touch-target flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800/50 text-slate-300 btn-press"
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
          <div className="flex items-center justify-center gap-3 rounded-xl bg-slate-900/50 p-6 text-sm text-slate-400 animate-fade-in">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-slate-600 border-t-workspace-accent" />
            Loading workspaces…
          </div>
        ) : sorted.length === 0 ? (
          <div className="rounded-2xl bg-slate-900/50 p-8 text-center shadow-soft animate-fade-in">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-800/50">
              <svg className="h-8 w-8 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
              </svg>
            </div>
            <div className="text-lg font-semibold text-slate-100">No workspaces yet</div>
            <p className="mt-2 text-sm text-slate-500">Create one to start chatting with Claude.</p>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="touch-target mt-6 rounded-xl bg-workspace-accent px-6 py-3.5 text-sm font-medium text-white shadow-soft btn-press"
            >
              Create your first workspace
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            {sorted.map((workspace, index) => {
              const isActive = String(workspace.id) === String(selectedWorkspaceId);
              return (
                <button
                  key={workspace.id}
                  type="button"
                  onClick={() => handleSelect(workspace.id)}
                  className={clsx(
                    'touch-target list-item-press w-full rounded-xl px-3 py-2.5 text-left message-appear',
                    isActive
                      ? 'bg-workspace-accent/15 ring-1 ring-workspace-accent/30'
                      : 'bg-slate-900/40'
                  )}
                  style={{ animationDelay: `${index * 50}ms` }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-slate-100">{workspace.name}</div>
                      {workspace.description ? (
                        <div className="mt-1 line-clamp-2 text-xs text-slate-400">{workspace.description}</div>
                      ) : (
                        <div className="mt-1 text-xs text-slate-600">No description</div>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1.5 text-xs text-slate-500">
                        <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        {workspace.file_count}
                      </div>
                      {isActive && (
                        <span className="rounded-full bg-workspace-accent/20 px-2 py-0.5 text-[10px] font-medium text-workspace-accent">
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
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={closeSheet}
            aria-label="Close"
          />
          <div
            data-scrollable
            className={clsx(
              'sheet-container scroll-native absolute bottom-0 left-0 right-0 mx-auto w-full max-h-[85dvh] overflow-y-auto rounded-t-3xl bg-slate-900 p-5 shadow-floating',
              sheetClosing ? 'animate-slide-down' : 'animate-slide-up-sheet'
            )}
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div className="sheet-handle mb-5" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-lg font-semibold text-slate-100">Create workspace</div>
                <div className="mt-1 text-sm text-slate-500">Set up the rest on desktop.</div>
              </div>
              <button
                type="button"
                onClick={closeSheet}
                className="touch-target flex h-10 w-10 items-center justify-center rounded-full bg-slate-800/60 text-slate-400 btn-press"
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
                <label className="text-sm font-medium text-slate-300">Name</label>
                <input
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  className="w-full rounded-xl border border-slate-700/50 bg-slate-800/50 px-4 py-3.5 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:border-workspace-accent/50 focus:outline-none"
                  placeholder="My Workspace"
                  autoFocus
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-300">Description (optional)</label>
                <textarea
                  value={newWorkspaceDesc}
                  onChange={(e) => setNewWorkspaceDesc(e.target.value)}
                  className="h-24 w-full resize-none rounded-xl border border-slate-700/50 bg-slate-800/50 px-4 py-3.5 text-sm text-slate-100 placeholder:text-slate-500 transition-colors focus:border-workspace-accent/50 focus:outline-none"
                  placeholder="What is this workspace for?"
                />
              </div>

              {createError && <div className="rounded-lg bg-rose-500/10 p-3 text-sm text-rose-400">{createError}</div>}

              <button
                type="submit"
                disabled={!newWorkspaceName.trim() || createMutation.isPending}
                className="touch-target w-full rounded-xl bg-workspace-accent px-4 py-4 text-sm font-medium text-white shadow-soft btn-press disabled:cursor-not-allowed disabled:opacity-60"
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
