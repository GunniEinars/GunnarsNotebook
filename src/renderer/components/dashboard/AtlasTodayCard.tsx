/**
 * AtlasTodayCard — compact at-a-glance view of what Atlas did today.
 * Reads from the in-memory action log cache (same source as AgentActionLog).
 * Updates live via eventBus 'agent:action_logged'.
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, CheckCircle2, AlertTriangle, MinusCircle, Clock, Zap } from 'lucide-react';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import { getActionLog } from '../../lib/autonomousAgent/reportingLayer';
import { eventBus } from '../../lib/eventBus';
import type { AgentActionLogEntry } from '../../lib/autonomousAgent/types';
import { useAutonomousAgentStore } from '../../store/useAutonomousAgentStore';
import { cn } from '@/shared/utils/cn';
import { formatTime } from '../../lib/dateFormat';

function todayStart(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function toolLabel(name: string): string {
  return name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const LOOP_STATE_LABEL_KEY: Record<string, string> = {
  idle: 'dashboard:loopStateIdle',
  observing: 'dashboard:loopStateObserving',
  planning: 'dashboard:loopStatePlanning',
  executing: 'dashboard:loopStateExecuting',
  reporting: 'dashboard:loopStateReporting',
};

export function AtlasTodayCard() {
  const { t } = useTranslation(['dashboard', 'common']);
  const [todayEntries, setTodayEntries] = useState<AgentActionLogEntry[]>([]);
  const { isEnabled, loopState, pendingApprovals } = useAutonomousAgentStore();

  const refresh = () => {
    const cutoff = todayStart();
    setTodayEntries(getActionLog().filter((e) => e.timestamp >= cutoff));
  };

  useEffect(() => {
    refresh();
    const unsub = eventBus.on('agent:autonomous_action', refresh);
    return () => unsub?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const successes = todayEntries.filter((e) => e.result === 'success').length;
  const failures = todayEntries.filter((e) => e.result === 'failed').length;
  const skipped = todayEntries.filter((e) => e.result === 'skipped').length;
  const pendingCount = pendingApprovals?.length ?? 0;
  const total = todayEntries.length;

  // Group by project for the summary line
  const byProject = new Map<string, number>();
  for (const e of todayEntries) {
    if (e.result === 'success') {
      byProject.set(e.projectName, (byProject.get(e.projectName) ?? 0) + 1);
    }
  }

  const isActive = isEnabled && loopState !== 'stopped' && loopState !== 'paused';
  const recent = todayEntries.slice(0, 4);

  return (
    <Card className={cn(
      'border transition-colors',
      isActive ? 'border-violet-500/30 bg-violet-500/5' : 'border-border'
    )}>
      <CardContent className="py-3 px-4">
        <div className="flex items-center gap-3">
          {/* Icon + name */}
          <div className="flex items-center gap-2 shrink-0">
            <div className={cn(
              'h-8 w-8 rounded-full flex items-center justify-center',
              isActive ? 'bg-violet-500/20' : 'bg-muted'
            )}>
              <Bot className={cn('h-4 w-4', isActive ? 'text-violet-400' : 'text-muted-foreground')} />
            </div>
            <div>
              <p className="text-sm font-semibold leading-none">Atlas</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {isActive ? (
                  <span className={cn('capitalize', {
                    'text-sky-400': loopState === 'observing',
                    'text-violet-400': loopState === 'planning',
                    'text-amber-400': loopState === 'executing',
                    'text-emerald-400': loopState === 'reporting',
                    'text-slate-400': loopState === 'idle',
                  })}>
                    {loopState ? t(LOOP_STATE_LABEL_KEY[loopState] ?? 'dashboard:loopStateIdle') : ''}
                  </span>
                ) : isEnabled ? t('dashboard:loopStatePaused') : t('dashboard:loopStateDisabled')}
              </p>
            </div>
          </div>

          {/* Divider */}
          <div className="h-8 w-px bg-border mx-1" />

          {/* Today stats */}
          <div className="flex items-center gap-4 flex-1 min-w-0">
            <div className="text-center">
              <p className="text-lg font-bold leading-none">{total}</p>
              <p className="text-xs text-muted-foreground">{t('dashboard:actionsTodayLabel')}</p>
            </div>
            {successes > 0 && (
              <div className="flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span className="text-sm font-medium">{successes}</span>
              </div>
            )}
            {skipped > 0 && (
              <div className="flex items-center gap-1 text-slate-400">
                <MinusCircle className="h-3.5 w-3.5" />
                <span className="text-sm font-medium">{skipped}</span>
              </div>
            )}
            {failures > 0 && (
              <div className="flex items-center gap-1 text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span className="text-sm font-medium">{failures}</span>
              </div>
            )}
            {pendingCount > 0 && (
              <Badge variant="outline" className="text-xs border-amber-500/50 text-amber-400 gap-1">
                <Clock className="h-3 w-3" />
                {pendingCount === 1 ? t('dashboard:approvalsNeededOne', { n: pendingCount }) : t('dashboard:approvalsNeededOther', { n: pendingCount })}
              </Badge>
            )}
          </div>

          {/* Project coverage */}
          {byProject.size > 0 && (
            <div className="hidden md:flex items-center gap-1 flex-wrap max-w-xs">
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
        </div>

        {/* Recent action strip */}
        {recent.length > 0 && (
          <div className="mt-2.5 space-y-1 border-t pt-2.5">
            {recent.map((entry) => (
              <div key={entry.id} className="flex items-center gap-2 text-xs">
                {entry.result === 'success' ? (
                  <CheckCircle2 className="h-3 w-3 text-emerald-400 shrink-0" />
                ) : entry.result === 'skipped' ? (
                  <MinusCircle className="h-3 w-3 text-slate-400 shrink-0" />
                ) : entry.result === 'failed' ? (
                  <AlertTriangle className="h-3 w-3 text-amber-400 shrink-0" />
                ) : (
                  <Clock className="h-3 w-3 text-amber-400 shrink-0" />
                )}
                <span className="font-medium text-foreground/70 shrink-0">{toolLabel(entry.toolName)}</span>
                <span className="text-muted-foreground/50 shrink-0">·</span>
                <span className="text-muted-foreground truncate">
                  {entry.reasoning
                    ? entry.reasoning.slice(0, 80)
                    : (entry.argsSummary || entry.resultSummary)}
                </span>
                <span className="ml-auto shrink-0 text-muted-foreground/60">
                  {formatTime(new Date(entry.timestamp))}
                </span>
              </div>
            ))}
          </div>
        )}

        {total === 0 && (
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground border-t pt-2">
            <Zap className="h-3 w-3" />
            {isActive ? t('dashboard:atlasWatchingNoActions') : t('dashboard:enableAtlasStartAutonomous')}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
