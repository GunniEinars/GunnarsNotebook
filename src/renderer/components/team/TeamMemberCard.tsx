import { useDrop } from 'react-dnd';
import { useTranslation } from 'react-i18next';
import { Mail, Phone, AlertTriangle } from 'lucide-react';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import type { Task } from '@/shared/types';
import type { Contact } from '../../pages/ContactsRegister';
import { TeamTaskChip } from './TeamTaskChip';
import { workloadForContact } from '../../lib/teamRollup';

interface TeamMemberCardProps {
  contact: Contact;
  tasks: Task[];
  projectNameById: Map<string, string>;
  onDropTask: (taskId: string, contactName: string) => void;
  onTaskClick?: (task: Task) => void;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

export function TeamMemberCard({ contact, tasks, projectNameById, onDropTask, onTaskClick }: TeamMemberCardProps) {
  const { t } = useTranslation(['team', 'common']);
  const workload = workloadForContact(tasks, contact.name);

  const [{ isOver, canDrop }, drop] = useDrop({
    accept: 'TASK',
    drop: (item: { id: string }) => onDropTask(item.id, contact.name),
    collect: (monitor) => ({ isOver: monitor.isOver(), canDrop: monitor.canDrop() }),
  });

  const isActive = isOver && canDrop;

  return (
    <Card
      ref={drop as any}
      className={`transition-colors ${isActive ? 'border-primary bg-primary/5 ring-2 ring-primary/30' : 'border-border/50'}`}
    >
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start gap-3">
          <div className="flex items-center justify-center w-9 h-9 rounded-full bg-primary/10 text-primary text-sm font-semibold shrink-0">
            {initials(contact.name)}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold truncate">{contact.name}</p>
            <p className="text-xs text-muted-foreground truncate">
              {[contact.role, contact.company].filter(Boolean).join(' · ') || t('team:noRoleSet')}
            </p>
          </div>
        </div>

        {(contact.email || contact.phone) && (
          <div className="flex items-center gap-3 text-[11px] text-muted-foreground/70 flex-wrap">
            {contact.email && (
              <span className="flex items-center gap-1 truncate">
                <Mail className="h-2.5 w-2.5 shrink-0" />{contact.email}
              </span>
            )}
            {contact.phone && (
              <span className="flex items-center gap-1 shrink-0">
                <Phone className="h-2.5 w-2.5" />{contact.phone}
              </span>
            )}
          </div>
        )}

        <div className="flex items-center gap-1.5 flex-wrap">
          <Badge variant="secondary" className="text-[10px] h-5">
            {t('team:openCountBadge', { n: workload.open.length })}
          </Badge>
          {workload.overdue.length > 0 && (
            <Badge variant="outline" className="text-[10px] h-5 gap-1 text-red-500 border-red-400/40">
              <AlertTriangle className="h-2.5 w-2.5" />
              {t('team:overdueCountBadge', { n: workload.overdue.length })}
            </Badge>
          )}
          {workload.completedThisWeek.length > 0 && (
            <Badge variant="outline" className="text-[10px] h-5 text-emerald-600 border-emerald-400/40">
              {t('team:completedThisWeekBadge', { n: workload.completedThisWeek.length })}
            </Badge>
          )}
        </div>

        <div
          className={`space-y-1.5 min-h-[52px] rounded-md p-1.5 transition-colors ${
            isActive ? 'bg-primary/5' : ''
          }`}
        >
          {workload.open.length === 0 ? (
            <p className="text-[11px] text-muted-foreground/50 text-center py-3">
              {t('team:dropTaskHint')}
            </p>
          ) : (
            workload.open.slice(0, 5).map((task) => (
              <TeamTaskChip
                key={task.id}
                task={task}
                projectName={projectNameById.get(task.projectId)}
                onClick={onTaskClick}
              />
            ))
          )}
          {workload.open.length > 5 && (
            <p className="text-[10px] text-muted-foreground/50 text-center pt-1">
              {t('team:moreTasksHint', { n: workload.open.length - 5 })}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
