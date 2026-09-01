/**
 * ChainSuggestionBanner — shows inter-register chain action suggestions.
 *
 * Rendered inside detail dialogs (RFI, Risk, Change Order, Email Intel).
 * Each suggestion can be executed directly or dismissed for the session.
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import { Zap, X, Loader2, CheckCircle2, AlertTriangle, ChevronRight } from 'lucide-react';
import { Button } from '../ui/button';
import { useToast } from '../ui/toast';
import {
  ChainSuggestion,
  ChainUrgency,
  executeChainAction,
} from '../../lib/registerChainService';
import { tauriAdapter } from '../../lib/tauriAdapter';

interface Props {
  suggestions: ChainSuggestion[];
  /** Optional — called after successful execution so parent can refresh */
  onExecuted?: (suggestion: ChainSuggestion, resultId: string) => void;
}

const URGENCY_STYLES: Record<ChainUrgency, { container: string; icon: React.ReactNode; badge: string }> = {
  immediate: {
    container: 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/30',
    icon: <AlertTriangle className="h-3.5 w-3.5 text-red-500 shrink-0" />,
    badge: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  },
  suggested: {
    container: 'border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30',
    icon: <Zap className="h-3.5 w-3.5 text-amber-500 shrink-0" />,
    badge: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  },
  optional: {
    container: 'border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/30',
    icon: <ChevronRight className="h-3.5 w-3.5 text-blue-500 shrink-0" />,
    badge: 'bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300',
  },
};

const ACTION_LABEL_KEY: Record<string, string> = {
  create_change_order: 'registers:chainActionCreateCo',
  create_rfi: 'registers:chainActionCreateRfi',
  create_task: 'registers:chainActionCreateTask',
  create_risk: 'registers:chainActionCreateRisk',
  create_note: 'registers:chainActionCreateNote',
  update_risk: 'registers:chainActionUpdateRisk',
};

const URGENCY_LABEL_KEY: Record<ChainUrgency, string> = {
  immediate: 'registers:chainUrgencyImmediate',
  suggested: 'registers:chainUrgencySuggested',
  optional: 'registers:chainUrgencyOptional',
};

/**
 * Dedup check: returns suggestion IDs that are already fulfilled.
 * - create_change_order: check if a CO with linkedRfiId already exists
 * - create_risk: check if a risk with matching title prefix already exists
 * - create_task: check if a task with matching title prefix already exists
 */
async function checkAlreadyFulfilled(suggestions: ChainSuggestion[]): Promise<Set<string>> {
  const fulfilled = new Set<string>();
  for (const s of suggestions) {
    try {
      if (s.action === 'create_change_order' && s.prefill.linkedRfiId && s.prefill.projectId) {
        const cos = await tauriAdapter.invoke<any[]>('co:list', { projectId: s.prefill.projectId }) ?? [];
        if (cos.some((c: any) => c.linkedRfiId === s.prefill.linkedRfiId)) {
          fulfilled.add(s.id);
        }
      } else if (s.action === 'create_risk' && s.prefill.projectId) {
        const risks = await tauriAdapter.invoke<any[]>('risk:list', { projectId: s.prefill.projectId }) ?? [];
        const titleKey = (s.prefill.title ?? '').toLowerCase().slice(0, 30);
        if (risks.some((r: any) => (r.title ?? '').toLowerCase().includes(titleKey.slice(0, 20)))) {
          fulfilled.add(s.id);
        }
      } else if (s.action === 'create_task' && s.prefill.projectId) {
        const tasks = await tauriAdapter.invoke<any[]>('task:list', { projectId: s.prefill.projectId }) ?? [];
        const titleKey = (s.prefill.title ?? '').toLowerCase().slice(0, 25);
        if (tasks.some((t: any) => (t.title ?? '').toLowerCase().includes(titleKey.slice(0, 15)))) {
          fulfilled.add(s.id);
        }
      } else if (s.action === 'create_note' && s.prefill.projectId && s.prefill.title) {
        const notes = await tauriAdapter.invoke<any[]>('note:list', { projectId: s.prefill.projectId }) ?? [];
        const titleKey = (s.prefill.title ?? '').toLowerCase().slice(0, 30);
        if (notes.some((n: any) => (n.title ?? '').toLowerCase().includes(titleKey.slice(0, 20)))) {
          fulfilled.add(s.id);
        }
      }
    } catch { /* non-fatal — show suggestion if check fails */ }
  }
  return fulfilled;
}

export function ChainSuggestionBanner({ suggestions, onExecuted }: Props) {
  const toast = useToast();
  const { t } = useTranslation(['registers']);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [executing, setExecuting] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [alreadyFulfilled, setAlreadyFulfilled] = useState<Set<string>>(new Set());

  // Async dedup check on mount — hide suggestions where item already exists
  useEffect(() => {
    if (suggestions.length === 0) return;
    checkAlreadyFulfilled(suggestions).then(setAlreadyFulfilled).catch(() => {});
  }, [suggestions.map(s => s.id).join(',')]);

  const visible = suggestions.filter(s =>
    !dismissed.has(s.id) && !done.has(s.id) && !alreadyFulfilled.has(s.id)
  );
  if (visible.length === 0) return null;

  const handleExecute = async (s: ChainSuggestion) => {
    setExecuting(s.id);
    try {
      const result = await executeChainAction(s);
      setDone(prev => new Set([...prev, s.id]));
      toast.success(t('registers:chainDoneToastTitle'), result.message);
      onExecuted?.(s, result.id);
    } catch (err) {
      toast.error(t('registers:chainFailedToastTitle'), String(err));
    } finally {
      setExecuting(null);
    }
  };

  return (
    <div className="space-y-2 mt-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
        <Zap className="h-3 w-3" />
        {t('registers:atlasSuggestsHeading')}
      </div>
      <AnimatePresence initial={false}>
        {visible.map(s => {
          const style = URGENCY_STYLES[s.urgency];
          const isExecuting = executing === s.id;
          return (
            <motion.div
              key={s.id}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, height: 0, marginTop: 0 }}
              transition={{ duration: 0.15 }}
              className={`rounded-lg border p-3 ${style.container}`}
            >
              <div className="flex items-start gap-2">
                {style.icon}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className="text-xs font-semibold">{s.title}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${style.badge}`}>
                      {t(URGENCY_LABEL_KEY[s.urgency])}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{s.description}</p>
                </div>
                <button
                  onClick={() => setDismissed(prev => new Set([...prev, s.id]))}
                  className="shrink-0 text-muted-foreground/40 hover:text-muted-foreground transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex justify-end mt-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1.5"
                  disabled={isExecuting}
                  onClick={() => handleExecute(s)}
                >
                  {isExecuting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  {ACTION_LABEL_KEY[s.action] ? t(ACTION_LABEL_KEY[s.action]) : t('registers:chainActionExecuteFallback')}
                </Button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
