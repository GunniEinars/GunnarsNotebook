import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { DatePicker } from '../ui/date-picker';
import { recurrenceForWrite } from '../../lib/eventRecurrence';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';
import { useToast } from '../ui/toast';
import type { EventType, Project } from '@/shared/types';
import { tauriAdapter } from '../../lib/tauriAdapter';

interface CreateEventDialogProps {
  selectedDate?: Date;
  projectId?: string;
  initialTitle?: string;
  initialDescription?: string;
  onEventCreated?: () => void;
  trigger?: React.ReactNode;
}

type RepeatFreq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export function CreateEventDialog({
  selectedDate,
  projectId: initialProjectId,
  initialTitle,
  initialDescription,
  onEventCreated,
  trigger,
}: CreateEventDialogProps) {
  const { t } = useTranslation(['calendar', 'common']);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<EventType>('meeting');
  const [projectId, setProjectId] = useState<string>(initialProjectId || 'none');
  const [startDate, setStartDate] = useState<Date | undefined>(selectedDate);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');

  // Recurrence state
  const [repeatEnabled, setRepeatEnabled] = useState(false);
  const [repeatFreq, setRepeatFreq] = useState<RepeatFreq>('weekly');
  const [repeatEnds, setRepeatEnds] = useState<'never' | 'on'>('never');
  const [repeatUntil, setRepeatUntil] = useState<Date | undefined>(undefined);

  useEffect(() => {
    if (open) {
      loadProjects();
      if (initialProjectId) setProjectId(initialProjectId);
      if (selectedDate) setStartDate(selectedDate);
      if (initialTitle) setTitle(initialTitle);
      if (initialDescription) setDescription(initialDescription);
    }
  }, [open, initialProjectId, selectedDate, initialTitle, initialDescription]);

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
      console.log('[CreateEventDialog] Submit already in progress, ignoring duplicate');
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

      // The canonical shape the reader and `RecurrenceRule` declare. The old
      // `{freq, until}` keys were never read, so the repeat never happened.
      const recurrence = recurrenceForWrite(
        repeatEnabled,
        repeatFreq,
        repeatEnds === 'on' && repeatUntil ? repeatUntil.getTime() : null,
      );

      await tauriAdapter.invoke<any>('event_create', {
        title,
        description,
        type,
        projectId: projectId === 'none' ? null : projectId,
        startDate: startDateTime.getTime(),
        endDate: endDateTime.getTime(),
        startTime: startTime,
        endTime: endTime,
        recurrence,
      });

      // Reset
      setOpen(false);
      setTitle('');
      setDescription('');
      setType('meeting');
      setProjectId('none');
      setStartTime('09:00');
      setEndTime('10:00');
      setRepeatEnabled(false);
      setRepeatFreq('weekly');
      setRepeatEnds('never');
      setRepeatUntil(undefined);
      onEventCreated?.();
    } catch (error) {
      console.error('Failed to create event:', error);
      toast.error(t('calendar:createFailedTitle'), t('calendar:couldNotCreateEvent'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger || <Button>{t('calendar:newEventTrigger')}</Button>}</DialogTrigger>
      <DialogContent className="sm:max-w-[525px]">
        <DialogHeader>
          <DialogTitle>{t('calendar:createNewEventTitle')}</DialogTitle>
          <DialogDescription>{t('calendar:scheduleNewEventDesc')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="title">{t('calendar:eventTitleRequiredLabel')}</Label>
              <Input
                id="title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('calendar:eventTitlePlaceholder')}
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
              <Label htmlFor="description">{t('calendar:descriptionOptionalLabel')}</Label>
              <Textarea
                id="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('calendar:additionalDetailsPlaceholder')}
                rows={3}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={loading}
            >
              {t('common:cancel')}
            </Button>
            <Button type="submit" disabled={loading || !title || !startDate}>
              {loading ? t('calendar:creatingEllipsis') : t('calendar:createEventButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
