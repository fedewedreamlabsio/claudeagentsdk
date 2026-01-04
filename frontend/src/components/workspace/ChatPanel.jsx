import { useCallback, useEffect, useRef, useState } from 'react';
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

const MessageBubble = ({ message, compact }) => {
  const isUser = message.role === 'user';
  const isAssistant = message.role === 'assistant';
  const isSystem = message.role === 'system';

  const bubbleClasses = clsx(
    'rounded-2xl text-sm leading-relaxed transition-all',
    // Width: full on mobile (compact), max-w-2xl on desktop
    compact ? 'max-w-[88%] px-3.5 py-2.5' : 'max-w-2xl px-5 py-4',
    {
      // User: accent gradient with glow
      'ml-auto bg-accent text-white shadow-accent-glow': isUser,
      // Assistant: glass effect
      'mr-auto glass text-white/90': isAssistant && !message.streaming,
      // Streaming: subtle pulse with glass
      'mr-auto glass text-white/90 animate-pulse-subtle': isAssistant && message.streaming,
      // System: subtle warning glass
      'mx-auto bg-amber-500/10 border border-amber-500/20 text-amber-200/90 text-xs rounded-xl px-4 py-2': isSystem,
    }
  );

  const renderContent = () => {
    if (isAssistant) {
      if (message.streaming) {
        return (
          <pre className="whitespace-pre-wrap font-sans text-sm">
            {message.content}
          </pre>
        );
      }
      return (
        <div className="prose prose-invert prose-sm max-w-none">
          <ReactMarkdown
            components={{
              code: ({ inline, className, children, ...props }) => {
                if (inline) {
                  return (
                    <code className="rounded bg-slate-950/50 px-1.5 py-0.5 text-xs font-mono text-workspace-accent" {...props}>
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
                <a href={href} className="text-workspace-accent hover:text-workspace-accent/80 underline underline-offset-2" target="_blank" rel="noopener noreferrer">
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
        {message.streaming && <div className="mt-3 text-xs font-medium text-workspace-accent/70">Generating…</div>}
      </div>
    </div>
  );
};

const ChatPanel = ({
  messages,
  isProcessing,
  connectionStatus,
  onReconnect,
  onSync = null,
  onLoadOlder = null,
  hasMoreMessages = false,
  isHistoryLoading = false,
  compact = false,
  runnerStatus = null,
  enableViewportSync = false,
}) => {
  const containerRef = useRef(null);
  const bottomRef = useRef(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const isAtBottomRef = useRef(true);

  const updateIsAtBottom = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const threshold = 48;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    const nextAtBottom = distanceFromBottom <= threshold;
    if (nextAtBottom !== isAtBottomRef.current) {
      isAtBottomRef.current = nextAtBottom;
      setIsAtBottom(nextAtBottom);
    }
  }, []);

  const scrollToBottom = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ top: container.scrollHeight, behavior: 'auto' });
    } else {
      container.scrollTop = container.scrollHeight;
    }
    isAtBottomRef.current = true;
    setIsAtBottom(true);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    updateIsAtBottom();
    const onScroll = () => updateIsAtBottom();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [updateIsAtBottom]);

  useEffect(() => {
    if (!isAtBottomRef.current) return;
    scrollToBottom();
    const raf = window.requestAnimationFrame(scrollToBottom);
    return () => window.cancelAnimationFrame(raf);
  }, [messages, isProcessing, scrollToBottom]);

  useEffect(() => {
    if (!enableViewportSync) return undefined;
    const viewport = window.visualViewport;
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    let raf = 0;

    const scheduleSync = () => {
      if (!isAtBottomRef.current) return;
      if (raf) window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        scrollToBottom();
      });
    };

    window.addEventListener('resize', scheduleSync);
    window.addEventListener('orientationchange', scheduleSync);
    viewport?.addEventListener('resize', scheduleSync);
    if (isStandalone) {
      viewport?.addEventListener('scroll', scheduleSync);
    }

    return () => {
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('orientationchange', scheduleSync);
      viewport?.removeEventListener('resize', scheduleSync);
      if (isStandalone) {
        viewport?.removeEventListener('scroll', scheduleSync);
      }
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [enableViewportSync, scrollToBottom]);

  const handleScrollToLatest = () => {
    scrollToBottom();
  };

  // Check if there's already a streaming message
  const hasStreamingMessage = messages.some(m => m.streaming);

  // Show working placeholder if processing but no streaming message yet
  const showWorkingPlaceholder = isProcessing && !hasStreamingMessage;
  const showLoadOlder = Boolean(onLoadOlder) && hasMoreMessages;

  return (
    <div className={clsx(
      'relative flex min-h-0 h-full flex-1 flex-col',
      !compact && 'rounded-xl bg-slate-900/50 shadow-elevated'
    )}>
      {/* Header - hidden in compact mode */}
      {!compact && (
        <div className="flex items-center justify-between border-b border-slate-800/50 px-6 py-4">
          <div>
            <h2 className="text-sm font-medium text-slate-300">Conversation</h2>
            <p className="text-xs text-slate-500">Live collaboration with Claude</p>
          </div>
          <div className="flex items-center gap-3">
            {onSync && (
              <button
                type="button"
                onClick={onSync}
                className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/70 transition-colors hover:bg-white/10"
              >
                Sync
              </button>
            )}
            {(connectionStatus === 'disconnected' || connectionStatus === 'error') && (
              <>
                <span className="text-xs text-amber-400/90">Connection lost</span>
                <button
                  type="button"
                  onClick={onReconnect}
                  className="rounded-lg bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/20"
                >
                  Reconnect
                </button>
              </>
            )}
          </div>
        </div>
      )}
      <div
        ref={containerRef}
        data-scrollable
        className={clsx(
          'scrollbar-thin min-h-0 flex-1 space-y-2 overflow-y-auto',
          enableViewportSync && 'scroll-native',
          compact ? 'px-2 py-2 chat-scroll-pad' : 'px-6 py-6 space-y-4'
        )}
      >
        {messages.length === 0 ? (
          <div className={clsx(
            'mx-auto rounded-xl bg-slate-800/30 text-center animate-fade-in',
            compact ? 'max-w-xs px-4 py-6' : 'max-w-md px-6 py-8'
          )}>
            <p className="text-sm text-slate-400">
              {compact ? 'Send a message to start.' : 'Start a conversation to see Claude craft plans, run tools, and stream responses.'}
            </p>
          </div>
        ) : (
          <>
            {showLoadOlder && (
              <div className={clsx('flex justify-center', compact ? 'pb-2' : 'pb-4')}>
                <button
                  type="button"
                  onClick={onLoadOlder}
                  disabled={isHistoryLoading}
                  className={clsx(
                    'rounded-full border border-white/10 bg-white/5 text-xs font-medium text-white/70 transition-colors hover:bg-white/10',
                    isHistoryLoading && 'cursor-not-allowed opacity-60',
                    compact ? 'px-3 py-1.5' : 'px-4 py-2'
                  )}
                >
                  {isHistoryLoading ? 'Loading...' : 'Load older'}
                </button>
              </div>
            )}
            {messages.map((message) => <MessageBubble key={message.id} message={message} compact={compact} />)}
            {showWorkingPlaceholder && (
              <div className="flex w-full items-start justify-start animate-fade-in">
                <div className={clsx(
                  'mr-auto rounded-xl bg-workspace-accent/10 text-sm leading-relaxed text-slate-200',
                  compact ? 'max-w-[85%] px-4 py-3' : 'max-w-2xl px-5 py-4'
                )}>
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-2 rounded-full bg-workspace-accent animate-pulse-subtle" />
                    <span className="text-sm">Claude is working…</span>
                  </div>
                  {runnerStatus && (
                    <div className="mt-1 text-xs text-slate-300/80">
                      {runnerStatus}
                    </div>
                  )}
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </>
        )}
      </div>
      {compact && !isAtBottom && messages.length > 0 && (
        <button
          type="button"
          onClick={handleScrollToLatest}
          className="btn-press absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full bg-slate-900/80 px-3 py-2 text-[11px] font-medium text-slate-100 shadow-soft backdrop-blur"
        >
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7-7-7M12 21V3" />
          </svg>
          Latest
        </button>
      )}
    </div>
  );
};

export default ChatPanel;
