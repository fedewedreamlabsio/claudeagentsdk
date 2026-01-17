import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client.js';

const slugifySecretName = (value) => {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const trimmed = slug.length > 100 ? slug.slice(0, 100).replace(/-$/g, '') : slug;
  return trimmed;
};

const MCP_SECRET_PLACEHOLDER = /\$\{secret:[^}]+\}/i;
const MCP_TOKEN_PLACEHOLDER = /<([^>]+)>|\{([^}]+)\}/g;
const DEFAULT_MCP_AUTH_HEADER = 'Authorization';
const COMPOSIO_MCP_AUTH_HEADER = 'X-API-KEY';
const MCP_QUERY_SECRET_KEYS = [
  'tavilyapikey',
  'apikey',
  'api_key',
  'token',
  'access_token',
  'key',
  'secret',
  'auth',
];

const shouldReplaceTokenPlaceholder = (token) => {
  if (!token) {
    return false;
  }
  const normalized = token.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!normalized) {
    return false;
  }
  if (
    MCP_QUERY_SECRET_KEYS.some((key) =>
      normalized.includes(key.toLowerCase().replace(/[^a-z0-9]/g, '')),
    )
  ) {
    return true;
  }
  return /api|key|token|secret|auth/.test(normalized);
};

const getSuggestedMcpHeaderName = (rawUrl) => {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return DEFAULT_MCP_AUTH_HEADER;
  }

  try {
    const hostname = new URL(trimmed).hostname.toLowerCase();
    if (hostname.includes('composio')) {
      return COMPOSIO_MCP_AUTH_HEADER;
    }
  } catch {
    if (trimmed.toLowerCase().includes('composio')) {
      return COMPOSIO_MCP_AUTH_HEADER;
    }
  }

  return DEFAULT_MCP_AUTH_HEADER;
};

const buildMcpHeaderValue = (headerName, placeholder) => {
  if (!placeholder) {
    return '';
  }
  if (headerName.toLowerCase() === 'authorization') {
    return `Bearer ${placeholder}`;
  }
  return placeholder;
};

const slugifyMcpServerName = (value) => {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const trimmed = slug.length > 80 ? slug.slice(0, 80).replace(/-$/g, '') : slug;
  return trimmed;
};

const applySecretToUrl = (rawUrl, placeholder) => {
  const trimmed = rawUrl.trim();
  if (!placeholder) {
    return { url: trimmed, usedInUrl: false };
  }

  if (MCP_SECRET_PLACEHOLDER.test(trimmed)) {
    return {
      url: trimmed.replace(MCP_SECRET_PLACEHOLDER, placeholder),
      usedInUrl: true,
    };
  }

  let replacedToken = false;
  const tokenReplacedUrl = trimmed.replace(
    MCP_TOKEN_PLACEHOLDER,
    (match, first, second) => {
      const token = first || second || '';
      if (shouldReplaceTokenPlaceholder(token)) {
        replacedToken = true;
        return placeholder;
      }
      return match;
    },
  );
  if (replacedToken) {
    return { url: tokenReplacedUrl, usedInUrl: true };
  }

  try {
    const parsed = new URL(trimmed);
    const params = Array.from(parsed.searchParams.keys());
    const match = params.find((param) =>
      MCP_QUERY_SECRET_KEYS.includes(param.toLowerCase()),
    );
    if (match) {
      parsed.searchParams.set(match, placeholder);
      return { url: parsed.toString(), usedInUrl: true };
    }
  } catch {
    // Ignore invalid URL formatting; keep as-is.
  }

  return { url: trimmed, usedInUrl: false };
};

