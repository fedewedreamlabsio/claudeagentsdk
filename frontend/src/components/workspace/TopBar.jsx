import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { api } from '../../api/client.js';

const STATUS_COLORS = {
  connected: 'bg-emerald-400',
  streaming: 'bg-accent glow-pulse',
  loading: 'bg-amber-400 animate-pulse',
  connecting: 'bg-amber-400 animate-pulse',
  disconnected: 'bg-slate-500',
  error: 'bg-rose-500',
};

const prettyStatus = (status) => {
  switch (status) {
    case 'streaming':
      return 'Generating';
    case 'connected':
      return 'Online';
    case 'connecting':
      return 'Connecting';
    case 'loading':
      return 'Preparing';
    case 'error':
      return 'Error';
    case 'disconnected':
      return 'Reconnecting';
    default:
      return 'Idle';
  }
};

const parseDownloadFilename = (contentDisposition, fallback) => {
  if (!contentDisposition) return fallback;

  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch (_error) {
      return utf8Match[1];
    }
  }

  const basicMatch = contentDisposition.match(/filename="?([^"]+)"?/i);
  return basicMatch?.[1] || fallback;
};

const triggerBrowserDownload = (blob, filename) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
};

const TopBar = ({
  connectionStatus,
  totalCostUsd,
  userEmail,
  onLogout,
  godMode = false,
  onToggleGodMode,
  workspaceId = null,
}) => {
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState(null);
  const exportTimerRef = useRef(null);

  const flashExportStatus = useCallback((type, message) => {
    if (exportTimerRef.current) {
      window.clearTimeout(exportTimerRef.current);
    }

    setExportStatus({ type, message });
    exportTimerRef.current = window.setTimeout(() => {
      setExportStatus(null);
      exportTimerRef.current = null;
    }, 2500);
  }, []);

  useEffect(() => {
    return () => {
      if (exportTimerRef.current) {
        window.clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  const handleExportWorkspace = useCallback(async () => {
    if (!workspaceId || isExporting) return;

    setIsExporting(true);
    setExportStatus(null);

    try {
      const response = await api.downloadWorkspaceSnapshot(workspaceId, { includeHidden: true });
      const filename = parseDownloadFilename(
        response.headers?.['content-disposition'],
        `workspace-${workspaceId}.zip`
      );
      triggerBrowserDownload(response.data, filename);
      flashExportStatus('success', 'ZIP ready');
    } catch (error) {
      console.error('Failed to export workspace ZIP:', error);
      const message =
        error?.response?.status === 413
          ? 'ZIP too large'
          : 'Export failed';
      flashExportStatus('error', message);
    } finally {
      setIsExporting(false);
    }
  }, [flashExportStatus, isExporting, workspaceId]);

  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-6 border-b border-glass-border glass px-6 py-4">
      <div>
        <h1 className="text-base font-semibold text-white/90">Claude Agent Workspace</h1>
        <p className="text-sm text-white/50">Agentic environment with live tooling</p>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 rounded-xl glass-subtle px-3 py-2 text-sm text-white/80">
          <span
            aria-hidden="true"
            className={clsx('h-2 w-2 rounded-full', STATUS_COLORS[connectionStatus] || STATUS_COLORS.connected)}
          />
          <span className="font-medium">{prettyStatus(connectionStatus)}</span>
        </div>

        <div className="flex items-center gap-2 rounded-xl glass-subtle px-3 py-2 text-sm">
          <span className="text-white/50">Cost</span>
          <span className="font-medium text-accent">${totalCostUsd.toFixed(4)}</span>
        </div>

        <div className="flex items-center gap-2">
          {exportStatus && (
            <span
              className={clsx(
                'text-xs font-medium',
                exportStatus.type === 'error' ? 'text-rose-300' : 'text-emerald-300'
              )}
            >
              {exportStatus.message}
            </span>
          )}
          <button
            type="button"
            onClick={handleExportWorkspace}
            disabled={!workspaceId || isExporting}
            className={clsx(
              'rounded-xl px-3 py-2 text-sm font-medium transition-all',
              workspaceId && !isExporting
                ? 'bg-accent text-white shadow-accent-glow hover:bg-accent/90'
                : 'glass-subtle text-white/35'
            )}
          >
            {isExporting ? 'Exporting...' : 'Export ZIP'}
          </button>
        </div>

        {onToggleGodMode && (
          <button
            type="button"
            onClick={onToggleGodMode}
            className={clsx(
              'hidden items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-all lg:inline-flex',
              godMode
                ? 'bg-accent text-white shadow-accent-glow'
                : 'glass-subtle text-white/70 hover:bg-white/10 hover:text-white/90'
            )}
          >
            <span className="h-2 w-2 rounded-full bg-white/80" />
            God Mode
          </button>
        )}

        {userEmail && (
          <div className="flex items-center gap-3">
            <div className="flex flex-col text-right">
              <span className="text-sm font-medium text-white/90">{userEmail}</span>
              <span className="text-xs text-white/50">Authenticated</span>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="rounded-xl glass-subtle px-3 py-2 text-sm font-medium text-white/70 transition-colors hover:bg-rose-500/20 hover:text-rose-300"
            >
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

export default TopBar;
