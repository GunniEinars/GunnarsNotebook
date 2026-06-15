/**
 * JobTracker — persistent component that subscribes to Rust `job:complete` / `job:failed`
 * Tauri events and shows toast notifications. Lives in App.tsx so it survives navigation.
 */

import { useEffect } from 'react';
import { useJobStore } from '../store/useJobStore';
import { useToast } from './ui/toast';
import { emitDataChanged } from '../lib/toolExecutor';
import { tauriAdapter } from '../lib/tauriAdapter';

interface JobCompletePayload {
  id: string;
  jobType: string;
  summary: string;
  actionsExecuted: number;
}

interface JobFailedPayload {
  id: string;
  jobType: string;
  error: string;
}

export function JobTracker() {
  const { completeJob, failJob } = useJobStore();
  const toast = useToast();

  useEffect(() => {
    let unlistenComplete: (() => void) | null = null;
    let unlistenFailed: (() => void) | null = null;

    (async () => {
      unlistenComplete = await tauriAdapter.listen(
        'job:complete',
        (event: { payload: JobCompletePayload }) => {
          const { id, jobType, summary, actionsExecuted } = event.payload;
          completeJob(id, summary);

          const label = jobType === 'extract_catchup' ? 'Extraction complete' : 'Job complete';
          if (actionsExecuted > 0) {
            toast.success(label, summary);
            // Trigger data refresh so Kanban/list views update
            emitDataChanged({ type: 'all', action: 'create' });
          } else {
            toast.info(label, summary || 'No items were created.');
          }
        }
      );

      unlistenFailed = await tauriAdapter.listen(
        'job:failed',
        (event: { payload: JobFailedPayload }) => {
          const { id, jobType, error } = event.payload;
          failJob(id, error);
          const label = jobType === 'extract_catchup' ? 'Extraction failed' : 'Job failed';
          toast.error(label, error || 'An unknown error occurred.');
        }
      );
    })();

    return () => {
      unlistenComplete?.();
      unlistenFailed?.();
    };
  }, []);

  // No visible UI — notifications are delivered via toast
  return null;
}


