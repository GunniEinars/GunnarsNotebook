import { useState, useRef, useEffect, useMemo } from 'react';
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
  FileText,
  BookOpen,
  Link2,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Quote,
  Folder,
  Files,
  Globe2,
} from 'lucide-react';
// Note: AI Diagnostics and Debug features have been moved to Settings page
import type { AIProvider } from '@/shared/types';
import { agentController } from '@/renderer/lib/agentController';
import { getCloudService, initCloudServicesFromDB } from '@/renderer/lib/cloudProviderFactory';
import {
  authorizeCloudDispatchWithConsent,
  buildCloudDispatchRequest,
} from '../../lib/cloudConsent';
import { cloudDispatchRecipients } from '../../lib/cloudDestination';
import { usePendingCloudConsent } from '../../lib/useCloudConsent';
import { CloudConsentBar } from './CloudConsentBar';
import { CloudConsentStatus } from './CloudConsentStatus';
import { effectiveProviderLabel } from '../../lib/effectiveProvider';
import { ToolCallSummary } from './ToolCallSummary';
import { presentAssistantContent } from '../../lib/toolResultPresentation';
import { resolveFinalAssistantContent } from '../../lib/assistantFinalContent';
import { localModelWaitLabelKey } from '../../lib/localModelStatus';
import { tauriAdapter } from '@/renderer/lib/tauriAdapter';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useToast } from '../ui/toast';
import { appError, appWarn } from '../../store/useLogStore';

import type { ToolCall } from '@/shared/types';

import { useAiConversationStore } from '../../store/useAiConversationStore';
import { useAtlasProactiveStore } from '../../store/useAtlasProactiveStore';
import { useAtlasContextStore } from '../../store/useAtlasContextStore';
import { useAtlasPanelStore } from '../../store/useAtlasPanelStore';
import { useNotebookResultStore } from '../../store/useNotebookResultStore';
import { useNotebookChatStore } from '../../store/useNotebookChatStore';
import type { TurnProjectScope } from '../../lib/atlasRuntime/turnProjectScope';
import { InlineApproval } from './InlineApproval';
import { AtlasSourceLinks } from './AtlasSourceLinks';
import { MeetingReviewHandoff } from './MeetingReviewHandoff';
import { VerifiedConfirmations, ClaimCorrection } from './VerifiedConfirmations';
import { ReconciliationCoverageCard } from './ReconciliationCoverageCard';
import { JarvisWorkflowPanel } from './JarvisWorkflowPanel';
import { ArtifactEditPreview } from '../artifacts/ArtifactEditPreview';
import { MODELS } from '../../lib/models';
import { formatTime } from '../../lib/dateFormat';
import { notifyOperatorAtlasInteraction } from '../../lib/atlasInteractionSignal';
import { conversationStorageId } from '../../lib/conversationIdentity';
import { useGlobalChatClearStore } from '../../store/useGlobalChatClearStore';
import {
  GLOBAL_ATLAS_SURFACE,
  type AtlasSurfaceContext,
} from '../../lib/atlasSurfaceContext';
import {
  buildNotebookTurnPrompt,
  extractNotebookDocumentReferences,
  formatDocumentCitations,
} from '../../lib/notebookDocumentContext';
import { resolveNotebookSourceScope } from '../../lib/notebookSourceScope';
import { mergeHistoryWithLocal } from '../../lib/chatHistoryMerge';
import type { NotebookTurnOperation } from '../../lib/notebookTurnOperation';
import { notebookOperationInstruction } from '../../lib/notebookTurnOperation';
import { executeWithReasoningLoop } from '../../lib/reasoningLoop';
import {
  cloudNativeVisionAvailable,
  isImageDocument,
  renderAttachedImagesForPrompt,
  resolveDocumentsForVision,
  type ResolvedVisionImage,
} from '../../lib/visionInput';

interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  /**
   * STAGE 6 (B2) — the stable durable identity of this message. A live answer
   * carries the id of the row the controller persisted, so a truncated durable
   * copy and the complete in-memory answer reconcile as ONE turn.
   */
  messageId?: string;
  model?: string;
  agentName?: string;
  fromCache?: boolean;
  toolCalls?: ToolCall[];
  sources?: string[];
  status?: 'executing' | 'success' | 'error';
  metadata?: Record<string, any>;
  /**
   * Notebook document citations for THIS answer. Document names only — the
   * source of truth stays the knowledge base, never a copy in the transcript.
   */
  documentReferences?: string[];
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

export interface ChatInterfaceProps {
  /**
   * Where this mounted panel is standing. Defaults to the global Atlas panel;
   * the Notebook page passes `notebookSurface(...)`. The surface owns the
   * canonical conversation id, so the panel never invents one.
   */
  surface?: AtlasSurfaceContext;
}

