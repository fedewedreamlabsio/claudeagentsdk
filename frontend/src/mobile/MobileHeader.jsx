import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useClerk, useUser } from '@clerk/clerk-react';

import { api } from '../api/client.js';
import useSelectedWorkspaceStore from '../store/useSelectedWorkspaceStore.js';

const MobileHeader = () => {
  const { user } = useUser();
  const { signOut } = useClerk();
  const [showAccount, setShowAccount] = useState(false);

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

  return (
    <header
      className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur supports-[backdrop-filter]:bg-slate-950/70"
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className="mx-auto flex max-w-md items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-100">Claude Agent Workspace</div>
          <div className="truncate text-xs text-slate-400">
            {selectedWorkspaceName || (selectedWorkspaceId ? `Workspace ${selectedWorkspaceId}` : 'No workspace selected')}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowAccount(true)}
          className="rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-2 text-xs font-semibold text-slate-200"
        >
          Account
        </button>
      </div>

      {showAccount ? (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true">
          <button
            type="button"
            className="absolute inset-0 bg-black/60"
            onClick={() => setShowAccount(false)}
            aria-label="Close"
          />
          <div
            className="absolute bottom-0 left-0 right-0 mx-auto w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-950 p-4"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 16px)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-100">Account</div>
                {userEmail ? <div className="truncate text-xs text-slate-400">{userEmail}</div> : null}
              </div>
              <button
                type="button"
                onClick={() => setShowAccount(false)}
                className="rounded-md border border-slate-800 px-2 py-1 text-xs text-slate-300"
              >
                Done
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-xs text-slate-400">
                Setup is desktop-only (plugins, MCP, uploads, and API key configuration).
              </div>

              <button
                type="button"
                onClick={() => signOut()}
                className="w-full rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-200"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </header>
  );
};

export default MobileHeader;
