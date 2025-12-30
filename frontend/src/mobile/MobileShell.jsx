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


  return (
    <div className="mobile-shell flex flex-col bg-surface-base text-slate-100 no-overscroll">
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
};

export default MobileShell;
