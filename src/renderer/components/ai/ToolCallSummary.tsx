import { useState } from 'react';
import { ChevronDown, ChevronRight, Terminal } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ToolCall } from '@/shared/types';

/**
 * Phase 7C — a compact, inspectable summary of the tools one turn ran.
 *
 * The model still receives the FULL structured result; this is only what the
 * user sees, and it must not be a wall of rows. One header line (the action, a
 * count when there were several) with the details one click away — so a dozen
 * calls never bury the answer, and every call stays inspectable.
 */
export function ToolCallSummary({ calls }: { calls: ToolCall[] }) {
  const { t } = useTranslation(['ai']);
  const [open, setOpen] = useState(false);

  if (!calls || calls.length === 0) return null;

  const first = calls[0].name;
  const extra = calls.length - 1;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-[10px] opacity-70 hover:opacity-100 transition-opacity"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown className="h-2.5 w-2.5" />
        ) : (
          <ChevronRight className="h-2.5 w-2.5" />
        )}
        <Terminal className="h-2.5 w-2.5" />
        <span>{t('ai:actionLabel', { name: first })}</span>
        {extra > 0 && <span className="font-medium">+{extra}</span>}
      </button>
      {open && (
        <ul className="mt-1 space-y-0.5 pl-5">
          {calls.map((c, i) => (
            <li key={i} className="text-[10px] opacity-70">
              <span className="font-medium">{c.name}</span>
              {c.args && Object.keys(c.args).length > 0 && (
                <span className="text-muted-foreground break-all"> · {JSON.stringify(c.args)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
