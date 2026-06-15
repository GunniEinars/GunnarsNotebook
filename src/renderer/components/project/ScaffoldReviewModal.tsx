/**
 * ScaffoldReviewModal — Full review UI for scaffold extraction results.
 *
 * Features:
 * - Tree view grouped by phase
 * - Checkboxes for approve/reject per item and per phase
 * - Confidence indicator (⚠️ for items below threshold)
 * - Dependency lines (expandable)
 * - Source attribution
 * - Date conflicts highlighted in red
 * - Bulk actions: "Approve all above 0.8 confidence", "Reject all below 0.5"
 * - "Refine with AI" loop
 * - Apply / Discard buttons
 * - Pagination for large extractions (50 items per page)
 * - Batch apply in chunks of 25 for large projects
 */

import { useState, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Check, X, AlertTriangle, Loader2, Sparkles, ChevronLeft, ChevronRight } from 'lucide-react';
import { ScaffoldPhaseTree, getItemId } from './ScaffoldPhaseTree';
import {
  applyScaffoldItems,
  refineScaffoldSession,
  discardSession,
  type ScaffoldSession,
  type ApplyResult,
} from '../../lib/scaffoldSessionService';
import type { ScaffoldItemExtended } from '../../lib/multiDocSynthesisService';
import { toast } from '../ui/toast';

interface ScaffoldReviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: ScaffoldSession | null;
  projectName: string;
  onApplied?: () => void;
  /** Override the "X documents processed" subtitle — used for kickoff wizard sessions */
  sourceLabel?: string;
}

const CONFIDENCE_THRESHOLD = 0.7;
const PAGE_SIZE = 50;
const BATCH_APPLY_SIZE = 25;

