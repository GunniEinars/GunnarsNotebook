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
import { useToast } from '../ui/toast';
import { AlertCircle, Paperclip, X, FileText, Image as ImageIcon, Music, Video, File, ExternalLink } from 'lucide-react';
import type { Task, TaskPriority, TaskStatus, TaskAttachment } from '@/shared/types';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { emitDataChanged } from '../../lib/toolExecutor';
import { cn } from '../../lib/utils';

interface EditTaskDialogProps {
  task: Task | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTaskUpdated?: () => void;
  /** When provided (e.g. from Gantt tab), shows a dependency picker */
  availableTasks?: Pick<Task, 'id' | 'title'>[];
}

export function EditTaskDialog({ task, open, onOpenChange, onTaskUpdated, availableTasks }: EditTaskDialogProps) {
  const toast = useToast();
  const { t } = useTranslation(['tasks', 'common']);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [assignee, setAssignee] = useState('');
  const [startDate, setStartDate] = useState<Date | undefined>(undefined);
  const [dueDate, setDueDate] = useState<Date | undefined>(undefined);
  const [dependencies, setDependencies] = useState<string[]>([]);
  const [estimatedHours, setEstimatedHours] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Attachment state
  const [existingAttachments, setExistingAttachments] = useState<TaskAttachment[]>([]);
  const [pendingFilePaths, setPendingFilePaths] = useState<string[]>([]);
  const [toDelete, setToDelete] = useState<string[]>([]);

  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setDescription(task.description || '');
      setPriority(task.priority);
      setStatus(task.status);
      setAssignee(task.assignee || '');
      setStartDate(task.startDate ? new Date(task.startDate) : undefined);
      setDueDate(task.dueDate ? new Date(task.dueDate) : undefined);
      setDependencies(task.dependencies || []);
      setEstimatedHours(task.estimatedHours?.toString() || '');
      setFieldErrors({});
      setExistingAttachments(task.metadata?.attachments || []);
      setPendingFilePaths([]);
      setToDelete([]);
    }
  }, [task]);

  const handleFileAttach = async () => {
    try {
      const result = await tauriAdapter.invoke<any>('dialog:openFile', {
        multiple: true,
        title: t('tasks:selectAttachmentsDialogTitle'),
      });
      if (result && !result.canceled && result.filePaths) {
        setPendingFilePaths((prev) => [...prev, ...result.filePaths]);
      }
    } catch (error) {
      console.error('[EditTaskDialog] File pick failed:', error);
    }
  };

  const removeExisting = (storedPath: string) => {
    setToDelete((prev) => [...prev, storedPath]);
  };

  const removePending = (filePath: string) => {
    setPendingFilePaths((prev) => prev.filter((p) => p !== filePath));
  };

  const openAttachment = async (storedPath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await tauriAdapter.invoke<any>('task:openAttachment', { storedPath });
    } catch (error) {
      console.error('[EditTaskDialog] Open attachment failed:', error);
      toast.error('Cannot open file', 'The file may have been moved or deleted.');
    }
  };

  const getFileIcon = (type: string) => {
    switch (type) {
      case 'image': return <ImageIcon className="h-4 w-4" />;
      case 'document': return <FileText className="h-4 w-4" />;
      case 'audio': return <Music className="h-4 w-4" />;
      case 'video': return <Video className="h-4 w-4" />;
      default: return <File className="h-4 w-4" />;
    }
  };

  const visibleExisting = existingAttachments.filter((a) => !toDelete.includes(a.storedPath));
  const pendingNames = pendingFilePaths.map((p) => p.split(/[\\/]/).pop() || p);
  const totalCount = visibleExisting.length + pendingFilePaths.length;

  const handleFieldChange = (field: string, value: any) => {
    switch (field) {
      case 'title':
        setTitle(value);
        break;
      case 'description':
        setDescription(value);
        break;
      case 'priority':
        setPriority(value as TaskPriority);
        break;
      case 'status':
        setStatus(value as TaskStatus);
        break;
      case 'assignee':
        setAssignee(value);
        break;
      case 'dueDate':
        setDueDate(value);
        break;
      case 'estimatedHours':
        setEstimatedHours(value);
        break;
    }
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};

    if (!title.trim()) {
      errors.title = t('tasks:titleRequiredError');
    } else if (title.length < 2) {
      errors.title = t('tasks:titleTooShortError');
    } else if (title.length > 200) {
      errors.title = t('tasks:titleTooLongError');
    }

    if (description && description.length > 2000) {
      errors.description = t('tasks:descriptionTooLongError');
    }

    if (estimatedHours && isNaN(parseFloat(estimatedHours))) {
      errors.estimatedHours = t('tasks:mustBeValidNumberError');
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (loading) {
      console.log('[EditTaskDialog] Submit already in progress, ignoring duplicate');
      return;
    }

    if (!task) return;

    if (!validateForm()) {
      console.log('[EditTaskDialog] Validation failed:', fieldErrors);
      const firstErrorField = Object.keys(fieldErrors)[0];
      if (firstErrorField) {
        document.getElementById(`edit-${firstErrorField}`)?.focus();
      }
      return;
    }

    setLoading(true);

    try {
      const startDateTimestamp = startDate ? startDate.getTime() : null;
      const dueDateTimestamp   = dueDate   ? dueDate.getTime()   : null;

      // Process attachments: delete removed, copy pending new files
      let finalAttachments: TaskAttachment[] = visibleExisting;

      for (const storedPath of toDelete) {
        try {
          await tauriAdapter.invoke<any>('task:deleteAttachment', { storedPath });
        } catch (e) {
          console.warn('[EditTaskDialog] Failed to delete attachment:', storedPath, e);
        }
      }

      if (pendingFilePaths.length > 0) {
        try {
          const stored = await tauriAdapter.invoke<TaskAttachment[]>('task:storeAttachments', {
            taskId: task.id,
            filePaths: pendingFilePaths,
          });
          if (stored && stored.length > 0) {
            finalAttachments = [...finalAttachments, ...stored];
          }
        } catch (e) {
          console.error('[EditTaskDialog] Failed to store new attachments:', e);
          toast.error(t('tasks:attachmentsNotSavedTitle'), 'Other changes were saved, but new files could not be copied.');
        }
      }

      await tauriAdapter.invoke<any>('task:update', {
        id: task.id,
        data: {
          title,
          description,
          priority,
          status,
          assignee: assignee.trim(),
          startDate: startDateTimestamp,
          dueDate: dueDateTimestamp,
          dependencies,
          estimatedHours: estimatedHours ? parseFloat(estimatedHours) : null,
          metadata: { attachments: finalAttachments },
        },
      });

      // Delivery 5 — the dialog holds both sides of the edit (the `task` prop is
      // the row as loaded, `status`/`dueDateTimestamp` are what was typed), so a
      // UI edit emits the same semantic event a tool-driven edit does.
      emitDataChanged(
        { type: 'task', action: 'update', id: task.id, projectId: task.projectId },
        {
          origin: 'user',
          previous: { status: task.status, dueDate: task.dueDate },
          current: { status, dueDate: dueDateTimestamp },
        }
      );
      onOpenChange(false);
      onTaskUpdated?.();
      toast.success(t('tasks:taskUpdatedTitle'), t('tasks:taskUpdatedDetail'));
    } catch (error) {
      console.error('Failed to update task:', error);
      toast.error(t('tasks:updateTaskFailedTitle'), t('tasks:updateTaskFailedDetail'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[525px]">
        <DialogHeader>
          <DialogTitle id="edit-task-title">{t('tasks:editTaskDialogTitle')}</DialogTitle>
          <DialogDescription id="edit-task-description">
            {t('tasks:updateTaskDetailsDesc')}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          aria-labelledby="edit-task-title"
          aria-describedby="edit-task-description"
        >
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-title">
                {t('tasks:taskTitleLabel')}{' '}
                <span className="text-red-500" aria-hidden="true">
                  *
                </span>
              </Label>
              <Input
                id="edit-title"
                value={title}
                onChange={(e) => handleFieldChange('title', e.target.value)}
                placeholder="Design database schema"
                required
                aria-required="true"
                aria-invalid={!!fieldErrors.title}
                aria-describedby={fieldErrors.title ? 'edit-title-error' : 'edit-title-help'}
                className={cn(fieldErrors.title && 'border-red-500 focus:ring-red-500')}
              />
              {fieldErrors.title ? (
                <p
                  id="edit-title-error"
                  className="text-sm text-red-600 flex items-center gap-1"
                  role="alert"
                >
                  <AlertCircle className="h-4 w-4" />
                  {fieldErrors.title}
                </p>
              ) : (
                <p id="edit-title-help" className="text-xs text-muted-foreground">
                  {t('tasks:editTitleHint')}
                </p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="edit-description">{t('common:description')}</Label>
              <Textarea
                id="edit-description"
                value={description}
                onChange={(e) => handleFieldChange('description', e.target.value)}
                placeholder={t('tasks:descriptionPlaceholder')}
                rows={3}
                aria-invalid={!!fieldErrors.description}
                aria-describedby={
                  fieldErrors.description ? 'edit-description-error' : 'edit-description-help'
                }
                className={cn(fieldErrors.description && 'border-red-500 focus:ring-red-500')}
              />
              {fieldErrors.description ? (
                <p
                  id="edit-description-error"
                  className="text-sm text-red-600 flex items-center gap-1"
                  role="alert"
                >
                  <AlertCircle className="h-4 w-4" />
                  {fieldErrors.description}
                </p>
              ) : (
                <p id="edit-description-help" className="text-xs text-muted-foreground">
                  {t('tasks:editDescriptionHint')}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-priority">{t('common:priority')}</Label>
                <Select value={priority} onValueChange={(v) => handleFieldChange('priority', v)}>
                  <SelectTrigger id="edit-priority" aria-label="Task priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">🟢 {t('tasks:priorityLow')}</SelectItem>
                    <SelectItem value="medium">🟡 {t('tasks:priorityMedium')}</SelectItem>
                    <SelectItem value="high">🟠 {t('tasks:priorityHigh')}</SelectItem>
                    <SelectItem value="critical">🔴 {t('tasks:priorityCritical')}</SelectItem>
                    <SelectItem value="urgent">🔴 {t('tasks:priorityUrgent')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="edit-status">{t('common:status')}</Label>
                <Select value={status} onValueChange={(v) => handleFieldChange('status', v)}>
                  <SelectTrigger id="edit-status" aria-label="Task status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todo">📋 {t('tasks:statusTodoOption')}</SelectItem>
                    <SelectItem value="in-progress">🚧 {t('tasks:statusInProgressOption')}</SelectItem>
                    <SelectItem value="review">🔍 {t('tasks:statusReviewLabel')}</SelectItem>
                    <SelectItem value="blocked">🚫 {t('tasks:statusBlockedOption')}</SelectItem>
                    <SelectItem value="done">✅ {t('tasks:statusDoneOption')}</SelectItem>
                    {/* Shelving a stale task is the honest alternative to
                        marking it done — which is how completion metrics got
                        corrupted before `taskStatus.ts` existed. */}
                    <SelectItem value="archived">📦 {t('tasks:statusArchivedOption')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="edit-assignee">{t('common:assignee')}</Label>
              <Input
                id="edit-assignee"
                value={assignee}
                onChange={(e) => handleFieldChange('assignee', e.target.value)}
                placeholder={t('tasks:teamMemberNamePlaceholder')}
              />
              <p className="text-xs text-muted-foreground">{t('tasks:whoResponsibleHint')}</p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-startDate">{t('tasks:editStartDateLabel')}</Label>
                <DatePicker
                  id="edit-startDate"
                  date={startDate}
                  setDate={setStartDate}
                  placeholder={t('tasks:whenWorkBeginsPlaceholder')}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-dueDate">{t('tasks:editDueDateLabel')}</Label>
                <DatePicker
                  id="edit-dueDate"
                  date={dueDate}
                  setDate={setDueDate}
                  placeholder={t('tasks:selectDueDatePlaceholder')}
                  aria-describedby="edit-dueDate-help"
                />
                <p id="edit-dueDate-help" className="text-xs text-muted-foreground">
                  {t('tasks:whenTaskCompletedHint')}
                </p>
              </div>
            </div>

            {/* Dependency picker — only shown when availableTasks is provided (Gantt context) */}
            {availableTasks && availableTasks.length > 0 && (
              <div className="grid gap-2">
                <Label>{t('tasks:dependsOnOptionalLabel')}</Label>
                <div className="rounded-md border bg-muted/30 max-h-36 overflow-y-auto p-2 space-y-1">
                  {availableTasks
                    .filter((depTask) => depTask.id !== task?.id)
                    .map((depTask) => (
                      <label key={depTask.id} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-muted/60 px-1.5 py-1 rounded">
                        <input
                          type="checkbox"
                          checked={dependencies.includes(depTask.id)}
                          onChange={() =>
                            setDependencies((prev) =>
                              prev.includes(depTask.id) ? prev.filter((id) => id !== depTask.id) : [...prev, depTask.id]
                            )
                          }
                          className="accent-primary shrink-0"
                        />
                        <span className="truncate">{depTask.title}</span>
                      </label>
                    ))}
                </div>
                <p className="text-xs text-muted-foreground">{t('tasks:tasksMustFinishHint')}</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2" />
              <div className="grid gap-2">
                <Label htmlFor="edit-hours">{t('tasks:estimatedHoursLabel')}</Label>
                <Input
                  id="edit-hours"
                  type="number"
                  min="0"
                  step="0.5"
                  value={estimatedHours}
                  onChange={(e) => handleFieldChange('estimatedHours', e.target.value)}
                  placeholder="8"
                  aria-invalid={!!fieldErrors.estimatedHours}
                  aria-describedby={
                    fieldErrors.estimatedHours ? 'edit-hours-error' : 'edit-hours-help'
                  }
                  className={cn(fieldErrors.estimatedHours && 'border-red-500 focus:ring-red-500')}
                />
                {fieldErrors.estimatedHours ? (
                  <p
                    id="edit-hours-error"
                    className="text-sm text-red-600 flex items-center gap-1"
                    role="alert"
                  >
                    <AlertCircle className="h-4 w-4" />
                    {fieldErrors.estimatedHours}
                  </p>
                ) : (
                  <p id="edit-hours-help" className="text-xs text-muted-foreground">
                    {t('tasks:estimatedTimeHint')}
                  </p>
                )}
              </div>
            </div>

            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label>{t('tasks:attachmentsLabel')} {totalCount > 0 && <span className="text-muted-foreground">({totalCount})</span>}</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleFileAttach}
                >
                  <Paperclip className="h-4 w-4 mr-1" />
                  {t('tasks:addFilesButton')}
                </Button>
              </div>

              {(visibleExisting.length > 0 || pendingFilePaths.length > 0) && (
                <ul className="space-y-1.5">
                  {visibleExisting.map((att) => (
                    <li
                      key={att.storedPath}
                      className="flex items-center justify-between rounded-md border bg-muted/50 px-2 py-1.5 text-sm"
                    >
                      <button
                        type="button"
                        className="flex items-center gap-2 overflow-hidden hover:text-foreground text-muted-foreground transition-colors min-w-0"
                        onClick={(e) => openAttachment(att.storedPath, e)}
                        title={t('tasks:openFileTooltip')}
                      >
                        <span className="shrink-0">{getFileIcon(att.type)}</span>
                        <span className="truncate">{att.name}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                      </button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 shrink-0 ml-1"
                        onClick={() => removeExisting(att.storedPath)}
                        aria-label={t('tasks:removeFileAriaLabel', { name: att.name })}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </li>
                  ))}
                  {pendingFilePaths.map((fp, i) => (
                    <li
                      key={fp}
                      className="flex items-center justify-between rounded-md border border-dashed bg-muted/30 px-2 py-1.5 text-sm"
                    >
                      <div className="flex items-center gap-2 overflow-hidden text-muted-foreground min-w-0">
                        <Paperclip className="h-4 w-4 shrink-0" />
                        <span className="truncate">{pendingNames[i]}</span>
                        <span className="text-xs opacity-60 shrink-0">{t('tasks:pendingLabel')}</span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 shrink-0 ml-1"
                        onClick={() => removePending(fp)}
                        aria-label={t('tasks:removeFileAriaLabel', { name: pendingNames[i] })}
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              {t('common:cancel')}
            </Button>
            <Button type="submit" disabled={loading || !title}>
              {loading ? t('common:saving') : t('tasks:saveChangesButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
