/**
 * Cost Estimate Panel - Project Tab Wrapper
 * 
 * Wraps the CostEstimate functionality for use in Project Detail page.
 * Provides project context and links estimates to the project.
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Calculator, FileSpreadsheet, BarChart3, ArrowRightLeft, Download, ChevronRight, ChevronLeft, AlertTriangle, CheckCircle, Plus, Trash2, Save, GitCompare } from 'lucide-react';
import { ImportPanel } from './ImportPanel';
import { ParseViewer } from './ParseViewer';
import { ExportPanel } from './ExportPanel';
import { ComparisonPanel } from './ComparisonPanel';
import { VersionHistoryPanel } from './VersionHistoryPanel';
import { AIMappingPanel } from './AIMappingPanel';
import { PriceLevelCard } from './PriceLevelCard';
import { hydrateStoredEstimate } from '../../lib/costEstimate';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';
import type { EstimateStep, EstimateDocument } from '@/shared/types/estimate';
import { Button } from '../ui/button';
import { useToast } from '../ui/toast';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { useConfirmDialog, ConfirmDialog } from '../ui/confirm-dialog';

interface CostEstimatePanelProps {
    projectId: string;
    projectName: string;
}

const STEPS: { id: EstimateStep; icon: typeof FileSpreadsheet }[] = [
    { id: 'import', icon: FileSpreadsheet },
    { id: 'parse', icon: BarChart3 },
    { id: 'map', icon: ArrowRightLeft },
    { id: 'compare', icon: GitCompare },
    { id: 'export', icon: Download },
];

const STEP_LABEL_KEYS: Record<EstimateStep, string> = {
    import: 'costEstimate:stepImport',
    parse: 'costEstimate:stepParse',
    map: 'costEstimate:stepMap',
    compare: 'costEstimate:stepCompare',
    export: 'costEstimate:stepExport',
};

export function CostEstimatePanel({ projectId, projectName }: CostEstimatePanelProps) {
    const toast = useToast();
    const { confirm, dialogProps } = useConfirmDialog();
    const { t } = useTranslation(['costEstimate', 'common']);
    const {
        activeStep,
        setActiveStep,
        nextStep,
        previousStep,
        document,
        isProcessing,
        clearDocument,
        setDocument,
    } = useEstimateStore();

    const [savedEstimates, setSavedEstimates] = useState<EstimateDocument[]>([]);
    const [shouldOpenPicker, setShouldOpenPicker] = useState(false);

    // Load saved estimates on component mount
    useEffect(() => {
        const loadEstimates = async () => {
            try {
                const estimates = await tauriAdapter.invoke<any>('costEstimate:list', { projectId });
                setSavedEstimates((estimates as EstimateDocument[]) || []);
            } catch (error) {
                console.error('Failed to load cost estimates:', error);
                toast.error(t('costEstimate:loadEstimatesFailed'));
            }
        };

        loadEstimates();
    }, [projectId, toast, t]);

    // Reset shouldOpenPicker after file is imported
    useEffect(() => {
        if (document) {
            setShouldOpenPicker(false);
        }
    }, [document]);

    const currentStepIndex = STEPS.findIndex(s => s.id === activeStep);
    const validationFlags = document?.validationFlags || [];
    const warningCount = validationFlags.filter(f => f.severity === 'warning').length;
    const errorCount = validationFlags.filter(f => f.severity === 'error').length;

    const canGoNext = document && activeStep !== 'export';
    const canGoBack = activeStep !== 'import';

    const handleNewEstimate = () => {
        clearDocument();
        setActiveStep('import');
        setShouldOpenPicker(true);
    };

    const handleLoadEstimate = async (estimate: EstimateDocument) => {
        try {
            const fullEstimate = await tauriAdapter.invoke<any>('costEstimate:get', estimate.id);
            // A stored row carries the document as a `dataJson` STRING — handing the
            // row itself to the store gave it no `sheets` at all, so the parse viewer
            // rendered nothing and the next save threw on `document.sheets.length`.
            const hydrated = hydrateStoredEstimate(fullEstimate);
            if (hydrated) {
                setDocument(hydrated);
                setActiveStep('parse');
                toast.success(t('costEstimate:estimateLoaded', { title: estimate.title }));
            }
        } catch (error) {
            console.error('Failed to load estimate:', error);
            toast.error(t('costEstimate:loadEstimateFailed'));
        }
    };

    const handleDeleteEstimate = async (estimateId: string) => {
        confirm(
            t('costEstimate:deleteEstimateTitle'),
            t('costEstimate:deleteEstimateDescription'),
            async () => {
                try {
                    await tauriAdapter.invoke<any>('costEstimate:delete', estimateId);
                    setSavedEstimates(prev => prev.filter(est => est.id !== estimateId));
                    toast.success(t('costEstimate:estimateDeleted'));
                } catch (error) {
                    console.error('Failed to delete estimate:', error);
                    toast.error(t('costEstimate:deleteEstimateFailed'));
                }
            },
            'destructive'
        );
    };

    const handleSaveEstimate = async () => {
        if (!document) return;

        try {
            // Calculate summary stats
            const sheetCount = document.sheets.length;
            const rowCount = document.sheets.reduce((sum, sheet) => sum + sheet.rowCount, 0);
            const itemCount = document.sheets.reduce((sum, sheet) =>
                sum + sheet.rows.filter(row => row.rowType === 'item').length, 0
            );

            const saveData = {
                projectId,
                title: document.title,
                grandTotal: document.grandTotal || 0,
                sheetCount,
                rowCount,
                itemCount,
                dataJson: JSON.stringify(document),
                notes: document.metadata?.notes || '',
                version: document.metadata?.version ? parseInt(document.metadata.version) : 1
            };

            const savedEstimate = await tauriAdapter.invoke<any>('costEstimate:create', saveData);
            if (savedEstimate) {
                // Reload estimates list
                const estimates = await tauriAdapter.invoke<any>('costEstimate:list', { projectId });
                setSavedEstimates((estimates as EstimateDocument[]) || []);
                toast.success(t('costEstimate:estimateSaved', { title: document.title }));
            }
        } catch (error) {
            console.error('Failed to save estimate:', error);
            toast.error(t('costEstimate:saveEstimateFailed'));
        }
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-xl font-semibold flex items-center gap-2">
                        <Calculator className="h-5 w-5" />
                        {t('costEstimate:costEstimatesTitle')}
                    </h2>
                    <p className="text-sm text-muted-foreground">
                        {t('costEstimate:manageEstimatesFor', { projectName })}
                    </p>
                </div>
                <Button onClick={handleNewEstimate} size="sm">
                    <Plus className="h-4 w-4 mr-2" />
                    {t('costEstimate:newEstimateButton')}
                </Button>
            </div>

            {/* Saved Estimates List */}
            {savedEstimates.length > 0 && !document && (
                <div className="grid gap-2">
                    <h3 className="text-sm font-medium">{t('costEstimate:savedEstimatesTitle')}</h3>
                    {savedEstimates.map(estimate => {
                        const sheetCount = estimate.sheets.length;
                        const rowCount = estimate.sheets.reduce((sum, s) => sum + s.rowCount, 0);
                        return (
                        <div
                            key={estimate.id}
                            className="flex items-center justify-between p-3 rounded-lg border bg-card hover:bg-accent cursor-pointer"
                            onClick={() => handleLoadEstimate(estimate)}
                        >
                            <div>
                                <p className="font-medium">{estimate.title}</p>
                                <p className="text-xs text-muted-foreground">
                                    {t('costEstimate:versionLabel', { n: estimate.metadata?.version || 1 })} • {t(sheetCount === 1 ? 'costEstimate:sheetsCountOne' : 'costEstimate:sheetsCountOther', { n: sheetCount })} • {t(rowCount === 1 ? 'costEstimate:rowsCountOne' : 'costEstimate:rowsCountOther', { n: rowCount })}
                                </p>
                            </div>
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteEstimate(estimate.id);
                                }}
                            >
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </div>
                        );
                    })}
                </div>
            )}

            {/* Version History Panel */}
            {document && (
                <div className="border rounded-lg bg-card p-4">
                    <VersionHistoryPanel />
                </div>
            )}

            {/* Stepper — visible once a document exists */}
            {document && (
                <div className="border rounded-lg p-4 bg-card">
                    <nav aria-label={t('costEstimate:progressAriaLabel')}>
                        <ol className="flex items-center">
                            {STEPS.map((step, index) => {
                                const isActive = step.id === activeStep;
                                const isCompleted = index < currentStepIndex;
                                const Icon = step.icon;

                                return (
                                    <li key={step.id} className={`relative ${index !== STEPS.length - 1 ? 'flex-1' : ''}`}>
                                        <div className="flex items-center">
                                            <button
                                                onClick={() => setActiveStep(step.id)}
                                                disabled={index > currentStepIndex}
                                                className={`
                                                    relative flex h-8 w-8 items-center justify-center rounded-full transition-colors
                                                    ${isActive
                                                        ? 'bg-primary text-primary-foreground'
                                                        : isCompleted
                                                            ? 'bg-green-600 text-white'
                                                            : 'bg-muted text-muted-foreground hover:bg-muted/80'
                                                    }
                                                    ${index > currentStepIndex ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}
                                                `}
                                            >
                                                {isCompleted ? (
                                                    <CheckCircle className="h-5 w-5" />
                                                ) : (
                                                    <Icon className="h-4 w-4" />
                                                )}
                                            </button>
                                            <span className={`ml-2 text-sm ${isActive ? 'font-medium' : 'text-muted-foreground'}`}>
                                                {t(STEP_LABEL_KEYS[step.id])}
                                            </span>
                                            {index !== STEPS.length - 1 && (
                                                <div className={`flex-1 h-0.5 mx-4 ${index < currentStepIndex ? 'bg-green-600' : 'bg-border'}`} />
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ol>
                    </nav>
                </div>
            )}

            {/* Document Info Bar — visible once a document exists */}
            {document && (() => {
                const docSheetCount = document.sheets.length;
                const docRowCount = document.sheets.reduce((sum, s) => sum + s.rowCount, 0);
                return (
                <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                    <div className="flex items-center gap-4">
                        <span className="font-medium">{document.title}</span>
                        <span className="text-sm text-muted-foreground">
                            {t(docSheetCount === 1 ? 'costEstimate:sheetsCountOne' : 'costEstimate:sheetsCountOther', { n: docSheetCount })} • {t(docRowCount === 1 ? 'costEstimate:rowsCountOne' : 'costEstimate:rowsCountOther', { n: docRowCount })}
                        </span>
                        {(warningCount > 0 || errorCount > 0) && (
                            <span className={`flex items-center gap-1 text-sm ${errorCount > 0 ? 'text-destructive' : 'text-warning'}`}>
                                <AlertTriangle className="h-4 w-4" />
                                {errorCount > 0
                                    ? t(errorCount === 1 ? 'costEstimate:errorsCountOne' : 'costEstimate:errorsCountOther', { n: errorCount })
                                    : t(warningCount === 1 ? 'costEstimate:warningsCountOne' : 'costEstimate:warningsCountOther', { n: warningCount })}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={previousStep} disabled={!canGoBack}>
                            <ChevronLeft className="h-4 w-4" />
                            {t('common:back')}
                        </Button>
                        <Button variant="outline" size="sm" onClick={handleSaveEstimate} disabled={isProcessing}>
                            <Save className="h-4 w-4 mr-2" />
                            {t('common:save')}
                        </Button>
                        <Button size="sm" onClick={nextStep} disabled={!canGoNext || isProcessing}>
                            {t('common:next')}
                            <ChevronRight className="h-4 w-4" />
                        </Button>
                    </div>
                </div>
                );
            })()}

            {/* Step Content */}
            <div className="border rounded-lg bg-card p-6">
                {activeStep === 'import' && (
                    <div className="space-y-4">
                        <h3 className="text-lg font-semibold">{t('costEstimate:importStepTitle')}</h3>
                        <p className="text-sm text-muted-foreground">
                            {t('costEstimate:importStepDescription')}
                        </p>
                        <ImportPanel shouldOpenPicker={shouldOpenPicker} />
                    </div>
                )}

                {activeStep === 'parse' && document && (
                    <div className="space-y-4">
                        <h3 className="text-lg font-semibold">{t('costEstimate:parseStepTitle')}</h3>
                        {/*
                          * Set the vísitala right after parsing, while the workbook the
                          * figure came from is still on screen. The parser cannot pick it
                          * up — in the real M-Hús Safnblað it lives in free-text skýringar,
                          * not a column — and without it the estimate can never be brought
                          * forward or compared on price level.
                          */}
                        <PriceLevelCard />
                        <ParseViewer />
                    </div>
                )}

                {activeStep === 'map' && document && (
                    <div className="space-y-4">
                        <AIMappingPanel />
                    </div>
                )}

                {activeStep === 'compare' && document && (
                    <div className="space-y-4">
                        <h3 className="text-lg font-semibold">{t('costEstimate:compareStepTitle')}</h3>
                        <ComparisonPanel />
                    </div>
                )}

                {activeStep === 'export' && document && (
                    <div className="space-y-4">
                        <h3 className="text-lg font-semibold">{t('costEstimate:exportStepTitle')}</h3>
                        <ExportPanel />
                    </div>
                )}

                {!document && activeStep !== 'import' && (
                    <div className="text-center py-12 text-muted-foreground">
                        <Calculator className="h-12 w-12 mx-auto mb-4 opacity-50" />
                        <p className="font-medium">{t('costEstimate:noEstimateLoaded')}</p>
                        <p className="text-sm">{t('costEstimate:clickNewEstimateHint')}</p>
                    </div>
                )}
            </div>

            <ConfirmDialog {...dialogProps} />
        </div>
    );
}

export default CostEstimatePanel;