import { useEffect, useRef } from 'react';
import clsx from 'clsx';

const MessageBubble = ({ message }) => {
  const isUser = message.role === 'user';
  const isAssistant = message.role === 'assistant';
  const isSystem = message.role === 'system';

  const bubbleClasses = clsx('max-w-[75%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-md transition', {
    'ml-auto bg-sky-500 text-white': isUser,
    'mr-auto bg-slate-800/80 text-slate-100': isAssistant && !message.streaming,
    'mr-auto bg-sky-500/10 text-sky-100 border border-sky-400/40 animate-pulse': isAssistant && message.streaming,
    'mx-auto bg-amber-500/10 text-amber-200 border border-amber-500/30 text-xs': isSystem,
  });

  return (
    <div className={clsx('flex w-full items-start', {
      'justify-end': isUser,
      'justify-start': isAssistant,
      'justify-center': isSystem,
    })}
    >
      <div className={bubbleClasses}>
        <pre className="whitespace-pre-wrap font-sans text-sm">{message.content}</pre>
        {message.streaming && <div className="mt-2 text-xs uppercase tracking-[0.3em] text-sky-300">Streaming…</div>}
      </div>
    </div>
  );
};

const ChatPanel = ({ messages }) => {
  const containerRef = useRef(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-800 bg-slate-900/60">
      <div className="flex items-center justify-between border-b border-slate-800 px-6 py-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">Conversation</h2>
          <p className="text-xs text-slate-500">Live stream of your collaboration with Claude</p>
        </div>
      </div>
      <div ref={containerRef} className="scrollbar-thin flex-1 space-y-4 overflow-y-auto px-6 py-6">
        {messages.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-dashed border-slate-700 bg-slate-900/60 px-6 py-10 text-center text-sm text-slate-400">
            Start a new turn to see Claude craft plans, run tools, and stream responses in real time.
          </div>
        ) : (
          messages.map((message) => <MessageBubble key={message.id} message={message} />)
        )}
      </div>
    </div>
  );
};

export default ChatPanel;
