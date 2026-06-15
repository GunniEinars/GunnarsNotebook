import { useState, useEffect } from 'react';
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
        title: 'Select Attachments',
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
      errors.title = 'Task title is required';
    } else if (title.length < 2) {
      errors.title = 'Title must be at least 2 characters';
    } else if (title.length > 200) {
      errors.title = 'Title must be less than 200 characters';
    }

    if (description && description.length > 2000) {
      errors.description = 'Description must be less than 2000 characters';
    }

    if (estimatedHours && isNaN(parseFloat(estimatedHours))) {
      errors.estimatedHours = 'Must be a valid number';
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
          toast.error('Attachments not saved', 'Other changes were saved, but new files could not be copied.');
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

      emitDataChanged({ type: 'task', action: 'update', id: task.id });
      onOpenChange(false);
      onTaskUpdated?.();
      toast.success('Task updated', 'The task has been modified');
    } catch (error) {
      console.error('Failed to update task:', error);
      toast.error('Update failed', 'Could not update task. Check console for details.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[525px]">
        <DialogHeader>
          <DialogTitle id="edit-task-title">Edit Task</DialogTitle>
          <DialogDescription id="edit-task-description">
            Update the task details below.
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
                Task Title{' '}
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
                  Enter a clear, descriptive title
                </p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="edit-description">Description</Label>
              <Textarea
                id="edit-description"
                value={description}
                onChange={(e) => handleFieldChange('description', e.target.value)}
                placeholder="Detailed description of the task..."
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
                  Provide additional details
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-priority">Priority</Label>
                <Select value={priority} onValueChange={(v) => handleFieldChange('priority', v)}>
                  <SelectTrigger id="edit-priority" aria-label="Task priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">🟢 Low</SelectItem>
                    <SelectItem value="medium">🟡 Medium</SelectItem>
                    <SelectItem value="high">🟠 High</SelectItem>
                    <SelectItem value="critical">🔴 Critical</SelectItem>
                    <SelectItem value="urgent">🔴 Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="edit-status">Status</Label>
                <Select value={status} onValueChange={(v) => handleFieldChange('status', v)}>
                  <SelectTrigger id="edit-status" aria-label="Task status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todo">📋 To Do</SelectItem>
                    <SelectItem value="in-progress">🚧 In Progress</SelectItem>
                    <SelectItem value="review">🔍 Review</SelectItem>
                    <SelectItem value="blocked">🚫 Blocked</SelectItem>
                    <SelectItem value="done">✅ Done</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="edit-assignee">Assignee</Label>
              <Input
                id="edit-assignee"
                value={assignee}
                onChange={(e) => handleFieldChange('assignee', e.target.value)}
                placeholder="Team member name"
              />
              <p className="text-xs text-muted-foreground">Who is responsible for this task</p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-startDate">Start Date</Label>
                <DatePicker
                  id="edit-startDate"
                  date={startDate}
                  setDate={setStartDate}
                  placeholder="When work begins"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-dueDate">Due Date</Label>
                <DatePicker
                  id="edit-dueDate"
                  date={dueDate}
                  setDate={setDueDate}
                  placeholder="Select a due date"
                  aria-describedby="edit-dueDate-help"
                />
                <p id="edit-dueDate-help" className="text-xs text-muted-foreground">
                  When this task should be completed
                </p>
              </div>
            </div>

            {/* Dependency picker — only shown when availableTasks is provided (Gantt context) */}
            {availableTasks && availableTasks.length > 0 && (
              <div className="grid gap-2">
                <Label>Depends on (optional)</Label>
                <div className="rounded-md border bg-muted/30 max-h-36 overflow-y-auto p-2 space-y-1">
                  {availableTasks
                    .filter((t) => t.id !== task?.id)
                    .map((t) => (
                      <label key={t.id} className="flex items-center gap-2 text-sm cursor-pointer hover:bg-muted/60 px-1.5 py-1 rounded">
                        <input
                          type="checkbox"
                          checked={dependencies.includes(t.id)}
                          onChange={() =>
                            setDependencies((prev) =>
                              prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                            )
                          }
                          className="accent-primary shrink-0"
                        />
                        <span className="truncate">{t.title}</span>
                      </label>
                    ))}
                </div>
                <p className="text-xs text-muted-foreground">Tasks that must finish before this one can start</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2" />
              <div className="grid gap-2">
                <Label htmlFor="edit-hours">Estimated Hours</Label>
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
                    Estimated time to complete
                  </p>
                )}
              </div>
            </div>

            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label>Attachments {totalCount > 0 && <span className="text-muted-foreground">({totalCount})</span>}</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleFileAttach}
                >
                  <Paperclip className="h-4 w-4 mr-1" />
                  Add Files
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
                        title="Open file"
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
                        aria-label={`Remove ${att.name}`}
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
                        <span className="text-xs opacity-60 shrink-0">pending</span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 shrink-0 ml-1"
                        onClick={() => removePending(fp)}
                        aria-label={`Remove ${pendingNames[i]}`}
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
              Cancel
            </Button>
            <Button type="submit" disabled={loading || !title}>
              {loading ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
