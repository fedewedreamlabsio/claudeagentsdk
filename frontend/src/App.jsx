import { Route, Routes } from 'react-router-dom';
import { RedirectToSignIn, SignedIn, SignedOut } from '@clerk/clerk-react';

import WorkspacePage from './pages/WorkspacePageNew.jsx';
import FilesPage from './pages/FilesPage.jsx';

const RequireAuth = ({ children }) => (
  <>
    <SignedIn>{children}</SignedIn>
    <SignedOut>
      <RedirectToSignIn />
    </SignedOut>
  </>
);

const App = () => (
  <Routes>
    <Route
      path="/"
      element={
        <RequireAuth>
          <WorkspacePage />
        </RequireAuth>
      }
    />
    <Route
      path="/workspace/:workspaceId"
      element={
        <RequireAuth>
          <WorkspacePage />
        </RequireAuth>
      }
    />
    <Route
      path="/workspace/:workspaceId/files"
      element={
        <RequireAuth>
          <FilesPage />
        </RequireAuth>
      }
    />
    <Route
      path="*"
      element={
        <RequireAuth>
          <WorkspacePage />
        </RequireAuth>
      }
    />
  </Routes>
);

export default App;
