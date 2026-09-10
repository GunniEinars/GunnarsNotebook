/**
 * Verðlag — the vísitala a set of unit rates is quoted at.
 *
 * Every real kostnaðaráætlun carries it ("Vísitala: 129,5 / Dags: Ágúst 2026")
 * and nothing in the app modelled it, so a total could be years old with no way
 * to tell. It cannot be extracted reliably by the parser either — in the live
 * M-Hús workbook it sits in free-text skýringar at the bottom of the Safnblað,
 * not in a column — so it has to be settable by hand. This is that control.
 *
 * It is also the entry point for the whole re-indexing feature: `applyPriceIndex`
 * refuses to bring an estimate forward from an unknown base, and its refusal
 * message points the user at this card by name.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TrendingUp, AlertTriangle } from 'lucide-react';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';
import { readIndexStamp, isStaleIndex, indexAgeDays, formatIndexStamp } from '../../lib/costEstimate';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { useToast } from '../ui/toast';
import { cn } from '@/shared/utils/cn';

export function PriceLevelCard({ className = '' }: { className?: string }) {
  const { document, updateDocument } = useEstimateStore();
  const { t } = useTranslation(['costEstimate', 'common']);
  const toast = useToast();

  const stamp = readIndexStamp(document);
  // Kept as raw text, committed on save — the `NumericField` lesson: a controlled
  // numeric input that only accepts an already-valid value cannot be typed into,
  // because every multi-digit number passes through an invalid prefix.
  const [value, setValue] = useState(stamp ? String(stamp.value) : '');
  const [date, setDate] = useState(stamp?.date ?? '');
  const [label, setLabel] = useState(stamp?.label ?? '');

  if (!document) return null;

  const save = () => {
    // Accept both `129,5` and `129.5` — an Icelandic keyboard produces the comma.
    const parsed = Number(String(value).trim().replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast.error(t('costEstimate:priceLevelInvalid'));
      return;
    }
    updateDocument({
      metadata: {
        ...document.metadata,
        priceIndex: {
          value: parsed,
          date: date.trim() || undefined,
          label: label.trim() || undefined,
          source: document.metadata?.priceIndex?.source,
        },
      },
    });
    toast.success(t('costEstimate:priceLevelSaved'));
  };

  const stale = isStaleIndex(stamp);
  const age = indexAgeDays(stamp);

  return (
    <div className={cn('p-4 rounded-lg border space-y-3', className)}>
      <div className="flex items-center gap-2">
        <TrendingUp className="h-4 w-4" />
        <h4 className="font-medium">{t('costEstimate:priceLevelTitle')}</h4>
      </div>

      <p className="text-sm text-muted-foreground">
        {stamp ? formatIndexStamp(stamp) : t('costEstimate:priceLevelNotSet')}
      </p>

      {stale && (
        <p className="text-sm text-amber-700 dark:text-amber-400 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          {t('costEstimate:priceLevelStale', { days: age ?? 0 })}
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t('costEstimate:priceLevelIndexPlaceholder')}
          aria-label={t('costEstimate:priceLevelIndexPlaceholder')}
        />
        <Input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          aria-label={t('costEstimate:priceLevelDateLabel')}
        />
        <Input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t('costEstimate:priceLevelLabelPlaceholder')}
          aria-label={t('costEstimate:priceLevelLabelPlaceholder')}
        />
      </div>

      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">{t('costEstimate:priceLevelHint')}</p>
        <Button size="sm" variant="outline" onClick={save}>
          {t('common:save')}
        </Button>
      </div>
    </div>
  );
}
