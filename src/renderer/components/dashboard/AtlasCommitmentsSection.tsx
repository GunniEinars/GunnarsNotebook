/**
 * Atlas Commitments — read-only visibility over `scheduled_intents`.
 *
 * ATLAS_EVOLUTION_PLAN.md Delivery 1, Part B: make Atlas's EXISTING deferred
 * work legible before granting it any new autonomy. This renders exactly
 * what `scheduled_intents` already holds — nothing here creates, edits,
 * repeats, or fires anything. All the shaping logic (humanising enums,
 * resolving a truthful project name, splitting active vs. resolved) lives in
 * the pure `commitmentsDisplay.ts` module and is unit-tested there; this
 * component is a thin renderer over its output, matching every other
 * status-vocabulary module in this codebase.
 */

import { useState, useEffect, useCallback } from 'react';
import { CalendarClock, AlertCircle } from 'lucide-react';
import { ipc } from '../../lib/ipc';
import { tauriAdapter } from '../../lib/tauriAdapter';
import {
  buildDisplayCommitments,
  splitByStatus,
  type DisplayCommitment,
} from '../../lib/autonomousAgent/commitmentsDisplay';
import { formatDate } from '../../lib/dateFormat';
import { cn } from '@/shared/utils/cn';

const TONE_CLASSES: Record<string, string> = {
  active: 'text-sky-400 border-sky-400/30 bg-sky-400/5',
  done: 'text-emerald-400 border-emerald-400/30 bg-emerald-400/5',
  cancelled: 'text-slate-400 border-slate-400/30 bg-slate-400/5',
};

const REFRESH_MS = 30_000;
const MAX_RESOLVED_SHOWN = 10;

type LoadState = 'loading' | 'error' | 'ready';

export function AtlasCommitmentsSection() {
  const [state, setState] = useState<LoadState>('loading');
  const [items, setItems] = useState<DisplayCommitment[]>([]);
  const [showResolved, setShowResolved] = useState(false);

  const load = useCallback(async () => {
    try {
      const [intents, projects] = await Promise.all([
        ipc.scheduledIntent.list(),
        tauriAdapter.invoke<Array<{ id: string; name: string }>>('project:list', undefined),
      ]);
      setItems(buildDisplayCommitments(intents ?? [], projects ?? []));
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

  const { active, resolved } = splitByStatus(items);

  return (
    <div data-testid="atlas-commitments-section">
      <div className="flex items-center gap-1.5 mb-2">
        <CalendarClock className="h-3.5 w-3.5 text-sky-400/80" />
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
          Atlas Commitments{active.length > 0 ? ` (${active.length})` : ''}
        </p>
      </div>

      {state === 'loading' && (
        <p className="text-xs text-muted-foreground/50 py-2">Loading commitments…</p>
      )}

      {state === 'error' && (
        <div className="flex items-start gap-1.5 rounded-lg border border-red-500/30 bg-red-500/5 p-2.5">
          <AlertCircle className="h-3.5 w-3.5 text-red-400 mt-0.5 shrink-0" />
          <p className="text-xs text-red-300">Could not load Atlas's scheduled commitments.</p>
        </div>
      )}

      {state === 'ready' && active.length === 0 && resolved.length === 0 && (
        <p className="text-xs text-muted-foreground/50 py-2">
          Atlas has nothing scheduled right now.
        </p>
      )}

      {state === 'ready' && active.length > 0 && (
        <ul role="list" className="space-y-1.5" data-testid="atlas-commitments-active">
          {active.map((c) => (
            <CommitmentRow key={c.intent.id} commitment={c} />
          ))}
        </ul>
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
                <CommitmentRow key={c.intent.id} commitment={c} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function CommitmentRow({ commitment }: { commitment: DisplayCommitment }) {
  const { intent, project, conditionLabel, actionLabel, kindLabel, statusLabel, statusTone } = commitment;
  return (
    <li
      data-testid="atlas-commitment-row"
      data-intent-id={intent.id}
      data-status={intent.status}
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
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground/60">
        <span className={cn(project.missing && 'text-amber-400/80 italic')}>{project.name}</span>
        <span aria-hidden="true">·</span>
        <span>{formatDate(intent.fireAt)}</span>
        <span aria-hidden="true">·</span>
        <span>{conditionLabel}</span>
      </div>
      {intent.status === 'pending' ? (
        <p className="text-[10px] text-muted-foreground/40 mt-0.5">Action: {actionLabel}</p>
      ) : (
        intent.resultSummary?.trim() && (
          <p className="text-[10px] text-muted-foreground/50 mt-0.5 italic">{intent.resultSummary}</p>
        )
      )}
    </li>
  );
}
