import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotebookChatStore } from '../../store/useNotebookChatStore';
import type { StoredMessage } from '../../store/useNotebookChatStore';
import { conversationStorageId } from '../../lib/conversationIdentity';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Textarea } from '../ui/textarea';
import { Badge } from '../ui/badge';
import {
  Send,
  Bot,
  User,
  Loader2,
  FileText,
  Quote,
  Sparkles,
  BookOpen,
  ChevronDown,
  ChevronUp,
  X,
  Trash2,
  Terminal,
  CheckCircle2,
  AlertCircle,
  ImageIcon,
  ExternalLink,
  Square,
  ClipboardList,
} from 'lucide-react';

const MEETING_PREP_PROMPT =
  'Based on these meeting notes, generate a preparation brief for the next meeting: ' +
  'what was decided, what action items are outstanding and who is responsible, ' +
  'and what agenda items should be carried forward to the next meeting.';
import { agentController } from '../../lib/agentController';
import { executeWithReasoningLoop } from '../../lib/reasoningLoop';
import { getHelpByKeyword } from '../../lib/appHelp';
import {
  classifyProjectDocument,
  isTrustedGeneratedProjectDoc,
  type GeneratedDocLineage,
} from '../../lib/evidence/generatedProjectDocs';
import { renderSemanticTokens } from '../../lib/evidence/vocabulary';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { ollamaService } from '../../lib/ollamaService';
import { useNotebookResultStore } from '../../store/useNotebookResultStore';
import { useDebugStore, RequestRoute, RequestMode } from '../../store/useDebugStore';
import { KnowledgeBaseDocument } from '@/shared/types';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useToast } from '../ui/toast';
import { AtlasSourceLinks } from '../ai/AtlasSourceLinks';
import { InlineApproval } from '../ai/InlineApproval';
import { VerifiedConfirmations, ClaimCorrection } from '../ai/VerifiedConfirmations';
import { ArtifactEditPreview } from '../artifacts/ArtifactEditPreview';
import { CloudConsentBar } from '../ai/CloudConsentBar';
import { usePendingCloudConsent } from '../../lib/useCloudConsent';
import { localModelWaitLabelKey } from '../../lib/localModelStatus';

import { useAiConversationStore } from '../../store/useAiConversationStore';

// Message is an alias for StoredMessage — same shape, persisted in Zustand store.
type Message = StoredMessage;
import { tauriAdapter } from '../../lib/tauriAdapter';
import { MODELS } from '../../lib/models';
import { ragService } from '../../lib/ragService';
import { formatTime } from '../../lib/dateFormat';
import { notifyOperatorAtlasInteraction } from '../../lib/atlasInteractionSignal';
import {
  notebookOperationInstruction,
  type NotebookTurnOperation,
} from '../../lib/notebookTurnOperation';
import { documentSizeLabel } from '../../lib/documentSize';
import { hasVisualSource, VISUAL_EVIDENCE_DISCIPLINE } from '../../lib/vision/evidenceDiscipline';
import { appWarn } from '../../store/useLogStore';
import {
  cloudNativeVisionAvailable,
  isImageDocument,
  resolveDocumentsForVision,
  renderAttachedImagesForPrompt,
  type ResolvedVisionImage,
} from '../../lib/visionInput';

/**
 * STAGE 6 (Phase 6) — the header a selected document gets in the model prompt.
 *
 * A trusted generated document (Digest / PROJECT_STATE) is CLASSIFIED BEFORE
 * rendering: it carries the Stage-5 semantic tokens plus `[model-generated]`, so
 * the model can never mistake a projection for project evidence. Any other
 * document keeps its plain `[DOCUMENT: name]` header unchanged.
 */
function renderClassifiedDocHeader(
  doc: KnowledgeBaseDocument,
  lineage: GeneratedDocLineage
): string {
  const classification = classifyProjectDocument(doc, lineage);
  if (!classification.modelGenerated) return `[DOCUMENT: ${doc.name}]`;
  const semantics = renderSemanticTokens({
    sourceClass: classification.sourceClass,
    epistemic: classification.epistemic,
    evidenceBasis: classification.evidenceBasis,
    currentness: classification.currentness,
  });
  return `[DOCUMENT: ${doc.name}]${semantics}[model-generated]`;
}

interface EnhancedChatPanelProps {
  knowledgeBaseId?: string;
  documents: KnowledgeBaseDocument[];
  selectedDocuments?: KnowledgeBaseDocument[];
  initialQuery?: string;
  /** When set, immediately sends this message (used for programmatic triggers like task extraction). */
  autoSendQuery?: string;
  /** Increment this to re-trigger autoSendQuery even when the query text is identical. */
  autoSendNonce?: number;
  /**
   * The typed, app-owned operation behind a programmatic send (currently the
   * Results-panel "Extract Tasks" button). The operation — not `autoSendQuery`,
   * which contains the prior model analysis — is the authority for the turn.
   */
  autoSendOperation?: NotebookTurnOperation | null;
  onDocumentsChange?: (docs: KnowledgeBaseDocument[]) => void;
  /** Called when a scaffold session is created from chat — parent should open ScaffoldReviewModal */
  onScaffoldSessionCreated?: (sessionId: string, projectId: string) => void;
  /** Project ID for scaffold context */
  projectId?: string;
  /**
   * The work product open in the workspace, when one is (3.69.0). CONTEXT, not
   * authority: it lets "move section 4 above section 3" edit what is on screen
   * without naming it; it never authorises writing to a different document.
   */
  surfaceArtifactId?: string;
  surfaceArtifactTitle?: string;
}

