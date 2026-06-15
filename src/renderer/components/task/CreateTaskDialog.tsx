import { useState, useEffect } from 'react';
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { useToast } from '../ui/toast';
import {
  Paperclip,
  X,
  FileText,
  Image as ImageIcon,
  Music,
  Video,
  File,
  AlertCircle,
  Tag,
  Plus,
} from 'lucide-react';
import type { TaskPriority, TaskStatus, Project, TaskAttachment, Task } from '@/shared/types';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { cn } from '../../lib/utils';

interface CreateTaskDialogProps {
  projectId?: string;
  onTaskCreated?: () => void;
  trigger?: React.ReactNode;
  /** When provided (e.g. from Gantt tab), shows a dependency picker */
  availableTasks?: Pick<Task, 'id' | 'title'>[];
}

interface AttachedFile {
  name: string;
  path: string;
  size: number;
  type: string;
}

export function CreateTaskDialog({
  projectId: initialProjectId,
  onTaskCreated,
  trigger,
  availableTasks,
}: CreateTaskDialogProps) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [startDate, setStartDate] = useState<Date | undefined>(undefined);
  const [dueDate, setDueDate] = useState<Date | undefined>(undefined);
  const [dependencies, setDependencies] = useState<string[]>([]);
  const [projectId, setProjectId] = useState(initialProjectId || '');
  const [projects, setProjects] = useState<Project[]>([]);
  const [attachments, setAttachments] = useState<AttachedFile[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const loadProjects = async () => {
      try {
        const allProjects = await tauriAdapter.invoke<any>('project:list', undefined);
        setProjects(allProjects || []);
        if (allProjects && allProjects.length > 0 && !projectId && !initialProjectId) {
          setProjectId(allProjects[0].id);
        }
      } catch (error) {
        console.error('Failed to load projects:', error);
        toast.error('Failed to load projects');
      }
    };

    if (open) {
      loadProjects();
    }
  }, [open, initialProjectId]);

  const handleFileAttach = async () => {
    try {
      // Use Tauri dialog plugin via our adapter
      const result = (await tauriAdapter.invoke<any>('dialog:openFile', {
        multiple: true,
        title: 'Select Attachments',
      })) as any;

      if (result && !result.canceled && result.filePaths) {
        const newAttachments: AttachedFile[] = [];

        for (const path of result.filePaths) {
          // Get file name from path
          const name = path.split(/[\\/]/).pop() || 'Unknown File';
          const extension = name.split('.').pop()?.toLowerCase() || '';

          let type = 'file';
          if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp'].includes(extension)) type = 'image';
          else if (['pdf', 'doc', 'docx', 'txt', 'md'].includes(extension)) type = 'document';
          else if (['mp3', 'wav', 'ogg'].includes(extension)) type = 'audio';
          else if (['mp4', 'webm', 'mov'].includes(extension)) type = 'video';

          newAttachments.push({
            name,
            path,
            size: 0, // Would need fs.stat for real size
            type,
          });
        }

        setAttachments((prev) => [...prev, ...newAttachments]);
      }
    } catch (error) {
      console.error('Failed to attach files:', error);
    }
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const getFileIcon = (type: string) => {
    switch (type) {
      case 'image':
        return <ImageIcon className="h-4 w-4" />;
      case 'document':
        return <FileText className="h-4 w-4" />;
      case 'audio':
        return <Music className="h-4 w-4" />;
      case 'video':
        return <Video className="h-4 w-4" />;
      default:
        return <File className="h-4 w-4" />;
    }
  };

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
      case 'dueDate':
        setDueDate(value);
        break;
      case 'projectId':
        setProjectId(value);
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

    if (!initialProjectId && !projectId) {
      errors.projectId = 'Please select a project';
    }

    if (description && description.length > 2000) {
      errors.description = 'Description must be less than 2000 characters';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (loading) {
      console.log('[CreateTaskDialog] Submit already in progress, ignoring duplicate');
      return;
    }

    if (!validateForm()) {
      console.log('[CreateTaskDialog] Validation failed:', fieldErrors);
      const firstErrorField = Object.keys(fieldErrors)[0];
      if (firstErrorField) {
        document.getElementById(firstErrorField)?.focus();
      }
      return;
    }

    setLoading(true);

    try {
      // Create task first (no attachments yet — we need the ID for storage)
      const createdTask = await tauriAdapter.invoke<any>('task:create', {
        projectId,
        title,
        description,
        priority,
        status,
        startDate: startDate ? startDate.getTime() : null,
        dueDate: dueDate ? dueDate.getTime() : null,
        dependencies,
        tags,
        metadata: { attachments: [] },
      });

      // Copy attachment files into persistent storage, then update task metadata
      if (attachments.length > 0 && createdTask?.id) {
        try {
          const stored = await tauriAdapter.invoke<TaskAttachment[]>('task:storeAttachments', {
            taskId: createdTask.id,
            filePaths: attachments.map((a) => a.path),
          });
          if (stored && stored.length > 0) {
            await tauriAdapter.invoke<any>('task:update', {
              id: createdTask.id,
              data: { metadata: { attachments: stored } },
            });
          }
        } catch (attachErr) {
          console.error('[CreateTaskDialog] Attachment storage failed:', attachErr);
          // Task was created — don't fail the whole operation, just warn
          toast.error('Attachments not saved', 'Task created but files could not be copied.');
        }
      }

      // Success!
      setOpen(false);
      setTitle('');
      setDescription('');
      setPriority('medium');
      setStatus('todo');
      setStartDate(undefined);
      setDueDate(undefined);
      setDependencies([]);
      setAttachments([]);
      setTags([]);
      setTagInput('');
      if (!initialProjectId) setProjectId(projects[0]?.id || '');
      onTaskCreated?.();
      toast.success('Task created', 'The task has been added');
    } catch (error) {
      console.error('Failed to create task:', error);
      toast.error('Create failed', 'Could not create task. Check console for details.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger || <Button>New Task</Button>}</DialogTrigger>
      <DialogContent className="sm:max-w-[525px]">
        <DialogHeader>
          <DialogTitle>Create New Task</DialogTitle>
          <DialogDescription>
            {initialProjectId
              ? 'Add a new task to this project.'
              : 'Add a new task to any of your projects.'}{' '}
            Set priority and due date to stay organized.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="grid gap-4 py-4">
            {!initialProjectId && (
              <div className="grid gap-2">
                <Label htmlFor="project">
                  Project{' '}
                  <span className="text-red-500" aria-hidden="true">
                    *
                  </span>
                </Label>
                <Select value={projectId} onValueChange={(v) => handleFieldChange('projectId', v)}>
                  <SelectTrigger
                    id="project"
                    aria-describedby={fieldErrors.projectId ? 'project-error' : 'project-help'}
                    className={cn(fieldErrors.projectId && 'border-red-500')}
                  >
                    <SelectValue placeholder="Select a project" />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                    {projects.length === 0 && (
                      <SelectItem value="none" disabled>
                        No projects found
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
                {fieldErrors.projectId ? (
                  <p
                    id="project-error"
                    className="text-sm text-red-600 flex items-center gap-1"
                    role="alert"
                  >
                    <AlertCircle className="h-4 w-4" />
                    {fieldErrors.projectId}
                  </p>
                ) : (
                  <span id="project-help" className="text-xs text-muted-foreground">
                    Required
                  </span>
                )}
              </div>
            )}

            <div className="grid gap-2">
              <Label htmlFor="title">
                Task Title{' '}
                <span className="text-red-500" aria-hidden="true">
                  *
                </span>
              </Label>
              <Input
                id="title"
                value={title}
                onChange={(e) => handleFieldChange('title', e.target.value)}
                placeholder="Design database schema"
                required
                aria-required="true"
                aria-invalid={!!fieldErrors.title}
                aria-describedby={fieldErrors.title ? 'title-error' : 'title-help'}
                className={cn(fieldErrors.title && 'border-red-500 focus:ring-red-500')}
              />
              {fieldErrors.title ? (
                <p
                  id="title-error"
                  className="text-sm text-red-600 flex items-center gap-1"
                  role="alert"
                >
                  <AlertCircle className="h-4 w-4" />
                  {fieldErrors.title}
                </p>
              ) : (
                <p id="title-help" className="text-xs text-muted-foreground">
                  Enter a clear, descriptive title for this task
                </p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={description}
                onChange={(e) => handleFieldChange('description', e.target.value)}
                placeholder="Detailed description of the task..."
                rows={3}
                aria-invalid={!!fieldErrors.description}
                aria-describedby={
                  fieldErrors.description ? 'description-error' : 'description-help'
                }
                className={cn(fieldErrors.description && 'border-red-500 focus:ring-red-500')}
              />
              {fieldErrors.description ? (
                <p
                  id="description-error"
                  className="text-sm text-red-600 flex items-center gap-1"
                  role="alert"
                >
                  <AlertCircle className="h-4 w-4" />
                  {fieldErrors.description}
                </p>
              ) : (
                <p id="description-help" className="text-xs text-muted-foreground">
                  Provide additional details about the task
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="priority">Priority</Label>
                <Select
                  value={priority}
                  onValueChange={(value) => setPriority(value as TaskPriority)}
                >
                  <SelectTrigger id="priority" aria-label="Task priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">🟢 Low</SelectItem>
                    <SelectItem value="medium">🟡 Medium</SelectItem>
                    <SelectItem value="high">🟠 High</SelectItem>
                    <SelectItem value="urgent">🔴 Urgent</SelectItem>
                    <SelectItem value="critical">🔴 Critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="status">Status</Label>
                <Select value={status} onValueChange={(value) => setStatus(value as TaskStatus)}>
                  <SelectTrigger id="status" aria-label="Task status">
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

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="startDate">Start Date (optional)</Label>
                <DatePicker
                  id="startDate"
                  date={startDate}
                  setDate={setStartDate}
                  placeholder="When work begins"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="dueDate">Due Date (optional)</Label>
                <DatePicker
                  id="dueDate"
                  date={dueDate}
                  setDate={setDueDate}
                  placeholder="Select a due date"
                  aria-describedby="duedate-help"
                />
                <p id="duedate-help" className="text-xs text-muted-foreground">
                  When this task should be completed
                </p>
              </div>
            </div>

            {/* Dependency picker — only shown when availableTasks is provided (Gantt context) */}
            {availableTasks && availableTasks.length > 0 && (
              <div className="grid gap-2">
                <Label>Depends on (optional)</Label>
                <div className="rounded-md border bg-muted/30 max-h-36 overflow-y-auto p-2 space-y-1">
                  {availableTasks.map((t) => (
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

            <div className="grid gap-2">
              <Label>Attachments</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full justify-start text-muted-foreground"
                onClick={handleFileAttach}
                aria-describedby="attachments-help"
              >
                <Paperclip className="mr-2 h-4 w-4" aria-hidden="true" />
                Attach Files
              </Button>
              <p id="attachments-help" className="text-xs text-muted-foreground">
                Attach documents, images, or other files
              </p>
            </div>

            {/* Tags */}
            <div className="grid gap-2">
              <Label className="flex items-center gap-1"><Tag className="h-3.5 w-3.5" />Tags</Label>
              <div className="flex flex-wrap gap-1 mb-1">
                {(['RFI', 'Submittal', 'Meeting Action', 'Site Issue', 'Procurement', 'Design', 'Safety', 'Commissioning'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTags((prev) => prev.includes(preset) ? prev.filter((t) => t !== preset) : [...prev, preset])}
                    className={cn(
                      'rounded-full px-2.5 py-0.5 text-xs font-medium border transition-colors',
                      tags.includes(preset)
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-muted text-muted-foreground border-border hover:bg-accent'
                    )}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Add custom tag…"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ',') && tagInput.trim()) {
                      e.preventDefault();
                      const t = tagInput.trim().replace(/,$/, '');
                      if (t && !tags.includes(t)) setTags((prev) => [...prev, t]);
                      setTagInput('');
                    }
                  }}
                  className="h-8 text-sm"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  onClick={() => {
                    const t = tagInput.trim();
                    if (t && !tags.includes(t)) setTags((prev) => [...prev, t]);
                    setTagInput('');
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {tags.map((tag) => (
                    <span key={tag} className="flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2.5 py-0.5 text-xs font-medium">
                      {tag}
                      <button type="button" onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {attachments.length > 0 && (
              <div className="mt-2 space-y-2">
                <Label className="text-xs font-semibold uppercase text-muted-foreground">
                  Attached Files ({attachments.length})
                </Label>
                <ul role="list" className="grid grid-cols-1 gap-2" aria-label="Attached files">
                  {attachments.map((file, index) => (
                    <li
                      key={index}
                      role="listitem"
                      className="flex items-center justify-between rounded-md border bg-muted/50 p-2 text-sm"
                    >
                      <div className="flex items-center gap-2 overflow-hidden">
                        <span aria-hidden="true">{getFileIcon(file.type)}</span>
                        <span className="truncate font-medium">{file.name}</span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 rounded-full"
                        onClick={() => removeAttachment(index)}
                        aria-label={`Remove ${file.name}`}
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={loading}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={loading || !title || (!initialProjectId && !projectId)}>
              {loading ? 'Creating...' : 'Create Task'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
