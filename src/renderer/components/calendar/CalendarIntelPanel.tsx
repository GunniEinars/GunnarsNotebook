/**
 * CalendarIntelPanel — Atlas-powered right panel for the Calendar page.
 *
 * Overview mode (no event selected):
 *   - Upcoming meetings this week with health indicators
 *   - Meeting stats (this week count, Fundargerðir count this month)
 *   - Atlas meeting intelligence tip
 *
 * Detail mode (event selected):
 *   - Full event details (time, location, attendees, project)
 *   - Pre-meeting brief: overdue tasks + open RFIs for the linked project
 *   - Last Fundargerð action items from the same project
 *   - Post-meeting prompt: if meeting ended < 24h ago and no minutes found → "Create Fundargerð"
 *   - Create Fundargerð button (opens MeetingMinutesDialog pre-filled from event)
 *   - Atlas commentary
 *
 * Connections:
 *   - allTasks / allNotes / projects passed from Calendar.tsx (already loaded)
 *   - Per-event detail fetches RFIs via tauriAdapter on selection
 *   - DATA_CHANGED_EVENT in Calendar.tsx cascades all updates here
 *   - MeetingMinutesDialog wired with prefillEvent so title+date come from calendar event
 *   - CatchUp + local API event creations → DATA_CHANGED_EVENT → Calendar reloads → panel refreshes
 */

import { useEffect, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Brain, MapPin, Users, CalendarDays, Clock, AlertTriangle,
  FileText, CheckCircle2, Sparkles, ChevronRight,
  BookOpen, History, Pencil, Paperclip, Lock, Trash2, Loader2,
} from 'lucide-react';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useToast } from '../ui/toast';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { ipc } from '../../lib/ipc';
import { recordToMeeting, type MeetingMinutesData, type MeetingMinutesRecord, type MeetingFile } from '../meetings/meetingMinutesTypes';
import { MeetingMinutesDialog } from '../meetings/MeetingMinutesDialog';
import { NotebookSourcePicker } from '../meetings/NotebookSourcePicker';
import { EditEventDialog } from './EditEventDialog';
import {
  attachFileToMeeting,
  attachNotebookDocumentToMeeting,
  matchMinutesForEvent,
  removeFileFromRecord,
  openMeetingFile,
  recordFiles,
} from '../../lib/meetingMinutesService';
import { eventEditability, occurrenceKey } from '../../lib/eventEditability';
import { DATA_CHANGED_EVENT, emitDataChanged, type DataChangedDetail } from '../../lib/toolExecutor';
import type { CalendarEvent, Project, Task } from '@/shared/types';
import { formatDateShort, toIsoDate } from '../../lib/dateFormat';
import { isOpenTask } from '../../lib/taskStatus';
import { isAwaitingResponse } from '../../lib/rfiStatus';
import { useAtlasPanelStore } from '../../store/useAtlasPanelStore';

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

function fmtDate(d: Date | string | number | null | undefined): string {
  if (!d) return '';
  try { return formatDateShort(d); }
  catch { return ''; }
}

function fmtDateIso(d: Date): string {
  // LOCAL calendar day — `toISOString()` is UTC and would stamp a late-evening
  // meeting on a UTC+ timezone as the next day (and vice-versa behind UTC).
  return toIsoDate(d);
}

function healthColor(overdue: number): string {
  if (overdue === 0) return 'text-emerald-500';
  if (overdue <= 2)  return 'text-amber-500';
  return 'text-red-500';
}

function healthLabel(overdue: number, t: (key: string, opts?: Record<string, unknown>) => string): string {
  if (overdue === 0) return t('calendar:healthOnTrack');
  if (overdue <= 2)  return overdue === 1 ? t('calendar:healthOverdueOne', { n: overdue }) : t('calendar:healthOverdueOther', { n: overdue });
  return t('calendar:healthOverdueAttention', { n: overdue });
}

// ── Overview panel ────────────────────────────────────────────────────────────

interface EditingMinutes {
  noteId: string;
  data: MeetingMinutesData;
  projectId: string;
  projectName: string;
  projectNr: string;
}

