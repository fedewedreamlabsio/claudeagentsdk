import { useState } from 'react';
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
          strokeWidth={1.5}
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
          strokeWidth={1.5}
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
  const [tappedKey, setTappedKey] = useState(null);

  const handleTap = (tab) => {
    setTappedKey(tab.key);
    navigate(tab.path);
    // Reset after animation
    setTimeout(() => setTappedKey(null), 300);
  };

  return (
    <nav
      className="border-t border-slate-800/30 bg-surface-overlay/95 backdrop-blur-xl tap-highlight"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-md items-stretch">
        {TABS.map((tab) => {
          const active = isActiveTab(location.pathname, tab.path);
          const justTapped = tappedKey === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleTap(tab)}
              className={clsx(
                'touch-target relative flex flex-1 flex-col items-center justify-center gap-0.5 px-2 py-2 text-[11px] tap-highlight',
                active ? 'text-workspace-accent' : 'text-slate-500',
              )}
              aria-current={active ? 'page' : undefined}
            >
              {/* Active indicator pill */}
              {active && (
                <span className="absolute top-0.5 h-0.5 w-6 rounded-full bg-workspace-accent animate-scale-in" />
              )}
              <span
                className={clsx(
                  'rounded-lg p-1.5 transition-all duration-200',
                  active ? 'bg-workspace-accent/15 text-workspace-accent' : 'bg-transparent',
                  justTapped && 'animate-bounce-sm',
                )}
              >
                {tab.icon}
              </span>
              <span className={clsx('font-medium', active && 'text-workspace-accent')}>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileBottomNav;
