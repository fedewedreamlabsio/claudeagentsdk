import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';

import MobileBottomNav from './MobileBottomNav.jsx';
import MobileHeader from './MobileHeader.jsx';

const MobileShell = () => {
  // Prevent overscroll/bounce on iOS
  useEffect(() => {
    document.body.style.overscrollBehavior = 'none';
    document.documentElement.style.overscrollBehavior = 'none';

    // Prevent pull-to-refresh on mobile browsers
    const preventPullToRefresh = (e) => {
      if (e.touches.length > 1) return;
      const scrollable = e.target.closest('.scroll-native, [data-scrollable]');
      if (!scrollable) {
        if (window.scrollY === 0 && e.touches[0].clientY > 0) {
          e.preventDefault();
        }
      }
    };

    document.addEventListener('touchmove', preventPullToRefresh, { passive: false });

    return () => {
      document.body.style.overscrollBehavior = '';
      document.documentElement.style.overscrollBehavior = '';
      document.removeEventListener('touchmove', preventPullToRefresh);
    };
  }, []);

  return (
    <div className="flex h-[100dvh] flex-col bg-surface-base text-slate-100 no-overscroll no-select">
      <MobileHeader />
      <main className="flex min-h-0 flex-1 overflow-hidden">
        <Outlet />
      </main>
      <MobileBottomNav />
    </div>
  );
};

export default MobileShell;
