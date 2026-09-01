/**
 * AddendaManager — manage a procurement package's addenda (Addendum 01…0N).
 * Operates on the package's `data.addenda[]` array; the parent persists the whole
 * data blob (notes-based storage rule: re-serialize the entire object on save).
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, FilePlus } from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { DatePicker } from '../ui/date-picker';
import type { Addendum } from '../../lib/procurement';
import { formatDate } from '../../lib/dateFormat';

const fmtDate = (ms?: number | null) => (ms ? formatDate(ms) : '—');
const pad2 = (n: number) => String(n).padStart(2, '0');

export function AddendaManager({
  addenda, onChange,
}: {
  addenda: Addendum[];
  onChange: (next: Addendum[]) => void | Promise<void>;
}) {
  const { t } = useTranslation(['registers', 'common']);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [issueDate, setIssueDate] = useState<Date | undefined>(undefined);
  const [description, setDescription] = useState('');

  const sorted = [...(addenda || [])].sort((a, b) => a.number - b.number);
  const nextNo = (sorted.length ? Math.max(...sorted.map((a) => a.number)) : 0) + 1;

  const add = async () => {
    const entry: Addendum = {
      number: nextNo,
      title: title.trim() || undefined,
      issueDate: issueDate ? issueDate.getTime() : null,
      description: description.trim() || undefined,
    };
    await onChange([...(addenda || []), entry]);
    setTitle(''); setIssueDate(undefined); setDescription(''); setAdding(false);
  };

  const remove = async (number: number) => {
    await onChange((addenda || []).filter((a) => a.number !== number));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          <FilePlus className="h-3 w-3" /> {t('registers:addendaHeadingCount', { n: sorted.length })}
        </div>
        {!adding && (
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs gap-1" onClick={() => setAdding(true)}>
            <Plus className="h-3 w-3" /> {t('registers:addendumButton', { no: pad2(nextNo) })}
          </Button>
        )}
      </div>

      {sorted.length > 0 && (
        <div className="rounded-md border divide-y">
          {sorted.map((a) => (
            <div key={a.number} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
              <span className="font-mono font-semibold w-10 shrink-0">{pad2(a.number)}</span>
              <span className="flex-1 truncate">{a.title || <span className="text-muted-foreground">{t('registers:untitledParens')}</span>}</span>
              <span className="text-muted-foreground shrink-0">{fmtDate(a.issueDate)}</span>
              <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-destructive hover:text-destructive" onClick={() => remove(a.number)}>
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {adding && (
        <div className="rounded-md border p-2.5 space-y-2 bg-muted/30">
          <div className="flex items-center gap-2">
            <span className="font-mono font-semibold text-xs w-10">{pad2(nextNo)}</span>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('registers:addendumTitlePlaceholder')} className="h-8 text-xs flex-1" />
            <div className="w-36"><DatePicker date={issueDate} setDate={setIssueDate} /></div>
          </div>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('registers:descriptionOptionalPlaceholder')} className="h-8 text-xs" />
          <div className="flex justify-end gap-1.5">
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => { setAdding(false); setTitle(''); setDescription(''); setIssueDate(undefined); }}>{t('common:cancel')}</Button>
            <Button size="sm" className="h-7 text-xs" onClick={add}>{t('common:add')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
