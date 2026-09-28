/**
 * A LARGE artifact edit, previewed before it is applied.
 *
 * The model never decides whether its own edit is large — the application
 * computes it (`assessEditSize` in `lib/artifacts/editOps.ts`) from the patch
 * and the document it lands on, and `edit_artifact` returns the proposal with
 * `notApplied` instead of writing. This card is the user's half: apply it, or
 * dismiss it.
 *
 * Applying re-reads the artifact and REQUIRES the base revision to be unchanged
 * — a preview is a proposal against a document state, and applying it to a
 * document somebody has since edited would silently undo that edit.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, FileEdit, Loader2, X } from 'lucide-react';
import { Button } from '../ui/button';
import { useToast } from '../ui/toast';
import { appError } from '../../store/useLogStore';
import { artifactService, type SourceManifestEntry } from '../../lib/artifacts/service';
import { applyArtifactPatch, type ArtifactEditOp } from '../../lib/artifacts/editOps';
import { stampVisualEvidence, type RecordedVisualEvidence } from '../../lib/artifacts/visualEvidence';
import type { ArtifactBlock } from '../../lib/artifacts/blocks';
import { blockMutationForProjectId } from '../../lib/projectAuthority';
import { VerifiedConfirmations } from '../ai/VerifiedConfirmations';

export interface ArtifactEditPreviewData {
  artifactId: string;
  artifactTitle: string;
  baseRevisionId: string;
  summary: string;
  reason: string;
  counts: {
    inserted: number;
    replaced: number;
    deleted: number;
    moved: number;
    linked: number;
    totalBlocksAfter: number;
  };
  ops: ArtifactEditOp[];
  /**
   * The provenance the revision WOULD record, computed by the executor at
   * preview time from the same structured inputs the direct edit path uses
   * (`manifestFor`) — 3.76.1. The card must forward it at apply: without it,
   * `artifact_update` carries only the CURRENT revision's manifest forward, so
   * sources this edit adds (an attachment read in the turn, an entity link the
   * patch introduces) were never recorded. Absent on previews persisted before
   * 3.76.1; those keep the carry-forward behaviour.
   */
  sourceManifest?: SourceManifestEntry[];
}

