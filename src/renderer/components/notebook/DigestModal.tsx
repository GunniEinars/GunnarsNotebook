import { useState, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Progress } from '../ui/progress';
import {
  Loader2,
  CheckCircle2,
  FileText,
  Archive,
  Trash2,
  Brain,
  Square,
  AlertCircle,
  Sparkles,
} from 'lucide-react';
import { digestService } from '../../lib/digestService';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { deleteKnowledgeBaseDocument } from '../../lib/documentDeletion';
import { appWarn } from '../../store/useLogStore';
import type { KnowledgeBaseDocument } from '@/shared/types';
import { formatDate } from '../../lib/dateFormat';
import { documentSizeLabel } from '../../lib/documentSize';

type Step = 'select' | 'generating' | 'review' | 'done';

interface DigestModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kbId: string;
  kbName: string;
  documents: KnowledgeBaseDocument[];
  onComplete: () => void; // triggers doc list refresh in parent
}

const isArchived = (d: KnowledgeBaseDocument) => !!(d.metadata as any)?.isArchived;
const isDigest = (d: KnowledgeBaseDocument) => !!(d.metadata as any)?.isDigest;
const isProjectState = (d: KnowledgeBaseDocument) =>
  !!(d.metadata as any)?.isProjectState || d.type === 'project_state';

