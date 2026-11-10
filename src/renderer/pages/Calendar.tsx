import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar as CalendarComponent } from '../components/ui/calendar';
import { CreateEventDialog } from '../components/calendar/CreateEventDialog';
import { EventList } from '../components/calendar/EventList';
import { TodayStrip } from '../components/calendar/TodayStrip';
import { CalendarIntelPanel } from '../components/calendar/CalendarIntelPanel';
import type { CalendarEvent, Project, Task } from '@/shared/types';
import { DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import { useToast } from '../components/ui/toast';
import { Filter, X, Loader2, CalendarDays } from 'lucide-react';
import { Button } from '../components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { tauriAdapter } from '../lib/tauriAdapter';
import { ipc } from '../lib/ipc';
import type { MeetingMinutesRecord } from '../components/meetings/meetingMinutesTypes';
import 'react-day-picker/dist/style.css';
import { formatDateShort } from '../lib/dateFormat';
import { expandRecurringEvents } from '../lib/eventRecurrence';
import { meetingMinutesMarkerDates } from '../lib/meetingMinutesService';
import { useAtlasContextStore } from '../store/useAtlasContextStore';

function useIsDarkMode() {
  const [isDark, setIsDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  useEffect(() => {
    const el = document.documentElement;
    const observer = new MutationObserver(() => setIsDark(el.classList.contains('dark')));
    observer.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return isDark;
}

// Meeting minutes dot modifier — days with a saved Fundargerð (v21 table
// records). The marker is placed on the record's genuine MEETING day only; a
// record whose meeting date is unknown shows no marker, and the day minutes were
// created/saved is never used (see meetingMinutesService.meetingMinutesMarkerDates).

export function Calendar() {
  const { t } = useTranslation(['calendar']);
  const [allEvents, setAllEvents] = useState<CalendarEvent[]>([]);
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  const [meetingMinutes, setMeetingMinutes] = useState<MeetingMinutesRecord[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(new Date());
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const toasts = useToast();

  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('all');

  // The Calendar is a real Atlas surface. A selected meeting or a single-project
  // filter is the project context; "All projects" stays a portfolio surface.
  const atlasSurfaceProject =
    selectedEvent?.projectId || (projectFilter !== 'all' ? projectFilter : null);
  useEffect(() => {
    useAtlasContextStore.getState().setSurfaceProject(atlasSurfaceProject ?? null);
    return () => {
      useAtlasContextStore.getState().setSurfaceProject(null);
    };
  }, [atlasSurfaceProject]);

  const loadProjects = useCallback(async () => {
    try {
      const list: Project[] = (await tauriAdapter.invoke<any>('project:list', {})) || [];
      setProjects(list);
    } catch { /* ok */ }
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const list: Task[] = (await tauriAdapter.invoke<any>('task:list', {})) || [];
      setAllTasks(list);
    } catch { /* ok */ }
  }, []);

  const loadMeetingMinutes = useCallback(async () => {
    try {
      // Meeting minutes live in their own v21 table now (no longer notes).
      const list = await ipc.meetingMinutes.list();
      setMeetingMinutes(list || []);
    } catch { /* ok */ }
  }, []);

  const expandedEvents = useMemo(() => {
    const viewStart = new Date(); viewStart.setFullYear(viewStart.getFullYear() - 1);
    const viewEnd = new Date(); viewEnd.setFullYear(viewEnd.getFullYear() + 2);
    return expandRecurringEvents(allEvents, viewStart, viewEnd);
  }, [allEvents]);

  // Frozen/closed projects leave the calendar — their events, the task due
  // dates plotted beside them and their meeting-minute markers — unless the
  // user asks (the app-wide switch, or picking the project in the filter).
  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const eventVisibility = useMemo(
    () => partitionByProjectVisibility(expandedEvents, (e) => e.projectId, parked, { showParked, explicitProjectId: projectFilter }),
    [expandedEvents, parked, showParked, projectFilter],
  );
  const tasksInView = useMemo(
    () => partitionByProjectVisibility(allTasks, (task) => task.projectId, parked, { showParked, explicitProjectId: projectFilter }).visible,
    [allTasks, parked, showParked, projectFilter],
  );
  const minutesInView = useMemo(
    () => partitionByProjectVisibility(meetingMinutes, (m) => m.projectId, parked, { showParked, explicitProjectId: projectFilter }).visible,
    [meetingMinutes, parked, showParked, projectFilter],
  );

  const filteredEvents = useMemo(() => {
    return eventVisibility.visible.filter((event) => {
      if (projectFilter !== 'all' && event.projectId !== projectFilter) return false;
      if (eventTypeFilter !== 'all' && event.type !== eventTypeFilter) return false;
      return true;
    });
  }, [eventVisibility, projectFilter, eventTypeFilter]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const urlProject = params.get('projectId');
    const urlType = params.get('type');
    if (urlProject) setProjectFilter(urlProject);
    if (urlType) setEventTypeFilter(urlType);
    if (urlProject || urlType) window.location.hash = '#/calendar';
  }, []);

  const clearFilters = () => { setProjectFilter('all'); setEventTypeFilter('all'); };
  const hasActiveFilters = projectFilter !== 'all' || eventTypeFilter !== 'all';

  const loadEvents = useCallback(async () => {
    try {
      setLoading(true);
      const start = new Date(); start.setFullYear(start.getFullYear() - 1);
      const end = new Date(); end.setFullYear(end.getFullYear() + 2);
      const eventList = await tauriAdapter.invoke<any>('event:list', {
        startDate: start.getTime(), endDate: end.getTime(),
      });
      setAllEvents(eventList || []);
    } catch {
      toasts.error(t('calendar:failedToLoadEventsToast'));
    } finally {
      setLoading(false);
    }
  }, []);

  // When notes reload, refresh selectedEvent if it's still valid
  const refreshSelectedEvent = useCallback((events: CalendarEvent[]) => {
    setSelectedEvent(prev => prev ? (events.find(e => e.id === prev.id) ?? prev) : null);
  }, []);

  const handleDataChange = useCallback((event: CustomEvent<DataChangedDetail>) => {
    const { type } = event.detail;
    if (type === 'event' || type === 'all') loadEvents();
    if (type === 'meeting_minutes' || type === 'all') loadMeetingMinutes();
    if (type === 'task' || type === 'all') loadTasks();
  }, [loadEvents, loadMeetingMinutes, loadTasks]);

  useEffect(() => {
    loadEvents();
    loadProjects();
    loadTasks();
    loadMeetingMinutes();
    window.addEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
  }, [handleDataChange, loadProjects]);

  // Keep selectedEvent fresh after events reload
  useEffect(() => { refreshSelectedEvent(expandedEvents); }, [expandedEvents]);

  // Calendar modifiers
  const isDarkMode = useIsDarkMode();
  const eventDates = filteredEvents.map(e => new Date(e.startDate));
  const minutesDates = useMemo(() => meetingMinutesMarkerDates(minutesInView), [minutesInView]);

  const modifiers = {
    hasEvent: eventDates,
    hasMinutes: minutesDates,
  };
  const modifiersStyles = {
    hasEvent: {
      fontWeight: 'bold',
      textDecoration: 'underline',
      textDecorationColor: isDarkMode ? '#eab308' : '#3b82f6',
    },
    hasMinutes: {
      // Purple dot via outline trick — shows on top of event underline
      outline: '2px solid #8b5cf6',
      outlineOffset: '-2px',
      borderRadius: '50%',
    },
  };

  return (
    <main aria-label={t('calendar:calendarPageAriaLabel')} className="flex gap-6">
      {/* ── LEFT + MIDDLE COLUMN ──────────────────────────────────────── */}
      <div className="flex-1 min-w-0">
        {/* Header */}
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold mb-1">{t('calendar:calendarPageTitle')}</h1>
            <p className="text-muted-foreground text-sm">{t('calendar:calendarPageSubtitle')}</p>
          </div>
          <CreateEventDialog selectedDate={selectedDate} onEventCreated={loadEvents} />
        </div>

        {/* Today strip */}
        {!loading && (
          <div className="mb-5">
            <div className="flex items-center gap-1.5 mb-2">
              <CalendarDays className="h-3.5 w-3.5 text-primary" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                {t('calendar:todayLabel', { date: formatDateShort(Date.now()) })}
              </span>
            </div>
            <TodayStrip
              events={filteredEvents}
              allTasks={tasksInView}
              projects={projects}
              selectedEventId={selectedEvent?.id ?? null}
              onEventSelect={(e) => {
                setSelectedEvent(prev => prev?.id === e.id ? null : e);
                setSelectedDate(new Date(e.startDate));
              }}
            />
          </div>
        )}

        {/* Filters — sticky so they stay visible as the event list scrolls */}
        <div role="group" aria-label={t('calendar:eventFiltersAriaLabel')} className="sticky top-0 z-20 bg-background pb-2 mb-4 flex items-center gap-3 flex-wrap">
          <span className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm font-medium">{t('calendar:filtersColonLabel')}</span>
          </span>
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-[180px] h-8">
              <SelectValue placeholder={t('calendar:allProjectsFilter')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('calendar:allProjectsFilter')}</SelectItem>
              {projects.map(p => <SelectItem key={p.id} value={p.id}>{projectOptionLabel(p)}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={eventTypeFilter} onValueChange={setEventTypeFilter}>
            <SelectTrigger className="w-[150px] h-8">
              <SelectValue placeholder={t('calendar:allEventTypesOption')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('calendar:allEventTypesOption')}</SelectItem>
              <SelectItem value="meeting">{t('calendar:eventTypeMeetingOption')}</SelectItem>
              <SelectItem value="deadline">{t('calendar:eventTypeDeadlineOption')}</SelectItem>
              <SelectItem value="milestone">{t('calendar:eventTypeMilestoneOption')}</SelectItem>
              <SelectItem value="reminder">{t('calendar:eventTypeReminderOption')}</SelectItem>
              <SelectItem value="other">{t('calendar:eventTypeOtherOption')}</SelectItem>
            </SelectContent>
          </Select>
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="h-8 gap-1">
              <X className="h-3 w-3" />{t('calendar:clearButton')}
            </Button>
          )}
          <span className="text-sm text-muted-foreground ml-auto">
            {t('calendar:eventsOfTotalLabel', { n: filteredEvents.length, total: eventVisibility.visible.length })}
          </span>
        </div>

        <ParkedProjectsNotice hiddenCount={eventVisibility.hiddenCount} hasParked={parked.size > 0} className="mb-4" />

        {hasActiveFilters && filteredEvents.length === 0 && expandedEvents.length > 0 && (
          <div className="text-center py-12 rounded-lg border border-dashed border-muted-foreground/25">
            <Filter className="mx-auto h-12 w-12 text-gray-400" />
            <h3 className="mt-2 text-sm font-semibold">{t('calendar:noMatchingEventsTitle')}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{t('calendar:tryAdjustingFilters')}</p>
            <Button variant="outline" className="mt-4" onClick={clearFilters}>{t('calendar:clearFiltersButton')}</Button>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
            {/* Calendar widget + Legend — sticky so they stay visible while event list scrolls */}
            <aside className="sticky top-14 self-start">
              <div className="rounded-lg border p-4 bg-card">
                <CalendarComponent
                  mode="single"
                  selected={selectedDate}
                  onSelect={setSelectedDate}
                  modifiers={modifiers}
                  modifiersStyles={modifiersStyles}
                  className="rounded-md"
                />
              </div>
              <div className="mt-3 p-3 rounded-lg bg-muted/50 space-y-1.5">
                <h3 className="font-semibold text-xs text-muted-foreground uppercase tracking-wider">{t('calendar:legendLabel')}</h3>
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <span className="font-bold underline" style={{ textDecorationColor: isDarkMode ? '#eab308' : '#3b82f6' }}>{t('calendar:underlinedLabel')}</span>
                  {' '}{t('calendar:eventsScheduledSuffix')}
                </p>
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <span className="inline-block h-4 w-4 rounded-full outline outline-2 outline-purple-500 outline-offset-[-2px] bg-transparent" />
                  {t('calendar:minutesSavedSuffix')}
                </p>
              </div>
            </aside>

            {/* Event list — independently scrollable so calendar and legend stay visible */}
            <section
              className="overflow-y-auto"
              style={{ maxHeight: 'calc(100vh - 180px)' }}
            >
              <h2 className="text-base font-semibold mb-3">
                {selectedDate
                  ? t('calendar:eventsOnDateHeading', { date: formatDateShort(selectedDate) })
                  : t('calendar:allEventsHeading')}
              </h2>
              <EventList
                events={filteredEvents}
                selectedDate={selectedDate}
                selectedEventId={selectedEvent?.id ?? null}
                onEventSelect={(e) => {
                  setSelectedEvent(prev => prev?.id === e.id ? null : e);
                  setSelectedDate(new Date(e.startDate));
                }}
                onEventUpdated={loadEvents}
                onEventDeleted={(eventId) => {
                  setAllEvents(prev => prev.filter(e => e.id !== eventId));
                  if (selectedEvent?.id === eventId) setSelectedEvent(null);
                }}
              />
            </section>
          </div>
        )}
      </div>

      {/* ── RIGHT COLUMN: Atlas Calendar Intelligence ─────────────────── */}
      <div className="hidden lg:block w-[340px] xl:w-[360px] shrink-0 sticky top-4 self-start max-h-[calc(100vh-5rem)] overflow-hidden rounded-xl border bg-card p-4 shadow-sm">
        <CalendarIntelPanel
          selectedEvent={selectedEvent}
          events={filteredEvents}
          allTasks={tasksInView}
          projects={projects}
          onEventSelect={(e) => {
            setSelectedEvent(prev => prev?.id === e.id ? null : e);
            setSelectedDate(new Date(e.startDate));
          }}
          onDeselect={() => setSelectedEvent(null)}
          onEventUpdated={loadEvents}
        />
      </div>
    </main>
  );
}
