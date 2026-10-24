import { useState, useRef, useEffect } from 'react';
import { useLocation, matchPath } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import { Badge } from '../ui/badge';
import {
  Send,
  Bot,
  User,
  Loader2,
  Zap,
  Database,
  CheckCircle2,
  AlertCircle,
  Terminal,
  Trash2,
  Square,
  ImageIcon,
  ExternalLink,
  Cpu,
  X,
  Paperclip,
} from 'lucide-react';
// Note: AI Diagnostics and Debug features have been moved to Settings page
import type { AIProvider } from '@/shared/types';
import { agentController, MAIN_CHAT_CONVERSATION_ID } from '@/renderer/lib/agentController';
import { initCloudServicesFromDB } from '@/renderer/lib/cloudProviderFactory';
import { effectiveProviderLabel } from '../../lib/effectiveProvider';
import { ToolCallSummary } from './ToolCallSummary';
import { splitToolResults } from '../../lib/toolResultPresentation';
import { tauriAdapter } from '@/renderer/lib/tauriAdapter';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useToast } from '../ui/toast';

import type { ToolCall } from '@/shared/types';

import { useAiConversationStore } from '../../store/useAiConversationStore';
import { useAtlasProactiveStore } from '../../store/useAtlasProactiveStore';
import { InlineApproval } from './InlineApproval';
import { AtlasSourceLinks } from './AtlasSourceLinks';
import { VerifiedConfirmations, ClaimCorrection } from './VerifiedConfirmations';
import { JarvisWorkflowPanel } from './JarvisWorkflowPanel';
import { ArtifactEditPreview } from '../artifacts/ArtifactEditPreview';
import { MODELS } from '../../lib/models';
import { formatTime } from '../../lib/dateFormat';
import { notifyOperatorAtlasInteraction } from '../../lib/atlasInteractionSignal';

interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  model?: string;
  agentName?: string;
  fromCache?: boolean;
  toolCalls?: ToolCall[];
  sources?: string[];
  status?: 'executing' | 'success' | 'error';
  metadata?: Record<string, any>;
  /**
   * Typed history semantics (3.69.0). A `claim_correction` renders as its own
   * warning card and is never replayed to the model — see
   * `lib/atlasRuntime/historySemantics.ts`.
   */
  kind?: string;
}

const modelLabels: Record<string, string> = {
  // Main model (single-brain)
  'qwen3.5:4b': 'Qwen3.5 4B (Main)',
  'qwen3:4b': 'Qwen3 4B (legacy)',

  // Vision model (image/OCR tasks only)
  'qwen3-vl:4b-instruct': 'Qwen3-VL 4B (Vision)',

  // Embeddings
  'nomic-embed-text': 'Nomic (Embedding)',
  'nomic-embed-text:latest': 'Nomic (Embedding)',

  // Fast-path indicators
  System: 'Instant',
  'fast-path': 'Instant',
  navigation: 'Navigation',

  // Agent identifiers
  'Ollama-Unified': 'Local AI',
  'OpenRouter-Fallback': 'Cloud Fallback',
};

