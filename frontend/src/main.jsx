import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { ClerkProvider, useAuth } from '@clerk/clerk-react';

import App from './App.jsx';
import './index.css';
import { configureClientAuth } from './api/client.js';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
if (!PUBLISHABLE_KEY) {
  throw new Error('Missing Clerk Publishable Key');
}

const ClerkAuthBridge = ({ children }) => {
  const { getToken, isLoaded, isSignedIn } = useAuth();

  // Configure axios auth before rendering the app so initial React Query
  // requests don't race the useEffect.
  configureClientAuth(() => {
    if (!isLoaded || !isSignedIn) {
      return null;
    }
    return getToken();
  });

  if (!isLoaded) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-950 text-slate-300">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400" />
          <span className="text-sm uppercase tracking-wide text-slate-400">Connecting account…</span>
        </div>
      </div>
    );
  }

  return children;
};

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ClerkProvider publishableKey={PUBLISHABLE_KEY} afterSignOutUrl="/">
      <ClerkAuthBridge>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </ClerkAuthBridge>
    </ClerkProvider>
  </React.StrictMode>,
);
