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
    <div className="rounded-2xl border border-slate-800 bg-slate-900/40">
      <div className="border-b border-slate-800 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-200">Bring Your Own Anthropic Key</h3>
        <p className="mt-1 text-xs text-slate-500">
          Workspace sessions require your own <code className="rounded bg-slate-950/60 px-1">sk-ant-</code> key. Stored keys are encrypted and
          only the last 4 digits are shown here.
        </p>
      </div>
      <div className="space-y-3 px-4 py-4 text-xs text-slate-300">
        {isLoading ? (
          <p className="text-slate-500">Checking current key…</p>
        ) : data ? (
          <div className="flex items-center justify-between rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2">
            <div>
              <p className="font-semibold">Custom Anthropic key active</p>
              <p className="text-slate-500">…{data.last_four}</p>
            </div>
            <button
              type="button"
              onClick={handleRemove}
              disabled={deleteMutation.isPending}
              className="rounded-md border border-slate-700 px-3 py-1 text-[11px] text-slate-300 hover:border-rose-500 hover:text-rose-300 disabled:opacity-60"
            >
              Remove
            </button>
          </div>
        ) : (
          <p className="text-slate-500">No personal key saved. Workspace chats cannot start until you add one.</p>
        )}

        <form onSubmit={handleSubmit} className="space-y-2">
          <textarea
            value={apiKeyValue}
            onChange={(event) => setApiKeyValue(event.target.value)}
            placeholder="sk-ant-xxxxxxxxxxxxxxxx"
            className="h-20 w-full rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
            spellCheck={false}
          />
          {error ? <p className="text-[11px] text-rose-400">{error}</p> : null}
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Keys are encrypted before storage.</span>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="rounded bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-60"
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
