/**
 * The multi-select banner shared by every register.
 *
 * All four registers (Upplýsingabeiðni, Fylgibréfaskrá, Breytingaskrá,
 * Áhættuskrá) had grown the same hand-written banner offering only DELETE. Four
 * copies of a banner is how the register pages drift — the exact reason
 * `navItems.ts` and `registerStatus.ts` exist — so this is one component, and
 * "set status on the selection" arrives on all four at once.
 *
 * The status vocabulary is passed IN, never chosen here: it comes from the
 * owning module (`rfiStatus.ts`, `riskStatus.ts`, `registerStatus.ts`) so a
 * register can never offer a status it cannot render.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, X, CheckSquare2, Square, Tag } from 'lucide-react';
import { Button } from '../ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';

export interface BulkStatusOption {
  value: string;
  label: string;
}

interface BulkActionBarProps {
  count: number;
  allSelected: boolean;
  onToggleSelectAll: () => void;
  onClear: () => void;
  /** Vocabulary for this register. Empty hides the status control entirely. */
  statusOptions: BulkStatusOption[];
  /** Applies the chosen status to the selection. Resolves when the batch is done. */
  onApplyStatus: (status: string) => Promise<void>;
  onDelete: () => void | Promise<void>;
  busy?: boolean;
  deleteLabel: string;
}

export function BulkActionBar({
  count,
  allSelected,
  onToggleSelectAll,
  onClear,
  statusOptions,
  onApplyStatus,
  onDelete,
  busy = false,
  deleteLabel,
}: BulkActionBarProps) {
  const { t } = useTranslation(['registers', 'common']);
  // Radix `SelectItem` must never carry value="" — an empty string crashes it —
  // so the placeholder is the trigger's own, and no sentinel item is rendered.
  const [pending, setPending] = useState<string>('');

  if (count === 0) return null;

  const apply = async (status: string) => {
    setPending(status);
    try {
      await onApplyStatus(status);
    } finally {
      // Reset so the control reads as an action, not as a filter that stuck.
      setPending('');
    }
  };

  return (
    <div className="mx-4 mt-3 mb-1 flex flex-wrap items-center gap-3 px-3 py-2 rounded-lg bg-primary/5 border border-primary/20">
      <span className="text-sm font-medium text-primary">
        {t('registers:selectedCount', { n: count })}
      </span>

      <Button size="sm" variant="outline" onClick={onToggleSelectAll} className="h-7 gap-1 text-xs">
        {allSelected ? <Square className="h-3 w-3" /> : <CheckSquare2 className="h-3 w-3" />}
        {allSelected ? t('registers:deselectAll') : t('registers:selectAll')}
      </Button>

      {statusOptions.length > 0 && (
        <div className="flex items-center gap-1.5">
          <Tag className="h-3 w-3 text-muted-foreground" />
          <Select value={pending} onValueChange={apply} disabled={busy}>
            <SelectTrigger className="h-7 w-[190px] text-xs">
              <SelectValue placeholder={t('registers:bulkSetStatusPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {statusOptions.map((o) => (
                <SelectItem key={o.value} value={o.value} className="text-xs">
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <Button
        size="sm"
        variant="destructive"
        onClick={() => void onDelete()}
        disabled={busy}
        className="h-7 gap-1 text-xs ml-auto"
      >
        <Trash2 className="h-3 w-3" />
        {busy ? t('common:working') : deleteLabel}
      </Button>

      <Button size="sm" variant="ghost" onClick={onClear} className="h-7 w-7 p-0" aria-label={t('common:clear')}>
        <X className="h-3 w-3" />
      </Button>
    </div>
  );
}
