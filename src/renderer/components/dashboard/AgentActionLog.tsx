/**
 * AgentActionLog — Chronological list of autonomous agent actions
 *
 * Displays recent actions taken by the autonomous agent with
 * color-coded status indicators (green=success, yellow=approval, red=failed).
 * Entries referencing a specific task show a snooze button (3/7 days).
 */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, AlertTriangle, XCircle, Bot, BellOff, ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '@/shared/utils/cn';
import type { AgentActionLogEntry } from '../../lib/autonomousAgent/types';
import { getActionLog, clearActionLog } from '../../lib/autonomousAgent/reportingLayer';
import { snoozeTask, isTaskSnoozed } from '../../lib/autonomousAgent/snoozeService';
import { eventBus } from '../../lib/eventBus';
import { formatTime } from '../../lib/dateFormat';

const RESULT_STYLES: Record<string, { icon: React.ReactNode; color: string; bg: string }> = {
  success: {
    icon: <CheckCircle2 className="h-3.5 w-3.5" />,
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/10',
  },
  approval_needed: {
    icon: <AlertTriangle className="h-3.5 w-3.5" />,
    color: 'text-amber-400',
    bg: 'bg-amber-500/10',
  },
  failed: {
    icon: <XCircle className="h-3.5 w-3.5" />,
    color: 'text-red-400',
    bg: 'bg-red-500/10',
  },
};

interface AgentActionLogProps {
  maxEntries?: number;
}

export function AgentActionLog({ maxEntries = 20 }: AgentActionLogProps) {
  const { t } = useTranslation(['dashboard', 'common']);
  const [entries, setEntries] = useState<AgentActionLogEntry[]>([]);
  const [snoozedIds, setSnoozedIds] = useState<Set<string>>(new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const toggleReasoning = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const refresh = () => {
    const log = getActionLog().slice(0, maxEntries);
    setEntries(log);
    // Track which relatedTaskIds are currently snoozed for button state
    const snoozed = new Set<string>();
    for (const e of log) {
      if (e.relatedTaskId && isTaskSnoozed(e.relatedTaskId)) {
        snoozed.add(e.relatedTaskId);
      }
    }
    setSnoozedIds(snoozed);
  };

  useEffect(() => {
    refresh();

    const unsub = eventBus.on('agent:autonomous_action', () => refresh());
    const interval = setInterval(refresh, 5000);

    return () => {
      unsub();
      clearInterval(interval);
    };
  }, [maxEntries]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSnooze = (entry: AgentActionLogEntry, days: number) => {
    if (!entry.relatedTaskId) return;
    snoozeTask(entry.relatedTaskId, entry.projectId, entry.argsSummary, days);
    setSnoozedIds((prev) => new Set([...prev, entry.relatedTaskId!]));
  };

  const handleClearLog = () => {
    clearActionLog();
    setEntries([]);
    setSnoozedIds(new Set());
  };

  if (entries.length === 0) {
    return (
      <div className="text-center py-4 text-muted-foreground text-xs">
        <Bot className="h-5 w-5 mx-auto mb-1 opacity-40" />
        {t('dashboard:noAutonomousActions')}
      </div>
    );
  }

  return (
    <div>
    <div className="flex justify-end mb-1">
      <Button
        variant="ghost"
        size="sm"
        onClick={handleClearLog}
        className="h-5 px-1.5 text-[10px] text-muted-foreground/40 hover:text-muted-foreground gap-1"
        title={t('dashboard:clearActionLogTooltip')}
      >
        <Trash2 className="h-2.5 w-2.5" />
        {t('common:clear')}
      </Button>
    </div>
    <ul role="list" className="space-y-1.5 max-h-48 overflow-y-auto">
      {entries.map((entry) => {
        const style = RESULT_STYLES[entry.result] || RESULT_STYLES.failed;
        const timeStr = formatTime(new Date(entry.timestamp));
        const isSnoozed = entry.relatedTaskId ? snoozedIds.has(entry.relatedTaskId) : false;
        const canSnooze = !!entry.relatedTaskId && !isSnoozed;
        const hasReasoning = !!entry.reasoning?.trim();
        const isExpanded = expandedIds.has(entry.id);

        return (
          <li
            key={entry.id}
            className={cn(
              'flex items-start gap-2 px-2.5 py-1.5 rounded-md text-xs',
              style.bg
            )}
          >
            <span className={cn('mt-0.5 shrink-0', style.color)}>{style.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-medium truncate">{entry.toolName.replace(/_/g, ' ')}</span>
                <span className="text-muted-foreground/60 shrink-0">{timeStr}</span>
                {hasReasoning && (
                  <button
                    onClick={() => toggleReasoning(entry.id)}
                    className="ml-auto text-muted-foreground/40 hover:text-muted-foreground/70 transition-colors shrink-0"
                    title={isExpanded ? t('dashboard:hideReasoningTooltip') : t('dashboard:showReasoningTooltip')}
                  >
                    {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                )}
              </div>
              <p className="text-muted-foreground truncate mt-0.5">
                {entry.projectName} · {entry.resultSummary.substring(0, 80)}
              </p>
              {hasReasoning && isExpanded && (
                <p className="text-muted-foreground/60 text-[10px] mt-1 leading-relaxed line-clamp-3 italic">
                  {entry.reasoning}
                </p>
              )}
            </div>
            {/* Snooze button — only shown when this action touched a specific task */}
            {(canSnooze || isSnoozed) && (
              <div className="shrink-0 flex items-center">
                {isSnoozed ? (
                  <span className="text-[10px] text-slate-500 flex items-center gap-0.5">
                    <BellOff className="h-3 w-3" /> {t('dashboard:snoozedLabel')}
                  </span>
                ) : (
                  <div className="flex gap-0.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleSnooze(entry, 3)}
                      className="h-5 px-1 text-[10px] text-slate-400 hover:text-slate-200"
                      title={t('dashboard:snooze3DaysTooltip')}
                    >
                      {t('dashboard:snooze3d')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleSnooze(entry, 7)}
                      className="h-5 px-1 text-[10px] text-slate-400 hover:text-slate-200"
                      title={t('dashboard:snooze7DaysTooltip')}
                    >
                      {t('dashboard:snooze7d')}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
    </div>
  );
}