export function ScaffoldReviewModal({
  open,
  onOpenChange,
  session,
  projectName,
  onApplied,
  sourceLabel,
}: ScaffoldReviewModalProps) {
  const synthesis = useMemo(() => {
    if (!session?.synthesisResult?.synthesis) return null;
    return session.synthesisResult.synthesis;
  }, [session]);

  // Selection state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (!synthesis) return new Set();
    // Default: select all items above confidence threshold
    const ids = new Set<string>();
    for (const item of synthesis.allItems) {
      if (item.confidence >= CONFIDENCE_THRESHOLD) {
        ids.add(getItemId(item));
      }
    }
    return ids;
  });

  const [refineInput, setRefineInput] = useState('');
  const [isRefining, setIsRefining] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [applyResult, setApplyResult] = useState<ApplyResult | null>(null);
  const [currentPage, setCurrentPage] = useState(0);
  const [applyProgress, setApplyProgress] = useState('');

  // Derived stats
  const totalItems = synthesis?.allItems.length || 0;
  const selectedCount = selectedIds.size;
  const lowConfidenceCount = synthesis?.allItems.filter(
    (i: ScaffoldItemExtended) => i.confidence < CONFIDENCE_THRESHOLD
  ).length || 0;

  // Get selected items
  const selectedItems = useMemo(() => {
    if (!synthesis) return [];
    return synthesis.allItems.filter((item: ScaffoldItemExtended) => selectedIds.has(getItemId(item)));
  }, [synthesis, selectedIds]);

  // Pagination: split items into pages for large extractions
  const needsPagination = totalItems > PAGE_SIZE;
  const totalPages = Math.ceil(totalItems / PAGE_SIZE);
  const paginatedPhases = useMemo(() => {
    if (!synthesis || !needsPagination) return synthesis?.phases || [];
    // Flatten all items, slice by page, then re-group into phases
    const startIdx = currentPage * PAGE_SIZE;
    const endIdx = startIdx + PAGE_SIZE;
    const pageItemIds = new Set(
      synthesis.allItems.slice(startIdx, endIdx).map(getItemId)
    );
    return synthesis.phases.map((phase) => ({
      ...phase,
      tasks: phase.tasks.filter((t) => pageItemIds.has(getItemId(t))),
      milestones: phase.milestones.filter((m) => pageItemIds.has(getItemId(m))),
    })).filter((p) => p.tasks.length > 0 || p.milestones.length > 0);
  }, [synthesis, needsPagination, currentPage]);

  const paginatedUnassigned = useMemo(() => {
    if (!synthesis || !needsPagination) return synthesis?.unassignedItems || [];
    const startIdx = currentPage * PAGE_SIZE;
    const endIdx = startIdx + PAGE_SIZE;
    const pageItemIds = new Set(
      synthesis.allItems.slice(startIdx, endIdx).map(getItemId)
    );
    return synthesis.unassignedItems.filter((item) => pageItemIds.has(getItemId(item)));
  }, [synthesis, needsPagination, currentPage]);

  // Bulk actions
  const approveAllAbove = (threshold: number) => {
    if (!synthesis) return;
    const newSet = new Set(selectedIds);
    for (const item of synthesis.allItems) {
      if (item.confidence >= threshold) {
        newSet.add(getItemId(item));
      }
    }
    setSelectedIds(newSet);
  };

  const rejectAllBelow = (threshold: number) => {
    if (!synthesis) return;
    const newSet = new Set(selectedIds);
    for (const item of synthesis.allItems) {
      if (item.confidence < threshold) {
        newSet.delete(getItemId(item));
      }
    }
    setSelectedIds(newSet);
  };

  const selectAll = () => {
    if (!synthesis) return;
    setSelectedIds(new Set(synthesis.allItems.map(getItemId)));
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  // Apply with batch processing for large projects
  const handleApply = async () => {
    if (!session) return;
    setIsApplying(true);
    setApplyProgress('');
    try {
      // For large selections, apply in batches
      if (selectedItems.length > BATCH_APPLY_SIZE) {
        const total = selectedItems.length;
        let applied = 0;
        let finalResult: ApplyResult | null = null;

        for (let i = 0; i < total; i += BATCH_APPLY_SIZE) {
          const batch = selectedItems.slice(i, i + BATCH_APPLY_SIZE);
          setApplyProgress(`Applying batch ${Math.floor(i / BATCH_APPLY_SIZE) + 1}/${Math.ceil(total / BATCH_APPLY_SIZE)}…`);
          const result = await applyScaffoldItems(session, batch, (msg) => {
            console.log('[ScaffoldReview:Batch]', msg);
          });
          applied += batch.length;
          // Accumulate results
          if (!finalResult) {
            finalResult = result;
          } else {
            finalResult = {
              taskIds: [...finalResult.taskIds, ...result.taskIds],
              eventIds: [...finalResult.eventIds, ...result.eventIds],
              noteIds: [...finalResult.noteIds, ...result.noteIds],
              dependencyCount: finalResult.dependencyCount + result.dependencyCount,
              skippedCount: finalResult.skippedCount + result.skippedCount,
              errorCount: finalResult.errorCount + result.errorCount,
            };
          }
        }
        setApplyResult(finalResult);
        if (finalResult) {
          toast.success(
            `Applied ${finalResult.taskIds.length} tasks, ${finalResult.eventIds.length} events, ${finalResult.noteIds.length} notes with ${finalResult.dependencyCount} dependencies`
          );
        }
      } else {
        const result = await applyScaffoldItems(session, selectedItems, (msg) => {
          console.log('[ScaffoldReview]', msg);
        });
        setApplyResult(result);
        toast.success(
          `Applied ${result.taskIds.length} tasks, ${result.eventIds.length} events, ${result.noteIds.length} notes with ${result.dependencyCount} dependencies`
        );
      }

      onApplied?.();
      // Close modal after a short delay
      setTimeout(() => onOpenChange(false), 1500);
    } catch (err) {
      toast.error(`Failed to apply scaffold items: ${err}`);
    } finally {
      setIsApplying(false);
      setApplyProgress('');
    }
  };

  // Discard
  const handleDiscard = async () => {
    if (!session) return;
    try {
      await discardSession(session.id);
      toast.info('Scaffold session discarded');
      onOpenChange(false);
    } catch (err) {
      toast.error(`Failed to discard session: ${err}`);
    }
  };

  // Refine with AI
  const handleRefine = async () => {
    if (!session || !refineInput.trim()) return;
    setIsRefining(true);
    try {
      const newItems = await refineScaffoldSession(
        session,
        refineInput.trim(),
        (msg) => console.log('[ScaffoldReview:Refine]', msg)
      );

      // Add new items to selection (auto-select if high confidence)
      const newSet = new Set(selectedIds);
      for (const item of newItems) {
        if (item.confidence >= CONFIDENCE_THRESHOLD) {
          newSet.add(getItemId(item));
        }
      }
      setSelectedIds(newSet);

      // Merge new items into the session's synthesis result
      if (session.synthesisResult?.synthesis) {
        session.synthesisResult.synthesis.allItems = [
          ...session.synthesisResult.synthesis.allItems,
          ...newItems,
        ];
        // Re-distribute into phases
        for (const item of newItems) {
          const phaseName = item.parentPhase || 'Unassigned';
            const phase = session.synthesisResult.synthesis.phases.find(
              (p: { name: string }) => p.name === phaseName
            );
          if (phase) {
            if (item.type === 'task') phase.tasks.push(item);
            else if (item.type === 'event') phase.milestones.push(item);
            else phase.tasks.push(item); // risk/rfi/submittal go into tasks array for display
          } else {
            session.synthesisResult.synthesis.unassignedItems.push(item);
          }
        }
      }

      toast.success(`Refinement added ${newItems.length} items`);
      setRefineInput('');
    } catch (err) {
      toast.error(`Refinement failed: ${err}`);
    } finally {
      setIsRefining(false);
    }
  };

  // Session exists but synthesis is missing or empty — show error state
  if (session && (!synthesis || synthesis.allItems.length === 0)) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Scaffold Result: {projectName}</DialogTitle>
            <DialogDescription>The extraction completed but produced no items.</DialogDescription>
          </DialogHeader>
          <div className="py-4 space-y-3 text-sm text-muted-foreground">
            {session.error ? (
              <p className="text-red-400 bg-red-900/20 rounded p-3">{session.error}</p>
            ) : (
              <>
                <p>Possible reasons:</p>
                <ul className="list-disc list-inside space-y-1 ml-2">
                  <li>Documents haven&apos;t been fully ingested yet (check the Notebook page)</li>
                  <li>Documents don&apos;t contain structured project information</li>
                  <li>Cloud AI (OpenRouter) isn&apos;t configured — check Settings → AI & Models</li>
                </ul>
                <p>Try ingesting your documents first, then scaffold again.</p>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (!session || !synthesis) {
    return null;
  }

  const docCount = new Set(synthesis.allItems.map((i: ScaffoldItemExtended) => i.sourceDocName)).size;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col p-0">
        {/* Header */}
        <DialogHeader className="px-6 pt-6 pb-2 space-y-1">
          <DialogTitle className="text-lg font-semibold">
            Scaffold Review: {projectName}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {sourceLabel
              ? sourceLabel
              : `${docCount} document${docCount !== 1 ? 's' : ''} processed · ${totalItems} items extracted · ${synthesis.phases.length} phases${session.templateId ? ` · Template: ${session.templateId}` : ''}`}
          </DialogDescription>

          {/* Stats bar */}
          <div className="flex items-center gap-4 pt-1">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">Selected:</span>
              <span className="font-medium">{selectedCount}/{totalItems}</span>
            </div>
            {lowConfidenceCount > 0 && (
              <div className="flex items-center gap-1 text-xs text-yellow-600">
                <AlertTriangle className="h-3 w-3" />
                {lowConfidenceCount} low confidence
              </div>
            )}
            {synthesis.conflictingDates.length > 0 && (
              <div className="flex items-center gap-1 text-xs text-red-500">
                <AlertTriangle className="h-3 w-3" />
                {synthesis.conflictingDates.length} date conflict{synthesis.conflictingDates.length !== 1 ? 's' : ''}
              </div>
            )}
            {synthesis.unifiedStakeholders.length > 0 && (
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                👥 {synthesis.unifiedStakeholders.length} stakeholder{synthesis.unifiedStakeholders.length !== 1 ? 's' : ''}
              </div>
            )}
          </div>

          {/* Date conflicts */}
          {synthesis.conflictingDates.length > 0 && (
            <div className="mt-2 p-2 bg-red-50 dark:bg-red-900/20 rounded text-xs space-y-1">
                {synthesis.conflictingDates.map((conflict: { date1: string; date2: string; context: string }, i: number) => (
                  <div key={i} className="text-red-600 dark:text-red-400">
                    ⚠️ Date conflict: {conflict.date1} vs {conflict.date2} — {conflict.context}
                  </div>
              ))}
            </div>
          )}
        </DialogHeader>

        {/* Bulk actions */}
        <div className="px-6 py-2 border-b flex items-center gap-2 text-xs">
          <Button variant="ghost" size="sm" onClick={selectAll} className="h-7 text-xs">
            Select All
          </Button>
          <Button variant="ghost" size="sm" onClick={deselectAll} className="h-7 text-xs">
            Deselect All
          </Button>
          <span className="text-muted-foreground mx-1">|</span>
          <Button variant="ghost" size="sm" onClick={() => approveAllAbove(0.8)} className="h-7 text-xs">
            Approve High Confidence (≥80%)
          </Button>
          <Button variant="ghost" size="sm" onClick={() => rejectAllBelow(0.5)} className="h-7 text-xs">
            Reject Low Confidence (&lt;50%)
          </Button>
        </div>

        {/* Phase tree (paginated for large extractions) */}
        <div className="flex-1 overflow-y-auto px-6 py-3">
          <ScaffoldPhaseTree
            phases={needsPagination ? paginatedPhases : synthesis.phases}
            unassignedItems={needsPagination ? paginatedUnassigned : synthesis.unassignedItems}
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
          />
        </div>

        {/* Pagination controls */}
        {needsPagination && (
          <div className="px-6 py-2 border-t flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              Page {currentPage + 1} of {totalPages} · Showing {currentPage * PAGE_SIZE + 1}–{Math.min((currentPage + 1) * PAGE_SIZE, totalItems)} of {totalItems}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                disabled={currentPage === 0}
                className="h-7 w-7 p-0"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage((p) => Math.min(totalPages - 1, p + 1))}
                disabled={currentPage >= totalPages - 1}
                className="h-7 w-7 p-0"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}

        {/* Refine with AI */}
        <div className="px-6 py-3 border-t">
          <div className="flex items-center gap-2">
            <Input
              placeholder="Refine with AI — e.g., 'Add commissioning tasks' or 'Move environmental assessment to Procurement'"
              value={refineInput}
              onChange={(e) => setRefineInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && refineInput.trim()) {
                  e.preventDefault();
                  handleRefine();
                }
              }}
              className="text-sm"
              disabled={isRefining}
            />
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefine}
              disabled={isRefining || !refineInput.trim()}
              className="shrink-0"
            >
              {isRefining ? (
                <Loader2 className="h-4 w-4 animate-spin mr-1" />
              ) : (
                <Sparkles className="h-4 w-4 mr-1" />
              )}
              Refine
            </Button>
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="px-6 py-4 border-t flex items-center justify-between">
          <Button
            variant="ghost"
            onClick={handleDiscard}
            className="text-muted-foreground"
          >
            <X className="h-4 w-4 mr-1" />
            Discard All
          </Button>

          <div className="flex items-center gap-3">
            {applyResult && (
              <span className="text-xs text-green-600">
                ✓ Applied {applyResult.taskIds.length} tasks, {applyResult.dependencyCount} dependencies
              </span>
            )}

            <Button
              onClick={handleApply}
              disabled={isApplying || selectedCount === 0}
            >
              {isApplying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-1" />
                  {applyProgress || 'Applying…'}
                </>
              ) : (
                <>
                  <Check className="h-4 w-4 mr-1" />
                  Apply Selected ({selectedCount})
                </>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
