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

const extractList = (payload, keys) => {
  if (!payload) {
    return [];
  }
  if (Array.isArray(payload)) {
    return payload;
  }
  for (const key of keys) {
    const value = payload?.[key];
    if (Array.isArray(value)) {
      return value;
    }
  }
  return [];
};

const normalizePlugins = (payload) => {
  const items = extractList(payload, ['plugins', 'items', 'entries']);
  return items
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const name =
        item.name ||
        item.plugin ||
        item.id ||
        item.package ||
        item.manifest?.name ||
        'Unnamed plugin';
      const enabled =
        typeof item.enabled === 'boolean'
          ? item.enabled
          : item.status
          ? String(item.status).toLowerCase() === 'enabled'
          : undefined;
      return {
        name,
        description: item.description || item.summary || item.manifest?.description,
        version: item.version || item.manifest?.version,
        enabled,
        marketplace: item.marketplace || item.registry || item.source,
      };
    })
    .filter(Boolean);
};

const normalizeMarketplaces = (payload) => {
  const items = extractList(payload, ['marketplaces', 'items', 'entries']);
  return items
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const name = item.name || item.id || '';
      const source = item.source || item.url || item.location || '';
      return {
        name,
        source,
        displayName: name || source || 'Marketplace',
        canRemove: Boolean(name),
      };
    })
    .filter(Boolean);
};

