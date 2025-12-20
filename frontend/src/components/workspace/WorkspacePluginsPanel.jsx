import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client.js';

const WorkspacePluginsPanel = ({ workspaceId }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [mcpSnippet, setMcpSnippet] = useState('');
  const [mcpMode, setMcpMode] = useState('merge');
  const [mcpError, setMcpError] = useState(null);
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

  const {
    data: mcpConfig,
    isLoading: isMcpLoading,
  } = useQuery({
    queryKey: ['workspace-mcp', workspaceId],
    queryFn: async () => {
      const { data } = await api.getMcpConfig(workspaceId);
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

  const upsertMcpMutation = useMutation({
    mutationFn: ({ entries, mode }) => api.upsertMcpConfig(workspaceId, { entries, mode }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-mcp', workspaceId] });
      setMcpSnippet('');
      setMcpError(null);
    },
  });

  const handleFileSelect = (event) => {
    const files = Array.from(event.target.files || []);
    files
      .filter((file) => file.name.toLowerCase().endsWith('.zip'))
      .forEach((file) => uploadMutation.mutate(file));
    event.target.value = '';
  };

  const handleDragEnter = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handleDrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);

    const droppedFiles = Array.from(event.dataTransfer.files || []);
    droppedFiles
      .filter((file) => file.name.toLowerCase().endsWith('.zip'))
      .forEach((file) => uploadMutation.mutate(file));
  };

  const handleMcpSubmit = (event) => {
    event.preventDefault();
    if (!mcpSnippet.trim()) {
      setMcpError('Paste a JSON snippet before saving.');
      return;
    }
    try {
      const parsed = JSON.parse(mcpSnippet);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('MCP config must be a JSON object.');
      }
      setMcpError(null);
      upsertMcpMutation.mutate({ entries: parsed, mode: mcpMode });
    } catch (error) {
      setMcpError(error.message || 'Invalid JSON.');
    }
  };

  const mcpEntries = Object.entries(mcpConfig?.entries || {});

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
        <div
          className={`rounded-lg border-2 border-dashed p-4 text-center transition-colors ${
            isDragging
              ? 'border-sky-500 bg-sky-500/10'
              : 'border-slate-700 bg-slate-900/40 hover:border-slate-600'
          }`}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={handleFileSelect}
          />
          <div className="flex flex-col items-center gap-2">
            <svg
              className="h-8 w-8 text-slate-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
              />
            </svg>
            <p className="text-xs font-medium text-slate-300">
              Drag &amp; drop plugin ZIPs here or{' '}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadMutation.isPending}
                className="text-sky-400 hover:text-sky-300 disabled:opacity-50"
              >
                browse
              </button>
            </p>
            {uploadMutation.isPending && (
              <p className="text-[11px] text-sky-400">Uploading…</p>
            )}
            <p className="mt-1 text-[11px] text-slate-500">
              Zip the plugin folder (the directory that contains{' '}
              <code className="rounded bg-slate-950/60 px-1">.claude-plugin/plugin.json</code>) and upload
              it here. New plugins are picked up the next time you connect chat.
            </p>
          </div>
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

        <div className="rounded-lg border border-slate-800 bg-slate-950/40">
          <div className="border-b border-slate-800 px-3 py-2">
            <h3 className="text-xs font-semibold text-slate-300">Core MCP Servers</h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Paste your <code className="rounded bg-slate-900/60 px-1">.mcp.json</code> snippet to connect MCP servers
              (e.g. n8n, Notion, custom APIs). New servers load on the next chat reconnect.
            </p>
          </div>
          <div className="divide-y divide-slate-900">
            <div className="max-h-32 overflow-y-auto px-3 py-3 text-xs">
              {isMcpLoading ? (
                <div className="text-slate-500">Loading MCP config…</div>
              ) : mcpEntries.length === 0 ? (
                <div className="text-slate-500">No MCP servers configured yet.</div>
              ) : (
                <ul className="space-y-2">
                  {mcpEntries.map(([name, config]) => (
                    <li key={name} className="rounded border border-slate-800/60 bg-slate-950/80 p-2">
                      <div className="text-slate-200">{name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {config.url || config.command || 'Custom server configuration'}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <form className="space-y-3 px-3 py-3" onSubmit={handleMcpSubmit}>
              <textarea
                value={mcpSnippet}
                onChange={(event) => setMcpSnippet(event.target.value)}
                placeholder='{"n8n-mcp": { "url": "https://api.n8n-mcp.com", "headers": { "Authorization": "Bearer nmcp_xxx" } }}'
                className="h-32 w-full rounded-md border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
                spellCheck={false}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="radio"
                      name="mcp-mode"
                      value="merge"
                      checked={mcpMode === 'merge'}
                      onChange={() => setMcpMode('merge')}
                      className="rounded border-slate-700 bg-slate-900 text-sky-500 focus:ring-sky-500"
                    />
                    Merge
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="radio"
                      name="mcp-mode"
                      value="replace"
                      checked={mcpMode === 'replace'}
                      onChange={() => setMcpMode('replace')}
                      className="rounded border-slate-700 bg-slate-900 text-sky-500 focus:ring-sky-500"
                    />
                    Replace
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={upsertMcpMutation.isPending}
                  className="rounded bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {upsertMcpMutation.isPending ? 'Saving…' : 'Save MCP config'}
                </button>
              </div>
              {mcpError ? <p className="text-[11px] text-red-400">{mcpError}</p> : null}
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default WorkspacePluginsPanel;
