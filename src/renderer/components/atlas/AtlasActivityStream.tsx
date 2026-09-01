/**
 * AtlasActivityStream — Real-time feed of all autonomous agent actions.
 *
 * Replaces the buried AgentActionLog on the Dashboard with a full-featured
 * activity feed that updates live, supports filtering, and shows reasoning.
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  MinusCircle,
  ChevronDown,
  ChevronUp,
  BellOff,
  Bot,
  Filter,
} from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '@/shared/utils/cn';
import { eventBus } from '../../lib/eventBus';
import { getActionLog } from '../../lib/autonomousAgent/reportingLayer';
import { snoozeTask, isTaskSnoozed } from '../../lib/autonomousAgent/snoozeService';
import type { AgentActionLogEntry } from '../../lib/autonomousAgent/types';
import { formatDateShort, formatTime } from '../../lib/dateFormat';

// ── Types ────────────────────────────────────────────────────────────────────

type FilterType = 'all' | 'today' | 'success' | 'failed' | 'skipped' | 'approval';

// ── Result config ─────────────────────────────────────────────────────────────

const RESULT_CFG: Record<string, { icon: React.ComponentType<{ className?: string }>; color: string; bg: string; label: string }> = {
  success:         { icon: CheckCircle2, color: 'text-emerald-400', bg: 'bg-emerald-500/8 border-emerald-500/20',   label: 'Done' },
  approval_needed: { icon: AlertTriangle, color: 'text-amber-400',   bg: 'bg-amber-500/8 border-amber-500/20',     label: 'Approval' },
  skipped:         { icon: MinusCircle,   color: 'text-slate-400',   bg: 'bg-slate-500/8 border-slate-500/20',     label: 'Skipped' },
  failed:          { icon: XCircle,       color: 'text-red-400',     bg: 'bg-red-500/8 border-red-500/20',         label: 'Failed' },
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function isToday(ts: number): boolean {
  const d = new Date(ts);
  const now = new Date();
  return d.toDateString() === now.toDateString();
}

// Times and dates come from lib/dateFormat — never a local copy. A helper that
// wraps the shared one under the SAME name becomes self-recursive the moment a
// sweep rewrites its body, which is what `noSelfRecursiveHelpers.test.ts` exists
// to catch. `formatTime` takes epoch ms directly, so no wrapper is needed.

// ── Single activity entry ─────────────────────────────────────────────────────

function ActivityEntry({
  entry,
  isSnoozed,
  onSnooze,
  t,
}: {
  entry: AgentActionLogEntry;
  isSnoozed: boolean;
  onSnooze: (entry: AgentActionLogEntry, days: number) => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  const [expanded, setExpanded] = useState(false);
  const cfg = RESULT_CFG[entry.result] ?? RESULT_CFG.failed;
  const Icon = cfg.icon;
  const hasReasoning = !!entry.reasoning?.trim();
  const canSnooze = !!entry.relatedTaskId && !isSnoozed;

  return (
    <div className={cn('flex gap-3 px-3 py-2.5 rounded-lg border text-sm transition-colors', cfg.bg)}>
      <Icon className={cn('w-4 h-4 mt-0.5 shrink-0', cfg.color)} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-white/80">
            {entry.toolName.replace(/_/g, ' ')}
          </span>
          <span className="text-white/35 text-xs">{entry.projectName}</span>
          <span className="text-white/25 text-xs ml-auto shrink-0">
            {isToday(entry.timestamp) ? formatTime(entry.timestamp) : `${formatDateShort(entry.timestamp)} ${formatTime(entry.timestamp)}`}
          </span>
        </div>
        <p className="text-white/50 text-xs mt-0.5 leading-relaxed">
          {entry.resultSummary.substring(0, 120)}
        </p>
        {hasReasoning && (
          <button
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1 text-[11px] text-white/30 hover:text-white/55 mt-1 transition-colors"
          >
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            {expanded ? t('misc:atlasActivityHideReasoning') : t('misc:atlasActivityWhy')}
          </button>
        )}
        {expanded && hasReasoning && (
          <p className="text-white/40 text-[11px] italic mt-1 leading-relaxed">
            {entry.reasoning}
          </p>
        )}
        {(canSnooze || isSnoozed) && (
          <div className="mt-1.5 flex items-center gap-1">
            {isSnoozed ? (
              <span className="text-[10px] text-white/25 flex items-center gap-1">
                <BellOff className="w-3 h-3" /> {t('misc:atlasActivitySnoozed')}
              </span>
            ) : (
              <>
                <span className="text-[10px] text-white/25 mr-1">{t('misc:atlasActivitySnoozeLabel')}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onSnooze(entry, 3)}
                  className="h-5 px-1.5 text-[10px] text-white/35 hover:text-white/60"
                >3d</Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onSnooze(entry, 7)}
                  className="h-5 px-1.5 text-[10px] text-white/35 hover:text-white/60"
                >7d</Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

interface AtlasActivityStreamProps {
  /** How many entries to show (default: unlimited) */
  maxEntries?: number;
  /** Show filter controls */
  showFilters?: boolean;
  /** Compact mode for dashboard embedding */
  compact?: boolean;
}

