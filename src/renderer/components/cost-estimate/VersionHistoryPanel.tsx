/**
 * Version History Panel — Cost Estimate Feature
 *
 * Displays saved estimate versions with delta diffs. Restore button uses
 * ConfirmDialog instead of window.confirm (unreliable in WebView2/Tauri).
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { History, ChevronDown, ChevronRight, RotateCcw, Eye, RefreshCw } from 'lucide-react';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';
import type { EstimateDocument } from '@/shared/types/estimate';
import { cn } from '@/shared/utils/cn';
import { useToast } from '../ui/toast';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { formatTime, formatDate } from '../../lib/dateFormat';
import { formatCurrency } from '../../lib/currencyFormat';

interface VersionHistoryPanelProps {
  className?: string;
}

interface VersionInfo {
  id: string;
  version: number;
  title: string;
  status: string;
  grandTotal: number;
  sheetCount: number;
  rowCount: number;
  itemCount: number;
  createdAt: Date;
  notes?: string;
}

// ICU-free: see currencyFormat.ts. `Intl.NumberFormat('is-IS')` silently falls
// back to the machine locale on a WebView2 with trimmed ICU data.
const ISK = { format: (v: number) => formatCurrency(v, 'ISK') };

export function VersionHistoryPanel({ className = '' }: VersionHistoryPanelProps) {
  const { t } = useTranslation(['costEstimate', 'common']);
  const { document, setDocument } = useEstimateStore();
  const toast = useToast();
  const [versions, setVersions] = useState<VersionInfo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [expandedVersion, setExpandedVersion] = useState<string | null>(null);
  const [pendingRestoreId, setPendingRestoreId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  const isDark = globalThis.document?.documentElement?.classList?.contains('dark') ?? false;

  const loadVersions = useCallback(async () => {
    if (!document?.projectId) return;
    setIsLoading(true);
    try {
      const estimates = await tauriAdapter.invoke<any[]>('costEstimate:list', {
        projectId: document.projectId,
      });
      const versionList: VersionInfo[] = ((estimates as any[]) || []).map((est: any) => ({
        id: est.id,
        version: est.version,
        title: est.title,
        status: est.status,
        grandTotal: est.grandTotal ?? 0,
        sheetCount: est.sheetCount ?? 0,
        rowCount: est.rowCount ?? 0,
        itemCount: est.itemCount ?? 0,
        createdAt: new Date(est.createdAt),
        notes: est.notes,
      }));
      versionList.sort((a, b) => b.version - a.version);
      setVersions(versionList);
    } catch {
      toast.error(t('costEstimate:loadVersionHistoryFailed'));
    } finally {
      setIsLoading(false);
    }
  }, [document?.projectId, toast, t]);

  useEffect(() => {
    if (document?.projectId) loadVersions();
  }, [document?.projectId, loadVersions]);

  const handleRestoreConfirmed = async () => {
    if (!pendingRestoreId) return;
    setRestoring(true);
    try {
      const vd = await tauriAdapter.invoke<any>('costEstimate:get', pendingRestoreId);
      if (vd) {
        const parsed = JSON.parse(vd.dataJson || '{}');
        const estimateDoc: EstimateDocument = {
          ...vd,
          sheets: parsed.sheets || [],
          mappings: parsed.mappings || [],
          validationFlags: parsed.validationFlags || [],
          summaryTotals: parsed.summaryTotals || [],
          createdAt: new Date(vd.createdAt),
          updatedAt: new Date(vd.updatedAt),
          sourceFiles: parsed.sourceFiles || [],
        };
        setDocument(estimateDoc);
        toast.success(t('costEstimate:restoredVersionMessage', { version: vd.version }), vd.title);
      }
    } catch {
      toast.error(t('costEstimate:restoreVersionFailed'));
    } finally {
      setRestoring(false);
      setPendingRestoreId(null);
    }
  };

  const handleViewVersion = async (versionId: string) => {
    try {
      const vd = await tauriAdapter.invoke<any>('costEstimate:get', versionId);
      if (vd) {
        toast.info(
          t('costEstimate:versionDetailMessage', { version: vd.version, title: vd.title }),
          `${ISK.format(vd.grandTotal ?? 0)} · ${
            (vd.sheetCount ?? 0) === 1
              ? t('costEstimate:sheetsCountOne', { n: vd.sheetCount ?? 0 })
              : t('costEstimate:sheetsCountOther', { n: vd.sheetCount ?? 0 })
          } · ${
            (vd.itemCount ?? 0) === 1
              ? t('costEstimate:itemsCountOne', { n: vd.itemCount ?? 0 })
              : t('costEstimate:itemsCountOther', { n: vd.itemCount ?? 0 })
          }`
        );
      }
    } catch {
      toast.error(t('costEstimate:loadVersionDetailsFailed'));
    }
  };

  const calculateDiff = (cur: VersionInfo, prev: VersionInfo | null) => {
    if (!prev) return null;
    return {
      grandTotal: cur.grandTotal - prev.grandTotal,
      sheetCount: cur.sheetCount - prev.sheetCount,
      rowCount: cur.rowCount - prev.rowCount,
      itemCount: cur.itemCount - prev.itemCount,
    };
  };

  if (!document) {
    return (
      <div className={cn('text-center py-12 text-muted-foreground', className)}>
        <History className="h-12 w-12 mx-auto mb-4 opacity-50" />
        <p className="font-medium">{t('costEstimate:noEstimateLoadedVersion')}</p>
        <p className="text-sm mt-1">{t('costEstimate:loadEstimateToViewHistory')}</p>
      </div>
    );
  }

  return (
    <div className={cn('space-y-4', className)}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <History className="h-5 w-5" />
            {t('costEstimate:versionHistoryTitle')}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t('costEstimate:versionHistorySubtitle', { title: document.title })}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={loadVersions}
          disabled={isLoading}
          className="gap-1.5"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
          {isLoading ? t('common:loading') : t('common:refresh')}
        </Button>
      </div>

      {/* Current Version Badge */}
      <div className={cn(
        'p-4 rounded-lg border-2',
        isDark ? 'bg-blue-900/20 border-blue-600' : 'bg-blue-50 border-blue-200'
      )}>
        <div className="flex items-center justify-between">
          <div>
            <h4 className="font-medium text-blue-900 dark:text-blue-100">
              {t('costEstimate:currentVersionBadge', { n: document.metadata?.version || 1 })}
            </h4>
            <p className="text-sm text-blue-700 dark:text-blue-300 mt-0.5">
              {ISK.format(document.grandTotal || 0)}
            </p>
          </div>
          <span className={cn(
            'px-2 py-1 text-xs rounded-full font-medium',
            isDark ? 'bg-blue-800 text-blue-100' : 'bg-blue-200 text-blue-800'
          )}>
            {t('costEstimate:latestBadge')}
          </span>
        </div>
      </div>

      {/* Version List */}
      <div className="space-y-2">
        {versions.map((version, index) => {
          const isCurrent = version.id === document.id;
          const diff = calculateDiff(version, index < versions.length - 1 ? versions[index + 1] : null);
          const isExpanded = expandedVersion === version.id;

          return (
            <div
              key={version.id}
              className={cn(
                'border rounded-lg transition-colors',
                isCurrent
                  ? isDark ? 'border-blue-600 bg-blue-900/10' : 'border-blue-300 bg-blue-50'
                  : isDark ? 'border-border bg-card' : 'border-border bg-card'
              )}
            >
              {/* Version Header */}
              <div className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setExpandedVersion(isExpanded ? null : version.id)}
                      className="text-muted-foreground hover:text-foreground transition-colors"
                      aria-expanded={isExpanded}
                      aria-label={isExpanded ? t('costEstimate:collapseVersionDetails') : t('costEstimate:expandVersionDetails')}
                    >
                      {isExpanded
                        ? <ChevronDown className="h-4 w-4" />
                        : <ChevronRight className="h-4 w-4" />}
                    </button>
                    <div>
                      <h4 className="font-medium flex items-center gap-2">
                        {t('costEstimate:versionLabel', { n: version.version })}
                        {isCurrent && (
                          <span className="px-2 py-0.5 text-xs bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 rounded-full font-medium">
                            {t('costEstimate:currentBadge')}
                          </span>
                        )}
                      </h4>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {formatDate(version.createdAt)}{' '}
                        {t('costEstimate:dateAtTimeConnector')} {formatTime(version.createdAt)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold tabular-nums">
                      {ISK.format(version.grandTotal)}
                    </span>

                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 w-7 p-0"
                      title={t('costEstimate:viewVersionDetailsTitle')}
                      onClick={() => handleViewVersion(version.id)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </Button>

                    {!isCurrent && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 w-7 p-0 hover:text-emerald-600"
                        title={t('costEstimate:restoreVersionTitle')}
                        onClick={() => setPendingRestoreId(version.id)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Delta badge strip */}
                {diff && (
                  <div className="mt-2 flex gap-3 text-xs flex-wrap">
                    {diff.grandTotal !== 0 && (
                      <span className={diff.grandTotal > 0 ? 'text-emerald-600' : 'text-red-500'}>
                        {diff.grandTotal > 0 ? '+' : ''}{ISK.format(diff.grandTotal)}
                      </span>
                    )}
                    {diff.sheetCount !== 0 && (
                      <span className="text-muted-foreground">
                        {t('costEstimate:summarySheetsLabel')} {diff.sheetCount > 0 ? '+' : ''}{diff.sheetCount}
                      </span>
                    )}
                    {diff.rowCount !== 0 && (
                      <span className="text-muted-foreground">
                        {t('costEstimate:wordRowsLabel')} {diff.rowCount > 0 ? '+' : ''}{diff.rowCount}
                      </span>
                    )}
                    {diff.itemCount !== 0 && (
                      <span className="text-muted-foreground">
                        {t('costEstimate:wordItemsLabel')} {diff.itemCount > 0 ? '+' : ''}{diff.itemCount}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Expanded Detail Grid */}
              {isExpanded && (
                <div className="px-4 pb-4 border-t border-border">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-3 text-sm">
                    <div>
                      <p className="text-xs text-muted-foreground">{t('common:status')}</p>
                      <p className="font-medium capitalize mt-0.5">{version.status}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">{t('costEstimate:summarySheetsLabel')}</p>
                      <p className="font-medium mt-0.5">{version.sheetCount}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">{t('costEstimate:summaryTotalRowsLabel')}</p>
                      <p className="font-medium mt-0.5">{version.rowCount}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">{t('costEstimate:summaryLineItemsLabel')}</p>
                      <p className="font-medium mt-0.5">{version.itemCount}</p>
                    </div>
                  </div>
                  {version.notes && (
                    <div className="mt-3">
                      <p className="text-xs text-muted-foreground mb-1">{t('common:notes')}</p>
                      <p className="text-sm bg-muted/50 p-2 rounded-md leading-relaxed">
                        {version.notes}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Empty state */}
      {versions.length === 0 && !isLoading && (
        <div className="text-center py-8 text-muted-foreground">
          <History className="h-8 w-8 mx-auto mb-2 opacity-50" />
          <p className="font-medium text-sm">{t('costEstimate:noVersionHistory')}</p>
          <p className="text-xs mt-1">{t('costEstimate:saveToStartTracking')}</p>
        </div>
      )}

      {/* Restore confirmation — uses ConfirmDialog, never window.confirm */}
      <ConfirmDialog
        open={!!pendingRestoreId}
        onOpenChange={(v) => { if (!v && !restoring) setPendingRestoreId(null); }}
        onConfirm={handleRestoreConfirmed}
        title={t('costEstimate:restoreConfirmTitle')}
        description={t('costEstimate:restoreConfirmDescription')}
        confirmText={restoring ? t('costEstimate:restoringLabel') : t('costEstimate:restoreButton')}
        variant="destructive"
        loading={restoring}
      />
    </div>
  );
}
