/**
 * Stage 2 — the one visible affordance for deterministic deixis.
 *
 * Shows what Atlas will treat "this / þetta" as meaning, resolved from the row
 * the user has open or selected on the page they are actually on. It is a
 * READ-ONLY display of `atlasRuntime/turnContext.ts`'s decision — it grants no
 * authority and issues no IPC.
 *
 * Deliberately mounted on a register page and filtered to that page's OWN kinds,
 * so a row left current on another page can never be shown (or acted on) here as
 * if it were this page's. Absent when nothing is grounded: a badge on everything
 * says nothing.
 */

import { useTranslation } from 'react-i18next';
import { Target } from 'lucide-react';
import { useAtlasContextStore } from '../../store/useAtlasContextStore';
import {
  scopeTurnContext,
  groundedObjects,
  type TurnEntityKind,
} from '../../lib/atlasRuntime/turnContext';

/** Register display words. Acronyms/proper names are intentionally untranslated. */
const KIND_LABEL: Record<TurnEntityKind, string> = {
  task: 'Task',
  rfi: 'RFI',
  risk: 'Risk',
  decision: 'Decision',
  artifact: 'Work Product',
  changeOrder: 'Change Order',
  deliverable: 'Deliverable',
  submittal: 'Submittal',
  transmittal: 'Transmittal',
  procurement: 'Procurement',
  coordination: 'Coordination',
  note: 'Note',
  communication: 'Email',
  document: 'Document',
  image: 'Image',
};

export function AtlasCurrentTargetChip({
  projectId,
  kinds,
}: {
  projectId?: string;
  /** The kinds this surface owns; anything else is ignored. */
  kinds: readonly TurnEntityKind[];
}) {
  const { t } = useTranslation('ai');
  const currentObjects = useAtlasContextStore((s) => s.currentObjects);
  const selectedObjects = useAtlasContextStore((s) => s.selectedObjects);
  const surfaceProjectId = useAtlasContextStore((s) => s.surfaceProjectId);
  // The runtime scopes to the route project, or the row's own project on a
  // standalone register route — the chip must use the SAME scope, so it never
  // announces a target the executor would filter out.
  const context = scopeTurnContext(
    { currentObjects, selectedObjects, selectedEvidence: [] },
    projectId ?? surfaceProjectId ?? undefined
  );
  const objects = groundedObjects(context).filter((o) => kinds.includes(o.kind));
  if (objects.length === 0) return null;

  const primary = objects[0];
  const label = primary.title?.trim() || KIND_LABEL[primary.kind];
  return (
    <div
      className="flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs text-muted-foreground"
      role="status"
      title={t('ai:currentTargetTooltip')}
    >
      <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate max-w-[28rem]">{t('ai:currentTarget', { label })}</span>
      {objects.length > 1 && <span className="shrink-0">+{objects.length - 1}</span>}
    </div>
  );
}
