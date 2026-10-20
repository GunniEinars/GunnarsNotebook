import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import type { CalendarEvent } from '@/shared/types';
import { Clock, Calendar as CalendarIcon, Edit2, Trash2, RefreshCw, Lock } from 'lucide-react';
import { format } from 'date-fns';
import { Button } from '../ui/button';
import { EditEventDialog } from './EditEventDialog';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useToast } from '../ui/toast';
import { emitDataChanged } from '../../lib/toolExecutor';
import { eventTypeColors } from '../../lib/statusColors';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { readRecurrence } from '../../lib/eventRecurrence';
import { eventEditability } from '../../lib/eventEditability';

interface EventListProps {
  events: CalendarEvent[];
  selectedDate?: Date;
  selectedEventId?: string | null;
  onEventSelect?: (event: CalendarEvent) => void;
  onEventUpdated?: () => void;
  onEventDeleted?: (eventId?: string) => void;
}

const eventTypeConfig = eventTypeColors;

const EVENT_TYPE_LABEL_KEY: Record<string, string> = {
  meeting: 'calendar:eventTypeMeetingEmoji',
  deadline: 'calendar:eventTypeDeadlineEmoji',
  milestone: 'calendar:eventTypeMilestoneEmoji',
  reminder: 'calendar:eventTypeReminderEmoji',
  other: 'calendar:eventTypeOtherEmoji',
};

function getRecurrenceLabelKey(recurrence: NonNullable<CalendarEvent['recurrence']>): string {
  // Through the one reader, so a row saved before the field-name fix still
  // shows "Weekly" rather than the generic "Recurring" fallback.
  const rule = readRecurrence(recurrence);
  if (!rule) return 'calendar:recurrenceRecurring';
  const keys: Record<string, string> = {
    daily: 'calendar:recurrenceDaily',
    weekly: 'calendar:recurrenceWeekly',
    monthly: 'calendar:recurrenceMonthly',
    yearly: 'calendar:recurrenceYearly',
  };
  return keys[rule.frequency] || 'calendar:recurrenceRecurring';
}

