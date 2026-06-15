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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { DatePicker } from '../ui/date-picker';
import { useToast } from '../ui/toast';
import type { Project, ProjectType, ProjectStatus } from '@/shared/types';
import { tauriAdapter } from '../../lib/tauriAdapter';

interface EditProjectDialogProps {
  project: Project | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onProjectUpdated?: () => void;
}

export function EditProjectDialog({
  project,
  open,
  onOpenChange,
  onProjectUpdated,
}: EditProjectDialogProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState('');
  const [projectNr, setProjectNr] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<ProjectType>('general');
  const [status, setStatus] = useState<ProjectStatus>('planning');
  const [budget, setBudget] = useState('');
  const [color, setColor] = useState('#6366f1');
  const [startDate, setStartDate] = useState<Date | undefined>();
  const [endDate, setEndDate] = useState<Date | undefined>();

  useEffect(() => {
    if (project) {
      setName(project.name);
      setProjectNr((project as any).projectNr || '');
      setDescription(project.description || '');
      setType(project.type);
      setStatus(project.status);
      setBudget(project.budget?.toString() || '');
      setColor(project.color || '#6366f1');
      setStartDate(project.startDate ? new Date(project.startDate as any) : undefined);
      setEndDate(project.endDate ? new Date(project.endDate as any) : undefined);
    }
  }, [project]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (loading) {
      console.log('[EditProjectDialog] Submit already in progress, ignoring duplicate');
      return;
    }

    if (!project) return;

    setLoading(true);

    try {
      await tauriAdapter.invoke<any>('project:update', {
        id: project.id,
        data: {
          name,
          projectNr,
          description,
          type,
          status,
          budget: budget ? parseFloat(budget) : null,
          color,
          startDate: startDate ? startDate.getTime() : null,
          endDate: endDate ? endDate.getTime() : null,
        },
      });

      onOpenChange(false);
      onProjectUpdated?.();
    } catch (error) {
      console.error('Failed to update project:', error);
      toast.error('Update failed', 'Could not update project. Check console for details.');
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[525px]">
        <DialogHeader>
          <DialogTitle>Edit Project</DialogTitle>
          <DialogDescription>Update the project details below.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-name">Project Name *</Label>
              <Input
                id="edit-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My Awesome Project"
                required
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="edit-project-nr">Project Number</Label>
              <Input
                id="edit-project-nr"
                value={projectNr}
                onChange={(e) => setProjectNr(e.target.value)}
                placeholder="e.g. 19237-004"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-type">Project Type</Label>
                <Select
                  value={type}
                  onValueChange={(value) => {
                    setType(value as ProjectType);
                    setColor(getColorForType(value as ProjectType));
                  }}
                >
                  <SelectTrigger id="edit-type">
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
                <Label htmlFor="edit-status">Status</Label>
                <Select value={status} onValueChange={(value) => setStatus(value as ProjectStatus)}>
                  <SelectTrigger id="edit-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="planning">📝 Planning</SelectItem>
                    <SelectItem value="active">🚀 Active</SelectItem>
                    <SelectItem value="on_hold">⏸️ On Hold</SelectItem>
                    <SelectItem value="completed">✅ Completed</SelectItem>
                    <SelectItem value="archived">📦 Archived</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-budget">Budget</Label>
                <Input
                  id="edit-budget"
                  type="number"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="10000"
                  min="0"
                  step="0.01"
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="edit-color">Color</Label>
                <div className="flex gap-2">
                  <Input
                    id="edit-color"
                    type="color"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                    className="w-12 h-9 p-1 cursor-pointer"
                  />
                  <Input
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                    placeholder="#6366f1"
                    className="flex-1"
                  />
                </div>
              </div>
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
              <Label htmlFor="edit-description">Description</Label>
              <Textarea
                id="edit-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is this project about?"
                rows={3}
              />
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
            <Button type="submit" disabled={loading || !name}>
              {loading ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
