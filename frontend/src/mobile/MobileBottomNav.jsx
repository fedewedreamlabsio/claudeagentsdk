import clsx from 'clsx';
import { useLocation, useNavigate } from 'react-router-dom';

const TABS = [
  {
    key: 'chat',
    label: 'Chat',
    path: '/m/chat',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="h-5 w-5" aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M8 10h8m-8 4h5m-7 7l4-4h10a2 2 0 002-2V7a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
        />
      </svg>
    ),
  },
  {
    key: 'workspaces',
    label: 'Workspaces',
    path: '/m/workspaces',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className="h-5 w-5" aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
        />
      </svg>
    ),
  },
];

const isActiveTab = (pathname, tabPath) => pathname === tabPath || pathname.startsWith(`${tabPath}/`);

const MobileBottomNav = () => {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <nav
      className="border-t border-slate-800 bg-slate-950/95 backdrop-blur supports-[backdrop-filter]:bg-slate-950/70"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-md items-stretch">
        {TABS.map((tab) => {
          const active = isActiveTab(location.pathname, tab.path);
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => navigate(tab.path)}
              className={clsx(
                'flex flex-1 flex-col items-center justify-center gap-1 px-3 py-2 text-xs transition',
                active ? 'text-sky-300' : 'text-slate-400 hover:text-slate-200',
              )}
              aria-current={active ? 'page' : undefined}
            >
              <span className={clsx('rounded-md p-1.5', active ? 'bg-sky-500/10' : 'bg-transparent')}>
                {tab.icon}
              </span>
              <span className="font-medium">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileBottomNav;
