import { useState, useRef, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { appError } from '../store/useLogStore';
import { wasApplied } from '../lib/toolOutcome';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Zap,
  Paperclip,
  X,
  Loader2,
  CheckCircle2,
  FileText,
  Calendar,
  StickyNote,
  Square,
  ChevronDown,
  RotateCcw,
  Upload,
  AlertCircle,
  Eye,
  Scissors,
  Brain,
  Database,
  AlertTriangle,
  ThumbsUp,
  ThumbsDown,
  FolderOpen,
  Building2,
  ImageIcon,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Textarea } from '../components/ui/textarea';
import { Card, CardContent } from '../components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { agentController } from '../lib/agentController';
import { refTreeService } from '../lib/refTreeService';
import { ragService } from '../lib/ragService';
import { tauriAdapter } from '../lib/tauriAdapter';
import { MODELS } from '../lib/models';
import {
  routeCatchUp,
  type CatchUpResult,
  type CatchUpRoutingDecision,
  type CatchUpInput,
  type CatchUpItem,
  type AttachedImage,
} from '../lib/catchup';
import { toolExecutor, type ToolResult } from '../lib/toolExecutor';
import { createSystemAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { Note, Project, KnowledgeBase } from '@/shared/types';
import { DATA_CHANGED_EVENT, emitDataChanged } from '../lib/toolExecutor';
import { cn } from '@/shared/utils/cn';
import { useCatchUpStore, setCatchUpAbortController, getCatchUpAbortController } from '../store/useCatchUpStore';
import { detectLanguage } from '../lib/catchup/languageDetector';
import { classifyContent, type ClassificationResult } from '../lib/catchup/contentClassifier';
import { getPlaybookEngine, usePendingApprovals, usePlaybooks } from '../lib/playbooks';
import { PlaybookActionSection } from '../components/playbook/PlaybookActionSection';
import { useToast } from '../components/ui/toast';
import type { PlaybookAction } from '../components/playbook/types';
import type { Playbook } from '../lib/playbooks';
import { ScaffoldReviewModal } from '../components/project/ScaffoldReviewModal';

// v3.79.23 2b-1 — Catch-Up is a user-triggered, app-authored workflow that turns
// the user's pasted/analysed text into task/event/note rows. It is a separately
// authorized pathway, bounded to those three create tools; it is never a
// general write permission.
const catchUpWriteAuthority = createSystemAuthority({
  subsystem: 'scaffold',
  tools: ['create_task', 'create_event', 'create_note'],
});
import { createAndExtractSession, type ScaffoldSession } from '../lib/scaffoldSessionService';
import { formatDate, formatTime, toIsoDate } from '../lib/dateFormat';

// Items with confidence below this threshold are held for user review instead of auto-executing.
const CONFIDENCE_THRESHOLD = 0.75;

// Threshold (chars) above which extraction is offloaded to the background job system.
// Set to match the cloud handler's maxInputChars (50 000) so all real-world
// catch-up content goes through the inline routing path (LocalCatchUpHandler /
// CloudCatchUpHandler) and results are shown immediately. Only genuinely
// oversized payloads (> 50 KB of text) fall back to the Rust background job.
// IMPORTANT: keep in sync with CLOUD_CATCHUP_POLICY.maxInputChars in types.ts.
const BACKGROUND_THRESHOLD = 50_000;

// Focused extraction system prompt for the Rust job processor (> 50 K path).
// Language is injected at call-time via buildJobSystemPrompt().
function buildJobSystemPrompt(detectedLanguage: string): string {
  return `LANGUAGE RULE (ABSOLUTE PRIORITY):
The input content is written in ${detectedLanguage}.
You MUST respond entirely in ${detectedLanguage}.
Every task title, event title, note title, and note content must be in ${detectedLanguage}.

You are a data extraction assistant. Extract structured items from catch-up content.

For every action item, task, or to-do: output a create_task block.
For every meeting, deadline, or scheduled date: output a create_event block.
For every decision or significant discussion point: output a create_note block.
Always save the full original content as a single create_note titled "Catch-Up: [date]".

Use EXACTLY this format — one block per item, no other text before the blocks:
\`\`\`action
{"tool": "create_task", "args": {"title": "...", "priority": "high", "status": "todo"}}
\`\`\`

\`\`\`action
{"tool": "create_event", "args": {"title": "...", "startDate": "YYYY-MM-DD"}}
\`\`\`

\`\`\`action
{"tool": "create_note", "args": {"title": "...", "content": "..."}}
\`\`\`

After all blocks, write one brief sentence confirming what you created. Do not include explanatory text before the action blocks.`;
}

// ============================================================
// Types
// ============================================================

interface AttachedFile {
  id: string;
  name: string;
  size: number;
  content: string;
  type: string;
}

// ============================================================
// ReviewQueueItem — single low-confidence item awaiting approval
// ============================================================

interface ReviewQueueItemProps {
  item: CatchUpItem;
  projectId: string | undefined;
  onApprove: () => void;
  onDismiss: () => void;
}

const ITEM_TYPE_LABEL_KEY: Record<string, string> = {
  task: 'misc:catchupItemTypeTask',
  event: 'misc:catchupItemTypeEvent',
  note: 'misc:catchupItemTypeNote',
};

function ReviewQueueItem({ item, projectId, onApprove, onDismiss }: ReviewQueueItemProps) {
  const { t } = useTranslation(['misc']);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typeIcon = item.type === 'task'
    ? <CheckCircle2 className="h-3.5 w-3.5 text-blue-400" />
    : item.type === 'event'
      ? <Calendar className="h-3.5 w-3.5 text-purple-400" />
      : <StickyNote className="h-3.5 w-3.5 text-amber-400" />;

  const handleApprove = async () => {
    setLoading(true);
    setError(null);
    try {
      const ctx = { aiSource: 'CatchUp', mutationAuthority: catchUpWriteAuthority };
      let result: ToolResult | undefined;
      if (item.type === 'task') {
        result = await toolExecutor.execute({ name: 'create_task', args: { title: item.title, priority: item.priority || 'medium', status: item.status || 'todo', assignee: item.assignee, dueDate: item.date, projectId } }, ctx);
      } else if (item.type === 'event') {
        result = await toolExecutor.execute({ name: 'create_event', args: { title: item.title, startDate: item.date || new Date().toISOString().split('T')[0], projectId } }, ctx);
      } else if (item.type === 'note') {
        result = await toolExecutor.execute({ name: 'create_note', args: { title: item.title, content: item.content || '', projectId } }, ctx);
      }
      // "Accept All" (below) already checks wasApplied and keeps a failed item
      // in the queue for retry. This single-item path used to call onApprove()
      // — clearing the item from the queue — unconditionally, so a refused
      // write (e.g. a duplicate-task block) silently vanished from the review
      // queue looking exactly like a success.
      if (result && !wasApplied(result.content, result.metadata)) {
        setError(result.content);
        return;
      }
      onApprove();
    } catch (e) {
      console.error('[ReviewQueueItem] Approve failed:', e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <div className="shrink-0">{typeIcon}</div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium truncate">{item.title}</p>
        <p className="text-[10px] text-muted-foreground">
          {ITEM_TYPE_LABEL_KEY[item.type] ? t(ITEM_TYPE_LABEL_KEY[item.type]) : item.type}
          {item.date && ` · ${item.date}`}
          {item.confidence != null && (
            <span className="ml-1 text-amber-500">{t('misc:catchupPercentConfident', { pct: Math.round(item.confidence * 100) })}</span>
          )}
        </p>
        {error && (
          // A refused write must never disappear from the queue looking like
          // a success — the item stays (onApprove was not called) and this
          // says why, so the user can fix it (e.g. rename a duplicate) and
          // retry instead of wondering where it went.
          <p className="text-[10px] text-destructive truncate" title={error}>{error}</p>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={handleApprove}
          disabled={loading}
          className="p-1 rounded text-emerald-500 hover:bg-emerald-500/10 transition-colors disabled:opacity-50"
          title={t('misc:catchupCreateThisItem')}
        >
          <ThumbsUp className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={onDismiss}
          className="p-1 rounded text-muted-foreground hover:bg-muted/50 transition-colors"
          title={t('misc:catchupSkipThisItem')}
        >
          <ThumbsDown className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

// ============================================================
// Component
// ============================================================

export function CatchUp() {
  const { t } = useTranslation(['misc']);
  // Navigation
  const navigate = useNavigate();

  // Persistent state (survives page navigation via Zustand store)
  const {
    phase,
    streamContent,
    createdSummary,
    backgroundJobId,
    processingProgress,
    savedFilePath,
    setPhase,
    appendStreamContent,
    setStreamContent,
    setCreatedSummary,
    setBackgroundJobId,
    setProcessingProgress,
    setSavedFilePath,
    reset,
  } = useCatchUpStore();

  // Content
  const [input, setInput] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('auto');
  const [projects, setProjects] = useState<Project[]>([]);

  // History
  const [history, setHistory] = useState<Note[]>([]);

  // UI
  const [warmupStatus, setWarmupStatus] = useState({ isWarmingUp: false, modelName: '' });
  const [isDragging, setIsDragging] = useState(false);
  const [isAttaching, setIsAttaching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Low-confidence items held for user review
  const [reviewQueue, setReviewQueue] = useState<CatchUpItem[]>([]);
  const [reviewQueueProjectId, setReviewQueueProjectId] = useState<string | undefined>();

  // Create Project from Documents flow
  const [isCreatingProjectFromDocs, setIsCreatingProjectFromDocs] = useState(false);
  const [scaffoldSession, setScaffoldSession] = useState<ScaffoldSession | null>(null);
  const [scaffoldReviewOpen, setScaffoldReviewOpen] = useState(false);
  const [createdProjectId, setCreatedProjectId] = useState<string | null>(null);

  // Content classification — determines if input is project documentation vs meeting notes
  const [classificationDismissed, setClassificationDismissed] = useState(false);
  const contentClassification: ClassificationResult = useMemo(
    () => classifyContent(input, attachedFiles.length),
    [input, attachedFiles.length]
  );

  const updateProgress = (
    stage: 'idle' | 'analyzing' | 'extracting' | 'chunking' | 'embedding' | 'indexing' | 'complete',
    percent: number,
    message: string
  ) => {
    console.log(`[CatchUp] Progress: ${stage} - ${percent}% - ${message}`);
    setProcessingProgress({ stage, percent, message });
  };

  // Playbook actions
  const [playbookActions, setPlaybookActions] = useState<PlaybookAction[]>([]);
  const [isLoadingPlaybooks, setIsLoadingPlaybooks] = useState(false);
  const [selectedPlaybookId, setSelectedPlaybookId] = useState<string>('');
  const pendingApprovals = usePendingApprovals();
  const registeredPlaybooks = usePlaybooks();

  // abortRef is module-level (in useCatchUpStore) so Stop still works after navigation
  const streamEndRef = useRef<HTMLDivElement>(null);
  const toast = useToast();

  // ── Lifecycle ─────────────────────────────────────────────

  useEffect(() => {
    loadProjects();
    loadHistory();
    loadPlaybookActions();
  }, []);

  // Load triggered playbooks on mount
  const loadPlaybookActions = async () => {
    setIsLoadingPlaybooks(true);
    try {
      const engine = getPlaybookEngine();
      if (!engine) {
        console.log('[CatchUp] Playbook engine not available');
        setIsLoadingPlaybooks(false);
        return;
      }
      const playbooks: Playbook[] = engine.getTriggeredPlaybooks();
      const actions: PlaybookAction[] = playbooks.map((p) => ({
        id: `action_${p.id}_${Date.now()}`,
        playbookId: p.id,
        playbookName: p.name,
        title: `Run ${p.name}`,
        description: p.description,
        priority: 'medium' as const,
        category: p.category,
        suggestedAction: `Execute ${p.name} workflow`,
        createdAt: new Date().toISOString(),
      }));
      setPlaybookActions(actions);
    } catch (err) {
      console.error('[CatchUp] Failed to load playbook actions:', err);
    } finally {
      setIsLoadingPlaybooks(false);
    }
  };

  // Warmup badge polling
  useEffect(() => {
    const poll = setInterval(() => {
      const status = agentController.getWarmupStatus();
      setWarmupStatus(status);
      if (!status.isWarmingUp) clearInterval(poll);
    }, 500);
    return () => clearInterval(poll);
  }, []);

  // Auto-scroll terminal during streaming
  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [streamContent]);

  // Refresh history when data changes (tool executions update notes/tasks/events)
  useEffect(() => {
    const handler = () => loadHistory();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, []);

  // ── Data loaders ──────────────────────────────────────────

  const loadProjects = async () => {
    try {
      const list: Project[] = await tauriAdapter.invoke('project:list', {});
      setProjects(list || []);
    } catch (e) {
      console.error('[CatchUp] Failed to load projects:', e);
    }
  };

  const loadHistory = async () => {
    try {
      const all: Note[] = await tauriAdapter.invoke('note:list', {});
      const catchUpNotes = (all || [])
        .filter((n) => n.title.startsWith('Catch-Up:'))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 10);
      setHistory(catchUpNotes);
    } catch (e) {
      console.error('[CatchUp] Failed to load history:', e);
    }
  };

  // ── Knowledge base bootstrap ──────────────────────────────

  const getCatchUpKbId = async (): Promise<string> => {
    const stored = localStorage.getItem('catchup-kb-id');
    if (stored) return stored;
    const kb = (await tauriAdapter.invoke<KnowledgeBase>('knowledgebase:create', {
      name: 'Catch-Up Inbox',
      description: 'Auto-created inbox for Catch-Up page file attachments',
    })) as KnowledgeBase;
    localStorage.setItem('catchup-kb-id', kb.id);
    return kb.id;
  };

  // ── File handling ─────────────────────────────────────────

  const handleAttachFile = async () => {
    setIsAttaching(true);
    try {
      const result = await tauriAdapter.invoke<any>('dialog:openFile', {
        title: 'Attach Files to Catch-Up',
        multiple: true,
        filters: [
          { name: 'Documents', extensions: ['pdf', 'txt', 'md', 'docx', 'doc', 'csv', 'xlsx'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });

      if (!result || result.canceled || !result.filePaths?.length) return;

      const kbId = await getCatchUpKbId();

      for (const filePath of result.filePaths as string[]) {
        try {
          const doc = await tauriAdapter.invoke<any>('dialog:parseAndUploadFile', {
            knowledgeBaseId: kbId,
            filePath,
          });
          if (doc?.document) {
            const { document } = doc;
            setAttachedFiles((prev) => [
              ...prev,
              {
                id: document.id,
                name: document.name,
                size: document.metadata?.fileSize || 0,
                content: document.content,
                type: document.type,
              },
            ]);
            // Background: index into RAG (fire-and-forget; text files only)
            if (document.content && !document.metadata?.needsOcr) {
              ragService
                .indexDocument(document.id, document.content, { title: document.name })
                .catch((e) => console.warn('[CatchUp] RAG index skipped:', document.name, e));
            }
          }
        } catch (e) {
          console.error('[CatchUp] Failed to attach file:', filePath, e);
          setError(
            t('misc:catchupFailedToReadFile', { name: filePath.split(/[\\/]/).pop() })
          );
          setTimeout(() => setError(null), 5000);
        }
      }
    } finally {
      setIsAttaching(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;

    for (const file of files) {
      // Images go into the image tray, not as text attachments
      if (file.type.startsWith('image/')) {
        addImageFromBlob(file, file.name);
        continue;
      }

      const isText =
        file.type.startsWith('text/') ||
        file.name.endsWith('.md') ||
        file.name.endsWith('.csv') ||
        file.name.endsWith('.txt');

      if (isText) {
        const content = await file.text();
        setAttachedFiles((prev) => [
          ...prev,
          {
            id: `drop-${Date.now()}-${file.name}`,
            name: file.name,
            size: file.size,
            content,
            type: 'text',
          },
        ]);
      } else {
        // PDFs and binary files: use native file path (Tauri sets file.path on dropped files)
        const nativePath: string | undefined = (file as any).path;
        if (nativePath) {
          try {
            const kbId = await getCatchUpKbId();
            // Prefer tauriAdapter (Tauri native); fall back to electron bridge shim if present
            const invoker: (cmd: string, args: any) => Promise<any> =
              (cmd, args) => tauriAdapter.invoke<any>(cmd, args);
            const doc = await invoker('dialog:parseAndUploadFile', {
              knowledgeBaseId: kbId,
              filePath: nativePath,
            });
            if (doc?.document) {
              const { document } = doc;
              setAttachedFiles((prev) => [
                ...prev,
                {
                  id: document.id,
                  name: document.name,
                  size: document.metadata?.fileSize || file.size,
                  content: document.content,
                  type: document.type,
                },
              ]);
              if (document.content && !document.metadata?.needsOcr) {
                ragService
                  .indexDocument(document.id, document.content, { title: document.name })
                  .catch((e) =>
                    console.warn('[CatchUp] RAG index skipped (drop):', document.name, e)
                  );
              }
            }
          } catch (e) {
            console.error('[CatchUp] Drop upload failed:', file.name, e);
            setError(t('misc:catchupFailedToAttachFile', { name: file.name }));
            setTimeout(() => setError(null), 5000);
          }
        } else {
          setError(t('misc:catchupUseAttachButton', { name: file.name }));
          setTimeout(() => setError(null), 6000);
        }
      }
    }
  };

  // ── Image handling ────────────────────────────────────────

  const addImageFromBlob = (blob: Blob, name: string) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(',')[1] || '';
      setAttachedImages((prev) => [
        ...prev,
        {
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name,
          mimeType: blob.type || 'image/png',
          base64,
          dataUrl,
        },
      ]);
    };
    reader.readAsDataURL(blob);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData.items);
    const imageItems = items.filter((item) => item.type.startsWith('image/'));
    if (imageItems.length === 0) return;

    e.preventDefault(); // Don't paste images as broken text
    imageItems.forEach((item, idx) => {
      const blob = item.getAsFile();
      if (blob) addImageFromBlob(blob, `pasted-image-${idx + 1}.png`);
    });
  };

  // ── Prompt construction ───────────────────────────────────

  const buildPrompt = async (): Promise<string> => {
    const project = projects.find((p) => p.id === selectedProjectId);
    const projectContext = project
      ? `Target Project: "${project.name}" — create all tasks, events, and notes under this project.`
      : `Auto-detect the relevant project from the content by matching against known project names. If content mentions multiple projects, create items in their respective projects.`;

    const today = formatDate(Date.now());

    let fileSection = '';
    if (attachedFiles.length > 0) {
      const fileParts: string[] = [];
      for (const f of attachedFiles) {
        try {
          const tree = await refTreeService.getOrParse(f.id, f.content, f.name);
          const ctx = refTreeService.buildCatchUpContext(tree, 2800);
          fileParts.push(`\n[ATTACHED FILE: ${f.name}]\n${ctx}\n[END FILE]`);
        } catch {
          fileParts.push(
            `\n[ATTACHED FILE: ${f.name}]\n${f.content.substring(0, 3000)}\n[END FILE]`
          );
        }
      }
      fileSection = fileParts.join('\n');
    }

    return `Process this catch-up content and take ALL of the following actions right now:

1. CREATE TASKS — for every action item, responsibility, to-do, or follow-up found. Set priority (urgent/high/medium/low) based on urgency language. Include assignee and due date if mentioned.
2. CREATE EVENTS — for every meeting, deadline, or scheduled date mentioned. Include attendees, location, and time if found.
3. CREATE NOTES — document all decisions made. One note per significant decision, with full context explaining why the decision was made.
4. CREATE NOTE — save the complete catch-up content as meeting notes with the title exactly: "Catch-Up: ${today}"

${projectContext}

After creating everything, respond with a clear summary listing every single task, event, and note you created by name. Be exhaustive — do not skip anything.

[CATCH-UP CONTENT]
${input}${fileSection}
[END CONTENT]`;
  };

  // ── Main processing ───────────────────────────────────────

  const handleProcess = async () => {
    if (!input.trim() && attachedFiles.length === 0) return;

    setStreamContent('');
    setCreatedSummary(null);
    setBackgroundJobId(null);
    setError(null);
    setProcessingProgress({ stage: 'idle', percent: 0, message: '' });

    // Measure total content size to decide inline vs background
    const totalContentLength =
      input.length + attachedFiles.reduce((sum, f) => sum + f.content.length, 0);

    const prompt = await buildPrompt();
    const projectId = selectedProjectId !== 'auto' ? selectedProjectId : undefined;

    if (totalContentLength > BACKGROUND_THRESHOLD) {
      updateProgress('analyzing', 10, t('misc:catchupProgressOffloading'));
      // ── Oversized content (> 50 KB) → background Rust job ──
      const detectedLang = detectLanguage(input);
      try {
        const jobId: string = await tauriAdapter.invoke<string>('job:create', {
          jobType: 'extract_catchup',
          messages: [
            { role: 'system', content: buildJobSystemPrompt(detectedLang) },
            { role: 'user', content: prompt },
          ],
          model: MODELS.heavy,
          projectId,
        });
        setBackgroundJobId(jobId);
        setPhase('background');
        console.log('[CatchUp] Large content offloaded to background job:', jobId);
      } catch (err: any) {
        setError(err?.message || t('misc:catchupFailedBackgroundExtraction'));
        setPhase('input');
      }
      return;
    }

    // ── Small content → inline streaming ──
    setPhase('processing');
    setCatchUpAbortController(new AbortController());

    try {
      updateProgress('analyzing', 15, t('misc:catchupProgressAnalyzingStructure'));

      // Use the new dual-profile CatchUp routing system
      const project = projects.find((p) => p.id === selectedProjectId);

      const today = formatDate(Date.now());

      // Build file context if needed
      let fileSection = '';
      if (attachedFiles.length > 0) {
        const fileParts: string[] = [];
        for (const f of attachedFiles) {
          try {
            const tree = await refTreeService.getOrParse(f.id, f.content, f.name);
            const ctx = refTreeService.buildCatchUpContext(tree, 2800);
            fileParts.push(`\n[ATTACHED FILE: ${f.name}]\n${ctx}\n[END FILE]`);
          } catch {
            fileParts.push(
              `\n[ATTACHED FILE: ${f.name}]\n${f.content.substring(0, 3000)}\n[END FILE]`
            );
          }
        }
        fileSection = fileParts.join('\n');
      }

      // Full content for the routing decision
      const fullContent = `${input}${fileSection}`;

      // Get the AI provider from settings
      const { aiProvider } = useAiSettingsStore.getState();

      // Route to local or cloud handler based on provider and content size
      const decision: CatchUpRoutingDecision = routeCatchUp(
        aiProvider as 'ollama' | 'hybrid' | 'openrouter',
        fullContent.length
      );

      console.log('[CatchUp] Routing decision:', decision.mode, '- reason:', decision.reason);

      updateProgress('analyzing', 25, t('misc:catchupProgressUsingMode', { mode: decision.mode }));

      // Build the CatchUpInput
      const catchUpInput: CatchUpInput = {
        content: fullContent,
        projectContext: project ? { projectId: project.id, projectName: project.name } : undefined,
        today,
        attachedFiles: attachedFiles.map((f) => ({ name: f.name, content: f.content })),
        attachedImages: attachedImages.length > 0 ? attachedImages : undefined,
        surface: 'interactive',
      };

      updateProgress('extracting', 35, t('misc:catchupProgressExtractingItems'));
      // Execute via the selected handler
      const result: CatchUpResult = await decision.handler.execute(catchUpInput);

      console.log('[CatchUp] Result:', {
        mode: result.mode,
        itemsCount: result.items.length,
        hasMore: result.hasMore,
        truncated: result.truncated,
        processingTimeMs: result.processingTimeMs,
      });

      updateProgress('chunking', 55, t('misc:catchupProgressProcessingItems', { n: result.items.length }));

      // Split into high-confidence (auto-execute) and low-confidence (review queue)
      const autoItems = result.items.filter((i) => (i.confidence ?? 1) >= CONFIDENCE_THRESHOLD);
      const pendingReview = result.items.filter((i) => (i.confidence ?? 1) < CONFIDENCE_THRESHOLD);

      console.log(`[CatchUp] Auto-executing ${autoItems.length} items, holding ${pendingReview.length} for review`);

      const auditCtx = { aiSource: 'CatchUp', mutationAuthority: catchUpWriteAuthority };

      // Create items via tool executor
      const createdTasks: string[] = [];
      const createdEvents: string[] = [];
      const createdNotes: string[] = [];

      for (const item of autoItems) {
        try {
          if (item.type === 'task') {
            await toolExecutor.execute(
              {
                name: 'create_task',
                args: {
                  title: item.title,
                  priority: item.priority || 'medium',
                  status: item.status || 'todo',
                  assignee: item.assignee,
                  dueDate: item.date,
                  projectId: project?.id,
                },
              },
              auditCtx
            );
            createdTasks.push(item.title);
          } else if (item.type === 'event') {
            await toolExecutor.execute(
              {
                name: 'create_event',
                args: {
                  title: item.title,
                  startDate: item.date || new Date().toISOString().split('T')[0],
                  projectId: project?.id,
                },
              },
              auditCtx
            );
            createdEvents.push(item.title);
          } else if (item.type === 'note') {
            await toolExecutor.execute(
              {
                name: 'create_note',
                args: {
                  title: item.title,
                  content: item.content || '',
                  projectId: project?.id,
                },
              },
              auditCtx
            );
            createdNotes.push(item.title);
          }
        } catch (itemError) {
          console.error('[CatchUp] Error creating item:', item.title, itemError);
        }
      }

      // Also create summary note if provided (cloud mode)
      if (result.summaryNote) {
        try {
          await toolExecutor.execute(
            {
              name: 'create_note',
              args: {
                title: result.summaryNote.title,
                content: result.summaryNote.content,
                projectId: project?.id,
              },
            },
            auditCtx
          );
          createdNotes.push(result.summaryNote.title);
        } catch (summaryError) {
          console.error('[CatchUp] Error creating summary note:', summaryError);
        }
      }

      // Hold low-confidence items for user review
      if (pendingReview.length > 0) {
        setReviewQueue(pendingReview);
        setReviewQueueProjectId(project?.id);
      }

      updateProgress('indexing', 85, t('misc:catchupProgressUpdatingViews'));
      // Set created summary for UI
      setCreatedSummary({
        tasks: createdTasks,
        events: createdEvents,
        notes: createdNotes,
      });

      // Show user feedback about what was created
      const summaryText = t('misc:catchupStreamSummary', {
        tasks: createdTasks.length,
        events: createdEvents.length,
        notes: createdNotes.length,
      });
      appendStreamContent(summaryText);

      if (result.hasMore) {
        appendStreamContent(
          t('misc:catchupStreamMoreItemsNote')
        );
      }

      updateProgress('complete', 100, t('misc:catchupProgressComplete'));
      setPhase('done');
      setCatchUpAbortController(null);
      loadHistory();

      // ── Write summary file to project's attached folder ──
      // Fire-and-forget: non-blocking, no error surfacing if it fails
      if (project?.id && (createdTasks.length + createdEvents.length + createdNotes.length) > 0) {
        (async () => {
          try {
            const allProjects = await tauriAdapter.invoke<any[]>('project:list', undefined);
            const proj = (allProjects || []).find((p: any) => p.id === project.id);
            const attachedFolder = proj?.metadata?.attachedFolder;
            if (!attachedFolder) return; // No folder attached — skip silently

            const todayISO = new Date().toISOString().split('T')[0];
            const fileName = `catch-up-${todayISO}.md`;

            // Check if file already exists — append suffix if so
            let filePath = `${attachedFolder.replace(/\\/g, '/')}/${fileName}`;
            try {
              const existsResult = await tauriAdapter.invoke<{ exists: boolean }>('system_fs_exists', {
                path: filePath,
                rootFolder: attachedFolder,
              });
              if (existsResult?.exists) {
                // Already exists for today — add a sequence number
                let seq = 2;
                while (seq < 10) {
                  const altPath = `${attachedFolder.replace(/\\/g, '/')}/catch-up-${todayISO}-${seq}.md`;
                  const altExists = await tauriAdapter.invoke<{ exists: boolean }>('system_fs_exists', {
                    path: altPath,
                    rootFolder: attachedFolder,
                  });
                  if (!altExists?.exists) {
                    filePath = altPath;
                    break;
                  }
                  seq++;
                }
              }
            } catch {
              // If exists check fails, just try writing to the base path
            }

            // Build the markdown summary
            const now = new Date();
            const timeStr = formatTime(now);
            const projectName = proj?.name || 'Unknown';

            let md = `# Catch-Up Summary — ${todayISO}\n\n`;
            md += `**Project:** ${projectName}  \n`;
            md += `**Processed:** ${timeStr}  \n\n`;
            md += `---\n\n`;

            if (createdTasks.length > 0) {
              md += `## Tasks Created (${createdTasks.length})\n\n`;
              for (const t of createdTasks) {
                md += `- [ ] ${t}\n`;
              }
              md += '\n';
            }

            if (createdEvents.length > 0) {
              md += `## Events Created (${createdEvents.length})\n\n`;
              for (const ev of createdEvents) {
                md += `- 📅 ${ev}\n`;
              }
              md += '\n';
            }

            if (createdNotes.length > 0) {
              md += `## Notes Created (${createdNotes.length})\n\n`;
              for (const n of createdNotes) {
                md += `- 📝 ${n}\n`;
              }
              md += '\n';
            }

            md += `---\n\n*Generated by Gunnars Notebook Catch-Up*\n`;

            await tauriAdapter.invoke('system_fs_write_text', {
              path: filePath,
              content: md,
              rootFolder: attachedFolder,
            });

            // Notify FolderBrowser to refresh
            window.dispatchEvent(
              new CustomEvent(DATA_CHANGED_EVENT, {
                detail: { type: 'folder', action: 'write', id: filePath },
              })
            );

            setSavedFilePath(filePath);
            console.log('[CatchUp] Summary file written to:', filePath);
          } catch (err) {
            console.warn('[CatchUp] Failed to write summary file to attached folder (non-blocking):', err);
            // Don't surface error — the in-app items were created successfully
          }
        })();
      }
    } catch (err: any) {
      setCatchUpAbortController(null);
      if (err?.name !== 'AbortError') {
        setError(err?.message || t('misc:catchupProcessingFailed'));
        setPhase('input');
      } else {
        setPhase('input');
      }
    }
  };

  const handleStop = () => {
    console.log('[CatchUp] Stop requested');

    const ac = getCatchUpAbortController();
    if (ac) {
      ac.abort();
      console.log('[CatchUp] Abort signal sent');
    }

    toast.info(
      t('misc:catchupRequestStoppedTitle'),
      t('misc:catchupRequestStoppedDesc')
    );

    setPhase('stopping');

    setTimeout(() => {
      setPhase('input');
      setError(null);
      console.log('[CatchUp] Returned to input state after stop');
    }, 2000);
  };

  const handleReset = () => {
    setCatchUpAbortController(null);
    reset();
    setInput('');
    setAttachedFiles([]);
    setAttachedImages([]);
    setError(null);
    setReviewQueue([]);
    setReviewQueueProjectId(undefined);
    setSavedFilePath(null);
  };

  const handlePlaybookApprove = async (actionId: string) => {
    const engine = getPlaybookEngine();
    if (!engine) return;
    const action = playbookActions.find((a) => a.id === actionId);
    if (action) {
      try {
        const projectId = selectedProjectId !== 'auto' ? selectedProjectId : undefined;
        await engine.executePlaybook(action.playbookId, {
          projectId,
          trigger: 'manual',
        });
        setPlaybookActions((prev) => prev.filter((a) => a.id !== actionId));
      } catch (err) {
        console.error('[CatchUp] Playbook execution failed:', err);
        setError(t('misc:catchupPlaybookExecFailed'));
        setTimeout(() => setError(null), 5000);
      }
    }
  };

  const handlePlaybookDismiss = (actionId: string) => {
    setPlaybookActions((prev) => prev.filter((a) => a.id !== actionId));
  };

  const handleViewDetails = (actionId: string) => {
    const action = playbookActions.find((a) => a.id === actionId);
    if (action) {
      console.log('[CatchUp] View details for action:', actionId, action);
    }
  };

  const handleRunPlaybook = async (playbookId: string) => {
    const engine = getPlaybookEngine();
    if (!engine) return;
    const projectId = selectedProjectId !== 'auto' ? selectedProjectId : undefined;
    try {
      await engine.executePlaybook(playbookId, {
        projectId,
        trigger: 'manual',
      });
    } catch (err) {
      console.error('[CatchUp] Manual playbook run failed:', err);
      setError(t('misc:catchupPlaybookRunFailed'));
      setTimeout(() => setError(null), 5000);
    }
  };

  // ── Helpers ───────────────────────────────────────────────

  /**
   * Create a new project from attached documents.
   * Chains: create project → create notebook → link → upload docs → scaffold
   */
  const handleCreateProjectFromDocuments = async () => {
    if (attachedFiles.length === 0) {
      toast.error(t('misc:catchupNoDocumentsTitle'), t('misc:catchupNoDocumentsDesc'));
      return;
    }

    setIsCreatingProjectFromDocs(true);
    setPhase('processing');
    updateProgress('analyzing', 5, t('misc:catchupCreatingProjectProgress'));

    try {
      // Step 1: Derive project name from first document or input
      const projectName = input.trim() || attachedFiles[0].name.replace(/\.[^/.]+$/, '');

      // Step 2: Create project
      updateProgress('analyzing', 10, t('misc:catchupCreatingProjectNamedProgress', { name: projectName }));
      const project = await tauriAdapter.invoke<any>('project:create', {
        name: projectName,
        description: `Project created from ${attachedFiles.length} document${attachedFiles.length > 1 ? 's' : ''} via CatchUp`,
        type: 'construction',
        status: 'active',
      });
      if (!project?.id) {
        setError(t('misc:catchupCreateProjectFailed'));
        setPhase('input');
        return;
      }
      setCreatedProjectId(project.id);
      emitDataChanged({ type: 'project', action: 'create', id: project.id });

      // Step 3: Create notebook + link
      updateProgress('analyzing', 20, t('misc:catchupProgressCreatingNotebook'));
      const notebook = await tauriAdapter.invoke<any>('knowledgebase:create', {
        name: `${projectName} Notebook`,
        description: `Knowledge base for project: ${projectName}`,
      });
      if (notebook?.id) {
        await tauriAdapter.invoke('project:linkKnowledgeBase', {
          projectId: project.id,
          knowledgeBaseId: notebook.id,
        });

        // Step 4: Copy attached documents into the new notebook
        updateProgress('extracting', 30, t('misc:catchupProgressCopyingDocs', { n: attachedFiles.length }));
        for (const file of attachedFiles) {
          try {
            await tauriAdapter.invoke('knowledgebase:addDocument', {
              knowledgeBaseId: notebook.id,
              name: file.name,
              content: file.content,
              type: file.type || 'text',
            });
          } catch {
            // Non-fatal — some files may not copy
          }
        }
      }

      // Step 5: Scaffold the project
      updateProgress('extracting', 50, t('misc:catchupProgressExtractingStructure'));
      const templateId = 'standard-construction';
      const session = await createAndExtractSession(
        project.id,
        projectName,
        { templateId, projectType: 'construction', surface: 'interactive' },
        (msg) => updateProgress('extracting', 70, msg)
      );

      if (session.error) {
        appendStreamContent(
          t('misc:catchupScaffoldFailedStream', { name: projectName, error: session.error })
        );
        setPhase('done');
      } else {
        setScaffoldSession(session);
        setScaffoldReviewOpen(true);
        updateProgress('complete', 100, t('misc:catchupProgressExtractionComplete'));
        setPhase('done');
      }
    } catch (err: any) {
      console.error('[CatchUp] Create project from docs failed:', err);
      setError(t('misc:catchupCreateProjectFailedDetail', { error: err.message || err }));
      setPhase('input');
    } finally {
      setIsCreatingProjectFromDocs(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  };

  // Dates come from lib/dateFormat — see the import above.

  const canProcess =
    (input.trim().length > 0 || attachedFiles.length > 0 || attachedImages.length > 0) && !warmupStatus.isWarmingUp;

  const totalCreated =
    (createdSummary?.tasks.length ?? 0) +
    (createdSummary?.events.length ?? 0) +
    (createdSummary?.notes.length ?? 0);

  // ── Render ────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* ── Page header ── */}
      <div className="flex items-center justify-between px-6 py-3.5 border-b bg-card/60 backdrop-blur-sm shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 shadow-sm shrink-0">
            <Zap className="h-4 w-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight leading-tight">{t('misc:catchupTitle')}</h1>
            <p className="text-[10px] text-muted-foreground leading-tight">{t('misc:catchupSubtitle')}</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Warmup / ready badge */}
          {warmupStatus.isWarmingUp ? (
            <Badge
              variant="outline"
              className="text-[9px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-400 border-blue-500/20 gap-1.5 h-6 px-2.5 rounded-full"
            >
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
              {t('misc:catchupLoadingModel')}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="text-[9px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-500 border-amber-500/20 gap-1.5 h-6 px-2.5 rounded-full"
            >
              <Zap className="w-2.5 h-2.5" />
              {t('misc:catchupAiReady')}
            </Badge>
          )}

          {/* Project selector */}
          <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
            <SelectTrigger className="h-8 w-[200px] text-xs">
              <SelectValue placeholder={t('misc:catchupAutoDetectProject')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto" className="text-xs">
                <span className="flex items-center gap-2">
                  <Zap className="h-3 w-3 text-amber-500" />
                  {t('misc:catchupAutoDetectProject')}
                </span>
              </SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id} className="text-xs">
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* ── Main content ── */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-2xl mx-auto px-6 py-6 space-y-5">
          {/* Error banner */}
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-start gap-2.5 p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              {error}
            </motion.div>
          )}

          {/* ── Playbook Actions Section ── */}
          {(playbookActions.length > 0 || isLoadingPlaybooks) && (
            <PlaybookActionSection
              actions={playbookActions}
              onApprove={handlePlaybookApprove}
              onViewDetails={handleViewDetails}
              onDismiss={handlePlaybookDismiss}
              isLoading={isLoadingPlaybooks}
            />
          )}

          {/* ── Pending Approvals Section ── */}
          {pendingApprovals.length > 0 && (
            <div className="rounded-xl border border-purple-500/20 bg-purple-500/5 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Badge
                  variant="outline"
                  className="h-5 w-5 p-0 flex items-center justify-center text-xs bg-purple-500/20 text-purple-400 border-purple-500/30"
                >
                  {pendingApprovals.length}
                </Badge>
                <h3 className="text-sm font-semibold text-purple-600 dark:text-purple-400">
                  {t('misc:catchupPendingApprovals')}
                </h3>
              </div>
              <div className="space-y-2">
                {pendingApprovals.map((approval) => (
                  <div
                    key={approval.id}
                    className="flex items-center justify-between p-3 rounded-lg bg-card/60 border border-border/30"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate">{approval.step.name}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {approval.context.executionId?.slice(0, 12)}...
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        className="h-6 px-2.5 text-[10px]"
                        onClick={() => {
                          const engine = getPlaybookEngine();
                          if (engine) {
                            // Resume from the VERIFIED pending step. Calling
                            // resumeExecution directly without the approval id
                            // restarted the run at step 0 and repeated writes.
                            engine.approveStep(approval.executionId, approval.step.id);
                          }
                        }}
                      >
                        {t('misc:playbooksApprove')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2.5 text-[10px] text-muted-foreground"
                        onClick={() => {
                          const engine = getPlaybookEngine();
                          if (engine) engine.rejectStep(approval.executionId, approval.step.id);
                        }}
                      >
                        {t('misc:playbookActionDismiss')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── Manual Playbook Run ── */}
          {registeredPlaybooks.length > 0 && (
            <div className="rounded-lg border border-border/30 bg-card/30 p-3">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {t('misc:catchupRunPlaybook')}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Select
                  value={selectedPlaybookId}
                  onValueChange={(v) => {
                    setSelectedPlaybookId(v);
                  }}
                >
                  <SelectTrigger className="h-7 w-[180px] text-xs">
                    <SelectValue placeholder={t('misc:catchupSelectPlaybook')} />
                  </SelectTrigger>
                  <SelectContent>
                    {registeredPlaybooks.map((p) => (
                      <SelectItem key={p.id} value={p.id} className="text-xs">
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={!selectedPlaybookId}
                  onClick={() => {
                    if (selectedPlaybookId) handleRunPlaybook(selectedPlaybookId);
                  }}
                >
                  <Zap className="h-3 w-3 mr-1" />
                  {t('misc:catchupExecute')}
                </Button>
              </div>
            </div>
          )}

          {/* ── Phase: INPUT ── */}
          <AnimatePresence mode="wait">
            {phase === 'input' && (
              <motion.div
                key="input"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                <div
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  onPaste={handlePaste}
                  className={cn(
                    'relative rounded-xl border-2 transition-all duration-200',
                    isDragging
                      ? 'border-amber-500/60 bg-amber-500/5 shadow-lg shadow-amber-500/10'
                      : 'border-border/50 bg-card/40 hover:border-border/80'
                  )}
                >
                  {/* Drag overlay */}
                  {isDragging && (
                    <div className="absolute inset-0 flex items-center justify-center rounded-[10px] bg-amber-500/10 z-10 pointer-events-none">
                      <div className="flex flex-col items-center gap-2 text-amber-500">
                        <Upload className="h-7 w-7" />
                        <span className="text-sm font-semibold">{t('misc:catchupDropToAttach')}</span>
                        <span className="text-xs text-amber-500/70">{t('misc:catchupDropFileTypes')}</span>
                      </div>
                    </div>
                  )}

                  {/* Textarea */}
                  <Textarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={`${t('misc:catchupPlaceholderIntro')}\n\n${t('misc:catchupPlaceholderExampleLabel')}\n${t('misc:catchupPlaceholderExampleBody')}`}
                    className="min-h-[220px] resize-none border-0 bg-transparent text-sm leading-relaxed focus-visible:ring-0 focus-visible:ring-offset-0 p-4 rounded-t-[10px]"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                        handleProcess();
                      }
                    }}
                  />

                  {/* Attached file chips */}
                  {attachedFiles.length > 0 && (
                    <div className="flex flex-wrap gap-2 px-4 pb-3 pt-1">
                      {attachedFiles.map((file) => (
                        <span
                          key={file.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-muted border border-border/50 text-[11px] font-medium text-muted-foreground"
                        >
                          <FileText className="h-3 w-3 shrink-0" />
                          <span className="max-w-[160px] truncate">{file.name}</span>
                          {file.size > 0 && (
                            <span className="opacity-50">({formatFileSize(file.size)})</span>
                          )}
                          <button
                            onClick={() =>
                              setAttachedFiles((prev) => prev.filter((f) => f.id !== file.id))
                            }
                            className="hover:text-foreground transition-colors ml-0.5 shrink-0"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Attached image thumbnails */}
                  {attachedImages.length > 0 && (
                    <div className="flex flex-wrap gap-2 px-4 pb-2 pt-1">
                      {attachedImages.map((img) => (
                        <div
                          key={img.id}
                          className="relative group rounded-lg overflow-hidden border border-border/50 bg-muted/30"
                          style={{ width: 72, height: 72 }}
                        >
                          <img
                            src={img.dataUrl}
                            alt={img.name}
                            className="w-full h-full object-cover"
                            title={img.name}
                          />
                          <button
                            onClick={() =>
                              setAttachedImages((prev) => prev.filter((i) => i.id !== img.id))
                            }
                            className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                            title={t('misc:catchupRemoveImage')}
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Scaffold suggestion banner — appears when content looks like project documentation */}
                  {contentClassification.suggestScaffold && !classificationDismissed && canProcess && (
                    <div className="mx-4 mb-2 flex items-center gap-3 px-3 py-2 rounded-lg bg-violet-500/10 border border-violet-500/20">
                      <Building2 className="h-4 w-4 text-violet-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-violet-200">
                          {t('misc:catchupLooksLikeDocs')}
                        </p>
                        <p className="text-[10px] text-violet-300/70">
                          {contentClassification.reason}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          size="sm"
                          onClick={handleCreateProjectFromDocuments}
                          disabled={isCreatingProjectFromDocs}
                          className="h-6 px-2.5 text-[10px] bg-violet-600 hover:bg-violet-700 text-white border-0 gap-1"
                        >
                          <Building2 className="h-3 w-3" />
                          {t('misc:catchupCreateProject')}
                        </Button>
                        <button
                          onClick={() => setClassificationDismissed(true)}
                          className="p-1 rounded text-violet-400 hover:text-violet-200 hover:bg-violet-500/10 transition-colors"
                          title={t('misc:catchupDismissSuggestion')}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Toolbar */}
                  <div className="flex items-center justify-between px-4 py-2.5 border-t border-border/40 bg-muted/20 rounded-b-[10px]">
                    <div className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleAttachFile}
                        disabled={isAttaching}
                        className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1.5"
                      >
                        {isAttaching ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Paperclip className="h-3.5 w-3.5" />
                        )}
                        {isAttaching ? t('misc:catchupAttaching') : t('misc:catchupAttachFile')}
                      </Button>
                      {attachedFiles.length > 0 && (
                        <span className="text-[10px] text-muted-foreground">
                          {attachedFiles.length === 1
                            ? t('misc:catchupFilesAttachedOne', { n: attachedFiles.length })
                            : t('misc:catchupFilesAttachedOther', { n: attachedFiles.length })}
                        </span>
                      )}
                      {attachedImages.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                          <ImageIcon className="h-3 w-3" />
                          {attachedImages.length === 1
                            ? t('misc:catchupImagesAttachedOne', { n: attachedImages.length })
                            : t('misc:catchupImagesAttachedOther', { n: attachedImages.length })}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span className="text-[10px] text-muted-foreground/50 hidden sm:block">
                        {t('misc:catchupProcessHint')}
                      </span>
                      {attachedFiles.length > 0 && (
                        <Button
                          onClick={handleCreateProjectFromDocuments}
                          disabled={isCreatingProjectFromDocs || !canProcess}
                          size="sm"
                          className="h-7 px-3.5 text-xs gap-1.5 bg-gradient-to-r from-violet-500 to-purple-600 hover:from-violet-600 hover:to-purple-700 text-white border-0 shadow-sm disabled:opacity-40"
                          title={t('misc:catchupCreateProjectTooltip')}
                        >
                          {isCreatingProjectFromDocs ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Building2 className="h-3.5 w-3.5" />
                          )}
                          {isCreatingProjectFromDocs ? t('misc:catchupCreatingProject') : t('misc:catchupCreateProject')}
                        </Button>
                      )}
                      <Button
                        onClick={handleProcess}
                        disabled={!canProcess}
                        size="sm"
                        className="h-7 px-3.5 text-xs gap-1.5 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white border-0 shadow-sm disabled:opacity-40"
                      >
                        <Zap className="h-3.5 w-3.5" />
                        {t('misc:catchupCatchUpButton')}
                      </Button>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {/* ── Phase: PROCESSING ── */}
            {phase === 'processing' && (
              <motion.div
                key="processing"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                <div className="rounded-xl border border-zinc-800/80 overflow-hidden shadow-xl">
                  {/* Terminal header bar */}
                  <div className="flex items-center justify-between px-4 py-2.5 bg-zinc-900 border-b border-zinc-800">
                    <div className="flex items-center gap-2.5">
                      <div className="flex gap-1.5">
                        <div className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                        <div className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                        <div className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Loader2 className="h-3 w-3 text-amber-500 animate-spin" />
                        <span className="text-[11px] font-mono text-amber-400 font-medium">
                          {t('misc:catchupProcessingLabel')}
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleStop}
                      aria-label={t('misc:catchupStopAriaLabel')}
                      className="h-6 px-2 text-[10px] text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 gap-1"
                    >
                      <Square className="h-2.5 w-2.5" />
                      {t('misc:catchupStop')}
                    </Button>
                  </div>

                  {/* Terminal body */}
                  <div className="bg-zinc-950 min-h-[220px] max-h-[420px] overflow-y-auto p-4">
                    <pre className="text-[12px] font-mono text-zinc-300 leading-relaxed whitespace-pre-wrap break-words">
                      {streamContent || <span className="text-zinc-600">{t('misc:catchupWarmingUp')}</span>}
                      {streamContent && (
                        <span className="inline-block w-[7px] h-[14px] bg-amber-500/90 ml-0.5 align-middle animate-pulse" />
                      )}
                    </pre>
                    <div ref={streamEndRef} />
                  </div>

                  {/* Progress indicator */}
                  <div className="bg-zinc-900 border-t border-zinc-800 px-4 py-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2">
                        {processingProgress.stage === 'analyzing' && (
                          <Eye className="h-3.5 w-3.5 text-blue-400 animate-pulse" />
                        )}
                        {processingProgress.stage === 'extracting' && (
                          <FileText className="h-3.5 w-3.5 text-amber-400 animate-bounce" />
                        )}
                        {processingProgress.stage === 'chunking' && (
                          <Scissors className="h-3.5 w-3.5 text-purple-400 animate-pulse" />
                        )}
                        {processingProgress.stage === 'embedding' && (
                          <Brain className="h-3.5 w-3.5 text-emerald-400 animate-pulse" />
                        )}
                        {processingProgress.stage === 'indexing' && (
                          <Database className="h-3.5 w-3.5 text-cyan-400 animate-pulse" />
                        )}
                        {processingProgress.stage === 'complete' && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        )}
                        {processingProgress.stage === 'idle' && (
                          <Loader2 className="h-3.5 w-3.5 text-zinc-500 animate-spin" />
                        )}
                        <span className="text-[11px] font-medium text-zinc-300 capitalize">
                          {processingProgress.stage === 'analyzing' && t('misc:catchupStageAnalyzing')}
                          {processingProgress.stage === 'extracting' && t('misc:catchupStageExtracting')}
                          {processingProgress.stage === 'chunking' && t('misc:catchupStageChunking')}
                          {processingProgress.stage === 'embedding' && t('misc:catchupStageEmbedding')}
                          {processingProgress.stage === 'indexing' && t('misc:catchupStageIndexing')}
                          {processingProgress.stage === 'complete' && t('misc:catchupStageComplete')}
                          {processingProgress.stage === 'idle' && t('misc:catchupStageIdle')}
                        </span>
                      </div>
                      <span className="text-[10px] text-zinc-500">
                        {processingProgress.percent}%
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div className="w-full bg-zinc-700/50 rounded-full h-1.5">
                      <div
                        className="h-1.5 rounded-full transition-all duration-300 ease-out"
                        style={{
                          width: `${processingProgress.percent}%`,
                          background:
                            processingProgress.stage === 'complete'
                              ? 'linear-gradient(90deg, #10b981, #34d399)'
                              : 'linear-gradient(90deg, #f59e0b, #fbbf24)',
                        }}
                      />
                    </div>

                    {/* Progress message */}
                    {processingProgress.message && (
                      <p className="mt-1.5 text-[10px] text-zinc-500 truncate">
                        {processingProgress.message}
                      </p>
                    )}

                    {/* Estimated time hint */}
                    {processingProgress.percent < 100 && processingProgress.percent > 0 && (
                      <p className="mt-0.5 text-[9px] text-zinc-600">{t('misc:catchupUsuallyTakes')}</p>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {/* ── Phase: STOPPING ── */}
            {phase === 'stopping' && (
              <motion.div
                key="stopping"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                <div className="rounded-xl border border-zinc-800/80 overflow-hidden shadow-xl">
                  {/* Terminal header bar */}
                  <div className="flex items-center justify-between px-4 py-2.5 bg-zinc-900 border-b border-zinc-800">
                    <div className="flex items-center gap-2.5">
                      <div className="flex gap-1.5">
                        <div className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                        <div className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                        <div className="w-2.5 h-2.5 rounded-full bg-zinc-700" />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Loader2 className="h-3 w-3 text-amber-500 animate-spin" />
                        <span className="text-[11px] font-mono text-amber-400 font-medium">
                          {t('misc:catchupFinishing')}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Terminal body */}
                  <div className="bg-zinc-950 min-h-[220px] max-h-[420px] overflow-y-auto p-4">
                    <pre className="text-[12px] font-mono text-zinc-300 leading-relaxed whitespace-pre-wrap break-words">
                      {streamContent || (
                        <span className="text-zinc-600">{t('misc:catchupStoppedPlaceholder')}</span>
                      )}
                      {streamContent && (
                        <span className="inline-block w-[7px] h-[14px] bg-amber-500/90 ml-0.5 align-middle animate-pulse" />
                      )}
                    </pre>
                    <div ref={streamEndRef} />
                    <div className="mt-4 flex items-center gap-2 text-sm text-amber-500/70">
                      <AlertCircle className="h-4 w-4" />
                      <span>
                        {t('misc:catchupFinalizing')}
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {/* ── Phase: BACKGROUND ── */}
            {phase === 'background' && (
              <motion.div
                key="background"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                <div className="flex flex-col items-center gap-4 p-8 rounded-xl border border-amber-500/20 bg-amber-500/5 text-center">
                  <div className="flex items-center justify-center w-12 h-12 rounded-full bg-amber-500/15">
                    <Loader2 className="h-5 w-5 text-amber-500 animate-spin" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-amber-600 dark:text-amber-400">
                      {t('misc:catchupBackgroundTitle')}
                    </p>
                    <p className="text-xs text-muted-foreground max-w-xs">
                      {t('misc:catchupBackgroundDesc')}
                    </p>
                    {backgroundJobId && (
                      <p className="text-[10px] text-muted-foreground/50 font-mono mt-2">
                        {t('misc:catchupJobLabel', { id: backgroundJobId.slice(0, 8) })}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleReset}
                    className="h-7 px-3 text-xs gap-1.5 mt-1"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {t('misc:catchupNewCatchUp')}
                  </Button>
                </div>
              </motion.div>
            )}

            {/* ── Phase: DONE ── */}
            {phase === 'done' && (
              <motion.div
                key="done"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22 }}
                className="space-y-4"
              >
                {/* Success banner */}
                <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-emerald-500/20 shrink-0">
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                      {t('misc:catchupCompleteTitle')}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {totalCreated > 0
                        ? [
                            createdSummary!.tasks.length > 0 &&
                              (createdSummary!.tasks.length === 1
                                ? t('misc:catchupTasksCountOne', { n: createdSummary!.tasks.length })
                                : t('misc:catchupTasksCountOther', { n: createdSummary!.tasks.length })),
                            createdSummary!.events.length > 0 &&
                              (createdSummary!.events.length === 1
                                ? t('misc:catchupEventsCountOne', { n: createdSummary!.events.length })
                                : t('misc:catchupEventsCountOther', { n: createdSummary!.events.length })),
                            createdSummary!.notes.length > 0 &&
                              (createdSummary!.notes.length === 1
                                ? t('misc:catchupNotesCountOne', { n: createdSummary!.notes.length })
                                : t('misc:catchupNotesCountOther', { n: createdSummary!.notes.length })),
                          ]
                            .filter(Boolean)
                            .join(', ') + ' ' + t('misc:catchupCreatedSuffix')
                        : t('misc:catchupAiProcessed')}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleReset}
                    className="h-7 px-2.5 text-xs gap-1.5 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 shrink-0"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {t('misc:catchupNewCatchUp')}
                  </Button>
                </div>

                {/* Saved file indicator — shown when summary was written to the attached folder */}
                {savedFilePath && (
                  <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg bg-sky-500/8 border border-sky-500/15">
                    <FolderOpen className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                    <p className="text-[11px] text-sky-600 dark:text-sky-400 truncate" title={savedFilePath}>
                      {t('misc:catchupSummarySavedTo', { name: savedFilePath.split('/').pop() })}
                    </p>
                  </div>
                )}

                {/* Review queue — low-confidence items held for user approval */}
                {reviewQueue.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 overflow-hidden">
                    <div className="flex items-center gap-2 px-4 py-2.5 border-b border-amber-500/20 bg-amber-500/10">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                      <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                        {reviewQueue.length === 1
                          ? t('misc:catchupReviewNeededOne', { n: reviewQueue.length })
                          : t('misc:catchupReviewNeededOther', { n: reviewQueue.length })}
                      </span>
                      <span className="text-[10px] text-amber-500/70 ml-1">
                        {t('misc:catchupConfidenceBelow', { pct: Math.round(CONFIDENCE_THRESHOLD * 100) })}
                      </span>
                    </div>
                    <div className="divide-y divide-amber-500/10">
                      {reviewQueue.map((item, idx) => (
                        <ReviewQueueItem
                          key={idx}
                          item={item}
                          projectId={reviewQueueProjectId}
                          onApprove={() =>
                            setReviewQueue((q) => q.filter((_, i) => i !== idx))
                          }
                          onDismiss={() =>
                            setReviewQueue((q) => q.filter((_, i) => i !== idx))
                          }
                        />
                      ))}
                    </div>
                    {reviewQueue.length > 1 && (
                      <div className="flex items-center gap-2 px-4 py-2.5 border-t border-amber-500/20">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2.5 text-[10px] gap-1 border-amber-500/30 text-amber-600 hover:bg-amber-500/10"
                          onClick={async () => {
                            const ctx = { aiSource: 'CatchUp', mutationAuthority: catchUpWriteAuthority };
                            // Every failure used to be swallowed and the queue
                            // cleared regardless, so an item the user accepted
                            // could silently never exist while the list it came
                            // from disappeared. A refused write also counted as
                            // a success, because nothing asked wasApplied.
                            const failed: string[] = [];
                            let created = 0;
                            for (const item of reviewQueue) {
                              try {
                                let res;
                                if (item.type === 'task') {
                                  res = await toolExecutor.execute({ name: 'create_task', args: { title: item.title, priority: item.priority || 'medium', status: item.status || 'todo', assignee: item.assignee, dueDate: item.date, projectId: reviewQueueProjectId } }, ctx);
                                } else if (item.type === 'event') {
                                  res = await toolExecutor.execute({ name: 'create_event', args: { title: item.title, startDate: item.date || toIsoDate(Date.now()), projectId: reviewQueueProjectId } }, ctx);
                                } else if (item.type === 'note') {
                                  res = await toolExecutor.execute({ name: 'create_note', args: { title: item.title, content: item.content || '', projectId: reviewQueueProjectId } }, ctx);
                                }
                                if (res && !wasApplied(res.content, res.metadata)) failed.push(item.title);
                                else if (res) created += 1;
                              } catch (e) {
                                appError('[CatchUp]', 'Accept-all item failed', { title: item.title, error: String(e) });
                                failed.push(item.title);
                              }
                            }

                            if (failed.length === 0) {
                              toast.success(
                                t('misc:catchupAddedToProject'),
                                created === 1
                                  ? t('misc:catchupItemsCountOne', { n: created })
                                  : t('misc:catchupItemsCountOther', { n: created })
                              );
                              setReviewQueue([]);
                            } else {
                              // Keep what did NOT land, so the user can retry or
                              // edit it rather than losing it off the screen.
                              toast.error(
                                failed.length === 1
                                  ? t('misc:catchupItemsNotAddedOne', { n: failed.length })
                                  : t('misc:catchupItemsNotAddedOther', { n: failed.length }),
                                t('misc:catchupStillPending', {
                                  created,
                                  names: `${failed.slice(0, 3).join(', ')}${failed.length > 3 ? '…' : ''}`,
                                })
                              );
                              setReviewQueue((q) => q.filter((i) => failed.includes(i.title)));
                            }
                          }}
                        >
                          <ThumbsUp className="h-3 w-3" />
                          {t('misc:catchupAcceptAll')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2.5 text-[10px] gap-1 text-muted-foreground"
                          onClick={() => setReviewQueue([])}
                        >
                          <ThumbsDown className="h-3 w-3" />
                          {t('misc:catchupDismissAll')}
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {/* Created items summary cards */}
                {createdSummary && totalCreated > 0 && (
                  <div
                    className={cn(
                      'grid gap-3',
                      [
                        createdSummary.tasks.length > 0,
                        createdSummary.events.length > 0,
                        createdSummary.notes.length > 0,
                      ].filter(Boolean).length === 1
                        ? 'grid-cols-1'
                        : [
                              createdSummary.tasks.length > 0,
                              createdSummary.events.length > 0,
                              createdSummary.notes.length > 0,
                            ].filter(Boolean).length === 2
                          ? 'grid-cols-2'
                          : 'grid-cols-3'
                    )}
                  >
                    {createdSummary.tasks.length > 0 && (
                      <Card className="border-border/50 bg-card/40">
                        <CardContent className="p-3 space-y-2">
                          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            <CheckCircle2 className="h-3 w-3 text-blue-500" />
                            {t('misc:catchupTasksHeader', { n: createdSummary.tasks.length })}
                          </div>
                          <ul className="space-y-1">
                            {createdSummary.tasks.map((tsk, i) => (
                              <li
                                key={i}
                                className="text-[11px] text-muted-foreground truncate cursor-pointer hover:text-primary hover:underline"
                                title={tsk}
                                onClick={() => navigate('/tasks')}
                              >
                                {tsk}
                              </li>
                            ))}
                          </ul>
                        </CardContent>
                      </Card>
                    )}

                    {createdSummary.events.length > 0 && (
                      <Card className="border-border/50 bg-card/40">
                        <CardContent className="p-3 space-y-2">
                          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            <Calendar className="h-3 w-3 text-purple-500" />
                            {t('misc:catchupEventsHeader', { n: createdSummary.events.length })}
                          </div>
                          <ul className="space-y-1">
                            {createdSummary.events.map((ev, i) => (
                              <li
                                key={i}
                                className="text-[11px] text-muted-foreground truncate cursor-pointer hover:text-primary hover:underline"
                                title={ev}
                                onClick={() => navigate('/calendar')}
                              >
                                {ev}
                              </li>
                            ))}
                          </ul>
                        </CardContent>
                      </Card>
                    )}

                    {createdSummary.notes.length > 0 && (
                      <Card className="border-border/50 bg-card/40">
                        <CardContent className="p-3 space-y-2">
                          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            <StickyNote className="h-3 w-3 text-amber-500" />
                            {t('misc:catchupNotesHeader', { n: createdSummary.notes.length })}
                          </div>
                          <ul className="space-y-1">
                            {createdSummary.notes.map((n, i) => (
                              <li
                                key={i}
                                className="text-[11px] text-muted-foreground truncate cursor-pointer hover:text-primary hover:underline"
                                title={n}
                                onClick={() => navigate('/notes')}
                              >
                                {n}
                              </li>
                            ))}
                          </ul>
                        </CardContent>
                      </Card>
                    )}
                  </div>
                )}

                {/* Full AI response (collapsible) */}
                {streamContent && (
                  <details className="group">
                    <summary className="flex items-center gap-2 cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground py-1 list-none">
                      <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
                      {t('misc:catchupViewFullResponse')}
                    </summary>
                    <div className="mt-2 rounded-lg border border-border/40 bg-muted/20 p-4 text-[11px] leading-relaxed text-muted-foreground whitespace-pre-wrap font-mono max-h-64 overflow-y-auto">
                      {streamContent}
                    </div>
                  </details>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── History ── */}
          {history.length > 0 ? (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.1 }}
              className="space-y-3 pt-2"
            >
              <div className="flex items-center gap-2">
                <div className="h-px flex-1 bg-border/40" />
                <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60 px-2">
                  {t('misc:catchupPreviousCatchUps')}
                </span>
                <div className="h-px flex-1 bg-border/40" />
              </div>

              <div className="space-y-1.5">
                {history.map((note) => (
                  <div
                    key={note.id}
                    className="flex items-start gap-3 p-3 rounded-lg bg-card/30 border border-border/30 hover:bg-card/50 hover:border-border/50 transition-all duration-150"
                  >
                    <div className="flex items-center justify-center w-6 h-6 rounded-md bg-amber-500/10 shrink-0 mt-0.5">
                      <Zap className="h-3 w-3 text-amber-500" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate">{note.title}</p>
                      {note.plainText && (
                        <p className="text-[11px] text-muted-foreground line-clamp-2 mt-0.5 leading-relaxed">
                          {note.plainText.substring(0, 140)}
                        </p>
                      )}
                    </div>
                    <span className="text-[10px] text-muted-foreground/60 shrink-0 pt-0.5">
                      {formatDate(note.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            </motion.div>
          ) : (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.1 }}
              className="text-center py-8 rounded-lg border border-dashed border-muted-foreground/25"
            >
              <CheckCircle2 className="mx-auto h-12 w-12 text-green-500" />
              <h3 className="mt-2 text-sm font-semibold text-gray-900">{t('misc:catchupAllCaughtUp')}</h3>
              <p className="mt-1 text-sm text-gray-500">
                {t('misc:catchupNoPendingActions')}
              </p>
              <div className="mt-6 flex gap-3 justify-center">
                <Button variant="outline" size="sm" onClick={handleAttachFile}>
                  <Upload className="h-4 w-4 mr-2" />
                  {t('misc:catchupUploadDocument')}
                </Button>
                <Button variant="outline" size="sm" onClick={() => navigate('/notes')}>
                  <StickyNote className="h-4 w-4 mr-2" />
                  {t('misc:catchupCreateNote')}
                </Button>
              </div>
            </motion.div>
          )}
        </div>
      </div>

      {/* Scaffold Review Modal (for Create Project from Documents) */}
      {scaffoldSession && createdProjectId && (
        <ScaffoldReviewModal
          open={scaffoldReviewOpen}
          onOpenChange={(open) => {
            setScaffoldReviewOpen(open);
            if (!open) {
              navigate(`/projects/${createdProjectId}`);
            }
          }}
          session={scaffoldSession}
          projectName={scaffoldSession.synthesisResult ? t('misc:playbooksCategoryProject') : t('misc:playbooksCategoryProject')}
        />
      )}
    </div>
  );
}
