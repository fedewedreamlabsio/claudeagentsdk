import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const LG_BREAKPOINT_MAX_WIDTH = 1023;

const getIsMobileViewport = () => {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(`(max-width: ${LG_BREAKPOINT_MAX_WIDTH}px)`).matches;
};

const MobileRouteBridge = ({ to, onMobile, children }) => {
  const navigate = useNavigate();
  const [isMobile, setIsMobile] = useState(getIsMobileViewport);

  const mql = useMemo(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return null;
    return window.matchMedia(`(max-width: ${LG_BREAKPOINT_MAX_WIDTH}px)`);
  }, []);

  useEffect(() => {
    if (!mql) return undefined;

    const handler = (event) => setIsMobile(event.matches);
    setIsMobile(mql.matches);

    if (mql.addEventListener) {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }

    mql.addListener(handler);
    return () => mql.removeListener(handler);
  }, [mql]);

  useEffect(() => {
    if (!isMobile) return;
    onMobile?.();
    navigate(to, { replace: true });
  }, [isMobile, navigate, onMobile, to]);

  if (isMobile) {
    return null;
  }

  return children;
};

export default MobileRouteBridge;
