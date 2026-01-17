import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';

const MobileComposer = ({ onSend, disabled, isProcessing, slashCommands = [] }) => {
  const [value, setValue] = useState('');
  const textareaRef = useRef(null);

  const suggestions = useMemo(() => {
    if (!value.startsWith('/')) return [];
    const token = value.split(/\s+/)[0];
    if (!token.startsWith('/')) return [];
    const unique = Array.from(new Set(slashCommands.filter(Boolean)));
    const filtered = token === '/'
      ? unique
      : unique.filter((command) => command.startsWith(token));
    return filtered.slice(0, 6);
  }, [slashCommands, value]);

  // Auto-resize textarea
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    // Reset height to auto to get the correct scrollHeight
    textarea.style.height = 'auto';
    // Set height based on content, with min and max (smaller for mobile)
    const newHeight = Math.min(Math.max(textarea.scrollHeight, 36), 100);
    textarea.style.height = `${newHeight}px`;
  }, [value]);

  const handleSubmit = () => {
    if (!value.trim() || disabled) return;
    const ok = onSend(value);
    if (ok) {
      setValue('');
    }
  };

  const handleKeyDown = (event) => {
    // On mobile, Enter should add a new line by default
    // Only submit on desktop with Cmd/Ctrl + Enter
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      handleSubmit();
    }
  };

  const handleSelectCommand = (command) => {
    setValue(`${command} `);
    textareaRef.current?.focus();
  };

  return (
    <div className="px-3 pb-2 pt-2 safe-area-bottom">
      {suggestions.length > 0 && (
        <div className="mb-2 rounded-2xl glass-subtle px-3 py-2 text-xs text-white/70">
          <div className="mb-1 text-[10px] text-white/40">Slash commands</div>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((command) => (
              <button
                key={command}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleSelectCommand(command)}
                className="rounded-full bg-white/10 px-2 py-1 text-[11px] text-white/80"
              >
                {command}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={clsx(
        'flex items-end gap-2 rounded-full glass-light pl-4 pr-1.5 py-1.5 transition-shadow duration-300',
        isProcessing && 'glow-pulse'
      )}>
        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Message"
          className={clsx(
            'flex-1 resize-none bg-transparent py-1.5 text-[15px] text-white/90',
            'placeholder:text-white/40',
            'focus:outline-none',
            disabled && 'opacity-50'
          )}
          style={{ minHeight: '24px', maxHeight: '100px' }}
          disabled={disabled}
        />
        <button
          type="button"
          onClick={handleSubmit}
          disabled={disabled || !value.trim()}
          className={clsx(
            'flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full transition-all duration-200',
            value.trim() && !disabled
              ? 'bg-accent text-white shadow-accent-glow'
              : 'bg-white/10 text-white/40'
          )}
        >
          {isProcessing ? (
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
          ) : (
            <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M3.478 2.404a.75.75 0 0 0-.926.941l2.432 7.905H13.5a.75.75 0 0 1 0 1.5H4.984l-2.432 7.905a.75.75 0 0 0 .926.94 60.519 60.519 0 0 0 18.445-8.986.75.75 0 0 0 0-1.218A60.517 60.517 0 0 0 3.478 2.404Z" />
            </svg>
          )}
        </button>
      </div>
    </div>
  );
};

export default MobileComposer;
