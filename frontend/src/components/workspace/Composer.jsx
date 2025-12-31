import { useState } from 'react';

const Composer = ({ onSend, disabled, compact = false }) => {
  const [value, setValue] = useState('');

  const handleSubmit = () => {
    if (!value.trim()) return;
    const ok = onSend(value);
    if (ok) {
      setValue('');
    }
  };

  return (
    <div className={compact ? 'rounded-xl glass p-3' : 'rounded-2xl glass p-4'}>
      <textarea
        rows={compact ? 2 : 3}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            handleSubmit();
          }
        }}
        placeholder="Ask Claude to explore the repository, run tools, or craft a plan…"
        className={
          compact
            ? 'w-full resize-none rounded-xl glass-subtle px-3 py-2 text-xs text-white/90 outline-none transition-colors placeholder:text-white/40 focus:bg-white/[0.06] focus:border-white/15'
            : 'w-full resize-none rounded-xl glass-subtle px-4 py-3 text-sm text-white/90 outline-none transition-colors placeholder:text-white/40 focus:bg-white/[0.06] focus:border-white/15'
        }
        disabled={disabled}
      />
      <div className={compact ? 'mt-2 flex items-center justify-between text-[11px] text-white/50' : 'mt-3 flex items-center justify-between text-xs text-white/50'}>
        <span>Press Cmd/Ctrl + Enter to send</span>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={disabled || !value.trim()}
          className={
            compact
              ? 'rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white shadow-accent-glow transition-all hover:bg-accent/90 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40 disabled:shadow-none'
              : 'rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white shadow-accent-glow transition-all hover:bg-accent/90 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40 disabled:shadow-none'
          }
        >
          Send
        </button>
      </div>
    </div>
  );
};

export default Composer;
