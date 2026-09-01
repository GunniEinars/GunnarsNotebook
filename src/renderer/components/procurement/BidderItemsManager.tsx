/**
 * BidderItemsManager — manage a bidder's queries (Q1…Qn) or clarifications (C1…Cn).
 * Both are dated, numbered Q&A items; one component handles both via `kind`.
 * Operates on the bidder's `data.queries[]` / `data.clarifications[]`; the parent
 * persists the whole data blob.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, Check, HelpCircle, MessageSquare } from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { DatePicker } from '../ui/date-picker';
import { formatDate } from '../../lib/dateFormat';

type Kind = 'query' | 'clarification';

interface Cfg {
  prefix: string; labelKey: string; singularTextPlaceholderKey: string; icon: React.ElementType;
  textField: string; dateAField: string; dateBField: string;
  dateALabelKey: string; dateBLabelKey: string;
  // openStatus/resolvedStatus are STORED data values (persisted on the record) —
  // stable English constants, never translated. *LabelKey are display-only.
  openStatus: string; resolvedStatus: string;
  openStatusLabelKey: string; resolvedStatusLabelKey: string; resolveLabelKey: string;
}

const CONFIG: Record<Kind, Cfg> = {
  query: {
    prefix: 'Q', labelKey: 'registers:queriesLabel', singularTextPlaceholderKey: 'registers:querySingularTextPlaceholder', icon: HelpCircle,
    textField: 'queryText', dateAField: 'receivedDate', dateBField: 'answeredDate',
    dateALabelKey: 'registers:receivedLabel', dateBLabelKey: 'registers:answeredLabel',
    openStatus: 'Pending', resolvedStatus: 'Answered',
    openStatusLabelKey: 'registers:bidderItemPendingLabel', resolvedStatusLabelKey: 'registers:answeredLabel', resolveLabelKey: 'registers:answerActionLabel',
  },
  clarification: {
    prefix: 'C', labelKey: 'registers:clarificationsLabel', singularTextPlaceholderKey: 'registers:clarificationSingularTextPlaceholder', icon: MessageSquare,
    textField: 'requestText', dateAField: 'sentDate', dateBField: 'receivedDate',
    dateALabelKey: 'registers:sentLabel', dateBLabelKey: 'registers:receivedLabel',
    openStatus: 'Pending', resolvedStatus: 'Resolved',
    openStatusLabelKey: 'registers:bidderItemPendingLabel', resolvedStatusLabelKey: 'registers:resolvedLabel', resolveLabelKey: 'registers:resolveActionLabel',
  },
};

const fmtDate = (ms?: number | null) => (ms ? formatDate(ms) : '—');
const OVERDUE_DAYS = 3;

export function BidderItemsManager({
  kind, items, onChange,
}: {
  kind: Kind;
  items: any[];
  onChange: (next: any[]) => void | Promise<void>;
}) {
  const { t } = useTranslation(['registers', 'common']);
  const cfg = CONFIG[kind];
  const Icon = cfg.icon;
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [dateA, setDateA] = useState<Date | undefined>(new Date());

  const sorted = [...(items || [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const nextIndex = (sorted.length ? Math.max(...sorted.map((i) => i.index ?? 0)) : 0) + 1;

  const isOverdue = (it: any) =>
    !it[cfg.dateBField] && it[cfg.dateAField] &&
    (Date.now() - it[cfg.dateAField]) / 86_400_000 >= OVERDUE_DAYS;

  const add = async () => {
    const entry: any = {
      index: nextIndex,
      [cfg.textField]: text.trim() || undefined,
      [cfg.dateAField]: dateA ? dateA.getTime() : Date.now(),
      [cfg.dateBField]: null,
      status: cfg.openStatus,
    };
    await onChange([...(items || []), entry]);
    setText(''); setDateA(new Date()); setAdding(false);
  };

  const resolve = async (index: number) => {
    await onChange((items || []).map((it) =>
      it.index === index ? { ...it, [cfg.dateBField]: Date.now(), status: cfg.resolvedStatus } : it,
    ));
  };

  const remove = async (index: number) => {
    await onChange((items || []).filter((it) => it.index !== index));
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
          <Icon className="h-3 w-3" /> {t(cfg.labelKey)} ({sorted.length})
        </div>
        {!adding && (
          <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[11px] gap-1" onClick={() => setAdding(true)}>
            <Plus className="h-2.5 w-2.5" /> {t('common:add')}
          </Button>
        )}
      </div>

      {sorted.length > 0 && (
        <div className="rounded-md border divide-y">
          {sorted.map((it) => {
            const overdue = isOverdue(it);
            const resolved = !!it[cfg.dateBField];
            return (
              <div key={it.index} className="flex items-center gap-2 px-2 py-1 text-[11px]">
                <span className="font-mono font-semibold w-6 shrink-0">{cfg.prefix}{it.index}</span>
                <span className="flex-1 truncate">{it[cfg.textField] || <span className="text-muted-foreground">{t('registers:noTextFallback')}</span>}</span>
                <span className="text-muted-foreground shrink-0">{t(cfg.dateALabelKey)} {fmtDate(it[cfg.dateAField])}</span>
                <span className={`shrink-0 ${overdue ? 'text-red-500 font-semibold' : 'text-muted-foreground'}`}>
                  {resolved ? `${t(cfg.dateBLabelKey)} ${fmtDate(it[cfg.dateBField])}` : overdue ? t('registers:overdueLabel') : t(cfg.openStatusLabelKey)}
                </span>
                {!resolved && (
                  <Button variant="ghost" size="sm" className="h-5 w-5 p-0 text-green-600 hover:text-green-700" title={t(cfg.resolveLabelKey)} onClick={() => resolve(it.index)}>
                    <Check className="h-3 w-3" />
                  </Button>
                )}
                <Button variant="ghost" size="sm" className="h-5 w-5 p-0 text-destructive hover:text-destructive" onClick={() => remove(it.index)}>
                  <Trash2 className="h-2.5 w-2.5" />
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {adding && (
        <div className="rounded-md border p-2 space-y-1.5 bg-muted/30">
          <div className="flex items-center gap-2">
            <span className="font-mono font-semibold text-[11px] w-6">{cfg.prefix}{nextIndex}</span>
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t(cfg.singularTextPlaceholderKey)} className="h-7 text-[11px] flex-1" />
            <div className="w-32"><DatePicker date={dateA} setDate={setDateA} /></div>
          </div>
          <div className="flex justify-end gap-1.5">
            <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => { setAdding(false); setText(''); }}>{t('common:cancel')}</Button>
            <Button size="sm" className="h-6 text-[11px]" onClick={add}>{t('common:add')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
