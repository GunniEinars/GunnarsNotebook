/**
 * Team page — Verkís staff (project_contacts.is_internal) and what each of
 * them currently has on their plate.
 *
 * "Who's working on what" is a name match against the free-text `assignee`
 * field on tasks (see lib/teamRollup.ts) — option A from the plan. There is
 * no assigneeContactId column; if name drift between this register and what
 * people type into EditTaskDialog turns out to lose real assignments, that
 * is the signal to build option B, not a reason to add fuzzier matching here.
 *
 * Drag a task chip from "Unassigned / unmatched" onto a member's card to
 * assign it (calls task:update). Tasks can also be dragged between member
 * cards to reassign. Uses the same react-dnd `TASK` drag type as the Kanban
 * board, so the drop handlers only need `item.id`.
 */

import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice } from '../components/project/ParkedProjectsNotice';
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { UsersRound, RefreshCw, Inbox } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { useToast } from '../components/ui/toast';
import { tauriAdapter } from '../lib/tauriAdapter';
import { DATA_CHANGED_EVENT, DataChangedDetail, emitDataChanged } from '../lib/toolExecutor';
import type { Task, Project } from '@/shared/types';
import type { Contact } from './ContactsRegister';
import { TeamMemberCard } from '../components/team/TeamMemberCard';
import { TeamTaskChip } from '../components/team/TeamTaskChip';
import { unmatchedTasks } from '../lib/teamRollup';
import { isOpenTask } from '../lib/taskStatus';
import { EditTaskDialog } from '../components/task/EditTaskDialog';

export function Team() {
  const { t } = useTranslation(['team', 'common']);
  const toast = useToast();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  const load = useCallback(async (soft = false) => {
    if (!soft) setLoading(true);
    try {
      const [contactList, taskList, projectList] = await Promise.all([
        tauriAdapter.invoke<Contact[]>('contact:list', {}),
        tauriAdapter.invoke<Task[]>('task:list', {}),
        tauriAdapter.invoke<Project[]>('project:list', undefined),
      ]);
      setContacts((contactList || []).filter((c) => c.isInternal));
      setTasks(taskList || []);
      setProjects(projectList || []);
    } catch (err) {
      toast.error(t('team:loadFailed'), String(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [toast, t]);

  useEffect(() => { load(); }, [load]);

  // Refresh when any task or contact changes elsewhere in the app.
  useEffect(() => {
    const handler = (e: CustomEvent<DataChangedDetail>) => {
      if (e.detail.type === 'task' || e.detail.type === 'contact' || e.detail.type === 'all') {
        load(true);
      }
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler as EventListener);
  }, [load]);

  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));

  const handleDropTask = async (taskId: string, contactName: string) => {
    const task = tasks.find((tk) => tk.id === taskId);
    if (!task || task.assignee === contactName) return;
    // Optimistic — the board should feel instant; load(true) below reconciles.
    setTasks((prev) => prev.map((tk) => (tk.id === taskId ? { ...tk, assignee: contactName } : tk)));
    try {
      await tauriAdapter.invoke('task:update', { id: taskId, data: { assignee: contactName } });
      emitDataChanged({ type: 'task', action: 'update', id: taskId });
      toast.success(t('team:taskAssignedTitle'), t('team:taskAssignedDesc', { name: contactName }));
    } catch (err) {
      toast.error(t('team:assignFailed'), String(err));
      load(true);
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    load(true);
  };

  // Who is working on what — on live projects. A frozen/closed project's tasks
  // do not load a person up while the job is set aside.
  const { parked, showParked } = useProjectVisibility(projects);
  const taskVisibility = partitionByProjectVisibility(tasks, (task) => task.projectId, parked, { showParked });
  const tasksInView = taskVisibility.visible;
  const unmatched = unmatchedTasks(tasksInView, contacts.map((c) => c.name)).filter(isOpenTask);

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border/40">
        <div className="flex items-center gap-2">
          <UsersRound className="h-5 w-5 text-primary/70" />
          <h1 className="text-lg font-semibold">{t('team:title')}</h1>
          <Badge variant="outline" className="text-xs">{contacts.length}</Badge>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleRefresh}
          disabled={refreshing}
          className="gap-1.5 text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {t('common:refresh')}
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
        <ParkedProjectsNotice hiddenCount={taskVisibility.hiddenCount} hasParked={parked.size > 0} />
        {loading ? (
          <p className="text-sm text-muted-foreground">{t('common:loading')}</p>
        ) : contacts.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground">
            <UsersRound className="h-10 w-10 mx-auto mb-3 opacity-20" />
            <p className="text-sm">{t('team:noTeamYet')}</p>
            <p className="text-xs mt-1">{t('team:noTeamHint')}</p>
          </div>
        ) : (
          <>
            {/* Unassigned / unmatched pool — drag onto a member card below */}
            <div className="rounded-xl border border-border/40 bg-muted/10 p-3">
              <div className="flex items-center gap-2 mb-2">
                <Inbox className="h-3.5 w-3.5 text-muted-foreground/60" />
                <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground/60">
                  {t('team:unassignedHeader', { n: unmatched.length })}
                </h2>
              </div>
              {unmatched.length === 0 ? (
                <p className="text-xs text-muted-foreground/50 py-2">{t('team:allAssigned')}</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                  {unmatched.map((task) => (
                    <TeamTaskChip
                      key={task.id}
                      task={task}
                      projectName={projectNameById.get(task.projectId)}
                      onClick={setEditingTask}
                    />
                  ))}
                </div>
              )}
            </div>

            {/* Team roster */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {contacts.map((contact) => (
                <TeamMemberCard
                  key={contact.id}
                  contact={contact}
                  tasks={tasksInView}
                  projectNameById={projectNameById}
                  onDropTask={handleDropTask}
                  onTaskClick={setEditingTask}
                />
              ))}
            </div>
          </>
        )}
      </div>

      <EditTaskDialog
        task={editingTask}
        open={!!editingTask}
        onOpenChange={(open) => !open && setEditingTask(null)}
        onTaskUpdated={() => load(true)}
      />
    </div>
  );
}

export default Team;
