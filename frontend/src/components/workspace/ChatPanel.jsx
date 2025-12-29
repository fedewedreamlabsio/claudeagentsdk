import { useEffect, useRef } from 'react';
import clsx from 'clsx';
import ReactMarkdown from 'react-markdown';
import { Highlight, themes } from 'prism-react-renderer';

const CodeBlock = ({ children, className }) => {
  const language = className?.replace('language-', '') || 'text';
  const code = String(children).replace(/\n$/, '');

  return (
    <Highlight theme={themes.vsDark} code={code} language={language}>
      {({ className, style, tokens, getLineProps, getTokenProps }) => (
        <pre
          className={clsx(className, 'my-3 overflow-x-auto rounded-lg p-4 text-xs')}
          style={style}
        >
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
  );
};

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

  const renderContent = () => {
    if (isAssistant) {
      return (
        <div className="prose prose-invert prose-sm max-w-none">
          <ReactMarkdown
            components={{
              code: ({ inline, className, children, ...props }) => {
                if (inline) {
                  return (
                    <code className="rounded bg-slate-950/60 px-1.5 py-0.5 text-xs font-mono text-sky-300" {...props}>
                      {children}
                    </code>
                  );
                }
                return <CodeBlock className={className}>{children}</CodeBlock>;
              },
              p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
              ul: ({ children }) => <ul className="mb-3 ml-4 list-disc space-y-1">{children}</ul>,
              ol: ({ children }) => <ol className="mb-3 ml-4 list-decimal space-y-1">{children}</ol>,
              li: ({ children }) => <li className="text-slate-200">{children}</li>,
              h1: ({ children }) => <h1 className="mb-2 text-xl font-bold text-slate-100">{children}</h1>,
              h2: ({ children }) => <h2 className="mb-2 text-lg font-bold text-slate-100">{children}</h2>,
              h3: ({ children }) => <h3 className="mb-2 text-base font-bold text-slate-100">{children}</h3>,
              a: ({ children, href }) => (
                <a href={href} className="text-sky-400 hover:text-sky-300 underline" target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              ),
              blockquote: ({ children }) => (
                <blockquote className="border-l-4 border-slate-600 pl-4 italic text-slate-400">
                  {children}
                </blockquote>
              ),
            }}
          >
            {message.content}
          </ReactMarkdown>
        </div>
      );
    }

    // User and system messages: plain text
    return <pre className="whitespace-pre-wrap font-sans text-sm">{message.content}</pre>;
  };

  return (
    <div className={clsx('flex w-full items-start', {
      'justify-end': isUser,
      'justify-start': isAssistant,
      'justify-center': isSystem,
    })}
    >
      <div className={bubbleClasses}>
        {renderContent()}
        {message.streaming && <div className="mt-2 text-xs uppercase tracking-[0.3em] text-sky-300">Streaming…</div>}
      </div>
    </div>
  );
};

const ChatPanel = ({ messages, isProcessing, connectionStatus, onReconnect }) => {
  const containerRef = useRef(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scrollToBottom = () => {
      bottomRef.current?.scrollIntoView({ block: 'end' });
      container.scrollTop = container.scrollHeight;
    };

    scrollToBottom();
    const raf = window.requestAnimationFrame(scrollToBottom);
    return () => window.cancelAnimationFrame(raf);
  }, [messages, isProcessing]);

  // Check if there's already a streaming message
  const hasStreamingMessage = messages.some(m => m.streaming);

  // Show working placeholder if processing but no streaming message yet
  const showWorkingPlaceholder = isProcessing && !hasStreamingMessage;

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-slate-800 bg-slate-900/60">
      <div className="flex items-center justify-between border-b border-slate-800 px-6 py-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">Conversation</h2>
          <p className="text-xs text-slate-500">Live stream of your collaboration with Claude</p>
        </div>
        {(connectionStatus === 'disconnected' || connectionStatus === 'error') && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-amber-300">Connection lost</span>
            <button
              type="button"
              onClick={onReconnect}
              className="rounded-md border border-amber-400/50 px-3 py-1 text-xs font-medium text-amber-100 transition hover:border-amber-300 hover:text-white"
            >
              Reconnect
            </button>
          </div>
        )}
      </div>
      <div ref={containerRef} className="scrollbar-thin flex-1 space-y-4 overflow-y-auto px-6 py-6">
        {messages.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-dashed border-slate-700 bg-slate-900/60 px-6 py-10 text-center text-sm text-slate-400">
            Start a new turn to see Claude craft plans, run tools, and stream responses in real time.
          </div>
        ) : (
          <>
            {messages.map((message) => <MessageBubble key={message.id} message={message} />)}
            {showWorkingPlaceholder && (
              <div className="flex w-full items-start justify-start">
                <div className="mr-auto max-w-[75%] rounded-2xl border border-sky-400/40 bg-sky-500/10 px-4 py-3 text-sm leading-relaxed text-sky-100 shadow-md transition animate-pulse">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-2 rounded-full bg-sky-400 animate-pulse" />
                    <span className="text-sm">Claude is working...</span>
                  </div>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </>
        )}
      </div>
    </div>
  );
};

export default ChatPanel;
