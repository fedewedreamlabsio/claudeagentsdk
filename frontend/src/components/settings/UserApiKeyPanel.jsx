import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client.js';

const UserApiKeyPanel = () => {
  const queryClient = useQueryClient();
  const [apiKeyValue, setApiKeyValue] = useState('');
  const [error, setError] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['user-api-key'],
    queryFn: async () => {
      const { data: body } = await api.getUserApiKey();
      return body;
    },
  });

  const saveMutation = useMutation({
    mutationFn: (payload) => api.saveUserApiKey(payload),
    onSuccess: () => {
      setApiKeyValue('');
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['user-api-key'] });
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to save API key.';
      setError(detail);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteUserApiKey(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user-api-key'] });
    },
  });

  const handleSubmit = (event) => {
    event.preventDefault();
    const trimmed = apiKeyValue.trim();
    if (!trimmed) {
      setError('Paste your Anthropic API key before saving.');
      return;
    }
    setError(null);
    saveMutation.mutate({ provider: 'anthropic', api_key: trimmed });
  };

  const handleRemove = () => {
    deleteMutation.mutate();
  };

  return (
    <div className="rounded-xl bg-slate-900/50 shadow-soft">
      <div className="border-b border-slate-800/50 px-5 py-4">
        <h3 className="text-sm font-medium text-slate-200">API Key</h3>
        <p className="mt-1 text-xs text-slate-500">
          Your <code className="rounded bg-slate-950/50 px-1 font-mono text-workspace-accent">sk-ant-</code> key is encrypted.
        </p>
      </div>
      <div className="space-y-3 px-5 py-4 text-xs text-slate-300">
        {isLoading ? (
          <p className="text-slate-500">Checking current key…</p>
        ) : data ? (
          <div className="flex items-center justify-between rounded-lg bg-slate-800/40 px-4 py-3">
            <div>
              <p className="font-medium text-slate-200">Key active</p>
              <p className="text-slate-500 font-mono">…{data.last_four}</p>
            </div>
            <button
              type="button"
              onClick={handleRemove}
              disabled={deleteMutation.isPending}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-60"
            >
              Remove
            </button>
          </div>
        ) : (
          <p className="text-slate-500">No key saved. Add one to start chatting.</p>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <textarea
            value={apiKeyValue}
            onChange={(event) => setApiKeyValue(event.target.value)}
            placeholder="sk-ant-xxxxxxxxxxxxxxxx"
            className="h-20 w-full rounded-lg border border-slate-700/50 bg-slate-800/50 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 transition-colors focus:border-workspace-accent/50 focus:outline-none"
            spellCheck={false}
          />
          {error ? <p className="text-xs text-rose-400">{error}</p> : null}
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Encrypted before storage</span>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="rounded-lg bg-workspace-accent px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-workspace-accent/90 disabled:opacity-60"
            >
              {saveMutation.isPending ? 'Saving…' : 'Save key'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default UserApiKeyPanel;
