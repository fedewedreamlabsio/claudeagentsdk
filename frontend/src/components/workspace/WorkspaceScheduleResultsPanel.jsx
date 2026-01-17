const SCHEDULE_PREFIX = 'Schedule:';

const isScheduleSession = (session) => {
  const title = session?.title || '';
  return title.startsWith(SCHEDULE_PREFIX);
};

const stripPrefix = (title) => title.replace(/^Schedule:\s*/i, '').trim() || title;

const formatTimestamp = (value) => {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString([], { hour: '2-digit', minute: '2-digit' });
  } catch (error) {
    return '';
  }
};

const WorkspaceScheduleResultsPanel = ({
  sessions,
  activeSessionId,
  onSelectSession,
  onReturnToLive,
  variant = 'card',
}) => {
  const isEmbedded = variant === 'embedded';
  const scheduleSessions = Array.isArray(sessions)
    ? sessions.filter(isScheduleSession)
    : [];

  const activeSession = scheduleSessions.find((session) => session.id === activeSessionId) || null;

  const header = isEmbedded ? (
    <div>
      <h3 className="text-sm font-semibold text-white/80">Results Inbox</h3>
      <p className="mt-1 text-xs text-white/40">
        Scheduled work lands here as separate work units.
      </p>
    </div>
  ) : (
    <div className="border-b border-glass-border px-5 py-4">
      <h2 className="text-sm font-semibold text-white/90">Results Inbox</h2>
      <p className="mt-1 text-sm text-white/60">
        Scheduled work lands here as separate work units.
      </p>
    </div>
  );

  const content = (
    <div className={isEmbedded ? 'space-y-3' : 'space-y-3 px-5 py-4'}>
      {scheduleSessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 bg-black/10 px-4 py-4 text-xs text-white/50">
          No scheduled results yet.
        </div>
      ) : (
        <div className="space-y-2">
          {scheduleSessions.slice(0, 6).map((session) => {
            const isActive = session.id === activeSessionId;
            return (
              <button
                key={session.id}
                type="button"
                onClick={() => onSelectSession(session.id)}
                className={`w-full rounded-xl border px-3 py-2 text-left text-xs transition ${
                  isActive
                    ? 'border-accent/60 bg-accent/10 text-white'
                    : 'border-white/10 bg-black/20 text-white/70 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">
                    {stripPrefix(session.title)}
                  </span>
                  <span className="text-[11px] text-white/40">
                    {formatTimestamp(session.updated_at)}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-white/40">
                  Status: {session.status}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {activeSession ? (
        <button
          type="button"
          onClick={onReturnToLive}
          className="mt-2 w-full rounded-lg border border-white/10 px-3 py-2 text-xs text-white/70 transition hover:bg-white/10"
        >
          Back to live chat
        </button>
      ) : null}
    </div>
  );

  if (isEmbedded) {
    return (
      <div className="space-y-3">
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

export default WorkspaceScheduleResultsPanel;
