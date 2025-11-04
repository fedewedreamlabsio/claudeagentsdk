import clsx from 'clsx';

const formatTimestamp = (value) => {
  try {
    return new Date(value).toLocaleString([], { hour: '2-digit', minute: '2-digit' });
  } catch (error) {
    return '';
  }
};

const SessionSidebar = ({
  sessions,
  selectedSessionId,
  onSelect,
  onCreate,
  isCreating,
  isLoading,
}) => (
  <aside className="flex h-full w-72 flex-col border-r border-slate-800 bg-slate-900/60">
    <div className="flex items-center justify-between px-4 pb-3 pt-4">
      <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">Sessions</h2>
      <button
        type="button"
        onClick={onCreate}
        disabled={isCreating}
        className="rounded-md bg-sky-500 px-2 py-1 text-xs font-medium text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-700"
      >
        {isCreating ? 'Creating…' : 'New'}
      </button>
    </div>

    <div className="flex-1 overflow-y-auto px-3 pb-3">
      {isLoading ? (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">Loading…</div>
      ) : sessions.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-700 bg-slate-900/60 p-4 text-center text-sm text-slate-400">
          No sessions yet. Create one to get started.
        </div>
      ) : (
        <nav className="space-y-1">
          {sessions.map((session) => {
            const isActive = session.id === selectedSessionId;
            return (
              <button
                key={session.id}
                type="button"
                onClick={() => onSelect(session.id)}
                className={clsx(
                  'w-full rounded-xl border border-transparent px-3 py-2 text-left transition',
                  isActive
                    ? 'border-sky-500/60 bg-sky-500/10 text-sky-100'
                    : 'bg-transparent text-slate-300 hover:border-slate-700 hover:bg-slate-800/60',
                )}
              >
                <div className="flex items-center justify-between text-sm font-medium">
                  <span className="truncate">{session.title}</span>
                  <span className="text-xs text-slate-500">{formatTimestamp(session.updated_at)}</span>
                </div>
                <p className="text-xs text-slate-500">{session.status}</p>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  </aside>
);

export default SessionSidebar;
