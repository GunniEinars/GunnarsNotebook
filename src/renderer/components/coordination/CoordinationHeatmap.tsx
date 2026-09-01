/**
 * CoordinationHeatmap — discipline × gate readiness grid (Phase C).
 *
 * Rows = disciplines, columns = gates. Each cell prefers the PM's latest self-reported
 * readiness (from the standup) and otherwise derives a RAG from that discipline's outgoing
 * handoffs. Clicking a cell opens a small editor that upserts today's readiness snapshot.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { useToast } from '../ui/toast';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { ipc } from '../../lib/ipc';
import { emitDataChanged } from '../../lib/toolExecutor';
import {
  distinctDisciplines, readinessCell, latestReadiness,
  READINESS_STATUSES, READINESS_STATUS_LABEL,
  type CoordMilestone, type CoordInterface, type CoordReadiness, type ReadinessStatus, type TrafficLight,
} from '../../lib/coordination';

const CELL_BG: Record<TrafficLight, string> = {
  red: 'bg-red-500/85 text-white',
  yellow: 'bg-amber-400/85 text-amber-950',
  green: 'bg-green-500/80 text-white',
};
const CELL_EMPTY = 'bg-muted/40 text-muted-foreground';

interface EditState {
  discipline: string;
  gate: CoordMilestone;
  current: CoordReadiness | null;
}

export function CoordinationHeatmap({
  projectId, gates, interfaces, readiness, onChanged,
}: {
  projectId: string;
  gates: CoordMilestone[];
  interfaces: CoordInterface[];
  readiness: CoordReadiness[];
  onChanged: () => void;
}) {
  const toast = useToast();
  const { t } = useTranslation(['registers']);
  const [edit, setEdit] = useState<EditState | null>(null);

  const disciplines = distinctDisciplines(interfaces);
  const cols = [...gates].sort((a, b) => a.sequence - b.sequence);
  if (disciplines.length === 0 || cols.length === 0) return null;

  return (
    <div className="mb-5">
      <h3 className="text-sm font-medium mb-2 text-muted-foreground">{t('registers:readinessHeatmapTitle')}</h3>
      <div className="overflow-x-auto border rounded-lg">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>
              <th className="text-left px-3 py-2 sticky left-0 bg-card z-10">{t('registers:disciplineColumnHeader')}</th>
              {cols.map(g => (
                <th key={g.id} className="px-2 py-2 text-center font-medium whitespace-nowrap">{g.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {disciplines.map(d => (
              <tr key={d} className="border-t">
                <td className="px-3 py-1.5 font-medium sticky left-0 bg-card z-10 whitespace-nowrap">{d}</td>
                {cols.map(g => {
                  const cell = readinessCell(d, g, interfaces, readiness);
                  const bg = cell.source === 'none' ? CELL_EMPTY : CELL_BG[cell.rag];
                  const label = cell.percent != null ? `${Math.round(cell.percent)}%` : cell.source === 'derived' ? '•' : '–';
                  return (
                    <td key={g.id} className="px-1 py-1 text-center">
                      <button
                        onClick={() => setEdit({ discipline: d, gate: g, current: latestReadiness(readiness, d, g.id) })}
                        title={cell.source === 'reported' ? `${t('registers:reportedLabel')}${cell.blockers ? ` — ${cell.blockers}` : ''}` : cell.source === 'derived' ? t('registers:derivedTooltip') : t('registers:noConnectionTooltip')}
                        className={`w-full min-w-[52px] rounded px-2 py-1.5 font-semibold transition-opacity hover:opacity-80 ${bg}`}
                      >
                        {label}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {edit && (
        <ReadinessDialog
          projectId={projectId}
          edit={edit}
          onClose={() => setEdit(null)}
          onSaved={() => { setEdit(null); onChanged(); }}
          toastError={(m: string) => toast.error(m)}
          toastSuccess={(m: string) => toast.success(m)}
        />
      )}
    </div>
  );
}

function ReadinessDialog({
  projectId, edit, onClose, onSaved, toastError, toastSuccess,
}: {
  projectId: string;
  edit: EditState;
  onClose: () => void;
  onSaved: () => void;
  toastError: (m: string) => void;
  toastSuccess: (m: string) => void;
}) {
  const { t } = useTranslation(['registers', 'common']);
  const [percent, setPercent] = useState(edit.current?.percent != null ? String(edit.current.percent) : '');
  const [status, setStatus] = useState<ReadinessStatus>((edit.current?.status as ReadinessStatus) || 'on_track');
  const [blockers, setBlockers] = useState(edit.current?.blockers || '');
  const [saving, setSaving] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await ipc.coordination.readiness.upsert({
        projectId,
        disciplineLabel: edit.discipline,
        milestoneId: edit.gate.id,
        percent: percent ? Number(percent) : 0,
        status,
        blockers,
      });
      emitDataChanged({ type: 'coordination', action: 'update', projectId });
      toastSuccess(t('registers:readinessRecordedToast', { discipline: edit.discipline, gate: edit.gate.name }));
      onSaved();
    } catch (err) { toastError(t('registers:submittalFailedToast', { error: err })); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{edit.discipline} — {edit.gate.name}</DialogTitle></DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="pct">{t('registers:progressPercentLabel')}</Label>
              <Input id="pct" type="number" min={0} max={100} value={percent} onChange={e => setPercent(e.target.value)} placeholder="0–100" />
            </div>
            <div className="space-y-1.5">
              <Label>{t('common:status')}</Label>
              <Select value={status} onValueChange={v => setStatus(v as ReadinessStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {/* READINESS_STATUS_LABEL is deliberately Icelandic-first (see lib/coordination/types.ts) — not toggle-translated */}
                  {READINESS_STATUSES.map(s => <SelectItem key={s} value={s}>{READINESS_STATUS_LABEL[s]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="blk">{t('registers:blockersLabel')}</Label>
            <Textarea id="blk" value={blockers} onChange={e => setBlockers(e.target.value)} rows={2} placeholder={t('registers:blockersPlaceholder')} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t('common:cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? t('common:saving') : t('common:save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
