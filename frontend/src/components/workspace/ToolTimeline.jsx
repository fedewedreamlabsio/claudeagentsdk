import clsx from 'clsx';

const STATUS_BADGES = {
  running: 'bg-amber-500/10 text-amber-200 border border-amber-400/40',
  completed: 'bg-emerald-500/10 text-emerald-200 border border-emerald-400/40',
  error: 'bg-rose-500/10 text-rose-200 border border-rose-400/40',
};

const ToolTimeline = ({ events }) => (
  <div className="rounded-2xl border border-slate-800 bg-slate-900/60">
    <div className="border-b border-slate-800 px-5 py-3">
      <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">Tool activity</h2>
    </div>
    <div className="scrollbar-thin max-h-[45vh] space-y-3 overflow-y-auto px-5 py-4">
      {events.length === 0 ? (
        <p className="text-sm text-slate-500">No tools have run in this session yet.</p>
      ) : (
        events
          .slice()
          .reverse()
          .map((event) => (
            <div key={event.id} className="rounded-xl border border-slate-800 bg-slate-900/80 p-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-sm font-semibold text-slate-200">{event.toolName}</span>
                  <p className="text-xs text-slate-500">{new Date(event.createdAt).toLocaleTimeString()}</p>
                </div>
                <span className={clsx('rounded-full px-2 py-1 text-xs font-medium', STATUS_BADGES[event.status] || STATUS_BADGES.running)}>
                  {event.status}
                </span>
              </div>
              {event.input ? (
                <pre className="mt-3 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-950/60 px-3 py-2 text-xs text-slate-400">
                  {JSON.stringify(event.input, null, 2)}
                </pre>
              ) : null}
            </div>
          ))
      )}
    </div>
  </div>
);

export default ToolTimeline;
