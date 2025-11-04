import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { api } from '../api/client.js';
import useAuthStore from '../store/useAuthStore.js';

const AuthPage = () => {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ email: '', password: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const location = useLocation();

  const setToken = useAuthStore((state) => state.setToken);
  const setUser = useAuthStore((state) => state.setUser);
  const setHydrated = useAuthStore((state) => state.setHydrated);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);

    try {
      const email = form.email.trim().toLowerCase();
      const password = form.password.trim();

      if (!email || !password) {
        setError('Email and password are required.');
        setLoading(false);
        return;
      }

      if (mode === 'register') {
        await api.register({ email, password });
      }

      const {
        data: { access_token: token },
      } = await api.login({ email, password });

      setToken(token);
      const { data: user } = await api.me();
      setUser(user);
      setHydrated(true);

      const destination = location.state?.from?.pathname || '/';
      navigate(destination, { replace: true });
    } catch (err) {
      const message = err?.response?.data?.detail || 'Authentication failed.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md space-y-8 rounded-2xl bg-slate-900/70 p-10 shadow-2xl backdrop-blur">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-sky-500/10 text-sky-400">
            <span className="text-xl font-bold">CA</span>
          </div>
          <h1 className="text-2xl font-semibold text-slate-100">Claude Agent Workspace</h1>
          <p className="text-sm text-slate-400">
            {mode === 'login' ? 'Sign in to continue collaborating with your workspace.' : 'Create an account to start building with Claude.'}
          </p>
        </div>

        <form className="space-y-6" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label className="text-sm font-medium text-slate-300" htmlFor="email">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={handleChange}
              className="w-full rounded-lg border border-slate-700 bg-slate-900/70 px-4 py-3 text-slate-100 outline-none transition focus:border-sky-400 focus:ring focus:ring-sky-400/20"
              placeholder="you@example.com"
              disabled={loading}
            />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium text-slate-300" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={form.password}
              onChange={handleChange}
              className="w-full rounded-lg border border-slate-700 bg-slate-900/70 px-4 py-3 text-slate-100 outline-none transition focus:border-sky-400 focus:ring focus:ring-sky-400/20"
              placeholder="••••••••"
              disabled={loading}
            />
          </div>

          {error && <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}

          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-3 font-medium text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-600"
            disabled={loading}
          >
            {loading ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <div className="flex items-center justify-center text-sm text-slate-400">
          {mode === 'login' ? (
            <span>
              Need an account?{' '}
              <Link to="#" className="font-medium text-sky-400 hover:text-sky-300" onClick={() => setMode('register')}>
                Create one
              </Link>
            </span>
          ) : (
            <span>
              Already have an account?{' '}
              <Link to="#" className="font-medium text-sky-400 hover:text-sky-300" onClick={() => setMode('login')}>
                Sign in
              </Link>
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export default AuthPage;