export function EnhancedChatPanel({
  knowledgeBaseId,
  documents,
  selectedDocuments = [],
  initialQuery,
  autoSendQuery,
  autoSendNonce,
  autoSendOperation,
  onDocumentsChange,
  onScaffoldSessionCreated,
  projectId,
  surfaceArtifactId,
  surfaceArtifactTitle,
}: EnhancedChatPanelProps) {
  const { t } = useTranslation(['notebook', 'ai']);
  const toast = useToast();
  const conversationId = `nb_${knowledgeBaseId || 'default'}`;
  // The ONE display identity for this conversation. Same value the controller
  // uses for the durable row: portfolio = base id, project = id::projectId.
  // Every store read/write below is scoped to this key, so another project's
  // cached thread can never be shown, cleared or streamed into.
  const conversationKey = conversationStorageId(conversationId, projectId);
  const welcomeMessage: StoredMessage = {
    role: 'assistant',
    content: t('notebook:chatWelcomeMessage'),
    timestamp: new Date(),
  };

  // Ensure shared conversation store has this notebook conversation
  useEffect(() => {
    useAiConversationStore
      .getState()
      .getOrCreateConversation(conversationId, 'notebook', undefined, knowledgeBaseId);
    useAiConversationStore.getState().setActiveConversation(conversationId);
    useAiConversationStore.getState().updateSharedContext({
      knowledgeBaseId,
    });
  }, [conversationId, knowledgeBaseId]);

  // Get AI settings for mode detection
  const aiProvider = useAiSettingsStore((state) => state.aiProvider);
  const isLocalMode = aiProvider === 'ollama';

  // Determine display: aiProvider drives the status badge (local vs cloud mode)
  // const displayMode = isLocalMode ? 'local' : 'cloud';

  // Use global store for messages — persists across navigation even mid-stream.
  // The streaming for-await loop writes directly to the store, so content
  // accumulates even when the component is unmounted between chunks.
  const messages = useNotebookChatStore(
    (state) => state.messagesByConversation[conversationKey] ?? [welcomeMessage]
  );
  const {
    appendMessage,
    updateLastMessage,
    removeLastIfEmpty,
    setMessages: storeSetMessages,
    clearMessages,
    startStream,
    clearPendingResponse,
  } = useNotebookChatStore();

  // isStreaming drives the loading indicator — it persists across navigation
  const isStreaming = useNotebookChatStore(
    (state) => state.isStreaming[conversationKey] ?? false
  );
  // pendingResponse holds the final AgentResponse from the background stream
  const pendingResponse = useNotebookChatStore(
    (state) => state.pendingResponse[conversationKey]
  );
  // A durable Clear of THIS conversation is in flight. The flag lives in the
  // shared store, so it survives the confirmation dialog closing and the panel
  // unmounting: a reopened panel for the same conversation is still blocked,
  // and a different conversation keeps sending.
  const isClearing = useNotebookChatStore(
    (state) => (state.clearingByConversation[conversationKey] ?? 0) > 0
  );

  const [input, setInput] = useState('');
  const [thinkingStep, setThinkingStep] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<any[]>([]);
  const [llamacppHealthy, setLlamacppHealthy] = useState(false);
  const [showDocumentSelector, setShowDocumentSelector] = useState(false);
  const [reasoningMode, setReasoningMode] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [warmupStatus, setWarmupStatus] = useState<{ isWarmingUp: boolean; modelName: string }>({
    isWarmingUp: false,
    modelName: '',
  });
  const [reasoningLoading, setReasoningLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // Tracks whether ingest_worker is active — forces foreground (4b) model to avoid CPU contention
  const [hasActiveIngest, setHasActiveIngest] = useState(false);
  // The SAME pending cloud-content authorization prompt as Global Atlas.
  const pendingCloudConsent = usePendingCloudConsent(conversationId);
  // loading = true while streaming (store-driven) or reasoning mode (local) is active
  const loading = isStreaming || reasoningLoading;

  const tokenReceivedRef = useRef<boolean>(false);
  // M2 - the conversation identity this panel last loaded/displayed. Notebook
  // turns are persisted per project, so switching the active project must
  // reload THAT transcript instead of leaving the previous project's messages
  // on screen. The store is keyed by conversation id only, so this ref is what
  // makes the switch explicit.
  const historyIdentityRef = useRef<string | null>(null);
  const historySequenceRef = useRef(0);
  const historyLoadPromiseRef = useRef<Promise<void>>(Promise.resolve());
  // The conversation identity currently displayed, updated every render. A
  // pending clear must compare against what is on screen NOW, never a value
  // captured when the confirmation opened.
  const displayedIdentityRef = useRef<string>(conversationKey);
  displayedIdentityRef.current = conversationKey;
  // True only while THIS component instance is mounted. A clear completion may
  // apply component-local effects (closing the dialog, a failure toast) only
  // when the initiating instance is still live AND still displays the identity
  // it cleared. A frozen ref alone cannot tell "still showing A" from
  // "unmounted while showing A"; this is the lifecycle half of that authority.
  const liveInstanceRef = useRef(false);
  useEffect(() => {
    liveInstanceRef.current = true;
    return () => {
      liveInstanceRef.current = false;
    };
  }, []);
  // Identifies the clear attempt whose dialog is open. A slower, earlier clear
  // must not close a dialog the user opened for a later clear, and a dialog
  // opened for a different conversation identity is not this clear's dialog.
  const clearAttemptRef = useRef(0);
  const clearDialogIdentityRef = useRef<string | null>(null);

  // Cleanup local UI state on unmount.
  // IMPORTANT: We do NOT abort active streams here. The streaming loop
  // runs at module scope in useNotebookChatStore and is designed to survive
  // navigation. When the user navigates back, the component re-mounts,
  // reads the store state, and the in-progress content is still there.
  useEffect(() => {
    console.log('[EnhancedChatPanel] Mounted');

    return () => {
      console.log('[EnhancedChatPanel] Unmounting, clearing local UI state');

      // Clear pending response to prevent stale data on remount. Scoped to the
      // identity this instance last displayed; another project's bucket is
      // untouched.
      clearPendingResponse(displayedIdentityRef.current);

      // Clear local UI state (component-local useState, not store)
      setThinkingStep(null);
      setReasoningLoading(false);

      // NOTE: Do NOT abort the stream or AbortController here.
      // The store's for-await loop runs at module scope and should continue.
      // The AbortController/StreamAbort refs are stale after unmount anyway —
      // on remount, the Stop button gets fresh refs via sendMessage().
      // If we abort here, navigating away kills the AI response mid-stream.

      console.log('[EnhancedChatPanel] Local UI state cleared, streams continue in background');
    };
  }, [conversationId]);

  // Poll warmup status — shows "Loading AI model..." during startup warmup
  useEffect(() => {
    const poll = setInterval(() => {
      const status = agentController.getWarmupStatus();
      setWarmupStatus(status);
      if (!status.isWarmingUp) clearInterval(poll);
    }, 500);
    return () => clearInterval(poll);
  }, []);

  // Poll ingest job status — when active, forceForeground flag is set (no-op in single-brain, kept for safety)
  useEffect(() => {
    const checkIngest = async () => {
      try {
        const jobs: any[] = (await tauriAdapter.invoke<any>('ingestJob:list', { limit: 10 })) || [];
        setHasActiveIngest(jobs.some((j: any) => j.status === 'queued' || j.status === 'running'));
      } catch {
        /* ignore */
      }
    };
    checkIngest();
    const interval = setInterval(checkIngest, 15000);
    return () => clearInterval(interval);
  }, []);

  // On remount, detect if there's an in-flight analysis and resume the spinner
  // DISABLED: Auto-resume of previous analysis
  // Previously: automatically resumed incomplete analysis on component remount
  // Now: user must explicitly click to resume/retry analysis
  // This prevents unwanted auto-analysis on app startup
  useEffect(() => {
    const activeRequestId = useNotebookResultStore.getState().activeAnalysisRequestId;
    if (activeRequestId) {
      console.log(
        `[EnhancedChatPanel] Detected previous analysis: ${activeRequestId}, but NOT auto-resuming (user must manually retry)`
      );
    }
  }, []); // Run once on mount only

  // The wait label is derived from real state (`localModelWaitLabelKey`, the
  // open consent prompt and the first-token fact). No rotating invented
  // activity and no fabricated percentage.
  useEffect(() => {
    tokenReceivedRef.current = false;
  }, [loading]);

  // Stop settles the turn; reset the local "cancelling" label when it does.
  useEffect(() => {
    if (!isStreaming && !reasoningLoading) setCancelling(false);
  }, [isStreaming, reasoningLoading]);


  // Load history on mount — only when the store has no messages yet for THIS
  // conversation identity. If the bucket already has messages (a stream resumed
  // after navigation), skip the durable read. Because the bucket is keyed by
  // conversation+project, another project's cached thread is never mistaken for
  // this identity's history.
  const storeHasMessages = useNotebookChatStore(
    (state) => (state.messagesByConversation[conversationKey]?.length ?? 0) > 0
  );
  useEffect(() => {
    const identity = conversationKey;
    const previousIdentity = historyIdentityRef.current;
    const identityChanged = previousIdentity !== null && previousIdentity !== identity;
    // Already loaded (or a stream resumed after navigation) for THIS identity.
    if (storeHasMessages && !identityChanged) {
      historyIdentityRef.current = identity;
      return;
    }
    if (identityChanged) {
      // A stream still running for the previous identity must not render under
      // the newly selected one, and its cached bucket belongs to that previous
      // identity — never to the one now on screen.
      abortControllerRef.current?.abort();
      streamAbortRef.current?.();
      streamAbortRef.current = null;
      if (previousIdentity) {
        clearMessages(previousIdentity);
        clearPendingResponse(previousIdentity);
      }
    }
    historyIdentityRef.current = identity;
    const sequence = ++historySequenceRef.current;
    // A durable clear of this identity advances the generation. A read that
    // started before it carries the pre-clear row and must be discarded.
    const generation = useNotebookChatStore.getState().getTranscriptGeneration(identity);
    const loadHistory = async () => {
      try {
        // Notebook Atlas persists under the same project it sends the turn
        // with. Loading the base row here would make a project-scoped
        // transcript vanish on remount.
        const context = await agentController.getContext(conversationId, projectId);
        // A slow read for a project the user has left must not overwrite the
        // transcript now on screen.
        if (sequence !== historySequenceRef.current) return;
        // Only the LIVE instance that still displays this identity may apply
        // the result. An unmounted panel (or one that has moved to another
        // project) holds no authority over this bucket.
        if (!liveInstanceRef.current || displayedIdentityRef.current !== identity) return;
        // The conversation was durably cleared while this read was in flight.
        if (
          useNotebookChatStore.getState().getTranscriptGeneration(identity) !== generation
        ) {
          return;
        }
        if (context && context.history && context.history.length > 0) {
          const formattedMessages: StoredMessage[] = context.history
            // Strip stale cloud-consent markers — they must not persist across sessions
            .filter((m) => !m.content?.includes('__CLOUD_CONSENT_REQUIRED__'))
            .map((m) => ({
              role: m.role as 'user' | 'assistant' | 'system',
              kind: (m as any).kind,
              content: m.content,
              timestamp: new Date(),
              agentName: m.agentName,
              sources: (m as any).sources || [],
              metadata: (m as any).metadata,
            }));
          storeSetMessages(identity, formattedMessages);
        } else {
          storeSetMessages(identity, [welcomeMessage]);
        }
      } catch (error) {
        console.error('Failed to load chat history:', error);
      }
    };
    historyLoadPromiseRef.current = loadHistory();
  }, [conversationKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const checkStatus = async () => {
      const status = await agentController.getServerStatus();
      setServerStatus(status);
      // Also check llama-server health for the llamacpp backend
      try {
        const llHealth = await tauriAdapter.invoke<{ healthy: boolean; backend: string }>(
          'ai:llamacppHealth'
        );
        setLlamacppHealthy(llHealth?.healthy ?? false);
      } catch {
        setLlamacppHealthy(false);
      }
    };
    checkStatus();
    const interval = setInterval(checkStatus, 30000); // Check every 30s
    return () => clearInterval(interval);
  }, []);

  const abortControllerRef = useRef<AbortController | null>(null);
  // Holds the abort function returned by startStream (for the Stop button)
  const streamAbortRef = useRef<(() => void) | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Detect first token arrival: when isStreaming and the last assistant message gains content
  useEffect(() => {
    if (!isStreaming || tokenReceivedRef.current) return;
    const lastMsg = messages[messages.length - 1];
    if (lastMsg?.role === 'assistant' && lastMsg.content && lastMsg.content.length > 0) {
      tokenReceivedRef.current = true;
    }
  }, [messages, isStreaming]);

  // Process the final AgentResponse when the background stream completes.
  // This runs even if the component was unmounted during streaming.
  useEffect(() => {
    if (!pendingResponse) return;
    const finalResponse = pendingResponse;
    // The response must still be the CURRENT pending one for this identity. A
    // durable Clear removes it (and a newer turn replaces it); applying a stale
    // snapshot would write an old answer into a cleared — or newly started —
    // thread.
    if (useNotebookChatStore.getState().pendingResponse[conversationKey] !== finalResponse) {
      return;
    }
    clearPendingResponse(conversationKey);

    updateLastMessage(conversationKey, (msg) => ({
      ...msg,
      content: finalResponse.content || msg.content,
      agentName: finalResponse.agentName,
      sources: finalResponse.sources || [],
      toolCalls: finalResponse.toolCalls,
      metadata: finalResponse.metadata,
      documentReferences: extractDocumentReferences(
        finalResponse.content || msg.content,
        documents
      ),
    }));

    // Sync assistant response to shared conversation store
    try {
      useAiConversationStore.getState().addMessage(conversationId, {
        role: 'assistant',
        content: finalResponse.content || '',
        timestamp: Date.now(),
        model: finalResponse.agentName,
        toolCalls: finalResponse.toolCalls?.map((tc: any) => ({ name: tc.name, args: tc.args })),
        sources: finalResponse.sources,
      });
    } catch {
      // Non-critical
    }

    // React to tool calls the turn ALREADY made — never re-execute them.
    //
    // This used to call toolExecutor.execute(toolCall, ...) again for every
    // entry in finalResponse.toolCalls — but agentController.processMessageStream
    // already ran every one of these through toolExecutor itself; toolCalls here
    // is a REPORT of what happened, not a request. Proven live: one "create a
    // project called X" chat message produced two projects. The message content
    // is also already correct (set above from finalResponse.content, the real
    // confirmation) — the old loop's `content: toolResult.content` overwrote it
    // with a SECOND, duplicate tool's raw result.
    //
    // The one thing this block legitimately still needs to do is react to what
    // ran — specifically, open the scaffold review modal when a scaffolding
    // tool created a session. That reads `resultMetadata`, carried on each
    // ToolCall from the REAL execution (see agentController's
    // executedToolCalls), instead of a second, fresh result.
    if (finalResponse.toolCalls && finalResponse.toolCalls.length > 0) {
      for (const toolCall of finalResponse.toolCalls) {
        const meta = toolCall.resultMetadata as Record<string, any> | undefined;
        if (meta?.sessionId && onScaffoldSessionCreated) {
          const scaffoldProjectId = meta.projectId || meta.isCreateProjectFromDocs ? meta.projectId : projectId;
          if (scaffoldProjectId) {
            onScaffoldSessionCreated(meta.sessionId, scaffoldProjectId);
          }
        }
      }
      setThinkingStep(null);
    }
  }, [pendingResponse]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (initialQuery && initialQuery.trim() !== '') {
      // Populate the input box so the user can review/edit the template before sending
      setInput(initialQuery);
    }
  }, [initialQuery]);

  // Auto-send programmatic queries (e.g. task extraction from results panel).
  // Depends on autoSendNonce so it fires even when query text is identical on repeat clicks.
  useEffect(() => {
    if (autoSendNonce && autoSendQuery && autoSendQuery.trim() !== '' && !loading) {
      // M2 - an operation that targets a different project makes the panel
      // switch identity first. Wait for that identity's history to load before
      // appending the operation turn, so the load cannot overwrite it.
      const identityAtStart = conversationKey;
      void (async () => {
        await historyLoadPromiseRef.current;
        // The panel moved to another project's conversation while this
        // operation was waiting for its history; do not send into it.
        if (historyIdentityRef.current !== identityAtStart) return;
        sendMessage(autoSendQuery, undefined, autoSendOperation ?? undefined);
      })();
    }
  }, [autoSendNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleDocumentToggle = (doc: KnowledgeBaseDocument) => {
    const isSelected = selectedDocuments.some((d) => d.id === doc.id);
    let newSelected: KnowledgeBaseDocument[];

    if (isSelected) {
      newSelected = selectedDocuments.filter((d) => d.id !== doc.id);
    } else {
      newSelected = [...selectedDocuments, doc];
    }

    onDocumentsChange?.(newSelected);
  };

  /**
   * Build document context using the Ref-Tree system.
   *
   * Instead of dumping the first 4500 raw characters (which may be cover pages,
   * table of contents, or boilerplate), this function:
   *  1. Parses each document into a structural ref tree (cached after first parse)
   *  2. Returns the compact tree overview (~400-600t per doc) so the model sees
   *     the FULL document structure in a small token budget
   *  3. Merges with RAG chunks: sections that match semantically get included
   *     at full content below the structure overview
   *
   * Result: model sees structure + the right sections, not random raw text.
   */
  const buildRefTreeContext = async (_query: string): Promise<string> => {
    const docsToUse = selectedDocuments.length > 0 ? selectedDocuments : documents;

    if (docsToUse.length === 0) {
      return 'No documents found in the current library. Please upload some documents to analyze.';
    }

    // Filter documents with usable text content
    const validDocs = docsToUse.filter((doc) => {
      const content = doc.content?.trim() || '';
      // Skip empty, too-short, or base64-binary content
      return content.length >= 30 && !/^[A-Za-z0-9+/=\s]{200,}$/.test(content.substring(0, 300));
    });

    if (validDocs.length === 0) {
      return 'Documents are present but content could not be extracted (PDFs may need OCR processing).';
    }

    // Strategy: include raw document content directly.
    // For PDFs processed by the ingest pipeline, doc.content is empty (text lives in
    // chunk tables). Fetch via knowledgebase:getDocumentContent IPC which assembles
    // chunks into full text. Falls back to legacy content for text-only documents.
    //
    // Budget: dynamic — single doc gets more chars, multiple docs get less each.
    // Synthesis queries (summarize, compare, extract all items) use the full budget.
    // Specific queries (find X, what is Y) use keyword windowing to extract only
    // relevant paragraphs — faster TTF, same or better answer quality.
    setThinkingStep(t('notebook:chatLoadingDocumentContent'));

    const numDocs = validDocs.length;
    const PER_DOC_CHARS =
      numDocs === 1
        ? MODELS.NOTEBOOK.perDocChars.single
        : numDocs === 2
          ? MODELS.NOTEBOOK.perDocChars.two
          : MODELS.NOTEBOOK.perDocChars.many;

    // Classify query: synthesis vs specific — determines context extraction strategy
    const isSynthesisQuery = (q: string): boolean => {
      const lower = q.toLowerCase();
      return (
        lower.includes('summarize') ||
        lower.includes('summarise') ||
        lower.includes('summary') ||
        lower.includes('compare') ||
        lower.includes('comparison') ||
        lower.includes('differences') ||
        lower.includes('analyze') ||
        lower.includes('analyse') ||
        lower.includes('analysis') ||
        lower.includes('extract all') ||
        lower.includes('extract tasks') ||
        lower.includes('action items') ||
        lower.includes('meeting minutes') ||
        lower.includes('key decisions') ||
        lower.includes('key facts') ||
        lower.includes('what happened') ||
        lower.includes('overview') ||
        lower.includes('review document')
      );
    };

    // Keyword windowing: for specific queries, extract only paragraphs containing query terms.
    // Returns up to maxChars of relevant context, or null if no keywords match (fall back to truncation).
    const extractRelevantContext = (
      text: string,
      query: string,
      maxChars: number
    ): string | null => {
      const queryWords = query
        .toLowerCase()
        .replace(/[^\w\s]/g, ' ')
        .split(/\s+/)
        .filter(
          (w) =>
            w.length > 3 &&
            ![
              'what',
              'when',
              'where',
              'which',
              'that',
              'this',
              'with',
              'from',
              'have',
              'does',
              'will',
              'about',
            ].includes(w)
        );
      if (queryWords.length === 0) return null;

      const paragraphs = text.split(/\n{2,}/).filter((p) => p.trim().length > 20);
      const matched: string[] = [];
      let total = 0;

      for (const para of paragraphs) {
        const lower = para.toLowerCase();
        if (queryWords.some((w) => lower.includes(w))) {
          const chunk = para.trim();
          if (total + chunk.length > maxChars) break;
          matched.push(chunk);
          total += chunk.length;
        }
      }

      if (matched.length === 0) return null;
      // Always include first paragraph (usually title/header) if not already matched
      const firstPara = paragraphs[0]?.trim() || '';
      if (firstPara && !matched.includes(firstPara)) {
        matched.unshift(firstPara);
      }
      return matched.join('\n\n');
    };

    const synthesis = isSynthesisQuery(_query);
    // STAGE 6 (Phase 6): lineage for read-time currentness of a generated doc,
    // built from the notebook's canonical source documents. Generated docs are
    // excluded — a digest never counts itself as its own source.
    const lineage: GeneratedDocLineage = {
      sources: documents
        .filter((d) => !isTrustedGeneratedProjectDoc(d))
        .map((d) => {
          const meta = (d.metadata ?? {}) as Record<string, unknown>;
          return {
            id: String(d.id),
            revision: typeof meta.revision === 'string' ? meta.revision : null,
            updatedAt: Number(d.updatedAt ?? 0) || null,
          };
        }),
    };
    const parts: string[] = [];
    for (const doc of validDocs) {
      let raw = (doc.content || '').trim();
      // For asset-pipeline PDFs, doc.content is empty — fetch from chunks via IPC
      if (raw.length < 30) {
        try {
          const fetched = await tauriAdapter.invoke<any>('knowledgebase:getDocumentContent', {
            docId: doc.id,
          });
          if (fetched?.content && fetched.content.trim().length >= 30) {
            raw = fetched.content.trim();
          }
        } catch (_) {
          /* ignore — will show as empty below */
        }
      }
      if (raw.length < 30) continue; // truly unreadable — skip

      let excerpt: string;
      if (!synthesis && raw.length > PER_DOC_CHARS) {
        // Specific query: try keyword windowing first
        const windowed = extractRelevantContext(raw, _query, PER_DOC_CHARS);
        if (windowed && windowed.length >= 100) {
          excerpt = windowed + '\n...[extracted relevant sections — full document available]';
        } else {
          // No keyword match — fall back to beginning truncation
          excerpt =
            raw.substring(0, PER_DOC_CHARS) + '\n...[content truncated — document continues]';
        }
      } else {
        // Synthesis query or short doc — use full content up to budget
        excerpt =
          raw.length > PER_DOC_CHARS
            ? raw.substring(0, PER_DOC_CHARS) + '\n...[content truncated — document continues]'
            : raw;
      }
      parts.push(`${renderClassifiedDocHeader(doc, lineage)}\n${excerpt}`);
    }
    if (parts.length === 0) {
      return 'Documents are present but content could not be extracted (PDFs may need more time to process).';
    }
    return parts.join('\n\n---\n\n');
  };

  const sendMessage = async (
    overrideQuery?: string,
    forceCloudOverride?: boolean,
    operation?: NotebookTurnOperation
  ) => {
    const query = overrideQuery || input;
    if (!query.trim() || !knowledgeBaseId) return;

    // SUBMISSION BOUNDARY - a durable Clear of this conversation is pending, so
    // no new turn may be dispatched into it. This lives here, not only in the
    // disabled Send button, because Enter, an auto-send operation and a
    // reopened panel all reach this function. A blocked send is announced; it is
    // never left looking submitted.
    const conversationKeyAtSend = conversationKey;
    if (useNotebookChatStore.getState().isConversationClearing(conversationKeyAtSend)) {
      toast.warning(
        t('notebook:chatClearInProgressTitle'),
        t('notebook:chatClearInProgressMessage')
      );
      return;
    }
    // Everything this turn writes belongs to this generation. A Clear that
    // succeeds while the turn is still being prepared advances it.
    const generationAtSend =
      useNotebookChatStore.getState().getTranscriptGeneration(conversationKeyAtSend);
    const messagesBeforeSend =
      useNotebookChatStore.getState().getMessages(conversationKeyAtSend);

    // Every write this turn makes to the visible transcript belongs to the
    // generation it started in. A durable Clear that succeeds advances that
    // generation; from then on this turn is stale and must not write ANYTHING -
    // not a placeholder, not a document-analysis progress line, not a final
    // reasoning message. This covers the async paths that are not the streaming
    // store's own for-await loop.
    const turnGenerationIsCurrent = () =>
      useNotebookChatStore.getState().getTranscriptGeneration(conversationKeyAtSend) ===
      generationAtSend;
    const appendForTurn = (message: StoredMessage) => {
      if (!turnGenerationIsCurrent()) return;
      appendMessage(conversationKeyAtSend, message);
    };
    const updateLastForTurn = (updater: (message: StoredMessage) => StoredMessage) => {
      if (!turnGenerationIsCurrent()) return;
      updateLastMessage(conversationKeyAtSend, updater);
    };

    // Fifth-gate P0 — the typed operation is authority; `query` is the MODEL
    // PROMPT and may contain the prior model analysis. They are never the same
    // string. Without an operation this is the ordinary typed turn.
    const authorityUserMessage = operation
      ? notebookOperationInstruction(operation)
      : query.trim();

    // Notebook Atlas is the second operator surface. Signal at the very start,
    // before document loading or any model call, so proactive work stands down
    // promptly. Background Atlas messages never pass through this handler.
    notifyOperatorAtlasInteraction('notebook_chat');

    // TIMING: Start of message handling
    const timingStart = Date.now();
    // Generate request ID early for trace logging
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    // Trace function - writes to Rust backend ring buffer (survives renderer freeze)
    const traceCheckpoint = async (checkpoint: string, metadata?: any) => {
      const elapsed = Date.now() - timingStart;
      // Write to Rust trace buffer (non-blocking, async)
      try {
        await tauriAdapter.invoke<any>('trace_write', {
          requestId,
          checkpoint,
          elapsedMs: elapsed,
          metadata: metadata ? JSON.stringify(metadata) : null,
        });
      } catch (e) {
        // Trace failures should not block the main flow
        console.warn('[Trace] Failed to write checkpoint:', e);
      }
      // Also log to console for development
      console.log(`[TIMING] ${checkpoint}: +${elapsed}ms`);
    };

    // Legacy logTiming for backwards compatibility
    const logTiming = (label: string) => {
      const elapsed = Date.now() - timingStart;
      console.log(`[TIMING] ${label}: +${elapsed}ms`);
      // Also write to Rust trace
      tauriAdapter
        .invoke<any>('trace_write', {
          requestId,
          checkpoint: label,
          elapsedMs: elapsed,
          metadata: null,
        })
        .catch(() => {});
    };

    traceCheckpoint('sendMessage_enter');

    const userMessage: Message = {
      role: 'user',
      content: authorityUserMessage,
      timestamp: new Date(),
      documentReferences: selectedDocuments.map((d) => d.name),
    };

    appendForTurn(userMessage);
    if (!overrideQuery) setInput('');

    // DISPATCH-TIME RE-CHECK. A Clear can begin while this turn is assembling
    // its prompt (documents, history, RAG, vision). The turn was not submitted
    // during the Clear, but it must not be DISPATCHED into it either. Nothing
    // is sent and this turn's optimistic bubbles are withdrawn so the UI never
    // shows a message that was never submitted.
    const refuseIfTurnOvertaken = (): boolean => {
      const store = useNotebookChatStore.getState();
      const generationChanged =
        store.getTranscriptGeneration(conversationKeyAtSend) !== generationAtSend;
      const clearing = store.isConversationClearing(conversationKeyAtSend);
      if (!clearing && !generationChanged) return false;
      if (!generationChanged) {
        // The Clear is still pending, so its bucket is the pre-clear thread.
        // Restore exactly what was on screen before this turn was appended.
        store.setMessages(conversationKeyAtSend, messagesBeforeSend);
      }
      // A succeeded Clear already removed the optimistically-appended bubble.
      toast.warning(
        t('notebook:chatClearInProgressTitle'),
        t('notebook:chatClearInProgressMessage')
      );
      return true;
    };

    // Sync user message to shared conversation store
    try {
      useAiConversationStore.getState().addMessage(conversationId, {
        role: 'user',
        content: authorityUserMessage,
        timestamp: Date.now(),
      });
    } catch {
      // Non-critical
    }

    // Cancel any ongoing request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();

    try {
      // Build the enhanced prompt based on context
      let enhancedPrompt: string = query.trim();
      // Track whether we already created an assistant placeholder during
      // the doc_analysis local-mode map-reduce pipeline (to avoid creating
      // a duplicate placeholder later at the streaming stage)
      let assistantPlaceholderCreated = false;
      // Only include documents if user explicitly selected them
      // This prevents unnecessary model switching to heavy tier for simple questions
      const hasSelectedDocuments = selectedDocuments.length > 0;

      // Simple intent classifier for document analysis vs source-grounded chat
      const classifyQueryIntent = (
        q: string
      ): 'plain_chat' | 'source_grounded' | 'doc_analysis' => {
        const lower = q.toLowerCase().trim();

        // Document analysis keywords - these trigger the analysis pipeline
        const analysisKeywords = [
          'analyze',
          'analyse',
          'analysis',
          'extract',
          'extraction',
          'summarize',
          'summary',
          'summarise',
          'compare',
          'comparison',
          'differences',
          'diff',
          'what changed',
          'changes between',
          'key facts',
          'key decisions',
          'action items',
          'deadlines',
          'extract tasks',
          'extract dates',
          'extract owners',
          'review document',
          'review the',
          'reviewing',
          'risks',
          'issues',
          'blockers',
          'meeting minutes',
          'decisions made',
        ];

        const isAnalysisIntent = analysisKeywords.some((kw) => lower.includes(kw));

        if (isAnalysisIntent && hasSelectedDocuments) {
          return 'doc_analysis';
        } else if (hasSelectedDocuments) {
          return 'source_grounded';
        } else {
          return 'plain_chat';
        }
      };

      const queryIntent = classifyQueryIntent(query.trim());
      logTiming('route_classified');
      console.log(`[EnhancedChatPanel] Query intent:`, {
        queryIntent,
        query: query.trim().slice(0, 50),
      });

      // DEBUG: Log routing decision values ALWAYS (not just on doc_analysis path)
      const lowerQuery = query.trim().toLowerCase();
      const analysisKeywords = [
        'analyze',
        'analyse',
        'analysis',
        'extract',
        'extraction',
        'summarize',
        'summary',
        'summarise',
        'compare',
        'comparison',
        'differences',
        'diff',
        'what changed',
        'changes between',
        'key facts',
        'key decisions',
        'action items',
        'deadlines',
        'extract tasks',
        'extract dates',
        'extract owners',
        'review document',
        'review the',
        'reviewing',
        'risks',
        'issues',
        'blockers',
        'meeting minutes',
        'decisions made',
      ];
      const isAnalysisIntentDebug = analysisKeywords.some((kw) => lowerQuery.includes(kw));

      // CRITICAL: Log provider/policy at decision point
      console.log(`[ROUTE DEBUG:${requestId}] Provider/Policy:`, {
        aiProvider,
        isLocalMode,
        queryPreview: query.trim().slice(0, 30),
        hasSelectedDocuments,
        selectedDocCount: selectedDocuments.length,
        selectedDocIds: selectedDocuments.map((d) => d.id).slice(0, 3),
        isAnalysisIntent: isAnalysisIntentDebug,
        queryIntent,
        willRouteToDocAnalysis: hasSelectedDocuments && queryIntent === 'doc_analysis',
        willRouteToSourceGrounded: hasSelectedDocuments && queryIntent === 'source_grounded',
        willRouteToPlainChat:
          !hasSelectedDocuments || (hasSelectedDocuments && queryIntent !== 'doc_analysis'),
      });

      if (hasSelectedDocuments && queryIntent === 'doc_analysis') {
        // Check if we're in local mode
        // VERIFICATION LOG: Route decision point
        // requestId is already defined at the start of sendMessage function
        // Set active request for stale-request protection (uses store to survive navigation)
        useNotebookResultStore.getState().setActiveAnalysisRequestId(requestId);

        // Start debug tracking
        const debugMode: RequestMode = isLocalMode ? 'local' : 'cloud';
        useDebugStore.getState().startRequest(
          requestId,
          queryIntent as RequestRoute,
          debugMode,
          selectedDocuments.length,
          selectedDocuments.map((d) => d.name)
        );
        console.log(`[ROUTE:${requestId}] Decision point:`, {
          mode: isLocalMode ? 'local' : 'cloud/hybrid',
          selectedDocCount: selectedDocuments.length,
          selectedDocIds: selectedDocuments.map((d) => d.id),
          aiProvider,
          queryPreview: query.trim().slice(0, 50),
          route: isLocalMode ? 'local_doc_analysis' : 'cloud_doc_analysis',
        });

        // Route based on intent
        if (queryIntent === 'doc_analysis') {
          // DOCUMENT ANALYSIS WORKFLOW - goes to Results panel
          if (isLocalMode) {
            // IMMEDIATE FEEDBACK: Create assistant placeholder right away
            // so the user sees the request was received. This eliminates the
            // 2.5-minute "dead time" where nothing appeared to happen.
            appendForTurn({
              role: 'assistant',
              content: '📋 Starting document analysis...',
              timestamp: new Date(),
              agentName: 'Atlas',
              documentReferences: [],
            });
            assistantPlaceholderCreated = true;
            setThinkingStep(t('notebook:chatLoadingDocumentContent'));
            const docContext = await buildRefTreeContext(query.trim());
            const docNames = selectedDocuments.map((d) => d.name).join(', ');

            // EARLY RETURN: If document content couldn't be loaded, tell the user
            // instead of sending useless context to the model.
            const isFailedLoad =
              docContext.includes('content could not be extracted') ||
              docContext.includes('No documents found') ||
              docContext.trim().length < 50;

            if (isFailedLoad) {
              const failMsg = docContext.includes('No documents found')
                ? 'No documents found in the library. Please upload documents first.'
                : 'Document content could not be loaded. The PDFs may still be processing — please wait a moment and try again, or check that Ollama is running (needed for document indexing).';
              appendForTurn({
                role: 'assistant',
                content: failMsg,
                timestamp: new Date(),
              });
              setThinkingStep(null);
              return;
            }

            // LOCAL MODE ANALYSIS
            // For multi-doc analysis on a local 4B CPU model, use a STAGED MAP-REDUCE
            // approach: summarize each doc individually (small context = fast), then
            // synthesize the summaries (medium context = manageable). A single-pass
            // approach with 9000+ chars of doc content overwhelms the 4B model, causing
            // 3-5+ minute TTF or total timeout.
            const numDocs = selectedDocuments.length;

            if (numDocs >= 2) {
              // ── STAGED MAP-REDUCE FOR MULTI-DOC LOCAL ANALYSIS ──
              // Stage 1 (MAP): Summarize each doc individually with a small prompt.
              // Stage 2 (REDUCE): Synthesize the summaries into the final answer.
              // This keeps each individual AI request small enough for the 4B model
              // to handle within reasonable time (15-30s per stage vs 3-5 min single-pass).
              const perDocBudget = MODELS.NOTEBOOK.perDocChars.two;
              const summaries: { name: string; summary: string }[] = [];

              // Detect language from user's prompt for output language matching
              const detectPromptLanguage = (q: string): string => {
                // Icelandic characters: þ, ð, æ, á, é, í, ó, ú, ý
                if (/[þðæáéíóúýÞÐÆÁÉÍÓÚÝ]/.test(q)) return 'Icelandic';
                // If the prompt is in English but docs may be in Icelandic, default to
                // "match documents" which the synthesis prompt will handle
                return 'match documents';
              };
              const outputLanguage = detectPromptLanguage(query.trim());

              for (let i = 0; i < selectedDocuments.length; i++) {
                // Check if user aborted the request between docs, or if a
                // durable Clear has overtaken this turn.
                if (abortControllerRef.current?.signal?.aborted) break;
                if (!turnGenerationIsCurrent()) break;

                const doc = selectedDocuments[i];
                const progressMsg = t('notebook:chatStepExtracting', { current: i + 1, total: numDocs, name: doc.name });
                setThinkingStep(progressMsg);
                // Update the assistant message in chat with visible progress
                updateLastForTurn((msg) => {
                  if (msg.role === 'assistant') return { ...msg, content: progressMsg };
                  return msg;
                });

                // Fetch doc content
                let raw = (doc.content || '').trim();
                if (raw.length < 30 && doc.id) {
                  try {
                    const fetched = await tauriAdapter.invoke<any>(
                      'knowledgebase:getDocumentContent',
                      {
                        docId: doc.id,
                      }
                    );
                    if (fetched?.content && fetched.content.trim().length >= 30) {
                      raw = fetched.content.trim();
                    }
                  } catch (_) {
                    /* ignore */
                  }
                }

                if (raw.length < 30) {
                  summaries.push({ name: doc.name, summary: '(Content could not be extracted)' });
                  continue;
                }

                const excerpt =
                  raw.length > perDocBudget
                    ? raw.substring(0, perDocBudget) + '\n...[truncated]'
                    : raw;

                // Stage 1: Per-doc structured extraction — forces same schema per document
                // so the synthesis stage gets balanced, comparable summaries.
                // STRUCTURED EXTRACTION SCHEMA ensures every doc produces the same categories,
                // preventing one doc from dominating the synthesis.
                const summaryPrompt = `[DOCUMENT ANALYSIS MODE]
You MUST extract information from this document using the EXACT structure below. Fill in each section. If a section has no relevant content, write "None identified."

IMPORTANT RULES:
- Do NOT repeat the same point in multiple sections. Each point goes in exactly ONE section.
- Be FACTUAL — only extract what is explicitly stated. Do not infer or add information.
- Keep each bullet point to ONE sentence maximum.
- Status values: ✅ Done | 🔄 In Progress | ⏳ Open | 🚫 Blocked

Document: ${doc.name}

${excerpt}

---

Extract using this EXACT structure (keep each section brief):

## Topic
[1 sentence: what is this document about?]

## Key Decisions
[List up to 5 decisions made. One per line. Include responsible person if mentioned.]

## Action Items
[List tasks with owners and deadlines if mentioned. One per line. Mark status with ✅/🔄/⏳/🚫 icons.]

## Status Updates
[List key progress items or blockers. One per line. Mark status with ✅/🔄/⏳/🚫 icons.]

## Open Issues
[List unresolved questions or risks. One per line.]

LANGUAGE RULE: Write your output in the SAME LANGUAGE as the document content above. If the document is in Icelandic, write in Icelandic. If English, write in English.

<RESULT>
[your structured extraction here]
</RESULT>`;

                try {
                  // Use streaming call for per-doc summary (abortable, shows progress)
                  const summaryResult = await ollamaService.streamChatResponse(
                    [{ role: 'user', content: summaryPrompt }],
                    useAiSettingsStore.getState().foregroundModel || MODELS.foreground,
                    abortControllerRef.current?.signal, // allow abort via Stop button
                    1500, // max tokens for summary
                    MODELS.NOTEBOOK.ttfFloorMs, // use configured TTF floor (300s)
                    undefined // no tools
                  );

                  let summaryText = '';
                  for await (const token of summaryResult) {
                    if (token === '__TTF_EXCEEDED__') break;
                    summaryText += token;
                  }

                  // Extract <RESULT> content if present
                  const resultMatch = summaryText.match(/<RESULT>([\s\S]*?)<\/RESULT>/);
                  const cleanSummary = resultMatch
                    ? resultMatch[1].trim()
                    : summaryText.replace(/<RESULT>|<\/RESULT>/g, '').trim();

                  summaries.push({
                    name: doc.name,
                    summary:
                      cleanSummary ||
                      '(Model produced empty summary — document may be too large for local analysis)',
                  });
                } catch (err: any) {
                  console.error(`[Notebook] Per-doc summary failed for ${doc.name}:`, err);
                  summaries.push({
                    name: doc.name,
                    summary: `(Error summarizing: ${err.message || 'unknown'})`,
                  });
                }
              }

              // Stage 2: Synthesize summaries into the final structured output
              const synthMsg = t('notebook:chatStepSynthesizing', { n: numDocs + 1, docCount: summaries.length });
              setThinkingStep(synthMsg);
              // Update the assistant message in chat with visible progress
              updateLastForTurn((msg) => {
                if (msg.role === 'assistant') return { ...msg, content: synthMsg };
                return msg;
              });

              const summariesText = summaries
                .map((s) => `[DOCUMENT: ${s.name}]\n${s.summary}`)
                .join('\n\n---\n\n');

              // Build synthesis instructions that FORCE balanced per-document coverage
              const docListForPrompt = summaries.map((s) => `"${s.name}"`).join(', ');
              const perDocSectionHeaders = summaries
                .map((s) => `- **${s.name}**: (3 key updates max)`)
                .join('\n');

              // Always use structured synthesis for multi-doc — the user's prompt format
              // is secondary to ensuring balanced cross-document coverage
              const synthesisInstructions: string = [
                `You have structured extractions from ${numDocs} documents: ${docListForPrompt}.`,
                ``,
                `CRITICAL RULES:`,
                `1. You MUST cover ALL ${numDocs} documents. Do NOT skip any document.`,
                `2. In the "Key Updates" section, list EACH document separately with its name as a subheading.`,
                `3. Do NOT merge information from different documents into one bullet — keep them attributed.`,
                `4. In the Status Summary table, include rows from ALL documents.`,
                `5. If the same topic appears in multiple documents, note it in both places AND add a cross-reference row.`,
                `6. Do NOT repeat the same point multiple times. Say it ONCE, attribute it correctly.`,
                `7. Status values MUST be one of: ✅ Done | 🔄 In Progress | ⏳ Open | 🚫 Blocked`,
                `   - ✅ Done = completed, finished, approved, closed`,
                `   - 🔄 In Progress = actively being worked on, pending review, under discussion`,
                `   - ⏳ Open = not yet started, waiting for input, scheduled but not begun`,
                `   - 🚫 Blocked = stuck, delayed, waiting on external dependency, overdue without action`,
                `   NEVER use ❌ for a status unless something was explicitly cancelled or rejected.`,
                ``,
                `Required sections:`,
                ``,
                `### 1. Key Updates`,
                perDocSectionHeaders,
                ``,
                `### 2. Status Summary`,
                `| Topic | Status | Next Step |`,
                `|-------|--------|-----------|`,
                `(Include at least one row per document. Use the 4 status icons above.)`,
                ``,
                `### 3. Critical Open Items (max 5)`,
                `(What's blocking progress, what needs immediate attention)`,
                ``,
                `### 4. Progression & Changes`,
                `(If these documents cover the same project/topic over time, note what CHANGED between them: new decisions, resolved items, escalated issues. If unrelated, skip this section.)`,
                ``,
                `### 5. Next Meeting Agenda`,
                `(3-5 discussion topics, 2-3 questions to answer)`,
                ``,
                `LANGUAGE: ${outputLanguage === 'match documents' ? 'Write in the SAME LANGUAGE as the document content. If documents are in Icelandic, write in Icelandic. If English, write in English.' : 'Write your output in ' + outputLanguage + '.'}`,
                `Keep it concise — executives should be able to read this in 2 minutes.`,
              ].join('\n');

              enhancedPrompt = `[DOCUMENT ANALYSIS MODE]
Synthesize the document extractions below into a unified analysis.

Documents: ${docNames}

${summariesText}

---

User question: ${query.trim()}

${synthesisInstructions}

OUTPUT FORMAT (CRITICAL): Wrap your ENTIRE analysis in these XML tags:
<RESULT>
[your full markdown analysis here]
</RESULT>
Do NOT use action blocks or tool calls. Use ONLY the <RESULT> XML tags above.`;
              // Fall through to agentController.processMessageStream below
            } else {
              // Single doc: direct analysis (no map-reduce needed)
              const isComplexAnalysis =
                query.trim().toLowerCase().includes('meeting') ||
                query.trim().toLowerCase().includes('analyze') ||
                query.trim().toLowerCase().includes('summary');

              let analysisInstructions: string;
              if (isComplexAnalysis) {
                analysisInstructions = [
                  `Analyze the document and extract:`,
                  `1. Key topic and purpose`,
                  `2. Main findings, decisions, or facts`,
                  `3. Any action items, deadlines, or owners mentioned`,
                  `4. A brief summary of the overall content`,
                  `Be thorough but concise. Use the document's language.`,
                ].join('\n');
              } else {
                analysisInstructions = `Answer the user's question using ONLY information from the documents. Cite the document name for each claim.`;
              }

              enhancedPrompt = `[DOCUMENT ANALYSIS MODE]
Analyze the document content below.

Documents: ${docNames}

${docContext}

---

User question: ${query.trim()}

${analysisInstructions}

OUTPUT FORMAT (CRITICAL): Wrap your ENTIRE analysis in these XML tags:
<RESULT>
[your full markdown analysis here]
</RESULT>
Do NOT use action blocks or tool calls. Use ONLY the <RESULT> XML tags above.`;
              // Fall through to agentController.processMessageStream below
            }
          } else {
            // CLOUD MODE: full specialist context with source attribution
            const docContext = await buildRefTreeContext(query.trim());
            const docNames = selectedDocuments.map((d) => d.name).join(', ');
            const numDocs = selectedDocuments.length;
            enhancedPrompt = `[DOCUMENT ANALYSIS MODE]
Documents provided (${numDocs}): ${docNames}
Each block below is prefixed with [DOCUMENT: <name>].

---
${docContext}
---

User question: ${query.trim()}

Produce a thorough, source-grounded analysis, then call show_result with the complete Markdown output.`;
          }
        } else {
          // No documents selected — check for app help, then RAG-augmented context.
          const helpTopic = getHelpByKeyword(query.trim());
          if (helpTopic) {
            setThinkingStep(t('notebook:chatLookingUpAppHelp'));
            enhancedPrompt = `[APP HELP - reference for this answer]\n${helpTopic.title}\n${helpTopic.content}\n\nSteps: ${helpTopic.steps?.join(' | ') || 'N/A'}\n\nQuestion: ${query.trim()}`;
          } else {
            // RAG-augmented context from the SCOPED knowledge base only.
            let ragContext = '';
            try {
              if (ragService.isRAGEnabled() || knowledgeBaseId) {
                const ragResponse = await ragService.query({
                  query: query.trim(),
                  kbIds: knowledgeBaseId ? [knowledgeBaseId] : undefined,
                  projectId,
                  maxResults: 4,
                  maxChars: 3000,
                });
                if (ragResponse.success && ragResponse.context?.contextText) {
                  ragContext = ragResponse.context.contextText;
                  console.log('[EnhancedChatPanel] RAG context injected:', ragContext.length, 'chars');
                }
              }
            } catch (e) {
              console.warn('[EnhancedChatPanel] RAG query failed, falling back:', e);
            }

            if (ragContext) {
              enhancedPrompt = `[RETRIEVED CONTEXT — relevant passages from your knowledge bases]\n${ragContext}\n\n---\n\nBased on the above context (if relevant) and your general knowledge, answer:\n\n${query.trim()}`;
            } else {
              // STAGE 6 (Phase 6): NO raw ambient PROJECT_STATE injection. A
              // generated PROJECT_STATE / Digest document is MODEL NARRATIVE; it
              // is never spliced into the prompt merely because it exists in the
              // notebook. It may only reach a model through a classified,
              // explicitly-scoped retrieval path (a selected document or an
              // explicitly scoped KB query).
              enhancedPrompt = query.trim();
            }
          }
        }
      }

      // Handle reasoning mode vs normal mode
      if (refuseIfTurnOvertaken()) return;
      if (reasoningMode) {
        setReasoningLoading(true);
        setThinkingStep(t('notebook:chatReasoningWithTools'));

        const result = await executeWithReasoningLoop(
          enhancedPrompt,
          {
            conversationId,
            projectId: undefined,
            knowledgeBaseId,
            signal: abortControllerRef.current.signal,
          },
          {
            maxIterations: 5,
            stopOnUserResponse: true,
          },
          (iteration, toolCall, status) => {
            setThinkingStep(t('notebook:chatToolIteration', { n: iteration, tool: toolCall.name, status }));
          }
        );

        // Add the response as a message
        const reasoningMessage: Message = {
          role: 'assistant',
          content: result.content,
          timestamp: new Date(),
          agentName: 'Atlas (Reasoning)',
          toolCalls: result.iterations.flatMap((i: any) => i.toolCalls.map((t: any) => t.name)),
          metadata: {
            iterations: result.totalIterations,
            hitMaxIterations: result.hitMaxIterations,
          },
        };
        appendForTurn(reasoningMessage);
        setReasoningLoading(false);
        setThinkingStep(null);
        return;
      }

      // Normal streaming mode — for-await runs in the store (module scope), survives navigation.
      // The component can unmount mid-stream and tokens keep flowing; on remount the store has current content.
      // Skip creating a duplicate placeholder if one was already created during
      // the doc_analysis map-reduce pipeline (the existing message will be updated).
      if (!assistantPlaceholderCreated) {
        const placeholderMessage: Message = {
          role: 'assistant',
          content: '',
          timestamp: new Date(),
          agentName: 'Atlas',
          documentReferences: [],
        };
        appendForTurn(placeholderMessage);
      }

      if (hasActiveIngest && !hasSelectedDocuments) {
        setThinkingStep(t('notebook:chatFastModeProcessing'));
      }

      // CRITICAL FIX: Force cloud for doc_analysis OR source_grounded in cloud/hybrid mode
      // The agentController's catchupRouting uses message.length to decide cloud/local
      // But selected-doc analysis and source-grounded tasks should ALWAYS use cloud when not in local mode
      // Also force cloud when user approved cloud fallback from consent dialog (forceCloudOverride)
      const isCloudOrHybrid = !isLocalMode;
      const shouldForceCloud =
        forceCloudOverride ||
        (isCloudOrHybrid && (queryIntent === 'doc_analysis' || queryIntent === 'source_grounded'));
      console.log(`[ROUTE:${requestId}] Cloud override:`, {
        isLocalMode,
        isCloudOrHybrid,
        queryIntent,
        shouldForceCloud,
        forceCloudPassed: shouldForceCloud,
      });

      // Add document content for source_grounded intent when in cloud/hybrid mode
      if (hasSelectedDocuments && queryIntent === 'source_grounded' && shouldForceCloud) {
        // Fetch document content and add to prompt for cloud model
        setThinkingStep(t('notebook:chatLoadingDocumentContent'));
        const _sgDocCount = selectedDocuments.length;
        const PER_DOC_CHARS =
          _sgDocCount === 1
            ? MODELS.NOTEBOOK.perDocChars.single
            : _sgDocCount === 2
              ? MODELS.NOTEBOOK.perDocChars.two
              : MODELS.NOTEBOOK.perDocChars.many;
        const docParts: string[] = [];
        for (const doc of selectedDocuments) {
          let raw = (doc.content || '').trim();
          if (raw.length < 30 && doc.id) {
            try {
              const fetched = await tauriAdapter.invoke<any>('knowledgebase:getDocumentContent', {
                docId: doc.id,
              });
              if (fetched?.content && fetched.content.trim().length >= 30) {
                raw = fetched.content.trim();
              }
            } catch (_) {
              /* ignore */
            }
          }
          if (raw.length < 30) continue;
          const truncated =
            raw.length > PER_DOC_CHARS
              ? raw.substring(0, PER_DOC_CHARS) + '\n...[content truncated]'
              : raw;
          docParts.push(`[DOCUMENT: ${doc.name}]\n${truncated}`);
        }
        if (docParts.length > 0) {
          enhancedPrompt =
            docParts.join('\n\n---\n\n') + '\n\n---\n\nUser request: ' + enhancedPrompt;
        }
      }

      // Visual sources carry their own evidence contract. The synthesis model is
      // the layer where a caption became a service identity, a wall became
      // "primary support" and proximity became connectivity — the raw vision
      // output contained none of it. Appended once, for every analysis branch,
      // only when a selected source is actually visual.
      if (hasSelectedDocuments && hasVisualSource(selectedDocuments) && queryIntent !== 'plain_chat') {
        enhancedPrompt += `\n\n${VISUAL_EVIDENCE_DISCIPLINE}`;
      }

      // doc_analysis: use an ephemeral conversation ID so each analysis is stateless.
      // Failed retries save error messages to the notebook conversation history, and on the
      // next attempt the model sees that contaminated history and produces trivial responses.
      // The ephemeral ID is never reused, so no prior errors can pollute the request.
      // The visual conversation (appendMessage/startStream) still uses the real
      // display identity (`conversationKey`), never the ephemeral model id.
      const agentConversationId =
        queryIntent === 'doc_analysis' ? `doc_analysis_${Date.now()}` : conversationId;

      // Clear the assistant message content before streaming starts so the
      // stream tokens don't append to the progress message. The stream will
      // provide its own content (either the analysis text for normal mode,
      // or "✓ Analysis complete" for doc_analysis heavy-tier mode).
      if (assistantPlaceholderCreated) {
        updateLastForTurn((msg) => {
          if (msg.role === 'assistant') return { ...msg, content: '' };
          return msg;
        });
      }

      // Phase 6 — CLOUD NATIVE VISION. When selected sources are IMAGES and the
      // active cloud provider can inspect an image natively (Gemini / OpenRouter),
      // the ACTUAL pixels go to the provider as multimodal parts. The document
      // TEXT already in the prompt stays as ADDITIVE context; it is never a
      // substitute for the image. Local mode is unchanged — its vision pipeline
      // already turns an image into the text the local model reads.
      let visionImages: ResolvedVisionImage[] = [];
      if (hasSelectedDocuments && projectId && cloudNativeVisionAvailable()) {
        const imageDocs = selectedDocuments.filter((d) => isImageDocument(d));
        if (imageDocs.length > 0) {
          try {
            const resolvedVision = await resolveDocumentsForVision(imageDocs, projectId);
            visionImages = resolvedVision.images;
            if (resolvedVision.skipped > 0) {
              appWarn(
                '[Notebook]',
                `${resolvedVision.skipped} selected image(s) could not be attached to this vision turn`
              );
            }
          } catch (e) {
            visionImages = [];
            appWarn('[Notebook]', 'Native vision resolution failed', { error: String(e) });
          }
          if (visionImages.length > 0) {
            enhancedPrompt += `\n\n${renderAttachedImagesForPrompt(visionImages)}`;
          }
        }
      }

      if (refuseIfTurnOvertaken()) return;
      const stream = agentController.processMessageStream(enhancedPrompt, {
        // 4th-gate P0 / fifth-gate P0 — the operator's ACTUAL message, separate
        // from the composed prompt above. For a typed Notebook operation the
        // authority is the app-owned instruction, never the analysis text.
        userMessage: authorityUserMessage,
        turnOperation: operation,
        conversationId: agentConversationId,
        projectId,
        // M2 - the project this Notebook panel is displaying and persisting.
        // A turn that resolves to a different project is refused by the
        // controller rather than saved into a transcript the user cannot see.
        conversationProjectId: projectId ?? null,
        knowledgeBaseId,
        // Surface context: the work product open in the workspace, if any.
        surfaceArtifactId,
        surfaceArtifactTitle,
        // The sources this turn was BUILT from. Provenance only — the revision
        // a write produces may claim exactly what the model was shown, and the
        // capability router already knows documents were selected.
        sourceDocuments: selectedDocuments.map((d) => ({ id: d.id, name: d.name, type: d.type })),
        documentsSelected: hasSelectedDocuments,
        // Native image payloads for this turn (cloud native vision only). Undefined
        // on every text turn; the adapters are byte-for-byte unchanged without it.
        images: visionImages.length > 0 ? visionImages.map((v) => v.dataUrl) : undefined,
        // One provenance entry per SOURCE, even though a drawing source attaches
        // an overview plus several regions.
        imageSources: Array.from(
          new Map(
            visionImages.map((v) => [v.sourceId, { sourceId: v.sourceId, name: v.name, mime: v.mime }])
          ).values()
        ),
        signal: abortControllerRef.current.signal,
        // Single-brain: forceForeground is a no-op (one model handles everything).
        // Kept here for call-site compatibility; ignored in agentController.
        forceForeground: hasActiveIngest && !hasSelectedDocuments,
        // FORCE cloud for doc_analysis in cloud/hybrid mode
        forceCloud: shouldForceCloud,
        // Only a real chat surface may open the consent prompt; the controller
        // defaults to headless and fails closed if this is omitted.
        cloudConsentSurface: 'interactive',
        // Doc analysis uses an ephemeral model conversation (`doc_analysis_*`),
        // but the consent bar lives on the stable Notebook panel conversation.
        cloudConsentConversationId: conversationId,
      });

      // Hand the stream to the store — the for-await loop runs at module scope,
      // completely independent of this component's lifecycle. Returns abort fn for Stop button.
      streamAbortRef.current = startStream(conversationKey, stream);
      // sendMessage returns immediately; the store drives all further updates.
    } catch (error: any) {
      if (
        error.name !== 'AbortError' &&
        useNotebookChatStore.getState().getTranscriptGeneration(conversationKeyAtSend) ===
          generationAtSend
      ) {
        removeLastIfEmpty(conversationKey);
        appendMessage(conversationKey, {
          role: 'assistant',
          content: t('notebook:chatErrorEncountered', { error: error.message }),
          timestamp: new Date(),
        });
      }
    } finally {
      setReasoningLoading(false); // No-op for streaming mode; cleans up reasoning mode on error
      setThinkingStep(null); // Clear pre-stream thinking steps
      // NOTE: do NOT null abortControllerRef here — sendMessage() returns immediately after
      // startStream() and the finally block fires before any tokens arrive. The Stop button
      // needs the ref to remain set so it can abort the ongoing stream.
      // abortControllerRef is cleared inside stopGeneration() instead.
    }
  };

  const extractDocumentReferences = (content: string, docs: KnowledgeBaseDocument[]): string[] => {
    const references: string[] = [];
    const docNames = docs.map((d) => d.name.toLowerCase());

    docNames.forEach((name) => {
      if (content.toLowerCase().includes(name)) {
        references.push(docs.find((d) => d.name.toLowerCase() === name)?.name || '');
      }
    });

    return references.filter(Boolean);
  };

  const formatMessageWithCitations = (content: string, references: string[]) => {
    let formattedContent = content;
    const citationMap = new Map<string, number>();

    references.forEach((ref, index) => {
      citationMap.set(ref.toLowerCase(), index + 1);
    });

    // Add inline citations for document references
    references.forEach((ref) => {
      const citationNumber = citationMap.get(ref.toLowerCase());
      if (citationNumber) {
        const regex = new RegExp(`\\b${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
        formattedContent = formattedContent.replace(regex, (match) => {
          return `${match}[^${citationNumber}]`;
        });
      }
    });

    return formattedContent;
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    // Enter is a send path too: it must obey the same pending-Clear boundary as
    // the Send button and a programmatic send.
    if (isClearing) {
      if (e.key === 'Enter' && !e.shiftKey) e.preventDefault();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const clearChat = async () => {
    // M1 - clear the SAME project-scoped conversation the panel loads and
    // sends, and only clear the visible thread after the durable clear
    // succeeds. A failed clear leaves the conversation on screen and says so.
    //
    // The identity is pinned HERE: `conversationKey` in this closure is the
    // conversation that was displayed when Clear was clicked, so the durable
    // write cannot be re-aimed by switching projects while it runs.
    const identityAtClear = conversationKey;
    // The clearing flag belongs to the SHARED store, not to this instance, so
    // the submission boundary holds after the dialog closes and after this
    // panel unmounts. The returned ordinal identifies this attempt: two clears
    // of the same conversation cannot both apply their local completion.
    const attempt = useNotebookChatStore.getState().beginConversationClear(identityAtClear);
    clearAttemptRef.current = attempt;
    let succeeded = false;
    try {
      await agentController.clearContext(conversationId, projectId);
      succeeded = true;
    } catch (error) {
      appWarn(
        '[Notebook]',
        'Clear chat failed',
        { error: error instanceof Error ? error.message : String(error) }
      );
    } finally {
      // Every path releases this attempt. Success mirrors the durable clear into
      // the SHARED store for its OWN identity (safe after unmount, and it
      // advances the generation so stale saves/streams cannot resurrect the
      // thread); failure deliberately touches no message state.
      const store = useNotebookChatStore.getState();
      if (succeeded) {
        store.recordConversationCleared(identityAtClear);
      }
      store.endConversationClear(identityAtClear);
    }

    const isLatestAttempt =
      useNotebookChatStore.getState().getClearAttempt(identityAtClear) === attempt;

    if (!succeeded) {
      // Component-local effects are authorised only while the instance that
      // started this clear is LIVE, still displays the identity it targeted,
      // and this is still the latest attempt for it. After unmount there is no
      // conversation of ours on screen to correct — and a toast at that point
      // would be attributed to whatever project the user is now looking at.
      if (
        isLatestAttempt &&
        liveInstanceRef.current &&
        clearDialogIdentityRef.current === identityAtClear
      ) {
        setShowClearConfirm(false);
      }
      if (
        isLatestAttempt &&
        liveInstanceRef.current &&
        displayedIdentityRef.current === identityAtClear
      ) {
        toast.error(t('ai:clearChatFailedTitle'), t('ai:clearChatFailedMessage'));
      }
      return;
    }

    if (!liveInstanceRef.current) return;
    if (isLatestAttempt && clearDialogIdentityRef.current === identityAtClear) {
      setShowClearConfirm(false);
    }
    if (displayedIdentityRef.current !== identityAtClear) return;

    // A history read that started before the clear succeeded may still be
    // carrying the pre-clear transcript. Invalidate this instance's read before
    // showing the cleared conversation (the generation covers other instances).
    historySequenceRef.current += 1;
    historyIdentityRef.current = identityAtClear;
  };

  const stopGeneration = () => {
    console.log(`[STOP] stopGeneration called, aborting request`);
    setCancelling(true);
    abortControllerRef.current?.abort();
    abortControllerRef.current = null; // clear after aborting so next request gets a fresh controller
    streamAbortRef.current?.();
    streamAbortRef.current = null;
    setReasoningLoading(false);
    setThinkingStep(null);
    // Mark the last assistant placeholder as stopped (if it has no content yet)
    updateLastMessage(conversationKey, (msg) => {
      if (msg.role === 'assistant' && !msg.content) {
        return { ...msg, content: t('notebook:chatGenerationStoppedByUser'), timestamp: new Date() };
      }
      return msg;
    });
  };

  // The same truthful wait decision as Global Atlas. Reasoning mode has its own
  // real `thinkingStep`, so only a streaming turn uses the local/consent label.
  const localWaitKey = isStreaming
    ? localModelWaitLabelKey({
        provider: aiProvider,
        warmingUp: warmupStatus.isWarmingUp,
        firstTokenReceived: tokenReceivedRef.current,
        cancelling,
        consentPending: !!pendingCloudConsent,
      })
    : null;

  return (
    <div className="h-full flex flex-col bg-background">
      {/* Header */}
      <div className="p-3 border-b bg-muted/30">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-primary" />
            <h3 className="font-semibold text-xs uppercase tracking-wider">{t('notebook:chatDocumentChat')}</h3>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 ml-1 opacity-50 hover:opacity-100"
              onClick={() => {
                // Dispatch custom event to toggle DebugPanel
                window.dispatchEvent(new CustomEvent('toggle-debug-panel'));
              }}
              title={t('notebook:chatDebugTooltip')}
            >
              <Terminal className="h-3 w-3" />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            {warmupStatus.isWarmingUp ? (
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-400 border-blue-500/20 gap-1.5 h-6 px-2 rounded-full"
              >
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                {t('notebook:chatLoadingModel')}
              </Badge>
            ) : aiProvider !== 'ollama' ? (
              // Cloud mode (openrouter / hybrid) — always show cloud badge regardless of Ollama status
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-400 border-blue-500/20 gap-1.5 h-6 px-2 rounded-full"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                {t('notebook:chatCloudAiLive')}
              </Badge>
            ) : serverStatus &&
              Array.isArray(serverStatus) &&
              serverStatus.some((s) => s.running) ? (
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-green-500/10 text-green-500 border-green-500/20 gap-1.5 h-6 px-2 rounded-full"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                {t('notebook:chatLocalAiLive')}
              </Badge>
            ) : llamacppHealthy ? (
              // llama-server is healthy even if Ollama has no running models
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-green-500/10 text-green-500 border-green-500/20 gap-1.5 h-6 px-2 rounded-full"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                {t('notebook:chatLocalAiLive')}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="text-[9px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-500 border-amber-500/20 gap-1.5 h-6 px-2 rounded-full"
              >
                <div className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                {t('notebook:chatAiUnavailable')}
              </Badge>
            )}
            <Badge
              variant="secondary"
              className="text-[9px] font-bold uppercase tracking-wider h-6 px-2 rounded-full"
            >
              {selectedDocuments.length > 0
                ? (selectedDocuments.length === 1
                    ? t('notebook:chatSelectedDocsOne', { n: selectedDocuments.length })
                    : t('notebook:chatSelectedDocsOther', { n: selectedDocuments.length }))
                : t('notebook:chatAllDocuments')}
            </Badge>
          </div>
        </div>

        {/* Document Selector */}
        <div className="space-y-1">
          <Button
            variant="outline"
            size="xs"
            className="w-full justify-between h-6 px-2 text-xs"
            onClick={() => setShowDocumentSelector(!showDocumentSelector)}
          >
            <span className="flex items-center gap-1">
              <FileText className="h-3 w-3" />
              {selectedDocuments.length > 0
                ? (selectedDocuments.length === 1
                    ? t('notebook:chatDocsCountOne', { n: selectedDocuments.length })
                    : t('notebook:chatDocsCountOther', { n: selectedDocuments.length }))
                : t('notebook:chatAllDocs')}
            </span>
            {showDocumentSelector ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </Button>

          {showDocumentSelector && (
            <div className="bg-card border rounded-md p-2 space-y-1 max-h-48 overflow-y-auto relative">
              <div className="flex items-center justify-between mb-1 pb-1 border-b">
                <span className="text-[10px] font-medium uppercase text-muted-foreground">
                  {t('notebook:chatSelectDocuments')}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-4 w-4 hover:bg-muted"
                  onClick={() => setShowDocumentSelector(false)}
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
              {documents.map((doc) => (
                <label
                  key={doc.id}
                  className="flex items-center gap-1 cursor-pointer hover:bg-muted p-1 rounded"
                >
                  <input
                    type="checkbox"
                    checked={selectedDocuments.some((d) => d.id === doc.id)}
                    onChange={() => handleDocumentToggle(doc)}
                    className="rounded"
                  />
                  <span className="text-xs truncate flex-1">{doc.name}</span>
                  <Badge variant="outline" className="text-xs">
                    {documentSizeLabel(doc)}
                  </Badge>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.map((message, index) => (
          <div
            key={index}
            className={`flex gap-2 ${
              message.role === 'user'
                ? 'justify-end'
                : message.role === 'system'
                  ? 'justify-center'
                  : 'justify-start'
            }`}
          >
            {message.role === 'assistant' && (
              <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-1">
                <Bot className="h-3 w-3 text-primary" />
              </div>
            )}

            {message.role === 'system' ? (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-muted text-[10px] text-muted-foreground border animate-in fade-in zoom-in duration-300">
                {message.status === 'executing' && <Loader2 className="h-3 w-3 animate-spin" />}
                {message.status === 'success' && (
                  <CheckCircle2 className="h-3 w-3 text-green-500" />
                )}
                {message.status === 'error' && <AlertCircle className="h-3 w-3 text-red-500" />}
                <Terminal className="h-2.5 w-2.5 mr-1 opacity-50" />
                <span>{message.content}</span>
              </div>
            ) : (
              <div className="max-w-[80%] space-y-1">
                <Card
                  className={`${
                    message.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
                  }`}
                >
                  <CardContent className="p-3">
                    {message.kind === 'claim_correction' ? (
                      <ClaimCorrection content={message.content} />
                    ) : (
                      <div className="whitespace-pre-wrap text-sm leading-relaxed break-words">
                        {message.role === 'assistant' &&
                        message.documentReferences &&
                        message.documentReferences.length > 0
                          ? formatMessageWithCitations(message.content, message.documentReferences)
                          : message.content}
                      </div>
                    )}

                    {/* An answer that cites a recorded communication gets the
                        same click as the global chat: straight into the one
                        evidence dialog. Renders nothing without a source. */}
                    {message.role === 'assistant' && <AtlasSourceLinks content={message.content} />}

                    {/* App-generated verified confirmations — the ONLY element
                        carrying `data-verified`, and it renders only from
                        response metadata a model cannot write to. */}
                    {message.role === 'assistant' && (
                      <VerifiedConfirmations confirmations={message.metadata?.verifiedConfirmations} />
                    )}

                    {/* Atlas asked for a decision while the user was at their
                        desk. This is the SAME ApprovalCard as Global Atlas and
                        the dashboard, resolving the same pending request. */}
                    {typeof message.metadata?.approvalId === 'string' && (
                      <InlineApproval approvalId={message.metadata.approvalId} />
                    )}

                    {/* A large artifact edit that was PROPOSED, not applied. */}
                    {message.metadata?.artifactEditPreview && (
                      <ArtifactEditPreview preview={message.metadata.artifactEditPreview} />
                    )}

                    {/* Display generated image if present */}
                    {message.metadata?.imagePath && (
                      <div className="mt-2 space-y-1">
                        <div className="relative rounded-lg overflow-hidden border bg-background">
                          <img
                            src={message.metadata.imagePath}
                            alt={t('notebook:chatGeneratedImageAlt')}
                            className="max-w-full h-auto max-h-[300px] object-contain mx-auto"
                            onError={(e) => {
                              // DOM nodes, never an HTML string — same rule as
                              // ChatInterface's image fallback.
                              const target = e.target as HTMLImageElement;
                              target.style.display = 'none';
                              const parent = target.parentElement;
                              if (parent) {
                                const fallback = document.createElement('div');
                                fallback.className = 'p-3 text-center text-muted-foreground text-xs';
                                const line = document.createElement('p');
                                line.textContent = t('notebook:chatImageLoadError');
                                fallback.appendChild(line);
                                parent.replaceChildren(fallback);
                              }
                            }}
                          />
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                          <ImageIcon className="h-2.5 w-2.5" />
                          <span>{t('notebook:chatGeneratedImageLabel')}</span>
                          {message.metadata.generationTime && (
                            <span>({(message.metadata.generationTime / 1000).toFixed(1)}s)</span>
                          )}
                          {message.metadata.imagePath.startsWith('http') && (
                            <a
                              href={message.metadata.imagePath}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ml-auto flex items-center gap-0.5 hover:text-primary"
                            >
                              <ExternalLink className="h-2.5 w-2.5" />
                              {t('notebook:chatOpenImage')}
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Document References */}
                    {message.documentReferences && message.documentReferences.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-border/50">
                        <div className="flex items-center gap-1 mb-1">
                          <Quote className="h-3 w-3" />
                          <span className="text-xs font-medium">{t('notebook:chatRefsLabel')}</span>
                        </div>
                        <div className="space-y-1">
                          {message.documentReferences.map((ref, i) => (
                            <div key={i} className="flex items-center gap-1 text-xs">
                              <Badge variant="secondary" className="text-xs font-mono">
                                [^{i + 1}]
                              </Badge>
                              <span className="text-muted-foreground truncate">{ref}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  {message.role === 'user' ? (
                    <User className="h-3 w-3" />
                  ) : (
                    <Bot className="h-3 w-3" />
                  )}
                  <span>{formatTime(message.timestamp)}</span>
                  {/* Show response duration for assistant messages that took >5s */}
                  {message.role === 'assistant' &&
                    message.metadata?.responseDurationMs &&
                    (message.metadata.responseDurationMs as number) > 5000 && (
                      <>
                        <span>•</span>
                        <span className="text-amber-600 dark:text-amber-400">
                          {t('notebook:chatResponseDurationSuffix', { n: Math.round((message.metadata.responseDurationMs as number) / 1000) })}
                        </span>
                      </>
                    )}
                  {message.agentName && (
                    <>
                      <span>•</span>
                      <span className="font-medium text-primary/70">{message.agentName}</span>
                    </>
                  )}
                  {message.sources && message.sources.length > 0 && (
                    <>
                      <span>•</span>
                      <span>
                        {message.sources.length === 1
                          ? t('notebook:chatSourcesCountOne', { n: message.sources.length })
                          : t('notebook:chatSourcesCountOther', { n: message.sources.length })}
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}

            {message.role === 'user' && (
              <div className="w-6 h-6 rounded-full bg-muted flex items-center justify-center shrink-0 mt-1">
                <User className="h-3 w-3 text-muted-foreground" />
              </div>
            )}
          </div>
        ))}

        {loading && (
          <div className="flex justify-start gap-2">
            <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-1">
              <Loader2 className="h-3 w-3 text-primary animate-spin" />
            </div>
            <Card className="bg-card">
              <CardContent className="p-3">
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Sparkles className="h-3 w-3 animate-pulse" />
                  {localWaitKey ? t(localWaitKey) : thinkingStep || t('ai:thinkingEllipsis')}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Quick templates — shown when documents are selected */}
      {selectedDocuments.length > 0 && !loading && (
        <div className="px-3 pt-2 pb-0 flex items-center gap-2 flex-wrap border-t border-dashed border-muted">
          <span className="text-[10px] text-muted-foreground shrink-0">{t('notebook:chatQuick')}</span>
          <button
            onClick={() => sendMessage(MEETING_PREP_PROMPT)}
            className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-primary/8 hover:bg-primary/15 text-primary border border-primary/20 transition-colors"
            title={t('notebook:chatMeetingPrepTooltip')}
          >
            <ClipboardList className="h-2.5 w-2.5" />
            {t('notebook:chatMeetingPrep')}
          </button>
        </div>
      )}

      <CloudConsentBar conversationId={conversationId} />

      {/* Input */}
      <div className="p-3 border-t bg-muted/30">
        <div className="flex gap-2">
          <Textarea
            placeholder={
              selectedDocuments.length > 0
                ? (selectedDocuments.length === 1
                    ? t('notebook:chatAskAboutDocsOne', { n: selectedDocuments.length })
                    : t('notebook:chatAskAboutDocsOther', { n: selectedDocuments.length }))
                : t('notebook:chatAskAboutDocs')
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyPress={handleKeyPress}
            className="min-h-[40px] max-h-[80px] resize-none text-xs"
            disabled={loading || isClearing}
            aria-label={t('notebook:chatMessageInput')}
          />
          <Button
            onClick={() => (loading ? stopGeneration() : sendMessage())}
            disabled={isClearing || (!loading && !input.trim())}
            className={`px-2 ${loading ? 'bg-red-500 hover:bg-red-600' : ''}`}
            size="icon"
            title={
              isClearing
                ? t('notebook:chatClearingConversation')
                : loading
                  ? t('notebook:chatStopGeneration')
                  : t('notebook:chatSendMessage')
            }
            aria-label={
              isClearing
                ? t('notebook:chatClearingConversation')
                : loading
                  ? t('notebook:chatStopMessageGeneration')
                  : t('notebook:chatSendMessage')
            }
          >
            {isClearing ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : loading ? (
              <Square className="h-3 w-3" />
            ) : (
              <Send className="h-3 w-3" />
            )}
          </Button>
        </div>

        <div className="flex items-center justify-between mt-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setReasoningMode(!reasoningMode)}
              className={`transition-colors flex items-center gap-1 ${
                reasoningMode ? 'text-purple-600 font-medium' : 'hover:text-purple-600'
              }`}
              title={
                reasoningMode
                  ? t('notebook:chatReasoningOnTooltip')
                  : t('notebook:chatReasoningOffTooltip')
              }
            >
              <Sparkles className={`h-3 w-3 ${reasoningMode ? 'fill-purple-600' : ''}`} />
              {t('notebook:chatReasoning')}
            </button>
            <span>•</span>
            <span>{t('notebook:chatEnterToSend')}</span>
            <span>•</span>
            <button
              onClick={() => {
                // The dialog belongs to the identity displayed when it opened.
                clearDialogIdentityRef.current = conversationKey;
                setShowClearConfirm(true);
              }}
              disabled={isClearing}
              className="hover:text-destructive transition-colors flex items-center gap-1 disabled:opacity-40 disabled:pointer-events-none"
            >
              <Trash2 className="h-2.5 w-2.5" />
              {t('notebook:chatClearChat')}
            </button>
            {isClearing && (
              <>
                <span>•</span>
                <span
                  className="flex items-center gap-1 text-primary"
                  role="status"
                  aria-live="polite"
                  data-notebook-clearing="true"
                >
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  {t('notebook:chatClearingConversation')}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {hasActiveIngest && (
              <Badge
                variant="outline"
                className="text-xs text-amber-600 border-amber-300 flex items-center gap-1"
              >
                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                {t('notebook:chatFastMode')}
              </Badge>
            )}
            {selectedDocuments.length > 0 && (
              <Badge variant="outline" className="text-xs">
                {selectedDocuments.length === 1
                  ? t('notebook:chatDocsCountOne', { n: selectedDocuments.length })
                  : t('notebook:chatDocsCountOther', { n: selectedDocuments.length })}
              </Badge>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={showClearConfirm}
        onOpenChange={setShowClearConfirm}
        title={t('notebook:chatClearChatHistoryTitle')}
        description={t('notebook:chatClearChatHistoryDescription')}
        confirmText={t('notebook:chatClear')}
        variant="destructive"
        loading={isClearing}
        onConfirm={clearChat}
      />
    </div>
  );
}
