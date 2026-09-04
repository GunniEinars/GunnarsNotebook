/**
 * A durable, per-project profile — contract type, client disposition, current
 * phase, and explicit priority notes — read into every Atlas planning cycle
 * for this project (see `lib/projectProfile.ts`). Unlike Minni, this never
 * decays and never competes with other projects for a ranked slot.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardList, Pencil, Check, X } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { useToast } from '../ui/toast';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { emitDataChanged } from '../../lib/toolExecutor';
import {
  getProjectProfile,
  mergeProjectProfile,
  isProfileEmpty,
  PROFILE_FIELD_MAX,
  type ProjectOperatingProfile,
} from '../../lib/projectProfile';
import { formatDate } from '../../lib/dateFormat';
import type { Project } from '@/shared/types';

interface ProjectProfileCardProps {
  project: Project;
}

export const ProjectProfileCard: React.FC<ProjectProfileCardProps> = ({ project }) => {
  const { t } = useTranslation(['project', 'common']);
  const toast = useToast();

  const [editing, setEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [draft, setDraft] = React.useState<ProjectOperatingProfile>({});

  const profile = getProjectProfile(project);

  const startEdit = () => {
    setDraft(profile || {});
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setDraft({});
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const mergedMetadata = mergeProjectProfile(
        project.metadata,
        {
          contractType: draft.contractType ?? null,
          clientDisposition: draft.clientDisposition ?? null,
          currentPhase: draft.currentPhase ?? null,
          priorityNotes: draft.priorityNotes ?? null,
        },
        'manual'
      );
      const result = await tauriAdapter.invoke<any>('project:update', {
        id: project.id,
        data: { metadata: mergedMetadata },
      });
      if (!result) throw new Error('No response');

      emitDataChanged({ type: 'project', action: 'update', id: project.id });
      toast.success(t('project:profileSavedTitle'), t('project:profileSavedDescription'));
      setEditing(false);
    } catch (e: any) {
      console.error('[ProjectProfileCard] Save failed:', e);
      toast.error(t('project:profileSaveFailedTitle'), e?.message || t('project:profileSaveFailedDescription'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-primary" />
          {t('project:profileCardTitle')}
        </CardTitle>
        {!editing && (
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1.5" onClick={startEdit}>
            <Pencil className="h-3 w-3" />
            {isProfileEmpty(profile) ? t('project:profileAddButton') : t('project:profileEditButton')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {editing ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="profile-contract" className="text-xs">{t('project:profileContractTypeLabel')}</Label>
                <Input
                  id="profile-contract"
                  value={draft.contractType ?? ''}
                  onChange={(e) => setDraft((d) => ({ ...d, contractType: e.target.value }))}
                  maxLength={PROFILE_FIELD_MAX.contractType}
                  placeholder={t('project:profileContractTypePlaceholder')}
                  className="mt-1 h-8 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="profile-phase" className="text-xs">{t('project:profilePhaseLabel')}</Label>
                <Input
                  id="profile-phase"
                  value={draft.currentPhase ?? ''}
                  onChange={(e) => setDraft((d) => ({ ...d, currentPhase: e.target.value }))}
                  maxLength={PROFILE_FIELD_MAX.currentPhase}
                  placeholder={t('project:profilePhasePlaceholder')}
                  className="mt-1 h-8 text-sm"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="profile-client" className="text-xs">{t('project:profileClientLabel')}</Label>
              <Input
                id="profile-client"
                value={draft.clientDisposition ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, clientDisposition: e.target.value }))}
                maxLength={PROFILE_FIELD_MAX.clientDisposition}
                placeholder={t('project:profileClientPlaceholder')}
                className="mt-1 h-8 text-sm"
              />
            </div>
            <div>
              <Label htmlFor="profile-priority" className="text-xs">{t('project:profilePriorityNotesLabel')}</Label>
              <Textarea
                id="profile-priority"
                value={draft.priorityNotes ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, priorityNotes: e.target.value }))}
                maxLength={PROFILE_FIELD_MAX.priorityNotes}
                placeholder={t('project:profilePriorityNotesPlaceholder')}
                className="mt-1 text-sm min-h-[70px]"
              />
              <p className="text-[10px] text-muted-foreground mt-1">{t('project:profilePriorityNotesHint')}</p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1.5" onClick={cancelEdit} disabled={saving}>
                <X className="h-3 w-3" />
                {t('common:cancel')}
              </Button>
              <Button size="sm" className="h-7 px-2 text-xs gap-1.5" onClick={handleSave} disabled={saving}>
                <Check className="h-3 w-3" />
                {saving ? t('project:profileSavingButton') : t('project:profileSaveButton')}
              </Button>
            </div>
          </>
        ) : isProfileEmpty(profile) ? (
          <p className="text-sm text-muted-foreground">{t('project:profileEmptyHint')}</p>
        ) : (
          <div className="space-y-1.5 text-sm">
            {profile?.contractType && (
              <div><span className="text-muted-foreground">{t('project:profileContractTypeLabel')}:</span> {profile.contractType}</div>
            )}
            {profile?.currentPhase && (
              <div><span className="text-muted-foreground">{t('project:profilePhaseLabel')}:</span> {profile.currentPhase}</div>
            )}
            {profile?.clientDisposition && (
              <div><span className="text-muted-foreground">{t('project:profileClientLabel')}:</span> {profile.clientDisposition}</div>
            )}
            {profile?.priorityNotes && (
              <div><span className="text-muted-foreground">{t('project:profilePriorityNotesLabel')}:</span> {profile.priorityNotes}</div>
            )}
            {profile?.updatedAt && (
              <p className="text-[10px] text-muted-foreground pt-1">
                {t('project:profileLastUpdated', {
                  date: formatDate(profile.updatedAt),
                  source: profile.updatedBy === 'atlas' ? t('project:profileSourceAtlas') : t('project:profileSourceManual'),
                })}
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
