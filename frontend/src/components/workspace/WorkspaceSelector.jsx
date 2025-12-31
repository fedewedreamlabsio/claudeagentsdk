import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client.js';

const WorkspaceSelector = ({
  selectedWorkspaceId,
  selectedWorkspaceIds = [],
  focusedWorkspaceId,
  multiSelect = false,
  onSelect,
  onToggleSelect,
  onFocus,
  onDelete,
}) => {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [newWorkspaceDesc, setNewWorkspaceDesc] = useState('');
  const queryClient = useQueryClient();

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
      setShowCreateModal(false);
      setNewWorkspaceName('');
      setNewWorkspaceDesc('');
      if (multiSelect) {
        onFocus?.(response.data.id);
      } else {
        onSelect?.(response.data.id);
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (workspaceId) => api.deleteWorkspace(workspaceId),
    onSuccess: (_, workspaceId) => {
      queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      if (multiSelect) {
        onDelete?.(workspaceId);
      } else if (selectedWorkspaceId === workspaceId) {
        onSelect?.(null);
      }
    },
  });

  const handleCreate = (e) => {
    e.preventDefault();
    if (newWorkspaceName.trim()) {
      createMutation.mutate({
        name: newWorkspaceName.trim(),
        description: newWorkspaceDesc.trim() || null,
      });
    }
  };

  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex items-center justify-between">
        <h2 className="px-2 text-xs font-medium text-white/50">
          Workspaces
        </h2>
        <button
          onClick={() => setShowCreateModal(true)}
          className="rounded-lg px-2 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent/10"
        >
          + New
        </button>
      </div>

      {isLoading ? (
        <div className="px-2 py-3 text-sm text-white/50">Loading…</div>
      ) : workspaces.length === 0 ? (
        <div className="px-2 py-3 text-sm text-white/50">
          No workspaces yet. Create one to get started.
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {workspaces.map((workspace) => {
            const isSelected = multiSelect
              ? selectedWorkspaceIds.includes(workspace.id)
              : selectedWorkspaceId === workspace.id;
            const isFocused = multiSelect
              ? focusedWorkspaceId === workspace.id
              : isSelected;
            return (
              <div
                key={workspace.id}
                className={`flex items-center justify-between rounded-xl px-2 py-2.5 text-left transition-all ${
                  isFocused
                    ? 'glass-light border-accent/40 text-accent'
                    : isSelected
                      ? 'glass-light text-white/85'
                      : 'text-white/80 hover:bg-white/5'
                }`}
              >
                {multiSelect && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleSelect?.(workspace.id);
                    }}
                    className={`ml-1 flex h-7 w-7 items-center justify-center rounded-lg border text-xs font-semibold transition-colors ${
                      isSelected
                        ? 'border-accent/40 bg-accent/10 text-accent'
                        : 'border-white/10 text-white/40 hover:border-white/30 hover:text-white/70'
                    }`}
                    title={isSelected ? 'Remove from grid' : 'Add to grid'}
                  >
                    {isSelected ? (
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                    ) : (
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                      </svg>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (multiSelect) {
                      onFocus?.(workspace.id);
                    } else {
                      onSelect?.(workspace.id);
                    }
                  }}
                  className="flex-1 text-left px-1 py-1"
                >
                  <div className="font-medium truncate text-sm">{workspace.name}</div>
                  {workspace.description && (
                    <div className="mt-0.5 text-xs text-white/40 truncate">{workspace.description}</div>
                  )}
                  <div className="mt-1 text-xs text-white/30">
                    {workspace.file_count} file{workspace.file_count !== 1 ? 's' : ''}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!deleteMutation.isPending) {
                      deleteMutation.mutate(workspace.id);
                    }
                  }}
                  className="ml-1 rounded-lg p-2 text-white/40 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
                  title="Delete workspace"
                  disabled={deleteMutation.isPending}
                >
                  <svg
                    className="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                    />
                  </svg>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-md animate-fade-in">
          <div className="w-full max-w-md rounded-2xl glass-gradient p-6 animate-slide-up">
            <h3 className="mb-4 text-base font-semibold text-white/90">Create Workspace</h3>
            <form onSubmit={handleCreate}>
              <div className="mb-4">
                <label className="mb-2 block text-sm font-medium text-white/70">Name</label>
                <input
                  type="text"
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  placeholder="My Workspace"
                  className="w-full rounded-xl glass-subtle px-4 py-2.5 text-white/90 placeholder:text-white/40 transition-colors focus:bg-white/[0.06] focus:outline-none"
                  autoFocus
                />
              </div>
              <div className="mb-6">
                <label className="mb-2 block text-sm font-medium text-white/70">
                  Description (optional)
                </label>
                <textarea
                  value={newWorkspaceDesc}
                  onChange={(e) => setNewWorkspaceDesc(e.target.value)}
                  placeholder="What this workspace is for..."
                  rows={3}
                  className="w-full rounded-xl glass-subtle px-4 py-2.5 text-white/90 placeholder:text-white/40 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateModal(false);
                    setNewWorkspaceName('');
                    setNewWorkspaceDesc('');
                  }}
                  className="rounded-xl px-4 py-2.5 text-sm font-medium text-white/70 transition-colors hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newWorkspaceName.trim() || createMutation.isPending}
                  className="rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white shadow-accent-glow transition-all hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
                >
                  {createMutation.isPending ? 'Creating…' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default WorkspaceSelector;
