import { create } from 'zustand';

const storageKey = 'claude-agent-token';

const getInitialToken = () => {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(storageKey);
};

const persistToken = (token) => {
  if (typeof window === 'undefined') return;
  if (token) {
    window.localStorage.setItem(storageKey, token);
  } else {
    window.localStorage.removeItem(storageKey);
  }
};

const useAuthStore = create((set) => ({
  token: getInitialToken(),
  user: null,
  hydrated: false,
  setToken: (token) => {
    persistToken(token);
    set({ token });
  },
  setUser: (user) => set({ user }),
  logout: () => {
    persistToken(null);
    set({ token: null, user: null });
  },
  setHydrated: (value) => set({ hydrated: value }),
}));

export default useAuthStore;
