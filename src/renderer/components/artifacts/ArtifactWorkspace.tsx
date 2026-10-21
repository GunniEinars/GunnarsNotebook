/**
 * The artifact workspace — the "editor" half of the Atlas project workspace.
 *
 * One surface for both authors: the human types into blocks, Atlas patches the
 * same blocks, and the only difference is who called `artifactService`. There is
 * deliberately no "AI draft" and no separate document model — a manual edit and
 * an Atlas edit both land as a revision, and both pass the same validation.
 *
 * Deliberately restrained about editing: text edits AUTOSAVE into the current
 * revision (typing is not a revision), while a named "Vista útgáfu" appends one.
 * That is the same split the Rust domain enforces, exposed honestly in the UI.
 *
 * The workspace never mutates a register. An entity link renders the LIVE row's
 * label and offers a jump to it — the artifact is a document, not a shadow
 * register (see `docs/ATLAS_ARTIFACT_ARCHITECTURE.md` §5.1).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ChevronLeft,
  Download,
  FileText,
  History,
  Link2,
  Loader2,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Badge } from '../ui/badge';
import { Textarea } from '../ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { useToast } from '../ui/toast';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { formatDateTime } from '../../lib/dateFormat';
import { appError } from '../../store/useLogStore';
import { DATA_CHANGED_EVENT } from '../../lib/constants';
import { artifactService, type ArtifactDetail, type ArtifactSummary } from '../../lib/artifacts/service';
import {
  artifactTypeLabel,
  referenceKey,
  resolveReferences,
  resolveVisualBlocks,
  type ReferenceResolution,
} from '../../lib/artifacts/renderModel';
import {
  visualPresentationDataUrl,
  type VisualEvidenceState,
} from '../../lib/artifacts/visualEvidence';
import { publishArtifact, exportArtifactPublication } from '../../lib/artifacts/publish';
import {
  ARTIFACT_TYPES,
  type ArtifactBlock,
  type ChecklistBlock,
  newBlockId,
  outlineOf,
  validateBlocks,
} from '../../lib/artifacts/blocks';
import { ArtifactRevisionHistory } from './ArtifactRevisionHistory';


export interface ArtifactWorkspaceProps {
  projectId?: string;
  /**
   * The notebook this workspace is embedded in. Recorded for context (a
   * published document is filed in the project's OWN library, not here), so the
   * prop is accepted and deliberately not used for file placement.
   */
  knowledgeBaseId?: string;
  /** Open this artifact when the workspace mounts (e.g. from a chat link). */
  initialArtifactId?: string;
  /** Told whenever the open artifact changes, so the chat gets surface context. */
  onOpenArtifact?: (detail: ArtifactDetail | null) => void;
}

/** Below this width the outline is hidden and the drawer overlays the editor. */
const NARROW_EDITOR_PX = 640;

