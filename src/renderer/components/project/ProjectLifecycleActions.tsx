import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, PlayCircle, Snowflake, AlertTriangle, Unlock } from 'lucide-react';

import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { DropdownMenuItem } from '../ui/dropdown-menu';
import { useToast } from '../ui/toast';
import { ipc } from '../../lib/ipc';
import {
  lifecycleActionTarget,
  lifecycleBadgeVariant,
  lifecycleLabelKey,
  lifecycleOf,
  type ProjectLifecycleAction,
} from '../../lib/projectLifecycle';
import type { Project } from '@/shared/types';

/**
 * The lifecycle badge. Renders NOTHING for an Active project.
 *
 * A badge that appears on every card carries no information, and the whole point
 * of the indicator is that a Frozen or Closed project is distinguishable at a
 * glance from one Atlas is managing.
 */
export function ProjectLifecycleBadge({ project }: { project: Project }) {
  const { t } = useTranslation(['project']);
  const state = lifecycleOf(project);
  const key = lifecycleLabelKey(state);
  if (!key) return null;
  return (
    <Badge
      variant={lifecycleBadgeVariant(state)}
      className="gap-1"
      data-testid="project-lifecycle-badge"
    >
      {state === 'frozen' ? (
        <Snowflake className="h-3 w-3" aria-hidden="true" />
      ) : state === 'unknown' ? (
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
      ) : (
        <Archive className="h-3 w-3" aria-hidden="true" />
      )}
      {t(key)}
    </Badge>
  );
}

/**
 * The state-change confirmation, with the note the audit trail wants.
 *
 * Uses the app's AlertDialog primitive rather than `ConfirmDialog`, because this
 * dialog needs a text field and `window.prompt` returns null in WebView2 — the
 * rule the codebase already learned the hard way. Confirm copy explains the
 * Atlas consequence in plain terms, because "Frozen" alone does not tell a PM
 * what stops happening.
 */
function LifecycleConfirmDialog({
  project,
  action,
  open,
  onOpenChange,
  onChanged,
}: {
  project: Project;
  action: ProjectLifecycleAction | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged?: () => void;
}) {
  const { t } = useTranslation(['project', 'common']);
  const toast = useToast();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  if (!action) return null;

  const meta = {
    freeze: {
      title: t('project:freezeProjectTitle'),
      body: t('project:freezeProjectBody'),
      confirm: t('project:freezeProject'),
      icon: Snowflake,
    },
    close: {
      title: t('project:closeProjectTitle'),
      body: t('project:closeProjectBody'),
      confirm: t('project:closeProject'),
      icon: Archive,
    },
    reactivate: {
      title: t('project:reactivateProjectTitle'),
      body: t('project:reactivateProjectBody'),
      confirm: t('project:reactivateProject'),
      icon: PlayCircle,
    },
    reopen: {
      title: t('project:reopenProjectTitle'),
      body: t('project:reopenProjectBody'),
      confirm: t('project:reopenProject'),
      icon: Unlock,
    },
  }[action];
  const Icon = meta.icon;

  const apply = async () => {
    setSaving(true);
    try {
      await ipc.project.setLifecycle(project.id, lifecycleActionTarget(action), {
        changedBy: 'ui',
        note: note.trim(),
      });
      // Every list, badge, filter and Atlas surface reads project state through
      // DATA_CHANGED_EVENT; without this the loop would keep running on a
      // project the user just froze until the next manual refresh. Imported
      // dynamically so a project card does not pull the whole tool executor
      // into its bundle for one event.
      void import('../../lib/toolExecutor').then(({ emitDataChanged }) =>
        emitDataChanged({ type: 'project', action: 'update', id: project.id }),
      );
      toast.success(meta.confirm);
      onOpenChange(false);
      setNote('');
      onChanged?.();
    } catch (e) {
      // A refused or failed state change must say so — a toast, not a console
      // line, because the user pressed a button and is waiting for an answer.
      toast.error(t('project:lifecycleChangeFailed'), e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={saving ? undefined : onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <Icon className="h-4 w-4" aria-hidden="true" />
            {meta.title}
          </AlertDialogTitle>
          <AlertDialogDescription>{meta.body}</AlertDialogDescription>
        </AlertDialogHeader>
        {/* Only a transition AWAY from management needs a reason recorded —
            reactivating is restoring the ordinary state and needs no excuse. */}
        {(action === 'freeze' || action === 'close') && (
          <div className="grid gap-1.5">
            <label htmlFor="lifecycle-note" className="text-xs font-medium">
              {t('project:lifecycleNoteLabel')}
            </label>
            <Input
              id="lifecycle-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('project:lifecycleNotePlaceholder')}
              className="h-8 text-xs"
              disabled={saving}
            />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>{t('common:cancel')}</AlertDialogCancel>
          <Button onClick={() => void apply()} disabled={saving}>
            {saving ? t('common:processing') : meta.confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The four lifecycle transitions as dropdown items, plus the dialog they open.
 *
 * Rendered from ONE place so the card's overflow menu and the project header
 * cannot offer different actions, and so the next surface that needs them
 * imports rather than retypes. Only the transitions that make sense for the
 * project's CURRENT state are offered: you cannot "reactivate" an Active project
 * and you cannot "reopen" a Frozen one, and showing both would be a menu that
 * lies about what it does.
 */
export function ProjectLifecycleMenuItems({
  project,
  onChanged,
  stopPropagation = false,
}: {
  project: Project;
  onChanged?: () => void;
  /** True when rendered inside a clickable card, so the card does not navigate. */
  stopPropagation?: boolean;
}) {
  const { t } = useTranslation(['project']);
  const state = lifecycleOf(project);
  const [dialogAction, setDialogAction] = useState<ProjectLifecycleAction | null>(null);

  const items: Array<{ action: ProjectLifecycleAction; label: string; icon: typeof Snowflake }> =
    state === 'active'
      ? [
          { action: 'freeze', label: t('project:freezeProject'), icon: Snowflake },
          { action: 'close', label: t('project:closeProject'), icon: Archive },
        ]
      : state === 'frozen'
        ? [
            { action: 'reactivate', label: t('project:reactivateProject'), icon: PlayCircle },
            { action: 'close', label: t('project:closeProject'), icon: Archive },
          ]
        : [{ action: 'reopen', label: t('project:reopenProject'), icon: Unlock }];

  return (
    <>
      {items.map(({ action, label, icon: Icon }) => (
        <DropdownMenuItem
          key={action}
          onClick={(e) => {
            if (stopPropagation) e.stopPropagation();
            setDialogAction(action);
          }}
        >
          <Icon className="h-4 w-4 mr-2" aria-hidden="true" />
          {label}
        </DropdownMenuItem>
      ))}
      <LifecycleConfirmDialog
        project={project}
        action={dialogAction}
        open={dialogAction !== null}
        onOpenChange={(open) => !open && setDialogAction(null)}
        onChanged={onChanged}
      />
    </>
  );
}
