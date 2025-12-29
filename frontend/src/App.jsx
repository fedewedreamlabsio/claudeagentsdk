import { Route, Routes, Navigate, useLocation, useParams } from 'react-router-dom';
import { RedirectToSignIn, SignedIn, SignedOut } from '@clerk/clerk-react';

import WorkspacePage from './pages/WorkspacePageNew.jsx';
import FilesPage from './pages/FilesPage.jsx';
import MobileShell from './mobile/MobileShell.jsx';
import MobileChatScreen from './mobile/MobileChatScreen.jsx';
import MobileWorkspacesScreen from './mobile/MobileWorkspacesScreen.jsx';
import MobileRouteBridge from './mobile/MobileRouteBridge.jsx';
import useSelectedWorkspaceStore from './store/useSelectedWorkspaceStore.js';

const RequireAuth = ({ children }) => {
  const location = useLocation();
  const redirectToRoot = location.pathname === '/m' || location.pathname.startsWith('/m/');
  const signInProps = redirectToRoot ? { redirectUrl: '/' } : {};

  return (
    <>
      <SignedIn>{children}</SignedIn>
      <SignedOut>
        <RedirectToSignIn {...signInProps} />
      </SignedOut>
    </>
  );
};

const WorkspaceParamBridge = ({ children }) => {
  const { workspaceId } = useParams();
  const setSelectedWorkspaceId = useSelectedWorkspaceStore((state) => state.setSelectedWorkspaceId);

  const destination = workspaceId
    ? `/m/chat?workspaceId=${encodeURIComponent(workspaceId)}`
    : '/m/chat';

  return (
    <MobileRouteBridge to={destination} onMobile={() => workspaceId && setSelectedWorkspaceId(workspaceId)}>
      {children}
    </MobileRouteBridge>
  );
};

const App = () => (
  <Routes>
    <Route
      path="/m"
      element={
        <RequireAuth>
          <MobileShell />
        </RequireAuth>
      }
    >
      <Route index element={<Navigate to="chat" replace />} />
      <Route path="chat" element={<MobileChatScreen />} />
      <Route path="workspaces" element={<MobileWorkspacesScreen />} />
    </Route>

    <Route
      path="/"
      element={
        <MobileRouteBridge to="/m/chat">
          <RequireAuth>
            <WorkspacePage />
          </RequireAuth>
        </MobileRouteBridge>
      }
    />
    <Route
      path="/workspace/:workspaceId"
      element={
        <WorkspaceParamBridge>
          <RequireAuth>
            <WorkspacePage />
          </RequireAuth>
        </WorkspaceParamBridge>
      }
    />
    <Route
      path="/workspace/:workspaceId/files"
      element={
        <WorkspaceParamBridge>
          <RequireAuth>
            <FilesPage />
          </RequireAuth>
        </WorkspaceParamBridge>
      }
    />
    <Route
      path="*"
      element={
        <MobileRouteBridge to="/m/chat">
          <RequireAuth>
            <WorkspacePage />
          </RequireAuth>
        </MobileRouteBridge>
      }
    />
  </Routes>
);

export default App;
