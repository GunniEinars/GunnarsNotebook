import { useCallback, useEffect, useState } from 'react';
import { Hash } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { useToast } from '../ui/toast';
import { ipc } from '../../lib/ipc';
import { appError } from '../../store/useLogStore';

/**
 * Preview-first numbering of a project's UNNUMBERED RFIs.
 *
 * `rfi_backfill_numbers` is idempotent and never renumbers a non-blank number.
 * The dialog ALWAYS previews first and requires an explicit confirmation before
 * it applies — the command is never run automatically. A project must be
 * selected; the button that opens this is only offered when one is.
 */
export function RfiNumberBackfillDialog({
  open,
  onOpenChange,
  projectId,
  onApplied,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  onApplied?: () => void;
}) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<Array<{ id: string; subject: string; rfiNo: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const loadPreview = useCallback(async () => {
    if (!projectId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const preview = await ipc.rfi.backfillNumbers(projectId, false);
      setRows(Array.isArray(preview) ? preview : []);
    } catch (e) {
      appError('[RFI backfill]', `preview failed: ${String(e)}`);
      setError(String(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (open) void loadPreview();
  }, [open, loadPreview]);

  const apply = useCallback(async () => {
    setConfirming(false);
    setLoading(true);
    setError(null);
    try {
      const applied = await ipc.rfi.backfillNumbers(projectId, true);
      const n = Array.isArray(applied) ? applied.length : 0;
      toast.success(n === 1 ? '1 RFI numbered' : `${n} RFIs numbered`);
      onApplied?.();
      // Re-preview — it must now report nothing left to number (idempotent).
      await loadPreview();
    } catch (e) {
      appError('[RFI backfill]', `apply failed: ${String(e)}`);
      toast.error('Numbering failed', String(e));
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [projectId, toast, onApplied, loadPreview]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Hash className="h-5 w-5" /> Number unnumbered RFIs
            </DialogTitle>
            <DialogDescription>
              Applies the next free RFI number to each unnumbered row of this project. A number that
              already exists is never changed. Nothing is written until you confirm.
            </DialogDescription>
          </DialogHeader>

          {!projectId ? (
            <p className="text-sm text-muted-foreground">Select a project first.</p>
          ) : loading ? (
            <p className="text-sm text-muted-foreground">Reading…</p>
          ) : error ? (
            <p className="text-sm text-red-600 dark:text-red-400">Could not read RFIs: {error}</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Every RFI in this project already has a number. Nothing to do.
            </p>
          ) : (
            <div className="max-h-80 overflow-auto rounded border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Subject</th>
                    <th className="px-3 py-2 w-32">Proposed number</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="px-3 py-2">{r.subject || '(no subject)'}</td>
                      <td className="px-3 py-2 font-medium">{r.rfiNo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
              Cancel
            </Button>
            <Button
              onClick={() => setConfirming(true)}
              disabled={loading || rows.length === 0}
            >
              {rows.length > 0 ? `Apply to ${rows.length} RFI(s)` : 'Apply'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Apply RFI numbers?"
        description={`This writes a number to ${rows.length} RFI row(s). Existing numbers are never changed.`}
        onConfirm={apply}
      />
    </>
  );
}
