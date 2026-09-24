import { useEffect, useState } from 'react';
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

/** The outcome toast, in the past tense — the menu label is an instruction, not a result. */
const CHANGED_KEY = {
  freeze: 'project:lifecycleChangedFrozen',
  close: 'project:lifecycleChangedClosed',
  reactivate: 'project:lifecycleChangedActive',
  reopen: 'project:lifecycleChangedActive',
} as const;

/**
 * The state-change confirmation, with the note the audit trail wants.
 *
 * ── IT MUST NOT BE RENDERED INSIDE THE MENU ─────────────────────────────────
 *
 * This dialog used to be a child of `ProjectLifecycleMenuItems`, i.e. of
 * `DropdownMenuContent`. Selecting a Radix menu item closes the menu, and a
 * closed menu UNMOUNTS its content — so the dialog, and the state that opened
 * it, were torn down with it. Measured in the built app: mounted at +60 ms,
 * gone at +235 ms (the menu's exit animation), `project_lifecycle_set` never
 * called. That is the "Frysta verkefni appears and then disappears" report.
 * Every gate stayed green because the native harness drove the transition
 * through `invoke()` and never clicked the menu.
 *
 * The owner of the menu therefore owns the dialog and renders it as a SIBLING of
 * the `DropdownMenu` — the pattern the card's Edit and Delete dialogs already
 * used, which is why those worked. (Inside a `ProjectCard` it must also sit
 * outside the `<Card>`: React events bubble through the component tree, not the
 * DOM, so a click in a portalled dialog would otherwise reach the card's own
 * `onClick` and navigate away mid-confirmation.)
 *
 * Uses the app's AlertDialog primitive rather than `ConfirmDialog`, because this
 * dialog needs a text field and `window.prompt` returns null in WebView2.
 */
export function ProjectLifecycleDialog({
  project,
  action,
  onOpenChange,
  onChanged,
}: {
  project: Project;
  action: ProjectLifecycleAction | null;
  onOpenChange: (open: boolean) => void;
  /** Receives the CANONICAL row the command returned — never the request. */
  onChanged?: (updated: Project) => void;
}) {
  const { t } = useTranslation(['project', 'common']);
  const toast = useToast();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  // A cancelled Freeze must not leave its reason pre-filled in a later Close.
  useEffect(() => {
    setNote('');
  }, [action, project.id]);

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
    const target = lifecycleActionTarget(action);
    setSaving(true);
    try {
      const updated = await ipc.project.setLifecycle(project.id, target, {
        changedBy: 'ui',
        note: note.trim(),
      });
      // Read-back, not assumption: the command returns the row it wrote, and a
      // success toast is only earned by a row that actually holds the target.
      if (!updated || lifecycleOf(updated) !== target) {
        throw new Error(
          t('project:lifecycleChangeNotApplied', { state: String(updated?.lifecycle ?? '') }),
        );
      }
      // Every list, badge, filter and Atlas surface reads project state through
      // DATA_CHANGED_EVENT; without this the loop would keep running on a
      // project the user just froze until the next manual refresh. Imported
      // dynamically so a project card does not pull the whole tool executor
      // into its bundle for one event.
      void import('../../lib/toolExecutor').then(({ emitDataChanged }) =>
        emitDataChanged({ type: 'project', action: 'update', id: project.id }),
      );
      toast.success(t(CHANGED_KEY[action]), project.name);
      onOpenChange(false);
      // The wire row's authority fields, onto the domain row the caller holds.
      onChanged?.({
        ...project,
        lifecycle: updated.lifecycle,
        lifecycleChangedAt: updated.lifecycleChangedAt,
        lifecycleChangedBy: updated.lifecycleChangedBy,
        lifecycleNote: updated.lifecycleNote,
        updatedAt: updated.updatedAt,
      });
    } catch (e) {
      // A refused or failed state change must say so — a toast, not a console
      // line, because the user pressed a button and is waiting for an answer.
      // The dialog stays open so the user can retry or cancel.
      toast.error(t('project:lifecycleChangeFailed'), e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AlertDialog open onOpenChange={saving ? undefined : onOpenChange}>
      <AlertDialogContent data-testid="project-lifecycle-dialog">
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
 * The lifecycle transitions as dropdown items. Selecting one REQUESTS the
 * transition; it does not own the confirmation (see `ProjectLifecycleDialog`
 * for why it cannot).
 *
 * Rendered from ONE place so the card's overflow menu and the project header
 * cannot offer different actions. Only the transitions that make sense for the
 * project's CURRENT state are offered: you cannot "reactivate" an Active project
 * and you cannot "reopen" a Frozen one, and showing both would be a menu that
 * lies about what it does.
 */
export function ProjectLifecycleMenuItems({
  project,
  onSelect,
  stopPropagation = false,
}: {
  project: Project;
  onSelect: (action: ProjectLifecycleAction) => void;
  /** True when rendered inside a clickable card, so the card does not navigate. */
  stopPropagation?: boolean;
}) {
  const { t } = useTranslation(['project']);
  const state = lifecycleOf(project);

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
          data-testid={`project-lifecycle-${action}`}
          onClick={(e) => {
            if (stopPropagation) e.stopPropagation();
            onSelect(action);
          }}
        >
          <Icon className="h-4 w-4 mr-2" aria-hidden="true" />
          {label}
        </DropdownMenuItem>
      ))}
    </>
  );
}