function OverviewPanel({
  events, allTasks, meetingMinutes, projects, onEventSelect,
}: {
  events: CalendarEvent[];
  allTasks: Task[];
  meetingMinutes: MeetingMinutesRecord[];
  projects: Project[];
  onEventSelect: (e: CalendarEvent) => void;
}) {
  const { t } = useTranslation(['calendar']);
  const [editingMinutes, setEditingMinutes] = useState<EditingMinutes | null>(null);
  const now = Date.now();
  const weekEnd = now + 7 * 86_400_000;

  const upcoming = useMemo(() => {
    return events
      .filter(e => new Date(e.startDate).getTime() >= now && new Date(e.startDate).getTime() <= weekEnd)
      .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
      .slice(0, 6);
  }, [events]);

  const overdueByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of allTasks) {
      if (!t.projectId || !isOpenTask(t)) continue;
      if (t.dueDate && new Date(t.dueDate).getTime() < now) {
        map.set(t.projectId, (map.get(t.projectId) ?? 0) + 1);
      }
    }
    return map;
  }, [allTasks]);

  // Meeting minutes saved this month
  const minutesThisMonth = useMemo(() => {
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    return meetingMinutes.filter(rec =>
      rec.createdAt && new Date(rec.createdAt).getTime() >= monthStart.getTime()
    ).length;
  }, [meetingMinutes]);

  const meetingsThisWeek = upcoming.length;

  // Last 5 saved Fundargerðir across all projects
  const recentMinutes = useMemo(() => {
    return meetingMinutes
      .slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 5)
      .map((rec) => {
        const data = recordToMeeting(rec);
        const proj = projects.find(p => p.id === rec.projectId);
        return { note: rec, data, proj };
      }) as Array<{ note: MeetingMinutesRecord; data: MeetingMinutesData; proj: Project | undefined }>;
  }, [meetingMinutes, projects]);

  const openMinutesForEdit = (item: { note: MeetingMinutesRecord; data: MeetingMinutesData; proj: Project | undefined }) => {
    setEditingMinutes({
      noteId: item.note.id,
      data: item.data,
      projectId: item.note.projectId || '',
      projectName: item.proj?.name || '',
      projectNr: (item.proj as any)?.projectNr || '',
    });
  };

  return (
    <div className="space-y-5">
      {/* Stats */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg border bg-card p-3 text-center">
          <div className="text-2xl font-bold text-blue-500">{meetingsThisWeek}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5 uppercase tracking-wide font-medium">{t('calendar:thisWeekLabel')}</div>
        </div>
        <div className="rounded-lg border bg-card p-3 text-center">
          <div className="text-2xl font-bold text-purple-500">{minutesThisMonth}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5 uppercase tracking-wide font-medium">{t('calendar:minutesSavedLabel')}</div>
        </div>
      </div>

      {/* Upcoming */}
      <div>
        <div className="flex items-center gap-1.5 mb-2">
          <CalendarDays className="h-3.5 w-3.5 text-blue-500" />
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('calendar:upcoming7DaysLabel')}</span>
        </div>
        {upcoming.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('calendar:noMeetingsThisWeek')}</p>
        ) : (
          <div className="space-y-0.5">
            {upcoming.map(event => {
              const proj = projects.find(p => p.id === event.projectId);
              const overdue = event.projectId ? (overdueByProject.get(event.projectId) ?? 0) : 0;
              const eventDate = new Date(event.startDate);
              const isToday = fmtDate(eventDate) === fmtDate(new Date());
              return (
                <button
                  key={event.id}
                  onClick={() => onEventSelect(event)}
                  className="w-full text-left flex items-start gap-2 px-2 py-2 rounded-lg hover:bg-muted/60 transition-colors group"
                >
                  <div className="shrink-0 mt-0.5">
                    <div className="text-[10px] font-semibold text-muted-foreground w-12 text-right">
                      {isToday ? t('calendar:todayWord') : fmtDate(eventDate)}
                    </div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium truncate">{event.title}</div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-[10px] text-muted-foreground">{fmtTime(event.startTime)}</span>
                      {proj && (
                        <span className={`text-[10px] font-medium ${healthColor(overdue)}`}>
                          · {healthLabel(overdue, t)}
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="h-3 w-3 text-muted-foreground/0 group-hover:text-muted-foreground shrink-0 mt-1 transition-colors" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Atlas tip */}
      <div className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/30 p-3">
        <div className="flex items-center gap-1.5 mb-1">
          <Brain className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
          <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">{t('calendar:atlasLabel')}</span>
        </div>
        <p className="text-xs text-indigo-700 dark:text-indigo-300 leading-relaxed">
          {minutesThisMonth === 0
            ? t('calendar:noMinutesThisMonthTip')
            : meetingsThisWeek > 0
              ? (meetingsThisWeek === 1 ? t('calendar:meetingsThisWeekTipOne', { n: meetingsThisWeek }) : t('calendar:meetingsThisWeekTipOther', { n: meetingsThisWeek }))
              : t('calendar:minutesSavedThisMonthTip', { n: minutesThisMonth })}
        </p>
      </div>

      {/* Recent Fundargerðir */}
      {recentMinutes.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 mb-2">
            <History className="h-3.5 w-3.5 text-purple-500" />
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('calendar:recentMinutesLabel')}</span>
          </div>
          <div className="space-y-0.5">
            {recentMinutes.map(item => (
              <button
                key={item.note.id}
                onClick={() => openMinutesForEdit(item)}
                className="w-full text-left flex items-start gap-2 px-2 py-2 rounded-lg hover:bg-muted/60 transition-colors group"
              >
                <FileText className="h-3.5 w-3.5 text-purple-400 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium truncate">{item.data.meetingTitle || item.note.title}</div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-[10px] text-muted-foreground">{item.data.date || fmtDate(item.note.createdAt)}</span>
                    {item.proj && (
                      <span className="text-[10px] text-muted-foreground truncate">· {item.proj.name}</span>
                    )}
                  </div>
                </div>
                <ChevronRight className="h-3 w-3 text-muted-foreground/0 group-hover:text-muted-foreground shrink-0 mt-1 transition-colors" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Edit existing Fundargerð */}
      {editingMinutes && (
        <MeetingMinutesDialog
          open={!!editingMinutes}
          onOpenChange={(v) => !v && setEditingMinutes(null)}
          projectId={editingMinutes.projectId}
          projectName={editingMinutes.projectName}
          projectNr={editingMinutes.projectNr}
          editingNoteId={editingMinutes.noteId}
          initialData={editingMinutes.data}
          onSaved={() => setEditingMinutes(null)}
          onDeleted={() => setEditingMinutes(null)}
        />
      )}
    </div>
  );
}

// ── Detail panel ──────────────────────────────────────────────────────────────

interface RelatedRfi {
  id: string;
  subject: string;
  status: string;
}

function DetailPanel({
  event, projects, allTasks, meetingMinutes, onDeselect, onEventUpdated,
}: {
  event: CalendarEvent;
  projects: Project[];
  allTasks: Task[];
  meetingMinutes: MeetingMinutesRecord[];
  onDeselect: () => void;
  onEventUpdated?: () => void;
}) {
  const { t } = useTranslation(['calendar']);
  const toast = useToast();
  const [rfis, setRfis] = useState<RelatedRfi[]>([]);
  const [minutesOpen, setMinutesOpen] = useState(false);
  const [editingMinutes, setEditingMinutes] = useState<MeetingMinutesData | null>(null);
  const [editingMinutesId, setEditingMinutesId] = useState<string | null>(null);
  const [editEventOpen, setEditEventOpen] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [notebookPickerOpen, setNotebookPickerOpen] = useState(false);
  const [removingFile, setRemovingFile] = useState<MeetingFile | null>(null);
  const [removing, setRemoving] = useState(false);

  const edit = eventEditability(event);
  const project = projects.find(p => p.id === event.projectId);
  const now = Date.now();
  const eventStart = new Date(event.startDate).getTime();
  const eventEnd = new Date(event.endDate).getTime();

  // Post-meeting: ended in last 24h
  const justEnded = eventEnd < now && now - eventEnd < 24 * 3600_000;

  // Overdue tasks for project
  const overdueTasks = useMemo(() => {
    if (!event.projectId) return [];
    return allTasks.filter(t =>
      t.projectId === event.projectId &&
      isOpenTask(t) &&
      t.dueDate && new Date(t.dueDate).getTime() < now
    ).slice(0, 4);
  }, [allTasks, event.projectId]);

  // Last Fundargerð for this project (brief context)
  const lastMinutes = useMemo(() => {
    if (!event.projectId) return null;
    const candidates = meetingMinutes
      .filter(rec => rec.projectId === event.projectId)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return candidates[0] ?? null;
  }, [meetingMinutes, event.projectId]);

  const lastMinutesData = useMemo(() => {
    if (!lastMinutes) return null;
    try { return recordToMeeting(lastMinutes); } catch { return null; }
  }, [lastMinutes]);

  // Unresolved action items from last Fundargerð
  const unresolvedItems = useMemo(() => {
    // Show items that are carried forward (isNew=false) OR have an action owner
    return lastMinutesData?.items.filter(i => !i.isNew || i.actionBy)
      .slice(0, 3) ?? [];
  }, [lastMinutesData]);

  // The minutes record for THIS meeting — exact `sourceEventId` link first, then
  // a same-project/same-day fallback. Never a same-DATE guess across projects,
  // and never a silent pick when several candidates tie.
  const match = useMemo(() => matchMinutesForEvent(meetingMinutes, event), [meetingMinutes, event]);
  const minutesRecord = match.kind === 'exact' || match.kind === 'heuristic' ? match.record ?? null : null;
  const minutesData = useMemo(() => {
    if (!minutesRecord) return null;
    try { return recordToMeeting(minutesRecord); } catch { return null; }
  }, [minutesRecord]);
  const minutesExistForDate = !!minutesRecord;
  const minutesAmbiguous = match.kind === 'ambiguous';
  const attachedFiles: MeetingFile[] = useMemo(
    () => (minutesRecord ? recordFiles(minutesRecord) : []),
    [minutesRecord],
  );

  const openCreateMinutes = () => {
    setEditingMinutes(null);
    setEditingMinutesId(null);
    setMinutesOpen(true);
  };

  const openExistingMinutes = (rec: MeetingMinutesRecord) => {
    setEditingMinutes(recordToMeeting(rec));
    setEditingMinutesId(rec.id);
    setMinutesOpen(true);
  };

  const handleAttachFile = async () => {
    try {
      const picked = await tauriAdapter.invoke<any>('dialog:openFile', {
        multiple: false,
        filters: [{ name: 'Documents', extensions: ['pdf', 'doc', 'docx', 'txt', 'md', 'png', 'jpg', 'jpeg'] }],
      });
      const filePath: string | undefined = picked && !picked.canceled ? picked.filePaths?.[0] : undefined;
      if (!filePath) return; // cancelled by the user — not an error
      setAttaching(true);
      const result = await attachFileToMeeting(event, filePath, {
        addedBy: 'user',
        project: project ? { name: project.name, projectNr: (project as any)?.projectNr } : undefined,
        records: meetingMinutes,
      });
      emitDataChanged({
        type: 'meeting_minutes',
        action: result.created ? 'create' : 'update',
        id: result.record.id,
        projectId: event.projectId ?? undefined,
      });
      toast.success(
        t('calendar:minutesAttachedToast'),
        t('calendar:minutesAttachedDetail', { name: result.file.name, title: event.title }),
      );
    } catch (error: any) {
      toast.error(t('calendar:attachFailedToast'), String(error?.message ?? error));
    } finally {
      setAttaching(false);
    }
  };

  const handleLinkNotebookSource = async (document: { id: string; name: string }) => {
    if (!event.projectId) {
      toast.error(
        t('calendar:notebookLinkFailedToast'),
        t('calendar:notebookSourcePickerChooseProject'),
      );
      return;
    }
    setAttaching(true);
    try {
      const result = await attachNotebookDocumentToMeeting(
        event,
        { projectId: event.projectId, documentId: document.id },
        {
          addedBy: 'user',
          project: project
            ? { name: project.name, projectNr: (project as any)?.projectNr }
            : undefined,
          records: meetingMinutes,
        },
      );
      emitDataChanged({
        type: 'meeting_minutes',
        action: result.created ? 'create' : 'update',
        id: result.record.id,
        projectId: event.projectId ?? undefined,
      });
      setNotebookPickerOpen(false);
      if (result.alreadyLinked) {
        toast.success(
          t('calendar:notebookLinkedToast'),
          t('calendar:minutesAttachedDetail', { name: result.file.name, title: event.title }),
        );
      } else {
        toast.success(
          t('calendar:notebookLinkedToast'),
          t('calendar:notebookLinkedDetail', { name: result.file.name }),
        );
      }
    } catch (error: any) {
      toast.error(t('calendar:notebookLinkFailedToast'), String(error?.message ?? error));
    } finally {
      setAttaching(false);
    }
  };

  const handleRemoveFile = async () => {
    if (!removingFile || !minutesRecord) return;
    setRemoving(true);
    try {
      await removeFileFromRecord(minutesRecord.id, removingFile.id);
      emitDataChanged({ type: 'meeting_minutes', action: 'update', id: minutesRecord.id, projectId: event.projectId ?? undefined });
      toast.success(t('calendar:attachmentRemovedToast'), t('calendar:attachmentRemovedDetail', { name: removingFile.name }));
      setRemovingFile(null);
    } catch (error: any) {
      toast.error(t('calendar:attachmentRemoveFailedToast'), String(error?.message ?? error));
    } finally {
      setRemoving(false);
    }
  };

  const handleOpenFile = async (file: MeetingFile) => {
    try {
      await openMeetingFile(file, { projectId: event.projectId ?? undefined });
    } catch (error: any) {
      toast.error(t('calendar:openAttachmentFailedToast'), String(error?.message ?? error));
    }
  };


  // Fetch RFIs for the linked project
  useEffect(() => {
    if (!event.projectId) { setRfis([]); return; }
    tauriAdapter.invoke<any[]>('rfi:list', { projectId: event.projectId })
      .then(list => {
        setRfis((list ?? [])
          .filter(isAwaitingResponse)
          .slice(0, 3)
          .map((r: any) => ({ id: r.id, subject: r.subject || 'RFI', status: r.status })));
      })
      .catch(() => setRfis([]));
  }, [event.id, event.projectId]);

  const isOngoing = eventStart <= now && eventEnd > now;
  const isFuture = eventStart > now;

  // Pre-fill for MeetingMinutesDialog
  const prefillEvent = {
    title: event.title,
    date: fmtDateIso(new Date(event.startDate)),
  };

  return (
    <div className="space-y-4">
      {/* Back */}
      <button onClick={onDeselect} className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors">
        ← {t('calendar:calendarBackLabel')}
      </button>

      {/* Event header */}
      <div>
        {isOngoing && (
          <div className="flex items-center gap-1.5 mb-2 text-xs font-bold text-primary">
            <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
            {t('calendar:happeningNowLabel')}
          </div>
        )}
        {justEnded && !minutesExistForDate && (
          <div className="mb-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3">
            <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mb-1.5">{t('calendar:meetingJustEndedLabel')}</p>
            <p className="text-xs text-amber-600 dark:text-amber-400 mb-2">{t('calendar:noMinutesFoundToday')}</p>
            <Button
              size="sm"
              className="h-7 text-xs gap-1.5 bg-amber-600 hover:bg-amber-700 text-white border-0"
              onClick={() => setMinutesOpen(true)}
            >
              <FileText className="h-3 w-3" />
              {t('calendar:createMinutesButton')}
            </Button>
          </div>
        )}
        <h3 className="font-semibold text-base leading-snug">{event.title}</h3>
        <div className="flex items-center gap-2 mt-1.5 text-xs text-muted-foreground flex-wrap">
          <span className="flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" />
            {fmtTime(event.startTime)} – {fmtTime(event.endTime)}
          </span>
          <span className="text-muted-foreground/40">·</span>
          <span>{fmtDate(event.startDate)}</span>
        </div>
      </div>

      {/* Meta */}
      <div className="space-y-1.5">
        {event.location && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{event.location}</span>
          </div>
        )}
        {project && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <div className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: project.color || '#6366f1' }} />
            <span>{project.name}</span>
            {overdueTasks.length > 0 && (
              <span className="text-amber-500 font-medium">{t('calendar:overdueSuffixInline', { n: overdueTasks.length })}</span>
            )}
          </div>
        )}
        {event.attendees?.length > 0 && (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5 shrink-0" />
            <span className="line-clamp-1">{event.attendees.join(', ')}</span>
          </div>
        )}
      </div>

      {/* Description */}
      {event.description && (
        <p className="text-xs text-muted-foreground border-l-2 border-muted pl-3 leading-relaxed">
          {event.description.slice(0, 200)}{event.description.length > 200 ? '…' : ''}
        </p>
      )}

      {/* Pre-meeting brief */}
      {isFuture && (overdueTasks.length > 0 || rfis.length > 0 || unresolvedItems.length > 0) && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('calendar:preMeetingBriefLabel')}</span>
          </div>

          {overdueTasks.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground mb-1">{t('calendar:overdueTasksToRaiseLabel')}</p>
              {overdueTasks.map(t => (
                <div key={t.id} className="flex items-center gap-2 px-2 py-1 rounded bg-red-50 dark:bg-red-950/20 mb-1">
                  <AlertTriangle className="h-3 w-3 text-red-500 shrink-0" />
                  <span className="text-xs truncate">{t.title}</span>
                </div>
              ))}
            </div>
          )}

          {rfis.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground mb-1">{t('calendar:openRfisLabel')}</p>
              {rfis.map(r => (
                <div key={r.id} className="flex items-center gap-2 px-2 py-1 rounded bg-amber-50 dark:bg-amber-950/20 mb-1">
                  <AlertTriangle className="h-3 w-3 text-amber-500 shrink-0" />
                  <span className="text-xs truncate">{r.subject}</span>
                  <span className="text-[10px] text-muted-foreground shrink-0">{r.status}</span>
                </div>
              ))}
            </div>
          )}

          {unresolvedItems.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold text-muted-foreground mb-1">
                {t('calendar:openItemsFromLastMinutesLabel')}
                {lastMinutesData?.date && <span className="font-normal ml-1">({lastMinutesData.date})</span>}
              </p>
              {unresolvedItems.map(item => (
                <div key={item.id} className="flex items-start gap-2 px-2 py-1 rounded bg-muted/40 mb-1">
                  <CheckCircle2 className="h-3 w-3 text-muted-foreground shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <span className="text-xs line-clamp-1">{item.topic}</span>
                    {item.actionBy && <span className="text-[10px] text-muted-foreground">{item.actionBy}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Meeting actions — editability is about event identity, never age. */}
      <div className="space-y-1.5">
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-start gap-2 h-8 text-xs"
          disabled={!edit.editable}
          title={edit.editable ? undefined : t(`calendar:${edit.reasonKey}`)}
          onClick={() => { if (edit.editable) setEditEventOpen(true); }}
        >
          {edit.editable ? <Pencil className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {t('calendar:editMeetingButton')}
        </Button>
        {!edit.editable && (
          <p className="text-[10px] text-muted-foreground px-1 flex items-start gap-1.5">
            <Lock className="h-3 w-3 shrink-0 mt-0.5" />
            <span>{t(`calendar:${edit.reasonKey}`)}</span>
          </p>
        )}
      </div>

      {/* Minutes + attachments — offered for past, today and future meetings. */}
      <div className="space-y-2 rounded-lg border p-3">
        <div className="flex items-center gap-1.5">
          <FileText className="h-3.5 w-3.5 text-purple-500" />
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('calendar:meetingMinutesHeading')}
          </span>
        </div>

        {minutesRecord ? (
          <>
            <button
              onClick={() => openExistingMinutes(minutesRecord)}
              className="w-full text-left text-xs flex items-center gap-1.5 hover:text-primary"
            >
              <BookOpen className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {minutesData?.meetingTitle || minutesRecord.title || t('calendar:meetingMinutesHeading')}
              </span>
              {minutesData?.date && <span className="text-muted-foreground shrink-0">· {minutesData.date}</span>}
            </button>

            {attachedFiles.length > 0 ? (
              <ul className="space-y-1">
                {attachedFiles.map(f => (
                  <li key={f.id} className="flex items-center gap-1.5 text-xs">
                    <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                    <button
                      className="truncate flex-1 text-left hover:text-primary"
                      title={t('calendar:openAttachmentButton')}
                      onClick={() => handleOpenFile(f)}
                    >
                      {f.name}
                    </button>
                    {(f.source === 'notebook' || f.sourceDocumentId) && (
                      <span
                        className="shrink-0 rounded border px-1 py-0 text-[9px] text-muted-foreground"
                        title={t('calendar:notebookSourceBadgeTooltip')}
                      >
                        {t('calendar:notebookSourceBadge')}
                      </span>
                    )}
                    <button
                      className="text-muted-foreground hover:text-destructive shrink-0"
                      aria-label={t('calendar:removeAttachmentButton')}
                      title={t('calendar:removeAttachmentButton')}
                      onClick={() => setRemovingFile(f)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[11px] text-muted-foreground">{t('calendar:noAttachmentsYet')}</p>
            )}

            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs gap-1.5 w-full justify-start"
              disabled={attaching || minutesAmbiguous}
              onClick={handleAttachFile}
            >
              {attaching ? <Loader2 className="h-3 w-3 animate-spin" /> : <Paperclip className="h-3 w-3" />}
              {t('calendar:attachMinutesButton')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs gap-1.5 w-full justify-start"
              disabled={attaching || minutesAmbiguous || !event.projectId}
              onClick={() => setNotebookPickerOpen(true)}
            >
              <BookOpen className="h-3 w-3" />
              {t('calendar:attachFromNotebookButton')}
            </Button>
          </>
        ) : (
          <>
            <p className="text-[11px] text-muted-foreground">{t('calendar:noMinutesForMeeting')}</p>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs gap-1.5 w-full justify-start"
              onClick={openCreateMinutes}
            >
              <FileText className="h-3 w-3 text-purple-500" />
              {t('calendar:createMinutesButton')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs gap-1.5 w-full justify-start"
              disabled={attaching || minutesAmbiguous}
              onClick={handleAttachFile}
            >
              {attaching ? <Loader2 className="h-3 w-3 animate-spin" /> : <Paperclip className="h-3 w-3" />}
              {t('calendar:attachMinutesButton')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs gap-1.5 w-full justify-start"
              disabled={attaching || minutesAmbiguous || !event.projectId}
              onClick={() => setNotebookPickerOpen(true)}
            >
              <BookOpen className="h-3 w-3" />
              {t('calendar:attachFromNotebookButton')}
            </Button>
          </>
        )}

        {minutesAmbiguous && (
          <div className="rounded border border-amber-300 bg-amber-50 dark:bg-amber-950/20 p-2 text-[11px]">
            <p className="font-medium text-amber-700 dark:text-amber-300">{t('calendar:ambiguousMinutesTitle')}</p>
            <p className="text-amber-600 dark:text-amber-400">{t('calendar:ambiguousMinutesBody')}</p>
            <div className="mt-1 space-y-0.5">
              {match.candidates.map(c => (
                <button
                  key={c.id}
                  className="block w-full text-left truncate hover:text-primary"
                  onClick={() => openExistingMinutes(c)}
                >
                  • {c.title || t('calendar:meetingMinutesHeading')}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Atlas commentary */}
      <div className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/30 p-3">
        <div className="flex items-center gap-1.5 mb-1">
          <Brain className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
          <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">{t('calendar:atlasLabel')}</span>
        </div>
        <p className="text-xs text-indigo-700 dark:text-indigo-300 leading-relaxed">
          {isOngoing
            ? t('calendar:atlasMeetingInProgress')
            : justEnded
              ? minutesExistForDate
                ? t('calendar:atlasMinutesAlreadySaved')
                : t('calendar:atlasLogWhileFresh')
              : overdueTasks.length > 0 && rfis.length > 0
                ? `${overdueTasks.length === 1 ? t('calendar:atlasOverdueTaskCountOne', { n: overdueTasks.length }) : t('calendar:atlasOverdueTaskCountOther', { n: overdueTasks.length })} ${t('calendar:atlasBothSuffix', { rfis: rfis.length === 1 ? t('calendar:atlasOpenRfiCountOne', { n: rfis.length }) : t('calendar:atlasOpenRfiCountOther', { n: rfis.length }) })}`
                : overdueTasks.length > 0
                  ? `${overdueTasks.length === 1 ? t('calendar:atlasOverdueTaskCountOne', { n: overdueTasks.length }) : t('calendar:atlasOverdueTaskCountOther', { n: overdueTasks.length })} ${t('calendar:atlasTasksOnlySuffix')}`
                  : rfis.length > 0
                    ? `${rfis.length === 1 ? t('calendar:atlasOpenRfiCountOne', { n: rfis.length }) : t('calendar:atlasOpenRfiCountOther', { n: rfis.length })} ${t('calendar:atlasRfisOnlySuffix')}`
                    : t('calendar:atlasAllClear')}
        </p>
      </div>

      {/* The SAME global Atlas, opened with this meeting's project context. It
          places a meeting-specific prompt in the composer and sends nothing. */}
      <Button
        variant="outline"
        size="sm"
        className="w-full justify-start gap-2 h-8 text-xs"
        data-testid="calendar-ask-atlas"
        onClick={() =>
          useAtlasPanelStore.getState().openPanel(
            t('calendar:askAtlasPrefill', {
              title: event.title,
              project: project?.name ?? '',
            })
          )
        }
      >
        <Sparkles className="h-3.5 w-3.5 text-primary" />
        {t('calendar:askAtlasButton')}
      </Button>

      {/* Edit meeting details — a real event only; a series occurrence is locked. */}
      {editEventOpen && (
        <EditEventDialog
          event={event}
          open={editEventOpen}
          onOpenChange={setEditEventOpen}
          onEventUpdated={() => { setEditEventOpen(false); onEventUpdated?.(); }}
          onEventDeleted={() => { setEditEventOpen(false); onEventUpdated?.(); }}
        />
      )}

      {/* MeetingMinutesDialog — create for this event, or edit the linked record. */}
      <MeetingMinutesDialog
        open={minutesOpen}
        onOpenChange={setMinutesOpen}
        projectId={event.projectId ?? ''}
        projectName={project?.name ?? ''}
        projectNr={(project as any)?.projectNr ?? ''}
        prefillEvent={prefillEvent}
        sourceEventId={occurrenceKey(event)}
        editingNoteId={editingMinutesId ?? undefined}
        initialData={editingMinutes ?? undefined}
        onSaved={() => setMinutesOpen(false)}
        onDeleted={() => setMinutesOpen(false)}
      />

      {/* Reuse an already-uploaded Notebook document — linked by reference. */}
      <NotebookSourcePicker
        open={notebookPickerOpen}
        onOpenChange={setNotebookPickerOpen}
        projectId={event.projectId ?? ''}
        busy={attaching}
        onSelect={handleLinkNotebookSource}
      />

      {/* Remove an incorrect attachment — explicit confirmation, never silent. */}
      <ConfirmDialog
        open={!!removingFile}
        onOpenChange={(open) => { if (!open) setRemovingFile(null); }}
        title={t('calendar:removeAttachmentTitle')}
        description={t('calendar:removeAttachmentConfirm', { name: removingFile?.name })}
        confirmText={t('calendar:removeAttachmentButton')}
        variant="destructive"
        onConfirm={handleRemoveFile}
        loading={removing}
      />
    </div>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

interface Props {
  selectedEvent: CalendarEvent | null;
  events: CalendarEvent[];
  allTasks: Task[];
  projects: Project[];
  onEventSelect: (event: CalendarEvent) => void;
  onDeselect: () => void;
  onEventUpdated?: () => void;
}

export function CalendarIntelPanel({
  selectedEvent, events, allTasks, projects, onEventSelect, onDeselect, onEventUpdated,
}: Props) {
  const { t } = useTranslation(['calendar']);
  // Meeting minutes now live in their own v21 table (no longer notes).
  const [meetingMinutes, setMeetingMinutes] = useState<MeetingMinutesRecord[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      ipc.meetingMinutes.list().then(recs => { if (!cancelled) setMeetingMinutes(recs); }).catch(() => {});
    };
    load();
    const handler = (e: Event) => {
      const d = (e as CustomEvent<DataChangedDetail>).detail;
      if (!d || d.type === 'meeting_minutes' || d.type === 'all') load();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => { cancelled = true; window.removeEventListener(DATA_CHANGED_EVENT, handler); };
  }, []);

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-2 pb-4 border-b mb-4 shrink-0">
        <Brain className="h-4 w-4 text-indigo-500" />
        <span className="text-sm font-semibold">
          {selectedEvent ? t('calendar:meetingBriefTitle') : t('calendar:atlasCalendarTitle')}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto pr-1">
        <AnimatePresence mode="wait">
          {selectedEvent ? (
            <motion.div
              key={selectedEvent.id}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={{ duration: 0.15 }}
            >
              <DetailPanel
                event={selectedEvent}
                projects={projects}
                allTasks={allTasks}
                meetingMinutes={meetingMinutes}
                onDeselect={onDeselect}
                onEventUpdated={onEventUpdated}
              />
            </motion.div>
          ) : (
            <motion.div
              key="overview"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              <OverviewPanel
                events={events}
                allTasks={allTasks}
                meetingMinutes={meetingMinutes}
                projects={projects}
                onEventSelect={onEventSelect}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
