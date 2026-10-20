import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { DatePicker } from '../ui/date-picker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';
import { useToast } from '../ui/toast';
import type { CalendarEvent, EventType, Project } from '@/shared/types';
import { Trash2, FileText } from 'lucide-react';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { emitDataChanged } from '../../lib/toolExecutor';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { MeetingMinutesDialog } from '../meetings/MeetingMinutesDialog';
import { readRecurrence, recurrenceForWrite } from '../../lib/eventRecurrence';
import { occurrenceKey } from '../../lib/eventEditability';

interface EditEventDialogProps {
  event: CalendarEvent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEventUpdated?: () => void;
  onEventDeleted?: () => void;
}

type RepeatFreq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export function EditEventDialog({
  event,
  open,
  onOpenChange,
  onEventUpdated,
  onEventDeleted,
}: EditEventDialogProps) {
  const { t } = useTranslation(['calendar', 'project', 'common']);
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [minutesOpen, setMinutesOpen] = useState(false);

  const [title, setTitle] = useState(event.title);
  const [description, setDescription] = useState(event.description || '');
  const [type, setType] = useState<EventType>(event.type);
  const [projectId, setProjectId] = useState<string>(event.projectId || 'none');
  const [startDate, setStartDate] = useState<Date | undefined>(undefined);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');

  // Recurrence state
  const [repeatEnabled, setRepeatEnabled] = useState(false);
  const [repeatFreq, setRepeatFreq] = useState<RepeatFreq>('weekly');
  const [repeatEnds, setRepeatEnds] = useState<'never' | 'on'>('never');
  const [repeatUntil, setRepeatUntil] = useState<Date | undefined>(undefined);

  // Helper to convert minutes since midnight to HH:MM format
  const formatMinutesAsTime = (minutes: number): string => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  };

  useEffect(() => {
    if (open) {
      setTitle(event.title);
      setDescription(event.description || '');
      setType(event.type);
      setProjectId(event.projectId || 'none');

      const start = new Date(event.startDate);
      setStartDate(start);
      setStartTime(formatMinutesAsTime(event.startTime));
      setEndTime(formatMinutesAsTime(event.endTime));

      // Initialize recurrence from event — through the one reader, so a row
      // saved with the legacy `{freq, until}` keys still prefills correctly.
      const rec = readRecurrence(event.recurrence);
      if (rec) {
        setRepeatEnabled(true);
        setRepeatFreq(rec.frequency as RepeatFreq);
        if (rec.endDate !== null) {
          setRepeatEnds('on');
          setRepeatUntil(new Date(rec.endDate));
        } else {
          setRepeatEnds('never');
          setRepeatUntil(undefined);
        }
      } else {
        setRepeatEnabled(false);
        setRepeatFreq('weekly');
        setRepeatEnds('never');
        setRepeatUntil(undefined);
      }

      loadProjects();
    }
  }, [open, event]);

  const loadProjects = async () => {
    try {
      const list = await tauriAdapter.invoke<Project[]>('project:list', undefined);
      setProjects(list || []);
    } catch (error) {
      console.error('Failed to load projects:', error);
      toast.error(t('calendar:failedToLoadProjects'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (loading) {
      console.log('[EditEventDialog] Submit already in progress, ignoring duplicate');
      return;
    }

    if (!startDate) return;
    setLoading(true);

    try {
      const [startH, startM] = startTime.split(':').map(Number);
      const [endH, endM] = endTime.split(':').map(Number);

      const startDateTime = new Date(startDate);
      startDateTime.setHours(startH, startM, 0, 0);

      const endDateTime = new Date(startDate);
      endDateTime.setHours(endH, endM, 0, 0);

      const startTimeMinutes = startH * 60 + startM;
      const endTimeMinutes = endH * 60 + endM;

      // Same canonical shape as CreateEventDialog — see eventRecurrence.ts.
      const recurrence = recurrenceForWrite(
        repeatEnabled,
        repeatFreq,
        repeatEnds === 'on' && repeatUntil ? repeatUntil.getTime() : null,
      );

      await tauriAdapter.invoke<any>('event_update', {
        id: event.id,
        data: {
          title,
          description,
          type,
          projectId: projectId === 'none' ? null : projectId,
          startDate: startDateTime.getTime(),
          endDate: endDateTime.getTime(),
          startTime: startTimeMinutes,
          endTime: endTimeMinutes,
          recurrence,
        },
      });

      toast.success(t('calendar:eventUpdatedToast'));
      onOpenChange(false);
      onEventUpdated?.();
    } catch (error) {
      console.error('Failed to update event:', error);
      toast.error(t('calendar:updateFailedToast'), t('calendar:couldNotUpdateEvent'));
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    setLoading(true);
    try {
      await tauriAdapter.invoke<any>('event_delete', event.id);
      onOpenChange(false);
      emitDataChanged({ type: 'event', action: 'delete', id: event.id });
      onEventDeleted?.();
      toast.success(t('calendar:eventDeletedToast'), t('calendar:eventDeletedDetail'));
    } catch (error) {
      console.error('Failed to delete event:', error);
      toast.error(t('calendar:deleteFailedToast'), t('calendar:couldNotDeleteEvent'));
    } finally {
      setLoading(false);
      setShowDeleteConfirm(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[525px]">
          <DialogHeader>
            <DialogTitle>{t('calendar:editEventTitle')}</DialogTitle>
            <DialogDescription>
              {t('calendar:editEventDesc')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit}>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="title">{t('calendar:eventTitleRequiredLabel')}</Label>
                <Input
                  id="title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="type">{t('calendar:eventTypeRequiredLabel')}</Label>
                  <Select value={type} onValueChange={(value) => setType(value as EventType)}>
                    <SelectTrigger id="type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="meeting">{t('calendar:eventTypeMeetingEmoji')}</SelectItem>
                      <SelectItem value="deadline">{t('calendar:eventTypeDeadlineEmoji')}</SelectItem>
                      <SelectItem value="milestone">{t('calendar:eventTypeMilestoneEmoji')}</SelectItem>
                      <SelectItem value="reminder">{t('calendar:eventTypeReminderEmoji')}</SelectItem>
                      <SelectItem value="other">{t('calendar:eventTypeOtherEmoji')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="project">{t('calendar:linkToProjectLabel')}</Label>
                  <Select value={projectId} onValueChange={setProjectId}>
                    <SelectTrigger id="project">
                      <SelectValue placeholder={t('calendar:noProjectPlaceholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('calendar:noneOption')}</SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="startDate">{t('calendar:dateRequiredLabel')}</Label>
                <DatePicker
                  id="startDate"
                  date={startDate}
                  setDate={setStartDate}
                  placeholder={t('calendar:selectDatePlaceholder')}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="startTime">{t('calendar:startTimeLabel')}</Label>
                  <Input
                    id="startTime"
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                  />
                </div>

                <div className="grid gap-2">
                  <Label htmlFor="endTime">{t('calendar:endTimeLabel')}</Label>
                  <Input
                    id="endTime"
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                  />
                </div>
              </div>

              {/* Recurrence section */}
              <div className="grid gap-3 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <Label htmlFor="repeat-toggle" className="cursor-pointer">
                    {t('calendar:repeatLabel')}
                  </Label>
                  <Switch
                    id="repeat-toggle"
                    checked={repeatEnabled}
                    onCheckedChange={setRepeatEnabled}
                  />
                </div>

                {repeatEnabled && (
                  <>
                    <div className="grid gap-2">
                      <Label>{t('calendar:frequencyLabel')}</Label>
                      <Select
                        value={repeatFreq}
                        onValueChange={(v) => setRepeatFreq(v as RepeatFreq)}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="daily">{t('calendar:recurrenceDaily')}</SelectItem>
                          <SelectItem value="weekly">{t('calendar:recurrenceWeekly')}</SelectItem>
                          <SelectItem value="monthly">{t('calendar:recurrenceMonthly')}</SelectItem>
                          <SelectItem value="yearly">{t('calendar:recurrenceYearly')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="grid gap-2">
                      <Label>{t('calendar:endsLabel')}</Label>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant={repeatEnds === 'never' ? 'default' : 'outline'}
                          onClick={() => setRepeatEnds('never')}
                        >
                          {t('calendar:neverButton')}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={repeatEnds === 'on' ? 'default' : 'outline'}
                          onClick={() => setRepeatEnds('on')}
                        >
                          {t('calendar:onDateButton')}
                        </Button>
                      </div>
                    </div>

                    {repeatEnds === 'on' && (
                      <div className="grid gap-2">
                        <Label>{t('calendar:endDateLabel')}</Label>
                        <DatePicker
                          date={repeatUntil}
                          setDate={setRepeatUntil}
                          placeholder={t('calendar:selectEndDatePlaceholder')}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="grid gap-2">
                <Label htmlFor="description">{t('common:description')}</Label>
                <Textarea
                  id="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                />
              </div>
            </div>

            <DialogFooter className="flex flex-col gap-2 sm:flex-row sm:justify-between sm:items-center">
              <div className="flex gap-2 items-center">
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive hover:text-destructive hover:bg-destructive/10"
                  onClick={() => setShowDeleteConfirm(true)}
                  disabled={loading}
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  {t('common:delete')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="gap-1.5 text-purple-600 border-purple-200 hover:bg-purple-50 dark:text-purple-400 dark:border-purple-800 dark:hover:bg-purple-950/30"
                  onClick={() => setMinutesOpen(true)}
                  disabled={loading}
                >
                  <FileText className="h-4 w-4" />
                  {t('project:miFundargerdButton')}
                </Button>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpenChange(false)}
                  disabled={loading}
                >
                  {t('common:cancel')}
                </Button>
                <Button type="submit" disabled={loading || !title || !startDate}>
                  {loading ? t('calendar:updatingEllipsis') : t('calendar:updateEventButton')}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        title={t('calendar:deleteEventTitle')}
        description={t('calendar:deleteEventConfirmGeneric')}
        onConfirm={handleDelete}
        confirmText={t('common:delete')}
        variant="destructive"
      />

      {minutesOpen && (() => {
        const effectiveProjectId = projectId === 'none' ? '' : projectId;
        const selectedProj = projects.find(p => p.id === effectiveProjectId);
        const prefillDate = startDate
          ? startDate.toISOString().slice(0, 10)
          : new Date(event.startDate).toISOString().slice(0, 10);
        return (
          <MeetingMinutesDialog
            open={minutesOpen}
            onOpenChange={setMinutesOpen}
            projectId={effectiveProjectId}
            projectName={selectedProj?.name ?? ''}
            projectNr={(selectedProj as any)?.projectNr ?? ''}
            prefillEvent={{ title, date: prefillDate }}
            sourceEventId={occurrenceKey(event)}
            onSaved={() => setMinutesOpen(false)}
          />
        );
      })()}
    </>
  );
}
