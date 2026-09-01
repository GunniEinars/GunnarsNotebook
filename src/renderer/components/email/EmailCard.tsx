import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { useToast } from '../ui/toast';
import {
  User,
  Building2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ChevronDown,
  ChevronUp,
  ListTodo,
  ClipboardList,
  Shield,
  CalendarDays,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { CreateEventDialog } from '../calendar/CreateEventDialog';
import type { EmailIntel, EmailSuggestedAction, EmailLinkedItem, EmailStatus } from './types';
import { updateEmailIntel } from './types';
import { ChainSuggestionBanner } from '../registers/ChainSuggestionBanner';
import { getEmailChainSuggestions } from '../../lib/registerChainService';
import { formatDate } from '../../lib/dateFormat';
import { displayEmailStatus, displayEmailUrgency, isResolvedEmail } from '../../lib/emailStatus';

interface EmailCardProps {
  email: EmailIntel;
  onUpdated: () => void;
}

const URGENCY_CONFIG = {
  routine: {
    labelKey: 'registers:emailUrgencyRoutine',
    className: 'bg-muted text-muted-foreground border-border',
    icon: null,
  },
  action_required: {
    labelKey: 'registers:emailUrgencyActionRequired',
    className:
      'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800',
    icon: Clock,
  },
  urgent: {
    labelKey: 'registers:emailUrgencyUrgent',
    className:
      'bg-red-100 text-red-800 border-red-200 dark:bg-red-900/40 dark:text-red-300 dark:border-red-800',
    icon: AlertTriangle,
  },
};

const STATUS_CONFIG: Record<EmailStatus, { labelKey: string; className: string }> = {
  new: {
    labelKey: 'registers:emailStatusNew',
    className:
      'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/40 dark:text-blue-300 dark:border-blue-800',
  },
  noted: {
    labelKey: 'registers:emailStatusNoted',
    className: 'bg-muted text-muted-foreground border-border',
  },
  action_pending: {
    labelKey: 'registers:emailStatusActionPending',
    className:
      'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800',
  },
  resolved: {
    labelKey: 'registers:emailStatusResolved',
    className:
      'bg-green-100 text-green-800 border-green-200 dark:bg-green-900/40 dark:text-green-300 dark:border-green-800',
  },
};

const ACTION_ICONS: Record<string, React.ComponentType<any>> = {
  task: ListTodo,
  rfi: ClipboardList,
  risk: Shield,
  event: CalendarDays,
};

const ACTION_LABEL_KEY: Record<string, string> = {
  task: 'registers:emailActionCreateTask',
  rfi: 'registers:emailActionRaiseRfi',
  risk: 'registers:emailActionFlagRisk',
  event: 'registers:emailActionAddToCalendar',
};

const LINKED_LABEL_KEY: Record<string, string> = {
  task: 'registers:linkedTypeTask',
  rfi: 'registers:linkedTypeRfi',
  risk: 'registers:linkedTypeRisk',
  event: 'registers:linkedTypeEvent',
};

export function EmailCard({ email, onUpdated }: EmailCardProps) {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);
  const [expanded, setExpanded] = useState(false);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Resolve through the vocabulary rather than indexing the map directly. A row
  // carrying a value the register cannot render — `urgency: "medium"` was logged
  // by a tool call that did not validate — made this an `undefined.icon` and took
  // the ENTIRE /emails page to the error boundary, hiding the 17 healthy rows
  // along with the one bad one. A row we cannot classify must still be visible.
  const urgencyCfg = URGENCY_CONFIG[displayEmailUrgency(email.urgency)];
  const statusCfg = STATUS_CONFIG[displayEmailStatus(email.status)];
  const UrgencyIcon = urgencyCfg.icon;

  const setStatus = async (status: EmailStatus) => {
    setUpdatingStatus(true);
    try {
      await updateEmailIntel(email.id, { status });
      onUpdated();
    } catch {
      toast.error(t('registers:updateFailedToast'), t('registers:couldNotUpdateStatus'));
    } finally {
      setUpdatingStatus(false);
    }
  };

  const executeAction = async (action: EmailSuggestedAction) => {
    if (!email.projectId && action.type !== 'event') {
      toast.error(t('registers:noProjectLinkedTitle'), t('registers:linkEmailToProjectFirst'));
      return;
    }
    setExecutingId(action.id);
    try {
      let createdId = '';
      let createdLabel = '';

      if (action.type === 'task') {
        const pf = action.prefilled;
        const taskData: Record<string, any> = {
          projectId: email.projectId,
          title: pf.title || t('registers:emailFollowUpDefaultTitle'),
          status: 'todo',
          priority: pf.priority || 'medium',
          description: pf.description || email.summary,
        };
        if (pf.dueDate) {
          const due = new Date(pf.dueDate).getTime();
          if (due > Date.now()) taskData.dueDate = due;
          // silently drop past dates — AI extracted from an old email
        }
        const created = await tauriAdapter.invoke<any>('task:create', taskData);
        createdId = created?.id || '';
        createdLabel = pf.title || t('registers:linkedTypeTask');
        toast.success(t('registers:taskCreatedToast'), t('registers:itemAddedDetail', { label: createdLabel }));
      }

      else if (action.type === 'rfi') {
        const pf = action.prefilled;
        // Auto-generate RFI number
        const existingRfis = await tauriAdapter.invoke<any[]>('rfi:list', {
          projectId: email.projectId,
        }).catch(() => []);
        const rfiNo = `RFI-${String((existingRfis?.length || 0) + 1).padStart(3, '0')}`;
        const created = await tauriAdapter.invoke<any>('rfi:create', {
          projectId: email.projectId,
          rfiNo,
          subject: pf.subject || t('registers:emailOriginatedRfiDefaultSubject'),
          question: pf.question || '',
          priority: pf.priority || 'medium',
          status: 'draft',
          raisedBy: email.senderName || '',
          sentTo: '',
          dateRaised: Date.now(),
          responseDue: null,
          costImpact: false,
          costNote: '',
          specRef: '',
        });
        createdId = created?.id || '';
        createdLabel = `${rfiNo}: ${pf.subject || t('registers:linkedTypeRfi')}`;
        toast.success(t('registers:rfiCreatedToast'), t('registers:itemAddedDetail', { label: createdLabel }));
      }

      else if (action.type === 'risk') {
        const pf = action.prefilled;
        const created = await tauriAdapter.invoke<any>('risk:create', {
          data: {
            projectId: email.projectId,
            title: pf.title || t('registers:emailFlaggedRiskDefaultTitle'),
            description: pf.description || email.summary,
            category: pf.category || 'other',
            likelihood: pf.likelihood || 2,
            impact: pf.impact || 2,
            status: 'open',
            mitigation: '',
            owner: '',
          },
        });
        createdId = created?.id || '';
        createdLabel = pf.title || t('registers:linkedTypeRisk');
        toast.success(t('registers:riskFlaggedToast'), t('registers:itemAddedToRiskRegisterDetail', { label: createdLabel }));
      }

      // 'event' actions are handled via CreateEventDialog — see renderActionButton()
      else if (action.type === 'event') {
        return; // unreachable — events open the dialog instead
      }

      // Mark action executed and add linked item
      const updatedActions = email.suggestedActions.map((a) =>
        a.id === action.id
          ? { ...a, executed: true, createdId, createdLabel }
          : a
      );
      const newLinked: EmailLinkedItem = {
        type: action.type,
        id: createdId,
        label: createdLabel,
      };
      const updatedLinked = [...email.linkedItems, newLinked];

      // Auto-resolve if all actions executed
      const allDone = updatedActions.every((a) => a.executed);
      const newStatus: EmailStatus = allDone ? 'resolved' : 'action_pending';

      await updateEmailIntel(
        email.id,
        { suggestedActions: updatedActions, linkedItems: updatedLinked, status: newStatus },
      );
      onUpdated();
    } catch (err: any) {
      console.error('[EmailCard] Action failed:', err);
      toast.error(t('registers:actionFailedTitle'), err?.message || t('registers:couldNotCompleteAction'));
    } finally {
      setExecutingId(null);
    }
  };

  // Called by CreateEventDialog's onEventCreated when the user confirms the event form
  const markEventExecuted = async (action: EmailSuggestedAction) => {
    const createdLabel = action.prefilled?.title || t('registers:eventDefaultTitle');
    const updatedActions = email.suggestedActions.map((a) =>
      a.id === action.id ? { ...a, executed: true, createdLabel } : a
    );
    const newLinked: EmailLinkedItem = { type: 'event', id: '', label: createdLabel };
    const updatedLinked = [...email.linkedItems, newLinked];
    const allDone = updatedActions.every((a) => a.executed);
    const newStatus: EmailStatus = allDone ? 'resolved' : 'action_pending';
    try {
      await updateEmailIntel(
        email.id,
        { suggestedActions: updatedActions, linkedItems: updatedLinked, status: newStatus },
      );
      onUpdated();
    } catch {
      // non-critical — event was created, only the email record update failed
    }
  };

  const pendingActions = email.suggestedActions.filter((a) => !a.executed);
  const dateLabel = email.emailDate
    ? formatDate(email.emailDate)
    : formatDate(email.createdAt);

  return (
    <Card className="transition-shadow hover:shadow-md">
      <CardContent className="p-4">
        {/* Top row: urgency + status + date */}
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge className={`text-xs border ${urgencyCfg.className}`}>
              {UrgencyIcon && <UrgencyIcon className="h-3 w-3 mr-1" />}
              {t(urgencyCfg.labelKey)}
            </Badge>
            <Badge className={`text-xs border ${statusCfg.className}`}>
              {t(statusCfg.labelKey)}
            </Badge>
            {email.projectName && (
              <Badge variant="outline" className="text-xs">
                {email.projectName}
              </Badge>
            )}
          </div>
          <span className="text-xs text-muted-foreground shrink-0">{dateLabel}</span>
        </div>

        {/* Sender info */}
        <div className="flex items-start gap-2 mb-2">
          <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
            <User className="h-4 w-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium truncate">
              {email.senderName || email.senderEmail || t('registers:unknownSenderFallback')}
            </p>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {email.senderEmail && (
                <span className="truncate">{email.senderEmail}</span>
              )}
              {email.senderCompany && (
                <>
                  {email.senderEmail && <span>·</span>}
                  <span className="flex items-center gap-1">
                    <Building2 className="h-3 w-3" />
                    {email.senderCompany}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Subject */}
        <p className="text-sm font-semibold mb-2">{email.subject}</p>

        {/* Summary */}
        <p className="text-sm text-muted-foreground leading-relaxed mb-3">
          {email.summary}
        </p>

        {/* Suggested action buttons — only pending ones */}
        {pendingActions.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-3">
            {pendingActions.map((action) => {
              const Icon = ACTION_ICONS[action.type];
              const isRunning = executingId === action.id;
              const pf = action.prefilled || {};

              // Specific title for this action — what will actually be created
              const actionTitle =
                action.type === 'task' ? pf.title :
                action.type === 'rfi'  ? pf.subject :
                action.type === 'risk' ? pf.title :
                action.type === 'event' ? pf.title :
                null;

              // Two-line button label: type (small/muted) + specific title
              const ButtonLabel = () => (
                <span className="flex flex-col items-start text-left min-w-0 max-w-[180px]">
                  <span className="text-[10px] opacity-60 leading-none font-normal">
                    {t(ACTION_LABEL_KEY[action.type])}
                  </span>
                  <span className="text-xs font-medium leading-snug truncate w-full">
                    {actionTitle || action.reason || t(ACTION_LABEL_KEY[action.type])}
                  </span>
                </span>
              );

              // Event actions open the calendar dialog — user sets date/time before creating
              if (action.type === 'event') {
                const parsedDate = pf.startDate ? new Date(pf.startDate) : undefined;
                const prefilledDate = parsedDate && parsedDate.getTime() > Date.now() ? parsedDate : undefined;
                return (
                  <CreateEventDialog
                    key={action.id}
                    selectedDate={prefilledDate}
                    initialTitle={pf.title || ''}
                    initialDescription={pf.description || email.summary}
                    projectId={email.projectId || undefined}
                    onEventCreated={() => markEventExecuted(action)}
                    trigger={
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-auto py-1.5 px-3 text-xs gap-1.5 items-start"
                        title={action.reason}
                      >
                        <CalendarDays className="h-3 w-3 mt-0.5 shrink-0" />
                        <ButtonLabel />
                      </Button>
                    }
                  />
                );
              }

              return (
                <Button
                  key={action.id}
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 px-3 text-xs gap-1.5 items-start"
                  disabled={executingId !== null}
                  onClick={() => executeAction(action)}
                  title={action.reason}
                >
                  {isRunning ? (
                    <Loader2 className="h-3 w-3 mt-0.5 shrink-0 animate-spin" />
                  ) : (
                    <Icon className="h-3 w-3 mt-0.5 shrink-0" />
                  )}
                  <ButtonLabel />
                </Button>
              );
            })}
          </div>
        )}

        {/* Linked items (created artifacts) */}
        {email.linkedItems.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-3">
            <span className="text-xs text-muted-foreground self-center">{t('registers:linkedColonLabel')}</span>
            {email.linkedItems.map((item, i) => (
              <Badge
                key={i}
                variant="secondary"
                className="text-xs gap-1 cursor-default"
              >
                <ExternalLink className="h-2.5 w-2.5" />
                {t(LINKED_LABEL_KEY[item.type])}: {item.label}
              </Badge>
            ))}
          </div>
        )}

        {/* Footer: expand toggle + status actions */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/50">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs text-muted-foreground gap-1"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? (
              <>
                <ChevronUp className="h-3 w-3" />
                {t('registers:hideEmailButton')}
              </>
            ) : (
              <>
                <ChevronDown className="h-3 w-3" />
                {t('registers:viewEmailButton')}
              </>
            )}
          </Button>

          <div className="flex items-center gap-1">
            {displayEmailStatus(email.status) !== 'noted' && !isResolvedEmail(email.status) && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-muted-foreground gap-1"
                disabled={updatingStatus}
                onClick={() => setStatus('noted')}
              >
                <CheckCircle2 className="h-3 w-3" />
                {t('registers:markNotedButton')}
              </Button>
            )}
            {!isResolvedEmail(email.status) && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-muted-foreground gap-1"
                disabled={updatingStatus}
                onClick={() => setStatus('resolved')}
              >
                <CheckCircle2 className="h-3 w-3" />
                {t('registers:resolveButton')}
              </Button>
            )}
            {isResolvedEmail(email.status) && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-muted-foreground gap-1"
                disabled={updatingStatus}
                onClick={() => setStatus('new')}
              >
                {t('registers:reopenButton')}
              </Button>
            )}
          </div>
        </div>

        {/* Chain suggestions — visible when urgent/action_required */}
        <ChainSuggestionBanner
          suggestions={getEmailChainSuggestions(email)}
          onExecuted={() => onUpdated()}
        />

        {/* Expanded: raw email text */}
        {expanded && (
          <div className="mt-3 rounded-md bg-muted/50 border border-border p-3">
            <p className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
              {t('registers:originalEmailTitle')}
            </p>
            <pre className="text-xs text-muted-foreground whitespace-pre-wrap font-mono leading-relaxed max-h-64 overflow-y-auto">
              {email.rawText}
            </pre>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
