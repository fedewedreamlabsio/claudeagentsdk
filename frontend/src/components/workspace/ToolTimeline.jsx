import clsx from 'clsx';

const STATUS_BADGES = {
  running: 'bg-amber-500/15 text-amber-300',
  completed: 'bg-emerald-500/15 text-emerald-300',
  error: 'bg-rose-500/15 text-rose-300',
};

const ToolTimeline = ({ events }) => (
  <div className="rounded-2xl glass">
    <div className="border-b border-glass-border px-5 py-4">
      <h2 className="text-sm font-medium text-white/80">Tool Activity</h2>
    </div>
    <div className="scrollbar-thin max-h-[45vh] space-y-2 overflow-y-auto px-4 py-4">
      {events.length === 0 ? (
        <p className="px-1 text-sm text-white/50">No tools have run in this session yet.</p>
      ) : (
        events
          .slice()
          .reverse()
          .map((event) => (
            <div key={event.id} className="rounded-xl glass-subtle p-3 transition-colors hover:bg-white/[0.06]">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-sm font-medium text-white/90">{event.toolName}</span>
                  <p className="text-xs text-white/40">{new Date(event.createdAt).toLocaleTimeString()}</p>
                </div>
                <span className={clsx('rounded-lg px-2 py-1 text-xs font-medium', STATUS_BADGES[event.status] || STATUS_BADGES.running)}>
                  {event.status}
                </span>
              </div>
              {event.input ? (
                <pre className="mt-3 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-black/20 px-3 py-2 font-mono text-xs text-white/60">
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
