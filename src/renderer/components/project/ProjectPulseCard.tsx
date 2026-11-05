/**
 * Project Pulse — the PM-facing surface for the `project_pulse` Skill
 * (ATLAS_PM_WORKFLOWS.md, workflow #3).
 *
 * READ-ONLY. `Run Pulse` calls the ONE `runSkill()` executor and renders what it
 * returns; nothing here writes a register, changes a status or creates a Mission.
 * The snapshot the Skill reviews is built from the project's own rows through the
 * shared status predicates.
 *
 * It runs against THIS project — `projectId` is a prop handed down by the page
 * the PM is already on, never a name resolved from text.
 *
 * Two affordances, one implementation:
 *   - `Run Pulse`  → `runSkill('project_pulse')` right now.
 *   - `Schedule weekly` → the EXISTING `schedule_reminder` write path, with
 *     `action: run_skill`, the existing `weekly` recurrence rule, and the
 *     weekday the PM picks. A weekly pulse therefore runs the identical Skill
 *     through the identical executor — there is no second analysis code path.
 *
 * The narrative (headline/reasons) is the review's own text, exactly as every
 * other Skill's output is. Labels, counts and actions are localized here.
 */

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, ExternalLink, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { useToast } from '../ui/toast';
import { runSkill, PROJECT_PULSE_SKILL_ID } from '../../lib/skills';
import type { ProjectPulseOutput, PulseItem } from '../../lib/skills';
import { ipc } from '../../lib/ipc';
import { toolExecutor } from '../../lib/toolExecutor';
import { createSystemAuthority } from '../../lib/atlasRuntime/mutationAuthority';
import { formatDate, formatDateTime } from '../../lib/dateFormat';
import { loadLatestProjectPulse, saveLatestProjectPulse } from '../../lib/pulseStore';
import { loopIsLive } from '../../lib/autonomousAgent/commitmentStatus';
import { useCommitmentRuntimeSnapshot } from '../../lib/useCommitmentRuntime';

/** Entity type → the project tab that shows that record. The app's existing routes. */
const ENTITY_TAB: Record<string, string> = {
  task: 'tasks',
  rfi: 'rfi',
  deliverable: 'deliverables',
  risk: 'risks',
  event: 'events',
};

/** Sunday..Saturday, matching `routineRecurrence.ts`'s 0=Sunday contract. */
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** The existing recurrence contract's own defaults — not a product rule invented here. */
const WEEKLY_HOUR = 8;
const WEEKLY_MINUTE = 0;

interface ProjectPulseCardProps {
  projectId: string;
}

