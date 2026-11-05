/**
 * Atlas Project Onboarding — "What should Atlas monitor?" (ATLAS_PM_WORKFLOWS.md,
 * workflow #4).
 *
 * A fresh project has no responsibilities, and the row-level `Monitor` buttons
 * only exist one register row at a time. This card gathers the project's own
 * eligible rows, groups them by explainable facts, and lets the PM hand over the
 * ones they choose — through the SAME creation functions the row buttons use.
 *
 * READ-ONLY UNTIL THE BUTTON. Opening the card, and every checkbox toggle, create
 * nothing: only `Monitor selected` writes, and it reports a per-item outcome
 * (including "already monitored" when another path got there first).
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { BellPlus, Check, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { useToast } from '../ui/toast';
import { appError } from '../../store/useLogStore';
import { DATA_CHANGED_EVENT, emitDataChanged } from '../../lib/toolExecutor';
import { missionRuntimeIsLive, readCommitmentRuntimeSnapshot } from '../../lib/autonomousAgent/commitmentStatus';
import {
  loadMonitoringCandidates,
  monitorSelected,
  type MonitoringCandidate,
  type MonitoringCandidates,
} from '../../lib/onboarding/monitoringCandidates';

interface AtlasMonitoringSetupProps {
  projectId: string;
}

export const AtlasMonitoringSetup: React.FC<AtlasMonitoringSetupProps> = ({ projectId }) => {
  const { t } = useTranslation(['project', 'common']);
  const toast = useToast();

  const [state, setState] = React.useState<MonitoringCandidates | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [applying, setApplying] = React.useState(false);
  /**
   * The per-item outcome is deliberately ORDINARY component state.
   *
   * It used to disappear the instant it rendered, because applying dispatches a
   * data-change refresh and the Brief subtree was remounted by ProjectDetail's
   * loading gate. That was a bug in the PAGE, not here, and it is fixed at the
   * page — so this needs no session-scoped memo and no shared confirmation
   * mechanism. Navigating away and back clears it, which is the correct behaviour
   * for a one-shot confirmation.
   */
  const [outcome, setOutcome] = React.useState<string[] | null>(null);
  /** The read failed — shown as a failure, never as an empty project. */
  const [failed, setFailed] = React.useState(false);

  const keyOf = (c: MonitoringCandidate) => `${c.entityType}:${c.entityId}`;

  const load = React.useCallback(async () => {
    try {
      const next = await loadMonitoringCandidates(projectId);
      setState(next);
      setFailed(false);
      // Keep a selection only for rows still on offer, so a row that became
      // monitored elsewhere cannot be "applied" from a stale checkbox.
      const stillEligible = new Set([...next.recommended, ...next.other].map(keyOf));
      setSelected((prev) => new Set([...prev].filter((k) => stillEligible.has(k))));
    } catch (e) {
      appError('[AtlasMonitoringSetup]', 'Could not read monitoring candidates', { projectId, error: String(e) });
      // A failure must not fall through to a render that assumes candidates
      // exist — nor to the "nothing to monitor" empty state, which would read
      // as a fact about the project rather than a failure to read it.
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  React.useEffect(() => {
    void load();
    const handler = () => void load();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  const toggle = (c: MonitoringCandidate) => {
    const key = keyOf(c);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  /** Scoped to the rows actually on screen — never hidden records. */
  const selectGroup = (group: MonitoringCandidate[], on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const c of group) {
        if (on) next.add(keyOf(c));
        else next.delete(keyOf(c));
      }
      return next;
    });
  };

  const apply = async () => {
    if (!state || selected.size === 0) return;
    setApplying(true);
    setOutcome(null);
    try {
      const chosen = [...state.recommended, ...state.other].filter((c) => selected.has(keyOf(c)));
      const result = await monitorSelected(projectId, chosen);
      // P1-03 — a saved responsibility is not a running one. The SAME truth the
      // Commitments panel and the register badge use decides the toast: the loop
      // must be live AND the project manageable. A Frozen/Closed project defers
      // its Missions, so "Atlas is now monitoring" would be false there even
      // with proactive monitoring switched on.
      const runtime = await readCommitmentRuntimeSnapshot();
      const projectManageable =
        runtime.projectLifecycleKnown && runtime.manageableProjectIds.has(projectId);
      const monitoringLive = missionRuntimeIsLive(runtime) && projectManageable;

      const lines: string[] = [];
      if (result.applied.length > 0) {
        lines.push(
          t(monitoringLive ? 'project:setupApplied' : 'project:setupSaved', {
            n: result.applied.length,
          }),
        );
        lines.push(...result.applied.map((label) => `• ${label}`));
      }
      if (result.skipped.length > 0) {
        lines.push(t('project:setupSkipped', { n: result.skipped.length }));
        lines.push(...result.skipped.map((s) => `• ${s.label}`));
      }
      if (result.failed.length > 0) {
        lines.push(t('project:setupFailed', { n: result.failed.length }));
        // A refused row says WHY, in the application's own words. A bare
        // "failed" line hides the lifecycle state that actually blocked it.
        lines.push(...result.failed.map((f) => `• ${f.label}${f.message ? ` — ${f.message}` : ''}`));
      }
      setOutcome(lines);
      setSelected(new Set());

      if (result.applied.length > 0) {
        // The row badges, Commitments and the Pulse counts all refresh from this
        // one change boundary — no manual reload anywhere.
        emitDataChanged({ type: 'all', action: 'update', id: projectId, projectId });
        if (monitoringLive) {
          toast.success(t('project:setupApplied', { n: result.applied.length }));
        } else {
          toast.info(t('project:setupSaved', { n: result.applied.length }));
        }
      }
      if (result.failed.length > 0 && result.applied.length === 0) {
        toast.error(t('project:setupFailed', { n: result.failed.length }));
      }
      await load();
    } catch (e) {
      appError('[AtlasMonitoringSetup]', 'Applying monitoring failed', { projectId, error: String(e) });
      toast.error(t('project:setupFailed', { n: selected.size }), String(e));
    } finally {
      setApplying(false);
    }
  };

  const renderCandidate = (c: MonitoringCandidate, selectable: boolean) => {
    const key = keyOf(c);
    const isSelected = selected.has(key);
    return (
      <li key={key} className="flex items-start gap-2 text-xs" data-testid="setup-candidate" data-entity-id={c.entityId} data-monitored={c.alreadyMonitored ? 'true' : 'false'}>
        {selectable ? (
          <input
            type="checkbox"
            className="mt-0.5 h-3.5 w-3.5 shrink-0"
            aria-label={c.label}
            checked={isSelected}
            onChange={() => toggle(c)}
            data-testid="setup-candidate-checkbox"
          />
        ) : (
          <span className="mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm bg-muted text-[9px] text-muted-foreground" aria-hidden="true">
            <Check className="h-2.5 w-2.5" />
          </span>
        )}
        <span className="flex-1 min-w-0">
          <span className="font-medium">{c.label}</span>
          {c.facts.length > 0 && <span className="text-muted-foreground"> — {c.facts.join(' · ')}</span>}
        </span>
        <span className="shrink-0 text-[10px] text-muted-foreground">
          {c.alreadyMonitored
            ? t(c.entityType === 'deliverable' ? 'project:setupMonitoringIssuance' : 'project:setupMonitoringResolution')
            : t(c.entityType === 'deliverable' ? 'project:setupTargetIssuance' : 'project:setupTargetResolution')}
        </span>
      </li>
    );
  };

  const nothingToMonitor = !!state
    && state.totals.recommended === 0
    && state.totals.other === 0
    && state.totals.alreadyMonitored === 0;

  return (
    <Card data-testid="atlas-monitoring-setup" id="atlas-monitoring-setup">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <BellPlus className="h-4 w-4 text-primary" />
          {t('project:setupTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading && (
          <p className="text-xs text-muted-foreground">{t('project:setupLoading')}</p>
        )}

        {!loading && failed && (
          <div className="flex items-center justify-between gap-2" data-testid="atlas-monitoring-error">
            <p className="text-xs text-red-300">{t('project:setupLoadFailed')}</p>
            <Button size="sm" variant="outline" onClick={() => void load()} data-testid="atlas-monitoring-retry">
              {t('common:retry')}
            </Button>
          </div>
        )}

        {!loading && !failed && nothingToMonitor && (
          <p className="text-xs text-muted-foreground" data-testid="atlas-monitoring-empty">
            {t('project:setupNothing')}
          </p>
        )}

        {!loading && !failed && !nothingToMonitor && state && (
          <>
            <p className="text-[11px] text-muted-foreground">{t('project:setupHint')}</p>

            {state!.recommended.length > 0 && (
              <div data-testid="setup-recommended">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {t('project:setupRecommended')}
                    <span className="ml-1 font-normal normal-case">
                      {t('project:setupCounts', {
                        shown: state!.recommended.length,
                        total: state!.totals.recommended,
                      })}
                    </span>
                  </p>
                  <button
                    type="button"
                    className="text-[10px] font-medium text-sky-500 hover:text-sky-400"
                    data-testid="setup-select-recommended"
                    onClick={() => selectGroup(state!.recommended, selected.size === 0)}
                  >
                    {selected.size === 0 ? t('common:selectAll') : t('project:setupClearSelection')}
                  </button>
                </div>
                <ul className="space-y-1.5">{state!.recommended.map((c) => renderCandidate(c, true))}</ul>
              </div>
            )}

            {state!.other.length > 0 && (
              <div data-testid="setup-other">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('project:setupOther')}
                  <span className="ml-1 font-normal normal-case">
                    {t('project:setupCounts', {
                      shown: state!.other.length,
                      total: state!.totals.other,
                    })}
                  </span>
                </p>
                <ul className="space-y-1.5">{state!.other.map((c) => renderCandidate(c, true))}</ul>
              </div>
            )}

            {state!.alreadyMonitored.length > 0 && (
              <div data-testid="setup-already">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('project:setupAlready')}
                  <span className="ml-1 font-normal normal-case">
                    {t('project:setupCounts', {
                      shown: state!.alreadyMonitored.length,
                      total: state!.totals.alreadyMonitored,
                    })}
                  </span>
                </p>
                <ul className="space-y-1.5">{state!.alreadyMonitored.map((c) => renderCandidate(c, false))}</ul>
              </div>
            )}

            {state!.truncated && (
              <p className="text-[10px] text-muted-foreground/70">{t('project:setupTruncated')}</p>
            )}

            <div className="flex items-center gap-2 border-t border-border/50 pt-3">
              <Button
                size="sm"
                data-testid="atlas-monitoring-apply"
                disabled={selected.size === 0 || applying}
                onClick={() => void apply()}
              >
                {applying ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                {t('project:setupApply', { n: selected.size })}
              </Button>
              <span className="text-[10px] text-muted-foreground">{t('project:setupReadOnly')}</span>
            </div>
          </>
        )}

        {outcome && (
          <div
            className="whitespace-pre-line rounded-lg border bg-muted/30 px-3 py-2 text-[11px]"
            data-testid="atlas-monitoring-outcome"
          >
            {outcome.join('\n')}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default AtlasMonitoringSetup;
