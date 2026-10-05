import { useEffect, useState } from 'react';
import { FlaskConical } from 'lucide-react';

import { ipc } from '../../lib/ipc';

/**
 * Phase 3B — a visible, unmissable indicator when the app runs against an
 * alternate data root (`GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH`).
 *
 * Operator safety: an isolated test instance must never look like production.
 * Also prefixes the window title so the state survives a screenshot of the
 * title bar. Mounted once, in the app shell.
 */
export function IsolatedInstanceBanner() {
  const [status, setStatus] = useState<{ root: string; isolated: boolean; label: string } | null>(null);

  useEffect(() => {
    let alive = true;
    ipc.system
      .dataRootStatus()
      .then((s) => {
        if (!alive) return;
        setStatus(s);
        if (s?.isolated && typeof document !== 'undefined') {
          document.title = `[ISOLATED] ${document.title}`;
        }
      })
      .catch(() => {
        /* Not being able to read the root is not itself a failure worth a banner. */
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!status?.isolated) return null;

  return (
    <div
      role="status"
      data-isolated-instance
      title={status.root}
      className="flex items-center gap-2 px-3 py-1 text-xs font-semibold bg-amber-500 text-black border-b border-amber-700 shrink-0"
    >
      <FlaskConical className="h-3.5 w-3.5" />
      <span>ISOLATED INSTANCE — TEST DATA</span>
      <span className="font-normal opacity-80 truncate">{status.label}</span>
    </div>
  );
}
