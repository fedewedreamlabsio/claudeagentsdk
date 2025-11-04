import clsx from 'clsx';
import { Highlight } from 'prism-react-renderer';

const FilePreview = ({ path, content, isLoading }) => {
  const language = (() => {
    if (!path) return 'markup';
    if (path.endsWith('.py')) return 'python';
    if (path.endsWith('.js') || path.endsWith('.jsx')) return 'javascript';
    if (path.endsWith('.ts') || path.endsWith('.tsx')) return 'typescript';
    if (path.endsWith('.json')) return 'json';
    if (path.endsWith('.md')) return 'markdown';
    if (path.endsWith('.css')) return 'css';
    if (path.endsWith('.html')) return 'markup';
    return 'markup';
  })();

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60">
      <div className="border-b border-slate-800 px-5 py-3">
        <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">File preview</h2>
        <p className="mt-1 truncate text-xs text-slate-500">{path || 'Select a file to inspect its contents'}</p>
      </div>
      <div className="scrollbar-thin max-h-[40vh] overflow-y-auto">
        {isLoading ? (
          <div className="flex h-48 items-center justify-center text-sm text-slate-500">Loading content…</div>
        ) : content ? (
          <Highlight code={content} language={language}>
            {({ className, style, tokens, getLineProps, getTokenProps }) => (
              <pre className={clsx(className, 'm-0 whitespace-pre-wrap p-4 text-xs')} style={style}>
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
        ) : (
          <div className="p-5 text-sm text-slate-500">Pick a file from the tree to inspect its latest contents.</div>
        )}
      </div>
    </div>
  );
};

export default FilePreview;
