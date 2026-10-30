import React from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Copy,
  FileText,
  Trash2,
  ListTodo,
  ChevronDown,
  Check,
  BookOpen,
  FileDown,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { useNotebookResultStore } from '../../store/useNotebookResultStore';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { DATA_CHANGED_EVENT, toolExecutor } from '../../lib/toolExecutor';
import { createSystemAuthority } from '../../lib/atlasRuntime/mutationAuthority';
import type { Project } from '@/shared/types';
import { useToast } from '../../components/ui/toast';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

interface ResultPanelProps {
  onSaved?: (noteId: string) => void;
  projects?: Project[];
  linkedProjectIds?: string[];
  onExtractTasks?: (resultContent: string, projectId: string) => void;
  knowledgeBaseId?: string;
}

export const ResultPanel: React.FC<ResultPanelProps> = ({
  onSaved,
  projects = [],
  linkedProjectIds = [],
  onExtractTasks,
  knowledgeBaseId,
}) => {
  const { t } = useTranslation(['notebook', 'common']);
  const { result, clearResult } = useNotebookResultStore();
  const toast = useToast();
  const [saving, setSaving] = React.useState(false);
  const [savingAsSource, setSavingAsSource] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [extracting, setExtracting] = React.useState(false);
  const [showProjectPicker, setShowProjectPicker] = React.useState(false);
  const [showNameDialog, setShowNameDialog] = React.useState(false);
  const [sourceName, setSourceName] = React.useState('');
  const pickerRef = React.useRef<HTMLDivElement>(null);

  // ── Export to a real file in the notebook library ────────────────────────
  // Routed through the create_document tool rather than reimplemented here, so
  // the button and Atlas produce byte-identical output through one code path.
  // These must stay above the `if (!result)` bail-out — hook order has to be
  // identical on every render.
  const [exporting, setExporting] = React.useState<string | null>(null);
  const [savingAs, setSavingAs] = React.useState<string | null>(null);
  const [showFormatMenu, setShowFormatMenu] = React.useState(false);
  const formatMenuRef = React.useRef<HTMLDivElement>(null);

  // Close picker on outside click
  React.useEffect(() => {
    if (!showProjectPicker) return;
    const handler = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setShowProjectPicker(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showProjectPicker]);

  React.useEffect(() => {
    if (!showFormatMenu) return;
    const onClickAway = (e: MouseEvent) => {
      if (formatMenuRef.current && !formatMenuRef.current.contains(e.target as Node)) {
        setShowFormatMenu(false);
      }
    };
    document.addEventListener('mousedown', onClickAway);
    return () => document.removeEventListener('mousedown', onClickAway);
  }, [showFormatMenu]);

  if (!result) return null;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(result.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSaveAsNote = async () => {
    setSaving(true);
    try {
      // Use linked project if available (same logic as Extract Tasks)
      const linkedProjects = projects.filter((p) => linkedProjectIds?.includes(p.id));
      const targetProjectId = linkedProjects.length === 1 ? linkedProjects[0].id : undefined;

      const note = await tauriAdapter.invoke<any>('note:create', {
        title: result.title,
        content: result.content,
        projectId: targetProjectId,
      });
      const noteId = (note as any)?.id ?? '';
      if (noteId) {
        toast.success(t('notebook:resultNoteCreatedTitle'), t('notebook:resultNoteCreatedDescription', { title: result.title }));
        onSaved?.(noteId);
      } else {
        toast.error(t('notebook:resultSaveFailed'), t('notebook:resultCouldNotCreateNote'));
      }
    } catch (e) {
      console.error('[ResultPanel] Failed to save note:', e);
      toast.error(t('notebook:resultSaveFailed'), t('notebook:resultCouldNotCreateNoteDetail'));
    } finally {
      setSaving(false);
    }
  };

  const handleExportToLibrary = async (format: 'pdf' | 'docx' | 'xlsx' | 'md') => {
    setShowFormatMenu(false);
    if (!knowledgeBaseId) {
      toast.error(t('notebook:resultNoNotebookSelected'), t('notebook:resultOpenNotebookHint'));
      return;
    }
    if (!result.content?.trim()) {
      toast.error(t('notebook:resultNoContent'), t('notebook:resultNothingToExport'));
      return;
    }
    setExporting(format);
    try {
      const outcome = await toolExecutor.execute(
        {
          name: 'create_document',
          args: {
            title: result.title || 'Atlas document',
            content: result.content,
            format,
            knowledgeBaseId,
          },
        } as any,
        {
          knowledgeBaseId,
          // v3.79.23 2b-1 — "Save to notebook library" is a user-triggered
          // application workflow. Bounded to the one tool it uses.
          mutationAuthority: createSystemAuthority({
            subsystem: 'scaffold',
            tools: ['create_document'],
          }),
        }
      );
      if (outcome.content.startsWith('Error')) {
        toast.error(t('notebook:resultExportFailed'), outcome.content);
      } else {
        toast.success(t('notebook:resultFormatCreated', { format: format.toUpperCase() }), outcome.content);
      }
    } catch (e: any) {
      console.error('[ResultPanel] Export failed:', e);
      toast.error(t('notebook:resultExportFailed'), e?.message || t('notebook:resultCouldNotGenerateDocument'));
    } finally {
      setExporting(null);
    }
  };

  // Export to a real file on disk via a native Save As dialog — routed through
  // the generate_document tool so the button and Atlas produce the same file.
  // Unlike handleExportToLibrary, this never touches the notebook library.
  const handleSaveAsFile = async (format: 'pdf' | 'docx' | 'xlsx' | 'md') => {
    setShowFormatMenu(false);
    if (!result.content?.trim()) {
      toast.error(t('notebook:resultNoContent'), t('notebook:resultNothingToExport'));
      return;
    }
    setSavingAs(format);
    try {
      // v3.79.23 checkpoint 2b-3B0 — `generate_document` writes a real file to
      // the user's filesystem, so it is now a classified WRITE and the central
      // `authorizeMutation` gate refuses it without a trusted authority. This
      // click is the ONE legitimate origin: the user explicitly chose to save
      // THIS result, in THIS format. The authority is created INSIDE the user
      // action and is bound three ways:
      //   • tools: ['generate_document'] — no other tool is authorised, so it
      //     cannot be reused for `export_project_document` /
      //     `generate_stakeholder_report`;
      //   • oneShot: true — one click authorises exactly one file (a second call
      //     on the same authority is refused as REPLAY);
      //   • boundArgs — content-bound to the exact title/content/format being
      //     saved, so the approved operation cannot be re-aimed after the fact.
      // Model-generated content cannot widen it: the args come from the result
      // the user is looking at, not from a model turn.
      //
      // Provenance-label limitation (deferred to 2b-3D): the subsystem name
      // `scaffold` is reused because this checkpoint may not mint a new authority
      // origin, and the existing library export above already uses it. It is NOT
      // a blanket file-write permission — the exact scope/oneShot/boundArgs below
      // are the only thing that make this click legitimate. A reader must not
      // treat the label as consent; consolidating the user-triggered ResultPanel
      // exports under a dedicated origin is 2b-3D's job.
      const saveAsArgs = {
        title: result.title || 'Atlas document',
        content: result.content,
        format,
      };
      const outcome = await toolExecutor.execute(
        {
          name: 'generate_document',
          args: saveAsArgs,
        } as any,
        {
          mutationAuthority: createSystemAuthority({
            subsystem: 'scaffold',
            tools: ['generate_document'],
            oneShot: true,
            boundArgs: saveAsArgs,
          }),
        }
      );
      const content = outcome.content || '';
      // Use the canonical structured cancellation signal the `generate_document`
      // handler attaches (`metadata.cancelled` / `metadata.notApplied`) rather
      // than parsing the message text: a cancelled native Save dialog wrote
      // nothing and must never read as a completed save (2b-3B0 outcome-honesty
      // correction). A non-applied result that is NOT a cancel is a real failure
      // and surfaces as one, so a refused save can no longer toast success.
      const meta = outcome.metadata ?? {};
      const cancelled = meta.cancelled === true;
      const failed = content.startsWith('Error') || content.startsWith('Failed');
      if (cancelled) {
        // User closed the save dialog — not a failure, nothing to report.
      } else if (failed || meta.notApplied === true) {
        toast.error(t('notebook:resultSaveAsFailed'), content);
      } else {
        toast.success(t('notebook:resultFileSaved', { format: format.toUpperCase() }), content);
      }
    } catch (e: any) {
      console.error('[ResultPanel] Save as file failed:', e);
      toast.error(t('notebook:resultSaveAsFailed'), e?.message || t('notebook:resultCouldNotGenerateDocument'));
    } finally {
      setSavingAs(null);
    }
  };

  // Open name dialog before converting to source
  const handleOpenNameDialog = () => {
    if (!knowledgeBaseId) {
      toast.error(t('notebook:resultNoNotebookSelected'), t('notebook:resultSelectNotebookFirst'));
      return;
    }
    if (!result.content || result.content.trim().length === 0) {
      toast.error(t('notebook:resultNoContent'), t('notebook:resultNoContentToConvert'));
      return;
    }
    // Set default name from result title
    setSourceName(result.title || 'AI Analysis');
    setShowNameDialog(true);
  };

  // Actually create the source with the given name
  const handleConfirmConvertToSource = async () => {
    if (!sourceName.trim()) {
      toast.error(t('notebook:resultNameRequired'), t('notebook:resultEnterSourceName'));
      return;
    }
    setShowNameDialog(false);
    setSavingAsSource(true);
    try {
      console.log('[ResultPanel] Converting to source:', {
        knowledgeBaseId,
        title: sourceName,
        contentLen: result.content.length,
      });
      const doc = await tauriAdapter.invoke<any>('knowledgebase:addDocument', {
        knowledgeBaseId,
        name: sourceName.trim(),
        content: result.content,
        type: 'text/plain',
      });
      console.log('[ResultPanel] Convert result:', doc);
      const docId = (doc as any)?.id ?? '';
      if (docId) {
        toast.success(
          t('notebook:resultSourceCreated'),
          t('notebook:resultSourceCreatedDescription', { name: sourceName })
        );
        // Emit data-changed so the sources panel refreshes
        window.dispatchEvent(
          new CustomEvent(DATA_CHANGED_EVENT, {
            detail: { type: 'knowledgebase', action: 'create', id: docId },
          })
        );
      } else {
        toast.error(
          t('notebook:resultConversionFailed'),
          t('notebook:resultNoDocumentId')
        );
      }
    } catch (e: any) {
      const msg = e?.message ?? String(e);
      console.error('[ResultPanel] Failed to convert to source:', e);
      toast.error(t('notebook:resultConversionFailed'), msg || t('notebook:resultCouldNotCreateSource'));
    } finally {
      setSavingAsSource(false);
      setSourceName('');
    }
  };

  const handleExtractTasks = (projectId: string) => {
    setShowProjectPicker(false);
    setExtracting(true);
    onExtractTasks?.(result.content, projectId);
    toast.info(
      t('notebook:resultExtractingTasksTitle'),
      t('notebook:resultExtractingTasksDescription')
    );
    // extracting spinner clears when parent signals done (or after timeout)
    setTimeout(() => setExtracting(false), 15000);
  };

  // Determine which project to extract to:
  // If there's exactly one linked project, skip the picker and extract directly.
  const linkedProjects = projects.filter((p) => linkedProjectIds.includes(p.id));
  const canExtract = !!onExtractTasks && projects.length > 0;

  const handleExtractClick = () => {
    if (!canExtract) return;
    if (linkedProjects.length === 1) {
      handleExtractTasks(linkedProjects[0].id);
    } else {
      setShowProjectPicker((v) => !v);
    }
  };

  const pickerProjects = linkedProjects.length > 0 ? linkedProjects : projects;

  return (
    <div className="flex flex-col h-full min-h-0 animate-in fade-in slide-in-from-bottom-4 duration-300">
      {/* Header — sticky */}
      <div className="flex items-center justify-between px-5 py-3 border-b bg-muted/30 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="h-4 w-4 text-primary shrink-0" />
          <h3 className="font-bold text-sm truncate">{result.title}</h3>
          {result.mode && (
            <Badge
              variant={result.mode === 'local' ? 'default' : 'outline'}
              className="text-[10px] px-1.5 py-0 shrink-0"
            >
              {result.mode}
            </Badge>
          )}
          {result.summary && (
            <Badge
              variant={result.summary.failed > 0 ? 'destructive' : 'secondary'}
              className="text-[10px] px-1.5 py-0 shrink-0"
            >
              {result.summary.succeeded}/{result.summary.totalDocs} succeeded
            </Badge>
          )}
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 shrink-0">
            {t('notebook:resultBadge')}
          </Badge>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-[10px] gap-1.5"
            onClick={handleCopy}
          >
            <Copy className="h-3 w-3" />
            {copied ? t('notebook:resultCopied') : t('notebook:resultCopy')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[10px] gap-1.5"
            onClick={handleSaveAsNote}
            disabled={saving}
          >
            <FileText className="h-3 w-3" />
            {saving ? t('notebook:resultSaving') : t('notebook:resultSaveAsNote')}
          </Button>

          {/* Convert to Source button */}
          {knowledgeBaseId && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[10px] gap-1.5 border-blue-500/40 text-blue-700 hover:bg-blue-50 hover:text-blue-800 dark:text-blue-400 dark:hover:bg-blue-950"
              onClick={handleOpenNameDialog}
              disabled={savingAsSource}
              title={t('notebook:resultConvertToSourceTooltip')}
            >
              <BookOpen className="h-3 w-3" />
              {savingAsSource ? t('notebook:resultSaving') : t('notebook:resultConvertToSource')}
            </Button>
          )}

          {/* Export to a real file in the notebook library */}
          {knowledgeBaseId && (
            <div className="relative" ref={formatMenuRef}>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-[10px] gap-1.5 border-violet-500/40 text-violet-700 hover:bg-violet-50 hover:text-violet-800 dark:text-violet-400 dark:hover:bg-violet-950"
                onClick={() => setShowFormatMenu((v) => !v)}
                disabled={!!exporting || !!savingAs}
                title={t('notebook:resultExportTooltip')}
              >
                <FileDown className="h-3 w-3" />
                {exporting
                  ? t('notebook:resultCreatingFormat', { format: exporting.toUpperCase() })
                  : savingAs
                    ? t('notebook:resultSavingFormat', { format: savingAs.toUpperCase() })
                    : t('notebook:resultExport')}
                <ChevronDown className="h-2.5 w-2.5 ml-0.5" />
              </Button>

              {showFormatMenu && (
                <div className="absolute right-0 top-full mt-1 z-50 bg-popover border rounded-lg shadow-lg p-2 min-w-[220px]">
                  <p className="text-[10px] text-muted-foreground px-1 pb-1.5 font-medium">
                    {t('notebook:resultSaveToLibraryAs')}
                  </p>
                  {(
                    [
                      ['pdf', 'PDF', t('notebook:resultFormatPdfHint')],
                      ['docx', 'Word', t('notebook:resultFormatDocxHint')],
                      ['xlsx', 'Excel', t('notebook:resultFormatXlsxHint')],
                      ['md', 'Markdown', t('notebook:resultFormatMdHint')],
                    ] as const
                  ).map(([fmt, label, hint]) => (
                    <button
                      key={fmt}
                      onClick={() => handleExportToLibrary(fmt)}
                      className="w-full text-left text-xs px-2 py-1.5 rounded hover:bg-muted"
                    >
                      <span className="font-medium">{label}</span>{' '}
                      <span className="text-muted-foreground text-[10px]">— {hint}</span>
                    </button>
                  ))}
                  <div className="my-1.5 border-t" />
                  <p
                    className="text-[10px] text-muted-foreground px-1 pb-1.5 font-medium"
                    title={t('notebook:resultSaveAsTooltip')}
                  >
                    {t('notebook:resultSaveAsFileLabel')}
                  </p>
                  {(
                    [
                      ['pdf', 'PDF', t('notebook:resultFormatPdfHint')],
                      ['docx', 'Word', t('notebook:resultFormatDocxHint')],
                      ['xlsx', 'Excel', t('notebook:resultFormatXlsxHint')],
                      ['md', 'Markdown', t('notebook:resultFormatMdHint')],
                    ] as const
                  ).map(([fmt, label, hint]) => (
                    <button
                      key={`saveas-${fmt}`}
                      onClick={() => handleSaveAsFile(fmt)}
                      className="w-full text-left text-xs px-2 py-1.5 rounded hover:bg-muted"
                    >
                      <span className="font-medium">{label}</span>{' '}
                      <span className="text-muted-foreground text-[10px]">— {hint}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Extract Tasks button with optional project picker */}
          {canExtract && (
            <div className="relative" ref={pickerRef}>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-[10px] gap-1.5 border-emerald-500/40 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950"
                onClick={handleExtractClick}
                disabled={extracting}
                data-testid="notebook-extract-tasks"
                title={t('notebook:resultExtractTasksTooltip')}
              >
                <ListTodo className="h-3 w-3" />
                {extracting ? t('notebook:resultExtracting') : t('notebook:resultExtractTasks')}
                {linkedProjects.length !== 1 && <ChevronDown className="h-2.5 w-2.5 ml-0.5" />}
              </Button>

              {showProjectPicker && (
                <div className="absolute right-0 top-full mt-1 z-50 bg-popover border rounded-lg shadow-lg p-2 min-w-[180px]">
                  <p className="text-[10px] text-muted-foreground px-1 pb-1.5 font-medium">
                    {t('notebook:resultExtractTasksInto')}
                  </p>
                  {pickerProjects.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => handleExtractTasks(p.id)}
                      className="w-full text-left text-xs px-2 py-1.5 rounded hover:bg-muted flex items-center gap-2"
                    >
                      <Check className="h-3 w-3 opacity-0" />
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-destructive"
            onClick={clearResult}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Content — scrollable area */}
      <div className="flex-1 overflow-y-auto px-6 py-5 min-h-0">
        <div className="result-markdown max-w-none text-sm">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{result.content}</ReactMarkdown>
        </div>
      </div>

      {/* Convert to Source Name Dialog */}
      <Dialog open={showNameDialog} onOpenChange={setShowNameDialog}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>{t('notebook:resultNameSourceTitle')}</DialogTitle>
            <DialogDescription>
              {t('notebook:resultNameSourceDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Label htmlFor="source-name" className="text-right">
              {t('notebook:resultSourceNameLabel')}
            </Label>
            <Input
              id="source-name"
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              placeholder={result?.title || 'AI Analysis'}
              className="col-span-3 mt-2"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleConfirmConvertToSource();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowNameDialog(false);
                setSourceName('');
              }}
            >
              {t('common:cancel')}
            </Button>
            <Button
              onClick={handleConfirmConvertToSource}
              disabled={!sourceName.trim() || savingAsSource}
            >
              {savingAsSource ? t('notebook:resultCreatingSource') : t('notebook:resultCreateSource')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
