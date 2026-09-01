import { useEffect, useState, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Progress } from '../ui/progress';
import { Button } from '../ui/button';
import { Loader2, X, FileText, Image, BookOpen } from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';
import type { IngestJobView, Asset as AssetWire } from '../../lib/bindings';

/** Custom event dispatched after uploads create ingest jobs.
 *  Notebook.tsx fires this so JobProgressPanel refreshes immediately
 *  instead of waiting for the next poll cycle. */
export const INGEST_JOBS_CHANGED_EVENT = 'ingest-jobs-changed';

// Derived from the ts-rs–generated wire type (Rust IngestJobView = source of truth);
// status narrowed to its enum.
interface IngestJob extends Omit<IngestJobView, 'status'> {
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed';
}

// Payload shape from the Tauri ingest:progress event
interface IngestProgressEvent {
  job_id: string;
  asset_id: string;
  status: string;
  progress: number;
  step?: string;
  current_page: number;
  total_pages: number;
  error?: string;
}

// Minimal view over the wire Asset (Rust = source of truth for these field names);
// asset_type narrowed to the kinds this panel renders.
interface Asset extends Pick<AssetWire, 'id' | 'name' | 'status'> {
  asset_type: 'pdf' | 'image' | 'document';
}

export function JobProgressPanel() {
  const { t } = useTranslation(['notebook']);
  const [jobs, setJobs] = useState<IngestJob[]>([]);
  const [assets, setAssets] = useState<Record<string, Asset>>({});
  const [loading, setLoading] = useState(false);
  const assetsRef = useRef<Record<string, Asset>>({});

  const fetchActiveJobs = useCallback(async (isBackground = false) => {
    try {
      if (!isBackground) setLoading(true);
      const allJobs: IngestJob[] =
        (await tauriAdapter.invoke<any>('ingestJob:list', { limit: 50 })) || [];

      const activeJobs = allJobs.filter(
        (job) => job.status === 'queued' || job.status === 'running' || job.status === 'paused'
      );

      setJobs(activeJobs);

      // Only fetch asset info for assets we haven't seen before
      const assetIds = [...new Set(activeJobs.map((j) => j.asset_id))];
      const newAssetIds = assetIds.filter((id) => !assetsRef.current[id]);

      if (newAssetIds.length > 0) {
        const assetMap: Record<string, Asset> = { ...assetsRef.current };
        for (const assetId of newAssetIds) {
          try {
            const asset = await tauriAdapter.invoke<any>('asset:get', { id: assetId });
            if (asset) assetMap[assetId] = asset as Asset;
          } catch (e) {
            console.warn('Failed to fetch asset:', e);
          }
        }
        assetsRef.current = assetMap;
        setAssets(assetMap);
      }
    } catch (e) {
      console.error('Failed to fetch jobs:', e);
    } finally {
      if (!isBackground) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchActiveJobs();

    // Poll every 3s as a safety net
    const interval = setInterval(() => fetchActiveJobs(true), 3000);

    // React in real-time to ingest:progress Tauri events — no polling lag
    let unlisten: (() => void) | null = null;
    tauriAdapter.listen<IngestProgressEvent>('ingest:progress', (event) => {
      const p = event.payload;
      setJobs((prev) => {
        const idx = prev.findIndex((j) => j.id === p.job_id);
        if (idx === -1) {
          // New job we haven't seen — trigger a full refresh to get asset info
          fetchActiveJobs(true);
          return prev;
        }
        // Update in place — avoids a round-trip for every page tick
        const updated = [...prev];
        updated[idx] = {
          ...updated[idx],
          status: p.status as IngestJob['status'],
          progress: p.progress,
          current_step: p.step ?? null,
          current_page: p.current_page,
          total_pages: p.total_pages,
          error: p.error ?? null,
        };
        // Remove completed/failed jobs after a short display window
        return updated.filter((j) => j.status !== 'completed' && j.status !== 'failed');
      });
    }).then((fn) => { unlisten = fn; });

    // Listen for upload-triggered refreshes
    const handleJobsChanged = () => fetchActiveJobs(true);
    window.addEventListener(INGEST_JOBS_CHANGED_EVENT, handleJobsChanged);

    return () => {
      clearInterval(interval);
      if (unlisten) unlisten();
      window.removeEventListener(INGEST_JOBS_CHANGED_EVENT, handleJobsChanged);
    };
  }, [fetchActiveJobs]);

  const handleCancelJob = async (jobId: string) => {
    try {
      await tauriAdapter.invoke<any>('ingestJob:cancel', { id: jobId });
      fetchActiveJobs();
    } catch (e) {
      console.error('Failed to cancel job:', e);
    }
  };

  if (jobs.length === 0 && !loading) return null;

  const getAssetIcon = (type: string) => {
    switch (type) {
      case 'pdf': return <FileText className="h-4 w-4" />;
      case 'image': return <Image className="h-4 w-4" />;
      case 'document': return <BookOpen className="h-4 w-4" />;
      default: return <FileText className="h-4 w-4" />;
    }
  };

  return (
    <Card className="mb-4">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('notebook:jobProcessingDocuments', { n: jobs.length })}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {jobs.map((job) => {
          const asset = assets[job.asset_id];
          const showPageProgress = job.current_page > 0 && job.total_pages > 0;
          return (
            <div key={job.id} className="space-y-2">
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span className="shrink-0 text-muted-foreground">
                    {asset && getAssetIcon(asset.asset_type)}
                  </span>
                  <span className="text-sm font-medium truncate min-w-0">
                    {asset?.name || t('notebook:jobUnknownFile')}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0"
                  onClick={() => handleCancelJob(job.id)}
                  title={t('notebook:jobCancelJob')}
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block w-1.5 h-1.5 bg-primary rounded-full animate-pulse shrink-0" />
                    {job.current_step || t('notebook:jobInitializing')}
                  </span>
                  {showPageProgress && (
                    <span className="shrink-0 font-mono tabular-nums">
                      {t('notebook:jobPageProgress', { current: job.current_page, total: job.total_pages })}
                    </span>
                  )}
                </div>
                <Progress value={job.progress} className="h-1.5" />
                <p className="text-xs text-muted-foreground/60">
                  {job.progress}%
                  {showPageProgress && (
                    <span className="ml-1">
                      · {Math.round((job.current_page / job.total_pages) * 100)}% {t('notebook:jobPagesOcrdSuffix')}
                    </span>
                  )}
                </p>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
