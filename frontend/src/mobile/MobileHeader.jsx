import { useMemo, useState, useCallback, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useClerk, useUser } from '@clerk/clerk-react';
import clsx from 'clsx';

import { api } from '../api/client.js';
import useSelectedWorkspaceStore from '../store/useSelectedWorkspaceStore.js';

const MobileHeader = () => {
  const { user } = useUser();
  const { signOut } = useClerk();
  const [showAccount, setShowAccount] = useState(false);
  const [sheetClosing, setSheetClosing] = useState(false);
  const sheetRef = useRef(null);
  const dragStartY = useRef(0);

  const selectedWorkspaceId = useSelectedWorkspaceStore((state) => state.selectedWorkspaceId);

  const userEmail = useMemo(() => {
    return (
      user?.primaryEmailAddress?.emailAddress ||
      user?.emailAddresses?.[0]?.emailAddress ||
      user?.username ||
      user?.id ||
      null
    );
  }, [user]);

  const { data: workspaces = [] } = useQuery({
    queryKey: ['workspaces'],
    queryFn: async () => {
      const { data } = await api.listWorkspaces();
      return data;
    },
  });

  const selectedWorkspaceName = useMemo(() => {
    if (!selectedWorkspaceId) return null;
    const match = workspaces.find((w) => String(w.id) === String(selectedWorkspaceId));
    return match?.name || null;
  }, [selectedWorkspaceId, workspaces]);

  const closeSheet = useCallback(() => {
    setSheetClosing(true);
    setTimeout(() => {
      setShowAccount(false);
      setSheetClosing(false);
    }, 250);
  }, []);

  // Simple drag-to-dismiss gesture
  const handleTouchStart = (e) => {
    dragStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e) => {
    const dragEndY = e.changedTouches[0].clientY;
    const dragDistance = dragEndY - dragStartY.current;
    // If dragged down more than 100px, close the sheet
    if (dragDistance > 100) {
      closeSheet();
    }
  };

  return (
    <header
      className="sticky top-0 z-30 border-b border-slate-800/30 bg-surface-overlay/95 backdrop-blur-xl tap-highlight"
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="mx-auto flex max-w-md items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-100">Claude Agent</div>
          <div className="truncate text-xs text-slate-500">
            {selectedWorkspaceName || (selectedWorkspaceId ? `Workspace ${selectedWorkspaceId}` : 'No workspace')}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowAccount(true)}
          className="touch-target flex items-center justify-center rounded-xl bg-slate-800/50 px-4 py-2.5 text-sm font-medium text-slate-200 btn-press"
        >
          <svg className="mr-2 h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
          </svg>
          Account
        </button>
      </div>

      {showAccount && (
        <div
          className={clsx('fixed inset-0 z-50', sheetClosing ? 'animate-fade-out' : 'animate-fade-in')}
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={closeSheet}
            aria-label="Close"
          />
          <div
            ref={sheetRef}
            className={clsx(
              'sheet-container absolute bottom-0 left-0 right-0 mx-auto w-full max-w-md rounded-t-3xl bg-slate-900 p-5 shadow-floating',
              sheetClosing ? 'animate-slide-down' : 'animate-slide-up-sheet'
            )}
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            {/* Sheet handle - drag indicator */}
            <div className="sheet-handle mb-5" />

            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-lg font-semibold text-slate-100">Account</div>
                {userEmail && <div className="mt-1 truncate text-sm text-slate-400">{userEmail}</div>}
              </div>
              <button
                type="button"
                onClick={closeSheet}
                className="touch-target flex h-10 w-10 items-center justify-center rounded-full bg-slate-800/60 text-slate-400 btn-press"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="mt-6 space-y-3">
              <div className="rounded-xl bg-slate-800/30 p-4 text-sm text-slate-400">
                <div className="flex items-start gap-3">
                  <svg className="mt-0.5 h-5 w-5 flex-shrink-0 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                  <span>Configure plugins, MCP, uploads, and API keys on desktop.</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => signOut()}
                className="touch-target w-full rounded-xl bg-rose-500/10 px-4 py-4 text-sm font-medium text-rose-300 btn-press"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};

export default MobileHeader;
