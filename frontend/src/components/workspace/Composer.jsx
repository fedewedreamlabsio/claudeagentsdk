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
    <div className="rounded-2xl glass p-4">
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
        className="w-full resize-none rounded-xl glass-subtle px-4 py-3 text-sm text-white/90 outline-none transition-colors placeholder:text-white/40 focus:bg-white/[0.06] focus:border-white/15"
        disabled={disabled}
      />
      <div className="mt-3 flex items-center justify-between text-xs text-white/50">
        <span>Press ⌘/Ctrl + Enter to send</span>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={disabled || !value.trim()}
          className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white shadow-accent-glow transition-all hover:bg-accent/90 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40 disabled:shadow-none"
        >
          Send
        </button>
      </div>
    </div>
  );
};

export default Composer;
