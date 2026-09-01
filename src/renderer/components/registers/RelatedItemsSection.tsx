/**
 * RelatedItemsSection — shows cross-register related items inside detail dialogs.
 *
 * Usage:
 *   <RelatedItemsSection type="rfi-tasks" sourceId={rfi.id} projectId={rfi.projectId} subject={rfi.subject} />
 *   <RelatedItemsSection type="co-source-rfi" linkedRfiId={co.linkedRfiId} projectId={co.projectId} />
 *   <RelatedItemsSection type="risk-tasks" riskTitle={risk.title} projectId={risk.projectId} />
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, CheckSquare, AlertTriangle, Loader2, ExternalLink } from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { isCompletedTask } from '../../lib/taskStatus';

// ── RFI → related Tasks ───────────────────────────────────────────────────────

function RfiTasksSection({ sourceId, projectId, subject, rfiNo }: { sourceId: string; projectId: string; subject: string; rfiNo?: string }) {
  const { t } = useTranslation(['registers']);
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    tauriAdapter.invoke<any[]>('task:list', { projectId })
      .then(list => {
        const all = list ?? [];
        const linked: any[] = [];

        for (const t of all) {
          const text = `${t.title} ${t.description || ''} ${JSON.stringify(t.tags || [])}`.toLowerCase();
          // Tier 1: exact RFI number match (e.g. "RFI-007", "RFI 007", "RFI007")
          if (rfiNo && rfiNo.trim() && text.includes(rfiNo.trim().toLowerCase())) {
            linked.push(t); continue;
          }
          // Tier 2: RFI UUID prefix match (first 8 chars — set explicitly when chain creates the task)
          if (text.includes(sourceId.slice(0, 8).toLowerCase())) {
            linked.push(t); continue;
          }
          // No Tier 3 — word-match produces too many false positives
          if (linked.length >= 4) break;
        }
        setTasks(linked.slice(0, 4));
      })
      .catch(() => setTasks([]))
      .finally(() => setLoading(false));
  }, [sourceId, projectId, subject, rfiNo]);

  if (loading) return <SectionShell title={t('registers:relatedTasksLoadingTitle')}><Loader2 className="h-3 w-3 animate-spin text-muted-foreground" /></SectionShell>;
  if (tasks.length === 0) return null;

  return (
    <SectionShell title={t('registers:tasksReferencingRfiTitle')}>
      {tasks.map(t => (
        <div key={t.id} className="flex items-center gap-2">
          <CheckSquare className="h-3 w-3 text-blue-500 shrink-0" />
          <span className="text-xs truncate">{t.title}</span>
          <span className={`text-[10px] px-1 rounded shrink-0 ${
            isCompletedTask(t) ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300' :
            t.status === 'in-progress' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300' :
            'bg-muted text-muted-foreground'
          }`}>{t.status?.replace('-', ' ')}</span>
        </div>
      ))}
    </SectionShell>
  );
}

// ── CO → source RFI ───────────────────────────────────────────────────────────

function CoSourceRfiSection({ linkedRfiId, projectId }: { linkedRfiId: string; projectId: string }) {
  const { t } = useTranslation(['registers']);
  const [rfi, setRfi] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    tauriAdapter.invoke<any[]>('rfi:list', { projectId })
      .then(list => {
        const found = (list ?? []).find(r => r.id === linkedRfiId);
        setRfi(found ?? null);
      })
      .catch(() => setRfi(null))
      .finally(() => setLoading(false));
  }, [linkedRfiId, projectId]);

  if (loading) return <SectionShell title={t('registers:sourceRfiTitle')}><Loader2 className="h-3 w-3 animate-spin text-muted-foreground" /></SectionShell>;
  if (!rfi) return (
    <SectionShell title={t('registers:sourceRfiTitle')}>
      <span className="text-xs text-muted-foreground italic">{t('registers:rfiNotFoundInProject', { id: linkedRfiId.slice(0, 8) })}</span>
    </SectionShell>
  );

  return (
    <SectionShell title={t('registers:raisedFromRfiTitle')}>
      <div className="rounded-md border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/30 p-2.5 space-y-1">
        <div className="flex items-center gap-2">
          <ExternalLink className="h-3 w-3 text-orange-500 shrink-0" />
          <span className="text-xs font-medium">{rfi.rfiNo ? `RFI ${rfi.rfiNo} — ` : ''}{rfi.subject}</span>
        </div>
        <div className="text-[10px] text-muted-foreground flex gap-3">
          <span>{t('registers:statusColonLabel')} <strong>{rfi.status}</strong></span>
          {rfi.costImpact && <span className="text-orange-600 dark:text-orange-400 font-medium">{t('registers:costImpactBadge')}</span>}
          {rfi.response && <span className="text-green-600 dark:text-green-400">{t('registers:responseReceivedBadge')}</span>}
        </div>
        {rfi.response && (
          <p className="text-xs text-muted-foreground line-clamp-2">{rfi.response}</p>
        )}
      </div>
    </SectionShell>
  );
}

// ── Risk → mitigation tasks ───────────────────────────────────────────────────

function RiskTasksSection({ riskTitle, projectId }: { riskTitle: string; projectId: string }) {
  const { t } = useTranslation(['registers']);
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    tauriAdapter.invoke<any[]>('task:list', { projectId })
      .then(list => {
        const mitigateTitle = `mitigate: ${riskTitle.toLowerCase()}`;
        const linked = (list ?? []).filter(t => {
          const titleLower = (t.title ?? '').toLowerCase();
          const tags = JSON.stringify(t.tags || []).toLowerCase();
          // Tier 1: exact "Mitigate: [risk title]" pattern
          if (titleLower.startsWith(mitigateTitle.slice(0, 30))) return true;
          // Tier 2: task tagged with "Risk" and title contains first 3 words of risk title
          const riskWords = riskTitle.toLowerCase().split(/\s+/).slice(0, 3);
          const matchCount = riskWords.filter(w => titleLower.includes(w)).length;
          if (tags.includes('risk') && matchCount >= 2) return true;
          return false;
        }).slice(0, 3);
        setTasks(linked);
      })
      .catch(() => setTasks([]))
      .finally(() => setLoading(false));
  }, [riskTitle, projectId]);

  if (loading || tasks.length === 0) return null;

  return (
    <SectionShell title={t('registers:mitigationTasksTitle')}>
      {tasks.map(t => (
        <div key={t.id} className="flex items-center gap-2">
          <AlertTriangle className="h-3 w-3 text-amber-500 shrink-0" />
          <span className="text-xs truncate">{t.title}</span>
          <span className={`text-[10px] px-1 rounded shrink-0 ${
            isCompletedTask(t) ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300' :
            'bg-muted text-muted-foreground'
          }`}>{t.status?.replace('_', ' ')}</span>
        </div>
      ))}
    </SectionShell>
  );
}

// ── Shell wrapper ─────────────────────────────────────────────────────────────

function SectionShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-3 pt-3 border-t border-border/50">
      <div className="flex items-center gap-1.5 mb-2">
        <Link2 className="h-3 w-3 text-muted-foreground" />
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</span>
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

// ── Public exports ────────────────────────────────────────────────────────────

export type RelatedItemsType = 'rfi-tasks' | 'co-source-rfi' | 'risk-tasks';

interface RelatedItemsProps {
  type: RelatedItemsType;
  // rfi-tasks
  sourceId?: string;
  subject?: string;
  rfiNo?: string;
  // co-source-rfi
  linkedRfiId?: string;
  // risk-tasks
  riskTitle?: string;
  // shared
  projectId: string;
}

export function RelatedItemsSection({ type, sourceId, subject, rfiNo, linkedRfiId, riskTitle, projectId }: RelatedItemsProps) {
  if (type === 'rfi-tasks' && sourceId && subject) {
    return <RfiTasksSection sourceId={sourceId} projectId={projectId} subject={subject} rfiNo={rfiNo} />;
  }
  if (type === 'co-source-rfi' && linkedRfiId) {
    return <CoSourceRfiSection linkedRfiId={linkedRfiId} projectId={projectId} />;
  }
  if (type === 'risk-tasks' && riskTitle) {
    return <RiskTasksSection riskTitle={riskTitle} projectId={projectId} />;
  }
  return null;
}
