import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import ReactMarkdown from 'react-markdown';
import { Highlight, themes } from 'prism-react-renderer';
import { api } from '../../api/client.js';

const formatFileSize = (bytes) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatDate = (dateString) =>
  new Date(dateString).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const getFileExtension = (filename) => {
  const parts = filename.split('.');
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
};

const CodeBlock = ({ children, className }) => {
  const language = className?.replace('language-', '') || 'text';
  const code = String(children).replace(/\n$/, '');

  return (
    <Highlight theme={themes.vsDark} code={code} language={language}>
      {({ className: highlightClassName, style, tokens, getLineProps, getTokenProps }) => (
        <pre className={clsx(highlightClassName, 'my-3 overflow-x-auto rounded-lg p-4 text-xs')} style={style}>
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

const WorkspaceFilesPanel = ({ workspaceId, compact = false }) => {
  const [files, setFiles] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileContent, setFileContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [actionStatus, setActionStatus] = useState(null);
  const actionTimerRef = useRef(null);

  const loadFiles = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const response = await api.listWorkspaceFiles(workspaceId);
      setFiles(response.data);
    } catch (err) {
      console.error('Failed to load files:', err);
      setError('Failed to load files');
    }
  }, [workspaceId]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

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

  const renderFileContent = () => {
    if (!selectedFile) {
      return (
        <div className="flex h-full items-center justify-center text-sm text-white/40">
          Select a file to preview
        </div>
      );
    }

    if (loading) {
      return (
        <div className="flex h-full items-center justify-center text-sm text-white/40">
          Loading...
        </div>
      );
    }

    if (error) {
      return (
        <div className="flex h-full items-center justify-center text-sm text-rose-300">
          {error}
        </div>
      );
    }

    const ext = getFileExtension(selectedFile.filename);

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
        h1: ({ children }) => <h1 className="mb-3 text-xl font-semibold text-slate-100">{children}</h1>,
        h2: ({ children }) => <h2 className="mb-2 text-lg font-semibold text-slate-100">{children}</h2>,
        h3: ({ children }) => <h3 className="mb-2 text-base font-semibold text-slate-100">{children}</h3>,
        h4: ({ children }) => <h4 className="mb-2 text-sm font-semibold text-slate-100">{children}</h4>,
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
        <div className="h-full overflow-auto scrollbar-thin">
          <div className={compact ? 'px-4 py-4' : 'px-6 py-6'}>
            <ReactMarkdown components={markdownComponents}>{fileContent}</ReactMarkdown>
          </div>
        </div>
      );
    }

    const codeLanguages = ['py', 'js', 'jsx', 'ts', 'tsx', 'json', 'html', 'css', 'yaml', 'yml', 'toml', 'sh', 'bash'];
    if (codeLanguages.includes(ext)) {
      return (
        <Highlight theme={themes.vsDark} code={fileContent} language={ext === 'py' ? 'python' : ext}>
          {({ className, style, tokens, getLineProps, getTokenProps }) => (
            <pre className={className} style={{ ...style, margin: 0, padding: compact ? '1rem' : '1.5rem', overflow: 'auto', height: '100%' }}>
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line })}>
                  <span className="inline-block w-10 text-right pr-3 text-gray-500 select-none">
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

    return (
      <pre className="h-full whitespace-pre-wrap p-5 text-xs text-gray-300 overflow-auto font-mono">
        {fileContent}
      </pre>
    );
  };

  const canCopy = Boolean(selectedFile && !loading && !error);
  const canDownload = Boolean(selectedFile);

  return (
    <div className={clsx('flex min-h-0 flex-1 flex-col gap-3', compact ? 'text-xs' : 'text-sm')}>
      <div className="flex min-h-0 flex-1 gap-3">
        <div className={clsx('flex min-h-0 w-2/5 flex-col rounded-2xl border border-glass-border glass-subtle', compact ? 'p-2' : 'p-3')}>
          <div className="flex items-center justify-between">
            <div className="font-semibold text-white/80">Files</div>
            <div className="text-xs text-white/40">
              {files.length} file{files.length !== 1 ? 's' : ''}
            </div>
          </div>
          <div className="mt-2 flex-1 overflow-y-auto scrollbar-thin">
            {files.length === 0 ? (
              <div className="p-3 text-sm text-white/40">No files yet.</div>
            ) : (
              <div className="space-y-1">
                {files.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => handleFileClick(file)}
                    className={clsx(
                      'w-full rounded-xl px-3 py-2 text-left transition-colors',
                      selectedFile?.id === file.id
                        ? 'bg-accent/10 text-white'
                        : 'text-white/70 hover:bg-white/5'
                    )}
                  >
                    <div className="truncate text-xs font-medium">{file.filename}</div>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-white/40">
                      <span>{formatFileSize(file.file_size)}</span>
                      <span>·</span>
                      <span>{formatDate(file.uploaded_at)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-glass-border glass-subtle">
          <div className={clsx('flex items-center justify-between border-b border-white/10', compact ? 'px-3 py-2' : 'px-4 py-3')}>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white/80">
                {selectedFile ? selectedFile.filename : 'Preview'}
              </div>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-white/50">
              {actionStatus && (
                <span className={actionStatus.type === 'error' ? 'text-rose-300' : 'text-emerald-300'}>
                  {actionStatus.message}
                </span>
              )}
              <button
                type="button"
                onClick={handleCopy}
                disabled={!canCopy}
                className="rounded-lg bg-white/5 px-2.5 py-1 text-[11px] font-medium text-white/70 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Copy
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!canDownload}
                className="rounded-lg bg-white/5 px-2.5 py-1 text-[11px] font-medium text-white/70 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Download
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-0">{renderFileContent()}</div>
        </div>
      </div>
    </div>
  );
};

export default WorkspaceFilesPanel;
