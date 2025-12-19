import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client.js';

const WorkspacePluginsPanel = ({ workspaceId }) => {
  const fileInputRef = useRef(null);
  const queryClient = useQueryClient();

  const {
    data: plugins = [],
    isLoading,
  } = useQuery({
    queryKey: ['workspace-plugins', workspaceId],
    queryFn: async () => {
      const { data } = await api.listPlugins(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });

  const uploadMutation = useMutation({
    mutationFn: (file) => api.uploadPlugin(workspaceId, file),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-plugins', workspaceId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (pluginName) => api.deletePlugin(workspaceId, pluginName),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-plugins', workspaceId] });
    },
  });

  const handleFileSelect = (event) => {
    const [file] = event.target.files || [];
    if (!file) return;
    uploadMutation.mutate(file);
    event.target.value = '';
  };

  if (!workspaceId) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60">
      <div className="border-b border-slate-800 px-5 py-3">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">Plugins &amp; Skills</h2>
        <p className="mt-1 text-xs text-slate-500">
          Upload Agent SDK plugins created in Claude Desktop/Code. Each workspace has its own plugins.
        </p>
      </div>
      <div className="space-y-4 px-5 py-4">
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={handleFileSelect}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadMutation.isPending}
            className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1M16 12l-4-4m0 0l-4 4m4-4v12" />
            </svg>
            {uploadMutation.isPending ? 'Uploading…' : 'Upload plugin (.zip)'}
          </button>
          <p className="mt-2 text-xs text-slate-500">
            Zip the plugin folder (the directory that contains <code className="rounded bg-slate-950/60 px-1">.claude-plugin/plugin.json</code>)
            and upload it here. New plugins are picked up the next time you connect chat.
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/40">
          <div className="border-b border-slate-800 px-3 py-2">
            <h3 className="text-xs font-semibold text-slate-300">Installed plugins ({plugins.length})</h3>
          </div>
          <div className="max-h-48 overflow-y-auto text-xs">
            {isLoading ? (
              <div className="px-3 py-3 text-slate-500">Loading plugins…</div>
            ) : plugins.length === 0 ? (
              <div className="px-3 py-3 text-slate-500">No plugins installed yet.</div>
            ) : (
              <ul className="divide-y divide-slate-800">
                {plugins.map((plugin) => {
                  const name = plugin.plugin_name || plugin.manifest?.name || 'Unnamed plugin';
                  const description = plugin.manifest?.description;
                  const version = plugin.manifest?.version;

                  return (
                    <li key={name} className="flex items-start justify-between px-3 py-3">
                      <div className="pr-2">
                        <div className="text-slate-200">{name}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {version ? <span className="mr-2">v{version}</span> : null}
                          {description || 'Agent SDK plugin (skills, subagents, hooks, etc.)'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(name)}
                        disabled={deleteMutation.isPending}
                        className="ml-2 rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
                      >
                        Remove
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default WorkspacePluginsPanel;
