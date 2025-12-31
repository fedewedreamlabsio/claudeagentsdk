import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';

const MobileShell = () => {
  useEffect(() => {
    document.documentElement.classList.add('mobile-app');

    // Prefer window.innerHeight until the keyboard is open, then use visualViewport.height.
    const viewport = window.visualViewport;
    const resetPageScroll = () => {
      if (window.scrollY === 0) return;
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    };

    const updateHeight = () => {
      const windowHeight = window.innerHeight;
      const viewportHeight = viewport?.height ?? windowHeight;
      const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        window.navigator.standalone === true;
      const keyboardActive = windowHeight - viewportHeight > 80;
      const height = isStandalone
        ? viewportHeight
        : keyboardActive
          ? viewportHeight
          : windowHeight;
      document.documentElement.style.setProperty('--vh', `${height}px`);
      resetPageScroll();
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
