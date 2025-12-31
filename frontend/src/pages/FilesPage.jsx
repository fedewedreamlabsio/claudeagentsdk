import { useNavigate, useParams } from 'react-router-dom';
import WorkspaceFilesPanel from '../components/workspace/WorkspaceFilesPanel.jsx';

const FilesPage = () => {
  const { workspaceId } = useParams();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-white/90 ambient-glow">
      <header className="sticky top-0 z-20 border-b border-glass-border glass px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <button
              type="button"
              onClick={() => navigate(`/workspace/${workspaceId || ''}`)}
              className="text-xs font-medium text-white/50 transition-colors hover:text-white/80"
            >
              Back to workspace
            </button>
            <h1 className="mt-2 text-base font-semibold text-white/90">Workspace files</h1>
            <p className="mt-1 text-xs text-white/40">
              Browse and download files saved in this workspace.
            </p>
          </div>
        </div>
      </header>

      <main className="flex flex-1 min-h-0 p-6">
        <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col rounded-2xl border border-glass-border glass p-5">
          <WorkspaceFilesPanel workspaceId={workspaceId} />
        </div>
      </main>
    </div>
  );
};

export default FilesPage;
