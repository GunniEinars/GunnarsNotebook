/**
 * The morning briefing: what changed since I last looked, and what needs me.
 *
 * Every line is counted from rows that exist — communications, pending
 * proposals, Mission states, today's events, open risks. There is no score, no
 * synthesised judgement and no executive summary, because a briefing a PM has to
 * verify is worse than no briefing: it costs attention and returns doubt.
 *
 * Read-only. Nothing here mutates anything, and the proposals it names are acted
 * on in the New project information surface, not here.
 */

import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CalendarDays, Mail, ShieldCheck, Sun } from 'lucide-react';
import { formatDate, formatTime } from '../../lib/dateFormat';
import { buildMorningBriefing } from '../../lib/communications';
import { appError } from '../../store/useLogStore';
import { DATA_CHANGED_EVENT } from '../../lib/constants';
import type { MorningBriefing } from '../../lib/communications';

export function MorningBriefingCard() {
  const { t } = useTranslation(['briefing', 'common']);
  const [briefing, setBriefing] = React.useState<MorningBriefing | null>(null);
  const [loading, setLoading] = React.useState(true);
  const hasLoadedRef = React.useRef(false);

  const load = React.useCallback(async () => {
    try {
      setBriefing(await buildMorningBriefing());
    } catch (e) {
      // A refresh that re-runs on DATA_CHANGED must not toast-spam; the in-app
      // log is the right surface for a background read failure.
      appError('[Briefing]', 'Could not build the morning briefing', { error: String(e) });
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
    const handler = () => void load();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  if (loading && !hasLoadedRef.current) {
    return (
      <section className="rounded-xl border bg-card p-5" data-testid="morning-briefing">
        <p className="text-sm text-muted-foreground">{t('briefing:loading')}</p>
      </section>
    );
  }
  if (!briefing) return null;

  const nothingNew =
    briefing.communicationsProcessed === 0 &&
    briefing.proposedChanges.length === 0 &&
    briefing.needsClassification.length === 0;

  return (
    <section className="rounded-xl border bg-card p-5 space-y-4" data-testid="morning-briefing">
      <div className="flex items-center gap-2">
        <Sun className="h-5 w-5 text-amber-500/80" />
        <h2 className="text-lg font-semibold">{t('briefing:title')}</h2>
        <span className="text-xs text-muted-foreground">{formatDate(Date.now())}</span>
      </div>

      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
          {t('briefing:sinceYesterday')}
        </p>
        {nothingNew ? (
          <p className="mt-1 text-sm text-muted-foreground">{t('briefing:nothingChanged')}</p>
        ) : (
          <ul className="mt-1 space-y-0.5 text-sm" data-testid="briefing-since">
            <li className="flex items-center gap-2">
              <Mail className="h-3.5 w-3.5 text-muted-foreground" />
              {t('briefing:emailsProcessed', { n: briefing.communicationsProcessed - briefing.meetingsProcessed })}
            </li>
            {briefing.meetingsProcessed > 0 ? (
              <li className="flex items-center gap-2">
                <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
                {t('briefing:meetingsReviewed', { n: briefing.meetingsProcessed })}
              </li>
            ) : null}
            <li className="flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 text-muted-foreground" />
              {t('briefing:changesDetected', { n: briefing.changesDetected })}
            </li>
          </ul>
        )}
      </div>

      {briefing.needsClassification.length > 0 ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600/80">
            {t('briefing:needsAttention')}
          </p>
          <ul className="mt-1 space-y-1 text-sm" data-testid="briefing-attention">
            <li className="text-muted-foreground">
              {t('briefing:classificationNeeded', { n: briefing.needsClassification.length })}
            </li>
            {/* The MESSAGES, not the proposals. This section is the PM's
                queue; rendering proposed changes under "needs attention" while
                the ambiguous messages were only counted hid the one thing the
                section exists to surface. */}
            {briefing.needsClassification.slice(0, 4).map((item) => (
              <li key={item.communicationId} className="truncate">
                {item.label}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {briefing.proposedChanges.length > 0 ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-sky-600/80">
            {t('briefing:proposedUpdates')}
          </p>
          <ul className="mt-1 space-y-1 text-sm" data-testid="briefing-proposals">
            {briefing.proposedChanges.slice(0, 4).map((change) => (
              <li key={change.proposalId ?? change.communicationId} className="truncate">
                {change.label}
                {change.projectName ? <span className="text-muted-foreground"> · {change.projectName}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
            {t('briefing:responsibilities')}
          </p>
          <ul className="mt-1 space-y-0.5 text-sm" data-testid="briefing-responsibilities">
            <li className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
              {t('briefing:responsibilityNeedsAttention', { n: briefing.responsibilities.needsAttention })}
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground/50" />
              {t('briefing:responsibilityMonitoring', { n: briefing.responsibilities.monitoring })}
            </li>
          </ul>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
            {t('briefing:today')}
          </p>
          {briefing.todayMeetings.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">{t('briefing:noMeetings')}</p>
          ) : (
            <ul className="mt-1 space-y-0.5 text-sm" data-testid="briefing-today">
              {briefing.todayMeetings.slice(0, 5).map((meeting) => (
                <li key={meeting.id} className="flex items-center gap-2 truncate">
                  <span className="font-medium">{formatTime(meeting.startAt)}</span>
                  <span className="truncate">{meeting.title}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {briefing.pulseHeadlines.length > 0 ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
            {t('briefing:pulseHeading')}
          </p>
          <ul className="mt-1 space-y-0.5 text-sm">
            {briefing.pulseHeadlines.slice(0, 3).map((pulse) => (
              <li key={pulse.projectId} className="truncate">
                <span className="font-medium">{pulse.projectName}</span>
                <span className="text-muted-foreground"> — {pulse.headline}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
