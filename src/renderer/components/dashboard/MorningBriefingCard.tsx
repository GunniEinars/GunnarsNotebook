/**
 * The unified JARVIS morning briefing — "Good morning, here is your day".
 *
 * This is the ONE primary daily briefing on the Dashboard. It replaced the old
 * two-panel layout: an AI-Monitor banner that rendered literal Markdown
 * (`## Morning Brief`, `**Active Projects:**`) next to this structured card.
 * The banner's unique data — active projects, overdue and in-progress tasks —
 * is now part of `buildMorningBriefing`'s portfolio snapshot, so there is one
 * fetch path and one briefing state.
 *
 * Every line is counted from rows that exist — communications, pending
 * proposals, Mission states, today's events, open risks, open tasks. There is
 * no score, no synthesised judgement and no executive summary, because a
 * briefing a PM has to verify is worse than no briefing: it costs attention and
 * returns doubt.
 *
 * Read-only. Nothing here mutates anything, and the proposals it names are acted
 * on in the New project information surface, not here.
 */

import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Clock,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { formatDate, formatTime } from '../../lib/dateFormat';
import { buildMorningBriefing } from '../../lib/communications';
import { appError } from '../../store/useLogStore';
import { DATA_CHANGED_EVENT } from '../../lib/constants';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { useAutonomousAgentStore } from '../../store/useAutonomousAgentStore';
import { aiMonitor } from '../../lib/aiMonitor';
import { cn } from '@/shared/utils/cn';
import type { MorningBriefing } from '../../lib/communications';

export type GreetingSlot = 'morning' | 'afternoon' | 'evening';

/**
 * Time-of-day greeting. Morning 05:00–11:59, afternoon 12:00–17:59, evening
 * otherwise. Pure and exported so the boundaries are unit-tested rather than
 * asserted in prose.
 */