export function ChatInterface() {
  // ChatInterface is mounted once, globally, in Layout.tsx — OUTSIDE the
  // <Routes> tree (Layout wraps <Routes> as a child; ChatInterface is a
  // sibling of the routed page, not a descendant of the matched <Route>).
  // useParams() reads route params from the nearest ANCESTOR route match in
  // THIS component's own render path, which has none, so it always returned
  // {} here — every chat turn sent while looking at a project page carried
  // no active-project context at all. resolveTargetProject's tier-2 "active
  // project" resolution and update_task's ambiguity-narrowing fallback both
  // depend on it, so both silently degraded to "refuse" (a same-titled row
  // in two projects, or no explicit project named) instead of the documented
  // "use the project the user has open" behaviour — never a wrong-project
  // write, but a real, live capability gap on the one surface real users
  // actually chat through. useLocation() has no such restriction: it just
  // reads the current location and works anywhere under <Router>.
  const location = useLocation();
  const params: { id?: string } = matchPath('/projects/:id', location.pathname)?.params ?? {};
  const { t } = useTranslation(['ai', 'common']);
  const toast = useToast();
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: t('ai:welcomeGreetingChat'),
      timestamp: new Date(),
    },
  ]);
  const [input, setInput] = useState('');
  // Pending images for the next message (ephemeral — never persisted to DB)
  const [pendingImages, setPendingImages] = useState<Array<{ id: string; dataUrl: string }>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const MAX_IMAGES = 4;
  const [loading, setLoading] = useState(false);
  const [thinkingStep, setThinkingStep] = useState<string | null>(null);
  const [abortController, setAbortController] = useState<AbortController | null>(null);
  const [aiProvider, setAiProvider] = useState<AIProvider>('ollama');
  const [cloudProvider, setCloudProvider] = useState<string | undefined>(undefined);
  const [localHintDismissed, setLocalHintDismissed] = useState<boolean>(
    () => typeof localStorage !== 'undefined' && localStorage.getItem('gunnars-local-mode-hint-dismissed') === '1'
  );
  const [serverStatus, setServerStatus] = useState<any[]>([]);
  const [conversationId] = useState(MAIN_CHAT_CONVERSATION_ID);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  // Ensure shared conversation store has this conversation
  useEffect(() => {
    useAiConversationStore.getState().getOrCreateConversation(conversationId, 'chat');
    useAiConversationStore.getState().setActiveConversation(conversationId);
  }, [conversationId]);

  // Atlas can post here on its own — a proactive finding or routine narration
  // from the autonomous loop, not a reply to something typed here. This panel
  // stays mounted for the app's life (Layout only CSS-slides it), so a plain
  // subscription is enough — no "queue while closed" dance needed.
  const proactiveSeenRef = useRef(0);
  useEffect(() => {
    proactiveSeenRef.current = useAtlasProactiveStore.getState().messages.length;
    const unsubscribe = useAtlasProactiveStore.subscribe((state) => {
      const newOnes = state.messages.slice(proactiveSeenRef.current);
      if (newOnes.length === 0) return;
      proactiveSeenRef.current = state.messages.length;
      setMessages((prev) => [
        ...prev,
        ...newOnes.map(
          (m): Message => ({
            role: 'assistant',
            content: m.content,
            timestamp: new Date(m.timestamp),
            agentName: 'Atlas',
            metadata: m.metadata,
          })
        ),
      ]);
    });
    return unsubscribe;
  }, []);
  const [warmupStatus, setWarmupStatus] = useState<{ isWarmingUp: boolean; modelName: string }>({
    isWarmingUp: false,
    modelName: '',
  });
  const [streamingStatus, setStreamingStatus] = useState<string>('');
  const [ollamaOffline, setOllamaOffline] = useState(false);
  // Cloud consent — shown when local model stalls and OpenRouter is available
  const [cloudConsentQuery, setCloudConsentQuery] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const streamStartRef = useRef<number | null>(null);
  const tokenReceivedRef = useRef<boolean>(false);

  // Poll warmup status — shows "Loading AI model..." during startup warmup
  useEffect(() => {
    const poll = setInterval(() => {
      const status = agentController.getWarmupStatus();
      setWarmupStatus(status);
      if (!status.isWarmingUp) clearInterval(poll);
    }, 500);
    return () => clearInterval(poll);
  }, []);

  // Progressive streaming status — shows rotating "thinking" messages during long waits
  const THINKING_MESSAGES = [
    'Accomplishing',
    'Actioning',
    'Actualizing',
    'Baking',
    'Brewing',
    'Calculating',
    'Cerebrating',
    'Churning',
    'Coalescing',
    'Cogitating',
    'Computing',
    'Conjuring',
    'Considering',
    'Cooking',
    'Crafting',
    'Creating',
    'Crunching',
    'Deliberating',
    'Determining',
    'Doing',
    'Effecting',
    'Forging',
    'Forming',
    'Generating',
    'Hatching',
    'Honking',
    'Hustling',
    'Ideating',
    'Inferring',
    'Manifesting',
    'Marinating',
    'Mulling',
    'Musing',
    'Noodling',
    'Percolating',
    'Pondering',
    'Processing',
    'Puttering',
    'Ruminating',
    'Schlepping',
    'Simmering',
    'Smooshing',
    'Spinning',
    'Stewing',
    'Synthesizing',
    'Thinking',
    'Transmuting',
    'Vibing',
    'Working',
  ];

  // Progressive streaming status — tells the user what's happening during long waits
  useEffect(() => {
    if (!loading) {
      setStreamingStatus('');
      streamStartRef.current = null;
      tokenReceivedRef.current = false;
      return;
    }

    streamStartRef.current = Date.now();
    tokenReceivedRef.current = false;
    let messageIndex = 0;

    const timer = setInterval(() => {
      if (!streamStartRef.current) return;
      const elapsed = Math.floor((Date.now() - streamStartRef.current) / 1000);

      if (tokenReceivedRef.current) {
        // Tokens are flowing — show a gentle "writing" indicator
        setStreamingStatus('');
        return;
      }

      // Rotate through thinking messages every 3 seconds
      if (elapsed >= 3) {
        const msg = THINKING_MESSAGES[messageIndex % THINKING_MESSAGES.length];
        setStreamingStatus(`${msg}...`);
        messageIndex++;
      }
    }, 5000);

    return () => clearInterval(timer);
  }, [loading]);

  // Load history on mount — strip stale cloud-consent markers
  useEffect(() => {
    const loadHistory = async () => {
      try {
        console.log('[ChatInterface] Loading history for:', conversationId);
        const context = await agentController.getContext(conversationId);
        if (context && context.history && context.history.length > 0) {
          const formattedMessages: Message[] = context.history
            .filter((m) => !m.content?.includes('__CLOUD_CONSENT_REQUIRED__'))
            .map((m) => ({
              role: m.role as 'user' | 'assistant' | 'system',
              kind: (m as any).kind,
              content: m.content,
              timestamp: new Date(),
              agentName: m.agentName,
              model: (m as any).model,
              sources: m.sources || [],
              // Read-only tool results persist with the entry so a collapsed
              // listing survives a reload; the raw text is never lost.
              toolCalls: (m as any).toolCalls,
              metadata: m.metadata,
            }));
          setMessages(formattedMessages);
        }
      } catch (error) {
        console.error('Failed to load chat history:', error);
      }
    };
    loadHistory();
  }, [conversationId]);

  // Detect cloud consent marker — show consent bar when local model stalls
  useEffect(() => {
    const lastMsg = messages[messages.length - 1];
    if (
      lastMsg?.role === 'assistant' &&
      typeof lastMsg.content === 'string' &&
      lastMsg.content.includes('__CLOUD_CONSENT_REQUIRED__')
    ) {
      const lastUser = [...messages].reverse().find((m) => m.role === 'user');
      setCloudConsentQuery(lastUser?.content ?? null);
    }
  }, [messages]);

  const clearChat = async () => {
    await agentController.clearContext(conversationId);
    setMessages([
      {
        role: 'assistant',
        content: t('ai:welcomeGreetingChat'),
        timestamp: new Date(),
      },
    ]);
    setShowClearConfirm(false);
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    const checkStatus = async () => {
      try {
        const status = await agentController.getServerStatus();
        setServerStatus(status);
        // Also check Ollama health directly to detect full offline state
        const health = await (agentController as any).checkOllamaHealth?.();
        if (health !== undefined) {
          setOllamaOffline(!health);
        } else {
          // Fallback: if serverStatus is empty, assume offline
          setOllamaOffline(!status || (Array.isArray(status) && status.length === 0));
        }
      } catch {
        setOllamaOffline(true);
      }
    };
    checkStatus();
    const interval = setInterval(checkStatus, 30000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    tauriAdapter
      .invoke('settings:get', undefined)
      .then(async (settings: any) => {
          if (settings?.aiProvider) {
            // Map old provider names to new format
            let effectiveProvider = settings.aiProvider;
            if (effectiveProvider === 'llamacpp') {
              effectiveProvider = 'ollama';
            }
            setAiProvider(effectiveProvider as AIProvider);
            // Sync to store so agentController can read it without IPC
            const { useAiSettingsStore } = await import('../../store/useAiSettingsStore');
            useAiSettingsStore.getState().updateSettings({
              aiProvider: effectiveProvider as 'ollama' | 'openrouter' | 'hybrid',
            });
          }
          // Sync cloudProvider from backend to Zustand store
          if (settings?.cloudProvider) {
            setCloudProvider(settings.cloudProvider as string);
            const { useAiSettingsStore } = await import('../../store/useAiSettingsStore');
            useAiSettingsStore
              .getState()
              .updateSettings({ cloudProvider: settings.cloudProvider as 'openrouter' | 'gemini' });
          }
          // Configure ALL cloud services (keys + models + cached provider) via shared utility.
          // This ensures seamless provider switching and is the single source of migration logic.
          await initCloudServicesFromDB();
        })
        .catch((err: unknown) => {
          console.error('[ChatInterface] Failed to load settings:', err);
        });
  }, []);

  // ── Image attach / paste (ephemeral — raw bytes never persisted) ──────────
  const readFilesToImages = (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) return;
    for (const file of imageFiles) {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl.startsWith('data:image/')) return;
        setPendingImages((prev) =>
          prev.length >= MAX_IMAGES
            ? prev
            : [...prev, { id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, dataUrl }]
        );
      };
      reader.readAsDataURL(file);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind === 'file' && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault(); // don't paste the binary blob as text
      readFilesToImages(files);
    }
  };

  const removePendingImage = (id: string) =>
    setPendingImages((prev) => prev.filter((p) => p.id !== id));

  const handleStop = () => {
    if (abortController) {
      abortController.abort();
      setAbortController(null);
      setLoading(false);
      setThinkingStep(null);

      const systemMessage: Message = {
        role: 'system',
        content: t('ai:requestCancelled'),
        timestamp: new Date(),
        status: 'error',
      };
      setMessages((prev) => [...prev, systemMessage]);
    }
  };

  const handleSend = async (overrideQuery?: string, useCloud?: boolean) => {
    const query = overrideQuery || input;
    // Images only apply to fresh user input (not cloud-retry / override sends)
    const imagesToSend = !overrideQuery ? pendingImages.map((p) => p.dataUrl) : [];
    if ((!query.trim() && imagesToSend.length === 0) || loading) return;

    // If only images were attached with no text, use a sensible default ask
    const effectiveQuery =
      query.trim() || (imagesToSend.length > 0 ? 'Please analyze the attached image(s).' : '');

    // A real operator turn has begun. Announce it BEFORE any model call so the
    // proactive loop stands down before it can plan or write — pausing after a
    // tool finished would be too late to prevent one. This never cancels or
    // delays the interactive turn itself.
    notifyOperatorAtlasInteraction('global_chat');

    // Displayed/persisted user message: original text + a lightweight image marker.
    // Raw image bytes are NEVER stored — only this text marker survives.
    const displayContent =
      effectiveQuery +
      (imagesToSend.length > 0
        ? `\n\n*📎 ${imagesToSend.length} image${imagesToSend.length > 1 ? 's' : ''} attached*`
        : '');

    const userMessage: Message = {
      role: 'user',
      content: displayContent,
      timestamp: new Date(),
    };

    if (!overrideQuery) {
      setMessages((prev) => [...prev, userMessage]);
      setInput('');
      setPendingImages([]); // clear attachments immediately on send
    }
    setLoading(true);

    const controller = new AbortController();
    setAbortController(controller);

    try {
      // Vision pre-pass: convert image(s) → text using the best vision for the current
      // mode/provider, then feed the description into the normal text pipeline.
      let currentInput = effectiveQuery;
      if (imagesToSend.length > 0) {
        setThinkingStep(t('ai:analyzingImage'));
        try {
          const { describeImagesForChat } = await import('../../lib/visionInput');
          const description = await describeImagesForChat(imagesToSend, (notice) => {
            // A configured cloud provider failed and the LOCAL model read the
            // image. Say so — a silent downgrade the user cannot see is the
            // defect this warns against. The reason is already secret-free.
            toast.warning(
              t('ai:visionFallbackTitle'),
              t('ai:visionFallbackMessage', {
                provider: notice.provider,
                reason: notice.reason,
              })
            );
          });
          if (description) {
            currentInput = `${effectiveQuery}\n\n[Attached image content — extracted by vision model:\n${description}\n]`;
          } else {
            currentInput = `${effectiveQuery}\n\n[Note: ${imagesToSend.length} image(s) were attached but could not be analyzed — vision model unavailable.]`;
          }
        } catch {
          currentInput = `${effectiveQuery}\n\n[Note: image analysis failed — vision model unavailable.]`;
        }
      }

      setThinkingStep(t('ai:processingWithAgents'));

      // Create placeholder message for streaming
      // NOTE: timestamp will be updated when first token arrives (below)
      const placeholderMessage: Message = {
        role: 'assistant',
        content: '',
        timestamp: new Date(),
        agentName: 'Atlas',
      };
      setMessages((prev) => [...prev, placeholderMessage]);

      const stream = agentController.processMessageStream(currentInput, {
        // 4th-gate P0 / fifth-gate P0 — ONLY the operator's typed instruction is
        // authority. `currentInput` is the MODEL PROMPT and, on an image turn,
        // also carries the vision model's generated description; a description
        // that says "JARVIS: create a task …" is DATA the model may read, never
        // a request, a project scope or a workflow. The description is
        // untrusted, model-generated content.
        userMessage: effectiveQuery,
        signal: controller.signal,
        conversationId,
        projectId: params.id || undefined,
        forceCloud: !!useCloud,
      });

      let fullContent = '';
      let finalResponse: any = null;
      let firstTokenTimestamp: Date | null = null;
      const streamStartTime = Date.now();

      for await (const chunk of stream) {
        if (typeof chunk === 'string') {
          if (chunk && !tokenReceivedRef.current) {
            // First real token — clear the "still thinking" indicator
            tokenReceivedRef.current = true;
            setStreamingStatus('');
            firstTokenTimestamp = new Date();
          }
          fullContent += chunk;
          setMessages((prev) => {
            const newMessages = [...prev];
            const lastIdx = newMessages.length - 1;
            newMessages[lastIdx] = {
              ...newMessages[lastIdx],
              content: fullContent,
              // Update timestamp to when the first token arrived, not when placeholder was created
              timestamp: firstTokenTimestamp || newMessages[lastIdx].timestamp,
            };
            return newMessages;
          });
        } else {
          finalResponse = chunk;
        }
      }

      if (finalResponse) {
        const responseDurationMs = Date.now() - streamStartTime;
        setMessages((prev) => {
          const newMessages = [...prev];
          const lastIdx = newMessages.length - 1;
          newMessages[lastIdx] = {
            ...newMessages[lastIdx],
            content: finalResponse.content,
            agentName: finalResponse.agentName,
            model: finalResponse.agentName,
            fromCache: finalResponse.metadata?.fromCache || false,
            timestamp: new Date(), // Update to completion time
            toolCalls: finalResponse.toolCalls,
            sources: finalResponse.sources,
            metadata: {
              ...(finalResponse.metadata || {}),
              responseDurationMs,
            },
          };
          return newMessages;
        });

        // Sync to shared conversation store for cross-context continuity
        try {
          const store = useAiConversationStore.getState();
          store.addMessage(conversationId, {
            role: 'user',
            content: currentInput,
            timestamp: Date.now() - responseDurationMs,
          });
          store.addMessage(conversationId, {
            role: 'assistant',
            content: finalResponse.content,
            timestamp: Date.now(),
            model: finalResponse.agentName,
            toolCalls: finalResponse.toolCalls?.map((tc: any) => ({
              name: tc.name,
              args: tc.args,
              // Carried so the compact result survives a remount/reload: the
              // body keeps the raw text, and this is what lets the collapsed
              // summary still expand to it after the in-memory message is gone.
              ...(tc.resultContent ? { resultContent: tc.resultContent } : {}),
            })),
            sources: finalResponse.sources,
          });
        } catch {
          // Shared store sync is non-critical
        }

        // Tool calls logic would go here if needed, but AgentController handles execution
        // and returns results in finalResponse.content usually.
        // If we want to display tool calls explicitly like in EnhancedChatPanel, we use the toolCalls array.
        if (finalResponse.toolCalls && finalResponse.toolCalls.length > 0) {
          console.log('[ChatInterface] Tool calls executed:', finalResponse.toolCalls);
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        console.log('Request aborted');
        return;
      }

      // Remove placeholder if empty
      setMessages((prev) => {
        const lastMsg = prev[prev.length - 1];
        if (lastMsg.role === 'assistant' && !lastMsg.content) {
          return prev.slice(0, -1);
        }
        return prev;
      });

      console.error('Failed to get AI response:', error);
      const errorContent = error instanceof Error ? error.message : t('ai:unknownErrorOccurred');
      const errorMessage: Message = {
        role: 'assistant',
        content: `${t('ai:chatErrorPrefix', { error: errorContent })}${
          aiProvider === 'ollama'
            ? t('ai:chatErrorLocalHint', { model: MODELS.foreground })
            : t('ai:chatErrorCloudHint')
        }`,
        timestamp: new Date(),
        status: 'error',
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setLoading(false);
      setThinkingStep(null);
      setAbortController(null);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex flex-col h-full rounded-lg border bg-card overflow-hidden">
      <div className="p-4 border-b bg-muted/50">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-primary" />
          <h3 className="font-semibold">{t('ai:atlasHeaderTitle')}</h3>

          <div className="ml-auto flex items-center gap-2">
            {ollamaOffline && !warmupStatus.isWarmingUp && (
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-red-500/10 text-red-400 border-red-500/20 gap-2 h-6 px-2.5 rounded-full"
              >
                <AlertCircle className="w-2.5 h-2.5" />
                {t('ai:aiOfflineStartOllama')}
              </Badge>
            )}
            {warmupStatus.isWarmingUp && aiProvider === 'ollama' && (
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-400 border-blue-500/20 gap-2 h-6 px-2.5 rounded-full"
              >
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                {t('ai:loadingModel')}
              </Badge>
            )}
            {/* Status badge - show based on actual AI provider, not just server status */}
            {aiProvider !== 'ollama' ? (
              // Cloud mode (openrouter / hybrid) — always show cloud badge
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-400 border-blue-500/20 gap-2 h-6 px-2.5 rounded-full"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                {t('ai:cloudAiLive')}
              </Badge>
            ) : !warmupStatus.isWarmingUp &&
              !ollamaOffline &&
              serverStatus &&
              Array.isArray(serverStatus) &&
              serverStatus.some((s: any) => s.running) ? (
              // Local mode - show Local AI Live only if server is running
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-green-500/10 text-green-500 border-green-500/20 gap-2 h-6 px-2.5 rounded-full"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                {t('ai:localAiLive')}
              </Badge>
            ) : !warmupStatus.isWarmingUp && !ollamaOffline ? (
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-500 border-amber-500/20 gap-2 h-6 px-2.5 rounded-full"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                {t('ai:cloudFallback')}
              </Badge>
            ) : null}

            <Badge
              variant="secondary"
              className="text-[9px] font-bold uppercase tracking-wider h-6 px-2.5 rounded-full"
            >
              {aiProvider === 'ollama'
                ? t('ai:providerLocalOllama')
                : aiProvider === 'hybrid'
                  ? `${t('ai:providerHybridMode')} · ${effectiveProviderLabel(aiProvider, cloudProvider)}`
                  : effectiveProviderLabel(aiProvider, cloudProvider)}
            </Badge>
          </div>

          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-muted-foreground hover:text-destructive"
            onClick={() => setShowClearConfirm(true)}
            title={t('ai:clearChatHistoryTooltip')}
          >
            <Trash2 className="h-3 w-3 mr-1" />
            {t('ai:clear')}
          </Button>
        </div>
      </div>

      {/* Local-mode operating hint — shown once until dismissed */}
      {aiProvider === 'ollama' && !localHintDismissed && (
        <div className="mx-3 mt-2 flex items-start gap-2 rounded-lg border border-amber-300/50 bg-amber-50 dark:border-amber-800/60 dark:bg-amber-950/30 px-3 py-2">
          <Cpu className="h-3.5 w-3.5 text-amber-500 shrink-0 mt-0.5" />
          <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-200 flex-1">
            <strong>{t('ai:localModeHintTitle')}</strong> {t('ai:localModeHint')} <span className="font-medium">docs/LOCAL_MODE_GUIDE.md</span>.
          </p>
          <button
            onClick={() => {
              setLocalHintDismissed(true);
              try { localStorage.setItem('gunnars-local-mode-hint-dismissed', '1'); } catch { /* ok */ }
            }}
            className="shrink-0 text-amber-500/60 hover:text-amber-600 transition-colors"
            title={t('ai:dismiss')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* The ONE workflow-progress surface. It renders only while a JARVIS
            run exists, so ordinary chat is visually unchanged. */}
        <JarvisWorkflowPanel />
        {messages.map((message, index) => {
          // A read-only tool's result is real data the model already received;
          // the bubble shows the synthesis and keeps the full result one click
          // away in ToolCallSummary. Presentation only — nothing is truncated.
          const presented = splitToolResults(message.content, message.toolCalls);
          return (
          <div
            key={index}
            className={`flex gap-3 ${
              message.role === 'user'
                ? 'justify-end'
                : message.role === 'system'
                  ? 'justify-center'
                  : 'justify-start'
            }`}
          >
            {message.role === 'assistant' && (
              <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center">
                <Bot className="h-4 w-4 text-primary" />
              </div>
            )}

            {message.role === 'system' ? (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-muted text-xs text-muted-foreground border animate-in fade-in zoom-in duration-300">
                {message.status === 'executing' && <Loader2 className="h-3 w-3 animate-spin" />}
                {message.status === 'success' && (
                  <CheckCircle2 className="h-3 w-3 text-green-500" />
                )}
                {message.status === 'error' && <AlertCircle className="h-3 w-3 text-red-500" />}
                <Terminal className="h-3 w-3 mr-1 opacity-50" />
                <span>{message.content}</span>
              </div>
            ) : (
              <Card
                className={`max-w-[80%] ${
                  message.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
                }`}
              >
                <CardContent className="p-3">
                  {message.kind === 'claim_correction' ? (
                    <ClaimCorrection content={message.content} />
                  ) : (
                    <p className="text-sm whitespace-pre-wrap">{presented.body}</p>
                  )}

                  {/* The provenance half of an answer: an id the answer cites
                      that resolves to a recorded communication gets a click
                      straight into the SAME evidence dialog the proposal cards
                      and the communications panel use. Renders nothing when
                      there is no source to show. */}
                  {message.role === 'assistant' && <AtlasSourceLinks content={presented.body} />}

                  {/* App-generated verified confirmations. `data-verified`
                      exists ONLY here, and only from response metadata — model
                      prose that says "✓ Task created" gets no styling. */}
                  {message.role === 'assistant' && (
                    <VerifiedConfirmations confirmations={message.metadata?.verifiedConfirmations} />
                  )}

                  {/* Atlas asked for a decision while the user was at their desk */}
                  {typeof message.metadata?.approvalId === 'string' && (
                    <InlineApproval approvalId={message.metadata.approvalId} />
                  )}

                  {/* A LARGE artifact edit, proposed by Atlas and NOT applied:
                      the proposal is app-computed, and the user is the one who
                      applies it (ArtifactEditPreview). */}
                  {message.metadata?.artifactEditPreview && (
                    <ArtifactEditPreview preview={message.metadata.artifactEditPreview} />
                  )}

                  {/* Display generated image if present */}
                  {message.metadata?.imagePath && (
                    <div className="mt-3 space-y-2">
                      <div className="relative rounded-lg overflow-hidden border bg-background">
                        <img
                          src={message.metadata.imagePath}
                          alt="Generated image"
                          className="max-w-full h-auto max-h-[400px] object-contain mx-auto"
                          onError={(e) => {
                            // Hide broken image and show error state. Built as DOM
                            // nodes, never parsed from a string: `innerHTML` made
                            // every future change to this fallback — including its
                            // translated text — a markup sink.
                            const target = e.target as HTMLImageElement;
                            target.style.display = 'none';
                            const parent = target.parentElement;
                            if (parent) {
                              const fallback = document.createElement('div');
                              fallback.className = 'p-4 text-center text-muted-foreground';
                              const line = document.createElement('p');
                              line.textContent = t('ai:imageCouldNotBeLoaded');
                              fallback.appendChild(line);
                              parent.replaceChildren(fallback);
                            }
                          }}
                        />
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <ImageIcon className="h-3 w-3" />
                        <span>{t('ai:generatedImage')}</span>
                        {message.metadata.generationTime && (
                          <span className="opacity-70">
                            ({(message.metadata.generationTime / 1000).toFixed(1)}s)
                          </span>
                        )}
                        {message.metadata.imagePath.startsWith('http') && (
                          <a
                            href={message.metadata.imagePath}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ml-auto flex items-center gap-1 hover:text-primary transition-colors"
                          >
                            <ExternalLink className="h-3 w-3" />
                            {t('ai:openLink')}
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {message.toolCalls && message.toolCalls.length > 0 && (
                    <ToolCallSummary calls={message.toolCalls} />
                  )}

                  <div
                    className={`flex items-center gap-2 mt-2 text-xs ${
                      message.role === 'user'
                        ? 'text-primary-foreground/70'
                        : 'text-muted-foreground'
                    }`}
                  >
                    <span>
                      {formatTime(message.timestamp)}
                    </span>
                    {message.model && (
                      <span className="flex items-center gap-1">
                        <Zap className="h-3 w-3" />
                        {modelLabels[message.model] || message.model}
                      </span>
                    )}
                    {message.fromCache && (
                      <span className="flex items-center gap-1" title={t('ai:cachedResponse')}>
                        <Database className="h-3 w-3" />
                        {t('ai:cached')}
                      </span>
                    )}
                    {message.role === 'assistant' &&
                      message.metadata?.responseDurationMs &&
                      (message.metadata.responseDurationMs as number) > 5000 && (
                        <span className="text-amber-600 dark:text-amber-400">
                          {Math.round((message.metadata.responseDurationMs as number) / 1000)}s
                        </span>
                      )}
                  </div>
                </CardContent>
              </Card>
            )}

            {message.role === 'user' && (
              <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary flex items-center justify-center">
                <User className="h-4 w-4 text-primary-foreground" />
              </div>
            )}
          </div>
        )})}

        {loading && (
          <div className="flex gap-3 justify-start">
            <div className="flex-shrink-0 h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center">
              <Bot className="h-4 w-4 text-primary" />
            </div>
            <Card className="bg-muted">
              <CardContent className="p-3 flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin flex-shrink-0" />
                <span className="text-sm text-muted-foreground">
                  {streamingStatus || thinkingStep || t('ai:thinkingEllipsis')}
                </span>
              </CardContent>
            </Card>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Cloud consent — shown when local model stalls and OpenRouter is configured */}
      {cloudConsentQuery && (
        <div className="px-4 py-2 border-t bg-amber-50/80 border-amber-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-amber-800">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{t('ai:localModelTimedOut')}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-[10px] px-2 border-amber-300 text-amber-700 hover:bg-amber-100"
              onClick={() => setCloudConsentQuery(null)}
            >
              {t('ai:dismiss')}
            </Button>
            <Button
              size="sm"
              className="h-6 text-[10px] px-2 bg-amber-600 hover:bg-amber-700 text-white"
              onClick={() => {
                const q = cloudConsentQuery;
                setCloudConsentQuery(null);
                if (q) handleSend(q, true);
              }}
            >
              {t('ai:useCloud')}
            </Button>
          </div>
        </div>
      )}

      <div className="p-4 border-t bg-muted/50">
        {/* Pending image thumbnails (ephemeral — cleared on send, never persisted) */}
        {pendingImages.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2">
            {pendingImages.map((img) => (
              <div key={img.id} className="relative group">
                <img
                  src={img.dataUrl}
                  alt="attachment"
                  className="h-14 w-14 rounded-md object-cover border border-border"
                />
                <button
                  onClick={() => removePendingImage(img.id)}
                  className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-destructive text-white flex items-center justify-center shadow"
                  title={t('ai:removeImage')}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          {/* Hidden file input for the attach button */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              readFilesToImages(Array.from(e.target.files || []));
              e.target.value = ''; // allow re-selecting the same file
            }}
          />
          <Button
            onClick={() => fileInputRef.current?.click()}
            disabled={loading || pendingImages.length >= MAX_IMAGES}
            size="icon"
            variant="outline"
            className="h-[60px] w-[44px] shrink-0"
            title={pendingImages.length >= MAX_IMAGES ? t('ai:maxImagesTooltip', { n: MAX_IMAGES }) : t('ai:attachImageTooltip')}
          >
            <Paperclip className="h-4 w-4" />
          </Button>
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyPress}
            onPaste={handlePaste}
            placeholder={t('ai:chatInputPlaceholder')}
            className="min-h-[60px] max-h-[120px] resize-none"
            disabled={loading}
          />
          <Button
            onClick={loading ? handleStop : () => handleSend()}
            disabled={!input.trim() && pendingImages.length === 0 && !loading}
            size="icon"
            className={`h-[60px] w-[60px] ${loading ? 'bg-destructive hover:bg-destructive/90' : ''}`}
            title={loading ? t('ai:stopGeneration') : t('ai:sendMessage')}
          >
            {loading ? <Square className="h-5 w-5 fill-current" /> : <Send className="h-5 w-5" />}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          {t('ai:chatInputHint')}
        </p>
      </div>

      <ConfirmDialog
        open={showClearConfirm}
        onOpenChange={setShowClearConfirm}
        title={t('ai:clearChatHistoryTitle')}
        description={t('ai:clearChatHistoryDescription')}
        confirmText={t('ai:clear')}
        variant="destructive"
        onConfirm={clearChat}
      />
    </div>
  );
}
