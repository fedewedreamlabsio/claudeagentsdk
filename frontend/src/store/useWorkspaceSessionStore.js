import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

const storage = typeof window !== 'undefined' ? window.localStorage : undefined;

const useWorkspaceSessionStore = create(
  persist(
    (set, get) => ({
      sessionMap: {},
      hydrated: false,
      getSessionId: (workspaceId) => get().sessionMap[workspaceId] || null,
      setSessionId: (workspaceId, sessionId) => {
        set((state) => ({
          sessionMap: {
            ...state.sessionMap,
            [workspaceId]: sessionId,
          },
        }));
      },
      clearSessionId: (workspaceId) => {
        set((state) => {
          const next = { ...state.sessionMap };
          delete next[workspaceId];
          return { sessionMap: next };
        });
      },
      setHydrated: () => set({ hydrated: true }),
      reset: () => set({ sessionMap: {}, hydrated: true }),
    }),
    {
      name: 'workspace-session-map',
      version: 1,
      storage: storage ? createJSONStorage(() => storage) : undefined,
      partialize: (state) => ({ sessionMap: state.sessionMap }),
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error('Failed to rehydrate workspace session store', error);
        }
        state?.setHydrated?.();
      },
    },
  ),
);

export default useWorkspaceSessionStore;
