import clsx from 'clsx';

const STATUS_COLORS = {
  connected: 'bg-emerald-400',
  streaming: 'bg-accent glow-pulse',
  loading: 'bg-amber-400 animate-pulse',
  connecting: 'bg-amber-400 animate-pulse',
  disconnected: 'bg-slate-500',
  error: 'bg-rose-500',
};

const prettyStatus = (status) => {
  switch (status) {
    case 'streaming':
      return 'Generating';
    case 'connected':
      return 'Online';
    case 'connecting':
      return 'Connecting';
    case 'loading':
      return 'Preparing';
    case 'error':
      return 'Error';
    case 'disconnected':
      return 'Reconnecting';
    default:
      return 'Idle';
  }
};

const TopBar = ({
  connectionStatus,
  totalCostUsd,
  userEmail,
  onLogout,
  godMode = false,
  onToggleGodMode,
}) => (
  <header className="sticky top-0 z-30 flex items-center justify-between gap-6 border-b border-glass-border glass px-6 py-4">
    <div>
      <h1 className="text-base font-semibold text-white/90">Claude Agent Workspace</h1>
      <p className="text-sm text-white/50">Agentic environment with live tooling</p>
    </div>

    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 rounded-xl glass-subtle px-3 py-2 text-sm text-white/80">
        <span
          aria-hidden="true"
          className={clsx('h-2 w-2 rounded-full', STATUS_COLORS[connectionStatus] || STATUS_COLORS.connected)}
        />
        <span className="font-medium">{prettyStatus(connectionStatus)}</span>
      </div>

      <div className="flex items-center gap-2 rounded-xl glass-subtle px-3 py-2 text-sm">
        <span className="text-white/50">Cost</span>
        <span className="font-medium text-accent">${totalCostUsd.toFixed(4)}</span>
      </div>

      {onToggleGodMode && (
        <button
          type="button"
          onClick={onToggleGodMode}
          className={clsx(
            'hidden items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-all lg:inline-flex',
            godMode
              ? 'bg-accent text-white shadow-accent-glow'
              : 'glass-subtle text-white/70 hover:bg-white/10 hover:text-white/90'
          )}
        >
          <span className="h-2 w-2 rounded-full bg-white/80" />
          God Mode
        </button>
      )}

      {userEmail && (
        <div className="flex items-center gap-3">
          <div className="flex flex-col text-right">
            <span className="text-sm font-medium text-white/90">{userEmail}</span>
            <span className="text-xs text-white/50">Authenticated</span>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-xl glass-subtle px-3 py-2 text-sm font-medium text-white/70 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  </header>
);

export default TopBar;