const WorkspacePluginsPanel = ({ workspaceId }) => {
  const [mcpServerName, setMcpServerName] = useState('');
  const [mcpServerUrl, setMcpServerUrl] = useState('');
  const [mcpServerSecret, setMcpServerSecret] = useState('');
  const [mcpHeaderName, setMcpHeaderName] = useState('');
  const [mcpHeaderTouched, setMcpHeaderTouched] = useState(false);
  const [mcpError, setMcpError] = useState(null);
  const [pluginSpec, setPluginSpec] = useState('');
  const [pluginError, setPluginError] = useState(null);
  const [pluginNotice, setPluginNotice] = useState(null);
  const [marketplaceSource, setMarketplaceSource] = useState('');
  const [marketplaceError, setMarketplaceError] = useState(null);
  const [marketplaceNotice, setMarketplaceNotice] = useState(null);
  const [secretName, setSecretName] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [secretError, setSecretError] = useState(null);
  const [secretNotice, setSecretNotice] = useState(null);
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
    data: pluginsRaw,
    isLoading,
  } = useQuery({
    queryKey: ['workspace-plugins', workspaceId],
    queryFn: async () => {
      const { data } = await api.listPlugins(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });
  const plugins = useMemo(() => normalizePlugins(pluginsRaw), [pluginsRaw]);

  const {
    data: marketplacesRaw,
    isLoading: isMarketplacesLoading,
  } = useQuery({
    queryKey: ['workspace-marketplaces', workspaceId],
    queryFn: async () => {
      const { data } = await api.listMarketplaces(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });
  const marketplaces = useMemo(
    () => normalizeMarketplaces(marketplacesRaw),
    [marketplacesRaw],
  );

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

  const installPluginMutation = useMutation({
    mutationFn: (payload) => api.installPlugin(workspaceId, payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspace-plugins', workspaceId] });
      setPluginError(null);
      setPluginNotice(response?.data?.output || 'Installed');
      setPluginSpec('');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to install plugin.';
      setPluginNotice(null);
      setPluginError(detail);
    },
  });

  const uninstallPluginMutation = useMutation({
    mutationFn: (payload) => api.uninstallPlugin(workspaceId, payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspace-plugins', workspaceId] });
      setPluginError(null);
      setPluginNotice(response?.data?.output || 'Uninstalled');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to uninstall plugin.';
      setPluginNotice(null);
      setPluginError(detail);
    },
  });

  const enablePluginMutation = useMutation({
    mutationFn: (payload) => api.enablePlugin(workspaceId, payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspace-plugins', workspaceId] });
      setPluginError(null);
      setPluginNotice(response?.data?.output || 'Enabled');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to enable plugin.';
      setPluginNotice(null);
      setPluginError(detail);
    },
  });

  const disablePluginMutation = useMutation({
    mutationFn: (payload) => api.disablePlugin(workspaceId, payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspace-plugins', workspaceId] });
      setPluginError(null);
      setPluginNotice(response?.data?.output || 'Disabled');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to disable plugin.';
      setPluginNotice(null);
      setPluginError(detail);
    },
  });

  const addMarketplaceMutation = useMutation({
    mutationFn: (payload) => api.addMarketplace(workspaceId, payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspace-marketplaces', workspaceId] });
      setMarketplaceError(null);
      setMarketplaceNotice(response?.data?.output || 'Marketplace added');
      setMarketplaceSource('');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to add marketplace.';
      setMarketplaceNotice(null);
      setMarketplaceError(detail);
    },
  });

  const removeMarketplaceMutation = useMutation({
    mutationFn: (payload) => api.removeMarketplace(workspaceId, payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspace-marketplaces', workspaceId] });
      setMarketplaceError(null);
      setMarketplaceNotice(response?.data?.output || 'Marketplace removed');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to remove marketplace.';
      setMarketplaceNotice(null);
      setMarketplaceError(detail);
    },
  });

  const updateMarketplacesMutation = useMutation({
    mutationFn: (payload) => api.updateMarketplaces(workspaceId, payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['workspace-plugins', workspaceId] });
      queryClient.invalidateQueries({ queryKey: ['workspace-marketplaces', workspaceId] });
      setMarketplaceError(null);
      setMarketplaceNotice(response?.data?.output || 'Marketplace updated');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to update marketplace.';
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

  const handleInstallPlugin = (event) => {
    event.preventDefault();
    const trimmedSpec = pluginSpec.trim();
    if (!trimmedSpec) {
      setPluginError('Plugin spec is required.');
      return;
    }
    setPluginError(null);
    setPluginNotice(null);
    installPluginMutation.mutate({ plugin: trimmedSpec });
  };

  const handleMarketplaceAdd = (event) => {
    event.preventDefault();
    const trimmedSource = marketplaceSource.trim();
    if (!trimmedSource) {
      setMarketplaceError('Marketplace source is required.');
      return;
    }
    setMarketplaceError(null);
    setMarketplaceNotice(null);
    addMarketplaceMutation.mutate({ source: trimmedSource });
  };

  const handleMarketplaceUpdate = () => {
    setMarketplaceError(null);
    setMarketplaceNotice(null);
    updateMarketplacesMutation.mutate({ name: null });
  };

  const handleMarketplaceRemove = (name) => {
    if (!name) {
      return;
    }
    setMarketplaceError(null);
    setMarketplaceNotice(null);
    removeMarketplaceMutation.mutate({ name });
  };

  const handleEnablePlugin = (name) => {
    setPluginError(null);
    setPluginNotice(null);
    enablePluginMutation.mutate({ plugin: name });
  };

  const handleDisablePlugin = (name) => {
    setPluginError(null);
    setPluginNotice(null);
    disablePluginMutation.mutate({ plugin: name });
  };

  const handleUninstallPlugin = (name) => {
    setPluginError(null);
    setPluginNotice(null);
    uninstallPluginMutation.mutate({ plugin: name });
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
        <h2 className="text-sm font-semibold text-white/90">Plugins &amp; MCPs</h2>
        <p className="mt-1 text-sm text-white/60">
          Install plugins and configure MCP servers for this workspace.
        </p>
      </div>
      <div className="space-y-4 px-5 py-4">
        <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/60">
          Plugins are managed by Claude Code and stored inside this workspace under
          <span className="ml-1 font-mono text-white/70">.claude/</span>.
          <span className="block mt-1 text-white/40">
            Install marketplace plugins with <span className="font-mono text-white/70">plugin@marketplace</span>.
            Updates only run when you click update.
          </span>
        </div>

        <div className="rounded-xl glass-subtle">
          <div className="border-b border-glass-border px-3 py-2.5">
            <h3 className="text-sm font-semibold text-white/80">Install plugin</h3>
            <p className="mt-1 text-xs text-white/40">
              Example: <span className="font-mono text-white/70">compound-engineering-plugin@anthropic</span>
            </p>
          </div>
          <form className="space-y-3 px-3 py-3 text-sm" onSubmit={handleInstallPlugin}>
            <div className="space-y-1">
              <label className="text-sm font-medium text-white/60">Plugin spec</label>
              <input
                type="text"
                value={pluginSpec}
                onChange={(event) => setPluginSpec(event.target.value)}
                placeholder="plugin-name@marketplace"
                className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
              />
            </div>
            {pluginError ? <p className="text-xs text-rose-400">{pluginError}</p> : null}
            {pluginNotice ? <p className="text-xs text-emerald-400">{pluginNotice}</p> : null}
            <button
              type="submit"
              disabled={installPluginMutation.isPending}
              className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white shadow-accent-glow transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {installPluginMutation.isPending ? 'Installing…' : 'Install plugin'}
            </button>
          </form>
        </div>

        <div className="rounded-xl glass-subtle">
          <div className="border-b border-glass-border px-3 py-2.5 flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white/80">Marketplaces</h3>
              <p className="mt-1 text-xs text-white/40">Manage marketplace sources and update plugins.</p>
            </div>
            <button
              type="button"
              onClick={handleMarketplaceUpdate}
              disabled={updateMarketplacesMutation.isPending}
              className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white/70 transition-colors hover:bg-white/20 disabled:opacity-50"
            >
              {updateMarketplacesMutation.isPending ? 'Updating…' : 'Update plugins'}
            </button>
          </div>
          <div className="scrollbar-thin max-h-32 overflow-y-auto px-3 py-3 text-sm">
            {isMarketplacesLoading ? (
              <div className="text-white/50">Loading marketplaces…</div>
            ) : marketplaces.length === 0 ? (
              <div className="text-white/50">No marketplaces added yet.</div>
            ) : (
              <ul className="space-y-2">
                {marketplaces.map((marketplace) => (
                  <li key={marketplace.displayName} className="rounded-lg bg-black/20 px-2 py-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-white/90">{marketplace.displayName}</div>
                        {marketplace.source ? (
                          <div className="mt-1 truncate text-xs text-white/40">{marketplace.source}</div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleMarketplaceRemove(marketplace.name)}
                        disabled={!marketplace.canRemove || removeMarketplaceMutation.isPending}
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
          <form className="space-y-3 px-3 pb-3 text-sm" onSubmit={handleMarketplaceAdd}>
            <div className="space-y-1">
              <label className="text-sm font-medium text-white/60">Marketplace source</label>
              <input
                type="text"
                value={marketplaceSource}
                onChange={(event) => setMarketplaceSource(event.target.value)}
                placeholder="https://github.com/org/marketplace.json"
                className="w-full rounded-lg glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
              />
            </div>
            {marketplaceError ? <p className="text-xs text-rose-400">{marketplaceError}</p> : null}
            {marketplaceNotice ? <p className="text-xs text-emerald-400">{marketplaceNotice}</p> : null}
            <button
              type="submit"
              disabled={addMarketplaceMutation.isPending}
              className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white shadow-accent-glow transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {addMarketplaceMutation.isPending ? 'Adding…' : 'Add marketplace'}
            </button>
          </form>
        </div>

        <div className="rounded-xl glass-subtle">
          <div className="border-b border-glass-border px-3 py-2.5">
            <h3 className="text-sm font-semibold text-white/80">Installed plugins ({plugins.length})</h3>
          </div>
          <div className="scrollbar-thin max-h-48 overflow-y-auto text-sm">
            {isLoading ? (
              <div className="px-3 py-3 text-white/50">Loading plugins…</div>
            ) : plugins.length === 0 ? (
              <div className="px-3 py-3 text-white/50">No plugins installed yet.</div>
            ) : (
              <ul className="divide-y divide-glass-border">
                {plugins.map((plugin) => {
                  const statusLabel =
                    plugin.enabled === true ? 'Enabled' : plugin.enabled === false ? 'Disabled' : 'Status unknown';
                  return (
                    <li key={plugin.name} className="flex items-start justify-between px-3 py-2.5 transition-colors hover:bg-white/5">
                      <div className="min-w-0 pr-2">
                        <div className="truncate text-white/90">{plugin.name}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-white/40">
                          {plugin.version ? <span>v{plugin.version}</span> : null}
                          <span>{statusLabel}</span>
                          {plugin.marketplace ? <span className="truncate">{plugin.marketplace}</span> : null}
                        </div>
                        {plugin.description ? (
                          <div className="mt-1 truncate text-xs text-white/40">{plugin.description}</div>
                        ) : null}
                      </div>
                      <div className="ml-2 flex flex-col gap-1.5">
                        {plugin.enabled === true ? (
                          <button
                            type="button"
                            onClick={() => handleDisablePlugin(plugin.name)}
                            disabled={disablePluginMutation.isPending}
                            className="rounded-md px-2 py-1 text-xs text-white/60 transition-colors hover:bg-white/10 disabled:opacity-50"
                          >
                            Disable
                          </button>
                        ) : plugin.enabled === false ? (
                          <button
                            type="button"
                            onClick={() => handleEnablePlugin(plugin.name)}
                            disabled={enablePluginMutation.isPending}
                            className="rounded-md px-2 py-1 text-xs text-white/60 transition-colors hover:bg-white/10 disabled:opacity-50"
                          >
                            Enable
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleEnablePlugin(plugin.name)}
                              disabled={enablePluginMutation.isPending}
                              className="rounded-md px-2 py-1 text-xs text-white/60 transition-colors hover:bg-white/10 disabled:opacity-50"
                            >
                              Enable
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDisablePlugin(plugin.name)}
                              disabled={disablePluginMutation.isPending}
                              className="rounded-md px-2 py-1 text-xs text-white/60 transition-colors hover:bg-white/10 disabled:opacity-50"
                            >
                              Disable
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleUninstallPlugin(plugin.name)}
                          disabled={uninstallPluginMutation.isPending}
                          className="rounded-md px-2 py-1 text-xs text-white/50 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
                        >
                          Uninstall
                        </button>
                      </div>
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
