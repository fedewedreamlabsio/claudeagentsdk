import { useMemo, useState } from 'react';

const Composer = ({ onSend, disabled, compact = false, slashCommands = [] }) => {
  const [value, setValue] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const suggestions = useMemo(() => {
    if (!value.startsWith('/')) return [];
    const token = value.split(/\s+/)[0];
    if (!token.startsWith('/')) return [];
    const unique = Array.from(new Set(slashCommands.filter(Boolean)));
    const filtered = token === '/'
      ? unique
      : unique.filter((command) => command.startsWith(token));
    return filtered.slice(0, 8);
  }, [slashCommands, value]);

  const handleSelectCommand = (command) => {
    setValue(`${command} `);
    setActiveIndex(0);
  };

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
          if (suggestions.length) {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActiveIndex((prev) => (prev + 1) % suggestions.length);
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
            }
            if (event.key === 'Tab') {
              event.preventDefault();
              handleSelectCommand(suggestions[activeIndex]);
            }
          }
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
      {suggestions.length > 0 && (
        <div className={compact ? 'mt-2 rounded-xl border border-white/10 bg-black/30 p-2 text-xs' : 'mt-3 rounded-xl border border-white/10 bg-black/30 p-2 text-xs'}>
          <div className="mb-2 text-[11px] text-white/40">Slash commands</div>
          <ul className="space-y-1">
            {suggestions.map((command, index) => (
              <li key={command}>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleSelectCommand(command)}
                  className={
                    index === activeIndex
                      ? 'w-full rounded-lg bg-white/10 px-2 py-1 text-left text-white/90'
                      : 'w-full rounded-lg px-2 py-1 text-left text-white/70 hover:bg-white/5'
                  }
                >
                  {command}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default Composer;
