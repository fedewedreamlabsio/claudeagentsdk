import { useCallback, useMemo, useRef, useState } from 'react';
import { useClerk, useUser } from '@clerk/clerk-react';
import clsx from 'clsx';

const MobileAccountSheet = ({ open, onClose }) => {
  const { user } = useUser();
  const { signOut } = useClerk();
  const [sheetClosing, setSheetClosing] = useState(false);
  const dragStartY = useRef(0);

  const userEmail = useMemo(() => {
    return (
      user?.primaryEmailAddress?.emailAddress ||
      user?.emailAddresses?.[0]?.emailAddress ||
      user?.username ||
      user?.id ||
      null
    );
  }, [user]);

  const closeSheet = useCallback(() => {
    if (sheetClosing) return;
    setSheetClosing(true);
    setTimeout(() => {
      setSheetClosing(false);
      onClose?.();
    }, 250);
  }, [onClose, sheetClosing]);

  const handleTouchStart = (e) => {
    dragStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e) => {
    const dragEndY = e.changedTouches[0].clientY;
    const dragDistance = dragEndY - dragStartY.current;
    if (dragDistance > 100) {
      closeSheet();
    }
  };

  if (!open) return null;

  return (
    <div
      className={clsx('fixed inset-0 z-50', sheetClosing ? 'animate-fade-out' : 'animate-fade-in')}
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        className="absolute inset-0 bg-black/50 backdrop-blur-md"
        onClick={closeSheet}
        aria-label="Close account panel"
      />
      <div
        data-scrollable
        className={clsx(
          'sheet-container scroll-native absolute bottom-0 left-0 right-0 mx-auto w-full max-h-[85dvh] overflow-y-auto rounded-t-3xl glass-gradient p-5',
          sheetClosing ? 'animate-slide-down' : 'animate-slide-up-sheet'
        )}
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div className="sheet-handle mb-5" />

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-lg font-semibold text-white">Account</div>
            {userEmail && <div className="mt-1 truncate text-sm text-white/50">{userEmail}</div>}
          </div>
          <button
            type="button"
            onClick={closeSheet}
            className="flex h-10 w-10 items-center justify-center rounded-full glass-subtle text-white/60 active:bg-white/10 transition-colors"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="mt-6 space-y-3">
          <div className="rounded-2xl glass-subtle p-4 text-sm text-white/60">
            <div className="flex items-start gap-3">
              <svg className="mt-0.5 h-5 w-5 flex-shrink-0 text-white/40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              <span>Configure plugins, MCP, uploads, and API keys on desktop.</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => signOut()}
            className="w-full rounded-2xl bg-rose-500/15 border border-rose-500/20 px-4 py-4 text-sm font-medium text-rose-300 active:bg-rose-500/25 transition-colors"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
};

export default MobileAccountSheet;
