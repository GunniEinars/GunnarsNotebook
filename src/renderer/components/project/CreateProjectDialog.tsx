import { useState } from 'react';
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
import { Switch } from '../ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { DatePicker } from '../ui/date-picker';
import { useToast } from '../ui/toast';
import type { ProjectType, Project } from '@/shared/types';
import { BookOpen, AlertCircle } from 'lucide-react';
import { emitDataChanged } from '../../lib/toolExecutor';
import { initializeProjectAI } from '../../lib/aiIntegration';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { cn } from '../../lib/utils';

interface CreateProjectDialogProps {
  onProjectCreated?: () => void;
  trigger?: React.ReactNode;
}

export function CreateProjectDialog({ onProjectCreated, trigger }: CreateProjectDialogProps) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState('');
  const [projectNr, setProjectNr] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<ProjectType>('general');
  const [budget, setBudget] = useState('');
  const [startDate, setStartDate] = useState<Date | undefined>();
  const [endDate, setEndDate] = useState<Date | undefined>();
  const [createNotebook, setCreateNotebook] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const handleFieldChange = (field: string, value: any) => {
    switch (field) {
      case 'name':
        setName(value);
        break;
      case 'description':
        setDescription(value);
        break;
      case 'type':
        setType(value as ProjectType);
        break;
      case 'budget':
        setBudget(value);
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

    if (!name.trim()) {
      errors.name = 'Project name is required';
    } else if (name.length < 2) {
      errors.name = 'Name must be at least 2 characters';
    } else if (name.length > 100) {
      errors.name = 'Name must be less than 100 characters';
    }

    if (description && description.length > 1000) {
      errors.description = 'Description must be less than 1000 characters';
    }

    if (budget && isNaN(parseFloat(budget))) {
      errors.budget = 'Must be a valid number';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (loading) {
      console.log('[CreateProjectDialog] Submit already in progress, ignoring duplicate');
      return;
    }

    if (!validateForm()) {
      console.log('[CreateProjectDialog] Validation failed:', fieldErrors);
      const firstErrorField = Object.keys(fieldErrors)[0];
      if (firstErrorField) {
        document.getElementById(firstErrorField)?.focus();
      }
      return;
    }

    setLoading(true);

    try {
      const project = (await tauriAdapter.invoke<any>('project:create', {
        name,
        projectNr,
        description,
        type,
        status: 'planning',
        color: getColorForType(type),
        budget: budget ? parseFloat(budget) : null,
        startDate: startDate ? startDate.getTime() : null,
        endDate: endDate ? endDate.getTime() : null,
      })) as Project;

      if (project && createNotebook) {
        // Create a notebook with the same name as the project
        const notebook = await tauriAdapter.invoke<any>('knowledgebase:create', {
          name: `${name} Notebook`,
          description: `Knowledge base for project: ${name}`,
        });

        if (notebook) {
          // Link the notebook to the project
          await tauriAdapter.invoke<any>('project:linkKnowledgeBase', {
            projectId: project.id,
            knowledgeBaseId: (notebook as any).id,
          });
        }
      }

      // Success!
      setOpen(false);
      setName('');
      setProjectNr('');
      setDescription('');
      setType('general');
      setBudget('');
      setStartDate(undefined);
      setEndDate(undefined);
      setCreateNotebook(true);

      // Emit data change event to refresh all listening components
      console.log('[CreateProjectDialog] Emitting data changed event for project:', project.id);
      emitDataChanged({ type: 'project', action: 'create', id: project.id });

      // Initialize AI features for the project
      try {
        await initializeProjectAI(project.id, name, description);
        console.log('[CreateProjectDialog] AI features initialized for project');
      } catch (aiError) {
        console.warn('[CreateProjectDialog] AI initialization failed (non-fatal):', aiError);
      }

      onProjectCreated?.();

      // Also trigger a forced reload after a small delay to ensure database commit
      setTimeout(() => {
        console.log('[CreateProjectDialog] Force reloading projects after delay');
        onProjectCreated?.();
      }, 100);
    } catch (error) {
      console.error('Failed to create project:', error);
      toast.error('Create failed', 'Could not create project. Check console for details.');
    } finally {
      setLoading(false);
    }
  };

  const getColorForType = (type: ProjectType): string => {
    const colors: Record<ProjectType, string> = {
      construction: '#f59e0b',
      software: '#3b82f6',
      general: '#6366f1',
      research: '#8b5cf6',
      design: '#ec4899',
    };
    return colors[type];
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger || <Button>New Project</Button>}</DialogTrigger>
      <DialogContent className="sm:max-w-[525px]">
        <DialogHeader>
          <DialogTitle>Create New Project</DialogTitle>
          <DialogDescription>
            Create a new project to organize your tasks and manage your work.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="name">
                Project Name{' '}
                <span className="text-red-500" aria-hidden="true">
                  *
                </span>
              </Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => handleFieldChange('name', e.target.value)}
                placeholder="My Awesome Project"
                required
                aria-required="true"
                aria-invalid={!!fieldErrors.name}
                aria-describedby={fieldErrors.name ? 'name-error' : 'name-help'}
                className={cn(fieldErrors.name && 'border-red-500 focus:ring-red-500')}
              />
              {fieldErrors.name ? (
                <p
                  id="name-error"
                  className="text-sm text-red-600 flex items-center gap-1"
                  role="alert"
                >
                  <AlertCircle className="h-4 w-4" />
                  {fieldErrors.name}
                </p>
              ) : (
                <p id="name-help" className="text-xs text-muted-foreground">
                  Enter a unique name for this project
                </p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="project-nr">Project Number</Label>
              <Input
                id="project-nr"
                value={projectNr}
                onChange={(e) => setProjectNr(e.target.value)}
                placeholder="e.g. 19237-004"
              />
              <p className="text-xs text-muted-foreground">Optional project / contract number</p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="type">
                Project Type{' '}
                <span className="text-red-500" aria-hidden="true">
                  *
                </span>
              </Label>
              <Select value={type} onValueChange={(value) => handleFieldChange('type', value)}>
                <SelectTrigger id="type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="construction">🏗️ Construction</SelectItem>
                  <SelectItem value="software">💻 Software</SelectItem>
                  <SelectItem value="general">📋 General</SelectItem>
                  <SelectItem value="research">🔬 Research</SelectItem>
                  <SelectItem value="design">🎨 Design</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="budget">Budget (optional)</Label>
              <Input
                id="budget"
                type="number"
                value={budget}
                onChange={(e) => handleFieldChange('budget', e.target.value)}
                placeholder="10000"
                min="0"
                step="0.01"
                aria-invalid={!!fieldErrors.budget}
                aria-describedby={fieldErrors.budget ? 'budget-error' : 'budget-help'}
                className={cn(fieldErrors.budget && 'border-red-500 focus:ring-red-500')}
              />
              {fieldErrors.budget ? (
                <p
                  id="budget-error"
                  className="text-sm text-red-600 flex items-center gap-1"
                  role="alert"
                >
                  <AlertCircle className="h-4 w-4" />
                  {fieldErrors.budget}
                </p>
              ) : (
                <p id="budget-help" className="text-xs text-muted-foreground">
                  Optional budget for this project
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label>Start Date</Label>
                <DatePicker date={startDate} setDate={setStartDate} placeholder="Pick start date" />
              </div>
              <div className="grid gap-2">
                <Label>End Date</Label>
                <DatePicker date={endDate} setDate={setEndDate} placeholder="Pick end date" />
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={description}
                onChange={(e) => handleFieldChange('description', e.target.value)}
                placeholder="What is this project about?"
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
                  Optional description for this project
                </p>
              )}
            </div>

            <div className="flex items-center justify-between p-3 border rounded-lg bg-muted/30">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-primary" />
                  <Label htmlFor="create-notebook" className="font-medium cursor-pointer">
                    Create Project Notebook
                  </Label>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Automatically link a dedicated notebook to this project.
                </p>
              </div>
              <Switch
                id="create-notebook"
                checked={createNotebook}
                onCheckedChange={setCreateNotebook}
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
              Cancel
            </Button>
            <Button type="submit" disabled={loading || !name}>
              {loading ? 'Creating...' : 'Create Project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
