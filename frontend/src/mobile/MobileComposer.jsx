import { useState, useRef, useEffect } from 'react';
import clsx from 'clsx';

const MobileComposer = ({ onSend, disabled, isProcessing }) => {
  const [value, setValue] = useState('');
  const textareaRef = useRef(null);

  // Auto-resize textarea
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    // Reset height to auto to get the correct scrollHeight
    textarea.style.height = 'auto';
    // Set height based on content, with min and max
    const newHeight = Math.min(Math.max(textarea.scrollHeight, 44), 120);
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

  return (
    <div className="rounded-2xl bg-slate-900/50 p-3 shadow-soft safe-area-bottom">
      <div className="flex items-end gap-2">
        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Message Claude…"
          className={clsx(
            'flex-1 resize-none rounded-xl border border-slate-700/50 bg-slate-800/50 px-4 py-3 text-sm text-slate-100',
            'placeholder:text-slate-500 transition-all',
            'focus:border-workspace-accent/50 focus:outline-none focus:bg-slate-800/70',
            disabled && 'opacity-50'
          )}
          style={{ minHeight: '44px', maxHeight: '120px' }}
          disabled={disabled}
        />
        <button
          type="button"
          onClick={handleSubmit}
          disabled={disabled || !value.trim()}
          className={clsx(
            'touch-target flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl transition-all btn-press',
            value.trim() && !disabled
              ? 'bg-workspace-accent text-white shadow-soft'
              : 'bg-slate-800/50 text-slate-500'
          )}
        >
          {isProcessing ? (
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-slate-500 border-t-white" />
          ) : (
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"
              />
            </svg>
          )}
        </button>
      </div>

      {/* Subtle hint for desktop users */}
      <div className="mt-2 hidden text-center text-xs text-slate-600 sm:block">
        ⌘/Ctrl + Enter to send
      </div>
    </div>
  );
};

export default MobileComposer;