export const ProjectPulseCard: React.FC<ProjectPulseCardProps> = ({ projectId }) => {
  const { t } = useTranslation(['project', 'common']);
  const toast = useToast();
  const navigate = useNavigate();

  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<ProjectPulseOutput | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const runtime = useCommitmentRuntimeSnapshot();
  // A stored review is a SNAPSHOT. Its responsibility sentence is present tense,
  // so the current runtime decides whether it may still be shown as live.
  const projectManageable =
    runtime.projectLifecycleKnown && runtime.manageableProjectIds.has(projectId);
  const monitoringLiveNow = loopIsLive(runtime) && projectManageable;
  const monitoringPausedNow =
    runtime.monitoringEnabled && runtime.loopState === 'paused' && projectManageable;
  const atlasLineKey =
    result?.atlasMonitoringActive === undefined
      ? 'project:pulseAtlasLineUnknown'
      : !runtime.projectLifecycleKnown
        ? 'project:pulseAtlasLineProjectUnknown'
        : !projectManageable
          ? 'project:pulseAtlasLineParked'
          : monitoringLiveNow
            ? 'project:pulseAtlasLine'
            : monitoringPausedNow
              ? 'project:pulseAtlasLinePaused'
              : 'project:pulseAtlasLineSaved';
  const pulseMonitoringStale =
    result?.atlasMonitoringActive === true && !monitoringLiveNow;

  const [weekday, setWeekday] = React.useState(String(new Date().getDay()));
  const [scheduling, setScheduling] = React.useState(false);
  const [scheduled, setScheduled] = React.useState<{ id: string; fireAt: number } | null>(null);

  // The last successful Pulse survives navigation now: the result is persisted
  // per project and restored on mount, and the Morning Briefing reads the same
  // record for its headline instead of re-running a review per project.
  React.useEffect(() => {
    let cancelled = false;
    void loadLatestProjectPulse(projectId).then((stored) => {
      if (!cancelled && stored?.output) setResult(stored.output);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Is a weekly Pulse already scheduled for this project? A second one would be
  // a duplicate responsibility, exactly like a second Mission on one row.
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = (await ipc.scheduledIntent.list(projectId)) || [];
        const existing = rows.find(
          (r) =>
            r.commitmentKind === 'routine' &&
            r.status !== 'cancelled' &&
            String(r.actionPayload ?? '').includes(PROJECT_PULSE_SKILL_ID),
        );
        if (!cancelled) setScheduled(existing ? { id: existing.id, fireAt: existing.fireAt } : null);
      } catch {
        // No detection is a display gap only — the Schedule button stays available.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const outcome = await runSkill<ProjectPulseOutput>(PROJECT_PULSE_SKILL_ID, {}, {
        projectId,
        source: 'interactive',
        surface: 'interactive',
      });
      if (outcome.ok) {
        setResult(outcome.output);
        // Persist AFTER the result is validated — the store is for a review that
        // actually produced something, never for a failed run.
        void saveLatestProjectPulse(projectId, outcome.output);
      } else {
        // Truthful failure — never a success-shaped Pulse for a review that did
        // not produce a validated result.
        setError(`${t('project:pulseFailed')} ${outcome.detail || outcome.error}`);
      }
    } catch (e) {
      setError(`${t('project:pulseFailed')} ${String(e)}`);
    } finally {
      setRunning(false);
    }
  };

  const scheduleWeekly = async () => {
    setScheduling(true);
    try {
      // The EXISTING write path for a recurring commitment — same validation,
      // same stored payload shape as a Routine created from chat, so the weekly
      // run reaches the same Skill through the same executor.
      const outcome = await toolExecutor.execute(
        {
          name: 'schedule_reminder',
          args: {
            projectId,
            title: t('project:pulseRoutineTitle'),
            detail: t('project:pulseRoutineDetail'),
            action: 'run_skill',
            skillId: PROJECT_PULSE_SKILL_ID,
            lookaheadDays: 7,
            recurrenceType: 'weekly',
            recurrenceWeekday: Number(weekday),
            recurrenceHour: WEEKLY_HOUR,
            recurrenceMinute: WEEKLY_MINUTE,
          },
        },
        {
          sessionId: 'project-pulse-card',
          projectId,
          // v3.79.23 2b-1 — a user-triggered app workflow that persists a
          // recurring commitment. Bounded to `schedule_reminder` and this project.
          mutationAuthority: createSystemAuthority({
            subsystem: 'scaffold',
            projectId,
            tools: ['schedule_reminder'],
          }),
        },
      );
      if (outcome?.metadata?.notApplied) {
        toast.error(t('project:pulseScheduleFailed'), outcome.content);
        return;
      }
      const rows = (await ipc.scheduledIntent.list(projectId)) || [];
      const created = rows
        .filter((r) => r.commitmentKind === 'routine' && String(r.actionPayload ?? '').includes(PROJECT_PULSE_SKILL_ID))
        .sort((a, b) => b.createdAt - a.createdAt)[0];
      setScheduled(created ? { id: created.id, fireAt: created.fireAt } : null);
      toast.success(
        t('project:pulseScheduled'),
        created ? t('project:pulseScheduledDetail', { date: formatDate(created.fireAt) }) : undefined,
      );
    } catch (e) {
      toast.error(t('project:pulseScheduleFailed'), String(e));
    } finally {
      setScheduling(false);
    }
  };

  const openItem = (item: PulseItem) => {
    const tab = ENTITY_TAB[item.entityType];
    if (!tab) return;
    navigate(`/projects/${projectId}?tab=${tab}`);
  };

  // A stored review's item reasons were written while a particular runtime was
  // live. If monitoring is not live NOW, a present-tense "Atlas is monitoring"
  // must not survive into the card; say when it was true instead.
  const reviewTextForDisplay = (text: string): string => {
    if (monitoringLiveNow && result?.atlasMonitoringActive === true) return text;
    return text
      .replace(
        /Atlas is monitoring/gi,
        'Atlas was monitoring when this review was generated',
      )
      .replace(
        /Atlas is actively (tracking|watching)/gi,
        'Atlas was actively $1 when this review was generated',
      );
  };

  const renderItems = (items: PulseItem[], numbered: boolean) => (
    <ul className="space-y-1.5">
      {items.map((item, index) => (
        <li key={`${item.entityType}:${item.entityId}`} className="flex items-start gap-2 text-xs">
          {numbered && <span className="mt-0.5 text-muted-foreground/70 tabular-nums">{index + 1}.</span>}
          {!numbered && <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/50" />}
          <span className="flex-1 min-w-0">
            <span className="font-medium">{item.label}</span>
            {item.reason && (
              <span className="text-muted-foreground"> — {reviewTextForDisplay(item.reason)}</span>
            )}
          </span>
          <button
            type="button"
            onClick={() => openItem(item)}
            className="inline-flex shrink-0 items-center gap-1 text-[10px] font-medium text-sky-500 hover:text-sky-400"
            title={t('project:pulseOpenRecord')}
          >
            <ExternalLink className="h-2.5 w-2.5" />
            {t('common:open')}
          </button>
        </li>
      ))}
    </ul>
  );

  const c = result?.counts;
  const overdueTotal = c ? c.tasks.overdue + c.rfis.overdue + c.deliverables.overdue : 0;
  const riskTotal = c ? c.risks.critical + c.risks.high : 0;

  return (
    <Card data-testid="project-pulse-card">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-sm font-semibold">
          <span className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" />
            {t('project:pulseTitle')}
          </span>
          <span className="flex items-center gap-2">
            {result && (
              <span className="text-[10px] font-normal text-muted-foreground" data-testid="project-pulse-generated-at">
                {t('project:pulseLastUpdated', { date: formatDateTime(result.generatedAt) })}
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              data-testid="project-pulse-run"
              disabled={running}
              onClick={() => void run()}
            >
              {running ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Activity className="mr-1.5 h-3.5 w-3.5" />}
              {running ? t('project:pulseRunning') : t('project:pulseRun')}
            </Button>
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {!result && !running && !error && (
          <p className="text-xs text-muted-foreground">{t('project:pulseHint')}</p>
        )}

        {running && (
          <p className="text-xs text-muted-foreground" data-testid="project-pulse-loading">
            {t('project:pulseRunningHint')}
          </p>
        )}

        {error && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive" data-testid="project-pulse-error">
            {error}
          </div>
        )}

        {result && (
          <div className="space-y-3" data-testid="project-pulse-result">
            <p className="text-xs font-medium leading-relaxed" data-testid="project-pulse-headline">
              {reviewTextForDisplay(result.headline)}
            </p>

            {result.synthesis === 'deterministic' && (
              <p
                data-testid="project-pulse-deterministic"
                data-synthesis={result.synthesis}
                className="rounded-lg border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground"
              >
                {/* The review's own note is more specific than a generic one —
                    it distinguishes "could not be produced this time" from "not
                    available in this mode", which is the difference between a
                    provider failure and an offline install. */}
                {result.synthesisNote || t('project:pulseDeterministicNote')}
              </p>
            )}

            {result.priorities.length > 0 && (
              <div data-testid="project-pulse-priorities">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('project:pulsePriorities')}
                </p>
                {renderItems(result.priorities, true)}
              </div>
            )}

            {result.watchItems.length > 0 && (
              <div data-testid="project-pulse-watch">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('project:pulseWatch')}
                </p>
                {renderItems(result.watchItems, false)}
              </div>
            )}

            {result.progress.length > 0 && (
              <div data-testid="project-pulse-progress">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('project:pulseProgress')}
                </p>
                {renderItems(result.progress, false)}
              </div>
            )}

            {/* The deterministic register summary — always present, so a failed
                written review still leaves the PM with the facts (brief §29). */}
            <div className="rounded-lg border bg-muted/20 px-3 py-2 text-[11px] space-y-0.5" data-testid="project-pulse-counts">
              <p className="font-medium">{t(atlasLineKey, {
                attention: c!.atlas.missionsNeedingAttention,
                monitoring: c!.atlas.missionsMonitoring,
              })}</p>
              {pulseMonitoringStale && (
                <p
                  className="text-[10px] text-amber-600 dark:text-amber-400"
                  data-testid="project-pulse-monitoring-stale"
                >
                  {t('project:pulseMonitoringStale')}
                </p>
              )}
              {/* A project where Atlas owns nothing is the one place the review
                  has an obvious next action. It links to the setup card on this
                  same tab — no routing, and nothing is created by following it. */}
              {c!.atlas.missionsMonitoring === 0 && c!.atlas.missionsNeedingAttention === 0 && (
                <button
                  type="button"
                  data-testid="project-pulse-setup-link"
                  onClick={() => document.getElementById('atlas-monitoring-setup')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-500 hover:text-sky-400"
                >
                  <ExternalLink className="h-2.5 w-2.5" />
                  {t('project:setupOpenFromPulse')}
                </button>
              )}
              {overdueTotal > 0 ? (
                <p className="text-muted-foreground">
                  {t('project:pulseOverdueLine', {
                    tasks: c!.tasks.overdue,
                    rfis: c!.rfis.overdue,
                    deliverables: c!.deliverables.overdue,
                  })}
                </p>
              ) : (
                <p className="text-muted-foreground">{t('project:pulseNothingOverdue')}</p>
              )}
              <p className="text-muted-foreground">
                {t('project:pulseComingUpLine', {
                  tasks: c!.tasks.dueSoon,
                  rfis: c!.rfis.dueSoon,
                  deliverables: c!.deliverables.dueSoon,
                })}
              </p>
              {riskTotal > 0 && (
                <p className="text-muted-foreground">
                  {t('project:pulseRisksLine', { high: c!.risks.high, critical: c!.risks.critical })}
                </p>
              )}
              {c!.atlas.attentionUnresolved > 0 && (
                <p className="text-muted-foreground">
                  {t('project:pulseInboxLine', { count: c!.atlas.attentionUnresolved })}
                </p>
              )}
            </div>

            {result.truncated && (
              <p className="text-[10px] text-muted-foreground/70" data-testid="project-pulse-truncated">
                {t('project:pulseTruncatedNote')}
              </p>
            )}
          </div>
        )}

        <div className="flex items-end gap-2 border-t border-border/50 pt-3">
          {scheduled ? (
            <p className="text-[11px] text-muted-foreground" data-testid="project-pulse-scheduled">
              {t('project:pulseScheduledActive', { date: formatDate(scheduled.fireAt) })}
            </p>
          ) : (
            <>
              <div className="w-40">
                <label className="mb-1 block text-[10px] font-medium text-muted-foreground">
                  {t('project:pulseWeekdayLabel')}
                </label>
                <Select value={weekday} onValueChange={setWeekday}>
                  <SelectTrigger data-testid="project-pulse-weekday" className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAYS.map((d) => (
                      <SelectItem key={d} value={String(d)}>
                        {t(`common:weekday${d}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                variant="outline"
                size="sm"
                data-testid="project-pulse-schedule"
                disabled={scheduling}
                onClick={() => void scheduleWeekly()}
              >
                {scheduling ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                {t('project:pulseSchedule', { time: `${WEEKLY_HOUR}:00` })}
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
