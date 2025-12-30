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
    <div className="rounded-2xl glass">
      <div className="border-b border-glass-border px-5 py-4">
        <h3 className="text-sm font-medium text-white/90">API Key</h3>
        <p className="mt-1 text-xs text-white/50">
          Your <code className="rounded bg-white/5 px-1 font-mono text-accent">sk-ant-</code> key is encrypted.
        </p>
      </div>
      <div className="space-y-3 px-5 py-4 text-xs text-white/80">
        {isLoading ? (
          <p className="text-white/50">Checking current key…</p>
        ) : data ? (
          <div className="flex items-center justify-between rounded-xl glass-subtle px-4 py-3">
            <div>
              <p className="font-medium text-white/90">Key active</p>
              <p className="text-white/50 font-mono">…{data.last_four}</p>
            </div>
            <button
              type="button"
              onClick={handleRemove}
              disabled={deleteMutation.isPending}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-white/60 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-60"
            >
              Remove
            </button>
          </div>
        ) : (
          <p className="text-white/50">No key saved. Add one to start chatting.</p>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <textarea
            value={apiKeyValue}
            onChange={(event) => setApiKeyValue(event.target.value)}
            placeholder="sk-ant-xxxxxxxxxxxxxxxx"
            className="h-20 w-full rounded-xl glass-subtle px-3 py-2 font-mono text-xs text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
            spellCheck={false}
          />
          {error ? <p className="text-xs text-rose-400">{error}</p> : null}
          <div className="flex items-center justify-between text-xs text-white/50">
            <span>Encrypted before storage</span>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white shadow-accent-glow transition-colors hover:bg-accent/90 disabled:opacity-60"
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