export function DigestModal({
  open,
  onOpenChange,
  kbId,
  kbName,
  documents,
  onComplete,
}: DigestModalProps) {
  const { t } = useTranslation(['notebook']);
  const candidateDocs = documents.filter(
    (d) => !isArchived(d) && !isProjectState(d)
  );

  // Digests are opt-in (cross-phase synthesis); regular docs pre-selected
  const defaultSelected = () => new Set(candidateDocs.filter(d => !isDigest(d)).map(d => d.id));

  const defaultTitle = `${kbName} Digest — ${formatDate(Date.now())}`;

  const [step, setStep] = useState<Step>('select');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(defaultSelected);
  const [customTitle, setCustomTitle] = useState<string>('');
  const [progress, setProgress] = useState({ step: '', pct: 0 });
  const [streamedContent, setStreamedContent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [generatedDoc, setGeneratedDoc] = useState<KnowledgeBaseDocument | null>(null);
  const [originalsChoice, setOriginalsChoice] = useState<'keep' | 'archive' | 'delete'>('keep');
  const [archiving, setArchiving] = useState(false);
  const [deleteFailures, setDeleteFailures] = useState<string[]>([]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [viewingDigest, setViewingDigest] = useState(false);
  const originalDeletionFailed = deleteFailures.length > 0;

  const abortRef = useRef<AbortController | null>(null);
  const streamRef = useRef<HTMLPreElement>(null);
  // True when the user has scrolled up; pauses auto-scroll so they can read freely
  const autoScrollPausedRef = useRef(false);

  const handleStreamScroll = () => {
    const el = streamRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    autoScrollPausedRef.current = !atBottom;
  };

  const toggleDoc = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectedIds.size === candidateDocs.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(candidateDocs.map((d) => d.id)));
    }
  };

  const handleGenerate = useCallback(async () => {
    if (selectedIds.size === 0) return;

    setStep('generating');
    setStreamedContent('');
    setError(null);
    autoScrollPausedRef.current = false;
    abortRef.current = new AbortController();

    try {
      const result = await digestService.generateDigest(kbId, Array.from(selectedIds), documents, {
        kbName,
        surface: 'interactive',
        title: customTitle.trim() || undefined,
        onProgress: (stepLabel, pct) => setProgress({ step: stepLabel, pct }),
        onToken: (token) => {
          setStreamedContent((prev) => {
            const next = prev + token;
            // Auto-scroll only if user hasn't manually scrolled up
            requestAnimationFrame(() => {
              if (streamRef.current && !autoScrollPausedRef.current) {
                streamRef.current.scrollTop = streamRef.current.scrollHeight;
              }
            });
            return next;
          });
        },
        signal: abortRef.current.signal,
      });

      setGeneratedDoc(result.document);
      setStep('review');
    } catch (e: any) {
      if (e?.message?.includes('cancel') || e?.message?.includes('Abort')) {
        setStep('select');
      } else {
        setError(e?.message || t('notebook:digestGenerationFailed'));
      }
    }
  }, [kbId, kbName, selectedIds, documents, customTitle]);

  const handleCancel = () => {
    if (step === 'generating') {
      setShowCancelConfirm(true);
    } else {
      handleClose();
    }
  };

  const handleConfirmCancel = () => {
    abortRef.current?.abort();
    setShowCancelConfirm(false);
  };

  const handleFinish = async () => {
    const selectedDocs = candidateDocs.filter((d) => selectedIds.has(d.id));

    if (originalsChoice === 'archive') {
      setArchiving(true);
      try {
        await digestService.archiveDocuments(selectedDocs);
      } finally {
        setArchiving(false);
      }
      setStep('done');
      onComplete();
    } else if (originalsChoice === 'delete') {
      setShowDeleteConfirm(true);
    } else {
      setStep('done');
      onComplete();
    }
  };

  const handleDeleteConfirm = async () => {
    const selectedDocs = candidateDocs.filter((d) => selectedIds.has(d.id));
    setArchiving(true);
    const failures: string[] = [];
    try {
      for (const doc of selectedDocs) {
        try {
          // Full source deletion: durable derived records + the live index.
          const report = await deleteKnowledgeBaseDocument(doc.id);
          if (!report.removed) {
            failures.push(`${doc.name}: already deleted`);
          } else if (report.fileCleanupErrors.length > 0) {
            failures.push(`${doc.name}: ${report.fileCleanupErrors.join('; ')}`);
          }
        } catch (error) {
          failures.push(`${doc.name}: ${String(error)}`);
        }
      }
    } finally {
      setArchiving(false);
    }
    if (failures.length > 0) {
      // Never present a partial cleanup as a completed removal.
      setDeleteFailures(failures);
      appWarn('[Digest]', 'Some original documents were not fully removed', { failures });
    } else {
      setDeleteFailures([]);
    }
    setShowDeleteConfirm(false);
    setStep('done');
    onComplete();
  };

  const handleClose = () => {
    if (step === 'generating') {
      handleCancel();
    }
    // Reset for next open
    setStep('select');
    setStreamedContent('');
    setError(null);
    setGeneratedDoc(null);
    setProgress({ step: '', pct: 0 });
    setSelectedIds(defaultSelected());
    setCustomTitle('');
    setViewingDigest(false);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={handleClose}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col gap-0 p-0 overflow-hidden">
          <DialogHeader className="px-6 pt-6 pb-4 border-b shrink-0">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-primary/10 rounded-lg">
                <Brain className="h-4 w-4 text-primary" />
              </div>
              <div>
                <DialogTitle className="text-base">{t('notebook:digestCreateTitle')}</DialogTitle>
                <DialogDescription className="text-xs mt-0.5">
                  {step === 'select' && t('notebook:digestSelectDescription', { kbName })}
                  {step === 'generating' && t('notebook:digestGeneratingDescription')}
                  {step === 'review' && t('notebook:digestReviewDescription')}
                  {step === 'done' && t('notebook:digestDoneDescription')}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {/* ── STEP: Select ────────────────────────────────────────── */}
          {step === 'select' && (
            <>
              <div className="flex-1 overflow-y-auto px-6 py-4">
                <div className="mb-4">
                  <label
                    htmlFor="digest-title"
                    className="text-xs font-medium text-muted-foreground uppercase tracking-wider block mb-1.5"
                  >
                    {t('notebook:digestNameLabel')}
                  </label>
                  <Input
                    id="digest-title"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder={defaultTitle}
                    maxLength={120}
                    className="h-8 text-xs"
                    aria-label="Digest name (optional)"
                  />
                  <p className="text-[10px] text-muted-foreground mt-1">
                    {t('notebook:digestNameHint')}
                  </p>
                </div>

                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    {t('notebook:digestSourceDocuments', { n: candidateDocs.length })}
                  </span>
                  <button
                    onClick={toggleAll}
                    className="text-[10px] text-primary hover:underline"
                    title={
                      selectedIds.size === candidateDocs.length
                        ? t('notebook:digestDeselectAll')
                        : t('notebook:digestSelectAll')
                    }
                    aria-label={
                      selectedIds.size === candidateDocs.length
                        ? t('notebook:digestDeselectAll')
                        : t('notebook:digestSelectAll')
                    }
                  >
                    {selectedIds.size === candidateDocs.length ? t('notebook:digestDeselectAllShort') : t('notebook:digestSelectAllShort')}
                  </button>
                </div>

                <div className="space-y-1.5">
                  {candidateDocs.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center gap-3 p-2.5 rounded-lg border bg-card/50 hover:bg-muted/30 cursor-pointer transition-colors"
                      onClick={() => toggleDoc(doc.id)}
                    >
                      <input
                        type="checkbox"
                        checked={selectedIds.has(doc.id)}
                        onChange={() => toggleDoc(doc.id)}
                        className="h-3.5 w-3.5 rounded accent-primary shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      />
                      {isDigest(doc)
                        ? <Brain className="h-3.5 w-3.5 text-primary shrink-0" />
                        : <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs font-medium truncate">{doc.name}</p>
                          {isDigest(doc) && (
                            <Badge variant="outline" className="text-[9px] h-3.5 px-1 text-primary border-primary/30 shrink-0">
                              {t('notebook:digestBadge')}
                            </Badge>
                          )}
                        </div>
                        <p className="text-[10px] text-muted-foreground">
                          {documentSizeLabel(doc)}
                          {' · '}
                          {formatDate(doc.createdAt)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {candidateDocs.length === 0 && (
                  <div className="text-center py-8 text-muted-foreground">
                    <FileText className="h-8 w-8 mx-auto mb-2 opacity-30" />
                    <p className="text-xs">No eligible source documents</p>
                  </div>
                )}

                <div className="mt-4 p-3 bg-muted/30 rounded-lg border border-border/50 text-[10px] text-muted-foreground space-y-1">
                  <p>
                    <Sparkles className="h-2.5 w-2.5 inline mr-1 text-primary" />
                    <strong>{selectedIds.size}</strong> document{selectedIds.size !== 1 ? 's' : ''}{' '}
                    selected for synthesis
                  </p>
                  <p>Each document contributes up to 3,000 characters to the analysis.</p>
                  <p>Atlas cites sources for every claim in the digest.</p>
                </div>
              </div>

              <DialogFooter className="px-6 py-4 border-t shrink-0">
                <Button variant="outline" size="sm" onClick={handleClose}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={handleGenerate}
                  disabled={selectedIds.size === 0}
                  className="gap-2"
                >
                  <Brain className="h-3.5 w-3.5" />
                  Generate Digest
                </Button>
              </DialogFooter>
            </>
          )}

          {/* ── STEP: Generating ────────────────────────────────────── */}
          {step === 'generating' && (
            <>
              <div className="flex-1 flex flex-col min-h-0 px-6 py-4 gap-4">
                {/* Progress */}
                <div className="space-y-2 shrink-0">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground flex items-center gap-1.5">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {progress.step || 'Starting...'}
                    </span>
                    <span className="font-medium">{progress.pct}%</span>
                  </div>
                  <Progress value={progress.pct} className="h-1.5" />
                </div>

                {/* Live stream preview */}
                <div className="flex-1 min-h-0 relative">
                  <pre
                    ref={streamRef}
                    onScroll={handleStreamScroll}
                    className="h-full overflow-y-auto text-[11px] leading-relaxed whitespace-pre-wrap font-sans bg-muted/20 rounded-lg border p-3 text-foreground/80"
                  >
                    {streamedContent || (
                      <span className="text-muted-foreground italic">
                        Waiting for AI response...
                      </span>
                    )}
                  </pre>
                </div>

                {error && (
                  <div className="flex items-center gap-2 text-xs text-destructive p-2 bg-destructive/10 rounded-lg shrink-0">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    {error}
                  </div>
                )}
              </div>

              <DialogFooter className="px-6 py-4 border-t shrink-0">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleCancel}
                  className="gap-2 font-medium shadow-sm"
                  title="Stop generation and lose work in progress"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Stop Generating
                </Button>
              </DialogFooter>
            </>
          )}

          {/* ── STEP: Review ────────────────────────────────────────── */}
          {step === 'review' && (
            <>
              <div className="flex-1 flex flex-col min-h-0 px-6 py-4 gap-4">
                {/* Success notice */}
                <div className="flex items-center gap-2 p-2.5 bg-green-50 dark:bg-green-950 border border-green-200 dark:border-green-800 rounded-lg shrink-0 text-xs text-green-700 dark:text-green-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <div>
                    <span className="font-medium">Digest created</span>
                    {generatedDoc && (
                      <span className="text-green-600 dark:text-green-400">
                        {' '}
                        — &ldquo;{generatedDoc.name}&rdquo;
                      </span>
                    )}
                  </div>
                </div>

                {/* Digest preview — scrollable */}
                <div className="flex-1 min-h-0 flex flex-col">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1.5 shrink-0">
                    Preview
                  </p>
                  <pre className="flex-1 min-h-0 overflow-y-auto text-[11px] leading-relaxed whitespace-pre-wrap font-sans bg-muted/20 rounded-lg border p-3 text-foreground/80">
                    {streamedContent}
                  </pre>
                </div>
              </div>

              {/* What to do with originals — sticky footer, visually distinct */}
              <div className="shrink-0 border-t bg-card">
                <div className="px-6 py-4 space-y-3">
                  <p className="text-sm font-semibold">What should happen to the source files?</p>
                  <p className="text-xs text-muted-foreground">
                    Your digest has been created. Choose whether to keep, archive, or delete the
                    original files.
                  </p>
                  <div className="grid grid-cols-3 gap-3">
                    {(
                      [
                        {
                          value: 'keep' as const,
                          label: 'Keep all',
                          desc: 'Originals remain active',
                          icon: <FileText className="h-4 w-4" />,
                          activeClass: 'border-primary bg-primary/10 ring-1 ring-primary/30',
                        },
                        {
                          value: 'archive' as const,
                          label: 'Archive',
                          desc: 'Hidden but recoverable',
                          icon: <Archive className="h-4 w-4" />,
                          activeClass:
                            'border-amber-500 bg-amber-50 ring-1 ring-amber-500/30 dark:bg-amber-950 dark:ring-amber-500/30',
                        },
                        {
                          value: 'delete' as const,
                          label: 'Delete',
                          desc: 'Permanent — cannot undo',
                          icon: <Trash2 className="h-4 w-4" />,
                          activeClass:
                            'border-red-500 bg-red-50 ring-1 ring-red-500/30 dark:bg-red-950 dark:ring-red-500/30',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        onClick={() => setOriginalsChoice(opt.value)}
                        className={`p-3 rounded-lg border-2 text-left transition-all ${
                          originalsChoice === opt.value
                            ? opt.activeClass
                            : 'border-border hover:border-primary/40 bg-background'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 mb-1">
                          {opt.icon}
                          <span className="text-xs font-semibold">{opt.label}</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground">{opt.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <DialogFooter className="px-6 py-4 border-t shrink-0">
                <Button variant="outline" size="sm" onClick={handleClose}>
                  Close
                </Button>
                <Button size="sm" onClick={handleFinish} disabled={archiving} className="gap-2">
                  {archiving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {originalsChoice === 'delete'
                    ? 'Delete originals & finish'
                    : originalsChoice === 'archive'
                      ? 'Archive originals & finish'
                      : 'Finish'}
                </Button>
              </DialogFooter>
            </>
          )}

          {/* ── STEP: Done ──────────────────────────────────────────── */}
          {step === 'done' && !viewingDigest && (
            <>
              <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 py-12">
                <div className="p-4 bg-green-50 dark:bg-green-950 rounded-full border border-green-200 dark:border-green-800">
                  <CheckCircle2 className="h-8 w-8 text-green-600 dark:text-green-400" />
                </div>
                <div className="text-center space-y-1">
                  <h3 className="font-bold text-sm">Digest created</h3>
                  <p className="text-xs text-muted-foreground max-w-xs">
                    Your knowledge base has been compacted. The digest is now active and searchable.
                  </p>
                  {generatedDoc && (
                    <p className="text-[11px] text-foreground/80 font-medium pt-1">
                      &ldquo;{generatedDoc.name}&rdquo;
                    </p>
                  )}
                  {originalsChoice !== 'keep' && (
                    <Badge variant="secondary" className="text-xs mt-1">
                      {originalDeletionFailed
                        ? 'Original cleanup incomplete'
                        : originalsChoice === 'archive'
                          ? 'Originals archived'
                          : 'Originals deleted'}
                    </Badge>
                  )}
                  {originalDeletionFailed && (
                    <p className="text-[11px] text-destructive max-w-xs pt-2">
                      Some originals are no longer searchable but were not fully removed. See the
                      app log for the specific files.
                    </p>
                  )}
                </div>
              </div>
              <DialogFooter className="px-6 py-4 border-t shrink-0">
                {streamedContent && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setViewingDigest(true)}
                    className="gap-2"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    View Digest
                  </Button>
                )}
                <Button size="sm" onClick={handleClose}>
                  Done
                </Button>
              </DialogFooter>
            </>
          )}

          {/* ── STEP: Done — Viewing digest content ─────────────────── */}
          {step === 'done' && viewingDigest && (
            <>
              <div className="flex-1 flex flex-col min-h-0 px-6 py-4 gap-3">
                <div className="flex items-center justify-between shrink-0">
                  <div>
                    <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      Digest Content
                    </p>
                    {generatedDoc && (
                      <p className="text-xs font-semibold text-foreground mt-0.5">
                        {generatedDoc.name}
                      </p>
                    )}
                  </div>
                  <Badge variant="outline" className="text-[10px] shrink-0">
                    {Math.round(streamedContent.length / 1024)}KB
                  </Badge>
                </div>
                <pre className="flex-1 min-h-0 overflow-y-auto text-[11px] leading-relaxed whitespace-pre-wrap font-sans bg-muted/20 rounded-lg border p-3 text-foreground/80">
                  {streamedContent}
                </pre>
              </div>
              <DialogFooter className="px-6 py-4 border-t shrink-0">
                <Button variant="outline" size="sm" onClick={() => setViewingDigest(false)}>
                  Back
                </Button>
                <Button size="sm" onClick={handleClose}>
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={showCancelConfirm}
        onOpenChange={setShowCancelConfirm}
        title="Stop Digest Generation?"
        description="Canceling will lose the digest being generated. This cannot be undone. Are you sure?"
        confirmText="Cancel Generation"
        cancelText="Keep Going"
        variant="destructive"
        onConfirm={handleConfirmCancel}
      />

      <ConfirmDialog
        open={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        title="Delete Original Documents?"
        description={`This will permanently delete ${selectedIds.size} document(s). The digest will remain. This cannot be undone.`}
        confirmText="Delete Originals"
        variant="destructive"
        onConfirm={handleDeleteConfirm}
      />
    </>
  );
}
