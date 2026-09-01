import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '../components/ui/button';
import { Textarea } from '../components/ui/textarea';
import { Badge } from '../components/ui/badge';
import { Send, Loader2, Trash2, Terminal, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { cn } from '@/shared/utils/cn';
import { tauriAdapter } from '../lib/tauriAdapter';
import { useToast } from '../components/ui/toast';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { formatTime } from '../lib/dateFormat';

interface AogMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  error?: boolean;
}

// AOG is a desktop cockpit for the local ZeroClaw agent (the MACHINE operator:
// scripts, shell, browser automation) — distinct from Atlas (the notebook/PM
// brain). These quick actions map to real ZeroClaw skills, not notebook CRUD.
const QUICK_ACTIONS = [
  { labelKey: 'ai:aogQuickActionMorning', prompt: 'Good morning' },
  { labelKey: 'ai:aogQuickActionWeeklyReport', prompt: 'Give me the weekly report' },
  { labelKey: 'ai:aogQuickActionWebSearch', prompt: '' },
  { labelKey: 'ai:aogQuickActionSystemStatus', prompt: 'Give me a short status of this machine' },
];

// Health/session id are resolved through the Rust bridge (no direct fetch → no
// CORS/CSP, and the pairing token never touches the WebView).
const HEALTH_CHECK_INTERVAL_MS = 15_000;

