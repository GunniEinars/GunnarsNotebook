/**
 * The Atlas cell in a register row: either Atlas's monitoring state, or the
 * one-click door that starts it — ATLAS_PM_WORKFLOWS.md.
 *
 * Extracted from `DeliverablesTracker` when RFI Resolution Control needed the
 * same affordance, rather than written a second time: two copies of a control
 * drift, which is why `BulkActionBar` and `registerStatus.ts` are single homes
 * too.
 *
 * Deliberately its OWN cell, never folded into the row's status badge. Mission
 * state ("Needs attention") describes Atlas's responsibility; the domain status
 * describes the record. Presenting one as the other is precisely the confusion
 * `riskStatus.ts` / `rfiStatus.ts` / `taskStatus.ts` exist to prevent.
 *
 * A terminal target (an issued deliverable, an answered/closed/rejected RFI)
 * offers no door: there is no outcome left to own, and a Mission for it would
 * complete or block on the very next evaluation.
 */

import { Bot } from 'lucide-react';
import { Button } from '../ui/button';
import type { MissionMonitoringState } from '../../lib/autonomousAgent/missionMonitoring';

/**
 * State → tone. Kept here so every register renders Atlas the same way; the
 * VOCABULARY (which statuses exist) stays in the Mission registry, and the
 * LABEL text comes from the caller's i18n namespace.
 */
const STATE_CLASS: Record<MissionMonitoringState, string> = {
  monitoring: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  // P1-03 — recorded, but the runtime that evaluates it is not running. It must
  // not look like an active watch.
  saved: 'border-slate-400/40 bg-slate-400/10 text-slate-600 dark:text-slate-300',
  needs_attention: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  completed: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  blocked: 'border-slate-400/40 bg-slate-400/10 text-slate-600 dark:text-slate-300',
};

export interface AtlasMonitoringCellProps {
  state: MissionMonitoringState | null;
  /** Translate a state to the surrounding register's language. */
  stateLabel: (state: MissionMonitoringState) => string;
  monitorLabel: string;
  monitorTitle: string;
  busy: boolean;
  canMonitor: boolean;
  onMonitor: () => void;
  /**
   * Test-id prefix — `deliverable` renders `deliverable-atlas` /
   * `deliverable-monitor`, which the native harness already selects on.
   */
  testIdPrefix: string;
}

export function AtlasMonitoringCell({
  state,
  stateLabel,
  monitorLabel,
  monitorTitle,
  busy,
  canMonitor,
  onMonitor,
  testIdPrefix,
}: AtlasMonitoringCellProps) {
  if (state) {
    return (
      <span
        data-testid={`${testIdPrefix}-atlas`}
        data-atlas-state={state}
        title={stateLabel(state)}
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${STATE_CLASS[state]}`}
      >
        <Bot className="h-3 w-3" />
        {stateLabel(state)}
      </span>
    );
  }
  if (!canMonitor) return <span className="text-muted-foreground">—</span>;
  return (
    <Button
      variant="ghost"
      size="sm"
      data-testid={`${testIdPrefix}-monitor`}
      disabled={busy}
      title={monitorTitle}
      onClick={onMonitor}
    >
      <Bot className="mr-1 h-3.5 w-3.5" />
      {monitorLabel}
    </Button>
  );
}

export default AtlasMonitoringCell;
