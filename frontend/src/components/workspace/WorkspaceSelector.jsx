import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client.js';

const WorkspaceSelector = ({ selectedWorkspaceId, onSelect }) => {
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
      onSelect(response.data.id);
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
        <h2 className="px-2 text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
          Workspaces
        </h2>
        <button
          onClick={() => setShowCreateModal(true)}
          className="rounded px-2 py-1 text-xs font-medium text-sky-400 hover:bg-slate-800/50"
        >
          + New
        </button>
      </div>

      {isLoading ? (
        <div className="px-2 py-3 text-sm text-slate-500">Loading...</div>
      ) : workspaces.length === 0 ? (
        <div className="px-2 py-3 text-sm text-slate-500">
          No workspaces yet. Create one to get started.
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {workspaces.map((workspace) => (
            <button
              key={workspace.id}
              onClick={() => onSelect(workspace.id)}
              className={`rounded-lg px-3 py-2.5 text-left transition-colors ${
                selectedWorkspaceId === workspace.id
                  ? 'bg-sky-600/20 text-sky-400'
                  : 'text-slate-300 hover:bg-slate-800/50'
              }`}
            >
              <div className="font-medium">{workspace.name}</div>
              {workspace.description && (
                <div className="mt-0.5 text-xs text-slate-500">{workspace.description}</div>
              )}
              <div className="mt-1 text-xs text-slate-600">
                {workspace.file_count} file{workspace.file_count !== 1 ? 's' : ''}
              </div>
            </button>
          ))}
        </div>
      )}

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-lg bg-slate-900 p-6 shadow-xl">
            <h3 className="mb-4 text-lg font-semibold text-slate-100">Create Workspace</h3>
            <form onSubmit={handleCreate}>
              <div className="mb-4">
                <label className="mb-2 block text-sm font-medium text-slate-300">Name</label>
                <input
                  type="text"
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  placeholder="My Workspace"
                  className="w-full rounded border border-slate-700 bg-slate-800 px-3 py-2 text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                  autoFocus
                />
              </div>
              <div className="mb-6">
                <label className="mb-2 block text-sm font-medium text-slate-300">
                  Description (optional)
                </label>
                <textarea
                  value={newWorkspaceDesc}
                  onChange={(e) => setNewWorkspaceDesc(e.target.value)}
                  placeholder="What this workspace is for..."
                  rows={3}
                  className="w-full rounded border border-slate-700 bg-slate-800 px-3 py-2 text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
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
                  className="rounded px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newWorkspaceName.trim() || createMutation.isPending}
                  className="rounded bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {createMutation.isPending ? 'Creating...' : 'Create'}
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