export function ChatInterface({ surface = GLOBAL_ATLAS_SURFACE }: ChatInterfaceProps = {}) {
  const isNotebook = surface.kind === 'notebook';
  const knowledgeBaseId = surface.knowledgeBaseId;
  const notebookDocuments = surface.documents ?? [];
  const selectedDocuments = useMemo(
    () => surface.selectedDocuments ?? [],
    [surface.selectedDocuments]
  );
  /**
   * ONE scope decision for the visible surface. `sourceResolution.scope` is
   * what retrieval may actually read; `inScopeSelectedDocuments` is the checked
   * set only when the user chose the `documents` scope. A project-level
   * question therefore reads every linked Notebook even when an old checkbox
   * is still checked.
   */
  const sourceResolution = useMemo(
    () =>
      resolveNotebookSourceScope({
        scope: surface.sourceScope,
        knowledgeBaseId,
        projectId: isNotebook ? surface.projectId : undefined,
        selectedDocumentIds: selectedDocuments.map((doc) => doc.id),
      }),
    [surface.sourceScope, knowledgeBaseId, surface.projectId, isNotebook, selectedDocuments]
  );
  const inScopeSelectedDocuments =
    isNotebook && sourceResolution.scope === 'documents' ? selectedDocuments : [];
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
  // The Notebook surface carries its project explicitly; the global surface
  // keeps the existing route-or-standalone-page rule.
  const notebookProjectId = isNotebook ? surface.projectId : undefined;
  const projectIdentityKey = isNotebook
    ? `notebook|${knowledgeBaseId ?? ''}|${notebookProjectId ?? ''}`
    : `${routeProjectId ?? ''}|${surfaceProjectId ?? ''}`;
  const identityKeyRef = useRef(projectIdentityKey);
  identityKeyRef.current = projectIdentityKey;
  /**
   * The global surface's project label, resolved from the SAME scope the turn
   * uses. It is context, never authority, and it is re-read only when the
   * surface identity changes (not on every keystroke).
   */
  const [globalProjectLabel, setGlobalProjectLabel] = useState<string | null>(null);
  useEffect(() => {
    if (isNotebook || (!routeProjectId && !surfaceProjectId)) {
      // A portfolio surface has no project to resolve; the strip says
      // "All projects" without an IPC read.
      setGlobalProjectLabel(null);
      return;
    }
    let cancelled = false;
    agentController
      .resolveSurfaceProjectScope(routeProjectIdRef.current)
      .then((scope) => {
        if (cancelled) return;
        setGlobalProjectLabel(scope.kind === 'project' ? scope.name : null);
      })
      .catch(() => {
        if (!cancelled) setGlobalProjectLabel(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isNotebook, projectIdentityKey]);
  const routeProjectIdRef = useRef<string | undefined>(routeProjectId);
  routeProjectIdRef.current = routeProjectId;
  const notebookProjectIdRef = useRef<string | undefined>(notebookProjectId);
  notebookProjectIdRef.current = notebookProjectId;
  /** The validated scope for the identity currently on screen. */
  const resolvedScopeRef = useRef<{ identity: string; scope: TurnProjectScope } | null>(null);
  /** Monotonic guard: a slow history read may never overwrite a newer identity. */
  const historySeqRef = useRef(0);
  /** The in-flight history read, so a one-shot send waits for its identity. */
  const historyLoadPromiseRef = useRef<Promise<void>>(Promise.resolve());
  /**
   * A one-shot request fires exactly once per identity + nonce. The PAGE
   * tracker (`surface.oneShot.dispatch`) is the cross-remount authority; this
   * local key is only the fallback when a surface is mounted without one.
   */
  const autoSendHandledRef = useRef<string | null>(null);
  /** The one-shot nonce this instance is preparing, so unmount can release it. */
  const pendingOneShotClaimRef = useRef<number | null>(null);
  /**
   * True while this instance has already handed a one-shot request to
   * `handleSend`. An unmount before that point releases the claim (the one-shot
   * was never started); after it, the SHARED pre-dispatch owner carries the
   * turn across navigation and the claim must stay held until it commits or
   * refuses, or the same operation could be dispatched twice.
   */
  const oneShotInFlightRef = useRef(false);
  /**
   * The one-shot nonce THIS mount has already attempted. A refusal releases the
   * claim for a LATER mount (F2), but must not make this mount retry in a loop
   * every time the surface's busy state changes.
   */
  const oneShotAttemptedRef = useRef<number | null>(null);
  /** True only while THIS mounted instance may still dispatch a turn. */
  const liveInstanceRef = useRef(true);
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
  const { t } = useTranslation(['ai', 'common', 'notebook']);
  const toast = useToast();
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: isNotebook
        ? t('notebook:chatWelcomeMessage')
        : t('ai:welcomeGreetingChat'),
      timestamp: new Date(),
    },
  ]);
  const [input, setInput] = useState('');
  // Pending images for the next message (ephemeral — never persisted to DB)
  const [pendingImages, setPendingImages] = useState<Array<{ id: string; dataUrl: string }>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  // A page can OPEN this one global Atlas panel with a context-aware prefill.
  // It places text in the composer and sends nothing; the user still submits.
  const panelPrefill = useAtlasPanelStore((state) => state.prefill);
  const panelPrefillNonce = useAtlasPanelStore((state) => state.prefillNonce);
  const clearPanelPrefill = useAtlasPanelStore((state) => state.clearPrefill);
  const consumedPanelPrefillRef = useRef(0);
  useEffect(() => {
    if (isNotebook || !panelPrefill) return;
    if (panelPrefillNonce === consumedPanelPrefillRef.current) return;
    consumedPanelPrefillRef.current = panelPrefillNonce;
    setInput(panelPrefill);
    clearPanelPrefill(panelPrefillNonce);
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [isNotebook, panelPrefill, panelPrefillNonce, clearPanelPrefill]);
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
  // F5 — the SAME truthful ingest state the legacy Notebook panel shows. It is
  // read from the real ingest queue, so the badge appears only while work is
  // queued/running and never implies a second execution mode.
  const [hasActiveIngest, setHasActiveIngest] = useState(false);
  // The surface owns the canonical conversation id. Global Atlas stays
  // `default-main-chat`; Notebook stays `nb_<knowledgeBaseId>`.
  const conversationId = surface.conversationId;
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [notebookReasoningMode, setNotebookReasoningMode] = useState(false);
  const [showNotebookDocuments, setShowNotebookDocuments] = useState(false);

  // B2-C8 — the conversation identity this panel is DISPLAYING, in the SAME
  // canonical form the durable row, the controller's clear epoch and
  // `agentController.clearContext` use. The route project wins over a standalone
  // page's published surface project, exactly as `resolveTurnProjectScope`
  // does; the portfolio has no project and uses the base id.
  const displayedProjectId = isNotebook
    ? notebookProjectId || undefined
    : routeProjectId || surfaceProjectId || undefined;
  const displayedConversationIdentity = conversationStorageId(
    conversationId,
    displayedProjectId
  );
  // ── F1 — the Notebook surface's conversation is OWNED by the shared store ──
  //
  // The legacy panel already keeps its stream in `useNotebookChatStore`, whose
  // `for await` loop runs at module scope. The unified surface joins that ONE
  // owner instead of holding the reader in component-local state, so an
  // ordinary navigation does not abort a dispatched turn and a remount reads
  // the SAME progress and answer from the same bucket. The global surface keeps
  // its existing local state (and does not touch this store).
  const notebookMessages = useNotebookChatStore((state) =>
    isNotebook ? state.messagesByConversation[displayedConversationIdentity] : undefined
  );
  const notebookStreaming = useNotebookChatStore((state) =>
    isNotebook ? state.isStreaming[displayedConversationIdentity] === true : false
  );
  /**
   * A submitted turn for THIS identity is still preparing (RAG, document reads,
   * vision, map-reduce) and has not reached the controller yet. It is owned by
   * the shared store, so a remounted panel still sees the surface as busy and
   * can Stop it even though the initiating component is gone.
   */
  const notebookPreparing = useNotebookChatStore((state) =>
    isNotebook ? !!state.pendingTurnByConversation[displayedConversationIdentity] : false
  );
  const notebookPendingResponse = useNotebookChatStore((state) =>
    isNotebook ? state.pendingResponse[displayedConversationIdentity] : undefined
  );
  // A durable Clear is pending for THIS identity. Only this conversation is
  // blocked; another project or the portfolio remains fully available.
  const globalClearingDisplayed = useGlobalChatClearStore(
    (state) =>
      (state.clearingByIdentity[displayedConversationIdentity] ?? 0) > 0
  );
  // F3 — the Notebook store carries the SAME in-flight Clear truth for the
  // legacy panel, so a Clear started there blocks the unified surface too.
  const notebookClearingDisplayed = useNotebookChatStore(
    (state) =>
      isNotebook && (state.clearingByConversation[displayedConversationIdentity] ?? 0) > 0
  );
  const isClearingDisplayed = globalClearingDisplayed || notebookClearingDisplayed;

  // Ensure shared conversation store has this conversation. The KIND is the
  // surface's, and a Notebook conversation carries its knowledge base, so the
  // two surfaces never overwrite each other's shared-context metadata.
  useEffect(() => {
    useAiConversationStore
      .getState()
      .getOrCreateConversation(
        conversationId,
        isNotebook ? 'notebook' : 'chat',
        undefined,
        knowledgeBaseId
      );
    useAiConversationStore.getState().setActiveConversation(conversationId);
    if (isNotebook) {
      useAiConversationStore.getState().updateSharedContext({ knowledgeBaseId });
    }
  }, [conversationId, knowledgeBaseId, isNotebook]);

  // Atlas can post here on its own — a proactive finding or routine narration
  // from the autonomous loop, not a reply to something typed here. This panel
  // stays mounted for the app's life (Layout only CSS-slides it), so a plain
  // subscription is enough — no "queue while closed" dance needed.
  //
  // PROACTIVE MESSAGES BELONG TO THE GLOBAL FEED. The Notebook surface is a
  // document workspace, not the autonomous feed, so it never absorbs them.
  const proactiveSeenRef = useRef(0);
  useEffect(() => {
    if (isNotebook) return;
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
  }, [isNotebook]);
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
  /**
   * F1/F3 — the identity this component has a dispatch IN FLIGHT for, set
   * synchronously before the first await. `loading` alone is set after the
   * project scope resolves, so two clicks in the same tick could both pass it;
   * this ref closes that window and keeps the "one turn per identity" rule.
   */
  const sendInFlightIdentityRef = useRef<string | null>(null);

  // F1 — what "busy" means for the surface ON SCREEN. A stream owned by another
  // Notebook/project identity must not block this one, and a dispatched turn
  // that is still running after a remount must keep its own surface busy.
  const showLoading = isNotebook
    ? notebookStreaming ||
      notebookPreparing ||
      (loading && sendIdentityKeyRef.current === projectIdentityKey)
    : loading;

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

  // A dispatched Notebook turn settles in the shared store, not in this
  // component's `handleSend` (which returned at hand-off). Release the local
  // "cancelling" label when the owned stream reaches its terminal state.
  useEffect(() => {
    if (isNotebook && !notebookStreaming && !notebookPreparing) setCancelling(false);
  }, [isNotebook, notebookStreaming, notebookPreparing]);

  // F1/F5 — first-token truth after a remount: the store already holds the
  // partial text, so the wait label must stop claiming the model has not
  // answered. Same derivation the legacy panel uses.
  useEffect(() => {
    if (!isNotebook || !notebookStreaming || tokenReceivedRef.current) return;
    const last = notebookMessages?.[notebookMessages.length - 1];
    if (last?.role === 'assistant' && last.content) {
      tokenReceivedRef.current = true;
    }
  }, [isNotebook, notebookStreaming, notebookMessages]);

  // Only the LIVE instance may START a turn (F2/F7). An unmounted panel whose
  // one-shot has not yet reached `handleSend` must not send it after the other
  // surface has taken over — the claim is released so that surface can.
  //
  // A turn that HAS reached `handleSend` is owned by the shared pre-dispatch
  // record instead; unmount no longer abandons it, so its one-shot claim must
  // stay held until it commits or refuses. Releasing it here would let the
  // remounted surface dispatch the SAME operation a second time.
  useEffect(() => {
    liveInstanceRef.current = true;
    const dispatch = surface.oneShot?.dispatch;
    return () => {
      liveInstanceRef.current = false;
      const claimed = pendingOneShotClaimRef.current;
      if (dispatch && claimed !== null && !oneShotInFlightRef.current) {
        dispatch.release(claimed);
        pendingOneShotClaimRef.current = null;
      }
    };
  }, [surface.oneShot?.dispatch]);

  const welcomeText = isNotebook
    ? t('notebook:chatWelcomeMessage')
    : t('ai:welcomeGreetingChat');

  const welcomeMessage = (): Message => ({
    role: 'assistant',
    content: welcomeText,
    timestamp: new Date(),
  });

  const messageFromHistory = (m: any): Message => ({
    role: m.role as 'user' | 'assistant' | 'system',
    kind: m.kind,
    messageId: typeof m.messageId === 'string' ? m.messageId : undefined,
    content: m.content,
    timestamp: new Date(),
    agentName: m.agentName,
    model: m.model,
    sources: m.sources || [],
    documentReferences: m.documentReferences,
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
    const scope = isNotebook
      ? await agentController.resolveSurfaceProjectScope(
          undefined,
          notebookProjectIdRef.current ?? null
        )
      : await agentController.resolveSurfaceProjectScope(routeProjectIdRef.current);
    const resolved = { identity, scope };
    resolvedScopeRef.current = resolved;
    return resolved;
  };

  // Load history when the conversation IDENTITY changes — on mount, on a
  // project-page navigation, and when a standalone page selects or clears its
  // project row. Strip stale cloud-consent markers.
  //
  // F1 — for the Notebook surface the loaded thread is written into the SHARED
  // store bucket for this identity, and a bucket that already holds content
  // (including an in-flight turn restored after navigation) is never
  // overwritten by a durable read.
  useEffect(() => {
    const seq = ++historySeqRef.current;
    let cancelled = false;
    const identity = projectIdentityKey;
    const notebookKey = displayedConversationIdentity;
    // The generation this read belongs to. A successful durable Clear of the
    // same identity advances it; from that moment this read is stale and must
    // not write the pre-clear transcript back into the cleared conversation.
    const notebookGenerationAtStart = isNotebook
      ? useNotebookChatStore.getState().getTranscriptGeneration(notebookKey)
      : 0;

    // A different identity is now on screen. The global surface resets its
    // local transcript. The Notebook surface deliberately KEEPS every identity's
    // bucket: switching to project B must not erase project A's in-flight turn,
    // which is exactly the progress the user sees when they return to A.
    if (loadedIdentityKeyRef.current !== identity) {
      loadedIdentityKeyRef.current = identity;
      resolvedScopeRef.current = null;
      if (!isNotebook) setMessages([welcomeMessage()]);
    }

    const loadHistory = async () => {
      try {
        console.log('[ChatInterface] Loading history for:', conversationId, identity);
        const { scope } = await resolveCurrentScope();
        if (cancelled || seq !== historySeqRef.current) return;

        // An explicit identity that cannot be read is fail-closed: do not fall
        // back to the portfolio transcript under a project's UI label.
        if (scope.kind === 'invalid') {
          if (!isNotebook) setMessages([welcomeMessage()]);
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
        if (isNotebook) {
          const store = useNotebookChatStore.getState();
          // A Clear that settled while this read was in flight owns the newer
          // truth; the read carries the conversation that no longer exists.
          if (store.getTranscriptGeneration(notebookKey) !== notebookGenerationAtStart) return;
          // A turn may have been dispatched while the durable read was in
          // flight, or the bucket may hold a completed transcript from a
          // remount. The merge preserves the active/newer turn and keeps each
          // durable message once.
          const current = store.getMessages(notebookKey);
          store.setMessages(notebookKey, mergeHistoryWithLocal(formattedMessages, current));
        } else {
          setMessages((current) => {
            // The initial welcome bubble is a placeholder, not a turn. Drop it
            // before merging so the loaded history is not preceded by it.
            const local = current.filter(
              (message) => !(message.role === 'assistant' && message.content === welcomeText)
            );
            const merged = mergeHistoryWithLocal(formattedMessages, local);
            return merged.length > 0 ? merged : [welcomeMessage()];
          });
        }
      } catch (error) {
        if (cancelled || seq !== historySeqRef.current) return;
        console.error('Failed to load chat history:', error);
        if (!isNotebook) setMessages([welcomeMessage()]);
      }
    };
    historyLoadPromiseRef.current = loadHistory();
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

  // A template or Studio prompt is placed in the composer WITHOUT sending — the
  // same contract the existing Notebook panel has. It is REVIEWED by the user.
  useEffect(() => {
    const initialQuery = surface.oneShot?.initialQuery;
    if (!isNotebook || !initialQuery?.trim()) return;
    setInput(initialQuery);
  }, [surface.oneShot?.initialQuery, isNotebook]);

  // The Notebook page's "Ask ATLAS" action opens the dock and asks the surface
  // to put the cursor in the composer. It is presentation only: no send, no
  // identity change and no authority. `requestAnimationFrame` waits for the
  // dock's mount animation to lay the textarea out before focusing it.
  useEffect(() => {
    if (!isNotebook || !surface.focusRequestNonce) return;
    const frame = requestAnimationFrame(() => composerRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [surface.focusRequestNonce, isNotebook]);

  // A Results-panel operation is a typed, app-owned request and DOES send. It
  // must wait for the identity's history load, then fire exactly once per
  // operation and never into an identity the user has left.
  //
  // PHASE A F2 — the consumed state is the PAGE tracker, not a component ref:
  // switching to the legacy panel and back unmounts this component, and a local
  // ref would allow the same operation to dispatch again. The panel CLAIMS the
  // nonce while preparing and COMMITS only when the request reaches the
  // controller; a pre-dispatch refusal releases it for a valid retry.
  useEffect(() => {
    const oneShot = surface.oneShot;
    if (!isNotebook || !oneShot?.autoSendNonce || !oneShot.autoSendQuery?.trim()) return;
    // A turn already running owns the surface. Wait until it settles. This is
    // the identity-SCOPED busy state: a stream running for another Notebook
    // project does not block this one.
    if (showLoading || cancelling) return;
    const nonce = oneShot.autoSendNonce;
    const dispatch = oneShot.dispatch;
    const identityAtStart = projectIdentityKey;
    // This mount attempts a given nonce at most once. A pre-dispatch refusal
    // releases the PAGE claim so a LATER mount may dispatch it; retrying it
    // here would loop on every busy-state change of this same surface.
    if (oneShotAttemptedRef.current === nonce) return;
    if (dispatch) {
      if (dispatch.isHandled(nonce)) return;
      if (!dispatch.claim(nonce)) return;
      pendingOneShotClaimRef.current = nonce;
    } else {
      const handlerKey = `${identityAtStart}|${nonce}`;
      if (autoSendHandledRef.current === handlerKey) return;
      autoSendHandledRef.current = handlerKey;
    }
    let dispatched = false;
    const releaseClaim = () => {
      if (dispatch && pendingOneShotClaimRef.current === nonce) {
        dispatch.release(nonce);
        pendingOneShotClaimRef.current = null;
      }
    };
    void (async () => {
      await historyLoadPromiseRef.current;
      if (identityKeyRef.current !== identityAtStart || !liveInstanceRef.current) {
        releaseClaim();
        return;
      }
      // From here the turn belongs to the shared pre-dispatch owner: an
      // unmount must not release the claim until `handleSend` commits it or
      // refuses before dispatch.
      oneShotAttemptedRef.current = nonce;
      oneShotInFlightRef.current = true;
      try {
        await handleSend(
          oneShot.autoSendQuery,
          undefined,
          oneShot.operation ?? undefined,
          () => {
            dispatched = true;
            if (dispatch) {
              dispatch.commit(nonce);
              pendingOneShotClaimRef.current = null;
            }
          }
        );
        if (!dispatched) releaseClaim();
      } finally {
        oneShotInFlightRef.current = false;
      }
    })();
    // The nonce, identity and page tracker are the inputs. `handleSend` reads
    // the current render's setters; re-running on every render would double-send.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    surface.oneShot?.autoSendNonce,
    surface.oneShot?.dispatch,
    isNotebook,
    projectIdentityKey,
    showLoading,
    cancelling,
  ]);

  // F1 — consume the FINAL AgentResponse of a Notebook stream that was owned by
  // the shared store. This runs whether the stream completed while this panel
  // was mounted or while it was away; a pending response is applied exactly
  // once, only to the identity it belongs to, and only if that identity's
  // transcript still owns it (a durable Clear removes it).
  useEffect(() => {
    if (!isNotebook) return;
    const key = displayedConversationIdentity;
    const finalResponse = notebookPendingResponse;
    if (!finalResponse) return;
    const store = useNotebookChatStore.getState();
    if (store.pendingResponse[key] !== finalResponse) return;
    store.clearPendingResponse(key);

    const current = store.getMessages(key);
    if (current.length === 0) return; // cleared while the response was in flight
    const last = current[current.length - 1];
    if (last.role !== 'assistant') return;

    const streamed = last.content;
    const finalContent = resolveFinalAssistantContent(finalResponse.content, streamed);
    // A project-scoped retrieval may have read a document in another linked
    // Notebook folder. The controller publishes those owning names; cite one
    // only when the answer actually mentions it.
    const retrievedReferences = Array.isArray(
      finalResponse.metadata?.documentReferences
    )
      ? (finalResponse.metadata!.documentReferences as unknown[]).filter(
          (name): name is string => typeof name === 'string'
        )
      : [];
    const citedDocumentReferences = extractNotebookDocumentReferences(finalContent, [
      ...(inScopeSelectedDocuments.length > 0
        ? inScopeSelectedDocuments
        : notebookDocuments),
      ...retrievedReferences.map((name) => ({ name })),
    ]);
    const responseDurationMs =
      typeof last.metadata?.responseDurationMs === 'number'
        ? (last.metadata.responseDurationMs as number)
        : undefined;
    // Phase B — the durable ids this turn was persisted under. They are what
    // make the complete in-memory answer and its truncated durable row ONE
    // turn after a remount (`lib/chatHistoryMerge.ts`).
    const turnMessageIds = finalResponse.metadata?.turnMessageIds as
      | { userMessageId?: string; assistantMessageId?: string; correctionMessageId?: string }
      | undefined;
    const assistantMessageId =
      typeof turnMessageIds?.assistantMessageId === 'string'
        ? turnMessageIds.assistantMessageId
        : last.messageId;

    const nextMessages = [...current.slice(0, -1), {
      ...last,
      messageId: assistantMessageId,
      content: finalContent,
      agentName: finalResponse.agentName,
      model: finalResponse.agentName,
      fromCache: finalResponse.metadata?.fromCache || false,
      sources: finalResponse.sources,
      toolCalls: finalResponse.toolCalls,
      documentReferences:
        citedDocumentReferences.length > 0 ? citedDocumentReferences : undefined,
      metadata: {
        ...(finalResponse.metadata || {}),
        ...(responseDurationMs !== undefined ? { responseDurationMs } : {}),
      },
    }];
    // The operator message this turn belongs to. An id is never invented here:
    // it is copied from the durable entry the controller just wrote.
    if (typeof turnMessageIds?.userMessageId === 'string') {
      for (let i = nextMessages.length - 2; i >= 0; i -= 1) {
        if (nextMessages[i].role !== 'user') continue;
        if (!nextMessages[i].messageId) {
          nextMessages[i] = { ...nextMessages[i], messageId: turnMessageIds.userMessageId };
        }
        break;
      }
    }
    store.setMessages(key, nextMessages);

    // Sync to the shared conversation store for cross-context continuity. The
    // durable Notebook transcript is written by the controller; this is the
    // in-memory mirror the other surfaces read.
    try {
      useAiConversationStore.getState().addMessage(conversationId, {
        role: 'assistant',
        content: finalContent,
        timestamp: Date.now(),
        model: finalResponse.agentName,
        toolCalls: finalResponse.toolCalls?.map((tc: any) => ({
          name: tc.name,
          args: tc.args,
          ...(tc.resultContent ? { resultContent: tc.resultContent } : {}),
        })),
        sources: finalResponse.sources,
      });
    } catch {
      // Shared store sync is non-critical
    }

    // React to what the turn ALREADY created. Never re-execute a tool.
    if (finalResponse.toolCalls && finalResponse.toolCalls.length > 0) {
      for (const toolCall of finalResponse.toolCalls) {
        const toolMeta = toolCall.resultMetadata as Record<string, any> | undefined;
        if (toolMeta?.sessionId && surface.onScaffoldSessionCreated) {
          const scaffoldProjectId =
            toolMeta.projectId ||
            (toolMeta.isCreateProjectFromDocs ? toolMeta.projectId : surface.projectId);
          if (scaffoldProjectId) {
            surface.onScaffoldSessionCreated(toolMeta.sessionId, scaffoldProjectId);
          }
        }
      }
    }
    // The spread values identify the surface the response belongs to; the
    // pending object itself is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookPendingResponse, displayedConversationIdentity, isNotebook]);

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
    // F3 — mirror the in-flight Clear into the Notebook store, which is the
    // legacy panel's authority for this SAME canonical identity. Both surfaces
    // then see one Clear truth; a failed Clear touches neither conversation.
    if (isNotebook) {
      useNotebookChatStore.getState().beginConversationClear(storageIdentity);
    }
    setShowClearConfirm(false);

    // A clear during an in-flight turn (including one waiting on cloud
    // consent) must stop that turn before its transcript is erased. The
    // Notebook stream is owned by the shared store, so it is stopped through
    // that owner; a pre-dispatch turn still has a local controller.
    if (isNotebook) {
      const notebookStore = useNotebookChatStore.getState();
      notebookStore.cancelStream(storageIdentity);
      // A turn still PREPARING for this identity belongs to the conversation
      // being erased too. Stop it at the same boundary as a dispatched stream:
      // its generation check then refuses any late dispatch or late write. The
      // durable success path also aborts it, but Clear must not depend on the
      // durable result to stop work for a conversation the user is clearing.
      notebookStore.requestPendingTurnStop(storageIdentity);
    }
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
        scope = isNotebook
          ? await agentController.resolveSurfaceProjectScope(
              undefined,
              notebookProjectIdRef.current ?? null
            )
          : await agentController.resolveSurfaceProjectScope(routeProjectIdRef.current);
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
      if (isNotebook) {
        // The legacy panel reads `useNotebookChatStore`; advance ITS generation
        // and drop its cached bucket for the SAME identity, so switching back
        // after a Clear cannot display the deleted transcript.
        const notebookStore = useNotebookChatStore.getState();
        if (succeeded) notebookStore.recordConversationCleared(storageIdentity);
        notebookStore.endConversationClear(storageIdentity);
      }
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

  // A pending GLOBAL answer belongs to the project it was sent under. If the
  // user moves to another conversation identity before it settles, stop it: the
  // old project's tokens must never be rendered (or confirmed) under the new
  // project's UI identity.
  //
  // The Notebook surface is deliberately exempt. Its turn is PINNED to the
  // identity it resolved and writes only into that identity's bucket (the
  // dispatched stream is owned by the shared store), so leaving the page or
  // switching project is ordinary navigation, not a cancellation — the same
  // rule F1 already applies to a live Notebook stream. The pre-dispatch record
  // is what Stop and Clear reach; the visible surface never re-scopes the turn.
  useEffect(() => {
    if (isNotebook || !loading) return;
    const sentUnder = sendIdentityKeyRef.current;
    if (!sentUnder || sentUnder === projectIdentityKey) return;
    stopRequestedRef.current = true;
    setCancelling(true);
    setThinkingStep(null);
    abortController?.abort();
  }, [isNotebook, projectIdentityKey, loading, abortController]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, notebookMessages]);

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

  // F5 — poll the REAL ingest queue, exactly as the legacy panel does, so the
  // fast-mode badge reflects queued/running work and nothing else. Navigator
  // stays out of the execution path: this is a truthful indicator only.
  useEffect(() => {
    if (!isNotebook) {
      setHasActiveIngest(false);
      return;
    }
    let cancelled = false;
    const checkIngest = async () => {
      try {
        const jobs: any[] =
          (await tauriAdapter.invoke<any>('ingestJob:list', { limit: 10 })) || [];
        if (!cancelled) {
          setHasActiveIngest(
            jobs.some((job: any) => job.status === 'queued' || job.status === 'running')
          );
        }
      } catch {
        if (!cancelled) setHasActiveIngest(false);
      }
    };
    checkIngest();
    const interval = setInterval(checkIngest, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [isNotebook]);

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
    if (cancelling) return;
    // F1 — the active Notebook stream is owned by the shared store, so Stop
    // reaches it even after a navigation/remount, when this component no longer
    // holds the controller that started it. The identity is the one ON SCREEN
    // (a Stop click always belongs to the visible surface); a stream running
    // for another Notebook/project is deliberately untouched.
    const notebookStopIdentity =
      isNotebook &&
      useNotebookChatStore.getState().isStreaming[displayedConversationIdentity]
        ? displayedConversationIdentity
        : null;
    // A submitted turn may still be PREPARING and owned by the shared store —
    // including one submitted by a panel that has since unmounted. Stop must
    // reach it from HERE, because this component holds no controller for it.
    const notebookPendingIdentity =
      isNotebook &&
      useNotebookChatStore.getState().getPendingTurn(displayedConversationIdentity)
        ? displayedConversationIdentity
        : null;
    if (!abortController && !notebookStopIdentity && !notebookPendingIdentity) return;

    // Do NOT declare the surface idle here. Both owners settle their own state
    // (`handleSend` for a pre-dispatch turn, the store's `finally` for a
    // dispatched one), so a second send cannot start before the stopped turn
    // has unwound.
    stopRequestedRef.current = true;
    setCancelling(true);
    setThinkingStep(null);
    if (notebookStopIdentity) {
      useNotebookChatStore.getState().cancelStream(notebookStopIdentity);
    }
    if (notebookPendingIdentity) {
      useNotebookChatStore.getState().requestPendingTurnStop(notebookPendingIdentity);
    }
    // The exact pre-dispatch record this Stop targeted, captured AFTER the stop
    // flag was applied. The bounded fallback below may only release THIS
    // record; a legitimate NEW turn that starts for the same identity while the
    // timer is pending must never be released by it.
    const stoppedPendingTurn = notebookPendingIdentity
      ? useNotebookChatStore.getState().getPendingTurn(notebookPendingIdentity)
      : undefined;
    abortController?.abort();

    // Bounded settlement: the normal path is the owner's settlement. If that
    // has not happened in 30 s, the surface is released with an explicit log
    // rather than staying busy for ever. This is a failure guard, not the
    // mechanism that makes cancellation work.
    window.setTimeout(() => {
      if (!stopRequestedRef.current) return;
      console.warn(
        '[ChatInterface] Cancellation did not settle within 30s; releasing the surface'
      );
      stopRequestedRef.current = false;
      // A preparation that still owns the shared window after this long is
      // released from ownership (not silently dispatched later): its own
      // dispatch gate then refuses, and a new send can proceed. The preparation
      // itself is already aborted; this is the failure guard, not the mechanism.
      if (notebookPendingIdentity && stoppedPendingTurn) {
        const pending = useNotebookChatStore.getState().getPendingTurn(notebookPendingIdentity);
        if (pending && pending === stoppedPendingTurn) {
          useNotebookChatStore.getState().endPendingTurn(notebookPendingIdentity, pending.id);
        }
      }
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
    if (notebookStopIdentity) {
      const store = useNotebookChatStore.getState();
      // Drop a placeholder that never received a token, then record the Stop in
      // the same bucket. Partial text is kept — the user can still read it.
      store.removeLastIfEmpty(notebookStopIdentity);
      store.appendMessage(notebookStopIdentity, systemMessage);
    } else if (!isNotebook) {
      setMessages((prev) => [...prev, systemMessage]);
    }
    // A PRE-DISPATCH Notebook Stop writes nothing to the transcript: no turn
    // reached the controller, so a "cancelled" bubble would shadow the durable
    // history the remounted panel is about to read.
  };

  const handleSend = async (
    overrideQuery?: string,
    useCloud?: boolean,
    operation?: NotebookTurnOperation,
    onDispatched?: () => void
  ) => {
    const query = overrideQuery || input;
    // Images only apply to fresh user input (not cloud-retry / override sends)
    const imagesToSend = !overrideQuery ? pendingImages.map((p) => p.dataUrl) : [];
    const sendClaimKey = displayedConversationIdentity;
    // The identity-scoped busy state plus a synchronous same-tick claim: two
    // sends for the SAME conversation can never both start, while another
    // Notebook project (or the portfolio) stays independent.
    if (
      (!query.trim() && imagesToSend.length === 0) ||
      showLoading ||
      cancelling ||
      sendInFlightIdentityRef.current === sendClaimKey
    ) {
      return;
    }
    sendInFlightIdentityRef.current = sendClaimKey;
    const releaseSendClaim = () => {
      if (sendInFlightIdentityRef.current === sendClaimKey) {
        sendInFlightIdentityRef.current = null;
      }
    };

    // B2-C8 — the real submission boundary. A durable Clear is pending for the
    // conversation on screen, so NOTHING may be appended or dispatched into it.
    // Enter, the Send button and every programmatic caller reach this function;
    // the disabled DOM control is only the visible half of the guard.
    const identityAtStart = projectIdentityKey;
    // F3 — ONE Clear truth: the unified surface uses the global registry, the
    // legacy panel uses the Notebook store. A Clear on either blocks both.
    const isClearingIdentity = (identity: string) =>
      useGlobalChatClearStore.getState().isClearing(identity) ||
      (isNotebook && useNotebookChatStore.getState().isConversationClearing(identity));
    if (isClearingIdentity(displayedConversationIdentity)) {
      releaseSendClaim();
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
      releaseSendClaim();
      toast.error(t('ai:chatErrorPrefix', { error: String(error) }));
      return;
    }
    if (identityKeyRef.current !== identityAtStart) {
      releaseSendClaim();
      return;
    }
    // An explicit project the app cannot read is a REFUSAL, not an implicit
    // portfolio turn: running it would persist the answer into the shared base
    // conversation under a project's UI label.
    if (turnScope.kind === 'invalid') {
      releaseSendClaim();
      toast.error(t('ai:chatProjectScopeUnverified'));
      return;
    }
    const turnProjectId = turnScope.kind === 'project' ? turnScope.id : undefined;
    // The identity this turn will actually persist into. Re-check the pending
    // Clear against the RESOLVED identity: the surface may have changed while
    // the scope was being validated.
    const turnConversationIdentity = conversationStorageId(conversationId, turnProjectId);
    const storeAfterScope = useGlobalChatClearStore.getState();
    if (
      storeAfterScope.isClearing(turnConversationIdentity) ||
      (isNotebook &&
        useNotebookChatStore
          .getState()
          .isConversationClearing(turnConversationIdentity))
    ) {
      releaseSendClaim();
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
    // The Notebook bucket has its own generation, advanced by the same
    // successful Clear (both panels mirror the clear into both registries).
    // Capture it separately so this turn's transcript writes are judged against
    // the owner that actually holds the transcript.
    const notebookGenerationAtSend = isNotebook
      ? useNotebookChatStore.getState().getTranscriptGeneration(turnConversationIdentity)
      : 0;
    const turnToken = ++turnTokenRef.current;
    activeTurnConversationIdentityRef.current = turnConversationIdentity;
    sendIdentityKeyRef.current = identityAtStart;

    stopRequestedRef.current = false;
    setCancelling(false);

    // This turn's transport is created BEFORE preparation, so the shared
    // pre-dispatch owner can abort it from a Stop issued by a DIFFERENT mounted
    // panel (or none, after navigation).
    const controller = new AbortController();
    // The turn is now SUBMITTED. For the Notebook surface its pre-dispatch
    // window is owned by the shared store, not by this component: an ordinary
    // navigation/unmount during prompt preparation must not abandon a turn the
    // user already sent, while Stop and a durable Clear still reach it through
    // the same owner.
    if (isNotebook) {
      const ownsPreDispatch = useNotebookChatStore
        .getState()
        .beginPendingTurn(turnConversationIdentity, turnToken, () => controller.abort());
      if (!ownsPreDispatch) {
        // One active operation per canonical conversation identity. The text
        // stays in the composer; nothing was displayed or sent.
        releaseSendClaim();
        activeTurnConversationIdentityRef.current = null;
        sendIdentityKeyRef.current = null;
        return;
      }
    }
    /** True once this turn has crossed the controller dispatch boundary. */
    let dispatchedTurn = false;
    /** True when the turn legitimately completed WITHOUT dispatch (load failure). */
    let settledWithoutDispatch = false;

    // If only images were attached with no text, use a sensible default ask
    const effectiveQuery =
      query.trim() || (imagesToSend.length > 0 ? 'Please analyze the attached image(s).' : '');

    // A real operator turn has begun. Announce it BEFORE any model call so the
    // proactive loop stands down before it can plan or write — pausing after a
    // tool finished would be too late to prevent one. This never cancels or
    // delays the interactive turn itself.
    notifyOperatorAtlasInteraction(isNotebook ? 'notebook_chat' : 'global_chat');

    // The typed, app-owned operation (Results-panel actions) is authority; the
    // query can be prior model analysis. A plain turn's text is its authority.
    const authorityUserMessage = operation
      ? notebookOperationInstruction(operation)
      : effectiveQuery;

    // Displayed/persisted user message: original text + a lightweight image marker.
    // Raw image bytes are NEVER stored — only this text marker survives.
    const displayContent =
      authorityUserMessage +
      (imagesToSend.length > 0
        ? `\n\n*📎 ${imagesToSend.length} image${imagesToSend.length > 1 ? 's' : ''} attached*`
        : '');

    const userMessage: Message = {
      role: 'user',
      content: displayContent,
      timestamp: new Date(),
      // F5 parity — the legacy turn records which documents the request was
      // built from, so the user-visible turn shows the same source names.
      ...(isNotebook
        ? { documentReferences: inScopeSelectedDocuments.map((document) => document.name) }
        : {}),
    };

    // The optimistic bubble is appended only AFTER the dispatch guard below.
    // A turn overtaken by a Clear therefore leaves no apparent submission and
    // the user's text stays in the composer.
    setLoading(true);
    setAbortController(controller);

    const notebookPreDispatchOwned = () =>
      useNotebookChatStore.getState().isPendingTurnCurrent(turnConversationIdentity, turnToken);
    const notebookPreDispatchStopped = () =>
      useNotebookChatStore.getState().isPendingTurnStopped(turnConversationIdentity, turnToken);
    const clearGenerationsCurrent = () =>
      useGlobalChatClearStore.getState().getGeneration(turnConversationIdentity) ===
        clearGenerationAtSend &&
      (!isNotebook ||
        useNotebookChatStore.getState().getTranscriptGeneration(turnConversationIdentity) ===
          notebookGenerationAtSend);

    // The conversation identity is PINNED for this turn. A chunk that arrives
    // after the user has moved to another project must neither be rendered nor
    // synced to the new project's UI conversation. The clear generation is the
    // second half: a successful Clear of the SAME identity (including one that
    // completes after the user returns to it) makes this turn stale, and the
    // token makes a superseded turn unable to disturb a newer one.
    //
    // The Notebook surface's liveness is the SHARED pre-dispatch record, not
    // the mounted component: the user submitted the turn before navigating, so
    // an unmount is not a cancellation. The visible surface may now be another
    // Notebook project — the turn stays pinned to the identity it resolved, so
    // its messages land in its OWN bucket and never in the one on screen.
    const turnStillCurrent = () => {
      if (controller.signal.aborted) return false;
      if (turnTokenRef.current !== turnToken) return false;
      if (isNotebook) {
        if (!notebookPreDispatchOwned() || notebookPreDispatchStopped()) return false;
      } else {
        if (!liveInstanceRef.current || stopRequestedRef.current) return false;
        if (identityKeyRef.current !== identityAtStart) return false;
      }
      return clearGenerationsCurrent();
    };

    /**
     * The transcript this turn may still write (and clean up) after it settled.
     * Deliberately independent of the stop/abort flags: a stopped DISPATCHED
     * turn still owns its own bubble and may drop a placeholder that never
     * received a token.
     */
    const turnTranscriptWritable = () =>
      turnTokenRef.current === turnToken &&
      clearGenerationsCurrent() &&
      (isNotebook ? notebookPreDispatchOwned() : identityKeyRef.current === identityAtStart);

    // F1 — transcript writes for this turn go to the shared Notebook bucket when
    // this is the Notebook surface, and to the local transcript otherwise. The
    // bucket is the SAME one a remounted panel reads, so the optimistic user
    // message and placeholder survive navigation. A stale turn writes nothing.
    const writeTurnMessages = (updater: (prev: Message[]) => Message[]) => {
      if (!isNotebook) {
        setMessages(updater);
        return;
      }
      const store = useNotebookChatStore.getState();
      if (store.getTranscriptGeneration(turnConversationIdentity) !== notebookGenerationAtSend) {
        return;
      }
      store.setMessages(
        turnConversationIdentity,
        updater(store.getMessages(turnConversationIdentity) as Message[])
      );
    };
    const appendTurnMessage = (message: Message) =>
      writeTurnMessages((prev) => [...prev, message]);

    // Every optimistic message carries this turn's own marker. A pre-dispatch
    // refusal (Stop, Clear) withdraws EXACTLY these rows — never an older
    // snapshot and never a newer turn's messages — so a cancelled attempt can
    // neither leave an orphan bubble nor shadow the durable history a remounted
    // panel is about to load. The marker is in-memory only; it is never part of
    // the user-visible text or the durable row the controller writes.
    const optimisticTurnTag = isNotebook
      ? `pending-turn-${turnToken}-${Date.now()}`
      : null;
    const tagTurnMessage = (message: Message): Message =>
      optimisticTurnTag
        ? {
            ...message,
            metadata: { ...(message.metadata || {}), pendingTurnTag: optimisticTurnTag },
          }
        : message;
    const withdrawOptimisticTurn = () => {
      if (!optimisticTurnTag) return;
      writeTurnMessages((prev) =>
        prev.filter(
          (message) => (message.metadata as Record<string, any> | undefined)?.pendingTurnTag !== optimisticTurnTag
        )
      );
    };

    // A1 — the controller generates the operator message's durable id at TURN
    // START and publishes it immediately. Assign it to THIS turn's optimistic
    // user bubble now, so a navigation/remount during the stream reconciles the
    // durable row and the live bubble as ONE message. The marker identifies the
    // row (never its text), so two identical prompts stay two messages, and the
    // generation guard means a Clear cannot be repopulated by a late callback.
    let turnUserMessageId: string | undefined;
    const adoptTurnUserMessageId = (messageId: string) => {
      if (!messageId) return;
      turnUserMessageId = messageId;
      if (!isNotebook || !optimisticTurnTag) return;
      writeTurnMessages((prev) => {
        let changed = false;
        const next = prev.map((message) => {
          if (message.role !== 'user' || message.messageId) return message;
          const tag = (message.metadata as Record<string, any> | undefined)?.pendingTurnTag;
          if (tag !== optimisticTurnTag) return message;
          changed = true;
          return { ...message, messageId };
        });
        return changed ? next : prev;
      });
    };

    /** True once the Notebook stream belongs to the shared store. */
    let handedToNotebookStore = false;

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
          let cloudVisionService: import('../../lib/cloudProviderFactory').CloudService | undefined;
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
              if (gate.allowed && gate.authorization && cloudVisionRecipients?.length) {
                // The grant is the authority; hand the pre-pass a
                // recipient-constrained service so it cannot dispatch to a
                // destination the user did not authorize, and so it can
                // re-check the grant before sending image bytes.
                const { featureCloudService } = await import('../../lib/featureCloudConsent');
                cloudVisionService = featureCloudService({
                  allowed: true,
                  basis: 'operation-authorization',
                  authorization: gate.authorization,
                  recipients: cloudVisionRecipients,
                });
              } else {
                allowCloudVision = false;
              }
              if (!gate.allowed && gate.outcome !== 'cancelled') {
                toast.info(t('ai:cloudVisionLocalNotice'));
              }
            } catch {
              allowCloudVision = false;
              cloudVisionService = undefined;
            }
          }
          if (!allowCloudVision) cloudVisionService = undefined;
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
            {
              allowCloud: allowCloudVision,
              allowedRecipients: cloudVisionRecipients,
              cloudService: cloudVisionService,
            }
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

      // NOTEBOOK FEATURE PARITY — the shared surface builds the SAME prompts the
      // existing Notebook panel builds: document context, local map-reduce,
      // app-help/RAG and the visual evidence contract. The helper owns the
      // routing; this panel only displays progress.
      let notebookPromptResult: Awaited<ReturnType<typeof buildNotebookTurnPrompt>> | null = null;
      let notebookVisionImages: ResolvedVisionImage[] = [];
      if (isNotebook) {
        const attachedImageContext = currentInput.startsWith(effectiveQuery)
          ? currentInput.slice(effectiveQuery.length)
          : '';
        notebookPromptResult = await buildNotebookTurnPrompt({
          query: effectiveQuery,
          knowledgeBaseId,
          projectId: turnProjectId,
          documents: notebookDocuments,
          selectedDocuments,
          sourceScope: surface.sourceScope,
          isLocalMode: aiProvider === 'ollama',
          forceCloudOverride: !!useCloud,
          signal: controller.signal,
          onStage: (stage) => {
            if (stage.stage === 'loading-content') {
              setThinkingStep(t('notebook:chatLoadingDocumentContent'));
            } else if (stage.stage === 'looking-up-help') {
              setThinkingStep(t('notebook:chatLookingUpAppHelp'));
            } else if (stage.stage === 'extracting') {
              setThinkingStep(
                t('notebook:chatStepExtracting', {
                  current: stage.index,
                  total: stage.total,
                  name: stage.name,
                })
              );
            } else {
              setThinkingStep(
                t('notebook:chatStepSynthesizing', {
                  n: inScopeSelectedDocuments.length + 1,
                  docCount: stage.docCount ?? 0,
                })
              );
            }
          },
        });
        currentInput = notebookPromptResult.prompt + attachedImageContext;

        // Native image sources: selected image documents go to a cloud provider
        // as REAL pixels (the same Phase-6 rule the Notebook panel uses).
        const imageDocuments = inScopeSelectedDocuments.filter((doc) => isImageDocument(doc));
        if (imageDocuments.length > 0 && turnProjectId && cloudNativeVisionAvailable()) {
          try {
            const resolved = await resolveDocumentsForVision(imageDocuments, turnProjectId);
            notebookVisionImages = resolved.images;
            if (resolved.skipped > 0) {
              appWarn(
                '[ChatInterface]',
                `${resolved.skipped} selected image(s) could not be attached to this vision turn`
              );
            }
          } catch (error) {
            notebookVisionImages = [];
            appWarn('[ChatInterface]', 'Native vision resolution failed', {
              error: String(error),
            });
          }
          if (notebookVisionImages.length > 0) {
            currentInput += `\n\n${renderAttachedImagesForPrompt(notebookVisionImages)}`;
          }
        }
      }

      // DISPATCH-TIME RE-CHECK, and it runs AFTER preparation, not only before
      // it. The turn was submitted under one validated identity; re-validate
      // that PINNED project authority now, so a project deleted (or no longer
      // readable) during a long RAG/document/map-reduce pass refuses rather
      // than reaching the controller. The check is against the PINNED id, not
      // the surface on screen: ordinary navigation to another Notebook project
      // is not an authority change, and the turn's own bucket stays its target.
      if (isNotebook && !notebookPreDispatchStopped() && !controller.signal.aborted) {
        const authorityStillValid = await (async () => {
          try {
            const scope = await agentController.resolveSurfaceProjectScope(
              undefined,
              turnProjectId ?? null
            );
            return turnProjectId
              ? scope.kind === 'project' && scope.id === turnProjectId
              : scope.kind === 'none';
          } catch {
            return false;
          }
        })();
        if (!authorityStillValid) {
          if (turnStillCurrent()) {
            toast.error(t('ai:chatProjectScopeUnverified'));
          }
          controller.abort();
          return;
        }
      }

      // A Stop or a durable Clear can land while preparation (or the authority
      // read above) runs. The turn was submitted before either, but it must not
      // be dispatched into it: nothing has been displayed yet, so nothing is
      // withdrawn and the user's text is not silently consumed.
      if (notebookPreDispatchStopped() || controller.signal.aborted) {
        return;
      }
      // ONE operation per conversation identity, across surfaces. The legacy
      // panel does not read the unified pre-dispatch record, so it could have
      // started its own stream for this identity while preparation ran. This
      // check is after the last await and before any optimistic write, so a
      // late optimistic append can never become the target of that stream's
      // tokens. Nothing was displayed; the text stays in the composer.
      if (
        isNotebook &&
        useNotebookChatStore.getState().isStreaming[turnConversationIdentity] === true
      ) {
        appWarn(
          '[ChatInterface]',
          'Pre-dispatch Notebook turn refused: the conversation is already streaming'
        );
        return;
      }
      if (
        !turnStillCurrent() ||
        useGlobalChatClearStore.getState().isClearing(turnConversationIdentity)
      ) {
        toast.warning(
          t('ai:clearChatInProgressTitle'),
          t('ai:clearChatInProgressMessage')
        );
        return;
      }

      // The turn is still current: it is now safe to display the user's message
      // and hand it to the model. A programmatic Notebook operation (Extract
      // Tasks) is a real visible turn, unlike the global cloud-retry override.
      if (!overrideQuery || (isNotebook && !!operation)) {
        appendTurnMessage(
          tagTurnMessage(
            turnUserMessageId ? { ...userMessage, messageId: turnUserMessageId } : userMessage
          )
        );
        if (isNotebook) {
          // The shared cross-context mirror, exactly as the legacy panel does.
          try {
            useAiConversationStore.getState().addMessage(conversationId, {
              role: 'user',
              content: displayContent,
              timestamp: Date.now(),
            });
          } catch {
            // Non-critical
          }
        }
        if (!overrideQuery) {
          setInput('');
          setPendingImages([]); // clear attachments only once the turn is dispatched
        }
      }

      setThinkingStep(t('ai:processingWithAgents'));

      // A LOCAL document analysis whose sources could not be read is reported
      // rather than sent as empty context — the existing panel's behaviour.
      if (notebookPromptResult?.loadFailure) {
        settledWithoutDispatch = true;
        appendTurnMessage({
          role: 'assistant',
          content: notebookPromptResult!.loadFailure!,
          timestamp: new Date(),
        });
        setThinkingStep(null);
        return;
      }

      // Notebook reasoning mode (parity with the existing panel). It uses the
      // SAME reasoning loop and the SAME pinned conversation/project identity;
      // it never opens a second executor or a second conversation.
      if (isNotebook && notebookReasoningMode) {
        if (!turnStillCurrent()) {
          withdrawOptimisticTurn();
          controller.abort();
          return;
        }
        // DISPATCH BOUNDARY (F2): the turn is committed from here.
        dispatchedTurn = true;
        onDispatched?.();
        setThinkingStep(t('notebook:chatReasoningWithTools'));
        const result = await executeWithReasoningLoop(
          currentInput,
          {
            conversationId,
            projectId: turnProjectId,
            knowledgeBaseId,
            signal: controller.signal,
          },
          { maxIterations: 5, stopOnUserResponse: true },
          (iteration, toolCall, status) => {
            setThinkingStep(
              t('notebook:chatToolIteration', { n: iteration, tool: toolCall.name, status })
            );
          }
        );
        if (!turnStillCurrent()) {
          // Already dispatched: the user's bubble stays (the turn really ran).
          // A cleared bucket is protected by the generation guard in
          // `writeTurnMessages`, so no late answer can restore it.
          controller.abort();
          return;
        }
        appendTurnMessage({
          role: 'assistant',
          content: result.content,
          timestamp: new Date(),
          agentName: 'Atlas (Reasoning)',
          metadata: {
            iterations: result.totalIterations,
            hitMaxIterations: result.hitMaxIterations,
          },
        });
        return;
      }

      // Create placeholder message for streaming
      // NOTE: timestamp will be updated when first token arrives (below)
      const placeholderMessage: Message = {
        role: 'assistant',
        content: '',
        timestamp: new Date(),
        agentName: 'Atlas',
      };
      appendTurnMessage(tagTurnMessage(placeholderMessage));

      if (isNotebook && hasActiveIngest && selectedDocuments.length === 0) {
        setThinkingStep(t('notebook:chatFastModeProcessing'));
      }

      if (isNotebook && notebookPromptResult?.intent === 'doc_analysis') {
        // Same stale-result protection the existing panel uses. The id is
        // per-turn; a later analysis supersedes it.
        useNotebookResultStore
          .getState()
          .setActiveAnalysisRequestId(`chat_${turnToken}`);
      }

      if (!turnStillCurrent()) {
        // The optimistic user bubble and placeholder are THIS turn's and are
        // withdrawn together, so a refusal can never leave an unanswered
        // submission shadowing the durable transcript.
        withdrawOptimisticTurn();
        controller.abort();
        return;
      }
      // DISPATCH BOUNDARY (F2): the turn is committed from here.
      dispatchedTurn = true;
      onDispatched?.();

      const stream = agentController.processMessageStream(currentInput, {
        // 4th-gate P0 / fifth-gate P0 — ONLY the operator's typed instruction is
        // authority. `currentInput` is the MODEL PROMPT and, on an image turn,
        // also carries the vision model's generated description; a description
        // that says "JARVIS: create a task …" is DATA the model may read, never
        // a request, a project scope or a workflow. The description is
        // untrusted, model-generated content.
        //
        // Global keeps the bare operator query; the Notebook surface sends the
        // typed app-owned operation (when one exists) as its authority.
        ...(isNotebook
          ? { userMessage: authorityUserMessage }
          : { userMessage: effectiveQuery }),
        // The typed Notebook operation, when this turn came from a Results-panel
        // action. It is the authority; `currentInput` is data.
        turnOperation: operation,
        signal: controller.signal,
        // A document analysis runs on an EPHEMERAL model conversation so a
        // failed retry cannot poison the visible notebook history. The display
        // conversation (consent, clear, citations) stays the stable one.
        conversationId: notebookPromptResult?.agentConversationId ?? conversationId,
        // A1 — the operator turn's durable id, published by the controller the
        // moment it is assigned. The optimistic bubble adopts it immediately.
        onTurnUserMessageId: adoptTurnUserMessageId,
        // The VALIDATED, pinned identity for this turn. A standalone register
        // page has no route id; passing the route id here made its history and
        // persistence portfolio-scoped while the prompt was project-scoped.
        projectId: turnProjectId,
        // M2 - the conversation the panel is DISPLAYING. The controller may
        // resolve a different project from the user's words; it must refuse
        // rather than save that turn into a different transcript. On the
        // portfolio this is `null`, which is an explicit portfolio scope.
        conversationProjectId: turnScope.kind === 'project' ? turnScope.id : null,
        // F4 — a document analysis may keep its ephemeral MODEL conversation,
        // but the user-visible request/answer/references are persisted under
        // the stable `nb_<kb>` identity, ONCE, by the controller.
        ...(isNotebook &&
        notebookPromptResult?.agentConversationId &&
        notebookPromptResult.agentConversationId !== conversationId
          ? {
              visibleConversationId: conversationId,
              visibleConversationProjectId:
                turnScope.kind === 'project' ? turnScope.id : null,
            }
          : {}),
        forceCloud: notebookPromptResult?.forceCloud ?? !!useCloud,
        // Only a real chat surface may open the consent prompt. The controller
        // defaults to headless, which fails closed if this is ever omitted.
        cloudConsentSurface: 'interactive',
        // The consent prompt belongs to the STABLE visible conversation, even
        // when the model turn itself is an ephemeral document analysis.
        cloudConsentConversationId: conversationId,
        ...(isNotebook
          ? {
              knowledgeBaseId,
              surfaceArtifactId: surface.openArtifactId,
              surfaceArtifactTitle: surface.openArtifactTitle,
              sourceDocuments: inScopeSelectedDocuments.map((doc) => ({
                id: doc.id,
                name: doc.name,
                type: doc.type,
              })),
              // Names the cross-folder retrieval actually read. Provenance for
              // citations and the durable answer; never additional authority.
              retrievedDocumentNames: notebookPromptResult?.retrievedDocumentNames ?? [],
              documentsSelected: inScopeSelectedDocuments.length > 0,
              images:
                notebookVisionImages.length > 0
                  ? notebookVisionImages.map((image) => image.dataUrl)
                  : undefined,
              imageSources: Array.from(
                new Map(
                  notebookVisionImages.map((image) => [
                    image.sourceId,
                    { sourceId: image.sourceId, name: image.name, mime: image.mime },
                  ])
                ).values()
              ),
            }
          : {}),
      });

      // F1 — the Notebook stream is handed to the SHARED owner, which runs the
      // for-await loop at module scope. Navigation (or a remount) no longer
      // aborts it, a second send for this identity is blocked by the store's
      // streaming state, and Stop/Clear can reach it through the same owner.
      // The global surface keeps its existing in-component loop below.
      if (isNotebook) {
        useNotebookChatStore
          .getState()
          .startStream(turnConversationIdentity, stream, () => controller.abort());
        handedToNotebookStore = true;
        return;
      }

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
        const retrievedReferences = Array.isArray(
          finalResponse.metadata?.documentReferences
        )
          ? (finalResponse.metadata!.documentReferences as unknown[]).filter(
              (name): name is string => typeof name === 'string'
            )
          : [];
        const citedDocumentReferences = isNotebook
          ? extractNotebookDocumentReferences(finalContent, [
              ...(inScopeSelectedDocuments.length > 0
                ? inScopeSelectedDocuments
                : notebookDocuments),
              ...retrievedReferences.map((name) => ({ name })),
            ])
          : undefined;
        // Phase B — propagate the durable ids so the complete live answer and
        // its trimmed/typed durable row reconcile as ONE turn after a remount.
        const turnMessageIds = finalResponse.metadata?.turnMessageIds as
          | { userMessageId?: string; assistantMessageId?: string; correctionMessageId?: string }
          | undefined;
        setMessages((prev) => {
          const newMessages = [...prev];
          const lastIdx = newMessages.length - 1;
          newMessages[lastIdx] = {
            ...newMessages[lastIdx],
            messageId:
              typeof turnMessageIds?.assistantMessageId === 'string'
                ? turnMessageIds.assistantMessageId
                : newMessages[lastIdx].messageId,
            content: finalContent,
            agentName: finalResponse.agentName,
            model: finalResponse.agentName,
            fromCache: finalResponse.metadata?.fromCache || false,
            timestamp: new Date(), // Update to completion time
            toolCalls: finalResponse.toolCalls,
            sources: finalResponse.sources,
            documentReferences: citedDocumentReferences,
            metadata: {
              ...(finalResponse.metadata || {}),
              responseDurationMs,
            },
          };
          if (typeof turnMessageIds?.userMessageId === 'string') {
            for (let i = lastIdx - 1; i >= 0; i -= 1) {
              if (newMessages[i].role !== 'user') continue;
              if (!newMessages[i].messageId) {
                newMessages[i] = { ...newMessages[i], messageId: turnMessageIds.userMessageId };
              }
              break;
            }
          }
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
            content: isNotebook ? authorityUserMessage : currentInput,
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
          // React to a scaffold session the turn ALREADY created — never
          // re-execute the tool. The session id comes from the real execution
          // metadata, exactly as the existing Notebook panel does.
          for (const toolCall of finalResponse.toolCalls) {
            const toolMeta = toolCall.resultMetadata as Record<string, any> | undefined;
            if (isNotebook && toolMeta?.sessionId && surface.onScaffoldSessionCreated) {
              const scaffoldProjectId =
                toolMeta.projectId ||
                (toolMeta.isCreateProjectFromDocs ? toolMeta.projectId : turnProjectId);
              if (scaffoldProjectId) {
                surface.onScaffoldSessionCreated(toolMeta.sessionId, scaffoldProjectId);
              }
            }
          }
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
      writeTurnMessages((prev) => {
        const lastMsg = prev[prev.length - 1];
        if (lastMsg?.role === 'assistant' && !lastMsg.content) {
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
      writeTurnMessages((prev) => [...prev, errorMessage]);
    } finally {
      releaseSendClaim();
      // A stream handed to the shared store is not finished when this function
      // returns; its result-store lifetime is owned by the store/controller.
      if (isNotebook && !handedToNotebookStore) {
        useNotebookResultStore.getState().clearActiveAnalysisRequestId();
      }
      const stopWasRequested =
        stopRequestedRef.current ||
        (isNotebook &&
          useNotebookChatStore
            .getState()
            .isPendingTurnStopped(turnConversationIdentity, turnToken));
      // Only the turn that still owns the surface may release its busy state.
      // A Clear that invalidated this token has already released it; a newer
      // turn must never be marked idle by an older turn's finally.
      if (turnTokenRef.current === turnToken) {
        // A turn stopped BEFORE it reached the controller never happened: its
        // optimistic user bubble and placeholder are withdrawn together so the
        // transcript cannot show an unanswered submission. A DISPATCHED turn
        // keeps its bubble; only a placeholder that received no token is
        // dropped, and partial text stays readable.
        if (!dispatchedTurn && !settledWithoutDispatch && stopWasRequested) {
          withdrawOptimisticTurn();
        } else if (dispatchedTurn && stopWasRequested && turnTranscriptWritable()) {
          writeTurnMessages((prev) => {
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
      // Release the shared pre-dispatch window LAST: every write above was
      // judged against it. A Stop that arrived while this turn owned the window
      // has already been read from that same record.
      if (isNotebook) {
        useNotebookChatStore.getState().endPendingTurn(turnConversationIdentity, turnToken);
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

  // F1 — the Notebook transcript is whatever the shared store holds for THIS
  // identity: the restored partial stream after navigation, or the loaded
  // durable history, or the welcome state when there is neither. The global
  // surface keeps its local transcript.
  const visibleMessages: Message[] = isNotebook
    ? notebookMessages && notebookMessages.length > 0
      ? notebookMessages
      : [welcomeMessage()]
    : messages;

  return (
    <div
      className="flex flex-col h-full rounded-lg border bg-card overflow-hidden"
      data-testid="atlas-chat-surface"
      data-atlas-surface-kind={surface.kind}
      data-atlas-conversation-identity={displayedConversationIdentity}
    >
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
            data-testid="atlas-clear"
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

      {/* The live conversation-scoped cloud permission, if any. A view of the
          consent store, bound to the conversation identity and project scope
          shown here; it appears only while such a grant exists and disappears
          the moment it expires or is revoked. */}
      <CloudConsentStatus
        conversationId={conversationId}
        projectId={displayedProjectId ?? null}
        aiProvider={aiProvider}
      />

      {/* Notebook surface context. A user must be able to tell WHICH notebook,
          project and open document an answer is about without guessing from the
          transcript. These are labels only — the canonical ids remain the
          surface identity and the turn scope. */}
      {isNotebook ? (
        <div
          className="px-4 py-2 border-b bg-muted/20 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground"
          data-testid="atlas-surface-context"
        >
          <span className="inline-flex items-center gap-1 min-w-0">
            <BookOpen className="h-3 w-3 shrink-0" />
            <span className="truncate font-medium" data-testid="atlas-context-notebook">
              {surface.knowledgeBaseName || t('notebook:nbNotebookBadge')}
            </span>
          </span>
          {surface.projectName && (
            <span className="inline-flex items-center gap-1 min-w-0">
              <Link2 className="h-3 w-3 shrink-0" />
              <span className="truncate" data-testid="atlas-context-project">
                {surface.projectName}
              </span>
            </span>
          )}
          {surface.openArtifactTitle && (
            <span className="inline-flex items-center gap-1 min-w-0">
              <FileText className="h-3 w-3 shrink-0" />
              <span className="truncate" data-testid="atlas-context-document">
                {surface.openArtifactTitle}
              </span>
            </span>
          )}
          {selectedDocuments.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <Quote className="h-3 w-3 shrink-0" />
              {selectedDocuments.length === 1
                ? t('notebook:chatSelectedDocsOne', { n: selectedDocuments.length })
                : t('notebook:chatSelectedDocsOther', { n: selectedDocuments.length })}
            </span>
          )}

          {/* READ filter. It changes what retrieval may read, never write
              authority. The active scope is the one the resolver honoured. */}
          <div className="ml-auto inline-flex items-center gap-0.5 rounded-md border bg-background p-0.5" data-testid="atlas-source-scope">
            <button
              type="button"
              data-testid="atlas-source-scope-project"
              aria-pressed={sourceResolution.scope === 'project'}
              disabled={!surface.projectId}
              onClick={() => surface.onSourceScopeChange?.('project')}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 disabled:opacity-40 ${
                sourceResolution.scope === 'project' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
              }`}
            >
              <Globe2 className="h-3 w-3" />
              {t('notebook:atlasScopeAllProjectDocs')}
            </button>
            <button
              type="button"
              data-testid="atlas-source-scope-folder"
              aria-pressed={sourceResolution.scope === 'folder'}
              onClick={() => surface.onSourceScopeChange?.('folder')}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${
                sourceResolution.scope === 'folder' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
              }`}
            >
              <Folder className="h-3 w-3" />
              {t('notebook:atlasScopeThisFolder')}
            </button>
            <button
              type="button"
              data-testid="atlas-source-scope-documents"
              aria-pressed={sourceResolution.scope === 'documents'}
              disabled={selectedDocuments.length === 0}
              onClick={() => surface.onSourceScopeChange?.('documents')}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 disabled:opacity-40 ${
                sourceResolution.scope === 'documents' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
              }`}
            >
              <Files className="h-3 w-3" />
              {selectedDocuments.length > 0
                ? t('notebook:atlasScopeSelectedCount', { n: selectedDocuments.length })
                : t('notebook:atlasScopeSelectedDocs')}
            </button>
          </div>
        </div>
      ) : (
        <div
          className="px-4 py-1.5 border-b bg-muted/20 flex items-center gap-1.5 text-[11px] text-muted-foreground"
          data-testid="atlas-global-context"
        >
          <Globe2 className="h-3 w-3 shrink-0" />
          <span className="truncate" data-testid="atlas-global-context-project">
            {globalProjectLabel
              ? t('ai:atlasContextProject', { name: globalProjectLabel })
              : t('ai:atlasContextPortfolio')}
          </span>
        </div>
      )}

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
        {visibleMessages.map((message, index) => {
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
          // F5 — the legacy Notebook turn marks each cited document inline
          // (`Doc One[^1]`). Reuse the ONE formatter so the unified surface
          // cannot drift from it. The reference block below lists the same
          // names; nothing is added that the answer did not mention.
          const renderedBody =
            isNotebook &&
            message.role === 'assistant' &&
            message.documentReferences &&
            message.documentReferences.length > 0
              ? formatDocumentCitations(presented.body, message.documentReferences)
              : presented.body;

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
                    <p className="text-sm whitespace-pre-wrap">{renderedBody}</p>
                  )}

                  {/* The provenance half of an answer: an id the answer cites
                      that resolves to a recorded communication gets a click
                      straight into the SAME evidence dialog the proposal cards
                      and the communications panel use. Renders nothing when
                      there is no source to show. */}
                  {message.role === 'assistant' && <AtlasSourceLinks content={presented.body} />}

                  {/* ONE ATLAS 1D — the application resolved a meeting for a
                      task-proposal review. The card re-reads the meeting and its
                      project before it enables anything, and its review dialog
                      runs NO extraction until the user asks for it. */}
                  {message.role === 'assistant' && message.metadata?.meetingReviewHandoff && (
                    <MeetingReviewHandoff handoff={message.metadata.meetingReviewHandoff} />
                  )}

                  {/* App-generated verified confirmations. `data-verified`
                      exists ONLY here, and only from response metadata — model
                      prose that says "✓ Task created" gets no styling. */}
                  {message.role === 'assistant' && (
                    <VerifiedConfirmations confirmations={message.metadata?.verifiedConfirmations} />
                  )}

                  {/* The durable reconciliation completion contract. Rendered
                      from persisted response metadata, never from the answer
                      text, so the counts survive a restart and a model omission
                      cannot hide them. */}
                  {message.role === 'assistant' && (
                    <ReconciliationCoverageCard
                      coverage={message.metadata?.reconciliationCoverage}
                      applied={message.metadata?.reconciliationApplied}
                    />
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

                  {message.documentReferences && message.documentReferences.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-border/50">
                      <div className="flex items-center gap-1 mb-1 text-xs font-medium">
                        <Quote className="h-3 w-3" />
                        {t('notebook:chatRefsLabel')}
                      </div>
                      <div className="space-y-1">
                        {message.documentReferences.map((reference, referenceIndex) => (
                          <div key={referenceIndex} className="flex items-center gap-1 text-xs">
                            <Badge variant="secondary" className="text-xs font-mono">
                              [^{referenceIndex + 1}]
                            </Badge>
                            <span className="text-muted-foreground truncate">{reference}</span>
                          </div>
                        ))}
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

        {showLoading && (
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

      {/* Notebook context controls: document selection and the reasoning/fast
          control. They belong to the SURFACE, not to a second chat panel. */}
      {isNotebook && (
        <div className="border-t bg-muted/20 px-4 py-2 space-y-2">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setShowNotebookDocuments((open) => !open)}
              disabled={showLoading || isClearingDisplayed}
              data-testid="atlas-docs-toggle"
            >
              <FileText className="h-3 w-3 mr-1" />
              {sourceResolution.scope === 'project'
                ? t('notebook:atlasScopeAllProjectDocs')
                : sourceResolution.scope === 'folder'
                  ? t('notebook:atlasScopeThisFolder')
                  : selectedDocuments.length === 1
                    ? t('notebook:chatDocsCountOne', { n: selectedDocuments.length })
                    : t('notebook:chatDocsCountOther', { n: selectedDocuments.length })}
              {showNotebookDocuments ? (
                <ChevronUp className="h-3 w-3 ml-1" />
              ) : (
                <ChevronDown className="h-3 w-3 ml-1" />
              )}
            </Button>
            <button
              type="button"
              onClick={() => setNotebookReasoningMode((on) => !on)}
              className={`ml-auto flex items-center gap-1 text-xs transition-colors ${
                notebookReasoningMode
                  ? 'text-purple-600 font-medium'
                  : 'text-muted-foreground hover:text-purple-600'
              }`}
              title={
                notebookReasoningMode
                  ? t('notebook:chatReasoningOnTooltip')
                  : t('notebook:chatReasoningOffTooltip')
              }
            >
              <Sparkles
                className={`h-3 w-3 ${notebookReasoningMode ? 'fill-purple-600' : ''}`}
              />
              {t('notebook:chatReasoning')}
            </button>
            {/* F5 parity — the SAME truthful fast-mode indicator the legacy
                panel renders: visible only while the real ingest queue has
                queued/running work. It adds no execution mode of its own. */}
            {hasActiveIngest && (
              <Badge
                variant="outline"
                className="text-[10px] text-amber-600 border-amber-300 flex items-center gap-1"
                data-notebook-fast-mode="true"
              >
                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                {t('notebook:chatFastMode')}
              </Badge>
            )}
          </div>
          {showNotebookDocuments && (
            <div className="max-h-40 overflow-y-auto rounded-md border bg-card p-2 space-y-1">
              {notebookDocuments.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('notebook:chatAllDocs')}</p>
              ) : (
                notebookDocuments.map((doc) => {
                  const selected = selectedDocuments.some((item) => item.id === doc.id);
                  return (
                    <label
                      key={doc.id}
                      className="flex items-center gap-2 rounded p-1 text-xs hover:bg-muted cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => {
                          const next = selected
                            ? selectedDocuments.filter((item) => item.id !== doc.id)
                            : [...selectedDocuments, doc];
                          surface.onDocumentsChange?.(next);
                        }}
                      />
                      <span className="truncate flex-1">{doc.name}</span>
                    </label>
                  );
                })
              )}
            </div>
          )}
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
            disabled={showLoading || isClearingDisplayed || pendingImages.length >= MAX_IMAGES}
            size="icon"
            variant="outline"
            className="h-[60px] w-[44px] shrink-0"
            title={pendingImages.length >= MAX_IMAGES ? t('ai:maxImagesTooltip', { n: MAX_IMAGES }) : t('ai:attachImageTooltip')}
          >
            <Paperclip className="h-4 w-4" />
          </Button>
          <Textarea
            ref={composerRef}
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
            disabled={showLoading || isClearingDisplayed}
          />
          <Button
            onClick={() => {
              // The disabled attribute is the visible barrier. This handler is
              // the real submission path, so a Clear that races the click (or
              // any caller that bypasses the attribute) still reaches the
              // authoritative guard in `handleSend`.
              if (showLoading && !isClearingDisplayed) handleStop();
              else handleSend();
            }}
            data-testid="atlas-send-stop"
            disabled={
              cancelling ||
              isClearingDisplayed ||
              (!input.trim() && pendingImages.length === 0 && !showLoading)
            }
            size="icon"
            aria-label={
              isClearingDisplayed
                ? t('ai:clearChatInProgress')
                : cancelling
                  ? t('ai:cancelling')
                  : showLoading
                    ? t('ai:stopGeneration')
                    : t('ai:sendMessage')
            }
            className={`h-[60px] w-[60px] ${showLoading && !isClearingDisplayed ? 'bg-destructive hover:bg-destructive/90' : ''}`}
            title={
              isClearingDisplayed
                ? t('ai:clearChatInProgress')
                : cancelling
                  ? t('ai:cancelling')
                  : showLoading
                    ? t('ai:stopGeneration')
                    : t('ai:sendMessage')
            }
          >
            {isClearingDisplayed ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : showLoading ? (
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