function newSessionId(): string {
  const raw =
    (globalThis.crypto?.randomUUID?.() ?? `s-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  return `aog-${raw}`.replace(/[^A-Za-z0-9\-_.]/g, '').slice(0, 128);
}

export function Aog() {
  const { t } = useTranslation(['ai']);
  const toast = useToast();
  const [messages, setMessages] = useState<AogMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [aogOnline, setAogOnline] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);
  // Run-confirmation gate — nothing is sent to the live machine agent until the
  // user explicitly arms it for this session. Resets on every app launch.
  const [armed, setArmed] = useState(false);
  const [confirmArm, setConfirmArm] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const cancelledRef = useRef(false);
  const sessionIdRef = useRef<string>(newSessionId());
  const healthTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const checkHealth = useCallback(async () => {
    setChecking(true);
    try {
      await tauriAdapter.invoke('zeroclaw:gatewayHealth', undefined);
      setAogOnline(true);
    } catch {
      setAogOnline(false);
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

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || loading) return;
      if (!armed) {
        toast.warning(t('ai:aogMachineControlOffWarningTitle'), t('ai:aogMachineControlOffWarningDescription'));
        return;
      }

      const userMsg: AogMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: trimmed,
        timestamp: new Date(),
      };

      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setLoading(true);
      cancelledRef.current = false;

      try {
        const data = await tauriAdapter.invoke<{ response: string; model: string }>(
          'zeroclaw:gatewayChat',
          { data: { message: trimmed, sessionId: sessionIdRef.current } }
        );

        if (cancelledRef.current) return;
        const content = data?.response?.trim() || t('ai:aogDone');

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
        if (cancelledRef.current) return;
        setAogOnline(false);
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            content: `${err?.message || String(err)}`,
            timestamp: new Date(),
            error: true,
          },
        ]);
      } finally {
        setLoading(false);
        textareaRef.current?.focus();
      }
    },
    [messages, loading, armed, toast, t]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  const handleQuickAction = (action: typeof QUICK_ACTIONS[number]) => {
    if (action.prompt) {
      sendMessage(action.prompt);
    } else if (action.labelKey === 'ai:aogQuickActionWebSearch') {
      setInput('Search the web for: ');
      textareaRef.current?.focus();
    }
  };

  const handleStop = () => {
    // The agent turn runs server-side and cannot be truly aborted; stop showing
    // the spinner and discard whatever comes back.
    cancelledRef.current = true;
    setLoading(false);
  };

  const handleClear = () => {
    setMessages([]);
    sessionIdRef.current = newSessionId();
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
            <h1 className="text-sm font-semibold text-foreground">{t('ai:aogTitle')}</h1>
            <p className="text-xs text-muted-foreground">
              {t('ai:aogSubtitle')}
            </p>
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
            title={checking ? t('ai:aogCheckingStatus') : t('ai:aogRecheckTooltip')}
          >
            <RefreshCw className={cn('h-2.5 w-2.5 mr-1', checking && 'animate-spin')} />
            {aogOnline === true ? t('ai:aogOnline') : aogOnline === false ? t('ai:aogOffline') : t('ai:aogCheckingStatus')}
          </Badge>
          {messages.length > 0 && (
            <Button variant="ghost" size="icon" onClick={handleClear} title={t('ai:aogClearConversation')}>
              <Trash2 className="h-4 w-4 text-muted-foreground" />
            </Button>
          )}
        </div>
      </div>

      {/* Machine-control arm gate */}
      <div
        className={cn(
          'flex items-center justify-between gap-3 px-4 py-2 border-b flex-shrink-0 text-xs',
          armed
            ? 'bg-green-500/10 border-green-500/20 text-green-700 dark:text-green-400'
            : 'bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-400'
        )}
      >
        <div className="flex items-center gap-2">
          {armed ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
          <span>
            {armed
              ? t('ai:aogMachineControlOn')
              : t('ai:aogMachineControlOff')}
          </span>
        </div>
        {armed ? (
          <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => setArmed(false)}>
            {t('ai:aogDisable')}
          </Button>
        ) : (
          <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => setConfirmArm(true)}>
            {t('ai:aogEnableForSession')}
          </Button>
        )}
      </div>

      {/* Quick Actions */}
      <div className="flex flex-wrap gap-2 px-4 py-2 border-b border-border bg-card/50 flex-shrink-0">
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action.labelKey}
            onClick={() => handleQuickAction(action)}
            disabled={loading || !armed}
            className="text-xs px-3 py-1.5 rounded-full border border-border bg-background hover:bg-accent hover:text-accent-foreground transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t(action.labelKey)}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 min-h-0">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center gap-4 py-16">
            <div className="text-5xl">🦀</div>
            <div>
              <p className="text-base font-medium text-foreground">{t('ai:aogEmptyTitle')}</p>
              <p className="text-sm text-muted-foreground mt-1">
                {t('ai:aogEmptyDescription')}
              </p>
              <p className="text-xs text-muted-foreground mt-2">
                {t('ai:aogEmptyHint')}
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
                {formatTime(msg.timestamp)}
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
              <span className="text-xs text-muted-foreground">{t('ai:aogWorking')}</span>
              <button
                onClick={handleStop}
                className="text-xs text-muted-foreground hover:text-foreground ml-2 underline underline-offset-2"
              >
                {t('ai:aogStop')}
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
            {t('ai:aogOfflineNotice')}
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
            placeholder={armed ? t('ai:aogInputPlaceholderArmed') : t('ai:aogInputPlaceholderDisarmed')}
            className="resize-none min-h-[44px] max-h-[140px] text-sm"
            rows={1}
            disabled={loading || !armed}
          />
          <Button
            onClick={() => sendMessage(input)}
            disabled={loading || !armed || !input.trim()}
            size="icon"
            className="flex-shrink-0 h-10 w-10"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
        <div className="flex items-center gap-2 mt-1.5">
          <Terminal className="h-3 w-3 text-muted-foreground" />
          <p className="text-[10px] text-muted-foreground">
            {t('ai:aogInputHint')}
          </p>
        </div>
      </div>

      <ConfirmDialog
        open={confirmArm}
        onOpenChange={setConfirmArm}
        title={t('ai:aogEnableDialogTitle')}
        description={t('ai:aogEnableDialogDescription')}
        confirmText={t('ai:aogEnable')}
        onConfirm={() => {
          setArmed(true);
          setConfirmArm(false);
          textareaRef.current?.focus();
        }}
      />
    </div>
  );
}

export default Aog;