export function ArtifactWorkspace({
  projectId,
  knowledgeBaseId,
  initialArtifactId,
  onOpenArtifact,
}: ArtifactWorkspaceProps) {
  const { t } = useTranslation(['notebook', 'common']);
  const toast = useToast();
  void knowledgeBaseId; // accepted for context; publishing targets the project library.

  const [artifacts, setArtifacts] = useState<ArtifactSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openDetail, setOpenDetail] = useState<ArtifactDetail | null>(null);
  const [blocks, setBlocks] = useState<ArtifactBlock[]>([]);
  const [title, setTitle] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showSources, setShowSources] = useState(false);
  // The editor must keep its width. Beside the Notebook's sources and chat
  // columns (and the Atlas panel), the centre column can be ~150 px wide; the
  // fixed-width outline and drawer used to take all of it and leave the document
  // editor at 0 px — found natively, the paragraph could not even be clicked.
  // Below NARROW_EDITOR_PX the outline is hidden and the drawer overlays.
  const [narrow, setNarrow] = useState(false);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const editorAreaRef = useCallback((node: HTMLDivElement | null) => {
    resizeObserverRef.current?.disconnect();
    resizeObserverRef.current = null;
    if (!node || typeof ResizeObserver === 'undefined') return;
    // 0 means "not laid out" (jsdom, a hidden tab), not "narrow".
    const measure = (width: number) => {
      if (width > 0) setNarrow(width < NARROW_EDITOR_PX);
    };
    measure(node.getBoundingClientRect().width);
    resizeObserverRef.current = new ResizeObserver((entries) => measure(entries[0]?.contentRect.width ?? 0));
    resizeObserverRef.current.observe(node);
  }, []);
  useEffect(() => () => resizeObserverRef.current?.disconnect(), []);
  const [selectedSection, setSelectedSection] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newType, setNewType] = useState<string>('execution_plan');
  const [newTitle, setNewTitle] = useState('');
  /** The work product awaiting a confirmed delete (never `window.confirm` — it returns false in WebView2). */
  const [deleting, setDeleting] = useState<ArtifactSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  /**
   * `setDeleteBusy` is a render behind, so two activations in one burst both
   * saw `deleting` set and both issued `artifact_delete`: the first removed the
   * row and toasted success, the second found 0 rows and announced "already
   * deleted, nothing was changed" on top of it. The guard is a ref because it
   * must be set synchronously, before the first `await`.
   */
  const deleteInFlightRef = useRef(false);
  /**
   * The document moved under unsaved typing (Atlas appended a revision while
   * the user had edits pending). Autosave is suspended until the user chooses:
   * load the latest, or save their version as a new revision on top of it.
   */
  const [conflict, setConflict] = useState(false);
  /** Live labels for the links in the open document, so the editor never shows a UUID. */
  const [references, setReferences] = useState<Map<string, ReferenceResolution>>(new Map());
  /**
   * 3.79.0 — the canonical resolution of every visual block, keyed by block id:
   * verified presentation bytes, or an honest unavailable/changed state. Loaded
   * once per revision; never a path, never a guess.
   */
  const [visuals, setVisuals] = useState<Map<string, VisualEvidenceState>>(new Map());

  const saveTimer = useRef<number | null>(null);
  const openIdRef = useRef<string | null>(null);
  /**
   * Ids this workspace deleted. `initialArtifactId` is a prop the parent owns,
   * so it can still name the deleted row for a render or two — and reopening it
   * would toast an error every render. Never resurrect what was just removed.
   */
  const deletedIdsRef = useRef<Set<string>>(new Set());
  // The latest editor state, readable from timers, event handlers and unmount
  // cleanup — the same reason `noteDrafts.ts` keeps the draft outside React.
  const blocksRef = useRef<ArtifactBlock[]>([]);
  const titleRef = useRef('');
  const dirtyRef = useRef(false);
  const conflictRef = useRef(false);
  /**
   * The revision the editor's content was loaded from / last saved to. Every
   * save passes it, and Rust refuses a save computed against a revision that
   * is no longer current — the editor can never again overwrite an Atlas edit
   * it did not display.
   */
  const baseRevisionRef = useRef<string | null>(null);
  /** Our own write in flight: its data-changed event is not "someone else". */
  const ownWriteRef = useRef(0);

  const markDirty = (value: boolean) => {
    dirtyRef.current = value;
    setDirty(value);
  };
  const markConflict = (value: boolean) => {
    conflictRef.current = value;
    setConflict(value);
  };

  const loadList = useCallback(async () => {
    if (!projectId) {
      setArtifacts([]);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      setArtifacts(await artifactService.list(projectId));
    } catch (error) {
      // A failed read is a failure, never an empty state (§3.64.0's rule).
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  /** Put a document into the editor — the one place editor state is replaced. */
  const adopt = useCallback(
    (doc: { detail: ArtifactDetail; document: { blocks: ArtifactBlock[] } }) => {
      openIdRef.current = doc.detail.summary.id;
      baseRevisionRef.current = doc.detail.revision.id;
      blocksRef.current = doc.document.blocks;
      titleRef.current = doc.detail.summary.title;
      setOpenDetail(doc.detail);
      setBlocks(doc.document.blocks);
      setTitle(doc.detail.summary.title);
      markDirty(false);
      markConflict(false);
    },
    []
  );

  const openArtifact = useCallback(
    async (id: string) => {
      const doc = await artifactService.getDocument(id).catch(() => null);
      if (!doc) {
        toast.error(t('notebook:artifactOpenFailed'), t('notebook:artifactOpenFailedHint'));
        return;
      }
      adopt(doc);
      setSelectedSection(null);
      onOpenArtifact?.(doc.detail);
    },
    [adopt, onOpenArtifact, t, toast]
  );

  useEffect(() => {
    if (
      initialArtifactId &&
      initialArtifactId !== openIdRef.current &&
      !deletedIdsRef.current.has(initialArtifactId)
    ) {
      void openArtifact(initialArtifactId);
    }
  }, [initialArtifactId, openArtifact]);

  /**
   * Save the editor's current content now. Returns false when nothing could be
   * saved (invalid content, a conflict, a failed write) so callers that depend
   * on the saved state — publish, close — stop instead of proceeding on a lie.
   */
  const saveNow = useCallback(async (): Promise<boolean> => {
    const id = openIdRef.current;
    if (!id || !dirtyRef.current) return true;
    if (conflictRef.current) return false;
    // An empty paragraph or checklist line is a draft in progress, not content.
    // It is left out of what is SAVED (the editor keeps it) so "Add paragraph"
    // no longer makes every save fail validation until it is filled.
    const payload = draftForSave(blocksRef.current);
    const issues = validateBlocks(payload);
    if (issues.length > 0) {
      toast.error(t('notebook:artifactInvalid'), issues[0].message);
      return false;
    }
    setSaving(true);
    ownWriteRef.current++;
    try {
      const detail = await artifactService.autosave({
        id,
        blocks: payload,
        title: titleRef.current,
        baseRevisionId: baseRevisionRef.current ?? undefined,
      });
      // After a publication the save APPENDS a working revision — the base
      // moves with it.
      baseRevisionRef.current = detail.revision.id;
      setOpenDetail(detail);
      markDirty(false);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/changed since it was read/i.test(message)) {
        markConflict(true);
        return false;
      }
      appError('[Artifact] Autosave failed', message);
      toast.error(t('notebook:artifactSaveFailed'), message);
      return false;
    } finally {
      ownWriteRef.current--;
      setSaving(false);
    }
  }, [t, toast]);

  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;

  /** Run a pending autosave immediately (before close, publish, restore, unmount). */
  const flushAutosave = useCallback(async (): Promise<boolean> => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    return saveNowRef.current();
  }, []);

  // Autosave: typing updates the CURRENT draft revision in place. A revision per
  // keystroke-batch would make the history unreadable and "compare" useless.
  const scheduleAutosave = useCallback(() => {
    markDirty(true);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      void saveNowRef.current();
    }, 1500);
  }, []);

  // Leaving the workspace (tab switch, navigation) must not drop the last
  // 1.5 s of typing — the Notes-page loss 3.64.0 fixed, repeated here.
  useEffect(
    () => () => {
      if (saveTimer.current) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
        void saveNowRef.current();
      }
    },
    []
  );

  const updateBlocks = useCallback(
    (next: ArtifactBlock[]) => {
      blocksRef.current = next;
      setBlocks(next);
      scheduleAutosave();
    },
    [scheduleAutosave]
  );

  const renameTitle = useCallback(
    (next: string) => {
      titleRef.current = next;
      setTitle(next);
      scheduleAutosave();
    },
    [scheduleAutosave]
  );

  // Someone ELSE changed the open document (Atlas's edit_artifact, a preview
  // applied from chat, a publication). 3.69.0 only reloaded the LIST, so the
  // editor kept showing the old revision and its next autosave rewrote Atlas's
  // new revision with the stale content — silently erasing the edit.
  useEffect(() => {
    const handler = async (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (!detail || detail.type !== 'artifact') {
        if (!detail) void loadList();
        return;
      }
      void loadList();
      const id = openIdRef.current;
      if (!id || detail.id !== id || detail.origin === 'autosave' || ownWriteRef.current > 0) return;
      const latest = await artifactService.getDocument(id).catch(() => null);
      if (!latest || openIdRef.current !== id) return;
      if (latest.detail.revision.id === baseRevisionRef.current) {
        // Same content revision — a status or publication change only.
        setOpenDetail(latest.detail);
        return;
      }
      if (dirtyRef.current) {
        // Unsaved typing on top of a document that has moved: never merge
        // silently, never overwrite. The user decides.
        markConflict(true);
        return;
      }
      adopt(latest);
      toast.success(t('notebook:artifactUpdatedElsewhere'), `${t('notebook:artifactRevision')} ${latest.detail.summary.currentRevisionNumber}`);
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [adopt, loadList, t, toast]);

  // The links in the document, resolved live — labels, never ids.
  const openRevisionId = openDetail?.revision.id;
  const openProjectId = openDetail?.summary.projectId;
  useEffect(() => {
    if (!openRevisionId || !openProjectId) {
      setReferences(new Map());
      return;
    }
    let cancelled = false;
    void resolveReferences(blocksRef.current, openProjectId)
      .then((map) => {
        if (!cancelled) setReferences(map);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [openRevisionId, openProjectId]);

  // Image evidence, resolved through the canonical resolver — the actual bytes
  // when they verify, an honest state when they do not.
  useEffect(() => {
    if (!openRevisionId || !openProjectId) {
      setVisuals(new Map());
      return;
    }
    let cancelled = false;
    void resolveVisualBlocks(blocksRef.current, openProjectId)
      .then((map) => {
        if (!cancelled) setVisuals(map);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [openRevisionId, openProjectId]);

  /** Conflict resolution: discard the unsaved typing, load what is stored. */
  const reloadLatest = useCallback(async () => {
    const id = openIdRef.current;
    if (!id) return;
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const latest = await artifactService.getDocument(id).catch(() => null);
    if (latest) adopt(latest);
  }, [adopt]);

  /** A named revision — the coherent edit that is meant to be recoverable.
   *
   *  The caption is typed inline, never through `window.prompt` — that returns
   *  null in WebView2 and the revision would silently lose its summary.
   *
   *  In a conflict this is also "keep mine": the user's version is appended as
   *  a NEW revision on top of the latest — history keeps both. */
  const [revisionCaption, setRevisionCaption] = useState<string | null>(null);
  const saveRevision = useCallback(async () => {
    const id = openIdRef.current;
    if (!id) return;
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const payload = draftForSave(blocksRef.current);
    const issues = validateBlocks(payload);
    if (issues.length > 0) {
      toast.error(t('notebook:artifactInvalid'), issues[0].message);
      return;
    }
    setSaving(true);
    ownWriteRef.current++;
    try {
      // "Keep mine" in a conflict builds on the LATEST revision explicitly.
      const base = conflictRef.current
        ? (await artifactService.get(id))?.revision.id
        : baseRevisionRef.current ?? undefined;
      const detail = await artifactService.revise({
        id,
        blocks: payload,
        title: titleRef.current,
        changeSummary: (revisionCaption ?? '').trim() || t('notebook:artifactManualEdit'),
        createdBy: 'user',
        baseRevisionId: base ?? undefined,
      });
      baseRevisionRef.current = detail.revision.id;
      setOpenDetail(detail);
      markDirty(false);
      markConflict(false);
      setRevisionCaption(null);
      toast.success(t('notebook:artifactSaved'), `${t('notebook:artifactRevision')} ${detail.summary.currentRevisionNumber}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/changed since it was read/i.test(message)) markConflict(true);
      toast.error(t('notebook:artifactSaveFailed'), message);
    } finally {
      ownWriteRef.current--;
      setSaving(false);
    }
  }, [revisionCaption, t, toast]);

  const publish = useCallback(async () => {
    const id = openIdRef.current;
    if (!id) return;
    // What is published is what is STORED — so the typing of the last second
    // must be stored first, or the formal document silently omits it.
    const saved = await flushAutosave();
    if (!saved) {
      toast.error(t('notebook:artifactPublishFailed'), t('notebook:artifactUnsaved'));
      return;
    }
    setPublishing(true);
    ownWriteRef.current++;
    try {
      const outcome = await publishArtifact({ artifactId: id, format: 'docx', language: 'is', createdBy: 'user' });
      if (outcome.detail) setOpenDetail(outcome.detail);
      if (!outcome.ok) {
        toast.error(t('notebook:artifactPublishFailed'), outcome.message);
        return;
      }
      toast.success(outcome.message);
      await loadList();
    } catch (error) {
      toast.error(t('notebook:artifactPublishFailed'), error instanceof Error ? error.message : String(error));
    } finally {
      ownWriteRef.current--;
      setPublishing(false);
    }
  }, [flushAutosave, loadList, t, toast]);

  /**
   * Save a copy of the latest published document to a location the user
   * picks, via the OS save dialog. Read-only against the artifact — it does
   * not touch `ownWriteRef`/`loadList`, because nothing here mutates the
   * artifact or its revisions, only reads bytes already on disk.
   */
  const downloadLatestPublication = useCallback(async () => {
    const publication = openDetail?.publications[0];
    if (!publication) return;
    setExporting(true);
    try {
      const outcome = await exportArtifactPublication(publication.id, 'is');
      if (outcome.cancelled) return;
      if (!outcome.ok) {
        toast.error(t('notebook:artifactDownloadFailed'), outcome.message);
        return;
      }
      toast.success(t('notebook:artifactDownloadSaved'), outcome.path);
    } catch (error) {
      toast.error(t('notebook:artifactDownloadFailed'), error instanceof Error ? error.message : String(error));
    } finally {
      setExporting(false);
    }
  }, [openDetail, t, toast]);

  const createArtifact = useCallback(async () => {
    if (!projectId || !newTitle.trim()) return;
    setCreating(true);
    try {
      const detail = await artifactService.create({
        projectId,
        title: newTitle.trim(),
        artifactType: newType,
        blocks: [
          { id: newBlockId('h'), type: 'heading', level: 1, text: newTitle.trim() } as ArtifactBlock,
          { id: newBlockId('p'), type: 'paragraph', text: t('notebook:artifactStartHere') } as ArtifactBlock,
        ],
        createdBy: 'user',
      });
      setNewTitle('');
      await loadList();
      await openArtifact(detail.summary.id);
      toast.success(t('notebook:artifactCreated'), detail.summary.title);
    } catch (error) {
      toast.error(t('notebook:artifactCreateFailed'), error instanceof Error ? error.message : String(error));
    } finally {
      setCreating(false);
    }
  }, [loadList, newTitle, newType, openArtifact, projectId, t, toast]);

  /**
   * Delete a work product and its revision history. Deliberately a USER action
   * only — Atlas has no `delete_artifact` tool (the Rust command says why: no
   * reading of a request needs the assistant to erase a durable document).
   */
  const confirmDelete = useCallback(async () => {
    const target = deleting;
    if (!target || deleteInFlightRef.current) return;
    deleteInFlightRef.current = true;
    setDeleteBusy(true);
    const wasOpen = openIdRef.current === target.id;
    try {
      if (wasOpen && saveTimer.current) {
        // The row is about to be deleted; do not spend a write saving the last
        // second of typing into it.
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
        markDirty(false);
      }
      // `remove()` reads the rows affected: an id that is already gone is 0,
      // which is "nothing to do", never a completed removal.
      const removed = await artifactService.remove(target.id);
      if (!removed) {
        toast.error(t('notebook:artifactDeleteMissing'), t('notebook:artifactDeleteMissingHint'));
        setDeleting(null);
        await loadList();
        return;
      }
      deletedIdsRef.current.add(target.id);
      if (wasOpen) {
        openIdRef.current = null;
        baseRevisionRef.current = null;
        blocksRef.current = [];
        setOpenDetail(null);
        setBlocks([]);
        setSelectedSection(null);
        setRevisionCaption(null);
        setShowHistory(false);
        setShowSources(false);
        markConflict(false);
        onOpenArtifact?.(null);
      }
      setDeleting(null);
      await loadList();
      toast.success(t('notebook:artifactDeleted'), target.title);
    } catch (error) {
      toast.error(t('notebook:artifactDeleteFailed'), error instanceof Error ? error.message : String(error));
      // A failed removal may mean the row is already gone (another window, a
      // restored backup, a concurrent delete). Re-read the library so a stale
      // row cannot sit on screen forever refusing every retry — and so what is
      // shown is what is actually stored.
      await loadList();
    } finally {
      deleteInFlightRef.current = false;
      setDeleteBusy(false);
    }
  }, [deleting, loadList, onOpenArtifact, t, toast]);

  /**
   * The confirmation is one dialog wherever deletion is offered — rendered by
   * the workspace, not inside the list row (a row re-render must never take it
   * down, the lifecycle-dialog lesson from 3.68.0).
   */
  const deleteDialog = (
    <ConfirmDialog
      open={!!deleting}
      onOpenChange={(open) => {
        if (!open && !deleteBusy) setDeleting(null);
      }}
      title={t('notebook:artifactDeleteTitle')}
      description={t(
        deleting && (deleting.status === 'published' || !!deleting.lastPublicationLabel)
          ? 'notebook:artifactDeleteConfirmPublished'
          : 'notebook:artifactDeleteConfirm',
        { title: deleting?.title ?? '' }
      )}
      confirmText={t('notebook:artifactDelete')}
      variant="destructive"
      loading={deleteBusy}
      onConfirm={() => void confirmDelete()}
    />
  );

  const closeArtifact = useCallback(async () => {
    await flushAutosave();
    openIdRef.current = null;
    baseRevisionRef.current = null;
    setOpenDetail(null);
    setBlocks([]);
    blocksRef.current = [];
    setShowHistory(false);
    setShowSources(false);
    markConflict(false);
    onOpenArtifact?.(null);
  }, [flushAutosave, onOpenArtifact]);

  // A different project on the same workspace (the notebook was re-linked):
  // the open document belongs to the old one. Save it and close it rather than
  // leave another project's document on screen as the chat's surface.
  useEffect(() => {
    if (openDetail && projectId && openDetail.summary.projectId !== projectId) void closeArtifact();
  }, [closeArtifact, openDetail, projectId]);

  const sections = useMemo(() => outlineOf(blocks), [blocks]);

  if (!projectId) {
    return (
      <div className="flex-1 flex items-center justify-center p-8" data-testid="artifact-workspace">
        <div className="max-w-md text-center space-y-2">
          <FileText className="h-8 w-8 mx-auto text-muted-foreground" />
          <h3 className="font-semibold">{t('notebook:artifactNeedsProject')}</h3>
          <p className="text-sm text-muted-foreground">{t('notebook:artifactNeedsProjectHint')}</p>
        </div>
      </div>
    );
  }

  // ── Open artifact: the workspace proper ─────────────────────────────────
  if (openDetail) {
    return (
      <div className="flex-1 flex flex-col min-h-0" data-testid="artifact-workspace">
        <div className="px-5 pt-4 pb-3 border-b bg-muted/20 shrink-0">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => void closeArtifact()} data-testid="artifact-back">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <FileText className="h-4 w-4 text-primary" />
            <Input
              value={title}
              onChange={(e) => renameTitle(e.target.value)}
              className="h-8 max-w-md font-semibold"
              data-testid="artifact-title-input"
            />
            <Badge variant="outline">{artifactTypeLabel(openDetail.summary.artifactType)}</Badge>
            <Badge variant={openDetail.summary.status === 'published' ? 'default' : 'secondary'}>
              {openDetail.summary.status === 'published'
                ? `${t('notebook:artifactStatusPublished')}${openDetail.summary.lastPublicationLabel ? ` ${openDetail.summary.lastPublicationLabel}` : ''}`
                : t('notebook:artifactStatusDraft')}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {t('notebook:artifactRevision')} {openDetail.summary.currentRevisionNumber}
            </span>
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
            {!saving && dirty && <span className="text-xs text-amber-600">{t('notebook:artifactUnsaved')}</span>}
            <div className="ml-auto flex items-center gap-2">
              <Button variant="ghost" size="sm" className="h-7" aria-pressed={showSources} onClick={() => { setShowHistory(false); setShowSources((v) => !v); }} data-testid="artifact-sources-toggle">
                <Link2 className="h-3.5 w-3.5 mr-1" />
                {t('notebook:artifactSources')}
              </Button>
              <Button variant="ghost" size="sm" className="h-7" aria-pressed={showHistory} onClick={() => { setShowSources(false); setShowHistory((v) => !v); }} data-testid="artifact-history-toggle">
                <History className="h-3.5 w-3.5 mr-1" />
                {t('notebook:artifactHistory')}
              </Button>
              <Button variant="outline" size="sm" className="h-7" onClick={() => setRevisionCaption((v) => (v === null ? '' : null))} disabled={saving} data-testid="artifact-save-revision">
                {t('notebook:artifactSaveRevision')}
              </Button>
              <Button size="sm" className="h-7" onClick={publish} disabled={publishing} data-testid="artifact-publish">
                {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5 mr-1" />}
                {t('notebook:artifactPublish')}
              </Button>
              {openDetail.publications.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7"
                  onClick={downloadLatestPublication}
                  disabled={exporting}
                  data-testid="artifact-download"
                >
                  {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1" />}
                  {t('notebook:artifactDownload')}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-muted-foreground hover:text-destructive"
                onClick={() => setDeleting(openDetail.summary)}
                disabled={saving || publishing || deleteBusy}
                title={t('notebook:artifactDelete')}
                aria-label={t('notebook:artifactDelete')}
                data-testid="artifact-delete"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          {conflict && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs" data-testid="artifact-conflict" role="alert">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              <span className="flex-1">{t('notebook:artifactChangedElsewhere')}</span>
              <Button size="sm" variant="outline" className="h-7" onClick={() => void reloadLatest()} data-testid="artifact-conflict-reload">
                {t('notebook:artifactReloadLatest')}
              </Button>
              <Button size="sm" className="h-7" onClick={() => void saveRevision()} disabled={saving} data-testid="artifact-conflict-keep">
                {t('notebook:artifactKeepMine')}
              </Button>
            </div>
          )}
          {revisionCaption !== null && (
            <div className="flex items-center gap-2 mt-2">
              <Input
                autoFocus
                className="h-7 max-w-md text-xs"
                placeholder={t('notebook:artifactRevisionSummary')}
                value={revisionCaption}
                onChange={(e) => setRevisionCaption(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveRevision();
                  if (e.key === 'Escape') setRevisionCaption(null);
                }}
                data-testid="artifact-revision-caption"
              />
              <Button size="sm" className="h-7" onClick={saveRevision} disabled={saving} data-testid="artifact-revision-confirm">
                {t('notebook:artifactSaveRevision')}
              </Button>
              <Button variant="ghost" size="sm" className="h-7" onClick={() => setRevisionCaption(null)}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </div>

        <div ref={editorAreaRef} className="relative flex-1 flex min-h-0" data-narrow={narrow ? 'true' : 'false'}>
          {/* Outline — hidden when there is no room for it beside the editor */}
          <aside className={`${narrow ? 'hidden' : ''} w-56 border-r overflow-y-auto p-3 space-y-1 shrink-0`}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
              {t('notebook:artifactOutline')}
            </div>
            {sections.length === 0 && <p className="text-xs text-muted-foreground">{t('notebook:artifactNoSections')}</p>}
            {sections.map((section, index) => (
              <button
                key={section.headingId ?? `section-${index}`}
                className={`block w-full text-left text-xs rounded px-2 py-1 hover:bg-muted ${
                  selectedSection && section.headingId === selectedSection ? 'bg-muted font-medium' : ''
                }`}
                onClick={() => {
                  setSelectedSection(section.headingId);
                  if (section.headingId) {
                    document
                      .querySelector(`[data-block-id="${section.headingId}"]`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }
                }}
                data-testid="artifact-outline-item"
              >
                {section.title || t('notebook:artifactFrontMatter')}
              </button>
            ))}
          </aside>

          {/* Document */}
          <main className="flex-1 min-w-0 overflow-y-auto">
            <div className={`max-w-3xl mx-auto ${narrow ? 'px-3' : 'px-8'} py-6 space-y-3`}>
              {blocks.map((block) => (
                <BlockEditor
                  key={block.id}
                  block={block}
                  onChange={(next) => updateBlocks(blocks.map((b) => (b.id === next.id ? next : b)))}
                  onDelete={() => updateBlocks(blocks.filter((b) => b.id !== block.id))}
                  references={references}
                  visuals={visuals}
                />
              ))}
              <div className="flex items-center gap-2 pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateBlocks([
                      ...blocks,
                      { id: newBlockId('p'), type: 'paragraph', text: '' } as ArtifactBlock,
                    ])
                  }
                  data-testid="artifact-add-paragraph"
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {t('notebook:artifactAddParagraph')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateBlocks([
                      ...blocks,
                      { id: newBlockId('h'), type: 'heading', level: 1, text: t('notebook:artifactNewSection') } as ArtifactBlock,
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {t('notebook:artifactAddSection')}
                </Button>
              </div>
            </div>
          </main>

          {/* History / sources drawer — ONE panel; each toggle closes the other, so
              neither button can silently do nothing while the other is open. */}
          {(showHistory || showSources) && (
            <aside
              className={
                narrow
                  ? 'absolute inset-y-0 right-0 z-10 w-80 max-w-full border-l bg-background shadow-lg overflow-y-auto p-3'
                  : 'w-80 border-l overflow-y-auto p-3 shrink-0'
              }
            >
              {showHistory ? (
                <ArtifactRevisionHistory
                  artifactId={openDetail.summary.id}
                  currentRevisionNumber={openDetail.summary.currentRevisionNumber}
                  onBeforeRestore={flushAutosave}
                  onRestored={async () => {
                    await openArtifact(openDetail.summary.id);
                    await loadList();
                  }}
                />
              ) : (
                <SourcesPanel manifest={openDetail.revision.sourceManifest as unknown as Array<{ sourceType: string; sourceId: string; label?: string }>} />
              )}
            </aside>
          )}
        </div>
        {deleteDialog}
      </div>
    );
  }

  // ── List ────────────────────────────────────────────────────────────────
  return (
    <div className="flex-1 flex flex-col min-h-0" data-testid="artifact-workspace">
      <div className="px-6 pt-5 pb-3 border-b bg-muted/20 shrink-0">
        <div className="flex items-center gap-2 text-primary">
          <FileText className="h-3.5 w-3.5" />
          <span className="text-[10px] font-bold uppercase tracking-[0.2em]">{t('notebook:artifactWorkspace')}</span>
        </div>
        <h2 className="text-2xl font-bold mt-1">{t('notebook:artifactTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('notebook:artifactSubtitle')}</p>
        <div className="flex items-center gap-2 mt-3">
          <Select value={newType} onValueChange={setNewType}>
            <SelectTrigger className="h-8 w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ARTIFACT_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {artifactTypeLabel(type)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            className="h-8 max-w-xs"
            placeholder={t('notebook:artifactNewTitle')}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            data-testid="artifact-new-title"
          />
          <Button size="sm" className="h-8" onClick={createArtifact} disabled={creating || !newTitle.trim()}>
            {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5 mr-1" />}
            {t('notebook:artifactNew')}
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {loading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {t('common:loading')}
          </div>
        )}
        {loadError && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <AlertTriangle className="h-4 w-4" /> {t('notebook:artifactLoadFailed')}
            </div>
            <p className="text-xs text-muted-foreground">{loadError}</p>
            <Button size="sm" variant="outline" onClick={() => void loadList()}>
              {t('common:retry')}
            </Button>
          </div>
        )}
        {!loading && !loadError && artifacts.length === 0 && (
          <p className="text-sm text-muted-foreground" data-testid="artifact-empty">
            {t('notebook:artifactEmpty')}
          </p>
        )}
        <div className="space-y-2">
          {artifacts.map((artifact) => (
            // The row itself stays the open button (every existing caller and
            // native harness clicks `artifact-list-item`); the delete control is
            // an absolutely positioned SIBLING, never nested in the button.
            <div key={artifact.id} className="relative w-full">
              <button
                type="button"
                className="w-full text-left rounded-xl border bg-card hover:bg-muted/40 transition-colors pl-4 pr-12 py-3"
                onClick={() => void openArtifact(artifact.id)}
                data-testid="artifact-list-item"
                data-artifact-id={artifact.id}
              >
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-primary shrink-0" />
                  <span className="font-medium">{artifact.title}</span>
                  <Badge variant="outline" className="ml-1">
                    {artifactTypeLabel(artifact.artifactType)}
                  </Badge>
                  <Badge variant={artifact.status === 'published' ? 'default' : 'secondary'}>
                    {artifact.status === 'published'
                      ? `${t('notebook:artifactStatusPublished')}${artifact.lastPublicationLabel ? ` ${artifact.lastPublicationLabel}` : ''}`
                      : t('notebook:artifactStatusDraft')}
                  </Badge>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {t('notebook:artifactRevision')} {artifact.currentRevisionNumber} · {formatDateTime(artifact.updatedAt)}
                  </span>
                </div>
              </button>
              <Button
                variant="ghost"
                size="sm"
                className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                onClick={() => setDeleting(artifact)}
                disabled={deleteBusy}
                title={t('notebook:artifactDelete')}
                aria-label={t('notebook:artifactDelete')}
                data-testid="artifact-list-delete"
                data-artifact-id={artifact.id}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      </div>
      {deleteDialog}
    </div>
  );
}

// ── Block editor ────────────────────────────────────────────────────────────

function BlockEditor({
  block,
  onChange,
  onDelete,
  references,
  visuals,
}: {
  block: ArtifactBlock;
  onChange: (next: ArtifactBlock) => void;
  onDelete: () => void;
  references: Map<string, ReferenceResolution>;
  visuals: Map<string, VisualEvidenceState>;
}) {
  const { t } = useTranslation(['notebook']);
  const shell = (children: React.ReactNode) => (
    <div className="group relative" data-testid="artifact-block" data-block-id={block.id} data-block-type={block.type}>
      {children}
      <button
        className="absolute -right-6 top-1 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
        onClick={onDelete}
        title={t('notebook:artifactDeleteBlock')}
        data-testid="artifact-block-delete"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  switch (block.type) {
    case 'heading':
      return shell(
        <input
          className={`w-full bg-transparent outline-none font-bold ${
            block.level === 1 ? 'text-2xl' : block.level === 2 ? 'text-xl' : 'text-lg'
          }`}
          value={block.text}
          onChange={(e) => onChange({ ...block, text: e.target.value })}
          data-testid="artifact-heading"
        />
      );
    case 'paragraph':
      return shell(
        <Textarea
          className="min-h-[60px] resize-none border-transparent hover:border-input focus:border-input"
          value={block.text}
          onChange={(e) => onChange({ ...block, text: e.target.value })}
          placeholder={t('notebook:artifactWriteHere')}
        />
      );
    case 'bullet_list':
    case 'numbered_list':
      return shell(
        <div className="space-y-1">
          {block.items.map((item, index) => (
            <div key={item.id} className="flex items-start gap-2">
              <span className="text-muted-foreground text-sm pt-1.5 w-4 shrink-0">
                {block.type === 'numbered_list' ? `${index + 1}.` : '•'}
              </span>
              <Input
                className="h-8 border-transparent hover:border-input"
                value={item.text}
                onChange={(e) =>
                  onChange({
                    ...block,
                    items: block.items.map((i) => (i.id === item.id ? { ...i, text: e.target.value } : i)),
                  })
                }
              />
            </div>
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => onChange({ ...block, items: [...block.items, { id: newBlockId('itm'), text: '' }] })}
          >
            <Plus className="h-3 w-3 mr-1" /> {t('notebook:artifactAddItem')}
          </Button>
        </div>
      );
    case 'checklist':
      return shell(
        <div className="space-y-1 rounded-lg border bg-card/50 p-3">
          {(block as ChecklistBlock).items.map((item) => (
            <div key={item.id} className="flex items-center gap-2" data-testid="artifact-checklist-item">
              <input
                type="checkbox"
                checked={item.checked}
                onChange={(e) =>
                  onChange({
                    ...block,
                    items: block.items.map((i) => (i.id === item.id ? { ...i, checked: e.target.checked } : i)),
                  })
                }
                className="h-3.5 w-3.5"
              />
              <Input
                className="h-7 border-transparent hover:border-input"
                value={item.text}
                onChange={(e) =>
                  onChange({
                    ...block,
                    items: block.items.map((i) => (i.id === item.id ? { ...i, text: e.target.value } : i)),
                  })
                }
              />
              <Input
                className="h-7 w-28 border-transparent hover:border-input text-xs"
                placeholder={t('notebook:artifactOwner')}
                value={item.owner ?? ''}
                onChange={(e) =>
                  onChange({
                    ...block,
                    items: block.items.map((i) => (i.id === item.id ? { ...i, owner: e.target.value } : i)),
                  })
                }
              />
            </div>
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() =>
              onChange({
                ...block,
                items: [...block.items, { id: newBlockId('itm'), text: '', checked: false }],
              })
            }
          >
            <Plus className="h-3 w-3 mr-1" /> {t('notebook:artifactAddItem')}
          </Button>
        </div>
      );
    case 'table':
      return shell(
        // 3.79.0 — a wide table must be USABLE: the wrapper scrolls
        // horizontally instead of clipping (the pilot's truncated tables), the
        // table takes the width its columns need, and each cell keeps a
        // readable minimum. Ordinary narrow tables look exactly as before.
        <div className="rounded-lg border overflow-x-auto" data-testid="artifact-table-scroll">
          <table className="w-max min-w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {block.columns.map((column, index) => (
                  <th key={`col-${index}`} className="p-2 text-left font-medium min-w-[8rem]">
                    <input
                      className="w-full bg-transparent outline-none"
                      value={column}
                      onChange={(e) =>
                        onChange({ ...block, columns: block.columns.map((c, i) => (i === index ? e.target.value : c)) })
                      }
                    />
                  </th>
                ))}
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row) => (
                <tr key={row.id} className="border-t">
                  {row.cells.map((cell, index) => (
                    <td key={`${row.id}-${index}`} className="p-2 min-w-[8rem] align-top">
                      <input
                        className="w-full bg-transparent outline-none"
                        value={cell}
                        onChange={(e) =>
                          onChange({
                            ...block,
                            rows: block.rows.map((r) =>
                              r.id === row.id
                                ? { ...r, cells: r.cells.map((c, i) => (i === index ? e.target.value : c)) }
                                : r
                            ),
                          })
                        }
                      />
                    </td>
                  ))}
                  <td className="w-8">
                    <button
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => onChange({ ...block, rows: block.rows.filter((r) => r.id !== row.id) })}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs m-1"
            onClick={() =>
              onChange({
                ...block,
                rows: [...block.rows, { id: newBlockId('row'), cells: block.columns.map(() => '') }],
              })
            }
            data-testid="artifact-add-row"
          >
            <Plus className="h-3 w-3 mr-1" /> {t('notebook:artifactAddRow')}
          </Button>
        </div>
      );
    case 'callout':
      return shell(
        <div
          className={`rounded-lg border-l-4 p-3 ${
            block.tone === 'attention'
              ? 'border-l-red-500 bg-red-50/40 dark:bg-red-950/20'
              : block.tone === 'warning'
                ? 'border-l-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
                : 'border-l-primary bg-muted/30'
          }`}
        >
          <Textarea
            className="min-h-[44px] resize-none bg-transparent border-transparent"
            value={block.text}
            onChange={(e) => onChange({ ...block, text: e.target.value })}
          />
        </div>
      );
    case 'entity_reference':
    case 'source_reference':
      return shell(
        <div className="flex items-center gap-2 text-sm text-primary">
          <Link2 className="h-3.5 w-3.5" />
          <span data-testid="artifact-link-label">{editorLinkLabel(block, references, t)}</span>
          <Badge variant="outline" className="text-[10px]">
            {'entityType' in block ? block.entityType : block.sourceType}
          </Badge>
        </div>
      );
    case 'visual_evidence': {
      const state = visuals.get(block.id);
      const labelLine = [block.viewLabel, block.caption !== block.viewLabel ? block.caption : '']
        .filter(Boolean)
        .join(' — ');
      const image =
        state?.kind === 'ok' ? visualPresentationDataUrl(state.resolution) : null;
      return shell(
        <figure
          className="rounded-lg border bg-card/40 p-3 space-y-2"
          data-testid="artifact-visual-evidence"
          data-source-id={block.sourceId}
          data-visual-state={state?.kind ?? 'loading'}
        >
          {image ? (
            <img
              src={image}
              alt={labelLine || t('notebook:artifactVisualEvidence')}
              className="max-w-full max-h-[420px] rounded border object-contain mx-auto"
              data-testid="artifact-visual-image"
            />
          ) : (
            <div
              className="flex items-center gap-2 rounded border border-dashed px-3 py-4 text-xs text-muted-foreground"
              data-testid="artifact-visual-unavailable"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {state?.kind === 'unavailable'
                  ? t('notebook:artifactVisualUnavailable')
                  : state?.kind === 'changed'
                    ? t('notebook:artifactVisualChanged')
                    : t('notebook:artifactVisualLoading')}
              </span>
            </div>
          )}
          <div className="space-y-1">
            <Input
              className="h-7 text-xs border-transparent hover:border-input"
              placeholder={t('notebook:artifactVisualViewLabel')}
              value={block.viewLabel ?? ''}
              onChange={(e) => onChange({ ...block, viewLabel: e.target.value })}
              data-testid="artifact-visual-view-label"
            />
            <Input
              className="h-7 text-xs border-transparent hover:border-input"
              placeholder={t('notebook:artifactVisualCaption')}
              value={block.caption ?? ''}
              onChange={(e) => onChange({ ...block, caption: e.target.value })}
              data-testid="artifact-visual-caption"
            />
          </div>
        </figure>
      );
    }
    case 'divider':
      return shell(<hr className="border-t" />);
    default:
      return null;
  }
}

/**
 * What the editor shows for a link: the LIVE row's label, or a marker saying the
 * row is missing / belongs elsewhere. Never the raw id — 3.69.0 printed the
 * UUID whenever a link had no stored label, which was every model-made link.
 */
function editorLinkLabel(
  block: Extract<ArtifactBlock, { type: 'entity_reference' | 'source_reference' }>,
  references: Map<string, ReferenceResolution>,
  t: (key: string) => string
): string {
  const key =
    block.type === 'entity_reference'
      ? referenceKey('entity', block.entityType, block.entityId)
      : referenceKey('source', block.sourceType, block.sourceId);
  const resolved = references.get(key);
  if (resolved?.status === 'ok' && resolved.label) return resolved.label;
  const stored = String(block.label ?? '').trim();
  if (!resolved) return stored || '…';
  const marker =
    resolved.status === 'other-project' ? t('notebook:artifactLinkOtherProject') : t('notebook:artifactLinkUnresolved');
  return stored ? `${stored} (${marker})` : marker;
}

/**
 * What is SAVED from the editor: empty paragraphs, callouts, headings and list
 * lines are drafts in progress, not content. "Add paragraph" creates an empty
 * block by construction; saving it verbatim failed validation, so nothing at
 * all was saved until the user typed into it (and a navigation in between lost
 * the rest). The editor keeps the empty block; the stored document never has it.
 */
export function draftForSave(blocks: ArtifactBlock[]): ArtifactBlock[] {
  const out: ArtifactBlock[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'paragraph':
      case 'callout':
      case 'heading':
        if (String(block.text ?? '').trim()) out.push(block);
        break;
      case 'bullet_list':
      case 'numbered_list': {
        const items = block.items.filter((i) => String(i.text ?? '').trim());
        if (items.length) out.push({ ...block, items });
        break;
      }
      case 'checklist': {
        const items = block.items.filter((i) => String(i.text ?? '').trim());
        if (items.length) out.push({ ...block, items });
        break;
      }
      default:
        out.push(block);
    }
  }
  return out;
}

// ── Sources drawer ──────────────────────────────────────────────────────────

function SourcesPanel({
  manifest,
}: {
  manifest: Array<{ sourceType: string; sourceId: string; label?: string; note?: string }>;
}) {
  const { t } = useTranslation(['notebook']);
  if (manifest.length === 0) {
    return <p className="text-xs text-muted-foreground">{t('notebook:artifactNoSources')}</p>;
  }
  return (
    <div className="space-y-2" data-testid="artifact-sources">
      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        {t('notebook:artifactSources')}
      </div>
      {manifest.map((entry, index) => (
        <div key={`${entry.sourceId}-${index}`} className="rounded border p-2 text-xs">
          <Badge variant="outline" className="text-[10px] mr-1">
            {entry.sourceType}
          </Badge>
          <span className="text-muted-foreground">{entry.label || entry.note || entry.sourceType}</span>
        </div>
      ))}
      <p className="text-[11px] text-muted-foreground pt-1">{t('notebook:artifactSourcesHint')}</p>
    </div>
  );
}

export default ArtifactWorkspace;
