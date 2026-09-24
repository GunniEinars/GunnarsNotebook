import { useTranslation } from 'react-i18next';
import { Snowflake } from 'lucide-react';

import { Button } from '../ui/button';
import { useProjectVisibilityStore } from '../../store/useProjectVisibilityStore';
import { lifecycleLabelKey, lifecycleOf, type LifecycleCarrier } from '../../lib/projectLifecycle';
import { isParkedProject } from '../../lib/projectVisibility';
import { cn } from '@/shared/utils/cn';

/**
 * The label for a project in a page's project filter.
 *
 * Parked projects stay in the list — picking one explicitly is how a user looks
 * at a frozen project's rows on purpose — but they say what they are, so a
 * choice in the dropdown is never a surprise.
 */
export function useProjectOptionLabel(): (project: LifecycleCarrier & { name: string }) => string {
  const { t } = useTranslation(['project']);
  return (project) => {
    if (!isParkedProject(project)) return project.name;
    const key = lifecycleLabelKey(lifecycleOf(project));
    return key ? `${project.name} · ${t(key)}` : project.name;
  };
}

/**
 * The one line that says a view has set frozen/closed projects aside — and the
 * one switch that brings them back.
 *
 * A filter that hides rows silently reads as data loss ("where did RFI-031
 * go?"), so whenever anything is set aside the view says how much and offers
 * the way back. It renders nothing when there is nothing to say.
 *
 * The switch is APP-WIDE (`useProjectVisibilityStore`): showing parked projects
 * on the RFI log and not on the Tasks page would make two pages disagree about
 * what exists.
 */
export function ParkedProjectsNotice({
  hiddenCount,
  hasParked,
  className,
}: {
  /** Rows this view set aside right now. */
  hiddenCount: number;
  /** Whether any parked project exists — so "showing them" is only said when true. */
  hasParked: boolean;
  className?: string;
}) {
  const { t } = useTranslation(['project']);
  const showParked = useProjectVisibilityStore((s) => s.showParked);
  const setShowParked = useProjectVisibilityStore((s) => s.setShowParked);

  if (!hasParked) return null;
  if (!showParked && hiddenCount === 0) return null;

  const text = showParked
    ? t('project:parkedShownNotice')
    : hiddenCount === 1
      ? t('project:parkedHiddenNoticeOne')
      : t('project:parkedHiddenNoticeOther', { n: hiddenCount });

  return (
    <div
      role="status"
      data-testid="parked-projects-notice"
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-1.5 text-xs text-muted-foreground',
        className,
      )}
    >
      <Snowflake className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{text}</span>
      <Button
        variant="link"
        size="sm"
        className="h-auto p-0 text-xs"
        data-testid="parked-projects-toggle"
        onClick={() => setShowParked(!showParked)}
      >
        {showParked ? t('project:parkedHide') : t('project:parkedShow')}
      </Button>
    </div>
  );
}
