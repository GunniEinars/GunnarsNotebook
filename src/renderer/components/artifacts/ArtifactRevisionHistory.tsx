/**
 * Revision history: every coherent edit, readable, restorable.
 *
 * Restore APPENDS a revision reproducing the older one — it never rewinds the
 * pointer. The UI says so, because "Restore" that silently deleted the work
 * after it would be the most destructive button in the application.
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History, Loader2, RotateCcw } from 'lucide-react';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { useToast } from '../ui/toast';
import { formatDateTime } from '../../lib/dateFormat';
import { artifactService, type ArtifactRevision } from '../../lib/artifacts/service';
import { blocksToPlainText } from '../../lib/artifacts/blocks';
import type { ArtifactBlock } from '../../lib/artifacts/blocks';

export function ArtifactRevisionHistory({
  artifactId,
  currentRevisionNumber,
  onRestored,
  onBeforeRestore,
}: {
  artifactId: string;
  currentRevisionNumber: number;
  onRestored: () => Promise<void> | void;
  /** Store the editor's pending typing first, so a restore never races it. */
  onBeforeRestore?: () => Promise<boolean> | boolean | void;
}) {
  const { t } = useTranslation(['notebook']);
  const toast = useToast();
  const [revisions, setRevisions] = useState<ArtifactRevision[]>([]);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<ArtifactRevision | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setRevisions(await artifactService.listRevisions(artifactId));
    } catch (error) {
      // A failed read is a failure, never "no earlier revisions".
      setRevisions([]);
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, [artifactId]);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = useCallback(
    async (revision: ArtifactRevision) => {
      setRestoring(true);
      try {
        await onBeforeRestore?.();
        await artifactService.restoreRevision(artifactId, revision.id, 'user');
        toast.success(t('notebook:artifactRestored'), `${t('notebook:artifactRevision')} ${revision.revisionNumber}`);
        setPreview(null);
        await load();
        await onRestored();
      } catch (error) {
        toast.error(t('notebook:artifactRestoreFailed'), error instanceof Error ? error.message : String(error));
      } finally {
        setRestoring(false);
      }
    },
    [artifactId, load, onBeforeRestore, onRestored, t, toast]
  );

  return (
    <div className="space-y-2" data-testid="artifact-revision-history">
      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
        <History className="h-3 w-3" /> {t('notebook:artifactHistory')}
      </div>
      {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      {loadError && (
        <p className="text-xs text-destructive" data-testid="artifact-history-error">
          {t('notebook:artifactHistoryLoadFailed')}: {loadError}
        </p>
      )}
      {!loading && !loadError && revisions.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('notebook:artifactNoHistory')}</p>
      )}
      {revisions.map((revision) => (
        <div
          key={revision.id}
          className="rounded border p-2 text-xs space-y-1"
          data-testid="artifact-revision-row"
          data-revision-number={revision.revisionNumber}
        >
          <div className="flex items-center gap-2">
            <Badge variant={revision.revisionNumber === currentRevisionNumber ? 'default' : 'outline'}>
              {t('notebook:artifactRevision')} {revision.revisionNumber}
            </Badge>
            {revision.revisionNumber === currentRevisionNumber && (
              <span className="text-[10px] text-muted-foreground">{t('notebook:artifactCurrent')}</span>
            )}
            <span className="ml-auto text-[10px] text-muted-foreground">{formatDateTime(revision.createdAt)}</span>
          </div>
          <p className="text-muted-foreground">{revision.changeSummary || '—'}</p>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="h-6 text-[11px] px-2"
              onClick={() => setPreview(preview?.id === revision.id ? null : revision)}
            >
              {preview?.id === revision.id ? t('notebook:artifactHide') : t('notebook:artifactView')}
            </Button>
            {revision.revisionNumber !== currentRevisionNumber && (
              <Button
                variant="outline"
                size="sm"
                className="h-6 text-[11px] px-2"
                disabled={restoring}
                onClick={() => restore(revision)}
                data-testid="artifact-revision-restore"
              >
                <RotateCcw className="h-3 w-3 mr-1" />
                {t('notebook:artifactRestore')}
              </Button>
            )}
          </div>
          {preview?.id === revision.id && (
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 text-[11px]">
              {blocksToPlainText((revision.blocks as unknown as ArtifactBlock[]) ?? [])}
            </pre>
          )}
        </div>
      ))}
      <p className="text-[11px] text-muted-foreground pt-1">{t('notebook:artifactRestoreHint')}</p>
    </div>
  );
}

export default ArtifactRevisionHistory;
