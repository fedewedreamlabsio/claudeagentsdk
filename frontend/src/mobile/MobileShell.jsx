import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';

import MobileBottomNav from './MobileBottomNav.jsx';

const MobileShell = () => {
  // Lock viewport to prevent wiggle/bounce on mobile
  useEffect(() => {
    // Add mobile-app class to html element for CSS viewport locking
    document.documentElement.classList.add('mobile-app');

    // Prevent pull-to-refresh on mobile browsers
    const preventPullToRefresh = (e) => {
      if (e.touches.length > 1) return;
      const editable = e.target.closest('input, textarea, [contenteditable="true"]');
      if (editable) return;
      const scrollable = e.target.closest('.scroll-native, [data-scrollable]');
      if (!scrollable) {
        if (window.scrollY === 0 && e.touches[0].clientY > 0) {
          e.preventDefault();
        }
      }
    };

    document.addEventListener('touchmove', preventPullToRefresh, { passive: false });

    return () => {
      document.documentElement.classList.remove('mobile-app');
      document.removeEventListener('touchmove', preventPullToRefresh);
    };
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;

    const updateKeyboardOffset = () => {
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      document.documentElement.style.setProperty('--keyboard-offset', `${offset}px`);
    };

    updateKeyboardOffset();
    viewport.addEventListener('resize', updateKeyboardOffset);
    viewport.addEventListener('scroll', updateKeyboardOffset);

    return () => {
      viewport.removeEventListener('resize', updateKeyboardOffset);
      viewport.removeEventListener('scroll', updateKeyboardOffset);
      document.documentElement.style.removeProperty('--keyboard-offset');
    };
  }, []);

  return (
    <div className="flex h-[100dvh] flex-col bg-surface-base text-slate-100 no-overscroll">
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Outlet />
      </main>
      <MobileBottomNav />
    </div>
  );
};

export default MobileShell;