export function AtlasActivityStream({
  maxEntries,
  showFilters = true,
  compact = false,
}: AtlasActivityStreamProps) {
  const { t } = useTranslation(['misc']);
  const [allEntries, setAllEntries] = useState<AgentActionLogEntry[]>([]);
  const [snoozedIds, setSnoozedIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<FilterType>('all');

  const refresh = useCallback(() => {
    const log = getActionLog();
    setAllEntries(log);
    const snoozed = new Set<string>();
    for (const e of log) {
      if (e.relatedTaskId && isTaskSnoozed(e.relatedTaskId)) snoozed.add(e.relatedTaskId);
    }
    setSnoozedIds(snoozed);
  }, []);

  useEffect(() => {
    refresh();
    const unsub = eventBus.on('agent:autonomous_action', () => refresh());
    const interval = setInterval(refresh, 5000);
    return () => { unsub(); clearInterval(interval); };
  }, [refresh]);

  const handleSnooze = (entry: AgentActionLogEntry, days: number) => {
    if (!entry.relatedTaskId) return;
    snoozeTask(entry.relatedTaskId, entry.projectId, entry.argsSummary, days);
    setSnoozedIds((prev) => new Set([...prev, entry.relatedTaskId!]));
  };

  const filtered = allEntries.filter((e) => {
    if (filter === 'today') return isToday(e.timestamp);
    if (filter === 'success') return e.result === 'success';
    if (filter === 'failed') return e.result === 'failed';
    if (filter === 'skipped') return e.result === 'skipped';
    if (filter === 'approval') return e.result === 'approval_needed';
    return true;
  });

  const displayed = maxEntries ? filtered.slice(0, maxEntries) : filtered;

  const FILTER_OPTIONS: { key: FilterType; label: string }[] = [
    { key: 'all',      label: t('misc:atlasActivityFilterAll') },
    { key: 'today',    label: t('misc:atlasActivityFilterToday') },
    { key: 'success',  label: t('misc:atlasActivityDoneLabel') },
    { key: 'approval', label: t('misc:atlasActivityApprovalLabel') },
    { key: 'skipped',  label: t('misc:atlasActivitySkippedLabel') },
    { key: 'failed',   label: t('misc:atlasActivityFailedLabel') },
  ];

  if (allEntries.length === 0) {
    return (
      <div className={cn('text-center py-8', compact && 'py-4')}>
        <Bot className="w-8 h-8 text-white/15 mx-auto mb-2" />
        <p className="text-white/35 text-sm">{t('misc:atlasActivityMonitoring')}</p>
        <p className="text-white/20 text-xs mt-1">{t('misc:atlasActivityWillAppear')}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {showFilters && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <Filter className="w-3.5 h-3.5 text-white/30 shrink-0" />
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              onClick={() => setFilter(opt.key)}
              className={cn(
                'text-xs px-2 py-0.5 rounded-full border transition-colors',
                filter === opt.key
                  ? 'border-white/30 bg-white/10 text-white/80'
                  : 'border-white/10 text-white/35 hover:border-white/20 hover:text-white/55'
              )}
            >
              {opt.label}
              {opt.key !== 'all' && (
                <span className="ml-1 text-white/25">
                  ({allEntries.filter((e) =>
                    opt.key === 'today'    ? isToday(e.timestamp) :
                    opt.key === 'success'  ? e.result === 'success' :
                    opt.key === 'failed'   ? e.result === 'failed' :
                    opt.key === 'skipped'  ? e.result === 'skipped' :
                    opt.key === 'approval' ? e.result === 'approval_needed' : true
                  ).length})
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {displayed.length === 0 ? (
        <p className="text-white/30 text-xs text-center py-4">{t('misc:atlasActivityNoMatchFilter')}</p>
      ) : (
        <div className={cn('space-y-1.5', compact && 'max-h-64 overflow-y-auto')}>
          {displayed.map((entry) => (
            <ActivityEntry
              key={entry.id}
              entry={entry}
              isSnoozed={entry.relatedTaskId ? snoozedIds.has(entry.relatedTaskId) : false}
              onSnooze={handleSnooze}
              t={t}
            />
          ))}
          {maxEntries && filtered.length > maxEntries && (
            <p className="text-center text-xs text-white/25 py-1">
              {t('misc:atlasActivityMoreCount', { n: filtered.length - maxEntries })}{' '}
              <a href="#/activity" className="text-white/45 hover:text-white/70 underline">{t('misc:atlasActivityViewAllLink')}</a>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
