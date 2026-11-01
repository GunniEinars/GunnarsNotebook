/**
 * ONE ATLAS Increment 1D — the meeting→task-proposal chat handoff card.
 *
 * Renders the meeting the APPLICATION resolved for a review request and gives
 * access to the EXISTING P-11 surface. It owns no proposal list, no approve or
 * reject control, no evidence renderer and no receipt — duplicating any of
 * those would create a second approval interface, which is exactly what the
 * increment forbids.
 *
 * Two safety properties live here:
 *   • persisted chat metadata is a POINTER, never authority — the meeting and
 *     its project are re-read from the database before the card is enabled and
 *     again when the review is opened;
 *   • opening the review NEVER starts an automatic extraction. The P-11 panel
 *     is mounted with `autoRunIfEmpty={false}`, so a provider call happens only
 *     after the user presses its own "Find tasks" control — and that call goes
 *     through P-10's existing consent gate.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CalendarDays, FileSearch, Loader2 } from 'lucide-react';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';
import { MeetingTaskProposalReview } from '../meetings/MeetingTaskProposalReview';
import {
  handoffDayLabel,
  readMeetingReviewHandoff,
  revalidateMeetingReviewHandoff,
  type MeetingHandoffRevalidationDeps,
  type MeetingHandoffStaleReason,
  type MeetingReviewHandoffV1,
} from '../../lib/meetingTaskHandoff';

interface ReadyState {
  meetingId: string;
  projectId: string;
  meetingTitle: string;
  meetingDate: string;
  projectName: string;
}

type HandoffState =
  | { phase: 'checking' }
  | { phase: 'ready'; target: ReadyState }
  | { phase: 'unavailable'; reason: MeetingHandoffStaleReason };

const STALE_KEY: Record<MeetingHandoffStaleReason, string> = {
  'meeting-deleted': 'project:mhStaleMeetingDeleted',
  'meeting-project-changed': 'project:mhStaleProjectChanged',
  'project-deleted': 'project:mhStaleProjectDeleted',
  unreadable: 'project:mhStaleUnreadable',
};

export function MeetingReviewHandoff({
  handoff: rawHandoff,
  deps,
}: {
  handoff: unknown;
  deps?: MeetingHandoffRevalidationDeps;
}) {
  const { t } = useTranslation(['project', 'common']);
  const handoff: MeetingReviewHandoffV1 | null = useMemo(
    () => readMeetingReviewHandoff(rawHandoff),
    [rawHandoff]
  );
  const [state, setState] = useState<HandoffState>({ phase: 'checking' });
  const [open, setOpen] = useState(false);

  const validate = useCallback(async () => {
    if (!handoff) {
      return { ok: false as const, reason: 'unreadable' as const };
    }
    return await revalidateMeetingReviewHandoff(handoff, deps);
  }, [deps, handoff]);

  useEffect(() => {
    if (!handoff) return undefined;
    let cancelled = false;
    setState({ phase: 'checking' });
    void validate().then((result) => {
      if (cancelled) return;
      setState(
        result.ok
          ? {
              phase: 'ready',
              target: {
                meetingId: String(result.meeting.id),
                projectId: handoff.projectId,
                meetingTitle: result.meetingTitle,
                meetingDate: result.meetingDate,
                projectName: result.projectName,
              },
            }
          : { phase: 'unavailable', reason: result.reason }
      );
    });
    return () => {
      cancelled = true;
    };
  }, [handoff, validate]);

  if (!handoff) return null;

  const openReview = async () => {
    const result = await validate();
    if (!result.ok) {
      setState({ phase: 'unavailable', reason: result.reason });
      return;
    }
    setState({
      phase: 'ready',
      target: {
        meetingId: String(result.meeting.id),
        projectId: handoff.projectId,
        meetingTitle: result.meetingTitle,
        meetingDate: result.meetingDate,
        projectName: result.projectName,
      },
    });
    setOpen(true);
  };

  const day = handoffDayLabel(handoff);

  return (
    <Card className="mt-3" data-testid="meeting-review-handoff" data-state={state.phase}>
      <CardContent className="p-3 space-y-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          <CalendarDays className="h-4 w-4 text-primary" />
          {t('project:mhTitle')}
        </div>

        <div className="text-xs text-muted-foreground space-y-0.5">
          <div>
            {t('project:mhProjectLabel')} <span className="text-foreground">{handoff.projectName || handoff.projectId}</span>
          </div>
          <div>
            {t('project:mhMeetingLabel')}{' '}
            <span className="text-foreground">
              {handoff.meetingTitle}
              {day ? ` — ${day}` : ''}
            </span>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">{t('project:mhNoWorkYet')}</p>

        {state.phase === 'checking' ? (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {t('project:mhChecking')}
          </div>
        ) : state.phase === 'unavailable' ? (
          <div
            className="rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive space-y-1"
            data-testid="meeting-review-handoff-unavailable"
            data-reason={state.reason}
          >
            <div className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5" />
              {t('project:mhUnavailableTitle')}
            </div>
            <div>{t(STALE_KEY[state.reason])}</div>
            <div>{t('project:mhUnavailableHint')}</div>
          </div>
        ) : (
          <Button
            size="sm"
            className="h-8 text-xs gap-1.5"
            data-testid="meeting-review-handoff-open"
            onClick={() => void openReview()}
          >
            <FileSearch className="h-3.5 w-3.5" />
            {t('project:mhOpenReview')}
          </Button>
        )}

        <MeetingTaskProposalReview
          open={open}
          onOpenChange={setOpen}
          meeting={
            state.phase === 'ready'
              ? {
                  id: state.target.meetingId,
                  title: state.target.meetingTitle,
                  date: state.target.meetingDate,
                  projectId: state.target.projectId,
                }
              : null
          }
          projectName={state.phase === 'ready' ? state.target.projectName : ''}
          // An explicit handoff must never start a provider call by itself.
          // Extraction stays the user's deliberate action inside P-11.
          autoRunIfEmpty={false}
        />
      </CardContent>
    </Card>
  );
}
