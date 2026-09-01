/**
 * AtlasBriefingCard — Unified Atlas status + action history card.
 *
 * Merges the former AtlasTodayCard and AtlasBriefingCard into one component.
 *
 * Fixes:
 *  - useMemo([], []) was evaluated before _loadFromSQLite() resolved, leaving
 *    "Yesterday" permanently blank. Now uses useState + useEffect + eventBus
 *    subscription so the log is read reactively.
 *  - A 400ms deferred re-read on mount catches the async SQLite init window.
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bot,
  CheckCircle2,
  AlertTriangle,
  MinusCircle,
  Clock,
  Zap,
  ArrowRight,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import { getActionLog } from '../../lib/autonomousAgent/reportingLayer';
import { eventBus } from '../../lib/eventBus';
import { useAutonomousAgentStore } from '../../store/useAutonomousAgentStore';
import { cn } from '@/shared/utils/cn';
import type { AgentActionLogEntry, AgentLoopState } from '../../lib/autonomousAgent/types';
import { formatTime } from '../../lib/dateFormat';

// ── helpers ──────────────────────────────────────────────────────────────────

function dayStart(offset: number): number {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dayEnd(offset: number): number {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function toolLabel(name: string): string {
  return name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const LOOP_STATE_STYLE: Record<AgentLoopState, string> = {
  idle:       'text-slate-400',
  observing:  'text-sky-400',
  planning:   'text-violet-400',
  executing:  'text-amber-400',
  reporting:  'text-emerald-400',
  paused:     'text-muted-foreground',
  stopped:    'text-muted-foreground',
};

const LOOP_STATE_LABEL_KEY: Record<AgentLoopState, string> = {
  idle:       'dashboard:loopStateIdle',
  observing:  'dashboard:loopStateObserving',
  planning:   'dashboard:loopStatePlanning',
  executing:  'dashboard:loopStateExecuting',
  reporting:  'dashboard:loopStateReporting',
  paused:     'dashboard:loopStatePaused',
  stopped:    'dashboard:loopStateStopped',
};

// ── component ─────────────────────────────────────────────────────────────────

export function AtlasBriefingCard() {
  const { t } = useTranslation(['dashboard', 'common']);
  const [log, setLog] = useState<AgentActionLogEntry[]>([]);
  const { isEnabled, loopState, pendingApprovals } = useAutonomousAgentStore();

  useEffect(() => {
    // Read immediately — may be empty if SQLite hasn't resolved yet
    setLog(getActionLog());

    // Deferred re-read: catches the async _loadFromSQLite() init window
    const timer = setTimeout(() => setLog(getActionLog()), 400);

    // Stay live: re-read on every new Atlas action
    const unsub = eventBus.on('agent:autonomous_action', () => setLog(getActionLog()));

    return () => {
      clearTimeout(timer);
      unsub?.();
    };
  }, []);

  // ── slice log by day ──────────────────────────────────────────────────────
  const todayEntries     = log.filter((e) => e.timestamp >= dayStart(0) && e.timestamp <= dayEnd(0));
  const yesterdayEntries = log.filter((e) => e.timestamp >= dayStart(-1) && e.timestamp <= dayEnd(-1));

  const todaySuccess  = todayEntries.filter((e) => e.result === 'success').length;
  const todayFail     = todayEntries.filter((e) => e.result === 'failed').length;
  const todaySkipped  = todayEntries.filter((e) => e.result === 'skipped').length;
  const pendingCount  = pendingApprovals?.length ?? 0;

  const yesterdaySuccess = yesterdayEntries.filter((e) => e.result === 'success').length;
  const topYesterday     = yesterdayEntries.filter((e) => e.result === 'success').slice(0, 3);
  const recentToday      = todayEntries.slice(0, 4);

  // Project coverage for today
  const byProject = new Map<string, number>();
  for (const e of todayEntries) {
    if (e.result === 'success') byProject.set(e.projectName, (byProject.get(e.projectName) ?? 0) + 1);
  }

  const isActive = isEnabled && loopState !== 'stopped' && loopState !== 'paused';
  const hasAnyHistory = log.length > 0;

  if (!hasAnyHistory && !isEnabled) return null;

  return (
    <Card className={cn('border transition-colors', isActive ? 'border-violet-500/30 bg-violet-500/5' : 'border-border')}>
      <CardContent className="py-3 px-4 space-y-3">

        {/* ── Top row: identity + loop state + today counts + link ── */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 shrink-0">
            <div className={cn('h-8 w-8 rounded-full flex items-center justify-center', isActive ? 'bg-violet-500/20' : 'bg-muted')}>
              <Bot className={cn('h-4 w-4', isActive ? 'text-violet-400' : 'text-muted-foreground')} />
            </div>
            <div>
              <p className="text-sm font-semibold leading-none">Atlas</p>
              <p className={cn('text-xs mt-0.5 capitalize', LOOP_STATE_STYLE[loopState ?? 'stopped'])}>
                {isActive ? t(LOOP_STATE_LABEL_KEY[loopState ?? 'stopped']) : isEnabled ? t('dashboard:loopStatePaused') : t('dashboard:loopStateDisabled')}
              </p>
            </div>
          </div>

          <div className="h-8 w-px bg-border mx-1 shrink-0" />

          {/* Today's action counters */}
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className="text-center shrink-0">
              <p className="text-lg font-bold leading-none">{todayEntries.length}</p>
              <p className="text-xs text-muted-foreground">{t('dashboard:todayLabel')}</p>
            </div>
            {todaySuccess > 0 && (
              <div className="flex items-center gap-1 text-emerald-400 shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span className="text-sm font-medium">{todaySuccess}</span>
              </div>
            )}
            {todaySkipped > 0 && (
              <div className="flex items-center gap-1 text-slate-400 shrink-0">
                <MinusCircle className="h-3.5 w-3.5" />
                <span className="text-sm font-medium">{todaySkipped}</span>
              </div>
            )}
            {todayFail > 0 && (
              <div className="flex items-center gap-1 text-amber-400 shrink-0">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span className="text-sm font-medium">{todayFail}</span>
              </div>
            )}
            {pendingCount > 0 && (
              <Badge variant="outline" className="text-xs border-amber-500/50 text-amber-400 gap-1 shrink-0">
                <Clock className="h-3 w-3" />
                {pendingCount === 1 ? t('dashboard:approvalsNeededOne', { n: pendingCount }) : t('dashboard:approvalsNeededOther', { n: pendingCount })}
              </Badge>
            )}
          </div>

          {/* Project coverage chips */}
          {byProject.size > 0 && (
            <div className="hidden lg:flex items-center gap-1 flex-wrap max-w-xs">
              {[...byProject.entries()].slice(0, 3).map(([name, count]) => (
                <Badge key={name} variant="secondary" className="text-xs py-0">
                  {name} ×{count}
                </Badge>
              ))}
              {byProject.size > 3 && (
                <span className="text-xs text-muted-foreground">+{byProject.size - 3} more</span>
              )}
            </div>
          )}

          <NavLink
            to="/activity"
            className="text-xs text-muted-foreground/60 hover:text-muted-foreground flex items-center gap-1 transition-colors shrink-0 ml-auto"
          >
            {t('dashboard:allActivityLink')} <ArrowRight className="w-3 h-3" />
          </NavLink>
        </div>

        {/* ── Yesterday | Today columns ── */}
        <div className="grid grid-cols-2 gap-3 border-t pt-3">

          {/* Yesterday */}
          <div>
            <p className="text-[10px] text-muted-foreground/60 uppercase tracking-wider mb-2">{t('dashboard:yesterdayLabel')}</p>
            {yesterdaySuccess === 0 ? (
              <p className="text-xs text-muted-foreground/50">{t('dashboard:noActionsTaken')}</p>
            ) : (
              <>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{yesterdaySuccess === 1 ? t('dashboard:actionsCompletedOne', { n: yesterdaySuccess }) : t('dashboard:actionsCompletedOther', { n: yesterdaySuccess })}</span>
                </div>
                <div className="space-y-1">
                  {topYesterday.map((e) => (
                    <div key={e.id} className="text-[11px] text-muted-foreground/60 flex items-start gap-1.5">
                      <span className="text-muted-foreground/30 mt-0.5 shrink-0">·</span>
                      <span className="line-clamp-1">
                        <span className="text-foreground/70">{toolLabel(e.toolName)}</span>
                        {' '}{e.projectName}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Today so far */}
          <div>
            <p className="text-[10px] text-muted-foreground/60 uppercase tracking-wider mb-2">{t('dashboard:todaySoFarLabel')}</p>
            {recentToday.length === 0 ? (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground/50">
                <Zap className="h-3 w-3" />
                {isActive ? t('dashboard:monitoringEllipsis') : t('dashboard:enableAtlasToBegin')}
              </div>
            ) : (
              <div className="space-y-1">
                {recentToday.map((entry) => (
                  <div key={entry.id} className="flex items-center gap-1.5 text-[11px]">
                    {entry.result === 'success'  ? <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />
                    : entry.result === 'skipped' ? <MinusCircle  className="h-3 w-3 text-slate-400 shrink-0" />
                    : entry.result === 'failed'  ? <AlertTriangle className="h-3 w-3 text-amber-400 shrink-0" />
                    :                              <Clock         className="h-3 w-3 text-amber-400 shrink-0" />}
                    <span className="font-medium text-foreground/70 shrink-0">{toolLabel(entry.toolName)}</span>
                    <span className="text-muted-foreground truncate">
                      {entry.reasoning ? entry.reasoning.slice(0, 60) : (entry.argsSummary || entry.resultSummary)}
                    </span>
                    <span className="ml-auto shrink-0 text-muted-foreground/50">
                      {formatTime(new Date(entry.timestamp))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

      </CardContent>
    </Card>
  );
}
