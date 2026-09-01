/**
 * ScaffoldPhaseTree — Phase-grouped tree component for scaffold review.
 *
 * Groups scaffold items by phase, displays them as expandable sections
 * with checkboxes for bulk approve/reject per phase.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '../ui/checkbox';
import { Badge } from '../ui/badge';
import { ChevronRight, ChevronDown } from 'lucide-react';
import { ScaffoldItemRow } from './ScaffoldItemRow';
import type { ScaffoldItemExtended, PhaseExtraction } from '../../lib/multiDocSynthesisService';

interface ScaffoldPhaseTreeProps {
  phases: PhaseExtraction[];
  unassignedItems: ScaffoldItemExtended[];
  selectedIds: Set<string>;
  onSelectionChange: (ids: Set<string>) => void;
}

function getItemId(item: ScaffoldItemExtended): string {
  // Use title + type + sourceDocId as a unique key
  return `${item.type}:${item.title}:${item.sourceDocId || 'unknown'}:${item.parentPhase || 'none'}`;
}

export function ScaffoldPhaseTree({
  phases,
  unassignedItems,
  selectedIds,
  onSelectionChange,
}: ScaffoldPhaseTreeProps) {
  const { t } = useTranslation(['project', 'common']);
  const [expandedPhases, setExpandedPhases] = useState<Set<string>>(() => {
    // Expand all phases by default
    const initial = new Set<string>();
    phases.forEach((p) => initial.add(p.name));
    if (unassignedItems.length > 0) initial.add('__unassigned__');
    return initial;
  });

  const togglePhase = (phaseName: string) => {
    setExpandedPhases((prev) => {
      const next = new Set(prev);
      if (next.has(phaseName)) {
        next.delete(phaseName);
      } else {
        next.add(phaseName);
      }
      return next;
    });
  };

  // Compute all item IDs for a phase
  const getPhaseItemIds = (phase: PhaseExtraction): string[] => {
    return [...phase.tasks, ...phase.milestones].map(getItemId);
  };

  const isPhaseAllSelected = (phase: PhaseExtraction): boolean => {
    const ids = getPhaseItemIds(phase);
    return ids.length > 0 && ids.every((id) => selectedIds.has(id));
  };

  const isPhaseSomeSelected = (phase: PhaseExtraction): boolean => {
    const ids = getPhaseItemIds(phase);
    return ids.some((id) => selectedIds.has(id));
  };

  const togglePhaseSelection = (phase: PhaseExtraction) => {
    const ids = getPhaseItemIds(phase);
    const allSelected = isPhaseAllSelected(phase);

    const newSet = new Set(selectedIds);
    if (allSelected) {
      // Deselect all in phase
      ids.forEach((id) => newSet.delete(id));
    } else {
      // Select all in phase
      ids.forEach((id) => newSet.add(id));
    }
    onSelectionChange(newSet);
  };

  const toggleItemSelection = (item: ScaffoldItemExtended, checked: boolean) => {
    const id = getItemId(item);
    const newSet = new Set(selectedIds);
    if (checked) {
      newSet.add(id);
    } else {
      newSet.delete(id);
    }
    onSelectionChange(newSet);
  };

  return (
    <div className="space-y-1">
      {phases.map((phase) => {
        const allItems = [...phase.tasks, ...phase.milestones];
        if (allItems.length === 0) return null;

        const isExpanded = expandedPhases.has(phase.name);
        const allSelected = isPhaseAllSelected(phase);
        const someSelected = isPhaseSomeSelected(phase);

        return (
          <div key={phase.name} className="border rounded-lg overflow-hidden">
            {/* Phase header */}
            <div
              className={`
                flex items-center gap-2 px-3 py-2.5 cursor-pointer
                bg-muted/50 hover:bg-muted/70 transition-colors
              `}
              onClick={() => togglePhase(phase.name)}
            >
              <button className="p-0.5 hover:bg-accent rounded">
                {isExpanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>

              <Checkbox
                checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                onCheckedChange={() => togglePhaseSelection(phase)}
                onClick={(e) => e.stopPropagation()}
              />

              <span className="font-medium">{phase.name}</span>

              <Badge variant="secondary" className="text-xs">
                {allItems.length === 1
                  ? t('project:itemCountOne', { n: allItems.length })
                  : t('project:itemCountOther', { n: allItems.length })}
              </Badge>

              {phase.risks.length > 0 && (
                <Badge variant="outline" className="text-xs text-yellow-600 border-yellow-300">
                  {phase.risks.length === 1
                    ? t('project:riskCountOne', { n: phase.risks.length })
                    : t('project:riskCountOther', { n: phase.risks.length })}
                </Badge>
              )}

              {phase.description && isExpanded && (
                <span className="text-xs text-muted-foreground ml-2 truncate">
                  {phase.description}
                </span>
              )}
            </div>

            {/* Phase items */}
            {isExpanded && (
              <div className="divide-y divide-border/50">
                {allItems.map((item) => (
                  <ScaffoldItemRow
                    key={getItemId(item)}
                    item={item}
                    checked={selectedIds.has(getItemId(item))}
                    onCheckedChange={(checked) => toggleItemSelection(item, checked)}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}

      {/* Unassigned items */}
      {unassignedItems.length > 0 && (
        <div className="border rounded-lg overflow-hidden border-dashed">
          <div
            className="flex items-center gap-2 px-3 py-2.5 cursor-pointer bg-muted/30 hover:bg-muted/50 transition-colors"
            onClick={() => togglePhase('__unassigned__')}
          >
            <button className="p-0.5 hover:bg-accent rounded">
              {expandedPhases.has('__unassigned__') ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>
            <span className="font-medium text-muted-foreground">{t('project:unassignedLabel')}</span>
            <Badge variant="secondary" className="text-xs">
              {unassignedItems.length === 1
                ? t('project:itemCountOne', { n: unassignedItems.length })
                : t('project:itemCountOther', { n: unassignedItems.length })}
            </Badge>
          </div>

          {expandedPhases.has('__unassigned__') && (
            <div className="divide-y divide-border/50">
              {unassignedItems.map((item) => (
                <ScaffoldItemRow
                  key={getItemId(item)}
                  item={item}
                  checked={selectedIds.has(getItemId(item))}
                  onCheckedChange={(checked) => toggleItemSelection(item, checked)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Utility: Get a stable ID for a scaffold item.
 * Exported for use in ScaffoldReviewModal.
 */
export { getItemId };