export function ArtifactEditPreview({ preview }: { preview: ArtifactEditPreviewData }) {
  const { t } = useTranslation(['common', 'notebook']);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ tool: string; text: string; at: number } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;
  if (done) {
    return <VerifiedConfirmations confirmations={[done]} />;
  }

  const apply = async () => {
    setBusy(true);
    try {
      const doc = await artifactService.getDocument(preview.artifactId);
      if (!doc) {
        toast.error(t('artifactPreviewStale'), t('artifactPreviewGone'));
        setDismissed(true);
        return;
      }
      if (doc.detail.revision.id !== preview.baseRevisionId) {
        // The document moved under the proposal. Refusing is the only safe
        // answer: applying would silently discard whatever changed.
        toast.error(t('artifactPreviewStale'), t('artifactPreviewStaleHint'));
        setDismissed(true);
        return;
      }
      // Authority is revalidated AT WRITE TIME. The proposal was computed while
      // the project was active; if it has since been frozen or closed, applying
      // Atlas's proposal is exactly the write that lifecycle refuses — the rule
      // `actionProposals.revalidateProposal` applies to Mission proposals.
      const lifecycle = await blockMutationForProjectId(doc.detail.summary.projectId);
      if (lifecycle) {
        toast.error(t('artifactPreviewFailed'), lifecycle.content);
        setDismissed(true);
        return;
      }
      const applied = applyArtifactPatch(doc.document, { ops: preview.ops, summary: preview.summary });
      if (!applied.ok) {
        toast.error(t('artifactPreviewFailed'), applied.error);
        setDismissed(true);
        return;
      }
      // 3.79.0 — image evidence is stamped at WRITE time, by the application:
      // the same rule the executor applies when Atlas edits directly. A block
      // that already existed keeps its recorded evidence identity (guarded
      // against re-pointing and against drift, 3.79.1); a newly inserted image
      // gets its hash/format/dimensions from the resolver.
      const recordedVisuals = new Map<string, RecordedVisualEvidence>(
        doc.document.blocks
          .filter((b): b is Extract<ArtifactBlock, { type: 'visual_evidence' }> => b.type === 'visual_evidence')
          .map((b) => [
            b.id,
            { sourceId: b.sourceId, ...(b.contentSha256 ? { contentSha256: b.contentSha256 } : {}) },
          ])
      );
      const stamped = await stampVisualEvidence(
        applied.blocks,
        doc.detail.summary.projectId,
        recordedVisuals
      );
      if (!stamped.ok) {
        toast.error(t('artifactPreviewFailed'), stamped.message);
        setDismissed(true);
        return;
      }
      const revised = await artifactService.revise({
        id: preview.artifactId,
        blocks: stamped.blocks,
        title: applied.title,
        changeSummary: preview.summary || applied.changeSummary,
        // The provenance computed for this proposal (see the interface doc).
        // Forwarded only when present, so a preview persisted before 3.76.1
        // keeps the previous carry-forward behaviour instead of writing [].
        ...(Array.isArray(preview.sourceManifest) ? { sourceManifest: preview.sourceManifest } : {}),
        // Atlas's proposal, approved by the user.
        createdBy: 'atlas',
        // Compare-and-swap: typing that lands between this read and the write
        // (the editor's autosave) is never replaced by the proposal.
        baseRevisionId: doc.detail.revision.id,
      });
      setDone({
        tool: 'edit_artifact',
        text: `✓ ${t('artifactUpdated')} — ${t('notebook:artifactRevision')} ${revised.summary.currentRevisionNumber}`,
        at: Date.now(),
      });
      toast.success(t('artifactPreviewApplied'), `${t('notebook:artifactRevision')} ${revised.summary.currentRevisionNumber}`);
    } catch (error) {
      appError('[Artifact] Preview apply failed', String(error));
      toast.error(t('artifactPreviewFailed'), error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const counts = preview.counts;
  return (
    <div
      className="mt-3 rounded-lg border border-primary/40 bg-primary/5 p-3 space-y-2"
      data-testid="artifact-edit-preview"
      data-artifact-id={preview.artifactId}
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        <FileEdit className="h-4 w-4 text-primary" />
        {t('artifactPreviewTitle')} — {preview.artifactTitle}
      </div>
      <p className="text-xs text-muted-foreground">{preview.summary}</p>
      <ul className="text-xs space-y-0.5">
        {counts.inserted > 0 && <li>+ {counts.inserted} {t('artifactPreviewAdded')}</li>}
        {counts.replaced > 0 && <li>~ {counts.replaced} {t('artifactPreviewReplaced')}</li>}
        {counts.deleted > 0 && <li>- {counts.deleted} {t('artifactPreviewDeleted')}</li>}
        {counts.moved > 0 && <li>→ {counts.moved} {t('artifactPreviewMoved')}</li>}
        {counts.linked > 0 && <li>⇢ {counts.linked} {t('artifactPreviewLinked')}</li>}
      </ul>
      <p className="text-[11px] text-muted-foreground">{t('artifactPreviewWhy')}: {preview.reason}</p>
      <div className="flex items-center gap-2">
        <Button size="sm" className="h-7" onClick={apply} disabled={busy} data-testid="artifact-preview-apply">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 mr-1" />}
          {t('artifactPreviewApply')}
        </Button>
        <Button variant="ghost" size="sm" className="h-7" onClick={() => setDismissed(true)} data-testid="artifact-preview-dismiss">
          <X className="h-3.5 w-3.5 mr-1" />
          {t('artifactPreviewDismiss')}
        </Button>
      </div>
    </div>
  );
}

export default ArtifactEditPreview;
