import { useState } from 'react';
import { ChevronDown, ChevronRight, Terminal } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ToolCall } from '@/shared/types';
import { toolResultRowCount } from '../../lib/toolResultPresentation';

/**
 * Phase 7C — a compact, inspectable summary of the tools one turn ran.
 *
 * The model still receives the FULL structured result; this is only what the
 * user sees, and it must not be a wall of rows. One header line (the action, a
 * count when there were several, the result's own row count when it has one)
 * with the details one click away — so a dozen calls never bury the answer, and
 * every call stays inspectable.
 *
 * For a read-only call the DETAIL is the result itself, verbatim: collapsing a
 * listing here is a presentation change only. `splitToolResults` (the same
 * boundary the chat body uses) decides which text is a result, so the summary
 * and the body can never disagree about what was collapsed.
 */
export function ToolCallSummary({ calls }: { calls: ToolCall[] }) {
  const { t } = useTranslation(['ai']);
  const [open, setOpen] = useState(false);

  if (!calls || calls.length === 0) return null;

  const first = calls[0].name;
  const extra = calls.length - 1;
  // The header count is the result's own row count, not the call count — a
  // single `list_tasks` that returned 24 rows is the case this exists for.
  const rowCount = calls.reduce((sum, c) => sum + (c.resultContent ? toolResultRowCount(c.resultContent) : 0), 0);

  return (
    <div className="mt-2" data-testid="tool-call-summary">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-[10px] opacity-70 hover:opacity-100 transition-opacity"
        aria-expanded={open}
        data-testid="tool-call-summary-toggle"
      >
        {open ? (
          <ChevronDown className="h-2.5 w-2.5" />
        ) : (
          <ChevronRight className="h-2.5 w-2.5" />
        )}
        <Terminal className="h-2.5 w-2.5" />
        <span>{t('ai:actionLabel', { name: first })}</span>
        {extra > 0 && <span className="font-medium">+{extra}</span>}
        {rowCount > 0 && (
          <span className="font-medium" data-testid="tool-call-summary-count">
            · {t(rowCount === 1 ? 'ai:toolResultRowCountOne' : 'ai:toolResultRowCountOther', { n: rowCount })}
          </span>
        )}
      </button>
      {open && (
        <div data-testid="tool-call-summary-details">
          <ul className="mt-1 space-y-0.5 pl-5">
            {calls.map((c, i) => (
              <li key={i} className="text-[10px] opacity-70">
                <span className="font-medium">{c.name}</span>
                {c.args && Object.keys(c.args).length > 0 && (
                  <span className="text-muted-foreground break-all"> · {JSON.stringify(c.args)}</span>
                )}
                {c.resultContent && (
                  <pre
                    className="mt-0.5 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-background/60 p-2 text-[10px] leading-snug"
                    data-testid="tool-result-full"
                  >
                    {c.resultContent}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
