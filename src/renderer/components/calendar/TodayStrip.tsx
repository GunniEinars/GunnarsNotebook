/**
 * TodayStrip — horizontal scrollable strip of today's meetings with project health.
 *
 * Health dot colour = overdue task count for the linked project:
 *   green  = 0 overdue (project on track)
 *   amber  = 1–2 overdue (watch)
 *   red    = 3+ overdue (attention needed)
 *
 * Clicking a card selects that event in the CalendarIntelPanel.
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { MapPin, Users, Clock } from 'lucide-react';
import type { CalendarEvent, Project, Task } from '@/shared/types';
import { isCompletedTask } from '../../lib/taskStatus';

interface Props {
  events: CalendarEvent[];
  allTasks: Task[];
  projects: Project[];
  selectedEventId: string | null;
  onEventSelect: (event: CalendarEvent) => void;
}

function healthColor(overdue: number): { dot: string; ring: string } {
  if (overdue === 0) return { dot: 'bg-emerald-500', ring: 'ring-emerald-300 dark:ring-emerald-700' };
  if (overdue <= 2)  return { dot: 'bg-amber-500',   ring: 'ring-amber-300 dark:ring-amber-700' };
  return               { dot: 'bg-red-500',     ring: 'ring-red-300 dark:ring-red-700' };
}

function fmtTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

const TYPE_COLORS: Record<string, string> = {
  meeting:   'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  deadline:  'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  milestone: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  reminder:  'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  other:     'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};

const TYPE_LABEL_KEY: Record<string, string> = {
  meeting: 'calendar:eventTypeMeeting',
  deadline: 'calendar:eventTypeDeadline',
  milestone: 'calendar:eventTypeMilestone',
  reminder: 'calendar:eventTypeReminder',
  other: 'calendar:eventTypeOther',
};

export function TodayStrip({ events, allTasks, projects, selectedEventId, onEventSelect }: Props) {
  const { t } = useTranslation(['calendar']);
  // Compute fresh on each render — computing a Date is trivial and avoids stale date past midnight
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const todayEvents = useMemo(() => {
    return events.filter((e) => {
      const d = new Date(e.startDate); d.setHours(0, 0, 0, 0);
      return d.getTime() === today.getTime();
    }).sort((a, b) => a.startTime - b.startTime);
  }, [events, today]);

  // Overdue count per project
  const overdueByProject = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, number>();
    for (const t of allTasks) {
      if (!t.projectId || isCompletedTask(t)) continue;
      if (t.dueDate && new Date(t.dueDate).getTime() < now) {
        map.set(t.projectId, (map.get(t.projectId) ?? 0) + 1);
      }
    }
    return map;
  }, [allTasks]);

  if (todayEvents.length === 0) {
    return (
      <div className="flex items-center gap-2 px-1 py-2 text-sm text-muted-foreground">
        <Clock className="h-4 w-4" />
        <span>{t('calendar:noMeetingsToday')}</span>
      </div>
    );
  }

  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  return (
    <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-hide" style={{ scrollbarWidth: 'none' }}>
      {todayEvents.map((event, i) => {
        const project = projects.find(p => p.id === event.projectId);
        const overdue = event.projectId ? (overdueByProject.get(event.projectId) ?? 0) : 0;
        const health = healthColor(overdue);
        const isPast = event.endTime < nowMinutes;
        const isNow = event.startTime <= nowMinutes && event.endTime > nowMinutes;
        const isSelected = selectedEventId === event.id;
        const typeCls = TYPE_COLORS[event.type] ?? TYPE_COLORS.other;

        return (
          <motion.button
            key={event.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04 }}
            onClick={() => onEventSelect(event)}
            className={`
              shrink-0 w-[200px] text-left rounded-xl border p-3 transition-all duration-150
              hover:shadow-md hover:-translate-y-0.5
              ${isNow ? 'border-primary bg-primary/5 shadow-sm' : 'bg-card border-border'}
              ${isPast ? 'opacity-60' : ''}
              ${isSelected ? 'ring-2 ring-primary ring-offset-1 ring-offset-background' : ''}
            `}
          >
            {/* Time + status */}
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-muted-foreground">
                {fmtTime(event.startTime)} – {fmtTime(event.endTime)}
              </span>
              {isNow && (
                <span className="flex items-center gap-1 text-[10px] font-bold text-primary">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
                  {t('calendar:nowBadge')}
                </span>
              )}
            </div>

            {/* Title */}
            <div className="text-xs font-semibold line-clamp-2 mb-2 leading-snug">{event.title}</div>

            {/* Footer: project + health */}
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                {project ? (
                  <>
                    <div
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: project.color || '#6366f1' }}
                    />
                    <span className="text-[10px] text-muted-foreground truncate">{project.name}</span>
                  </>
                ) : (
                  <span className="text-[10px] text-muted-foreground">{t('calendar:standaloneLabel')}</span>
                )}
              </div>
              {event.projectId && (
                <div
                  title={overdue === 1 ? t('calendar:overdueTaskTooltipOne', { n: overdue }) : t('calendar:overdueTaskTooltipOther', { n: overdue })}
                  className={`h-2 w-2 rounded-full shrink-0 ${health.dot}`}
                />
              )}
            </div>

            {/* Extra meta */}
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              <span className={`text-[10px] px-1.5 py-0.5 rounded capitalize ${typeCls}`}>{t(TYPE_LABEL_KEY[event.type] ?? 'calendar:eventTypeOther')}</span>
              {event.location && (
                <span className="text-[10px] text-muted-foreground flex items-center gap-0.5 truncate">
                  <MapPin className="h-2.5 w-2.5 shrink-0" />{event.location.slice(0, 18)}
                </span>
              )}
              {event.attendees?.length > 0 && (
                <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                  <Users className="h-2.5 w-2.5" />{event.attendees.length}
                </span>
              )}
            </div>
          </motion.button>
        );
      })}
    </div>
  );
}