export function greetingSlotForHour(hour: number): GreetingSlot {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

const GREETING_KEY: Record<GreetingSlot, string> = {
  morning: 'briefing:greetingMorning',
  afternoon: 'briefing:greetingAfternoon',
  evening: 'briefing:greetingEvening',
};

const LOOP_LABEL_KEY: Record<string, string> = {
  idle: 'dashboard:loopStateIdle',
  observing: 'dashboard:loopStateObserving',
  planning: 'dashboard:loopStatePlanning',
  executing: 'dashboard:loopStateExecuting',
  reporting: 'dashboard:loopStateReporting',
  paused: 'dashboard:loopStatePaused',
  stopped: 'dashboard:loopStateStopped',
};

/** A short, counted summary handed to the opt-in local synthesis. Never shown. */
function focusSummary(briefing: MorningBriefing, now: number): string {
  const p = briefing.portfolio;
  return [
    `Date: ${formatDate(now)}`,
    `Active projects: ${p.activeProjects}${p.activeProjectNames.length ? ` (${p.activeProjectNames.join(', ')})` : ''}`,
    `Open tasks: ${p.openTasks}`,
    `Overdue tasks: ${p.overdueTasks}${p.overdueTaskTitles.length ? ` (${p.overdueTaskTitles.slice(0, 5).join(', ')})` : ''}`,
    `In progress: ${p.inProgressTasks}`,
    `Today's meetings: ${briefing.todayMeetings.length}`,
    `Proposed updates: ${briefing.proposedChanges.length}`,
    `Messages needing a project: ${briefing.needsClassification.length}`,
    `Responsibilities needing attention: ${briefing.responsibilities.needsAttention}`,
    `Open risks: ${briefing.openRisks}`,
  ].join('\n');
}

interface AttentionItem {
  id: string;
  icon: React.ReactNode;
  title: string;
  detail?: string;
  count: number;
  onClick?: () => void;
  tone: 'danger' | 'warning' | 'info';
}

const TONE: Record<AttentionItem['tone'], { icon: string; badge: string }> = {
  danger: { icon: 'bg-red-500/10 text-red-500 ring-red-500/20', badge: 'bg-red-500/10 text-red-600 dark:text-red-400' },
  warning: { icon: 'bg-amber-500/10 text-amber-500 ring-amber-500/20', badge: 'bg-amber-500/10 text-amber-600 dark:text-amber-400' },
  info: { icon: 'bg-sky-500/10 text-sky-500 ring-sky-500/20', badge: 'bg-sky-500/10 text-sky-600 dark:text-sky-400' },
};

function MoreToggle({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {label}
      <ArrowRight className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}

export function MorningBriefingCard() {
  const { t } = useTranslation(['briefing', 'dashboard', 'common']);
  const navigate = useNavigate();
  const morningBriefEnabled = useAiSettingsStore((s) => s.morningBriefEnabled);
  const aiSynthesisEnabled = useAiSettingsStore((s) => s.morningBriefAiSynthesis);
  const monitoringEnabled = useAutonomousAgentStore((s) => s.isEnabled);
  const loopState = useAutonomousAgentStore((s) => s.loopState);
  const pauseReason = useAutonomousAgentStore((s) => s.pauseReason);

  const [briefing, setBriefing] = React.useState<MorningBriefing | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const [focus, setFocus] = React.useState<string | null>(null);
  const hasLoadedRef = React.useRef(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      setBriefing(await buildMorningBriefing());
      setFailed(false);
    } catch (e) {
      // A refresh that re-runs on DATA_CHANGED must not toast-spam; the in-app
      // log is the right surface for a background read failure.
      setFailed(true);
      appError('[Briefing]', 'Could not build the morning briefing', { error: String(e) });
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!morningBriefEnabled) return;
    void load();
    const handler = () => void load();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load, morningBriefEnabled]);

  // Opt-in "AI-Enhanced Brief" — local backend only, rendered as plain text so
  // no Markdown can reach the screen. It never blocks the card: the counted
  // briefing renders first and this appears when (and if) it arrives.
  React.useEffect(() => {
    if (!briefing || !aiSynthesisEnabled) {
      setFocus(null);
      return;
    }
    let cancelled = false;
    void aiMonitor
      .generateBriefingFocus(focusSummary(briefing, Date.now()))
      .then((text) => {
        if (!cancelled) setFocus(text);
      })
      .catch(() => {
        if (!cancelled) setFocus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [briefing, aiSynthesisEnabled]);

  if (!morningBriefEnabled || dismissed) return null;

  const now = Date.now();
  const greetingKey = GREETING_KEY[greetingSlotForHour(new Date(now).getHours())];
  const dateLabel = formatDate(now);

  const monitoringKey = !monitoringEnabled
    ? 'briefing:monitoringOff'
    : loopState === 'paused'
      ? pauseReason === 'automatic'
        ? 'dashboard:loopStateAutoPaused'
        : pauseReason === 'manual'
          ? 'dashboard:loopStateManualPaused'
          : 'dashboard:loopStatePaused'
      : LOOP_LABEL_KEY[loopState] ?? 'dashboard:loopStateStopped';
  const monitoringLive = monitoringEnabled && loopState !== 'paused' && loopState !== 'stopped';
  // P1-03 — a persisted "active" Mission is not proof it is being evaluated.
  // The count is real; the WORD must match the runtime, not the row status.
  const responsibilityCountKey = monitoringLive
    ? 'briefing:responsibilityMonitoring'
    : monitoringEnabled && loopState === 'paused'
      ? 'briefing:responsibilityPaused'
      : 'briefing:responsibilitySaved';

  const header = (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3 sm:gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-500 ring-1 ring-inset ring-amber-500/20">
          <Sun className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl" data-testid="briefing-greeting">
            {t(greetingKey)}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{dateLabel}</p>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <span
          className="hidden items-center gap-1.5 rounded-full border border-border/70 px-2.5 py-1 text-xs text-muted-foreground sm:inline-flex"
          data-testid="briefing-monitoring"
          data-monitoring={monitoringLive ? 'live' : 'idle'}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              monitoringLive ? 'animate-pulse bg-emerald-500' : 'bg-muted-foreground/40',
            )}
            aria-hidden="true"
          />
          {t(monitoringKey)}
        </span>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label={t('briefing:dismiss')}
          className="rounded-md p-1.5 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  if (loading && !hasLoadedRef.current) {
    return (
      <section className="relative overflow-hidden rounded-2xl border bg-card shadow-sm" data-testid="morning-briefing" aria-busy="true">
        <div className="relative space-y-5 p-5 sm:p-6">
          {header}
          <div className="space-y-2" aria-hidden="true">
            <div className="h-3 w-24 animate-pulse rounded bg-muted" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          </div>
          <p className="text-xs text-muted-foreground">{t('briefing:loading')}</p>
        </div>
      </section>
    );
  }

  if (!briefing) {
    return (
      <section className="relative overflow-hidden rounded-2xl border bg-card shadow-sm" data-testid="morning-briefing">
        <div className="relative space-y-4 p-5 sm:p-6">
          {header}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
            <span className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              {t('briefing:failedNotice')}
            </span>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-amber-500/10"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              {t('briefing:retry')}
            </button>
          </div>
        </div>
      </section>
    );
  }

  const p = briefing.portfolio;
  const degraded = briefing.degraded;
  // A failed read must never be presented as "nothing needs you".
  const attentionUnknown = degraded.some((s) =>
    s === 'projects' || s === 'tasks' || s === 'communications' || s === 'missions' || s === 'risks',
  );
  const attentionCount =
    p.overdueTasks +
    briefing.responsibilities.needsAttention +
    briefing.proposedChanges.length +
    briefing.needsClassification.length;
  const hasAttention = attentionCount > 0 || attentionUnknown;
  // A quiet day is the common case and must stay a compact, welcoming brief —
  // not a dashboard panel with an empty section box. The busy layout keeps its
  // full hierarchy; only genuinely empty presentation is collapsed.
  const quietDay = !hasAttention;
  const quietSummary =
    quietDay &&
    !degraded.includes('meetings') &&
    !degraded.includes('communications') &&
    briefing.todayMeetings.length === 0 &&
    briefing.communicationsProcessed === 0 &&
    briefing.changesDetected === 0;

  const items: AttentionItem[] = [];
  if (p.overdueTasks > 0) {
    const titles = p.overdueTaskTitles.slice(0, 3);
    const remaining = p.overdueTaskTitles.length - titles.length;
    items.push({
      id: 'overdue-tasks',
      icon: <AlertCircle className="h-4 w-4" aria-hidden="true" />,
      title: t('briefing:overdueTasks'),
      detail: `${titles.join(' · ')}${remaining > 0 ? ` · ${t('briefing:moreItems', { n: remaining })}` : ''}`,
      count: p.overdueTasks,
      onClick: () => navigate('/tasks?dateFilter=overdue'),
      tone: 'danger',
    });
  }
  if (briefing.responsibilities.needsAttention > 0) {
    items.push({
      id: 'responsibilities',
      icon: <ShieldCheck className="h-4 w-4" aria-hidden="true" />,
      title: t('briefing:responsibilities'),
      detail:
        briefing.responsibilities.monitoring > 0
          ? t(responsibilityCountKey, { n: briefing.responsibilities.monitoring })
          : undefined,
      count: briefing.responsibilities.needsAttention,
      onClick: () => navigate('/activity'),
      tone: 'warning',
    });
  }
  if (briefing.proposedChanges.length > 0) {
    items.push({
      id: 'proposed-updates',
      icon: <Sparkles className="h-4 w-4" aria-hidden="true" />,
      title: t('briefing:proposedUpdates'),
      detail: briefing.proposedChanges
        .slice(0, 3)
        .map((c) => (c.projectName ? `${c.label} · ${c.projectName}` : c.label))
        .join(' · '),
      count: briefing.proposedChanges.length,
      tone: 'info',
    });
  }
  if (briefing.needsClassification.length > 0) {
    items.push({
      id: 'needs-classification',
      icon: <Mail className="h-4 w-4" aria-hidden="true" />,
      title: t('briefing:needsProject'),
      detail: briefing.needsClassification
        .slice(0, 3)
        .map((c) => c.label)
        .join(' · '),
      count: briefing.needsClassification.length,
      tone: 'info',
    });
  }

  const commsKnown = !degraded.includes('communications');
  const meetingsKnown = !degraded.includes('meetings');

  // Only non-zero facts are printed. A quiet day must not become a row of
  // zero-count statistics, and a portfolio with no projects gets one honest
  // sentence instead of "0 active projects · 0 open tasks".
  const statChips: Array<{ id: string; label: string; onClick?: () => void }> = [];
  if (p.activeProjects > 0) {
    statChips.push({
      id: 'active-projects',
      label:
        p.activeProjects === 1
          ? t('briefing:activeProjectsOne', { n: p.activeProjects })
          : t('briefing:activeProjectsOther', { n: p.activeProjects }),
      onClick: () => navigate('/projects'),
    });
  }
  if (p.openTasks > 0) {
    statChips.push({
      id: 'open-tasks',
      label:
        p.openTasks === 1
          ? t('briefing:openTasksOne', { n: p.openTasks })
          : t('briefing:openTasksOther', { n: p.openTasks }),
      onClick: () => navigate('/tasks'),
    });
  }
  if (p.inProgressTasks > 0) {
    statChips.push({ id: 'in-progress', label: t('briefing:inProgressShort', { n: p.inProgressTasks }), onClick: () => navigate('/tasks?status=in-progress') });
  }
  if (!degraded.includes('risks') && briefing.openRisks > 0) {
    statChips.push({
      id: 'open-risks',
      label:
        briefing.openRisks === 1
          ? t('briefing:openRisksOne', { n: briefing.openRisks })
          : t('briefing:openRisksOther', { n: briefing.openRisks }),
      onClick: () => navigate('/risks'),
    });
  }

  return (
    <section
      className="relative overflow-hidden rounded-2xl border bg-card shadow-sm"
      data-testid="morning-briefing"
      data-quiet={quietDay ? 'true' : 'false'}
    >
      {/* Restrained accent — one soft wash, no second identity. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-primary/10 blur-3xl"
      />

      <div className={cn('relative p-5 sm:p-6 lg:p-7', quietDay ? 'space-y-3.5' : 'space-y-5')}>
        {header}

        {failed ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs">
            <span className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {t('briefing:staleNotice')}
            </span>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 px-2 py-0.5 font-medium transition-colors hover:bg-amber-500/10"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              {t('briefing:retry')}
            </button>
          </div>
        ) : null}

        {/* Compact "where the work stands" — reuses the task predicate the KPI
            cards use, so a status count can never masquerade as "open work". */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-testid="briefing-stats">
          {statChips.length > 0 ? (
            statChips.map((chip, index) => (
              <React.Fragment key={chip.id}>
                {index > 0 && <span aria-hidden="true" className="text-muted-foreground/40">·</span>}
                {chip.onClick ? (
                  <button
                    type="button"
                    onClick={chip.onClick}
                    data-testid={`briefing-stat-${chip.id}`}
                    className="rounded px-1 py-0.5 font-medium transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {chip.label}
                  </button>
                ) : (
                  <span data-testid={`briefing-stat-${chip.id}`}>{chip.label}</span>
                )}
              </React.Fragment>
            ))
          ) : (
            <span>{t('briefing:noOpenWork')}</span>
          )}
        </div>

        {/* ── What needs you ── */}
        <div
          className={cn(quietDay ? '' : 'space-y-2.5')}
          data-testid="briefing-attention"
          data-quiet={quietDay ? 'true' : 'false'}
        >
          {quietDay ? (
            // Quiet day: one compact status line. No section heading and no
            // bordered empty box — there is nothing to frame.
            <div
              className="flex items-start gap-2.5 rounded-lg border border-emerald-500/15 bg-emerald-500/[0.05] px-3.5 py-2"
              data-testid="briefing-quiet-status"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
              <p className="min-w-0 text-sm">
                <span className="font-medium">{t('briefing:quietTitle')}</span>{' '}
                <span className="text-muted-foreground">
                  {p.activeProjects === 0 && p.openTasks === 0
                    ? t('briefing:quietHintEmpty')
                    : t('briefing:quietHint')}
                </span>
              </p>
            </div>
          ) : (
            <>
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground/70">
                {t('briefing:needsYou')}
              </h3>
              <ul className="space-y-1.5">
              {items.map((item) => {
                const tone = TONE[item.tone];
                const body = (
                  <>
                    <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset', tone.icon)}>
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="truncate text-sm font-medium">{item.title}</span>
                        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums', tone.badge)}>
                          {item.count}
                        </span>
                      </span>
                      {item.detail ? (
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{item.detail}</span>
                      ) : null}
                    </span>
                    {item.onClick ? (
                      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground/40" aria-hidden="true" />
                    ) : null}
                  </>
                );

                return (
                  <li key={item.id} data-testid={`briefing-item-${item.id}`}>
                    {item.onClick ? (
                      <button
                        type="button"
                        onClick={item.onClick}
                        className="flex w-full items-start gap-3 rounded-xl border border-border/60 bg-background/40 px-3.5 py-2 text-left transition-colors hover:border-border hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {body}
                      </button>
                    ) : (
                      <div className="flex w-full items-start gap-3 rounded-xl border border-border/60 bg-background/40 px-3.5 py-2">
                        {body}
                      </div>
                    )}
                  </li>
                );
              })}

              {attentionUnknown ? (
                <li>
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs">
                    <span className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('briefing:degradedNotice')}
                    </span>
                    <button
                      type="button"
                      onClick={() => void load()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 px-2 py-0.5 font-medium transition-colors hover:bg-amber-500/10"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      {t('briefing:retry')}
                    </button>
                  </div>
                </li>
              ) : null}
              </ul>
            </>
          )}
        </div>

        {/* ── Today + since yesterday ── */}
        {quietSummary ? (
          // Both facts are empty and every source answered: one compact line
          // instead of two labelled columns with nothing under them.
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/60 pt-3 text-sm text-muted-foreground"
            data-testid="briefing-quiet-summary"
          >
            <span className="flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {t('briefing:noMeetings')}
            </span>
            <span className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {t('briefing:nothingChanged')}
            </span>
            <MoreToggle onClick={() => navigate('/calendar')} label={t('briefing:openCalendar')} />
          </div>
        ) : (
        <div className="grid gap-4 border-t border-border/60 pt-3.5 sm:grid-cols-2">
          <div>
            <div className="flex items-center gap-3">
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground/70">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                {t('briefing:today')}
              </h3>
              <MoreToggle onClick={() => navigate('/calendar')} label={t('briefing:openCalendar')} />
            </div>
            {!meetingsKnown ? (
              <p className="mt-1 text-sm text-muted-foreground">{t('briefing:meetingsUnavailable')}</p>
            ) : briefing.todayMeetings.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">{t('briefing:noMeetings')}</p>
            ) : (
              <ul className="mt-1.5 space-y-1" data-testid="briefing-today">
                {briefing.todayMeetings.slice(0, 5).map((meeting) => (
                  <li key={meeting.id} className="flex items-baseline gap-2 text-sm">
                    <span className="shrink-0 font-medium tabular-nums">{formatTime(meeting.startAt)}</span>
                    <span className="min-w-0 truncate">{meeting.title}</span>
                    {meeting.projectName ? (
                      <span className="hidden shrink-0 truncate text-xs text-muted-foreground sm:inline">
                        {meeting.projectName}
                      </span>
                    ) : null}
                  </li>
                ))}
                {briefing.todayMeetings.length > 5 ? (
                  <li className="text-xs text-muted-foreground">
                    {t('briefing:moreItems', { n: briefing.todayMeetings.length - 5 })}
                  </li>
                ) : null}
              </ul>
            )}
          </div>

          <div>
            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground/70">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {t('briefing:sinceYesterday')}
            </h3>
            {!commsKnown ? (
              <p className="mt-1 text-sm text-muted-foreground">{t('briefing:commsUnavailable')}</p>
            ) : briefing.communicationsProcessed === 0 && briefing.changesDetected === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">{t('briefing:nothingChanged')}</p>
            ) : (
              <ul className="mt-1.5 space-y-1 text-sm" data-testid="briefing-since">
                {briefing.communicationsProcessed > 0 ? (
                  <li className="flex items-center gap-2">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    {briefing.communicationsProcessed - briefing.meetingsProcessed === 1
                      ? t('briefing:emailsProcessedOne', {
                          n: briefing.communicationsProcessed - briefing.meetingsProcessed,
                        })
                      : t('briefing:emailsProcessedOther', {
                          n: briefing.communicationsProcessed - briefing.meetingsProcessed,
                        })}
                  </li>
                ) : null}
                {briefing.meetingsProcessed > 0 ? (
                  <li className="flex items-center gap-2">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    {briefing.meetingsProcessed === 1
                      ? t('briefing:meetingsReviewedOne', { n: briefing.meetingsProcessed })
                      : t('briefing:meetingsReviewedOther', { n: briefing.meetingsProcessed })}
                  </li>
                ) : null}
                {briefing.changesDetected > 0 ? (
                  <li className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    {briefing.changesDetected === 1
                      ? t('briefing:changesDetectedOne', { n: briefing.changesDetected })
                      : t('briefing:changesDetectedOther', { n: briefing.changesDetected })}
                  </li>
                ) : null}
              </ul>
            )}
          </div>
        </div>
        )}

        {/* Stored project Pulse headlines. This section existed on the retained
            card and is kept: it is the one place a PM sees the latest reviewed
            project state without opening each project. It never recomputes a
            Pulse — it renders what `app_state` already holds. */}
        {briefing.pulseHeadlines.length > 0 ? (
          <div data-testid="briefing-pulse">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground/70">
              {t('briefing:pulseHeading')}
            </h3>
            <ul className="mt-1.5 space-y-1 text-sm">
              {briefing.pulseHeadlines.slice(0, 3).map((pulse) => (
                <li key={pulse.projectId} className="flex items-baseline gap-2">
                  <span className="shrink-0 font-medium">{pulse.projectName}</span>
                  <span className="min-w-0 truncate text-muted-foreground">— {pulse.headline}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Atlas responsibilities that are merely continuing are context, not
            attention — shown only when there is something to say. */}
        {briefing.responsibilities.monitoring > 0 && briefing.responsibilities.needsAttention === 0 && !degraded.includes('missions') ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="briefing-responsibilities">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {t(responsibilityCountKey, { n: briefing.responsibilities.monitoring })}
          </p>
        ) : null}

        {focus ? (
          <div className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/[0.04] px-4 py-3" data-testid="briefing-focus">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <p className="text-sm leading-relaxed text-foreground/90">{focus}</p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
