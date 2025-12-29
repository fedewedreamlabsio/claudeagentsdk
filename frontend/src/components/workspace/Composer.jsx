import { useState } from 'react';

const Composer = ({ onSend, disabled }) => {
  const [value, setValue] = useState('');

  const handleSubmit = () => {
    if (!value.trim()) return;
    const ok = onSend(value);
    if (ok) {
      setValue('');
    }
  };

  return (
    <div className="rounded-xl bg-slate-900/50 p-4 shadow-soft">
      <textarea
        rows={3}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            handleSubmit();
          }
        }}
        placeholder="Ask Claude to explore the repository, run tools, or craft a plan…"
        className="w-full resize-none rounded-lg border border-slate-700/50 bg-slate-800/50 px-4 py-3 text-sm text-slate-100 outline-none transition-colors placeholder:text-slate-500 focus:border-workspace-accent/50 focus:bg-slate-800/70"
        disabled={disabled}
      />
      <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
        <span>Press ⌘/Ctrl + Enter to send</span>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={disabled || !value.trim()}
          className="rounded-lg bg-workspace-accent px-4 py-2 text-sm font-medium text-white shadow-soft transition-all hover:bg-workspace-accent/90 hover:shadow-elevated disabled:cursor-not-allowed disabled:bg-slate-700 disabled:shadow-none"
        >
          Send
        </button>
      </div>
    </div>
  );
};

export default Composer;
