import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

const storage = typeof window !== 'undefined' ? window.localStorage : undefined;

const useSelectedWorkspaceStore = create(
  persist(
    (set) => ({
      selectedWorkspaceId: null,
      setSelectedWorkspaceId: (workspaceId) => set({ selectedWorkspaceId: workspaceId || null }),
      clearSelectedWorkspaceId: () => set({ selectedWorkspaceId: null }),
    }),
    {
      name: 'selected-workspace',
      version: 1,
      storage: storage ? createJSONStorage(() => storage) : undefined,
      partialize: (state) => ({ selectedWorkspaceId: state.selectedWorkspaceId }),
    },
  ),
);

export default useSelectedWorkspaceStore;
