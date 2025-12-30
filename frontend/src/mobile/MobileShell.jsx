import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';

const MobileShell = () => {
  useEffect(() => {
    document.documentElement.classList.add('mobile-app');

    // Use visualViewport.height directly - this IS the visible area on iOS
    const viewport = window.visualViewport;

    const updateHeight = () => {
      const height = viewport?.height ?? window.innerHeight;
      document.documentElement.style.setProperty('--vh', `${height}px`);
    };

    updateHeight();

    viewport?.addEventListener('resize', updateHeight);
    window.addEventListener('resize', updateHeight);

    return () => {
      document.documentElement.classList.remove('mobile-app');
      viewport?.removeEventListener('resize', updateHeight);
      window.removeEventListener('resize', updateHeight);
      document.documentElement.style.removeProperty('--vh');
    };
  }, []);

  return (
    <div className="mobile-shell flex flex-col bg-canvas text-white/90 no-overscroll ambient-glow">
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
};

export default MobileShell;
