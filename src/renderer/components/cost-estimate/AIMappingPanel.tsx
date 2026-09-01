/**
 * AI Mapping Panel Component for Cost Estimate Feature
 *
 * Provides AI-powered mapping suggestions for cost estimate standardization.
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Brain, CheckCircle, XCircle, AlertTriangle, Sparkles, RefreshCw, Zap } from 'lucide-react';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';
import { cn } from '@/shared/utils/cn';
import { useToast } from '../ui/toast';

interface AIMappingPanelProps {
    className?: string;
}

interface MappingSuggestion {
    id: string;
    rowId: string;
    field: string;
    suggestedValue: string;
    confidence: number;
    reasoning: string;
    currentValue?: string;
    applied?: boolean;
}

export function AIMappingPanel({ className = '' }: AIMappingPanelProps) {
    const { document } = useEstimateStore();
    const toast = useToast();
    const { t } = useTranslation(['costEstimate', 'common']);
    const [suggestions, setSuggestions] = useState<MappingSuggestion[]>([]);
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [selectedSuggestion, setSelectedSuggestion] = useState<string | null>(null);
    const [appliedSuggestions, setAppliedSuggestions] = useState<MappingSuggestion[]>([]);

    const isDark = globalThis.document?.documentElement?.classList?.contains('dark') ?? false;

    useEffect(() => {
        if (document && document.status === 'parsed') {
            generateAISuggestions();
        }
    }, [document]);

    const generateAISuggestions = async () => {
        if (!document) return;

        setIsAnalyzing(true);
        try {
            // Simulate AI analysis - in real implementation, this would call an AI service
            const aiSuggestions = await analyzeEstimateWithAI(document);
            setSuggestions(aiSuggestions);
        } catch (error) {
            console.error('AI analysis failed:', error);
            toast.error(t('costEstimate:aiFailedToGenerate'));
        } finally {
            setIsAnalyzing(false);
        }
    };

    const analyzeEstimateWithAI = async (doc: typeof document): Promise<MappingSuggestion[]> => {
        if (!doc) return [];

        // Mock AI analysis - in production this would call an Ollama model
        const suggestions: MappingSuggestion[] = [];

        // Analyze each sheet
        doc.sheets.forEach(sheet => {
            sheet.rows.forEach(row => {
                // Suggest standard mappings for common Icelandic construction terms
                if (row.description.toLowerCase().includes('múr') && !row.unit) {
                    suggestions.push({
                        id: `suggestion_${suggestions.length}`,
                        rowId: row.id,
                        field: 'unit',
                        suggestedValue: 'm²',
                        confidence: 0.85,
                        reasoning: 'Construction term "múr" typically measured in square meters',
                        currentValue: row.unit
                    });
                }

                if (row.description.toLowerCase().includes('málning') && !row.unit) {
                    suggestions.push({
                        id: `suggestion_${suggestions.length}`,
                        rowId: row.id,
                        field: 'unit',
                        suggestedValue: 'm²',
                        confidence: 0.90,
                        reasoning: 'Painting work typically measured in square meters',
                        currentValue: row.unit
                    });
                }

                // Suggest code standardization
                if (row.code && row.code.match(/^\d+\.\d+$/) && !row.code.match(/^\d{2}\.\d{2}$/)) {
                    const standardizedCode = standardizeCode(row.code);
                    if (standardizedCode !== row.code) {
                        suggestions.push({
                            id: `suggestion_${suggestions.length}`,
                            rowId: row.id,
                            field: 'code',
                            suggestedValue: standardizedCode,
                            confidence: 0.75,
                            reasoning: 'Standardize code format to XX.XX pattern',
                            currentValue: row.code
                        });
                    }
                }

                // Suggest quantity validation
                if (row.quantity && row.quantity < 0) {
                    suggestions.push({
                        id: `suggestion_${suggestions.length}`,
                        rowId: row.id,
                        field: 'quantity',
                        suggestedValue: Math.abs(row.quantity).toString(),
                        confidence: 0.95,
                        reasoning: 'Quantities should be positive values',
                        currentValue: row.quantity.toString()
                    });
                }
            });
        });

        // Limit to top 10 suggestions for UI
        return suggestions.slice(0, 10);
    };

    const standardizeCode = (code: string): string => {
        // Convert to XX.XX format
        const parts = code.split('.');
        if (parts.length >= 2) {
            const main = parts[0].padStart(2, '0');
            const sub = parts[1].padStart(2, '0');
            return `${main}.${sub}`;
        }
        return code;
    };

    const handleApproveSuggestion = (suggestion: MappingSuggestion) => {
        // Move to applied suggestions
        setAppliedSuggestions(prev => [...prev, { ...suggestion, applied: true }]);

        // Remove from suggestions
        setSuggestions(prev => prev.filter(s => s.id !== suggestion.id));

        toast.success(t('costEstimate:aiSuggestionApplied', { field: suggestion.field, value: suggestion.suggestedValue }));
    };

    const handleRejectSuggestion = (suggestion: MappingSuggestion) => {
        // Move to applied suggestions as rejected
        setAppliedSuggestions(prev => [...prev, { ...suggestion, applied: false }]);

        // Remove from suggestions
        setSuggestions(prev => prev.filter(s => s.id !== suggestion.id));
    };

    const getConfidenceColor = (confidence: number) => {
        if (confidence >= 0.8) return 'text-green-600';
        if (confidence >= 0.6) return 'text-yellow-600';
        return 'text-red-600';
    };

    const getConfidenceBg = (confidence: number) => {
        if (confidence >= 0.8) return 'bg-green-50 dark:bg-green-900/20';
        if (confidence >= 0.6) return 'bg-yellow-50 dark:bg-yellow-900/20';
        return 'bg-red-50 dark:bg-red-900/20';
    };

    if (!document) {
        return (
            <div className={cn('text-center py-12', isDark ? 'text-gray-500' : 'text-gray-400', className)}>
                <Brain className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>{t('costEstimate:aiNoEstimateTitle')}</p>
                <p className="text-sm">{t('costEstimate:aiNoEstimateHint')}</p>
            </div>
        );
    }

    return (
        <div className={cn('space-y-6', className)}>
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h3 className="text-lg font-semibold flex items-center gap-2">
                        <Brain className="h-5 w-5" />
                        {t('costEstimate:aiMappingAssistantTitle')}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        {t('costEstimate:aiMappingAssistantSubtitle')}
                    </p>
                </div>
                <button
                    onClick={generateAISuggestions}
                    disabled={isAnalyzing}
                    className={cn(
                        'flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors',
                        isAnalyzing
                            ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                    )}
                >
                    {isAnalyzing ? (
                        <>
                            <RefreshCw className="h-4 w-4 animate-spin" />
                            {t('costEstimate:aiAnalyzing')}
                        </>
                    ) : (
                        <>
                            <Sparkles className="h-4 w-4" />
                            {t('costEstimate:aiReAnalyze')}
                        </>
                    )}
                </button>
            </div>

            {/* Status Overview */}
            <div className={cn(
                'p-4 rounded-lg border',
                isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
            )}>
                <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2">
                        <Zap className="h-5 w-5 text-blue-600" />
                        <span className="font-medium">{t('costEstimate:aiAnalysisComplete')}</span>
                    </div>
                    <div className="flex gap-4 text-sm">
                        <span className="flex items-center gap-1">
                            <CheckCircle className="h-4 w-4 text-green-600" />
                            {t('costEstimate:aiAppliedCount', { n: appliedSuggestions.filter(s => s.applied).length })}
                        </span>
                        <span className="flex items-center gap-1">
                            <XCircle className="h-4 w-4 text-red-600" />
                            {t('costEstimate:aiRejectedCount', { n: appliedSuggestions.filter(s => !s.applied).length })}
                        </span>
                        <span className="flex items-center gap-1">
                            <AlertTriangle className="h-4 w-4 text-yellow-600" />
                            {t('costEstimate:aiPendingCount', { n: suggestions.length })}
                        </span>
                    </div>
                </div>
            </div>

            {/* Suggestions List */}
            <div className="space-y-3">
                {suggestions.map((suggestion) => (
                    <div
                        key={suggestion.id}
                        className={cn(
                            'border rounded-lg p-4 transition-colors cursor-pointer',
                            selectedSuggestion === suggestion.id
                                ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                                : getConfidenceBg(suggestion.confidence),
                            isDark ? 'border-gray-700' : 'border-gray-200'
                        )}
                        onClick={() => setSelectedSuggestion(
                            selectedSuggestion === suggestion.id ? null : suggestion.id
                        )}
                    >
                        <div className="flex items-start justify-between">
                            <div className="flex-1">
                                <div className="flex items-center gap-2 mb-2">
                                    <span className="font-medium text-sm">
                                        {t('costEstimate:aiFieldMappingLabel', { field: suggestion.field.charAt(0).toUpperCase() + suggestion.field.slice(1) })}
                                    </span>
                                    <span className={cn(
                                        'text-xs px-2 py-1 rounded-full font-medium',
                                        getConfidenceColor(suggestion.confidence)
                                    )}>
                                        {t('costEstimate:aiConfidenceLabel', { n: Math.round(suggestion.confidence * 100) })}
                                    </span>
                                </div>

                                <div className="text-sm mb-2">
                                    <span className="text-muted-foreground">{t('costEstimate:aiCurrentLabel')} </span>
                                    <span className="font-mono bg-gray-100 dark:bg-gray-800 px-1 py-0.5 rounded text-xs">
                                        {suggestion.currentValue || t('costEstimate:aiEmptyValue')}
                                    </span>
                                    <span className="text-muted-foreground mx-2">→</span>
                                    <span className="font-mono bg-green-100 dark:bg-green-900 px-1 py-0.5 rounded text-xs text-green-800 dark:text-green-200">
                                        {suggestion.suggestedValue}
                                    </span>
                                </div>

                                <p className="text-sm text-muted-foreground">{suggestion.reasoning}</p>
                            </div>

                            <div className="flex gap-2 ml-4">
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleApproveSuggestion(suggestion);
                                    }}
                                    className="p-1 text-green-600 hover:bg-green-100 dark:hover:bg-green-900 rounded"
                                    title={t('costEstimate:aiApplySuggestion')}
                                >
                                    <CheckCircle className="h-4 w-4" />
                                </button>
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleRejectSuggestion(suggestion);
                                    }}
                                    className="p-1 text-red-600 hover:bg-red-100 dark:hover:bg-red-900 rounded"
                                    title={t('costEstimate:aiRejectSuggestion')}
                                >
                                    <XCircle className="h-4 w-4" />
                                </button>
                            </div>
                        </div>

                        {/* Expanded Details */}
                        {selectedSuggestion === suggestion.id && (
                            <div className={cn(
                                'mt-4 pt-4 border-t',
                                isDark ? 'border-gray-700' : 'border-gray-200'
                            )}>
                                <div className="text-sm space-y-2">
                                    <div>
                                        <span className="font-medium">{t('costEstimate:aiRowIdLabel')}</span> {suggestion.rowId}
                                    </div>
                                    <div>
                                        <span className="font-medium">{t('costEstimate:aiFieldLabel')}</span> {suggestion.field}
                                    </div>
                                    <div>
                                        <span className="font-medium">{t('costEstimate:aiConfidenceDetailLabel')}</span> {Math.round(suggestion.confidence * 100)}%
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
            </div>

            {suggestions.length === 0 && !isAnalyzing && (
                <div className="text-center py-8 text-muted-foreground">
                    <Sparkles className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p className="font-medium">{t('costEstimate:aiNoSuggestions')}</p>
                    <p className="text-sm">{t('costEstimate:aiNoSuggestionsHint')}</p>
                </div>
            )}

            {/* Applied Suggestions Summary */}
            {appliedSuggestions.length > 0 && (
                <div className={cn(
                    'p-4 rounded-lg border',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <h4 className="font-medium mb-3">{t('costEstimate:aiAppliedSuggestionsTitle')}</h4>
                    <div className="space-y-2 max-h-32 overflow-y-auto">
                        {appliedSuggestions.filter(s => s.applied).map((suggestion) => (
                            <div key={suggestion.id} className="text-sm flex justify-between">
                                <span>
                                    {suggestion.field}: {suggestion.currentValue || 'empty'} → {suggestion.suggestedValue}
                                </span>
                                <span className="text-muted-foreground">
                                    {Math.round(suggestion.confidence * 100)}%
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}