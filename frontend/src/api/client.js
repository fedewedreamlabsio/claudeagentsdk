import axios from 'axios';

const apiBase = import.meta.env.VITE_API_URL || (typeof __API_URL__ !== 'undefined' ? __API_URL__ : 'http://localhost:8000');

// DEBUG: Log the API URL to console (remove after debugging)
console.log('[DEBUG] API Configuration:', {
  'import.meta.env.VITE_API_URL': import.meta.env.VITE_API_URL,
  '__API_URL__': typeof __API_URL__ !== 'undefined' ? __API_URL__ : 'undefined',
  'Final apiBase': apiBase,
  'Protocol': apiBase.startsWith('https') ? 'SECURE' : 'INSECURE'
});

const client = axios.create({
  baseURL: apiBase,
  withCredentials: false,
});

let authTokenProvider = null;

export const configureClientAuth = (provider) => {
  authTokenProvider = provider;
};

client.interceptors.request.use(async (config) => {
  if (authTokenProvider) {
    const token = await authTokenProvider();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

export const buildWebSocketUrl = (workspaceId, token, sessionId) => {
  const wsBase = import.meta.env.VITE_WS_URL || apiBase;
  const url = new URL(wsBase.replace(/^http/, 'ws'));
  url.pathname = `/ws/${workspaceId}`;
  url.searchParams.set('token', token);
  if (sessionId) {
    url.searchParams.set('session_id', sessionId);
  }
  return url.toString();
};

export const api = {
  // Workspaces
  listWorkspaces: () => client.get('/api/workspaces/'),
  createWorkspace: (payload) => client.post('/api/workspaces/', payload),
  getWorkspace: (workspaceId) => client.get(`/api/workspaces/${workspaceId}`),
  deleteWorkspace: (workspaceId) => client.delete(`/api/workspaces/${workspaceId}`),
  downloadWorkspaceSnapshot: (workspaceId, params) =>
    client.get(`/api/workspaces/${workspaceId}/snapshot`, {
      params: { include_hidden: params?.includeHidden ?? true },
      responseType: 'blob',
    }),
  getWorkspaceSettings: (workspaceId) =>
    client.get(`/api/workspaces/${workspaceId}/settings`),
  updateWorkspaceSettings: (workspaceId, payload) =>
    client.patch(`/api/workspaces/${workspaceId}/settings`, payload),
  getWorkspaceApiKey: (workspaceId) => client.get(`/api/workspaces/${workspaceId}/api-key`),
  saveWorkspaceApiKey: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/api-key`, payload),
  deleteWorkspaceApiKey: (workspaceId) => client.delete(`/api/workspaces/${workspaceId}/api-key`),

  // Workspace Files
  listWorkspaceFiles: (workspaceId) => client.get(`/api/workspaces/${workspaceId}/files`),
  getWorkspaceFileContent: (workspaceId, fileId) => client.get(`/api/workspaces/${workspaceId}/files/${fileId}/content`),
  downloadWorkspaceFile: (workspaceId, fileId) =>
    client.get(`/api/workspaces/${workspaceId}/files/${fileId}/download`, { responseType: 'blob' }),
  uploadFile: (workspaceId, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return client.post(`/api/workspaces/${workspaceId}/files`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  deleteFile: (workspaceId, fileId) => client.delete(`/api/workspaces/${workspaceId}/files/${fileId}`),

  // Workspace Plugins
  listPlugins: (workspaceId) => client.get(`/api/workspaces/${workspaceId}/plugins`),
  installPlugin: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/plugins/install`, payload),
  uninstallPlugin: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/plugins/uninstall`, payload),
  enablePlugin: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/plugins/enable`, payload),
  disablePlugin: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/plugins/disable`, payload),
  listMarketplaces: (workspaceId) =>
    client.get(`/api/workspaces/${workspaceId}/plugins/marketplaces`),
  addMarketplace: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/plugins/marketplaces/add`, payload),
  removeMarketplace: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/plugins/marketplaces/remove`, payload),
  updateMarketplaces: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/plugins/marketplaces/update`, payload),

  // MCP Secrets
  listMcpSecrets: () => client.get('/api/mcp-secrets'),
  upsertMcpSecret: (payload) => client.post('/api/mcp-secrets', payload),
  deleteMcpSecret: (secretId) => client.delete(`/api/mcp-secrets/${secretId}`),

  // Workspace MCP Config
  getMcpConfig: (workspaceId) => client.get(`/api/workspaces/${workspaceId}/mcp`),
  upsertMcpConfig: (workspaceId, payload) => client.post(`/api/workspaces/${workspaceId}/mcp`, payload),

  // User API key (legacy)
  getUserApiKey: () => client.get('/api/auth/api-key'),
  saveUserApiKey: (payload) => client.post('/api/auth/api-key', payload),
  deleteUserApiKey: () => client.delete('/api/auth/api-key'),

  // Sessions (kept for backward compatibility)
  listSessions: (workspaceId, params) => {
    const baseParams = workspaceId ? { workspace_id: workspaceId } : {};
    return client.get('/api/sessions', {
      params: { ...baseParams, ...(params || {}) },
    });
  },
  createSession: (payload) => client.post('/api/sessions', payload),
  getSessionDetail: (sessionId, params) =>
    client.get(`/api/sessions/${sessionId}`, { params }),

  // Schedules
  listSchedules: (workspaceId) => client.get(`/api/workspaces/${workspaceId}/schedules`),
  createSchedule: (workspaceId, payload) =>
    client.post(`/api/workspaces/${workspaceId}/schedules`, payload),
  updateSchedule: (scheduleId, payload) =>
    client.patch(`/api/schedules/${scheduleId}`, payload),
  deleteSchedule: (scheduleId) =>
    client.delete(`/api/schedules/${scheduleId}`),
  runScheduleNow: (scheduleId) =>
    client.post(`/api/schedules/${scheduleId}/run`),

  // Runs (snapshot + runner execution)
  createRun: (payload) => client.post('/api/runs/', payload),
  getRun: (runId) => client.get(`/api/runs/${runId}`),
  startRun: (runId) => client.post(`/api/runs/${runId}/start`),

  // Files (legacy - for workspace root browsing)
  getFileTree: (workspaceId) => client.get('/api/files/tree', { params: { workspace_id: workspaceId } }),
  getFileContent: (workspaceId, path) => client.get('/api/files/content', { params: { workspace_id: workspaceId, path } }),
};

export default client;
