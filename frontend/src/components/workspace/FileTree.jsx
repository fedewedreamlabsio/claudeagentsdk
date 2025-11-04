import { useMemo, useState } from 'react';
import { ChevronRightIcon, DocumentTextIcon, FolderIcon } from '@heroicons/react/24/solid';
import clsx from 'clsx';

const TreeNode = ({ node, depth, expanded, toggleNode, onSelectFile, selectedPath }) => {
  const isDir = node.is_dir;
  const path = node.path || '';
  const isExpanded = expanded.has(path);
  const padding = 8 + depth * 12;

  return (
    <div key={path}>
      <button
        type="button"
        onClick={() => {
          if (isDir) {
            toggleNode(path);
          } else {
            onSelectFile(path);
          }
        }}
        className={clsx(
          'group flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left transition',
          isDir
            ? 'text-slate-300 hover:bg-slate-800/60'
            : selectedPath === path
              ? 'bg-sky-500/10 text-sky-200'
              : 'text-slate-300 hover:bg-slate-800/60',
        )}
        style={{ paddingLeft: padding }}
      >
        {isDir ? (
          <ChevronRightIcon
            className={clsx('h-4 w-4 text-slate-500 transition-transform', isExpanded && 'rotate-90 text-slate-300')}
          />
        ) : (
          <DocumentTextIcon className="h-4 w-4 text-slate-500" />
        )}
        {isDir ? (
          <FolderIcon className={clsx('h-4 w-4', isExpanded ? 'text-sky-400' : 'text-slate-500')} />
        ) : null}
        <span className="truncate text-sm">{node.name || 'root'}</span>
      </button>

      {isDir && isExpanded && node.children?.length ? (
        <div className="space-y-0.5">
          {node.children.map((child) => (
            <TreeNode
              key={child.path || child.name}
              node={child}
              depth={depth + 1}
              expanded={expanded}
              toggleNode={toggleNode}
              onSelectFile={onSelectFile}
              selectedPath={selectedPath}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};

const FileTree = ({ tree, onSelectFile, selectedPath }) => {
  const [expanded, setExpanded] = useState(() => new Set(['']));

  const toggleNode = (path) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const rootNode = useMemo(() => tree, [tree]);

  if (!rootNode) {
    return (
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-400">
        File tree unavailable.
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <TreeNode
        node={rootNode}
        depth={0}
        expanded={expanded}
        toggleNode={toggleNode}
        onSelectFile={onSelectFile}
        selectedPath={selectedPath}
      />
    </div>
  );
};

export default FileTree;
