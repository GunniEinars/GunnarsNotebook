/**
 * Import Panel Component for Cost Estimate Feature
 *
 * Handles file upload and import for Excel/CSV cost estimate files.
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useDropzone } from 'react-dropzone';
import { Upload, FileSpreadsheet, AlertCircle, X, GitCompare } from 'lucide-react';
import { parseEstimateFile, parseEstimateCSV } from '@/renderer/lib/estimateParser';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';

interface ImportPanelProps {
    className?: string;
    shouldOpenPicker?: boolean;
}

export function ImportPanel({ className = '', shouldOpenPicker = false }: ImportPanelProps) {
    const { t } = useTranslation(['costEstimate', 'common']);
    const [files, setFiles] = useState<File[]>([]);
    const [errors, setErrors] = useState<string[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [importMode, setImportMode] = useState<'create' | 'compare'>('create');
    const fileInputRef = useRef<HTMLInputElement>(null);

    const isDark = globalThis.document?.documentElement?.classList?.contains('dark') ?? false;

    const { setDocument, setParsing, setComparisonDocument, activeStep } = useEstimateStore();

    const onDrop = useCallback((acceptedFiles: File[]) => {
        setFiles(prev => [...prev, ...acceptedFiles]);
        setErrors([]);
    }, []);

    const { getRootProps, getInputProps, isDragActive, isDragReject } = useDropzone({
        onDrop: (acceptedFiles, rejectedFiles) => {
            // Validate file sizes (max 10MB per file)
            const maxSize = 10 * 1024 * 1024; // 10MB
            const oversizedFiles = acceptedFiles.filter(file => file.size > maxSize);

            if (oversizedFiles.length > 0) {
                setErrors([t('costEstimate:filesTooLargeError', { files: oversizedFiles.map(f => f.name).join(', ') })]);
                return;
            }

            // Check for rejected files
            if (rejectedFiles.length > 0) {
                const reasons = rejectedFiles.map(rejection =>
                    `${rejection.file.name}: ${rejection.errors.map(e => e.message).join(', ')}`
                );
                setErrors([t('costEstimate:filesRejectedError', { reasons: reasons.join('; ') })]);
                return;
            }

            onDrop(acceptedFiles);
        },
        accept: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
            'application/vnd.ms-excel': ['.xls'],
            'text/csv': ['.csv'],
        },
        maxFiles: 5,
        maxSize: 10 * 1024 * 1024, // 10MB
        disabled: isLoading,
    });

    const removeFile = (index: number) => {
        setFiles(prev => prev.filter((_, i) => i !== index));
    };

    const triggerFileInput = () => {
        fileInputRef.current?.click();
    };

    // Trigger file picker when shouldOpenPicker prop is true
    useEffect(() => {
        if (shouldOpenPicker) {
            triggerFileInput();
        }
    }, [shouldOpenPicker]);

    const handleImport = async () => {
        if (files.length === 0) return;

        setIsLoading(true);
        setParsing(true);
        setErrors([]);

        try {
            if (importMode === 'compare') {
                if (files.length > 2) {
                    setErrors([t('costEstimate:compareModeMaxFilesError')]);
                    setIsLoading(false);
                    setParsing(false);
                    return;
                }

                const doc1 = files[0] ? await parseEstimateFile(files[0]) : null;
                const doc2 = files[1] ? await parseEstimateFile(files[1]) : null;

                if (doc1) setDocument(doc1);
                if (doc2) setComparisonDocument(doc2);
            } else {
                let mergedDocument: Awaited<ReturnType<typeof parseEstimateFile>> | null = null;

                for (const file of files) {
                    const isCSV = file.name.toLowerCase().endsWith('.csv');

                    let document;
                    if (isCSV) {
                        document = await parseEstimateCSV(file);
                    } else {
                        document = await parseEstimateFile(file);
                    }

                    if (!mergedDocument) {
                        mergedDocument = document;
                    } else {
                        mergedDocument.sheets.push(...document.sheets);
                        mergedDocument.sourceFiles.push(...document.sourceFiles);
                        mergedDocument.summaryTotals.push(...document.summaryTotals);
                    }
                }

                if (mergedDocument) {
                    setDocument(mergedDocument);
                }
            }
        } catch (error) {
            console.error('Import error:', error);
            setErrors([t('costEstimate:importFailedError', { message: error instanceof Error ? error.message : t('costEstimate:unknownError') })]);
        } finally {
            setIsLoading(false);
            setParsing(false);
        }
    };

    const getFileIcon = (fileName: string) => {
        const ext = fileName.split('.').pop()?.toLowerCase();
        return <FileSpreadsheet className={`h-5 w-5 ${ext === 'csv' ? 'text-green-500' : 'text-blue-500'}`} />;
    };

    const formatFileSize = (bytes: number) => {
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    };

    return (
        <div className={`space-y-4 ${className}`}>
            {/* Import Mode Toggle */}
            <div className="flex gap-3">
                <button
                    onClick={() => setImportMode('create')}
                    className={`
                        flex-1 flex items-center justify-center gap-2 py-2 px-4 rounded-lg font-medium transition-colors
                        ${importMode === 'create'
                            ? 'bg-blue-600 text-white'
                            : isDark
                                ? 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        }
                    `}
                >
                    <FileSpreadsheet className="h-4 w-4" />
                    {t('costEstimate:mergeFilesTab')}
                </button>
                <button
                    onClick={() => setImportMode('compare')}
                    className={`
                        flex-1 flex items-center justify-center gap-2 py-2 px-4 rounded-lg font-medium transition-colors
                        ${importMode === 'compare'
                            ? 'bg-blue-600 text-white'
                            : isDark
                                ? 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        }
                    `}
                >
                    <GitCompare className="h-4 w-4" />
                    {t('costEstimate:compareTab')}
                </button>
            </div>

            {/* Mode Description */}
            <div className={`text-sm p-3 rounded-lg ${isDark ? 'bg-gray-700/50 text-gray-400' : 'bg-gray-50 text-gray-600'}`}>
                {importMode === 'create' ? (
                    <p>{t('costEstimate:mergeModeDescription')}</p>
                ) : (
                    <p>{t('costEstimate:compareModeDescription')}</p>
                )}
            </div>

            {/* Drop Zone */}
            <div
                {...getRootProps()}
                className={`
                    border-2 border-dashed rounded-lg p-8 text-center cursor-pointer
                    transition-colors duration-200 ease-in-out
                    ${isDragActive && !isDragReject ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20' : ''}
                    ${isDragReject ? 'border-red-500 bg-red-50 dark:bg-red-900/20' : ''}
                    ${!isDragActive ? isDark ? 'border-gray-600 hover:border-gray-500 hover:bg-gray-800' : 'border-gray-300 hover:border-gray-400 hover:bg-gray-50' : ''}
                    ${isLoading ? 'opacity-50 cursor-not-allowed' : ''}
                `}
            >
                <input {...getInputProps()} ref={fileInputRef} />

                <div className="flex flex-col items-center gap-3">
                    <Upload className={`h-10 w-10 ${isDragActive ? 'text-blue-500' : isDark ? 'text-gray-500' : 'text-gray-400'}`} />

                    {isDragActive ? (
                        <p className="text-blue-600 font-medium">
                            {isDragReject ? t('costEstimate:invalidFileType') : t('costEstimate:dropFilesHere')}
                        </p>
                    ) : (
                        <>
                            <p className={isDark ? 'text-gray-300' : 'text-gray-600'}>
                                <span className="font-medium text-blue-600">{t('costEstimate:clickToUpload')}</span> {t('costEstimate:orDragAndDrop')}
                            </p>
                            <p className={`text-sm ${isDark ? 'text-gray-500' : 'text-gray-500'}`}>
                                {t('costEstimate:supportedFileTypesHint')}
                            </p>
                        </>
                    )}
                </div>
            </div>

            {/* File List */}
            {files.length > 0 && (
                <div className="space-y-2">
                    <h3 className={`text-sm font-medium ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>
                        {t('costEstimate:selectedFilesTitle', { n: files.length })}
                    </h3>

                    <div className="space-y-2 max-h-48 overflow-y-auto">
                        {files.map((file, index) => (
                            <div
                                key={`${file.name}-${index}`}
                                className={`flex items-center justify-between p-3 rounded-lg border ${isDark
                                    ? 'bg-gray-800 border-gray-700'
                                    : 'bg-gray-50 border-gray-200'
                                    }`}
                            >
                                <div className="flex items-center gap-3">
                                    {getFileIcon(file.name)}
                                    <div>
                                        <p className={`text-sm font-medium truncate max-w-[200px] ${isDark ? 'text-gray-200' : 'text-gray-800'
                                            }`}>
                                            {file.name}
                                        </p>
                                        <p className={`text-xs ${isDark ? 'text-gray-500' : 'text-gray-500'}`}>
                                            {formatFileSize(file.size)}
                                        </p>
                                    </div>
                                </div>

                                <button
                                    onClick={() => removeFile(index)}
                                    disabled={isLoading}
                                    className={`p-1 rounded transition-colors ${isDark ? 'hover:bg-gray-600' : 'hover:bg-gray-200'
                                        }`}
                                >
                                    <X className={`h-4 w-4 ${isDark ? 'text-gray-400' : 'text-gray-500'}`} />
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Import Button */}
            {files.length > 0 && (
                <button
                    onClick={handleImport}
                    disabled={isLoading || activeStep !== 'import'}
                    className={`
                        w-full py-3 px-4 rounded-lg font-medium transition-colors
                        ${isLoading
                            ? (isDark ? 'bg-gray-700 text-gray-500 cursor-not-allowed' : 'bg-gray-100 text-gray-400 cursor-not-allowed')
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        }
                    `}
                >
                    {isLoading ? (
                        <span className="flex items-center justify-center gap-2">
                            <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                            </svg>
                            {t('common:processing')}
                        </span>
                    ) : (
                        files.length === 1
                            ? t('costEstimate:importFilesOne', { n: files.length })
                            : t('costEstimate:importFilesOther', { n: files.length })
                    )}
                </button>
            )}

            {/* Errors */}
            {errors.length > 0 && (
                <div className="space-y-2">
                    {errors.map((error, index) => (
                        <div
                            key={index}
                            className={`flex items-start gap-2 p-3 rounded-lg border ${isDark
                                ? 'bg-red-900/30 border-red-800 text-red-300'
                                : 'bg-red-50 border-red-200 text-red-700'
                                }`}
                        >
                            <AlertCircle className="h-5 w-5 text-red-500 flex-shrink-0 mt-0.5" />
                            <p className="text-sm">{error}</p>
                        </div>
                    ))}
                </div>
            )}

            {/* Supported Formats Info */}
            <div className={`text-xs space-y-1 ${isDark ? 'text-gray-500' : 'text-gray-500'}`}>
                <p className={`font-medium ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>{t('costEstimate:supportedFormatsHeading')}</p>
                <ul className="list-disc list-inside space-y-0.5">
                    <li>{t('costEstimate:supportedFormatExcelDesc')}</li>
                    <li>{t('costEstimate:supportedFormatCsvDesc')}</li>
                </ul>
            </div>
        </div>
    );
}

export default ImportPanel;
