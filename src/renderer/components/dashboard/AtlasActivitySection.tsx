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
import { useNavigate } from 'react-router-dom';
import { Bell, ChevronRight, ExternalLink, History, Play, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { loadAtlasActivity, acknowledgeActivity, activityEventLabel } from '../../lib/atlasActivity';
import {
  loadProposals,
  approveAndApplyProposal,
  denyProposal,
  describeProposal,
  proposalTaskTitle,
  proposalTaskDue,
} from '../../lib/actionProposals';
import { useToast } from '../ui/toast';
import { DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import { appError } from '../../store/useLogStore';
import { formatDate } from '../../lib/dateFormat';
import type { AtlasActivity, AtlasActionProposal } from '../../lib/bindings';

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
  const [attention, setAttention] = React.useState<AtlasActivity[]>([]);
  const [recentRows, setRecentRows] = React.useState<AtlasActivity[]>([]);
  const [proposals, setProposals] = React.useState<AtlasActionProposal[]>([]);
  const [state, setState] = React.useState<'loading' | 'ready' | 'error'>('loading');
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const toast = useToast();
  const navigate = useNavigate();
  // The Inbox row already carries the canonical entity + project the Mission is
  // about (written by the engine), so "open the record" needs no new routing —
  // `?tab=deliverables` is the existing deep link.
  const canOpenEntity = (item: AtlasActivity) => item.entityType === 'deliverable' && !!item.projectId;
  const openEntity = (item: AtlasActivity) => navigate(`/projects/${item.projectId}?tab=deliverables`);

  const load = React.useCallback(async () => {
    try {
      // TWO queries, because the Inbox is a different question from the feed.
      //
      // The old single `limit: 60` fetch of the whole ledger and client-side
      // split meant an unresolved attention item older than the 60 newest rows
      // silently vanished from the Inbox — it was still owed, still unsurfaced,
      // and nothing said why. The Inbox projection is its own query (the Rust
      // command supports exactly this), so its completeness does not depend on
      // how chatty the activity feed has been.
      const [attentionRows, activity, pendingProposals] = await Promise.all([
        loadAtlasActivity({ onlyAttention: true, includeResolved: false, limit: 200 }),
        loadAtlasActivity({ limit: 60 }),
        loadProposals(),
      ]);
      setAttention(attentionRows);
      setRecentRows(activity);
      setProposals(pendingProposals.filter((p) => p.status === 'pending'));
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

  const needsAttention = attention;
  const recent = recentRows.filter((i) => !(i.requiresAttention && i.resolvedAt === null)).slice(0, 10);

  /** The proposal an attention item is offering, if any — matched on the Mission. */
  const proposalFor = (item: AtlasActivity) =>
    proposals.find((p) => p.commitmentId === item.sourceId && p.projectId === item.projectId);

  const acknowledge = async (id: string) => {
    setBusyId(id);
    try {
      await acknowledgeActivity(id);
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const approve = async (proposal: AtlasActionProposal) => {
    setBusyId(proposal.id);
    try {
      const result = await approveAndApplyProposal(proposal.id);
      if (result.ok) toast.success('Action applied', result.message);
      else if (result.status === 'expired') toast.error('Not needed any more', result.message);
      else toast.error('Action not applied', result.message);
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const decline = async (proposal: AtlasActionProposal) => {
    setBusyId(proposal.id);
    try {
      await denyProposal(proposal.id);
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
                  {canOpenEntity(item) && (
                    <button
                      type="button"
                      data-testid="atlas-activity-open"
                      onClick={() => openEntity(item)}
                      className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-sky-400/80 hover:text-sky-300"
                    >
                      <ExternalLink className="h-2.5 w-2.5" /> Open deliverable
                    </button>
                  )}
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

              {(() => {
                const proposal = proposalFor(item);
                if (!proposal) return null;
                const due = proposalTaskDue(proposal);
                return (
                  <div
                    className="mt-2 rounded border border-sky-500/30 bg-sky-500/5 p-2"
                    data-testid="atlas-proposal"
                    data-proposal-id={proposal.id}
                    data-action-type={proposal.actionType}
                  >
                    <p className="text-[11px] font-medium">Atlas suggests: {describeProposal(proposal)}</p>
                    <p className="text-[11px] text-muted-foreground/80 mt-0.5">“{proposalTaskTitle(proposal)}”</p>
                    <p className="text-[10px] text-muted-foreground/50 mt-0.5">
                      {due ? `Due ${formatDate(due)} · ` : ''}high priority
                    </p>
                    <div className="flex gap-1 mt-1.5">
                      <button
                        type="button"
                        data-testid="atlas-proposal-approve"
                        disabled={busyId === proposal.id}
                        onClick={() => void approve(proposal)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium',
                          'hover:bg-sky-500/20 disabled:opacity-50',
                        )}
                      >
                        <Play className="h-3 w-3" /> Approve
                      </button>
                      <button
                        type="button"
                        data-testid="atlas-proposal-decline"
                        disabled={busyId === proposal.id}
                        onClick={() => void decline(proposal)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded border border-border/50 px-2 py-0.5 text-[10px] font-medium',
                          'hover:bg-muted/40 disabled:opacity-50',
                        )}
                      >
                        <X className="h-3 w-3" /> Decline
                      </button>
                      {canOpenEntity(item) && (
                        <button
                          type="button"
                          data-testid="atlas-proposal-open"
                          onClick={() => openEntity(item)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded border border-border/50 px-2 py-0.5 text-[10px] font-medium',
                            'hover:bg-muted/40',
                          )}
                        >
                          <ExternalLink className="h-3 w-3" /> Open deliverable
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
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