export function EventList({
  events,
  selectedDate,
  selectedEventId,
  onEventSelect,
  onEventUpdated,
  onEventDeleted,
}: EventListProps) {
  const { t } = useTranslation(['calendar', 'common']);
  const toast = useToast();
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [deletingEvent, setDeletingEvent] = useState<CalendarEvent | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    if (!deletingEvent) return;
    const eventId = deletingEvent.id;
    const eventTitle = deletingEvent.title;
    console.log('[EventList] Deleting event — id:', eventId, 'title:', eventTitle);
    setIsDeleting(true);
    try {
      const rowsAffected = await tauriAdapter.invoke<number>('event_delete', eventId);
      console.log(
        '[EventList] event:delete result — rows affected:',
        rowsAffected,
        'for id:',
        eventId
      );
      emitDataChanged({ type: 'event', action: 'delete', id: eventId });
      setDeletingEvent(null);
      toast.success(t('calendar:eventDeletedToast'), t('calendar:eventDeletedDetail'));
      onEventDeleted?.(eventId);
    } catch (error) {
      console.error('[EventList] Failed to delete event:', error);
      toast.error(t('calendar:deleteFailedToast'), t('calendar:couldNotDeleteEvent'));
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredEvents = selectedDate
    ? events.filter((event) => {
        const eventDate = new Date(event.startDate);
        return (
          eventDate.getFullYear() === selectedDate.getFullYear() &&
          eventDate.getMonth() === selectedDate.getMonth() &&
          eventDate.getDate() === selectedDate.getDate()
        );
      })
    : events;

  const sortedEvents = [...filteredEvents].sort(
    (a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime()
  );

  if (sortedEvents.length === 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="text-center py-12 rounded-lg border border-dashed border-muted-foreground/25"
      >
        <CalendarIcon className="mx-auto h-12 w-12 text-gray-400" />
        <h3 className="mt-2 text-sm font-semibold text-gray-900">
          {selectedDate ? t('calendar:noEventsOnDate') : t('calendar:noEventsScheduled')}
        </h3>
        <p className="mt-1 text-sm text-gray-500">
          {selectedDate
            ? t('calendar:clickNewEventOnDate')
            : t('calendar:clickNewEventFirst')}
        </p>
      </div>
    );
  }

  // Helper to convert minutes since midnight to HH:MM format
  const formatMinutesAsTime = (minutes: number): string => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  };

  return (
    <div className="space-y-3">
      {sortedEvents.map((event) => {
        const eventType = eventTypeConfig[event.type] || eventTypeConfig.other;
        const startDate = new Date(event.startDate);
        const edit = eventEditability(event);
        const isSelected = selectedEventId === event.id;
        const select = () => onEventSelect?.(event);

        return (
          <Card
            key={event.id}
            className={[
              'transition-all',
              isSelected ? 'ring-2 ring-primary border-primary' : 'hover:shadow-md',
            ].join(' ')}
          >
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-4">
                {/* The selectable region is the CONTENT, so the edit/delete
                    controls are siblings rather than nested inside a
                    role="button" (nested interactive elements confuse AT). */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={select}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      select();
                    }
                  }}
                  className="flex-1 min-w-0 text-left cursor-pointer rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <h3 className="font-semibold truncate">{event.title}</h3>
                    <Badge className={eventType.color} variant="outline">
                      {t(EVENT_TYPE_LABEL_KEY[event.type] ?? 'calendar:eventTypeOtherEmoji')}
                    </Badge>
                    {event.recurrence && (
                      <Badge variant="outline" className="text-xs gap-1">
                        <RefreshCw className="h-2.5 w-2.5" />
                        {t(getRecurrenceLabelKey(event.recurrence))}
                      </Badge>
                    )}
                  </div>

                  {event.description && (
                    <p className="text-sm text-muted-foreground mb-2 line-clamp-2">
                      {event.description}
                    </p>
                  )}

                  <div className="flex items-center gap-4 text-xs text-muted-foreground">
                    <div className="flex items-center gap-1">
                      <CalendarIcon className="h-3 w-3" />
                      <span>{format(startDate, 'MMM dd, yyyy')}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      <span>
                        {formatMinutesAsTime(event.startTime)} -{' '}
                        {formatMinutesAsTime(event.endTime)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-2">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={!edit.editable}
                    title={edit.editable ? t('calendar:editEventTitle') : t(`calendar:${edit.reasonKey}`)}
                    aria-label={edit.editable ? t('calendar:editEventTitle') : t(`calendar:${edit.reasonKey}`)}
                    onClick={() => { if (edit.editable) setEditingEvent(event); }}
                  >
                    {edit.editable ? <Edit2 className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                    disabled={!edit.editable}
                    title={edit.editable ? t('common:delete') : t(`calendar:${edit.reasonKey}`)}
                    aria-label={edit.editable ? t('common:delete') : t(`calendar:${edit.reasonKey}`)}
                    onClick={() => { if (edit.editable) setDeletingEvent(event); }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}

      {editingEvent && (
        <EditEventDialog
          event={editingEvent}
          open={!!editingEvent}
          onOpenChange={(open) => !open && setEditingEvent(null)}
          onEventUpdated={() => {
            setEditingEvent(null);
            onEventUpdated?.();
          }}
          onEventDeleted={() => {
            const deletedId = editingEvent?.id;
            setEditingEvent(null);
            onEventDeleted?.(deletedId);
          }}
        />
      )}

      <ConfirmDialog
        open={!!deletingEvent}
        onOpenChange={(open) => !open && setDeletingEvent(null)}
        title={t('calendar:deleteEventTitle')}
        description={t('calendar:deleteEventConfirmDescription', { title: deletingEvent?.title })}
        confirmText={t('common:delete')}
        variant="destructive"
        onConfirm={handleDelete}
        loading={isDeleting}
      />
    </div>
  );
}
