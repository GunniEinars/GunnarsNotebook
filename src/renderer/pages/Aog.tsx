import { useState, useRef, useEffect, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '../components/ui/button';
import { Textarea } from '../components/ui/textarea';
import { Badge } from '../components/ui/badge';
import { Send, Loader2, Trash2, Terminal, RefreshCw } from 'lucide-react';
import { cn } from '@/shared/utils/cn';
import { tauriAdapter } from '../lib/tauriAdapter';

interface AogMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  error?: boolean;
}

const QUICK_ACTIONS = [
  { label: '🌅 Good morning', prompt: 'Good morning' },
  { label: '📋 Project status', prompt: 'Check my project status and any Atlas flags' },
  { label: '📧 Check inbox', prompt: 'Any important emails in the last 24 hours?' },
  { label: '📅 My schedule', prompt: "What's on my calendar today and tomorrow?" },
  { label: '🔍 Web search', prompt: '' },
  { label: '📦 Meeting pack', prompt: '' },
];

const AOG_URL = 'http://127.0.0.1:9001/v1/chat/completions';
const HEALTH_CHECK_INTERVAL_MS = 15_000;

export function Aog() {
  const [messages, setMessages] = useState<AogMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [aogOnline, setAogOnline] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const healthTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Health check: prefer the Rust backend (bypasses CORS entirely),
  // fall back to browser fetch when Tauri is unavailable.
  const checkHealth = useCallback(async () => {
    setChecking(true);
    try {
      // Primary: Tauri IPC — not subject to CORS, same path Settings uses
      await tauriAdapter.invoke('api:healthCheck', undefined);
      setAogOnline(true);
    } catch {
      // Fallback: browser fetch (works now that api_server.rs sends CORS headers,
      // but still useful if someone opens the page in an external browser)
      try {
        const res = await fetch('http://127.0.0.1:9001/health', {
          signal: AbortSignal.timeout(3000),
        });
        setAogOnline(res.ok);
      } catch {
        setAogOnline(false);
      }
    } finally {
      setChecking(false);
    }
  }, []);

  // Initial check + periodic re-check every 15 s
  useEffect(() => {
    checkHealth();
    healthTimerRef.current = setInterval(checkHealth, HEALTH_CHECK_INTERVAL_MS);
    return () => {
      if (healthTimerRef.current) clearInterval(healthTimerRef.current);
    };
  }, [checkHealth]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    const userMsg: AogMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    // Build conversation history for context (last 20 messages)
    const historyToSend = [...messages.slice(-18), userMsg].map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch(AOG_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gunnars-notebook',
          messages: historyToSend,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content ?? 'No response received.';

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content,
          timestamp: new Date(),
        },
      ]);
    } catch (err: any) {
      if (err.name === 'AbortError') return;
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `Connection error: ${err.message}\n\nMake sure GunnarsNotebook is running.`,
          timestamp: new Date(),
          error: true,
        },
      ]);
      setAogOnline(false);
    } finally {
      setLoading(false);
      abortRef.current = null;
      textareaRef.current?.focus();
    }
  }, [messages, loading]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  const handleQuickAction = (action: typeof QUICK_ACTIONS[number]) => {
    if (action.prompt) {
      sendMessage(action.prompt);
    } else if (action.label.includes('Web search')) {
      setInput('Search the web for: ');
      textareaRef.current?.focus();
    } else if (action.label.includes('Meeting pack')) {
      setInput('Prepare a meeting pack for: ');
      textareaRef.current?.focus();
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setLoading(false);
  };

  const handleClear = () => {
    setMessages([]);
  };

  return (
    <div className="flex flex-col h-full max-h-screen bg-background">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-card flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-lg">
            🦀
          </div>
          <div>
            <h1 className="text-sm font-semibold text-foreground">AOG — Master Conductor</h1>
            <p className="text-xs text-muted-foreground">Laptop assistant · Calendar · Email · Projects</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className={cn(
              'text-xs cursor-pointer select-none transition-colors',
              aogOnline === true && 'border-green-500 text-green-600 hover:bg-green-500/10',
              aogOnline === false && 'border-red-400 text-red-500 hover:bg-red-400/10',
              aogOnline === null && 'border-muted text-muted-foreground'
            )}
            onClick={checking ? undefined : checkHealth}
            title={checking ? 'Checking…' : 'Click to re-check API status'}
          >
            <RefreshCw className={cn('h-2.5 w-2.5 mr-1', checking && 'animate-spin')} />
            {aogOnline === true ? 'Online' : aogOnline === false ? 'Offline' : 'Checking…'}
          </Badge>
          {messages.length > 0 && (
            <Button variant="ghost" size="icon" onClick={handleClear} title="Clear conversation">
              <Trash2 className="h-4 w-4 text-muted-foreground" />
            </Button>
          )}
        </div>
      </div>

      {/* Quick Actions */}
      <div className="flex flex-wrap gap-2 px-4 py-2 border-b border-border bg-card/50 flex-shrink-0">
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action.label}
            onClick={() => handleQuickAction(action)}
            disabled={loading}
            className="text-xs px-3 py-1.5 rounded-full border border-border bg-background hover:bg-accent hover:text-accent-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {action.label}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 min-h-0">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center gap-4 py-16">
            <div className="text-5xl">🦀</div>
            <div>
              <p className="text-base font-medium text-foreground">AOG is ready.</p>
              <p className="text-sm text-muted-foreground mt-1">
                Say "Good morning" for your daily brief, or ask anything.
              </p>
              <p className="text-xs text-muted-foreground mt-2">
                Tip: AOG reads your Outlook calendar, email, and project status.
              </p>
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={cn('flex gap-3', msg.role === 'user' ? 'justify-end' : 'justify-start')}
          >
            {msg.role === 'assistant' && (
              <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center text-sm flex-shrink-0 mt-0.5">
                🦀
              </div>
            )}
            <div
              className={cn(
                'max-w-[78%] rounded-2xl px-4 py-2.5 text-sm',
                msg.role === 'user'
                  ? 'bg-primary text-primary-foreground rounded-br-sm'
                  : msg.error
                  ? 'bg-destructive/10 border border-destructive/20 text-destructive-foreground rounded-bl-sm'
                  : 'bg-muted text-foreground rounded-bl-sm'
              )}
            >
              {msg.role === 'assistant' ? (
                <div className="prose prose-sm dark:prose-invert max-w-none break-words">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                </div>
              ) : (
                <p className="whitespace-pre-wrap break-words">{msg.content}</p>
              )}
              <p
                className={cn(
                  'text-[10px] mt-1.5 select-none',
                  msg.role === 'user' ? 'text-primary-foreground/60 text-right' : 'text-muted-foreground'
                )}
              >
                {msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
            {msg.role === 'user' && (
              <div className="w-7 h-7 rounded-full bg-primary flex items-center justify-center flex-shrink-0 mt-0.5">
                <span className="text-xs font-bold text-primary-foreground">G</span>
              </div>
            )}
          </div>
        ))}

        {/* Typing indicator */}
        {loading && (
          <div className="flex gap-3 justify-start">
            <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center text-sm flex-shrink-0">
              🦀
            </div>
            <div className="bg-muted rounded-2xl rounded-bl-sm px-4 py-3 flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              <span className="text-xs text-muted-foreground">Thinking…</span>
              <button
                onClick={handleStop}
                className="text-xs text-muted-foreground hover:text-foreground ml-2 underline underline-offset-2"
              >
                Stop
              </button>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Offline notice */}
      {aogOnline === false && (
        <div className="px-4 py-2 bg-destructive/10 border-t border-destructive/20 flex-shrink-0">
          <p className="text-xs text-destructive text-center">
            GunnarsNotebook API is not running. Make sure the app is open — it serves port 9001.
          </p>
        </div>
      )}

      {/* Input */}
      <div className="px-4 py-3 border-t border-border bg-card flex-shrink-0">
        <div className="flex gap-2 items-end">
          <Textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Message AOG… (Enter to send, Shift+Enter for new line)"
            className="resize-none min-h-[44px] max-h-[140px] text-sm"
            rows={1}
            disabled={loading}
          />
          <Button
            onClick={() => sendMessage(input)}
            disabled={loading || !input.trim()}
            size="icon"
            className="flex-shrink-0 h-10 w-10"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </Button>
        </div>
        <div className="flex items-center gap-2 mt-1.5">
          <Terminal className="h-3 w-3 text-muted-foreground" />
          <p className="text-[10px] text-muted-foreground">
            Powered by local AI · For tool execution (calendar, files, scripts) use Telegram @ChatAOGBot
          </p>
        </div>
      </div>
    </div>
  );
}

export default Aog;
