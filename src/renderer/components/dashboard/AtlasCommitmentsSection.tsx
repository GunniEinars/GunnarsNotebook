/**
 * Atlas Commitments — visibility and light management over `scheduled_intents`.
 *
 * ATLAS_EVOLUTION_PLAN.md Delivery 1 made this read-only. Delivery 2 adds
 * Routines (recurring commitments) and exactly three management actions —
 * Pause / Resume / Cancel — deliberately no more: no creation UI, no
 * editing, no "run now". All the shaping logic (humanising enums, resolving
 * a truthful project name, the three-way routines/deferred/resolved split)
 * lives in the pure `commitmentsDisplay.ts` module and is unit-tested there;
 * this component is a thin renderer plus three IPC calls.
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, AlertCircle, ExternalLink, Pause, Play, X } from 'lucide-react';
import { ipc } from '../../lib/ipc';
import { tauriAdapter } from '../../lib/tauriAdapter';
import {
  buildDisplayCommitments,
  splitCommitments,
  type DisplayCommitment,
} from '../../lib/autonomousAgent/commitmentsDisplay';
import {
  readCommitmentRuntimeSnapshot,
  type CommitmentRuntimeSnapshot,
} from '../../lib/autonomousAgent/commitmentStatus';
import { formatDate } from '../../lib/dateFormat';
import { useToast } from '../ui/toast';
import { appError, appLog } from '../../store/useLogStore';
import { cn } from '@/shared/utils/cn';

const TONE_CLASSES: Record<string, string> = {
  active: 'text-sky-400 border-sky-400/30 bg-sky-400/5',
  paused: 'text-amber-400 border-amber-400/30 bg-amber-400/5',
  done: 'text-emerald-400 border-emerald-400/30 bg-emerald-400/5',
  cancelled: 'text-slate-400 border-slate-400/30 bg-slate-400/5',
};

const REFRESH_MS = 30_000;
const MAX_RESOLVED_SHOWN = 10;

type LoadState = 'loading' | 'error' | 'ready';

export function AtlasCommitmentsSection() {
  const toast = useToast();
  const [state, setState] = useState<LoadState>('loading');
  const [items, setItems] = useState<DisplayCommitment[]>([]);
  const [runtime, setRuntime] = useState<CommitmentRuntimeSnapshot | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [intents, projects] = await Promise.all([
        ipc.scheduledIntent.list(),
        tauriAdapter.invoke<Array<{ id: string; name: string }>>('project:list', undefined),
      ]);
      const rows = intents ?? [];
      // A deliverable Mission stores NO deadline on the row — the engine derives it
      // from the deliverable's live `plannedDue`, so re-dating the deliverable is
      // followed automatically. Read the live dates for exactly the projects that
      // need them; a failure here costs a due date in the UI, never the panel.
      const deliverableProjectIds = [
        ...new Set(
          rows
            .filter(
              (i) => i.commitmentKind === 'mission' && i.missionTargetType === 'deliverable' && !!i.projectId,
            )
            .map((i) => i.projectId as string),
        ),
      ];
      const targetDeadlines: Record<string, number> = {};
      await Promise.all(
        deliverableProjectIds.map(async (pid) => {
          try {
            const deliverables = (await tauriAdapter.invoke<any[]>('deliverable_list', { projectId: pid })) || [];
            for (const d of deliverables) {
              if (typeof d?.plannedDue === 'number' && d.plannedDue > 0) targetDeadlines[d.id] = d.plannedDue;
            }
          } catch (e) {
            // Display-only enrichment — the monitoring state itself is unaffected.
            appLog('[AtlasCommitmentsSection]', 'Could not read deliverable due dates', { projectId: pid, error: String(e) });
          }
        }),
      );
      // An RFI Mission derives its deadline from the RFI's live `responseDue`, so
      // the row is the only truthful source for the date too — and the same
      // reason the deliverable lookup above exists.
      const rfiProjectIds = [
        ...new Set(
          rows
            .filter((i) => i.commitmentKind === 'mission' && i.missionTargetType === 'rfi' && !!i.projectId)
            .map((i) => i.projectId as string),
        ),
      ];
      await Promise.all(
        rfiProjectIds.map(async (pid) => {
          try {
            const rfis = (await tauriAdapter.invoke<any[]>('rfi:list', { projectId: pid })) || [];
            for (const r of rfis) {
              if (typeof r?.responseDue === 'number' && r.responseDue > 0) targetDeadlines[r.id] = r.responseDue;
            }
          } catch (e) {
            appLog('[AtlasCommitmentsSection]', 'Could not read RFI response dates', { projectId: pid, error: String(e) });
          }
        }),
      );
      // P1-03 — the row's persisted status is not a claim that anything is
      // running. The same runtime snapshot the confirmations use decides the
      // label, so a saved watch can never render as "Watching" while monitoring
      // is off.
      const liveRuntime = await readCommitmentRuntimeSnapshot();
      setRuntime(liveRuntime);
      setItems(buildDisplayCommitments(rows, projects ?? [], targetDeadlines, liveRuntime));
      setState('ready');
    } catch (err) {
      // A load failure must be visible, not indistinguishable from "nothing
      // scheduled" — hiding a backend error behind an empty list is exactly
      // the silent-outcome shape this codebase treats as a bug everywhere
      // else (uiDiscipline.test.ts).
      console.error('[AtlasCommitmentsSection] Failed to load commitments', err);
      setState('error');
    }
  }, []);

  useEffect(() => {
    setState('loading');
    load();
    const interval = setInterval(load, REFRESH_MS);
    return () => clearInterval(interval);
  }, [load]);

  const handleSetStatus = useCallback(
    async (id: string, status: 'pending' | 'paused' | 'cancelled', label: string) => {
      setPendingActionId(id);
      try {
        await ipc.scheduledIntent.setStatus(id, status);
        await load();
      } catch (err) {
        // A refused/failed management action must be reported, not swallowed
        // into console.error alone — the same rule Delivery 1's approval-card
        // handler follows: a deliberate click is not a background load, so a
        // toast here cannot spam.
        appError('[AtlasCommitmentsSection]', `Failed to ${label.toLowerCase()} commitment`, { id, error: String(err) });
        toast.error(`Could not ${label.toLowerCase()}`, String(err));
      } finally {
        setPendingActionId(null);
      }
    },
    [load, toast]
  );

  const { missions, watching, routines, deferred, unconfirmed, resolved } = splitCommitments(items);
  const savedCount =
    routines.length + deferred.length + watching.length + missions.length + unconfirmed.length;
  const activeCount = items.filter((item) => item.activeNow === true).length;
  // The banner must key on rows that are ACTUALLY saved-inert. A time reminder
  // can be active with monitoring off (M1), and a routine in the group list must
  // not make the panel claim everything is dormant.
  const hasSavedRows = items.some((item) => item.activation === 'saved');
  const dormant = runtime !== null && !runtime.monitoringEnabled && hasSavedRows;
  const runnerNotRunning =
    runtime !== null &&
    runtime.monitoringEnabled &&
    runtime.loopState === 'stopped' &&
    hasSavedRows;
  const paused =
    runtime !== null &&
    runtime.monitoringEnabled &&
    runtime.loopState === 'paused' &&
    hasSavedRows;

  return (
    <div data-testid="atlas-commitments-section">
      <div className="flex items-center gap-1.5 mb-2">
        <CalendarClock className="h-3.5 w-3.5 text-sky-400/80" />
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
          Atlas Commitments{activeCount > 0 ? ` (${activeCount})` : savedCount > 0 ? ` (${savedCount} saved)` : ''}
        </p>
      </div>

      {state === 'ready' && dormant && (
        <p
          className="text-[11px] text-amber-400/80 py-1.5"
          data-testid="atlas-commitments-dormant"
        >
          Proactive monitoring is off — some commitments are saved, but Atlas is not evaluating
          them. Enable it in Settings → AI. (Time-based reminders still run while the app is open.)
        </p>
      )}

      {state === 'ready' && runnerNotRunning && (
        <p
          className="text-[11px] text-amber-400/80 py-1.5"
          data-testid="atlas-commitments-dormant"
        >
          Proactive monitoring is enabled but not running — Missions and Watches are saved and not
          being evaluated. (Time-based reminders still run while the app is open.)
        </p>
      )}

      {state === 'ready' && paused && (
        <p
          className="text-[11px] text-amber-400/80 py-1.5"
          data-testid="atlas-commitments-dormant"
        >
          Proactive monitoring is paused — saved Missions are not being evaluated by the sweep.
          {runtime?.eventTriggersRunning
            ? ' Event watches remain registered during an automatic pause.'
            : ' Event watches are stopped while paused manually.'}
        </p>
      )}

      {state === 'loading' && (
        <p className="text-xs text-muted-foreground/50 py-2">Loading commitments…</p>
      )}

      {state === 'error' && (
        <div className="flex items-start gap-1.5 rounded-lg border border-red-500/30 bg-red-500/5 p-2.5">
          <AlertCircle className="h-3.5 w-3.5 text-red-400 mt-0.5 shrink-0" />
          <p className="text-xs text-red-300">Could not load Atlas&apos;s scheduled commitments.</p>
        </div>
      )}

      {state === 'ready' && savedCount === 0 && resolved.length === 0 && (
        <p className="text-xs text-muted-foreground/50 py-2">
          Atlas has nothing scheduled right now.
        </p>
      )}

      {state === 'ready' && missions.length > 0 && (
        <div className="mb-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/40 mb-1">
            Missions
          </p>
          <ul role="list" className="space-y-1.5" data-testid="atlas-commitments-missions">
            {missions.map((c) => (
              <CommitmentRow
                key={c.intent.id}
                commitment={c}
                onSetStatus={handleSetStatus}
                busy={pendingActionId === c.intent.id}
              />
            ))}
          </ul>
        </div>
      )}

      {state === 'ready' && watching.length > 0 && (
        <div className="mb-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/40 mb-1">
            Watching
          </p>
          <ul role="list" className="space-y-1.5" data-testid="atlas-commitments-watching">
            {watching.map((c) => (
              <CommitmentRow
                key={c.intent.id}
                commitment={c}
                onSetStatus={handleSetStatus}
                busy={pendingActionId === c.intent.id}
              />
            ))}
          </ul>
        </div>
      )}

      {state === 'ready' && routines.length > 0 && (
        <div className="mb-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/40 mb-1">
            Routines
          </p>
          <ul role="list" className="space-y-1.5" data-testid="atlas-commitments-routines">
            {routines.map((c) => (
              <CommitmentRow
                key={c.intent.id}
                commitment={c}
                onSetStatus={handleSetStatus}
                busy={pendingActionId === c.intent.id}
              />
            ))}
          </ul>
        </div>
      )}

      {state === 'ready' && unconfirmed.length > 0 && (
        <div className="mb-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-400/70 mb-1">
            Delivery unconfirmed
          </p>
          <ul role="list" className="space-y-1.5" data-testid="atlas-commitments-unconfirmed">
            {unconfirmed.map((c) => (
              <CommitmentRow
                key={c.intent.id}
                commitment={c}
                onSetStatus={handleSetStatus}
                busy={pendingActionId === c.intent.id}
              />
            ))}
          </ul>
        </div>
      )}

      {state === 'ready' && deferred.length > 0 && (
        <div className="mb-2">
          {routines.length > 0 && (
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/40 mb-1">
              Deferred
            </p>
          )}
          <ul role="list" className="space-y-1.5" data-testid="atlas-commitments-deferred">
            {deferred.map((c) => (
              <CommitmentRow
                key={c.intent.id}
                commitment={c}
                onSetStatus={handleSetStatus}
                busy={pendingActionId === c.intent.id}
              />
            ))}
          </ul>
        </div>
      )}

      {state === 'ready' && resolved.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowResolved((v) => !v)}
            className="text-[11px] text-muted-foreground/50 hover:text-muted-foreground transition-colors"
          >
            {showResolved ? 'Hide' : 'Show'} {resolved.length} resolved
          </button>
          {showResolved && (
            <ul role="list" className="space-y-1.5 mt-1.5" data-testid="atlas-commitments-resolved">
              {resolved.slice(0, MAX_RESOLVED_SHOWN).map((c) => (
                <CommitmentRow key={c.intent.id} commitment={c} onSetStatus={handleSetStatus} busy={false} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function CommitmentRow({
  commitment,
  onSetStatus,
  busy,
}: {
  commitment: DisplayCommitment;
  onSetStatus: (id: string, status: 'pending' | 'paused' | 'cancelled', label: string) => void;
  busy: boolean;
}) {
  const { intent, project, conditionLabel, actionLabel, kindLabel, recurrenceLabel, triggerLabel, statusLabel, statusTone, isMission, missionDeadlineAt } =
    commitment;
  const navigate = useNavigate();
  const isRoutine = intent.commitmentKind === 'routine';
  const isUnconfirmed = intent.status === 'delivery_unconfirmed';
  const isActive = intent.status === 'pending' || intent.status === 'paused' || isUnconfirmed;
  // A Mission is addressed by canonical id and its project; the register is the
  // only place a deliverable can be opened, and `?tab=deliverables` is the
  // existing deep-link mechanism — no new routing is invented here.
  const canOpenDeliverable = isMission && intent.missionTargetType === 'deliverable' && !!intent.projectId;

  return (
    <li
      data-testid="atlas-commitment-row"
      data-intent-id={intent.id}
      data-status={intent.status}
      data-commitment-kind={intent.commitmentKind}
      data-activation={commitment.activation ?? ''}
      data-active-now={commitment.activeNow === null ? '' : String(commitment.activeNow)}
      className="rounded-lg border border-border/40 bg-muted/10 p-2.5 text-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <p className="font-medium truncate">{intent.title?.trim() || kindLabel}</p>
          {intent.detail?.trim() && (
            <p className="text-muted-foreground/70 text-[11px] mt-0.5 line-clamp-2">{intent.detail}</p>
          )}
        </div>
        <span
          className={cn(
            'shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium',
            TONE_CLASSES[statusTone]
          )}
        >
          {statusLabel}
        </span>
      </div>
      {isMission ? (
        // A Mission is a responsibility, not a cadence: the PM needs the project
        // and the DATE it is working to — not "No condition — fires as scheduled"
        // and "Notify you", which describe the mechanism rather than the promise.
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground/60">
          <span className={cn(project.missing && 'text-amber-400/80 italic')}>{project.name}</span>
          <span aria-hidden="true">·</span>
          <span>{missionDeadlineAt ? `Due ${formatDate(missionDeadlineAt)}` : 'No due date'}</span>
        </div>
      ) : (
        <>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground/60">
            <span className={cn(project.missing && 'text-amber-400/80 italic')}>{project.name}</span>
            <span aria-hidden="true">·</span>
            {triggerLabel ? (
              <>
                <span>{triggerLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{actionLabel.toLowerCase()}</span>
              </>
            ) : recurrenceLabel ? (
              <>
                <span>{recurrenceLabel}</span>
                <span aria-hidden="true">·</span>
                <span>next {formatDate(intent.fireAt)}</span>
              </>
            ) : (
              <span>{formatDate(intent.fireAt)}</span>
            )}
            <span aria-hidden="true">·</span>
            <span>{conditionLabel}</span>
          </div>
          {intent.status === 'pending' || intent.status === 'paused' ? (
            <p className="text-[10px] text-muted-foreground/40 mt-0.5">Action: {actionLabel}</p>
          ) : (
            intent.resultSummary?.trim() && (
              <p className="text-[10px] text-muted-foreground/50 mt-0.5 italic">{intent.resultSummary}</p>
            )
          )}
        </>
      )}

      {isActive && (
        <div className="flex gap-1 mt-1.5">
          {canOpenDeliverable && (
            <button
              type="button"
              data-testid="atlas-commitment-open"
              onClick={() => navigate(`/projects/${intent.projectId}?tab=deliverables`)}
              className="flex items-center gap-1 text-[10px] text-sky-400/80 hover:text-sky-300 transition-colors"
              title="Open the deliverable this Mission is responsible for"
            >
              <ExternalLink className="h-2.5 w-2.5" /> Open deliverable
            </button>
          )}
          {isRoutine && intent.status === 'pending' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSetStatus(intent.id, 'paused', 'Pause')}
              className="flex items-center gap-1 text-[10px] text-amber-400/80 hover:text-amber-300 disabled:opacity-40 transition-colors"
              title="Pause this routine — it will not evaluate or notify until resumed"
            >
              <Pause className="h-2.5 w-2.5" /> Pause
            </button>
          )}
          {isRoutine && intent.status === 'paused' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSetStatus(intent.id, 'pending', 'Resume')}
              className="flex items-center gap-1 text-[10px] text-sky-400/80 hover:text-sky-300 disabled:opacity-40 transition-colors"
              title="Resume this routine"
            >
              <Play className="h-2.5 w-2.5" /> Resume
            </button>
          )}
          {isUnconfirmed && (
            <button
              type="button"
              data-testid="atlas-commitment-retry-delivery"
              disabled={busy}
              onClick={() => onSetStatus(intent.id, 'pending', 'Retry delivery')}
              className="flex items-center gap-1 text-[10px] text-amber-400/80 hover:text-amber-300 disabled:opacity-40 transition-colors"
              title="Send this commitment again. It was not re-sent automatically because a previous delivery may have reached you."
            >
              <Play className="h-2.5 w-2.5" /> Retry delivery
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => onSetStatus(intent.id, 'cancelled', 'Cancel')}
            className="flex items-center gap-1 text-[10px] text-muted-foreground/50 hover:text-rose-400 disabled:opacity-40 transition-colors"
            title={isRoutine ? 'Cancel this routine for good' : 'Cancel this reminder'}
          >
            <X className="h-2.5 w-2.5" /> Cancel
          </button>
        </div>
      )}
    </li>
  );
}
