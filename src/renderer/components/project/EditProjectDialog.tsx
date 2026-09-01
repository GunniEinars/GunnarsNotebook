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
  const { t } = useTranslation(['project', 'common']);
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
      toast.error(t('common:updateFailed'), t('project:updateProjectFailedDetail'));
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
          <DialogTitle>{t('project:editProject')}</DialogTitle>
          <DialogDescription>{t('project:editProjectDescription')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit}>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-name">{t('project:projectNameRequired')}</Label>
              <Input
                id="edit-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="My Awesome Project"
                required
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="edit-project-nr">{t('project:projectNumber')}</Label>
              <Input
                id="edit-project-nr"
                value={projectNr}
                onChange={(e) => setProjectNr(e.target.value)}
                placeholder="e.g. 19237-004"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-type">{t('project:projectType')}</Label>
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
                    <SelectItem value="construction">{t('project:projectTypeConstruction')}</SelectItem>
                    <SelectItem value="software">{t('project:projectTypeSoftware')}</SelectItem>
                    <SelectItem value="general">{t('project:projectTypeGeneral')}</SelectItem>
                    <SelectItem value="research">{t('project:projectTypeResearch')}</SelectItem>
                    <SelectItem value="design">{t('project:projectTypeDesign')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="edit-status">{t('common:status')}</Label>
                <Select value={status} onValueChange={(value) => setStatus(value as ProjectStatus)}>
                  <SelectTrigger id="edit-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="planning">{t('project:projectStatusPlanningEmoji')}</SelectItem>
                    <SelectItem value="active">{t('project:projectStatusActiveEmoji')}</SelectItem>
                    <SelectItem value="on_hold">{t('project:projectStatusOnHoldEmoji')}</SelectItem>
                    <SelectItem value="completed">{t('project:projectStatusCompletedEmoji')}</SelectItem>
                    <SelectItem value="archived">{t('project:projectStatusArchivedEmoji')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-budget">{t('project:budget')}</Label>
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
                <Label htmlFor="edit-color">{t('project:color')}</Label>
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
                <Label>{t('common:startDate')}</Label>
                <DatePicker date={startDate} setDate={setStartDate} placeholder={t('project:pickStartDate')} />
              </div>
              <div className="grid gap-2">
                <Label>{t('common:endDate')}</Label>
                <DatePicker date={endDate} setDate={setEndDate} placeholder={t('project:pickEndDate')} />
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="edit-description">{t('common:description')}</Label>
              <Textarea
                id="edit-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('project:projectDescriptionPlaceholder')}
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
              {t('common:cancel')}
            </Button>
            <Button type="submit" disabled={loading || !name}>
              {loading ? t('common:saving') : t('project:saveChanges')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
