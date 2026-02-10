import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client.js';

const DELIVERY_OPTIONS = [
  {
    id: 'background',
    label: 'Background task',
    description: 'Runs headless and updates files/email without chat output.',
  },
  {
    id: 'chat',
    label: 'Main conversation',
    description: 'Posts results into the active chat session.',
  },
];

const defaultTimezone = () => {
  if (typeof Intl === 'undefined' || !Intl.DateTimeFormat) return 'UTC';
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return tz || 'UTC';
};

const formatTimestamp = (value) => {
  if (!value) return 'Never';
  try {
    return new Date(value).toLocaleString();
  } catch (error) {
    return String(value);
  }
};

const parseOutputFile = (metadata) => {
  if (!metadata || typeof metadata !== 'object') return '';
  const value = metadata.output_file;
  return typeof value === 'string' ? value : '';
};

const parseDeliveryMode = (schedule) => {
  const metadata = schedule?.metadata;
  if (metadata && typeof metadata === 'object') {
    const mode = String(metadata.delivery_mode || '').trim().toLowerCase();
    if (mode === 'background' || mode === 'chat') return mode;
  }
  if (schedule?.workspace_session_id) return 'chat';
  return 'background';
};

const parseEmailConfig = (metadata) => {
  if (!metadata || typeof metadata !== 'object') {
    return { enabled: false, recipients: [], subject: '', sendOnError: false };
  }
  const email = metadata.email;
  if (!email || typeof email !== 'object') {
    return { enabled: false, recipients: [], subject: '', sendOnError: false };
  }
  const rawRecipients = email.recipients ?? email.to ?? [];
  const recipients = Array.isArray(rawRecipients)
    ? rawRecipients.filter(Boolean)
    : String(rawRecipients || '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
  return {
    enabled: recipients.length > 0,
    recipients,
    subject: typeof email.subject === 'string' ? email.subject : '',
    sendOnError: Boolean(email.send_on_error),
  };
};

const formatRecipientPreview = (recipients) => {
  if (!Array.isArray(recipients) || recipients.length === 0) return '';
  if (recipients.length <= 2) {
    return recipients.join(', ');
  }
  return `${recipients.slice(0, 2).join(', ')} +${recipients.length - 2}`;
};

const WorkspaceSchedulesPanel = ({ workspaceId, currentSessionId, variant = 'card' }) => {
  const queryClient = useQueryClient();
  const isEmbedded = variant === 'embedded';
  const [name, setName] = useState('');
  const [cron, setCron] = useState('0 9 * * *');
  const [timezone, setTimezone] = useState(defaultTimezone());
  const [prompt, setPrompt] = useState('');
  const [delivery, setDelivery] = useState('background');
  const [deliverySessionId, setDeliverySessionId] = useState(null);
  const [outputFile, setOutputFile] = useState('');
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [emailRecipients, setEmailRecipients] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailSendOnError, setEmailSendOnError] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const noticeTimerRef = useRef(null);

  const { data: schedules = [], isLoading } = useQuery({
    queryKey: ['workspace-schedules', workspaceId],
    queryFn: async () => {
      const { data } = await api.listSchedules(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!workspaceId) return;
    setTimezone(defaultTimezone());
  }, [workspaceId]);

  const scheduleNotice = (message) => {
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice(message);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 2500);
  };

  const resetForm = () => {
    setName('');
    setCron('0 9 * * *');
    setTimezone(defaultTimezone());
    setPrompt('');
    setDelivery('background');
    setDeliverySessionId(null);
    setOutputFile('');
    setEmailEnabled(false);
    setEmailRecipients('');
    setEmailSubject('');
    setEmailSendOnError(false);
    setEditingId(null);
    setError(null);
  };

  const createMutation = useMutation({
    mutationFn: (payload) => api.createSchedule(workspaceId, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-schedules', workspaceId] });
      scheduleNotice('Schedule saved');
      resetForm();
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to save schedule.';
      setError(detail);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ scheduleId, payload }) => api.updateSchedule(scheduleId, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-schedules', workspaceId] });
      scheduleNotice('Schedule updated');
      resetForm();
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to update schedule.';
      setError(detail);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (scheduleId) => api.deleteSchedule(scheduleId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-schedules', workspaceId] });
      scheduleNotice('Schedule deleted');
      if (editingId) {
        resetForm();
      }
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to delete schedule.';
      setError(detail);
    },
  });

  const runMutation = useMutation({
    mutationFn: (scheduleId) => api.runScheduleNow(scheduleId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-schedules', workspaceId] });
      scheduleNotice('Run dispatched');
    },
    onError: (err) => {
      const detail = err?.response?.data?.detail || 'Failed to run schedule.';
      setError(detail);
    },
  });

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Name is required.');
      return;
    }
    if (!cron.trim()) {
      setError('Cron cadence is required.');
      return;
    }
    if (!prompt.trim()) {
      setError('Prompt template is required.');
      return;
    }
    const targetSessionId = delivery === 'chat'
      ? (editingId ? deliverySessionId : currentSessionId)
      : null;

    if (delivery === 'chat' && !targetSessionId) {
      setError('Open a chat session before delivering into it.');
      return;
    }

    const metadata = {};
    const outputValue = outputFile.trim();
    if (outputValue) {
      metadata.output_file = outputValue;
    }

    if (emailEnabled) {
      const recipients = emailRecipients
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      if (!recipients.length) {
        setError('Email recipients are required.');
        return;
      }
      const emailConfig = { recipients };
      if (emailSubject.trim()) {
        emailConfig.subject = emailSubject.trim();
      }
      if (emailSendOnError) {
        emailConfig.send_on_error = true;
      }
      metadata.email = emailConfig;
    }
    metadata.delivery_mode = delivery === 'chat' ? 'chat' : 'background';

    const metadataPayload = Object.keys(metadata).length ? metadata : null;

    const payload = {
      name: name.trim(),
      cron: cron.trim(),
      timezone: timezone.trim() || 'UTC',
      prompt_template: prompt.trim(),
      enabled: true,
      workspace_session_id: targetSessionId,
      metadata: metadataPayload,
    };

    setError(null);
    if (editingId) {
      updateMutation.mutate({ scheduleId: editingId, payload });
      return;
    }
    createMutation.mutate(payload);
  };

  const handleEdit = (schedule) => {
    setEditingId(schedule.id);
    setName(schedule.name || '');
    setCron(schedule.cron || '');
    setTimezone(schedule.timezone || 'UTC');
    setPrompt(schedule.prompt_template || '');
    setDelivery(parseDeliveryMode(schedule));
    setDeliverySessionId(schedule.workspace_session_id || null);
    setOutputFile(parseOutputFile(schedule.metadata));
    const emailConfig = parseEmailConfig(schedule.metadata);
    setEmailEnabled(emailConfig.enabled);
    setEmailRecipients(emailConfig.recipients.join(', '));
    setEmailSubject(emailConfig.subject || '');
    setEmailSendOnError(emailConfig.sendOnError);
  };

  const handleToggle = (schedule) => {
    updateMutation.mutate({
      scheduleId: schedule.id,
      payload: { enabled: !schedule.enabled },
    });
  };

  const scheduleCards = useMemo(() => {
    if (!Array.isArray(schedules)) return [];
    return schedules;
  }, [schedules]);

  if (!workspaceId) {
    return null;
  }

  const header = isEmbedded ? (
    <div>
      <h3 className="text-sm font-semibold text-white/80">Schedules</h3>
      <p className="mt-1 text-xs text-white/40">
        Schedule repeatable work and deliver the results.
      </p>
    </div>
  ) : (
    <div className="border-b border-glass-border px-5 py-4">
      <h2 className="text-sm font-semibold text-white/90">Automations</h2>
      <p className="mt-1 text-sm text-white/60">
        Schedule repeatable work and deliver the results.
      </p>
    </div>
  );

  const content = (
    <div className={isEmbedded ? 'space-y-4' : 'space-y-4 px-5 py-4'}>
      <form className="space-y-4" onSubmit={handleSubmit}>
        <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-xs text-white/60">
          Railway runs cron jobs every 5 minutes minimum. Use `*/5 * * * *` or longer.
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <label className="text-sm font-medium text-white/60">
              Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Morning research"
              className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 focus:bg-white/[0.06] focus:outline-none"
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-white/60">
              Cadence (cron)
            </label>
            <input
              type="text"
              value={cron}
              onChange={(event) => setCron(event.target.value)}
              placeholder="0 9 * * *"
              className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 focus:bg-white/[0.06] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <label className="text-sm font-medium text-white/60">
              Timezone
            </label>
            <input
              type="text"
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              placeholder="UTC"
              className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 focus:bg-white/[0.06] focus:outline-none"
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-white/60">
              Delivery
            </label>
            <select
              value={delivery}
              onChange={(event) => setDelivery(event.target.value)}
              className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 focus:bg-white/[0.06] focus:outline-none"
            >
              {DELIVERY_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-white/40">
              {DELIVERY_OPTIONS.find((option) => option.id === delivery)?.description}
            </p>
            {delivery === 'chat' && currentSessionId ? (
              <button
                type="button"
                onClick={() => setDeliverySessionId(currentSessionId)}
                className="text-xs text-accent/80 transition hover:text-accent"
              >
                Use active chat
              </button>
            ) : null}
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium text-white/60">
            Prompt template
          </label>
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Summarize news and draft 3 tweet hooks."
            className="h-28 w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 focus:bg-white/[0.06] focus:outline-none"
          />
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium text-white/60">
            Output file (optional)
          </label>
          <input
            type="text"
            value={outputFile}
            onChange={(event) => setOutputFile(event.target.value)}
            placeholder="reports/twitter/daily.md"
            className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 focus:bg-white/[0.06] focus:outline-none"
          />
          <p className="text-xs text-white/40">
            Use a relative workspace path. The agent will write results there.
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-black/20 px-4 py-3">
          <div className="flex items-center justify-between">
            <label htmlFor="schedule-email-enabled" className="text-sm font-medium text-white/70">
              Send email report
            </label>
            <input
              id="schedule-email-enabled"
              type="checkbox"
              checked={emailEnabled}
              onChange={(event) => setEmailEnabled(event.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-black/30 text-accent focus:ring-0"
            />
          </div>
          <p className="mt-1 text-xs text-white/40">
            Email the latest results to a recipient list.
          </p>
          {emailEnabled ? (
            <div className="mt-3 space-y-3">
              <div className="space-y-2">
                <label className="text-sm font-medium text-white/60">
                  Recipients
                </label>
                <input
                  type="text"
                  value={emailRecipients}
                  onChange={(event) => setEmailRecipients(event.target.value)}
                  placeholder="ops@company.com, you@company.com"
                  className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 focus:bg-white/[0.06] focus:outline-none"
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-white/60">
                  Subject (optional)
                </label>
                <input
                  type="text"
                  value={emailSubject}
                  onChange={(event) => setEmailSubject(event.target.value)}
                  placeholder="Briefing {{schedule}} for {{workspace}}"
                  className="w-full rounded-xl glass-subtle px-3 py-2 text-sm text-white/90 placeholder:text-white/30 focus:bg-white/[0.06] focus:outline-none"
                />
                <p className="text-xs text-white/40">
                  Templates: {'{{workspace}}'}, {'{{schedule}}'}, {'{{status}}'}, {'{{date}}'}, {'{{timestamp}}'}.
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-white/60">
                <input
                  type="checkbox"
                  checked={emailSendOnError}
                  onChange={(event) => setEmailSendOnError(event.target.checked)}
                  className="h-3.5 w-3.5 rounded border-white/20 bg-black/30 text-accent focus:ring-0"
                />
                Send even if the run fails.
              </label>
            </div>
          ) : null}
        </div>

        {error ? <p className="text-xs text-rose-400">{error}</p> : null}
        {notice ? <p className="text-xs text-emerald-400">{notice}</p> : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={createMutation.isPending || updateMutation.isPending}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white shadow-accent-glow transition-colors hover:bg-accent/90 disabled:opacity-60"
          >
            {editingId ? 'Save changes' : 'Create schedule'}
          </button>
          {editingId ? (
            <button
              type="button"
              onClick={resetForm}
              className="rounded-lg px-4 py-2 text-sm font-medium text-white/60 transition-colors hover:bg-white/10"
            >
              Cancel
            </button>
          ) : null}
        </div>
      </form>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white/80">Active schedules</h3>
          <span className="text-xs text-white/40">{scheduleCards.length}</span>
        </div>

        {isLoading ? (
          <div className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-white/50">
            Loading schedules…
          </div>
        ) : scheduleCards.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-black/10 px-4 py-4 text-xs text-white/50">
            No schedules yet. Create one to start automating.
          </div>
        ) : (
          <div className="space-y-3">
            {scheduleCards.map((schedule) => {
              const output = parseOutputFile(schedule.metadata);
              const emailConfig = parseEmailConfig(schedule.metadata);
              const emailPreview = emailConfig.enabled
                ? formatRecipientPreview(emailConfig.recipients)
                : '';
              const deliveryMode = parseDeliveryMode(schedule);
              const deliveryLabel = deliveryMode === 'chat' ? 'Main conversation' : 'Background task';
              return (
                <div
                  key={schedule.id}
                  className="rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-xs text-white/70"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white/90">{schedule.name}</div>
                      <div className="text-xs text-white/40">{schedule.cron} · {schedule.timezone}</div>
                      <div className="mt-1 text-xs text-white/50">
                        Delivery: {deliveryLabel}{output ? ` + file` : ''}
                      </div>
                      {output ? (
                        <div className="text-xs text-white/40">File: {output}</div>
                      ) : null}
                      {emailConfig.enabled ? (
                        <div className="text-xs text-white/40">
                          Email: {emailPreview}{emailConfig.sendOnError ? ' (on error)' : ''}
                        </div>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => runMutation.mutate(schedule.id)}
                        className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-white/70 hover:bg-white/10"
                      >
                        Run now
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggle(schedule)}
                        className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-white/70 hover:bg-white/10"
                      >
                        {schedule.enabled ? 'Pause' : 'Resume'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEdit(schedule)}
                        className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-white/70 hover:bg-white/10"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMutation.mutate(schedule.id)}
                        className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-white/50">
                    <span>Last: {formatTimestamp(schedule.last_run_at)}</span>
                    <span>Next: {formatTimestamp(schedule.next_run_at)}</span>
                    <span>Status: {schedule.last_status || 'idle'}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  if (isEmbedded) {
    return (
      <div className="space-y-4">
        {header}
        {content}
      </div>
    );
  }

  return (
    <div className="rounded-2xl glass">
      {header}
      {content}
    </div>
  );
};

export default WorkspaceSchedulesPanel;
