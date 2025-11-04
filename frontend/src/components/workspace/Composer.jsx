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
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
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
        className="w-full resize-none rounded-xl border border-slate-700 bg-slate-900/60 px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-sky-400 focus:ring focus:ring-sky-400/20"
        disabled={disabled}
      />
      <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
        <span>Press Ctrl ⌃ / ⌘ + Enter to send</span>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={disabled || !value.trim()}
          className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-700"
        >
          Send
        </button>
      </div>
    </div>
  );
};

export default Composer;
