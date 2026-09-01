import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../ui/badge';
import { Loader2, CheckCircle, AlertCircle, Clock } from 'lucide-react';
import type { KnowledgeBaseDocument } from '@/shared/types';
import { assetStatusColors } from '../../lib/statusColors';
import { tauriAdapter } from '../../lib/tauriAdapter';

interface AssetStatusBadgeProps {
    document: KnowledgeBaseDocument;
}

type AssetStatus = 'pending' | 'processing' | 'searchable' | 'failed' | 'legacy';

interface Asset {
    id: string;
    status: AssetStatus;
}

interface AssetStatusInfo {
    status: AssetStatus;
    progress?: number;
    step?: string;
    hasAsset: boolean;
}

export function AssetStatusBadge({ document }: AssetStatusBadgeProps) {
    const { t } = useTranslation(['notebook']);
    const [statusInfo, setStatusInfo] = useState<AssetStatusInfo | null>(null);
    const [loading, setLoading] = useState(false);
    // Ref tracks current status so interval callback sees latest value without being a dep
    const statusRef = useRef<AssetStatus | null>(null);

    useEffect(() => {
        const checkStatus = async () => {
            // Check if document has asset pipeline
            const hasAsset = document.metadata?.hasAssetPipeline === true;
            const assetId = document.metadata?.assetId as string | undefined;

            if (!hasAsset || !assetId) {
                setStatusInfo({ status: 'legacy', hasAsset: false });
                statusRef.current = 'legacy';
                return;
            }

            // For new asset pipeline documents, fetch current status
            try {
                setLoading(true);
                const asset = await tauriAdapter.invoke<Asset>('asset:get', { id: assetId });
                if (asset) {
                    statusRef.current = asset.status as AssetStatus;
                    setStatusInfo({
                        status: asset.status as AssetStatus,
                        hasAsset: true,
                    });
                }
            } catch (e) {
                console.warn('Failed to get asset status:', e);
            } finally {
                setLoading(false);
            }
        };

        checkStatus();

        // Poll for processing documents — read status via ref to avoid dep cycle
        const interval = setInterval(() => {
            if (statusRef.current === 'processing' || statusRef.current === 'pending') {
                checkStatus();
            }
        }, 8000);

        return () => clearInterval(interval);
    }, [document.metadata?.assetId, document.metadata?.hasAssetPipeline]);

    if (loading && !statusInfo) {
        return (
            <Badge variant="outline" className="text-xs">
                <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                {t('notebook:assetChecking')}
            </Badge>
        );
    }

    if (!statusInfo) return null;

    const { status, hasAsset } = statusInfo;

    // Legacy documents (no asset pipeline)
    if (!hasAsset || status === 'legacy') {
        return (
            <Badge variant="secondary" className="text-xs">
                <CheckCircle className="h-3 w-3 mr-1" />
                {t('notebook:assetReady')}
            </Badge>
        );
    }

    // Asset pipeline statuses
    switch (status) {
        case 'pending':
            return (
                <Badge variant="outline" className={`text-xs ${assetStatusColors.pending}`}>
                    <Clock className="h-3 w-3 mr-1" />
                    {t('notebook:assetQueued')}
                </Badge>
            );

        case 'processing':
            return (
                <Badge variant="outline" className={`text-xs ${assetStatusColors.processing}`}>
                    <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                    {t('notebook:assetProcessing')}
                </Badge>
            );

        case 'searchable':
            return (
                <Badge variant="outline" className={`text-xs ${assetStatusColors.searchable}`}>
                    <CheckCircle className="h-3 w-3 mr-1" />
                    {t('notebook:assetSearchable')}
                </Badge>
            );

        case 'failed':
            return (
                <Badge variant="outline" className={`text-xs ${assetStatusColors.failed}`}>
                    <AlertCircle className="h-3 w-3 mr-1" />
                    {t('notebook:assetFailed')}
                </Badge>
            );

        default:
            return null;
    }
}


