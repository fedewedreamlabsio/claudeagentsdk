import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';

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
    const updateViewportVars = () => {
      const appHeight = window.innerHeight;
      document.documentElement.style.setProperty('--app-height', `${appHeight}px`);

      if (!viewport) {
        document.documentElement.style.setProperty('--keyboard-offset', '0px');
        return;
      }

      const offset = Math.max(0, appHeight - viewport.height - viewport.offsetTop);
      document.documentElement.style.setProperty('--keyboard-offset', `${offset}px`);
    };

    updateViewportVars();
    window.addEventListener('resize', updateViewportVars);
    viewport?.addEventListener('resize', updateViewportVars);
    viewport?.addEventListener('scroll', updateViewportVars);

    return () => {
      window.removeEventListener('resize', updateViewportVars);
      viewport?.removeEventListener('resize', updateViewportVars);
      viewport?.removeEventListener('scroll', updateViewportVars);
      document.documentElement.style.removeProperty('--keyboard-offset');
      document.documentElement.style.removeProperty('--app-height');
    };
  }, []);

  return (
    <div className="mobile-shell flex flex-col bg-surface-base text-slate-100 no-overscroll">
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
};

export default MobileShell;
