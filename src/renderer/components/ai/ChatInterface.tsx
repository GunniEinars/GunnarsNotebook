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
import { getCloudService, initCloudServicesFromDB } from '@/renderer/lib/cloudProviderFactory';
import {
  authorizeCloudDispatchWithConsent,
  buildCloudDispatchRequest,
} from '../../lib/cloudConsent';
import { cloudDispatchRecipients } from '../../lib/cloudDestination';
import { usePendingCloudConsent } from '../../lib/useCloudConsent';
import { CloudConsentBar } from './CloudConsentBar';
import { effectiveProviderLabel } from '../../lib/effectiveProvider';
import { ToolCallSummary } from './ToolCallSummary';
import { presentAssistantContent } from '../../lib/toolResultPresentation';
import { resolveFinalAssistantContent } from '../../lib/assistantFinalContent';
import { localModelWaitLabelKey } from '../../lib/localModelStatus';
import { tauriAdapter } from '@/renderer/lib/tauriAdapter';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useToast } from '../ui/toast';
import { appError } from '../../store/useLogStore';

import type { ToolCall } from '@/shared/types';

import { useAiConversationStore } from '../../store/useAiConversationStore';
import { useAtlasProactiveStore } from '../../store/useAtlasProactiveStore';
import { useAtlasContextStore } from '../../store/useAtlasContextStore';
import type { TurnProjectScope } from '../../lib/atlasRuntime/turnProjectScope';
import { InlineApproval } from './InlineApproval';
import { AtlasSourceLinks } from './AtlasSourceLinks';
import { VerifiedConfirmations, ClaimCorrection } from './VerifiedConfirmations';
import { JarvisWorkflowPanel } from './JarvisWorkflowPanel';
import { ArtifactEditPreview } from '../artifacts/ArtifactEditPreview';
import { MODELS } from '../../lib/models';
import { formatTime } from '../../lib/dateFormat';
import { notifyOperatorAtlasInteraction } from '../../lib/atlasInteractionSignal';
import { conversationStorageId } from '../../lib/conversationIdentity';
import { useGlobalChatClearStore } from '../../store/useGlobalChatClearStore';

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
  const routeProjectId = params.id;
  // B2 project identity — a standalone `/tasks`, `/rfis` or `/risks` page has
  // no route project; it publishes the project of its open/selected row here.
  // The chat panel must use the SAME identity the turn resolves, not the raw
  // route id (which is undefined on those pages).
  const surfaceProjectId = useAtlasContextStore((s) => s.surfaceProjectId);
  const projectIdentityKey = `${routeProjectId ?? ''}|${surfaceProjectId ?? ''}`;
  const identityKeyRef = useRef(projectIdentityKey);
  identityKeyRef.current = projectIdentityKey;
  const routeProjectIdRef = useRef<string | undefined>(routeProjectId);
  routeProjectIdRef.current = routeProjectId;
  /** The validated scope for the identity currently on screen. */
  const resolvedScopeRef = useRef<{ identity: string; scope: TurnProjectScope } | null>(null);
  /** Monotonic guard: a slow history read may never overwrite a newer identity. */
  const historySeqRef = useRef(0);
  const loadedIdentityKeyRef = useRef<string | null>(null);
  /** The identity a turn was sent under, so navigation cannot re-scope it. */
  const sendIdentityKeyRef = useRef<string | null>(null);
  /**
   * The ONE active interactive turn. A successful Clear invalidates the turn it
   * belongs to; that turn may never clear a NEWER turn's busy state or write a
   * stale completion into the cleared transcript.
   */
  const turnTokenRef = useRef(0);
  /** Canonical conversation identity of the active turn (for Clear scoping). */
  const activeTurnConversationIdentityRef = useRef<string | null>(null);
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
  // B2 reliability closeout — Stop is a REQUEST, not an instant. The surface
  // stays busy until the controller generator has unwound and the backend
  // stream has been cancelled, so the next send cannot race the stopped turn.
  const [cancelling, setCancelling] = useState(false);
  const stopRequestedRef = useRef(false);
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

  // B2-C8 — the conversation identity this panel is DISPLAYING, in the SAME
  // canonical form the durable row, the controller's clear epoch and
  // `agentController.clearContext` use. The route project wins over a standalone
  // page's published surface project, exactly as `resolveTurnProjectScope`
  // does; the portfolio has no project and uses the base id.
  const displayedProjectId = routeProjectId || surfaceProjectId || undefined;
  const displayedConversationIdentity = conversationStorageId(
    conversationId,
    displayedProjectId
  );
  // A durable Clear is pending for THIS identity. Only this conversation is
  // blocked; another project or the portfolio remains fully available.
  const isClearingDisplayed = useGlobalChatClearStore(
    (state) =>
      (state.clearingByIdentity[displayedConversationIdentity] ?? 0) > 0
  );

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
  const [ollamaOffline, setOllamaOffline] = useState(false);
  // The ONE pending cloud-content authorization prompt for this conversation.
  // It drives the shared bar; nothing is sent until it is resolved.
  const pendingCloudConsent = usePendingCloudConsent(conversationId);
  const messagesEndRef = useRef<HTMLDivElement>(null);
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

  // The wait label is derived from real state (`localModelWaitLabelKey`, the
  // open consent prompt and the first-token fact). There is deliberately no
  // rotating invented activity and no fabricated percentage: on CPU the real
  // state is prompt processing, which can take minutes.
  useEffect(() => {
    tokenReceivedRef.current = false;
  }, [loading]);

  const welcomeMessage = (): Message => ({
    role: 'assistant',
    content: t('ai:welcomeGreetingChat'),
    timestamp: new Date(),
  });

  const messageFromHistory = (m: any): Message => ({
    role: m.role as 'user' | 'assistant' | 'system',
    kind: m.kind,
    content: m.content,
    timestamp: new Date(),
    agentName: m.agentName,
    model: m.model,
    sources: m.sources || [],
    // Read-only tool results persist with the entry so a collapsed listing
    // survives a reload; the raw text is never lost.
    toolCalls: m.toolCalls,
    metadata: m.metadata,
  });

  /**
   * The validated project identity of the conversation surface on screen.
   * Reuses the ONE canonical resolver (`resolveSurfaceProjectScope`) so the
   * panel and the turn cannot disagree about which project a conversation
   * belongs to. Cached per identity key; a changed key re-resolves.
   */
  const resolveCurrentScope = async (): Promise<{
    identity: string;
    scope: TurnProjectScope;
  }> => {
    const identity = projectIdentityKey;
    const cached = resolvedScopeRef.current;
    if (cached?.identity === identity) return cached;
    const scope = await agentController.resolveSurfaceProjectScope(routeProjectIdRef.current);
    const resolved = { identity, scope };
    resolvedScopeRef.current = resolved;
    return resolved;
  };

  // Load history when the conversation IDENTITY changes — on mount, on a
  // project-page navigation, and when a standalone page selects or clears its
  // project row. Strip stale cloud-consent markers.
  useEffect(() => {
    const seq = ++historySeqRef.current;
    let cancelled = false;
    const identity = projectIdentityKey;

    // A different project is now on screen. Nothing from the previous identity
    // may remain visible while the new transcript resolves, so clear first.
    if (loadedIdentityKeyRef.current !== identity) {
      loadedIdentityKeyRef.current = identity;
      resolvedScopeRef.current = null;
      setMessages([welcomeMessage()]);
    }

    const loadHistory = async () => {
      try {
        console.log('[ChatInterface] Loading history for:', conversationId, identity);
        const { scope } = await resolveCurrentScope();
        if (cancelled || seq !== historySeqRef.current) return;

        // An explicit identity that cannot be read is fail-closed: do not fall
        // back to the portfolio transcript under a project's UI label.
        if (scope.kind === 'invalid') {
          setMessages([welcomeMessage()]);
          return;
        }

        const projectId = scope.kind === 'project' ? scope.id : undefined;
        const context = await agentController.getContext(conversationId, projectId);
        // A slow response for an identity the user has left must never
        // overwrite the conversation now on screen.
        if (cancelled || seq !== historySeqRef.current) return;

        const formattedMessages: Message[] = (context?.history ?? [])
          .filter((m) => !m.content?.includes('__CLOUD_CONSENT_REQUIRED__'))
          .map(messageFromHistory);
        setMessages(formattedMessages.length > 0 ? formattedMessages : [welcomeMessage()]);
      } catch (error) {
        if (cancelled || seq !== historySeqRef.current) return;
        console.error('Failed to load chat history:', error);
        setMessages([welcomeMessage()]);
      }
    };
    loadHistory();
    return () => {
      cancelled = true;
    };
    // `welcomeMessage`/`messageFromHistory`/`resolveCurrentScope` read the
    // current render's values; the identity key and conversation are the real
    // inputs. Re-running on every render would fight the sequence guard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, projectIdentityKey]);

  // The cloud-consent prompt is driven by the live pending store; the old
  // marker effect is gone. Keep filtering the stale marker from OLD history
  // rows above so a marker saved by an earlier build never renders.

  const clearChat = async () => {
    const identity = projectIdentityKey;
    // The canonical identity this panel is displaying, captured synchronously.
    // It is the SAME key the durable row and the controller's clear epoch use.
    const storageIdentity = displayedConversationIdentity;

    // B2-C8 - the Clear begins BEFORE the first await. The confirmation dialog
    // is gone, but the conversation is marked clearing now, so Enter, the Send
    // button and every programmatic call to `handleSend` refuse for THIS
    // identity until the durable write settles. The marker lives in the
    // Global-Atlas-owned registry, not in this component, so switching away
    // and back cannot bypass it.
    const attempt = useGlobalChatClearStore.getState().beginClear(storageIdentity);
    setShowClearConfirm(false);

    // A clear during an in-flight turn (including one waiting on cloud
    // consent) must stop that turn before its transcript is erased.
    if (abortController) {
      stopRequestedRef.current = true;
      setCancelling(true);
      abortController.abort();
    }

    let scope: TurnProjectScope | null = null;
    let succeeded = false;
    try {
      // Revalidate immediately before the destructive action: a project deleted
      // since the history was loaded must not turn this click into a different
      // clear, and an unreadable identity must never clear the portfolio. The
      // resolver reads the route/surface identity synchronously before its
      // first await, so this is the conversation displayed at the click.
      try {
        scope = await agentController.resolveSurfaceProjectScope(routeProjectIdRef.current);
      } catch (error) {
        appError(
          '[ChatInterface] Clear chat scope could not be resolved',
          error instanceof Error ? error.message : String(error)
        );
        toast.error(t('ai:clearChatScopeUnverified'));
        return;
      }
      if (identityKeyRef.current !== identity) return;
      if (scope.kind === 'invalid') {
        toast.error(t('ai:clearChatScopeUnverified'));
        return;
      }
      const targetProjectId = scope.kind === 'project' ? scope.id : undefined;
      const targetIdentity = conversationStorageId(conversationId, targetProjectId);
      if (targetIdentity !== storageIdentity) {
        // The displayed conversation moved between the click and validation.
        // Never clear a conversation the user did not confirm; the finally
        // releases this attempt.
        appError(
          '[ChatInterface] Clear target identity changed before dispatch',
          `confirmed ${storageIdentity}; resolved ${targetIdentity}`
        );
        return;
      }
      // M1 - only a DURABLE clear may clear the UI. A rejected IPC/DB write
      // leaves the conversation exactly as it was and is reported as a failure.
      await agentController.clearContext(conversationId, targetProjectId);
      succeeded = true;
    } catch (error) {
      appError(
        '[ChatInterface] Clear chat failed',
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      // Every path releases its own attempt. Success advances the generation
      // for this identity BEFORE the marker is released, so a turn already in
      // flight is stale even if the user has returned to the same conversation.
      const store = useGlobalChatClearStore.getState();
      if (succeeded) store.recordCleared(storageIdentity);
      store.endClear(storageIdentity);
    }

    // Every non-durable outcome returned above; reaching here means the
    // durable attempt settled (success or failure).
    const isLatestAttempt =
      useGlobalChatClearStore.getState().getAttempt(storageIdentity) === attempt;

    if (!succeeded) {
      // The failure belongs to the conversation the user actually cleared. If
      // they switched to another project while the write was pending, that
      // project's conversation was never touched; reporting it as failed would
      // be a false attribution. A's stored conversation is preserved, and it
      // is visible again when the user returns to A.
      if (isLatestAttempt && identityKeyRef.current === identity) {
        toast.error(
          t('ai:clearChatFailedTitle'),
          t('ai:clearChatFailedMessage')
        );
      }
      return;
    }

    // A turn for the identity that was just cleared is stale, even if the user
    // has returned to it. Release its busy state so the cleared composer is
    // usable; a newer turn for ANOTHER identity is never touched.
    if (activeTurnConversationIdentityRef.current === storageIdentity) {
      turnTokenRef.current += 1;
      activeTurnConversationIdentityRef.current = null;
      stopRequestedRef.current = false;
      setLoading(false);
      setCancelling(false);
      setThinkingStep(null);
      setAbortController(null);
    }

    // Only the conversation the clear targeted may change on screen: the user
    // may have switched to another project while the write was pending. That
    // project's history has already loaded and must not be replaced by this
    // completion. A's durable clear still stands, and returning to A reloads
    // the cleared row.
    if (identityKeyRef.current !== identity) return;
    if (!scope) return;

    // A read that started before the clear succeeded may still be carrying
    // the pre-clear transcript. Invalidate it so it cannot overwrite the
    // cleared thread after this point.
    historySeqRef.current += 1;
    loadedIdentityKeyRef.current = identity;
    resolvedScopeRef.current = { identity, scope };
    sendIdentityKeyRef.current = null;
    setMessages([welcomeMessage()]);
  };

  // A pending answer belongs to the project it was sent under. If the user
  // moves to another conversation identity before it settles, stop it: the
  // old project's tokens must never be rendered (or confirmed) under the new
  // project's UI identity.
  useEffect(() => {
    if (!loading) return;
    const sentUnder = sendIdentityKeyRef.current;
    if (!sentUnder || sentUnder === projectIdentityKey) return;
    stopRequestedRef.current = true;
    setCancelling(true);
    setThinkingStep(null);
    abortController?.abort();
  }, [projectIdentityKey, loading, abortController]);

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
    if (abortController && !cancelling) {
      // Do NOT declare the surface idle here. The abort stops the reader; the
      // controller still has to unwind, and the transport still has to ask Rust
      // to terminate the provider stream. `handleSend`'s `finally` is the ONE
      // place that clears `loading`, so a second send cannot start before the
      // stopped turn has settled.
      stopRequestedRef.current = true;
      setCancelling(true);
      setThinkingStep(null);
      abortController.abort();

      // Bounded settlement: the normal path is `handleSend`'s `finally` (the
      // controller returns promptly once the signal is aborted and the Rust
      // stream is cancelled). If that has not happened in 30 s, the surface is
      // released with an explicit log rather than staying busy for ever. This
      // is a failure guard, not the mechanism that makes cancellation work.
      window.setTimeout(() => {
        if (!stopRequestedRef.current) return;
        console.warn(
          '[ChatInterface] Cancellation did not settle within 30s; releasing the surface'
        );
        stopRequestedRef.current = false;
        setLoading(false);
        setCancelling(false);
        setAbortController(null);
      }, 30_000);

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
    if ((!query.trim() && imagesToSend.length === 0) || loading || cancelling) return;

    // B2-C8 — the real submission boundary. A durable Clear is pending for the
    // conversation on screen, so NOTHING may be appended or dispatched into it.
    // Enter, the Send button and every programmatic caller reach this function;
    // the disabled DOM control is only the visible half of the guard.
    const identityAtStart = projectIdentityKey;
    if (useGlobalChatClearStore.getState().isClearing(displayedConversationIdentity)) {
      toast.warning(
        t('ai:clearChatInProgressTitle'),
        t('ai:clearChatInProgressMessage')
      );
      return;
    }

    // B2 project identity — resolve the ONE validated scope BEFORE displaying or
    // sending anything, and PIN it for this turn. The controller is handed the
    // effective id (not the raw route id), so a surface change that happens
    // while the turn runs cannot re-scope its history, tools, consent or
    // persistence. If the operator has already moved on, start nothing.
    let turnScope: TurnProjectScope;
    try {
      ({ scope: turnScope } = await resolveCurrentScope());
    } catch (error) {
      toast.error(t('ai:chatErrorPrefix', { error: String(error) }));
      return;
    }
    if (identityKeyRef.current !== identityAtStart) return;
    // An explicit project the app cannot read is a REFUSAL, not an implicit
    // portfolio turn: running it would persist the answer into the shared base
    // conversation under a project's UI label.
    if (turnScope.kind === 'invalid') {
      toast.error(t('ai:chatProjectScopeUnverified'));
      return;
    }
    const turnProjectId = turnScope.kind === 'project' ? turnScope.id : undefined;
    // The identity this turn will actually persist into. Re-check the pending
    // Clear against the RESOLVED identity: the surface may have changed while
    // the scope was being validated.
    const turnConversationIdentity = conversationStorageId(conversationId, turnProjectId);
    const storeAfterScope = useGlobalChatClearStore.getState();
    if (storeAfterScope.isClearing(turnConversationIdentity)) {
      toast.warning(
        t('ai:clearChatInProgressTitle'),
        t('ai:clearChatInProgressMessage')
      );
      return;
    }
    // Everything this turn writes belongs to this clear generation. A Clear
    // that succeeds during the vision pre-pass or the stream advances it and
    // makes this turn stale, even if the user returns to the same identity.
    const clearGenerationAtSend = storeAfterScope.getGeneration(turnConversationIdentity);
    const turnToken = ++turnTokenRef.current;
    activeTurnConversationIdentityRef.current = turnConversationIdentity;
    sendIdentityKeyRef.current = identityAtStart;

    stopRequestedRef.current = false;
    setCancelling(false);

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

    // The optimistic bubble is appended only AFTER the dispatch guard below.
    // A turn overtaken by a Clear therefore leaves no apparent submission and
    // the user's text stays in the composer.
    setLoading(true);

    const controller = new AbortController();
    setAbortController(controller);

    // The conversation identity is PINNED for this turn. A chunk that arrives
    // after the user has moved to another project must neither be rendered nor
    // synced to the new project's UI conversation. The clear generation is the
    // second half: a successful Clear of the SAME identity (including one that
    // completes after the user returns to it) makes this turn stale, and the
    // token makes a superseded turn unable to disturb a newer one.
    const turnStillCurrent = () =>
      turnTokenRef.current === turnToken &&
      identityKeyRef.current === identityAtStart &&
      useGlobalChatClearStore.getState().getGeneration(turnConversationIdentity) ===
        clearGenerationAtSend;

    try {
      // Vision pre-pass: convert image(s) → text using the best vision for the current
      // mode/provider, then feed the description into the normal text pipeline.
      let currentInput = effectiveQuery;
      if (imagesToSend.length > 0) {
        setThinkingStep(t('ai:analyzingImage'));
        try {
          const { cloudNativeVisionAvailable, describeImagesForChat } = await import(
            '../../lib/visionInput'
          );
          // Image bytes are protected content too. If cloud vision is
          // available, the SAME authorization boundary runs before the
          // pre-pass; a refusal reads the image with the local model instead
          // of silently sending it. The bar is the shared one.
          let allowCloudVision = false;
          let cloudVisionRecipients: import('../../lib/cloudConsent').CloudRecipient[] | undefined;
          // The image pre-pass is a cloud dispatch like any other: it must be
          // authorized for the SAME project the turn resolved. A standalone
          // page used to pass the missing route id here and ask for a
          // portfolio-scope image grant. If the project identity cannot be
          // verified, keep the image local rather than widening the request.
          if (cloudNativeVisionAvailable()) {
            try {
              const svc = getCloudService();
              const visionRequest = buildCloudDispatchRequest({
                provider: aiProvider,
                cloudProvider: svc.getProviderName(),
                cloudModel: svc.getModel(),
                recipients: cloudDispatchRecipients(),
                conversationId,
                projectId: turnScope.kind === 'project' ? turnScope.id : null,
                projectName: turnScope.kind === 'project' ? turnScope.name : undefined,
                trigger: 'vision',
                surface: 'interactive',
                content: '',
                imageDataUrls: imagesToSend,
                payload: [],
              });
              const gate = await authorizeCloudDispatchWithConsent(
                visionRequest,
                controller.signal
              );
              allowCloudVision = gate.allowed;
              cloudVisionRecipients = gate.authorization?.recipients;
              if (!gate.allowed && gate.outcome !== 'cancelled') {
                toast.info(t('ai:cloudVisionLocalNotice'));
              }
            } catch {
              allowCloudVision = false;
            }
          }
          if (controller.signal.aborted) return;
          const description = await describeImagesForChat(
            imagesToSend,
            (notice) => {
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
            },
            { allowCloud: allowCloudVision, allowedRecipients: cloudVisionRecipients }
          );
          if (description) {
            currentInput = `${effectiveQuery}\n\n[Attached image content — extracted by vision model:\n${description}\n]`;
          } else {
            currentInput = `${effectiveQuery}\n\n[Note: ${imagesToSend.length} image(s) were attached but could not be analyzed — vision model unavailable.]`;
          }
        } catch {
          currentInput = `${effectiveQuery}\n\n[Note: image analysis failed — vision model unavailable.]`;
        }
      }

      // DISPATCH-TIME RE-CHECK. A Clear can begin while this turn is running
      // the vision pre-pass. The turn was submitted before the Clear, but it
      // must not be dispatched into it: withdraw nothing (the optimistic bubble
      // has not been appended yet), send nothing, and say so. A successful
      // Clear has also advanced the generation, so an older turn can never
      // write into the emptied conversation.
      if (
        identityKeyRef.current !== identityAtStart ||
        turnTokenRef.current !== turnToken ||
        useGlobalChatClearStore.getState().isClearing(turnConversationIdentity) ||
        useGlobalChatClearStore.getState().getGeneration(turnConversationIdentity) !==
          clearGenerationAtSend
      ) {
        toast.warning(
          t('ai:clearChatInProgressTitle'),
          t('ai:clearChatInProgressMessage')
        );
        return;
      }

      // The turn is still current: it is now safe to display the user's message
      // and hand it to the model.
      if (!overrideQuery) {
        setMessages((prev) => [...prev, userMessage]);
        setInput('');
        setPendingImages([]); // clear attachments only once the turn is dispatched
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
        // The VALIDATED, pinned identity for this turn. A standalone register
        // page has no route id; passing the route id here made its history and
        // persistence portfolio-scoped while the prompt was project-scoped.
        projectId: turnProjectId,
        // M2 - the conversation the panel is DISPLAYING. The controller may
        // resolve a different project from the user's words; it must refuse
        // rather than save that turn into a different transcript. On the
        // portfolio this is `null`, which is an explicit portfolio scope.
        conversationProjectId: turnScope.kind === 'project' ? turnScope.id : null,
        forceCloud: !!useCloud,
        // Only a real chat surface may open the consent prompt. The controller
        // defaults to headless, which fails closed if this is ever omitted.
        cloudConsentSurface: 'interactive',
        cloudConsentConversationId: conversationId,
      });

      let fullContent = '';
      let finalResponse: any = null;
      let firstTokenTimestamp: Date | null = null;
      const streamStartTime = Date.now();
      for await (const chunk of stream) {
        if (!turnStillCurrent()) {
          controller.abort();
          return;
        }
        if (typeof chunk === 'string') {
          if (chunk && !tokenReceivedRef.current) {
            // First real token — clear the "still thinking" indicator
            tokenReceivedRef.current = true;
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

      if (finalResponse && !turnStillCurrent()) {
        controller.abort();
        return;
      }

      if (finalResponse) {
        const responseDurationMs = Date.now() - streamStartTime;
        // The final body must never silently erase what the stream already
        // showed — a timeout notice is the answer when the model produced
        // nothing, and the controller now persists the same text.
        const finalContent = resolveFinalAssistantContent(finalResponse.content, fullContent);
        setMessages((prev) => {
          const newMessages = [...prev];
          const lastIdx = newMessages.length - 1;
          newMessages[lastIdx] = {
            ...newMessages[lastIdx],
            content: finalContent,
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

        // The consent marker is a stream-only sentinel. The durable flag on
        // response metadata is what raises the consent bar after the final
        // content replaces the streamed text (and keeps the marker out of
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
            content: finalContent,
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

      // A turn that a successful Clear (or a newer turn) overtook must not add
      // an error bubble to the conversation now on screen. This is the
      // non-streaming completion path that can settle after the transcript was
      // emptied.
      if (!turnStillCurrent()) {
        controller.abort();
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
      // Only the turn that still owns the surface may release its busy state.
      // A Clear that invalidated this token has already released it; a newer
      // turn must never be marked idle by an older turn's finally.
      if (turnTokenRef.current === turnToken) {
        // A stopped turn that produced nothing leaves a bare assistant
        // placeholder. Remove it, but keep any partial text the user can still
        // read — and never touch a conversation this turn no longer owns.
        if (stopRequestedRef.current && turnStillCurrent()) {
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (last?.role === 'assistant' && !last.content) return prev.slice(0, -1);
            return prev;
          });
        }
        stopRequestedRef.current = false;
        setLoading(false);
        setCancelling(false);
        setThinkingStep(null);
        setAbortController(null);
        activeTurnConversationIdentityRef.current = null;
      }
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    // Enter is a submission path too: it reaches the SAME `handleSend`
    // boundary as the Send button, a programmatic call and an auto-send. The
    // disabled control is the visible barrier; `handleSend` is the authority.
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Accurate local-model preparation state while the first token is pending.
  // `null` for cloud/hybrid/after the first token — those keep the existing
  // indicator. No percentages and no invented progress.
  const localWaitKey = localModelWaitLabelKey({
    provider: aiProvider,
    warmingUp: warmupStatus.isWarmingUp,
    firstTokenReceived: tokenReceivedRef.current,
    cancelling,
    consentPending: !!pendingCloudConsent,
  });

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
            disabled={isClearingDisplayed}
            title={
              isClearingDisplayed
                ? t('ai:clearChatInProgress')
                : t('ai:clearChatHistoryTooltip')
            }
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
          //
          // EXCEPTION — an app-owned deterministic answer (B2 project overview).
          // There the tool result IS the answer, not a listing the model
          // summarised. `presentAssistantContent` owns that one rule, so the
          // body cannot be collapsed while the exact counts, priorities and
          // UNKNOWN disclosures sit behind a disclosure. The tool call still
          // renders in ToolCallSummary; the body stays whole.
          const presented = presentAssistantContent(
            message.content,
            message.toolCalls,
            message.metadata as Record<string, unknown> | undefined
          );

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
                  {localWaitKey
                    ? t(localWaitKey)
                    : thinkingStep || t('ai:thinkingEllipsis')}
                </span>
              </CardContent>
            </Card>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      <CloudConsentBar conversationId={conversationId} />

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
            disabled={loading || isClearingDisplayed || pendingImages.length >= MAX_IMAGES}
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
            placeholder={
              isClearingDisplayed
                ? t('ai:clearChatInProgress')
                : t('ai:chatInputPlaceholder')
            }
            className="min-h-[60px] max-h-[120px] resize-none"
            disabled={loading || isClearingDisplayed}
          />
          <Button
            onClick={() => {
              // The disabled attribute is the visible barrier. This handler is
              // the real submission path, so a Clear that races the click (or
              // any caller that bypasses the attribute) still reaches the
              // authoritative guard in `handleSend`.
              if (loading && !isClearingDisplayed) handleStop();
              else handleSend();
            }}
            disabled={
              cancelling ||
              isClearingDisplayed ||
              (!input.trim() && pendingImages.length === 0 && !loading)
            }
            size="icon"
            aria-label={
              isClearingDisplayed
                ? t('ai:clearChatInProgress')
                : cancelling
                  ? t('ai:cancelling')
                  : loading
                    ? t('ai:stopGeneration')
                    : t('ai:sendMessage')
            }
            className={`h-[60px] w-[60px] ${loading && !isClearingDisplayed ? 'bg-destructive hover:bg-destructive/90' : ''}`}
            title={
              isClearingDisplayed
                ? t('ai:clearChatInProgress')
                : cancelling
                  ? t('ai:cancelling')
                  : loading
                    ? t('ai:stopGeneration')
                    : t('ai:sendMessage')
            }
          >
            {isClearingDisplayed ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : loading ? (
              <Square className="h-5 w-5 fill-current" />
            ) : (
              <Send className="h-5 w-5" />
            )}
          </Button>
        </div>
        {isClearingDisplayed ? (
          <p
            className="text-xs text-primary mt-2 flex items-center gap-2"
            data-global-chat-clearing="true"
            aria-live="polite"
          >
            <Loader2 className="h-3 w-3 animate-spin" />
            {t('ai:clearChatInProgress')}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground mt-2">
            {t('ai:chatInputHint')}
          </p>
        )}
      </div>

      <ConfirmDialog
        open={showClearConfirm}
        onOpenChange={setShowClearConfirm}
        title={t('ai:clearChatHistoryTitle')}
        description={t('ai:clearChatHistoryDescription')}
        confirmText={t('ai:clear')}
        variant="destructive"
        loading={isClearingDisplayed}
        onConfirm={clearChat}
      />
    </div>
  );
}
