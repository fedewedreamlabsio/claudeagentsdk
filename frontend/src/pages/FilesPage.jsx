import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { Highlight, themes } from 'prism-react-renderer';
import { api } from '../api/client';

export default function FilesPage() {
  const { workspaceId } = useParams();
  const navigate = useNavigate();
  const [files, setFiles] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileContent, setFileContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [actionStatus, setActionStatus] = useState(null);
  const actionTimerRef = useRef(null);

  const loadFiles = useCallback(async () => {
    try {
      const response = await api.listWorkspaceFiles(workspaceId);
      setFiles(response.data);
    } catch (err) {
      console.error('Failed to load files:', err);
      setError('Failed to load files');
    }
  }, [workspaceId]);

  useEffect(() => {
    if (workspaceId) {
      loadFiles();
    }
  }, [workspaceId, loadFiles]);

  const handleFileClick = async (file) => {
    setSelectedFile(file);
    setLoading(true);
    setError(null);
    setActionStatus(null);

    try {
      const response = await api.getWorkspaceFileContent(workspaceId, file.id);
      setFileContent(response.data);
    } catch (err) {
      console.error('Failed to load file content:', err);
      setError(err.response?.data?.detail || 'Failed to load file content');
      setFileContent('');
    } finally {
      setLoading(false);
    }
  };

  const flashActionStatus = useCallback((type, message) => {
    if (actionTimerRef.current) {
      window.clearTimeout(actionTimerRef.current);
    }
    setActionStatus({ type, message });
    actionTimerRef.current = window.setTimeout(() => {
      setActionStatus(null);
      actionTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (actionTimerRef.current) {
        window.clearTimeout(actionTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    if (!selectedFile) return;
    try {
      await navigator.clipboard.writeText(fileContent);
      flashActionStatus('success', 'Copied');
    } catch (err) {
      console.error('Failed to copy file content:', err);
      flashActionStatus('error', 'Copy failed');
    }
  };

  const handleDownload = async () => {
    if (!selectedFile) return;
    try {
      const response = await api.downloadWorkspaceFile(workspaceId, selectedFile.id);
      const blob = response.data;
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = selectedFile.original_filename || selectedFile.filename || 'download';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to download file:', err);
      flashActionStatus('error', 'Download failed');
    }
  };

  const formatFileSize = (bytes) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const getFileExtension = (filename) => {
    const parts = filename.split('.');
    return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
  };

  const MarkdownCodeBlock = ({ children, className }) => {
    const language = className?.replace('language-', '') || 'text';
    const code = String(children).replace(/\n$/, '');

    return (
      <Highlight theme={themes.vsDark} code={code} language={language}>
        {({ className: highlightClassName, style, tokens, getLineProps, getTokenProps }) => (
          <pre
            className={`${highlightClassName} my-3 overflow-x-auto rounded-lg bg-slate-950/80 p-4 text-xs`}
            style={style}
          >
            {tokens.map((line, i) => (
              <div key={i} {...getLineProps({ line })}>
                {line.map((token, key) => (
                  <span key={key} {...getTokenProps({ token })} />
                ))}
              </div>
            ))}
          </pre>
        )}
      </Highlight>
    );
  };

  const renderFileContent = () => {
    if (!selectedFile) {
      return (
        <div className="flex items-center justify-center h-full text-gray-400">
          Select a file to view its contents
        </div>
      );
    }

    if (loading) {
      return (
        <div className="flex items-center justify-center h-full">
          <div className="text-gray-400">Loading...</div>
        </div>
      );
    }

    if (error) {
      return (
        <div className="flex items-center justify-center h-full">
          <div className="text-red-400">{error}</div>
        </div>
      );
    }

    const ext = getFileExtension(selectedFile.filename);

    // Render markdown files
    if (ext === 'md') {
      const markdownComponents = {
        code: ({ inline, className, children, ...props }) => {
          if (inline) {
            return (
              <code
                className="rounded bg-slate-950/60 px-1.5 py-0.5 text-[0.75rem] font-mono text-sky-300"
                {...props}
              >
                {children}
              </code>
            );
          }
          return <MarkdownCodeBlock className={className}>{children}</MarkdownCodeBlock>;
        },
        h1: ({ children }) => <h1 className="mb-3 text-2xl font-semibold text-slate-100">{children}</h1>,
        h2: ({ children }) => <h2 className="mb-2 text-xl font-semibold text-slate-100">{children}</h2>,
        h3: ({ children }) => <h3 className="mb-2 text-lg font-semibold text-slate-100">{children}</h3>,
        h4: ({ children }) => <h4 className="mb-2 text-base font-semibold text-slate-100">{children}</h4>,
        p: ({ children }) => <p className="mb-4 leading-relaxed text-slate-200 last:mb-0">{children}</p>,
        ul: ({ children }) => <ul className="mb-4 ml-5 list-disc space-y-2 text-slate-200">{children}</ul>,
        ol: ({ children }) => <ol className="mb-4 ml-5 list-decimal space-y-2 text-slate-200">{children}</ol>,
        li: ({ children }) => <li className="leading-relaxed text-slate-200">{children}</li>,
        blockquote: ({ children }) => (
          <blockquote className="mb-4 border-l-4 border-slate-700 pl-4 italic text-slate-300">{children}</blockquote>
        ),
        hr: () => <hr className="my-6 border-slate-800" />,
        a: ({ children, href }) => (
          <a
            href={href}
            className="font-medium text-sky-400 underline decoration-sky-500/60 underline-offset-2 hover:text-sky-300"
            target="_blank"
            rel="noopener noreferrer"
          >
            {children}
          </a>
        ),
        table: ({ children }) => (
          <div className="mb-6 overflow-x-auto rounded-lg border border-slate-800">
            <table className="min-w-full divide-y divide-slate-800 text-sm text-slate-200">{children}</table>
          </div>
        ),
        thead: ({ children }) => <thead className="bg-slate-900/80 text-slate-100">{children}</thead>,
        th: ({ children }) => (
          <th className="px-4 py-2 text-left font-semibold uppercase tracking-[0.08em] text-xs text-slate-300">
            {children}
          </th>
        ),
        tbody: ({ children }) => <tbody className="divide-y divide-slate-800">{children}</tbody>,
        td: ({ children }) => <td className="px-4 py-2 align-top text-slate-200">{children}</td>,
      };

      return (
        <div className="h-full overflow-auto bg-slate-900 scrollbar-thin">
          <div className="mx-auto max-w-5xl px-6 py-6">
            <ReactMarkdown components={markdownComponents}>{fileContent}</ReactMarkdown>
          </div>
        </div>
      );
    }

    // Render code files with syntax highlighting
    const codeLanguages = ['py', 'js', 'jsx', 'ts', 'tsx', 'json', 'html', 'css', 'yaml', 'yml', 'toml', 'sh', 'bash'];
    if (codeLanguages.includes(ext)) {
      return (
        <Highlight theme={themes.vsDark} code={fileContent} language={ext === 'py' ? 'python' : ext}>
          {({ className, style, tokens, getLineProps, getTokenProps }) => (
            <pre className={className} style={{ ...style, margin: 0, padding: '1.5rem', overflow: 'auto', height: '100%' }}>
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line })}>
                  <span className="inline-block w-12 text-right pr-4 text-gray-500 select-none">
                    {i + 1}
                  </span>
                  {line.map((token, key) => (
                    <span key={key} {...getTokenProps({ token })} />
                  ))}
                </div>
              ))}
            </pre>
          )}
        </Highlight>
      );
    }

    // Plain text fallback
    return (
      <pre className="p-6 text-sm text-gray-300 whitespace-pre-wrap font-mono overflow-auto h-full">
        {fileContent}
      </pre>
    );
  };

  const canCopy = Boolean(selectedFile && !loading && !error);
  const canDownload = Boolean(selectedFile);

  return (
    <div className="flex h-screen flex-col bg-gray-900">
      {/* Header */}
      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-gray-700 bg-gray-800/95 px-6 py-4 backdrop-blur">
        <div>
          <button
            onClick={() => navigate(`/workspace/${workspaceId}`)}
            className="text-blue-400 hover:text-blue-300 mb-2"
          >
            ← Back to Workspace
          </button>
          <h1 className="text-2xl font-bold text-white">Files</h1>
        </div>
        <div className="flex items-center gap-3 text-gray-400 text-sm">
          {selectedFile && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!canCopy}
                className="rounded-md bg-gray-700/60 px-3 py-1.5 text-xs font-medium text-gray-200 transition-colors hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Copy
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!canDownload}
                className="rounded-md bg-gray-700/60 px-3 py-1.5 text-xs font-medium text-gray-200 transition-colors hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Download
              </button>
              {actionStatus && (
                <span
                  className={actionStatus.type === 'error' ? 'text-red-400' : 'text-emerald-400'}
                >
                  {actionStatus.message}
                </span>
              )}
            </div>
          )}
          <span>
            {files.length} file{files.length !== 1 ? 's' : ''}
          </span>
        </div>
      </div>

      {/* Two-column layout */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: File List (25%) */}
        <div className="w-1/4 bg-gray-800 border-r border-gray-700 overflow-y-auto">
          {files.length === 0 ? (
            <div className="p-6 text-center text-gray-400">
              No files yet
            </div>
          ) : (
            <div className="divide-y divide-gray-700">
              {files.map((file) => (
                <button
                  key={file.id}
                  onClick={() => handleFileClick(file)}
                  className={`w-full text-left p-4 hover:bg-gray-700 transition-colors ${
                    selectedFile?.id === file.id ? 'bg-gray-700 border-l-4 border-blue-500' : ''
                  }`}
                >
                  <div className="font-medium text-white truncate" title={file.filename}>
                    {file.filename}
                  </div>
                  <div className="text-xs text-gray-400 mt-1 flex items-center gap-2">
                    <span>{formatFileSize(file.file_size)}</span>
                    <span>•</span>
                    <span>{formatDate(file.uploaded_at)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: File Content Viewer (75%) */}
        <div className="flex-1 bg-gray-900 overflow-auto">
          {renderFileContent()}
        </div>
      </div>
    </div>
  );
}