const WorkspacePluginsPanel = ({ workspaceId }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [mcpServerName, setMcpServerName] = useState('');
  const [mcpServerUrl, setMcpServerUrl] = useState('');
  const [mcpServerSecret, setMcpServerSecret] = useState('');
  const [mcpHeaderName, setMcpHeaderName] = useState('');
  const [mcpHeaderTouched, setMcpHeaderTouched] = useState(false);
  const [mcpError, setMcpError] = useState(null);
  const [marketplaceUrl, setMarketplaceUrl] = useState('');
  const [marketplacePlugin, setMarketplacePlugin] = useState('');
  const [marketplaceVersion, setMarketplaceVersion] = useState('');
  const [marketplaceError, setMarketplaceError] = useState(null);
  const [marketplaceNotice, setMarketplaceNotice] = useState(null);
  const [secretName, setSecretName] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [secretError, setSecretError] = useState(null);
  const [secretNotice, setSecretNotice] = useState(null);
  const fileInputRef = useRef(null);
  const secretTimerRef = useRef(null);
  const queryClient = useQueryClient();

  const secretSlug = useMemo(() => slugifySecretName(secretName), [secretName]);
  const secretPlaceholder = secretSlug ? `\${secret:${secretSlug}}` : '';
  const mcpServerSlug = useMemo(
    () => slugifyMcpServerName(mcpServerName),
    [mcpServerName],
  );
  const mcpSecretSlug = useMemo(
    () => slugifySecretName(mcpServerSecret),
    [mcpServerSecret],
  );
  const mcpSecretPlaceholder = mcpSecretSlug
    ? `\${secret:${mcpSecretSlug}}`
    : '';
  const suggestedHeaderName = useMemo(
    () => getSuggestedMcpHeaderName(mcpServerUrl),
    [mcpServerUrl],
  );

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

  const {
    data: secrets = [],
    isLoading: isSecretsLoading,
  } = useQuery({
    queryKey: ['mcp-secrets'],
    queryFn: async () => {
      const { data } = await api.listMcpSecrets();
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

  const marketplaceMutation = useMutation({
    mutationFn: (payload) => api.installMarketplacePlugin(workspaceId, payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspace-plugins', workspaceId] });
      setMarketplaceError(null);
      setMarketplaceNotice(response?.data?.output || 'Installed');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to install plugin.';
      setMarketplaceNotice(null);
      setMarketplaceError(detail);
    },
  });

  const upsertMcpMutation = useMutation({
    mutationFn: ({ entries, mode }) => api.upsertMcpConfig(workspaceId, { entries, mode }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-mcp', workspaceId] });
      setMcpServerName('');
      setMcpServerUrl('');
      setMcpServerSecret('');
      setMcpHeaderName('');
      setMcpHeaderTouched(false);
      setMcpError(null);
    },
  });

  const scheduleSecretNotice = (message) => {
    if (secretTimerRef.current) {
      window.clearTimeout(secretTimerRef.current);
    }
    setSecretNotice(message);
    secretTimerRef.current = window.setTimeout(() => {
      setSecretNotice(null);
      secretTimerRef.current = null;
    }, 2000);
  };

  const upsertSecretMutation = useMutation({
    mutationFn: (payload) => api.upsertMcpSecret(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mcp-secrets'] });
      setSecretValue('');
      setSecretError(null);
      scheduleSecretNotice('Saved');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to save secret.';
      setSecretError(detail);
    },
  });

  const deleteSecretMutation = useMutation({
    mutationFn: (secretId) => api.deleteMcpSecret(secretId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mcp-secrets'] });
    },
  });

  const handleFileSelect = (event) => {
    const files = Array.from(event.target.files || []);
    files
      .filter((file) => {
        const name = file.name.toLowerCase();
        return name.endsWith('.zip') || name.endsWith('.skill');
      })
      .forEach((file) => uploadMutation.mutate(file));
    event.target.value = '';
  };

  const handleMarketplaceInstall = (event) => {
    event.preventDefault();
    const trimmedUrl = marketplaceUrl.trim();
    const trimmedPlugin = marketplacePlugin.trim();
    const trimmedVersion = marketplaceVersion.trim();
    if (!trimmedUrl) {
      setMarketplaceError('Marketplace URL is required.');
      return;
    }
    if (!trimmedPlugin) {
      setMarketplaceError('Plugin name is required.');
      return;
    }
    setMarketplaceError(null);
    setMarketplaceNotice(null);
    marketplaceMutation.mutate({
      marketplace_url: trimmedUrl,
      plugin: trimmedPlugin,
      version: trimmedVersion || null,
    });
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
      .filter((file) => {
        const name = file.name.toLowerCase();
        return name.endsWith('.zip') || name.endsWith('.skill');
      })
      .forEach((file) => uploadMutation.mutate(file));
  };

  const handleMcpSubmit = (event) => {
    event.preventDefault();
    const serverName = mcpServerSlug;
    const serverUrl = mcpServerUrl.trim();
    if (!serverName) {
      setMcpError('Server name is required.');
      return;
    }
    if (!serverUrl) {
      setMcpError('Server URL is required.');
      return;
    }

    const { url, usedInUrl } = applySecretToUrl(serverUrl, mcpSecretPlaceholder);
    const entry = { url };
    const resolvedHeaderName = mcpHeaderName.trim() || suggestedHeaderName;
    if (mcpSecretSlug && !usedInUrl) {
      entry.headers = {
        [resolvedHeaderName]: buildMcpHeaderValue(
          resolvedHeaderName,
          mcpSecretPlaceholder,
        ),
      };
    }

    setMcpError(null);
    upsertMcpMutation.mutate({ entries: { [serverName]: entry }, mode: 'merge' });
  };

  const handleRemoveMcp = (serverName) => {
    const currentEntries = mcpConfig?.entries || {};
    const nextEntries = { ...currentEntries };
    delete nextEntries[serverName];
    upsertMcpMutation.mutate({ entries: nextEntries, mode: 'replace' });
  };

  useEffect(() => {
    return () => {
      if (secretTimerRef.current) {
        window.clearTimeout(secretTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!mcpHeaderTouched) {
      setMcpHeaderName(suggestedHeaderName);
    }
  }, [mcpHeaderTouched, suggestedHeaderName]);

  const handleSecretSubmit = (event) => {
    event.preventDefault();
    if (!secretSlug) {
      setSecretError('Name is required.');
      return;
    }
    if (!secretValue.trim()) {
      setSecretError('Secret value is required.');
      return;
    }
    setSecretError(null);
    upsertSecretMutation.mutate({ name: secretName, value: secretValue });
  };

  const handleCopyPlaceholder = async (placeholder) => {
    try {
      await navigator.clipboard.writeText(placeholder);
      scheduleSecretNotice('Copied');
    } catch (error) {
      console.error('Failed to copy MCP placeholder:', error);
      scheduleSecretNotice('Copy failed');
    }
  };

  const mcpEntries = Object.entries(mcpConfig?.entries || {});

  if (!workspaceId) {
    return null;
  }

  return (
    <div className="rounded-2xl glass">
      <div className="border-b border-glass-border px-5 py-4">
        <h2 className="text-sm font-semibold text-white/90">Skills &amp; MCPs</h2>
        <p className="mt-1 text-sm text-white/60">
          Upload skills or configure MCP servers for this workspace.
        </p>
      </div>
      <div className="space-y-4 px-5 py-4">
        <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/60">
          Export a skill from the Cloud desktop app (.skill or .zip), then upload it here.
          <span className="block mt-1 text-white/40">Skills are stored per workspace.</span>
        </div>

        <div className="rounded-xl glass-subtle">
          <div className="border-b border-glass-border px-3 py-2.5">
            <h3 className="text-sm font-semibold text-white/80">Marketplace</h3>
            <p className="mt-1 text-xs text-white/40">
              Install plugins from any marketplace URL. Reconnect to load new commands.
            </p>
          </div>
          <form className="space-y-3 px-3 py-3 text-sm" onSubmit={handleMarketplaceInstall}>
            <div className="space-y-1">
              <label className="text-sm font-medium text-white/60">Marketplace URL</label>
              <input
                type="text"
                value={marketplaceUrl}
                onChange={(event) => setMarketplaceUrl(event.target.value)}
                placeholder="https://github.com/your-org/your-marketplace.git"
                className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
              />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <label className="text-sm font-medium text-white/60">Plugin name</label>
                <input
                  type="text"
                  value={marketplacePlugin}
                  onChange={(event) => setMarketplacePlugin(event.target.value)}
                  placeholder="compound-engineering-plugin"
                  className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-white/60">Version (optional)</label>
                <input
                  type="text"
                  value={marketplaceVersion}
                  onChange={(event) => setMarketplaceVersion(event.target.value)}
                  placeholder="1.0.0"
                  className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
              </div>
            </div>
            {marketplaceError ? <p className="text-xs text-rose-400">{marketplaceError}</p> : null}
            {marketplaceNotice ? <p className="text-xs text-emerald-400">{marketplaceNotice}</p> : null}
            <button
              type="submit"
              disabled={marketplaceMutation.isPending}
              className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white shadow-accent-glow transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {marketplaceMutation.isPending ? 'Installing…' : 'Install plugin'}
            </button>
          </form>
        </div>
        <div
          className={`rounded-xl border-2 border-dashed p-4 text-center transition-all ${
            isDragging
              ? 'border-accent bg-accent/10'
            : 'border-white/10 glass-subtle hover:border-white/20'
          }`}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.skill"
            className="hidden"
            onChange={handleFileSelect}
          />
          <div className="flex flex-col items-center gap-2">
            <svg
              className="h-6 w-6 text-white/40"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
              />
            </svg>
            <p className="text-sm text-white/60">
              Drop skill exports or{' '}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadMutation.isPending}
                className="font-medium text-accent hover:text-accent/80 disabled:opacity-50"
              >
                browse
              </button>
            </p>
            {uploadMutation.isPending && (
              <p className="text-sm text-accent">Uploading…</p>
            )}
          </div>
        </div>

        <div className="rounded-xl glass-subtle">
          <div className="border-b border-glass-border px-3 py-2.5">
            <h3 className="text-sm font-semibold text-white/80">Installed skills ({plugins.length})</h3>
          </div>
          <div className="scrollbar-thin max-h-36 overflow-y-auto text-sm">
            {isLoading ? (
              <div className="px-3 py-3 text-white/50">Loading plugins…</div>
            ) : plugins.length === 0 ? (
              <div className="px-3 py-3 text-white/50">No plugins installed yet.</div>
            ) : (
              <ul className="divide-y divide-glass-border">
                {plugins.map((plugin) => {
                  const name = plugin.plugin_name || plugin.manifest?.name || 'Unnamed plugin';
                  const description = plugin.manifest?.description;
                  const version = plugin.manifest?.version;

                  return (
                    <li key={name} className="flex items-start justify-between px-3 py-2.5 transition-colors hover:bg-white/5">
                      <div className="min-w-0 pr-2">
                        <div className="truncate text-white/90">{name}</div>
                        <div className="mt-0.5 truncate text-xs text-white/40">
                          {version ? <span className="mr-2">v{version}</span> : null}
                          {description || 'Skill bundle'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(name)}
                        disabled={deleteMutation.isPending}
                        className="ml-2 rounded-lg px-2 py-1 text-xs text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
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

        <div className="rounded-xl glass-subtle">
          <div className="border-b border-glass-border px-3 py-2.5">
            <h3 className="text-sm font-semibold text-white/80">MCP Secrets</h3>
            <p className="mt-1 text-xs text-white/40">
              Store API keys once, then reference them with <code className="rounded bg-white/5 px-1 font-mono text-white/70">${'{'}secret:name{'}'}</code>.
            </p>
            <p className="mt-1 text-xs text-white/40">
              Secrets are also injected into the sandbox as environment variables for direct HTTP calls.
            </p>
          </div>
          <div className="space-y-3 px-3 py-3 text-sm">
            <form className="space-y-3" onSubmit={handleSecretSubmit}>
              <div className="space-y-1">
                <label className="text-sm font-medium text-white/60">Name</label>
                <input
                  type="text"
                  value={secretName}
                  onChange={(event) => setSecretName(event.target.value)}
                  placeholder="PostBridge API key"
                  className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium text-white/60">Secret value</label>
                <input
                  type="password"
                  value={secretValue}
                  onChange={(event) => setSecretValue(event.target.value)}
                  placeholder="Paste the API key"
                  className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
              </div>
              {secretPlaceholder && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-black/20 px-3 py-2 text-xs text-white/50">
                  <span className="font-mono text-white/70">{secretPlaceholder}</span>
                  <button
                    type="button"
                    onClick={() => handleCopyPlaceholder(secretPlaceholder)}
                    className="rounded-md bg-white/10 px-2 py-1 text-xs font-medium text-white/70 transition-colors hover:bg-white/20"
                  >
                    Copy
                  </button>
                </div>
              )}
              {secretError ? <p className="text-xs text-rose-400">{secretError}</p> : null}
              {secretNotice ? (
                <p className={secretNotice.toLowerCase().includes('fail') ? 'text-xs text-rose-400' : 'text-xs text-emerald-400'}>
                  {secretNotice}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={upsertSecretMutation.isPending}
                className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white shadow-accent-glow transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {upsertSecretMutation.isPending ? 'Saving…' : 'Save secret'}
              </button>
            </form>

            <div className="border-t border-glass-border pt-3">
              {isSecretsLoading ? (
                <div className="text-white/50">Loading secrets…</div>
              ) : secrets.length === 0 ? (
                <div className="text-white/50">No secrets saved yet.</div>
              ) : (
                <ul className="space-y-2">
                  {secrets.map((secret) => {
                    const envKey =
                      secret.env_key ||
                      secret.name
                        .toUpperCase()
                        .replace(/[^A-Z0-9]+/g, '_')
                        .replace(/^_+|_+$/g, '');
                    return (
                      <li key={secret.id} className="rounded-lg bg-black/20 p-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-white/90">{secret.name}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-white/40">
                            <span className="font-mono">...{secret.last_four}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyPlaceholder(secret.placeholder)}
                              className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/20"
                            >
                              Copy placeholder
                            </button>
                          </div>
                          <div className="mt-1 font-mono text-xs text-white/50">{secret.placeholder}</div>
                          {envKey ? (
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-white/40">
                              <span className="font-mono">{envKey}</span>
                              <button
                                type="button"
                                onClick={() => handleCopyPlaceholder(envKey)}
                                className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-medium text-white/60 transition-colors hover:bg-white/20"
                              >
                                Copy env
                              </button>
                            </div>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => deleteSecretMutation.mutate(secret.id)}
                          disabled={deleteSecretMutation.isPending}
                          className="rounded-md px-2 py-1 text-xs text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl glass-subtle">
          <div className="border-b border-glass-border px-3 py-2.5">
            <h3 className="text-sm font-semibold text-white/80">MCP Servers</h3>
          </div>
          <div className="divide-y divide-glass-border">
            <div className="scrollbar-thin max-h-32 overflow-y-auto px-3 py-3 text-sm">
              {isMcpLoading ? (
                <div className="text-white/50">Loading MCP config…</div>
              ) : mcpEntries.length === 0 ? (
                <div className="text-white/50">No MCP servers configured yet.</div>
              ) : (
                <ul className="space-y-2">
                  {mcpEntries.map(([name, config]) => (
                    <li key={name} className="rounded-lg bg-black/20 p-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-white/90">{name}</div>
                          <div className="mt-0.5 truncate text-xs text-white/40">
                            {config.url || config.command || 'Custom configuration'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveMcp(name)}
                          disabled={upsertMcpMutation.isPending}
                          className="rounded-md px-2 py-1 text-xs text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="space-y-2 px-3 text-xs text-white/40">
              <p>
                Paste the MCP server URL and (optionally) attach a secret. If the
                URL already includes a key, leave the secret blank.
              </p>
              <p>
                If the provider gives a URL with <code className="rounded bg-white/5 px-1 font-mono text-white/60">&lt;your-api-key&gt;</code>
                (for example Tavily), keep that placeholder and add your secret name —
                we will replace it. OAuth logins are not supported.
              </p>
              <p>
                We only replace placeholders that look like API keys. If the URL includes
                <span className="font-mono text-white/60">user_id</span>, keep the real value.
              </p>
              <p>
                Composio MCP servers expect the API key in an <span className="font-mono text-white/60">X-API-KEY</span> header.
                We will suggest that header automatically when the URL includes composio.dev.
              </p>
            </div>
            <form className="space-y-3 px-3 py-3" onSubmit={handleMcpSubmit}>
              <div className="space-y-1">
                <label htmlFor="mcp-server-name" className="text-sm font-medium text-white/60">
                  Server name
                </label>
                <input
                  id="mcp-server-name"
                  type="text"
                  value={mcpServerName}
                  onChange={(event) => setMcpServerName(event.target.value)}
                  placeholder="tavily"
                  className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
                {mcpServerSlug && mcpServerSlug !== mcpServerName.trim() && (
                  <p className="text-xs text-white/40">Saved as: {mcpServerSlug}</p>
                )}
              </div>
              <div className="space-y-1">
                <label htmlFor="mcp-server-url" className="text-sm font-medium text-white/60">
                  Server URL
                </label>
                <input
                  id="mcp-server-url"
                  type="url"
                  value={mcpServerUrl}
                  onChange={(event) => setMcpServerUrl(event.target.value)}
                  placeholder="https://mcp.tavily.com/mcp/?tavilyApiKey=<your-api-key>"
                  className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="mcp-server-secret" className="text-sm font-medium text-white/60">
                  Secret name (optional)
                </label>
                <input
                  id="mcp-server-secret"
                  type="text"
                  value={mcpServerSecret}
                  onChange={(event) => setMcpServerSecret(event.target.value)}
                  placeholder="tavily-api-key"
                  list="mcp-secret-options"
                  className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
                <datalist id="mcp-secret-options">
                  {secrets.map((secret) => (
                    <option key={secret.id} value={secret.name} />
                  ))}
                </datalist>
                {mcpSecretSlug && (
                  <p className="text-xs text-white/40">
                    Will reference <span className="font-mono text-white/70">{`\${secret:${mcpSecretSlug}}`}</span>.
                    If no placeholder is found, we send it as a header value.
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <label htmlFor="mcp-header-name" className="text-sm font-medium text-white/60">
                  Auth header name (optional)
                </label>
                <input
                  id="mcp-header-name"
                  type="text"
                  value={mcpHeaderName}
                  onChange={(event) => {
                    setMcpHeaderName(event.target.value);
                    setMcpHeaderTouched(true);
                  }}
                  placeholder={suggestedHeaderName}
                  list="mcp-header-options"
                  className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
                />
                <datalist id="mcp-header-options">
                  <option value="Authorization" />
                  <option value="X-API-KEY" />
                </datalist>
                <p className="text-xs text-white/40">
                  Defaults to <span className="font-mono text-white/70">{suggestedHeaderName}</span>.
                  Authorization headers use the Bearer prefix.
                </p>
              </div>
              {mcpError ? <p className="text-xs text-rose-400">{mcpError}</p> : null}
              <button
                type="submit"
                disabled={upsertMcpMutation.isPending}
                className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white shadow-accent-glow transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {upsertMcpMutation.isPending ? 'Saving MCP…' : 'Save MCP server'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default WorkspacePluginsPanel;
