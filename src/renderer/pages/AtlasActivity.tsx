/**
 * AtlasActivity — Full-page activity log for the Atlas autonomous agent.
 *
 * Shows all agent actions with filters, stats, and CSV export.
 */

import { useState, useMemo, useCallback } from 'react';
import { Activity, Download, CheckCircle2, XCircle, AlertTriangle, Clock, MinusCircle } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { AtlasActivityStream } from '../components/atlas/AtlasActivityStream';
import { getActionLog } from '../lib/autonomousAgent/reportingLayer';

function StatCard({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="rounded-lg bg-white/4 border border-white/8 p-3 text-center">
      <p className={`text-2xl font-bold ${color}`}>{value}</p>
      <p className="text-xs text-white/40 mt-0.5">{label}</p>
    </div>
  );
}

export default function AtlasActivity() {
  const [refreshKey, setRefreshKey] = useState(0);

  const log = useMemo(() => getActionLog(), [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalActions = log.length;
  const successCount = log.filter((e) => e.result === 'success').length;
  const failCount = log.filter((e) => e.result === 'failed').length;
  const skippedCount = log.filter((e) => e.result === 'skipped').length;
  const approvalCount = log.filter((e) => e.result === 'approval_needed').length;

  const successRate = totalActions > 0
    ? Math.round((successCount / totalActions) * 100)
    : 0;

  // Most recent action time
  const lastActionTs = log[0]?.timestamp;
  const lastActionStr = lastActionTs
    ? new Date(lastActionTs).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Never';

  const handleExportCsv = useCallback(() => {
    const headers = ['Timestamp', 'Project', 'Tool', 'Args Summary', 'Result', 'Summary', 'Reasoning'];
    const rows = log.map((e) => [
      new Date(e.timestamp).toISOString(),
      e.projectName,
      e.toolName,
      e.argsSummary,
      e.result,
      e.resultSummary.replace(/,/g, ';'),
      (e.reasoning ?? '').replace(/,/g, ';'),
    ]);

    const csv = [headers, ...rows].map((r) => r.map((v) => `"${v}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `atlas-activity-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [log]);

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-[#0f1117]/90 backdrop-blur border-b border-white/8 px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center">
              <Activity className="w-4 h-4 text-violet-400" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-white/90">Activity</h1>
              <p className="text-xs text-white/40">
                Atlas autonomous agent — {totalActions} total actions
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRefreshKey((k) => k + 1)}
              className="h-8 text-xs border-white/15 hover:border-white/30"
            >
              Refresh
            </Button>
            {log.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportCsv}
                className="h-8 text-xs border-white/15 hover:border-white/30 gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 px-6 py-6 space-y-6 max-w-4xl mx-auto w-full">

        {/* Stats bar */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <StatCard label="Total Actions" value={totalActions} color="text-white/80" />
          <StatCard label="Successful" value={successCount} color="text-emerald-400" />
          <StatCard label="Skipped" value={skippedCount} color="text-slate-400" />
          <StatCard label="Failed" value={failCount} color="text-red-400" />
          <StatCard label="Approval Needed" value={approvalCount} color="text-amber-400" />
        </div>

        {/* Summary badges */}
        <div className="flex items-center gap-3 flex-wrap text-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span className="text-white/60">Success rate: <strong className="text-white/80">{successRate}%</strong></span>
          </div>
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-white/30" />
            <span className="text-white/60">Last action: <strong className="text-white/80">{lastActionStr}</strong></span>
          </div>
          {approvalCount > 0 && (
            <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 border">
              <AlertTriangle className="w-3 h-3 mr-1" />
              {approvalCount} approval{approvalCount !== 1 ? 's' : ''} needed
            </Badge>
          )}
          {skippedCount > 0 && (
            <Badge className="bg-slate-500/15 text-slate-400 border-slate-500/30 border">
              <MinusCircle className="w-3 h-3 mr-1" />
              {skippedCount} skipped (duplicate)
            </Badge>
          )}
          {failCount > 0 && (
            <Badge className="bg-red-500/15 text-red-400 border-red-500/30 border">
              <XCircle className="w-3 h-3 mr-1" />
              {failCount} failed
            </Badge>
          )}
        </div>

        {/* Activity stream */}
        <section>
          <h2 className="text-sm font-semibold text-white/55 mb-3">All Activity</h2>
          <AtlasActivityStream showFilters={true} />
        </section>

      </div>
    </div>
  );
}
