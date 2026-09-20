/**
 * Atlas Activity — ATLAS_EVOLUTION_PLAN.md Delivery 7.
 *
 * Two projections of ONE ledger:
 *   NEEDS ATTENTION  `requiresAttention && !resolvedAt` (the Inbox)
 *   RECENT ACTIVITY  everything else, most recent first
 *
 * There is no Inbox table and no second query path — `loadAtlasActivity` returns
 * rows from `atlas_activity`, and this component only splits them. Classification
 * comes from structured columns; the title is a stored snapshot for historical
 * readability, never the thing that decides whether attention is required.
 */

import React from 'react';
import { Bell, ChevronRight, History } from 'lucide-react';
import { cn } from '../../lib/utils';
import { loadAtlasActivity, acknowledgeActivity, activityEventLabel } from '../../lib/atlasActivity';
import { DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import { appError } from '../../store/useLogStore';
import type { AtlasActivity } from '../../lib/bindings';

function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function AtlasActivitySection() {
  const [items, setItems] = React.useState<AtlasActivity[]>([]);
  const [state, setState] = React.useState<'loading' | 'ready' | 'error'>('loading');
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      setItems(await loadAtlasActivity({ limit: 60 }));
      setState('ready');
    } catch (e) {
      setState('error');
      // A load that re-runs on DATA_CHANGED must not toast-spam — the in-app log
      // is the right surface for a background refresh failure.
      appError('[AtlasActivity]', 'Could not load Activity', { error: String(e) });
    }
  }, []);

  React.useEffect(() => {
    void load();
    const handler = () => void load();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  const needsAttention = items.filter((i) => i.requiresAttention && i.resolvedAt === null);
  const recent = items.filter((i) => !(i.requiresAttention && i.resolvedAt === null)).slice(0, 10);

  const acknowledge = async (id: string) => {
    setBusyId(id);
    try {
      await acknowledgeActivity(id);
      await load();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div data-testid="atlas-activity-section">
      <div className="flex items-center gap-1.5 mb-2">
        <Bell className="h-3.5 w-3.5 text-amber-400/80" />
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
          Needs your attention{needsAttention.length > 0 ? ` (${needsAttention.length})` : ''}
        </p>
      </div>

      {state === 'loading' && <p className="text-xs text-muted-foreground/50 py-2">Loading activity…</p>}

      {state === 'error' && (
        <p className="text-xs text-red-300 py-2">Could not load Atlas activity.</p>
      )}

      {state === 'ready' && needsAttention.length === 0 && (
        <p className="text-xs text-muted-foreground/50 py-2">Nothing needs you right now.</p>
      )}

      {state === 'ready' && needsAttention.length > 0 && (
        <ul role="list" className="space-y-1.5 mb-3" data-testid="atlas-activity-attention">
          {needsAttention.map((item) => (
            <li
              key={item.id}
              data-testid="atlas-activity-row"
              data-event-type={item.eventType}
              data-project-id={item.projectId ?? ''}
              className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="font-medium">{item.title}</p>
                  {item.summary && <p className="text-muted-foreground/70 text-[11px] mt-0.5">{item.summary}</p>}
                  <p className="text-[10px] text-muted-foreground/40 mt-1">
                    {activityEventLabel(item.eventType)} · {relativeTime(item.createdAt)}
                    {item.acknowledgedAt !== null ? ' · reviewed' : ''}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === item.id || item.acknowledgedAt !== null}
                  onClick={() => void acknowledge(item.id)}
                  className={cn(
                    'shrink-0 rounded border border-border/50 px-1.5 py-0.5 text-[10px] font-medium',
                    'hover:bg-muted/40 disabled:opacity-50',
                  )}
                >
                  {item.acknowledgedAt !== null ? 'Reviewed' : 'Mark reviewed'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center gap-1.5 mb-2">
        <History className="h-3.5 w-3.5 text-sky-400/70" />
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
          Recent activity
        </p>
      </div>

      {state === 'ready' && recent.length === 0 && (
        <p className="text-xs text-muted-foreground/50 py-2">Atlas has not recorded anything yet.</p>
      )}

      {state === 'ready' && recent.length > 0 && (
        <ul role="list" className="space-y-1" data-testid="atlas-activity-recent">
          {recent.map((item) => (
            <li key={item.id} className="flex items-start gap-1.5 text-[11px] text-muted-foreground/70">
              <ChevronRight className="h-3 w-3 mt-0.5 shrink-0 opacity-50" />
              <span className="flex-1 min-w-0">
                {item.title}
                <span className="text-muted-foreground/40"> · {relativeTime(item.createdAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
