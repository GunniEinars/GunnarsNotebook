/**
 * The source of a finding, as the app holds it.
 *
 * "Open email" does NOT try to build an Outlook deep link. An EntryID cannot be
 * turned into a valid `outlook:` URL without the store id and folder path, and a
 * link that fails in WebView2 is worse than no link — it teaches the PM the
 * button does not work. What is shown instead is exactly what Atlas READ, which
 * is the evidence the proposal rests on and therefore the thing a person
 * actually needs to check.
 */

import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { formatDateTime } from '../../lib/dateFormat';
import { ipc } from '../../lib/ipc';
import { appError } from '../../store/useLogStore';
import { otherParticipants, parseStoredAnalysis, senderDisplay } from '../../lib/communications';
import type { Communication } from '../../lib/communications';

interface Props {
  communicationId: string | null;
  onOpenChange: (open: boolean) => void;
}

export function CommunicationDetailDialog({ communicationId, onOpenChange }: Props) {
  const { t } = useTranslation(['communications', 'common']);
  const [communication, setCommunication] = React.useState<Communication | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!communicationId) {
      setCommunication(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void ipc.communication
      .get(communicationId)
      .then((row) => {
        if (!cancelled) setCommunication(row);
      })
      .catch((e) => {
        appError('[Communications]', 'Could not load a communication', { communicationId, error: String(e) });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [communicationId]);

  const analysis = communication ? parseStoredAnalysis(communication.analysisJson) : null;
  const others = communication ? otherParticipants(communication) : [];

  return (
    <Dialog open={!!communicationId} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto" data-testid="communication-detail">
        <DialogHeader>
          <DialogTitle className="pr-6 text-base">
            {communication?.subject || t('communications:sourceDetailTitle')}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {communication
              ? `${communication.kind === 'meeting' ? t('communications:kindMeeting') : t('communications:kindEmail')} · ${formatDateTime(communication.timestamp)}`
              : ''}
          </DialogDescription>
        </DialogHeader>

        {loading && !communication ? (
          <p className="text-sm text-muted-foreground">{t('communications:panelLoading')}</p>
        ) : null}

        {communication ? (
          <div className="space-y-4 text-sm">
            <div className="space-y-1">
              <p className="text-xs uppercase tracking-widest text-muted-foreground/60">
                {t('communications:fromSource')}
              </p>
              <p className="font-medium">
                {senderDisplay(communication) || t('communications:unknownSender')}
              </p>
              {others.length > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t('communications:participants')}: {others.map((p) => p.name || p.email).join(', ')}
                </p>
              ) : null}
            </div>

            {analysis ? (
              <div className="space-y-2">
                <p className="text-xs uppercase tracking-widest text-muted-foreground/60">
                  {t('communications:findingsHeading')}
                </p>
                {analysis.summary ? <p className="text-muted-foreground">{analysis.summary}</p> : null}
                <ul className="space-y-2">
                  {analysis.findings.map((finding, index) => (
                    <li key={`${finding.kind}-${index}`} className="rounded border border-border/60 p-2">
                      <p className="text-[11px] font-medium">
                        {finding.entityLabel || finding.title || finding.kind}
                        {finding.status ? ` → ${finding.status}` : ''}
                        {finding.resolvedDateIso ? ` → ${finding.resolvedDateIso}` : ''}
                      </p>
                      <p className="mt-0.5 text-[11px] italic text-muted-foreground/80">“{finding.evidence}”</p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground/50">
                        {finding.infoReason || t('communications:infoOnly')}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {communication.analysisState === 'failed'
                  ? t('communications:readingFailed')
                  : t('communications:waitingForReading')}
              </p>
            )}

            <div className="space-y-1">
              <p className="text-xs uppercase tracking-widest text-muted-foreground/60">
                {t('communications:sourceText')}
              </p>
              <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded border border-border/60 bg-muted/20 p-2 text-[11px] leading-relaxed">
                {communication.bodyText || '—'}
              </pre>
            </div>

            <p className="text-[10px] text-muted-foreground/50">{t('communications:readOnlyNotice')}</p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
