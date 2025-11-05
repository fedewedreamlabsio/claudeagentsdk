import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { api } from './api/client.js';
import useAuthStore from './store/useAuthStore.js';
import AuthPage from './pages/AuthPage.jsx';
import WorkspacePage from './pages/WorkspacePageNew.jsx';
import FilesPage from './pages/FilesPage.jsx';

const FullscreenLoader = ({ message = 'Loading workspace…' }) => (
  <div className="flex h-screen w-full items-center justify-center bg-slate-950 text-slate-300">
    <div className="flex flex-col items-center gap-3">
      <div className="h-10 w-10 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400" />
      <span className="text-sm uppercase tracking-wide text-slate-400">{message}</span>
    </div>
  </div>
);

const useAuthBootstrap = () => {
  const token = useAuthStore((state) => state.token);
  const hydrated = useAuthStore((state) => state.hydrated);
  const setHydrated = useAuthStore((state) => state.setHydrated);
  const setUser = useAuthStore((state) => state.setUser);
  const logout = useAuthStore((state) => state.logout);
  const [loading, setLoading] = useState(!hydrated);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      if (!token) {
        setUser(null);
        setHydrated(true);
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        const { data } = await api.me();
        if (!cancelled) {
          setUser(data);
        }
      } catch (error) {
        console.error('Auth bootstrap failed', error);
        if (!cancelled) {
          logout();
        }
      } finally {
        if (!cancelled) {
          setHydrated(true);
          setLoading(false);
        }
      }
    };

    bootstrap();

    return () => {
      cancelled = true;
    };
  }, [token, setUser, logout, setHydrated]);

  return { loading, ready: !loading && hydrated };
};

const ProtectedRoute = ({ children, ready }) => {
  const token = useAuthStore((state) => state.token);
  const location = useLocation();

  if (!ready) {
    return <FullscreenLoader />;
  }

  if (!token) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
};

const App = () => {
  const { loading, ready } = useAuthBootstrap();
  const token = useAuthStore((state) => state.token);

  if (loading) {
    return <FullscreenLoader />;
  }

  return (
    <Routes>
      <Route path="/login" element={token ? <Navigate to="/" replace /> : <AuthPage />} />
      <Route
        path="/"
        element={
          <ProtectedRoute ready={ready}>
            <WorkspacePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/workspace/:workspaceId"
        element={
          <ProtectedRoute ready={ready}>
            <WorkspacePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/workspace/:workspaceId/files"
        element={
          <ProtectedRoute ready={ready}>
            <FilesPage />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};

export default App;
