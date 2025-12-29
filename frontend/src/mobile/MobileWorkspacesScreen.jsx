import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import { api } from '../api/client.js';
import useSelectedWorkspaceStore from '../store/useSelectedWorkspaceStore.js';

const MobileWorkspacesScreen = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const selectedWorkspaceId = useSelectedWorkspaceStore((state) => state.selectedWorkspaceId);
  const setSelectedWorkspaceId = useSelectedWorkspaceStore((state) => state.setSelectedWorkspaceId);

  const [showCreate, setShowCreate] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [newWorkspaceDesc, setNewWorkspaceDesc] = useState('');
  const [createError, setCreateError] = useState(null);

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
      setShowCreate(false);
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

  const sorted = useMemo(() => {
    return [...workspaces].sort((a, b) => {
      const nameA = String(a?.name || '').toLowerCase();
      const nameB = String(b?.name || '').toLowerCase();
      return nameA.localeCompare(nameB);
    });
  }, [workspaces]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <div className="border-b border-slate-800 px-4 py-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">Workspaces</h1>
            <p className="mt-1 text-xs text-slate-500">Pick a workspace, then jump back to chat.</p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500"
          >
            + Create
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 scrollbar-thin">
        {isLoading ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-sm text-slate-400">
            Loading workspaces…
          </div>
        ) : sorted.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-6 text-center">
            <div className="text-sm font-semibold text-slate-200">No workspaces yet</div>
            <p className="mt-1 text-xs text-slate-500">Create one to start chatting.</p>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="mt-4 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
            >
              Create workspace
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {sorted.map((workspace) => {
              const isActive = String(workspace.id) === String(selectedWorkspaceId);
              return (
                <button
                  key={workspace.id}
                  type="button"
                  onClick={() => handleSelect(workspace.id)}
                  className={
                    isActive
                      ? 'w-full rounded-xl border border-sky-500/60 bg-sky-500/10 px-4 py-3 text-left'
                      : 'w-full rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-left hover:bg-slate-900/70'
                  }
                >
                  <div className="truncate text-sm font-semibold text-slate-100">{workspace.name}</div>
                  {workspace.description ? (
                    <div className="mt-1 text-xs text-slate-400">{workspace.description}</div>
                  ) : (
                    <div className="mt-1 text-xs text-slate-500">No description</div>
                  )}
                  <div className="mt-2 text-[11px] text-slate-500">
                    {workspace.file_count} file{workspace.file_count === 1 ? '' : 's'}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {showCreate ? (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true">
          <button
            type="button"
            className="absolute inset-0 bg-black/60"
            onClick={() => {
              setShowCreate(false);
              setCreateError(null);
            }}
            aria-label="Close"
          />
          <div
            className="absolute bottom-0 left-0 right-0 mx-auto w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-950 p-4"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 16px)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-100">Create workspace</div>
                <div className="mt-1 text-xs text-slate-500">Give it a name. You can set up the rest on desktop.</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowCreate(false);
                  setCreateError(null);
                }}
                className="rounded-md border border-slate-800 px-2 py-1 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>

            <form
              className="mt-4 space-y-3"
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
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-300">Name</label>
                <input
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                  placeholder="My Workspace"
                  autoFocus
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-300">Description (optional)</label>
                <textarea
                  value={newWorkspaceDesc}
                  onChange={(e) => setNewWorkspaceDesc(e.target.value)}
                  className="h-20 w-full resize-none rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                  placeholder="What is this workspace for?"
                />
              </div>

              {createError ? <div className="text-xs text-rose-300">{createError}</div> : null}

              <button
                type="submit"
                disabled={!newWorkspaceName.trim() || createMutation.isPending}
                className="w-full rounded-lg bg-sky-600 px-4 py-3 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {createMutation.isPending ? 'Creating…' : 'Create and open chat'}
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default MobileWorkspacesScreen;
