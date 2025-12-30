import { useState, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client.js';

const FileUpload = ({ workspaceId }) => {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef(null);
  const queryClient = useQueryClient();

  const { data: files = [], isLoading } = useQuery({
    queryKey: ['workspace-files', workspaceId],
    queryFn: async () => {
      const { data } = await api.listWorkspaceFiles(workspaceId);
      return data;
    },
    enabled: Boolean(workspaceId),
  });

  const uploadMutation = useMutation({
    mutationFn: (file) => api.uploadFile(workspaceId, file),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-files', workspaceId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (fileId) => api.deleteFile(workspaceId, fileId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-files', workspaceId] });
    },
  });

  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const droppedFiles = Array.from(e.dataTransfer.files);
    droppedFiles.forEach((file) => {
      uploadMutation.mutate(file);
    });
  };

  const handleFileSelect = (e) => {
    const selectedFiles = Array.from(e.target.files);
    selectedFiles.forEach((file) => {
      uploadMutation.mutate(file);
    });
    e.target.value = '';
  };

  const formatFileSize = (bytes) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
  };

  if (!workspaceId) {
    return (
      <div className="rounded-lg bg-slate-800/30 p-4">
        <p className="text-sm text-slate-500">Select a workspace to manage files</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        className={`rounded-lg border-2 border-dashed p-5 text-center transition-all ${
          isDragging
            ? 'border-workspace-accent bg-workspace-accent/10'
            : 'border-slate-700/50 bg-slate-800/30 hover:border-slate-600'
        }`}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleFileSelect}
          className="hidden"
        />
        <div className="flex flex-col items-center gap-2">
          <svg
            className="h-8 w-8 text-slate-500"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
            />
          </svg>
          <p className="text-sm text-slate-400">
            Drop files or{' '}
            <button
              onClick={() => fileInputRef.current?.click()}
              className="font-medium text-workspace-accent hover:text-workspace-accent/80"
            >
              browse
            </button>
          </p>
          {uploadMutation.isPending && (
            <p className="text-xs text-workspace-accent">Uploading…</p>
          )}
        </div>
      </div>

      <div className="rounded-lg bg-slate-800/30">
        <div className="border-b border-slate-800/50 px-4 py-3">
          <h3 className="text-sm font-medium text-slate-300">
            Files ({files.length})
          </h3>
        </div>
        <div className="scrollbar-thin max-h-60 overflow-y-auto">
          {isLoading ? (
            <div className="p-4 text-sm text-slate-500">Loading files…</div>
          ) : files.length === 0 ? (
            <div className="p-4 text-sm text-slate-500">No files uploaded yet</div>
          ) : (
            <div className="divide-y divide-slate-800/50">
              {files.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center justify-between px-4 py-3 transition-colors hover:bg-slate-800/40"
                >
                  <div className="flex-1 overflow-hidden">
                    <div className="truncate text-sm font-medium text-slate-300">
                      {file.original_filename}
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatFileSize(file.file_size)} •{' '}
                      {new Date(file.uploaded_at).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    onClick={() => deleteMutation.mutate(file.id)}
                    disabled={deleteMutation.isPending}
                    className="ml-3 rounded-md p-2 text-slate-500 transition-colors hover:bg-rose-500/10 hover:text-rose-400 disabled:opacity-50"
                    title="Delete file"
                  >
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                      />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default FileUpload;
