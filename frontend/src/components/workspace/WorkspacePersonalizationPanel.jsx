import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client.js';

const PROMPT_MODES = [
  {
    id: 'default',
    label: 'Default (Claude Code)',
    description: 'Use the Claude Code preset with no extra instructions.',
  },
  {
    id: 'append',
    label: 'Append instructions',
    description: 'Add guidance while keeping Claude Code defaults.',
  },
  {
    id: 'custom',
    label: 'Custom prompt',
    description: 'Replace the system prompt entirely.',
  },
];

const normalizeTextValue = (value) => {
  const trimmed = String(value || '').trim();
  return trimmed || '';
};

const normalizeNumberValue = (value) => {
  if (value === null || value === undefined) return '';
  return String(value);
};

const WorkspacePersonalizationPanel = ({ workspaceId }) => {
  const [mode, setMode] = useState('default');
  const [appendText, setAppendText] = useState('');
  const [customText, setCustomText] = useState('');
  const [model, setModel] = useState('');
  const [thinkingBudget, setThinkingBudget] = useState('');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const noticeTimerRef = useRef(null);
  const queryClient = useQueryClient();

  const { data: settings, isLoading } = useQuery({
    queryKey: ['workspace-settings', workspaceId],
    queryFn: async () => {
      const { data } = await api.getWorkspaceSettings(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });

  useEffect(() => {
    if (!settings) return;
    setMode(settings.system_prompt_mode || 'default');
    setAppendText(normalizeTextValue(settings.system_prompt_append));
    setCustomText(normalizeTextValue(settings.system_prompt_custom));
    setModel(normalizeTextValue(settings.model));
    setThinkingBudget(normalizeNumberValue(settings.thinking_budget));
  }, [settings]);

  const scheduleNotice = (message) => {
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice(message);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 2000);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const updateMutation = useMutation({
    mutationFn: (payload) => api.updateWorkspaceSettings(workspaceId, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-settings', workspaceId] });
      setError(null);
      scheduleNotice('Saved');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to save settings.';
      setError(detail);
    },
  });

  const handleSubmit = (event) => {
    event.preventDefault();
    const trimmedAppend = appendText.trim();
    const trimmedCustom = customText.trim();
    const trimmedModel = model.trim();
    const trimmedThinking = thinkingBudget.trim();
    let parsedThinkingBudget = null;

    if (trimmedThinking) {
      const parsed = Number.parseInt(trimmedThinking, 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setError('Thinking budget must be a positive number.');
        return;
      }
      parsedThinkingBudget = parsed;
    }

    if (mode === 'custom' && !trimmedCustom) {
      setError('Custom prompt is required.');
      return;
    }

    setError(null);
    updateMutation.mutate({
      system_prompt_mode: mode,
      system_prompt_append: trimmedAppend || null,
      system_prompt_custom: trimmedCustom || null,
      model: trimmedModel || null,
      thinking_budget: parsedThinkingBudget,
    });
  };

  if (!workspaceId) {
    return null;
  }

  return (
    <div className="rounded-2xl glass">
      <div className="border-b border-glass-border px-5 py-4">
        <h2 className="text-base font-semibold text-white/90">Personalize</h2>
        <p className="mt-1 text-sm text-white/60">
          Adjust how Claude behaves inside this workspace.
        </p>
      </div>
      <div className="space-y-4 px-5 py-4">
        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/60">
            System prompts, model, and thinking budget are saved per workspace.
            Default mode uses Claude Code and keeps tool instructions intact.
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm font-medium text-white/60">
                Model (optional)
              </label>
              <input
                type="text"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="Claude model id"
                className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
              />
              <p className="text-xs text-white/40">
                Leave blank to use the default model.
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-white/60">
                Thinking budget (optional)
              </label>
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={thinkingBudget}
                onChange={(event) => setThinkingBudget(event.target.value)}
                placeholder="Max thinking tokens"
                className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
              />
              <p className="text-xs text-white/40">
                Higher numbers allow longer reasoning.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {PROMPT_MODES.map((option) => (
              <label
                key={option.id}
                className="flex items-start gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-3 text-sm text-white/70 transition-colors hover:border-white/20"
              >
                <input
                  type="radio"
                  name="system-prompt-mode"
                  value={option.id}
                  checked={mode === option.id}
                  onChange={() => setMode(option.id)}
                  className="mt-0.5 rounded border-white/20 bg-white/5 text-accent focus:ring-accent/40"
                />
                <span className="space-y-1">
                  <span className="block text-white/90">{option.label}</span>
                  <span className="block text-xs text-white/40">
                    {option.description}
                  </span>
                </span>
              </label>
            ))}
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-white/60">
              Append instructions
            </label>
            <textarea
              value={appendText}
              onChange={(event) => setAppendText(event.target.value)}
              placeholder="Add workspace-specific guidance here."
              className="h-24 w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
              disabled={mode === 'custom'}
            />
            <p className="text-xs text-white/40">
              Used only when &quot;Append instructions&quot; is selected.
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-white/60">
              Custom system prompt
            </label>
            <textarea
              value={customText}
              onChange={(event) => setCustomText(event.target.value)}
              placeholder="Replace the system prompt completely."
              className="h-28 w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 transition-colors focus:bg-white/[0.06] focus:outline-none"
              disabled={mode !== 'custom'}
            />
          </div>

          {error ? <p className="text-xs text-rose-400">{error}</p> : null}
          {notice ? (
            <p className="text-xs text-emerald-400">{notice}</p>
          ) : null}

          <button
            type="submit"
            disabled={updateMutation.isPending || isLoading}
            className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white shadow-accent-glow transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {updateMutation.isPending ? 'Saving…' : 'Save settings'}
          </button>
        </form>
      </div>
    </div>
  );
};

export default WorkspacePersonalizationPanel;
