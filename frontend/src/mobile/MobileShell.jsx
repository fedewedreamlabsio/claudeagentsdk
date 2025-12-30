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
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const updateViewportVars = () => {
      const appHeight = window.innerHeight;
      document.documentElement.style.setProperty('--app-height', `${appHeight}px`);

      if (!viewport) {
        document.documentElement.style.setProperty('--keyboard-offset', '0px');
        document.documentElement.style.setProperty('--keyboard-accessory', '0px');
        return;
      }

      const rawOffset = Math.max(0, appHeight - viewport.height - viewport.offsetTop);
      const keyboardOpen = rawOffset > 120;
      const offset = keyboardOpen ? rawOffset : 0;
      // iOS keyboard accessory bar (predictive text) is ~44px in both Safari and standalone PWA
      const accessory = isIOS && keyboardOpen ? 44 : 0;

      document.documentElement.style.setProperty('--keyboard-offset', `${offset}px`);
      document.documentElement.style.setProperty('--keyboard-accessory', `${accessory}px`);
    };
    const scheduleUpdate = () => window.requestAnimationFrame(updateViewportVars);

    updateViewportVars();
    const handleFocusOut = () => {
      scheduleUpdate();
      window.setTimeout(updateViewportVars, 120);
    };

    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('orientationchange', scheduleUpdate);
    viewport?.addEventListener('resize', scheduleUpdate);
    if (isStandalone) {
      viewport?.addEventListener('scroll', scheduleUpdate);
    }
    window.addEventListener('focusin', scheduleUpdate);
    window.addEventListener('focusout', handleFocusOut);

    return () => {
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('orientationchange', scheduleUpdate);
      viewport?.removeEventListener('resize', scheduleUpdate);
      if (isStandalone) {
        viewport?.removeEventListener('scroll', scheduleUpdate);
      }
      window.removeEventListener('focusin', scheduleUpdate);
      window.removeEventListener('focusout', handleFocusOut);
      document.documentElement.style.removeProperty('--keyboard-offset');
      document.documentElement.style.removeProperty('--keyboard-accessory');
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
