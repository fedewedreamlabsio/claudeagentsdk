import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';

const MobileShell = () => {
  useEffect(() => {
    document.documentElement.classList.add('mobile-app');

    // Use visualViewport.height directly - this IS the visible area on iOS
    const viewport = window.visualViewport;

    const updateHeight = () => {
      const height = viewport?.height ?? window.innerHeight;
      const offsetTop = viewport?.offsetTop ?? 0;
      document.documentElement.style.setProperty('--vh', `${height}px`);
      document.documentElement.style.setProperty('--vv-offset-top', `${Math.max(offsetTop, 0)}px`);
    };

    updateHeight();

    viewport?.addEventListener('resize', updateHeight);
    viewport?.addEventListener('scroll', updateHeight);
    window.addEventListener('resize', updateHeight);
    window.addEventListener('focusin', updateHeight);
    window.addEventListener('focusout', updateHeight);

    return () => {
      document.documentElement.classList.remove('mobile-app');
      viewport?.removeEventListener('resize', updateHeight);
      viewport?.removeEventListener('scroll', updateHeight);
      window.removeEventListener('resize', updateHeight);
      window.removeEventListener('focusin', updateHeight);
      window.removeEventListener('focusout', updateHeight);
      document.documentElement.style.removeProperty('--vh');
      document.documentElement.style.removeProperty('--vv-offset-top');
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
