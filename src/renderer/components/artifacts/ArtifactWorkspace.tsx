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
import { formatDateTime } from '../../lib/dateFormat';
import { appError } from '../../store/useLogStore';
import { DATA_CHANGED_EVENT } from '../../lib/constants';
import { artifactService, type ArtifactDetail, type ArtifactSummary } from '../../lib/artifacts/service';
import { artifactTypeLabel } from '../../lib/artifacts/renderModel';
import { publishArtifact } from '../../lib/artifacts/publish';
import {
  type ArtifactBlock,
  type ChecklistBlock,
  newBlockId,
  outlineOf,
  validateBlocks,
} from '../../lib/artifacts/blocks';
import { ArtifactRevisionHistory } from './ArtifactRevisionHistory';

const ARTIFACT_TYPES = [
  'execution_plan',
  'meeting_agenda',
  'meeting_minutes',
  'project_brief',
  'risk_review',
  'decision_summary',
  'checklist',
  'weekly_report',
  'rfi_review',
  'freeform_professional',
] as const;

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
  const [showHistory, setShowHistory] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [selectedSection, setSelectedSection] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newType, setNewType] = useState<string>('execution_plan');
  const [newTitle, setNewTitle] = useState('');

  const saveTimer = useRef<number | null>(null);
  const openIdRef = useRef<string | null>(null);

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

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (!detail || detail.type === 'artifact') void loadList();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [loadList]);

  const openArtifact = useCallback(
    async (id: string) => {
      const doc = await artifactService.getDocument(id);
      if (!doc) {
        toast.error(t('notebook:artifactOpenFailed'), t('notebook:artifactOpenFailedHint'));
        return;
      }
      openIdRef.current = id;
      setOpenDetail(doc.detail);
      setBlocks(doc.document.blocks);
      setTitle(doc.detail.summary.title);
      setDirty(false);
      setSelectedSection(null);
      onOpenArtifact?.(doc.detail);
    },
    [onOpenArtifact, t, toast]
  );

  useEffect(() => {
    if (initialArtifactId) void openArtifact(initialArtifactId);
  }, [initialArtifactId, openArtifact]);

  // Autosave: typing updates the CURRENT revision in place. A revision per
  // keystroke-batch would make the history unreadable and "compare" useless.
  const scheduleAutosave = useCallback(
    (nextBlocks: ArtifactBlock[], nextTitle: string) => {
      setDirty(true);
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(async () => {
        const id = openIdRef.current;
        if (!id) return;
        const issues = validateBlocks(nextBlocks);
        if (issues.length > 0) {
          // Show the problem instead of persisting an invalid document.
          toast.error(t('notebook:artifactInvalid'), issues[0].message);
          return;
        }
        setSaving(true);
        try {
          const detail = await artifactService.autosave({ id, blocks: nextBlocks, title: nextTitle });
          setOpenDetail(detail);
          setDirty(false);
        } catch (error) {
          appError('[Artifact] Autosave failed', String(error));
          toast.error(t('notebook:artifactSaveFailed'), error instanceof Error ? error.message : String(error));
        } finally {
          setSaving(false);
        }
      }, 1500);
    },
    [t, toast]
  );

  const updateBlocks = useCallback(
    (next: ArtifactBlock[]) => {
      setBlocks(next);
      scheduleAutosave(next, title);
    },
    [scheduleAutosave, title]
  );

  const renameTitle = useCallback(
    (next: string) => {
      setTitle(next);
      scheduleAutosave(blocks, next);
    },
    [blocks, scheduleAutosave]
  );

  /** A named revision — the coherent edit that is meant to be recoverable.
   *
   *  The caption is typed inline, never through `window.prompt` — that returns
   *  null in WebView2 and the revision would silently lose its summary. */
  const [revisionCaption, setRevisionCaption] = useState<string | null>(null);
  const saveRevision = useCallback(async () => {
    const id = openIdRef.current;
    if (!id) return;
    setSaving(true);
    try {
      const detail = await artifactService.revise({
        id,
        blocks,
        title,
        changeSummary: (revisionCaption ?? '').trim() || t('notebook:artifactManualEdit'),
        createdBy: 'user',
      });
      setOpenDetail(detail);
      setDirty(false);
      setRevisionCaption(null);
      toast.success(t('notebook:artifactSaved'), `${t('notebook:artifactRevision')} ${detail.summary.currentRevisionNumber}`);
    } catch (error) {
      toast.error(t('notebook:artifactSaveFailed'), error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }, [blocks, revisionCaption, t, title, toast]);

  const publish = useCallback(async () => {
    const id = openIdRef.current;
    if (!id) return;
    setPublishing(true);
    try {
      const outcome = await publishArtifact({ artifactId: id, format: 'docx', language: 'is', createdBy: 'user' });
      if (!outcome.ok) {
        toast.error(t('notebook:artifactPublishFailed'), outcome.message);
        return;
      }
      toast.success(outcome.message);
      if (outcome.detail) setOpenDetail(outcome.detail);
      await loadList();
    } catch (error) {
      toast.error(t('notebook:artifactPublishFailed'), error instanceof Error ? error.message : String(error));
    } finally {
      setPublishing(false);
    }
  }, [loadList, t, toast]);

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
          { id: newBlockId('p'), type: 'paragraph', text: '' } as ArtifactBlock,
        ].map((b) => (b.type === 'paragraph' ? { ...b, text: t('notebook:artifactStartHere') } : b)),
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

  const closeArtifact = useCallback(() => {
    openIdRef.current = null;
    setOpenDetail(null);
    setBlocks([]);
    setShowHistory(false);
    setShowSources(false);
    onOpenArtifact?.(null);
  }, [onOpenArtifact]);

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
            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={closeArtifact} data-testid="artifact-back">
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
              <Button variant="ghost" size="sm" className="h-7" onClick={() => setShowSources((v) => !v)} data-testid="artifact-sources-toggle">
                <Link2 className="h-3.5 w-3.5 mr-1" />
                {t('notebook:artifactSources')}
              </Button>
              <Button variant="ghost" size="sm" className="h-7" onClick={() => setShowHistory((v) => !v)} data-testid="artifact-history-toggle">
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
            </div>
          </div>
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

        <div className="flex-1 flex min-h-0">
          {/* Outline */}
          <aside className="w-56 border-r overflow-y-auto p-3 space-y-1 shrink-0">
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
          <main className="flex-1 overflow-y-auto">
            <div className="max-w-3xl mx-auto px-8 py-6 space-y-3">
              {blocks.map((block) => (
                <BlockEditor
                  key={block.id}
                  block={block}
                  onChange={(next) => updateBlocks(blocks.map((b) => (b.id === next.id ? next : b)))}
                  onDelete={() => updateBlocks(blocks.filter((b) => b.id !== block.id))}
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

          {/* History / sources drawer */}
          {(showHistory || showSources) && (
            <aside className="w-80 border-l overflow-y-auto p-3 shrink-0">
              {showHistory ? (
                <ArtifactRevisionHistory
                  artifactId={openDetail.summary.id}
                  currentRevisionNumber={openDetail.summary.currentRevisionNumber}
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
            <button
              key={artifact.id}
              className="w-full text-left rounded-xl border bg-card hover:bg-muted/40 transition-colors px-4 py-3"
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
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Block editor ────────────────────────────────────────────────────────────

function BlockEditor({
  block,
  onChange,
  onDelete,
}: {
  block: ArtifactBlock;
  onChange: (next: ArtifactBlock) => void;
  onDelete: () => void;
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
        <div className="rounded-lg border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {block.columns.map((column, index) => (
                  <th key={`col-${index}`} className="p-2 text-left font-medium">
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
                    <td key={`${row.id}-${index}`} className="p-2">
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
          <span>{block.label ?? ('entityId' in block ? block.entityId : block.sourceId)}</span>
          <Badge variant="outline" className="text-[10px]">
            {'entityType' in block ? block.entityType : block.sourceType}
          </Badge>
        </div>
      );
    case 'divider':
      return shell(<hr className="border-t" />);
    default:
      return null;
  }
}

// ── Sources drawer ──────────────────────────────────────────────────────────

function SourcesPanel({
  manifest,
}: {
  manifest: Array<{ sourceType: string; sourceId: string; label?: string }>;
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
          <span className="text-muted-foreground">{entry.label ?? entry.sourceId.slice(0, 18)}</span>
        </div>
      ))}
      <p className="text-[11px] text-muted-foreground pt-1">{t('notebook:artifactSourcesHint')}</p>
    </div>
  );
}

export default ArtifactWorkspace;
