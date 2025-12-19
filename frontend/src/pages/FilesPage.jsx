import { useEffect, useState } from 'react';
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

  useEffect(() => {
    loadFiles();
  }, [workspaceId]);

  const loadFiles = async () => {
    try {
      const response = await api.listWorkspaceFiles(workspaceId);
      setFiles(response.data);
    } catch (err) {
      console.error('Failed to load files:', err);
      setError('Failed to load files');
    }
  };

  const handleFileClick = async (file) => {
    setSelectedFile(file);
    setLoading(true);
    setError(null);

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
      return (
        <div className="h-full overflow-auto bg-slate-900">
          <div className="prose prose-invert prose-sm max-w-none p-6">
            <ReactMarkdown
              components={{
                code: ({ inline, className, children, ...props }) => {
                  if (inline) {
                    return (
                      <code
                        className="rounded bg-slate-950/60 px-1.5 py-0.5 text-[0.7rem] font-mono text-sky-300"
                        {...props}
                      >
                        {children}
                      </code>
                    );
                  }
                  return <MarkdownCodeBlock className={className}>{children}</MarkdownCodeBlock>;
                },
              }}
            >
              {fileContent}
            </ReactMarkdown>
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

  return (
    <div className="h-screen flex flex-col bg-gray-900">
      {/* Header */}
      <div className="bg-gray-800 border-b border-gray-700 px-6 py-4 flex items-center justify-between">
        <div>
          <button
            onClick={() => navigate(`/workspace/${workspaceId}`)}
            className="text-blue-400 hover:text-blue-300 mb-2"
          >
            ← Back to Workspace
          </button>
          <h1 className="text-2xl font-bold text-white">Files</h1>
        </div>
        <div className="text-gray-400 text-sm">
          {files.length} file{files.length !== 1 ? 's' : ''}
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
