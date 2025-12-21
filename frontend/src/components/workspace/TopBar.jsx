import clsx from 'clsx';

const STATUS_COLORS = {
  connected: 'bg-emerald-400',
  streaming: 'bg-sky-400',
  loading: 'bg-amber-400',
  connecting: 'bg-amber-400',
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

const TopBar = ({ connectionStatus, totalCostUsd, userEmail, onLogout }) => (
  <header className="sticky top-0 z-30 flex items-center justify-between gap-6 border-b border-slate-800 bg-slate-900/80 px-6 py-4 backdrop-blur">
    <div>
      <h1 className="text-lg font-semibold text-slate-100">Claude Agent Workspace</h1>
      <p className="text-sm text-slate-400">Agentic environment with live tooling feedback</p>
    </div>

    <div className="flex items-center gap-6">
      <div className="flex items-center gap-2 rounded-full bg-slate-800/70 px-3 py-1.5 text-sm text-slate-300">
        <span
          aria-hidden="true"
          className={clsx('h-2 w-2 rounded-full', STATUS_COLORS[connectionStatus] || STATUS_COLORS.connected)}
        />
        <span>{prettyStatus(connectionStatus)}</span>
      </div>

      <div className="flex items-center gap-2 rounded-full bg-slate-800/70 px-3 py-1.5 text-sm text-slate-300">
        <span className="text-slate-400">Total cost</span>
        <span className="font-semibold text-sky-300">${totalCostUsd.toFixed(4)}</span>
      </div>

      {userEmail && (
        <div className="flex items-center gap-3">
          <div className="flex flex-col text-right">
            <span className="text-sm font-medium text-slate-200">{userEmail}</span>
            <span className="text-xs text-slate-500">Authenticated</span>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-rose-500 hover:text-rose-300"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  </header>
);

export default TopBar;
