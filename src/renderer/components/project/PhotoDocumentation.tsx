/**
 * Photo Documentation Component (Phase 2.4)
 * 
 * UI for managing site photos with AI analysis.
 */

import React, { useState, useEffect, useRef } from 'react';
import {
    createPhoto,
    listPhotos,
    updatePhoto,
    deletePhoto,
    getPhotoSummary,
    analyzePhoto,
    getCategoryText,
    getCategoryColor,
    getStatusText,
    getStatusColor,
    formatFileSize,
    isImageFile,
    getImageDataUrl,
    savePhotoFile,
    type SitePhoto,
    type PhotoCategory,
    type PhotoStatus,
    type PhotoSummary,
    type PhotoFilter,
    type AnalysisMode,
    type PhotoAnalysis,
} from '../../lib/photoDocumentationService';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '../ui/select';
import { useToast } from '../ui/toast';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { ChainSuggestionBanner } from '../registers/ChainSuggestionBanner';
import { getPhotoChainSuggestions } from '../../lib/registerChainService';
import { printHtmlReport } from '../../lib/exportUtils';
import type { Project } from '../../../shared/types';

interface PhotoDocumentationProps {
    project: Project;
    currentUser?: string;
}

type ViewMode = 'grid' | 'list' | 'detail' | 'upload' | 'timeline';

function escapeHtml(s: string): string {
    return String(s ?? '').replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
    );
}

export function PhotoDocumentation({ project, currentUser = 'Project Manager' }: PhotoDocumentationProps) {
    const toast = useToast();
    const [photos, setPhotos] = useState<SitePhoto[]>([]);
    const [summary, setSummary] = useState<PhotoSummary | null>(null);
    const [selectedPhoto, setSelectedPhoto] = useState<SitePhoto | null>(null);
    const [viewMode, setViewMode] = useState<ViewMode>('grid');
    const [filter, setFilter] = useState<PhotoFilter>({ projectId: project.id });
    const [isLoading, setIsLoading] = useState(true);
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [analysisMode, setAnalysisMode] = useState<AnalysisMode>('construction');
    const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
    const [deletingPhoto, setDeletingPhoto] = useState<SitePhoto | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Upload form state
    const [uploadData, setUploadData] = useState({
        category: 'progress' as PhotoCategory,
        caption: '',
        description: '',
        tags: '',
        area: '',
    });

    // Load photos on mount
    useEffect(() => {
        loadPhotos();
    }, [project.id, filter]);

    const loadPhotos = async () => {
        setIsLoading(true);
        try {
            const [photoList, photoSummary] = await Promise.all([
                listPhotos({ ...filter, projectId: project.id }),
                getPhotoSummary(project.id),
            ]);
            setPhotos(photoList);
            setSummary(photoSummary);
            // Load image URLs for each photo
            await loadImageUrls(photoList);
        } catch (error) {
            console.error('Error loading photos:', error);
        } finally {
            setIsLoading(false);
        }
    };

    const loadImageUrls = async (photoList: SitePhoto[]) => {
        const urls: Record<string, string> = {};
        for (const photo of photoList) {
            try {
                if (photo.filePath) {
                    const dataUrl = await getImageDataUrl(photo.filePath);
                    if (dataUrl) {
                        urls[photo.id] = dataUrl;
                    }
                }
            } catch (error) {
                console.error('Error loading image for photo', photo.id, error);
            }
        }
        setImageUrls(prev => ({ ...prev, ...urls }));
    };

    // Handle file selection for upload
    const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const files = event.dataTransfer.files;
        if (!files || files.length === 0) return;
        await processFiles(Array.from(files));
    };

    const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = event.target.files;
        if (!files || files.length === 0) return;
        await processFiles(Array.from(files));
    };

    const processFiles = async (files: File[]) => {

        for (const file of Array.from(files)) {
            if (!isImageFile(file.type)) {
                toast.warning('Invalid file', `${file.name} is not an image file`);
                continue;
            }

            try {
                // Read file as base64
                const base64 = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => {
                        const result = reader.result as string;
                        // Remove data:image/xxx;base64, prefix
                        const base64Data = result.split(',')[1] || result;
                        resolve(base64Data);
                    };
                    reader.onerror = reject;
                    reader.readAsDataURL(file);
                });

                // Save the file to app storage
                const filePath = await savePhotoFile(project.id, file.name, base64);
                console.log('[PhotoDocumentation] Saved photo to:', filePath);

                await createPhoto({
                    projectId: project.id,
                    fileName: file.name,
                    filePath,
                    fileSize: file.size,
                    mimeType: file.type,
                    category: uploadData.category,
                    caption: uploadData.caption || undefined,
                    description: uploadData.description || undefined,
                    tags: uploadData.tags.split(',').map(t => t.trim()).filter(Boolean),
                    uploadedBy: currentUser,
                });
            } catch (error) {
                console.error('Error uploading photo:', error);
                toast.error('Upload failed', `Could not upload ${file.name}`);
            }
        }

        await loadPhotos();
        setViewMode('grid');
        resetUploadForm();
    };

    // Handle photo analysis
    const handleAnalyze = async (photoId: string) => {
        setIsAnalyzing(true);
        try {
            await analyzePhoto(photoId, analysisMode);
            await loadPhotos();

            // Update selected photo if it's the one being analyzed
            if (selectedPhoto?.id === photoId) {
                const updated = await listPhotos({ projectId: project.id });
                const photo = updated.find(p => p.id === photoId);
                if (photo) setSelectedPhoto(photo);
            }
        } catch (error) {
            console.error('Error analyzing photo:', error);
            toast.error('Analysis failed', 'Make sure Ollama is running with qwen3-vl:4b model.');
        } finally {
            setIsAnalyzing(false);
        }
    };

    // Handle status change
    const handleStatusChange = async (photoId: string, status: PhotoStatus) => {
        try {
            await updatePhoto(photoId, {
                status,
                reviewedAt: status !== 'pending' ? new Date() : undefined,
                reviewedBy: status !== 'pending' ? currentUser : undefined,
            });
            await loadPhotos();
        } catch (error) {
            console.error('Error updating photo status:', error);
        }
    };

    // Handle delete - show confirmation dialog
    const handleDelete = async () => {
        if (!deletingPhoto) return;
        try {
            await deletePhoto(deletingPhoto.id);
            setPhotos(prev => prev.filter(p => p.id !== deletingPhoto.id));
            setSelectedPhoto(null);
            setViewMode('grid');  // Navigate back to gallery view
            toast.success('Photo deleted');
        } catch (error) {
            console.error('Failed to delete photo:', error);
            toast.error('Failed to delete photo');
        } finally {
            setDeletingPhoto(null);
        }
    };

    // Reset upload form
    const resetUploadForm = () => {
        setUploadData({
            category: 'progress',
            caption: '',
            description: '',
            tags: '',
            area: '',
        });
    };

    // Render summary cards
    const renderSummary = () => {
        if (!summary) return null;

        return (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
                <div className="bg-card rounded-lg border border-border shadow p-4">
                    <div className="text-2xl font-bold text-card-foreground">{summary.total}</div>
                    <div className="text-sm text-muted-foreground">Total Photos</div>
                </div>
                <div className="bg-card rounded-lg border border-border shadow p-4">
                    <div className="text-2xl font-bold text-blue-600">{summary.recentPhotos}</div>
                    <div className="text-sm text-muted-foreground">Last 7 Days</div>
                </div>
                <div className="bg-card rounded-lg border border-border shadow p-4">
                    <div className="text-2xl font-bold text-red-600">{summary.withSafetyConcerns}</div>
                    <div className="text-sm text-muted-foreground">Safety Concerns</div>
                </div>
                <div className="bg-card rounded-lg border border-border shadow p-4">
                    <div className="text-2xl font-bold text-orange-600">{summary.withQualityIssues}</div>
                    <div className="text-sm text-muted-foreground">Quality Issues</div>
                </div>
                <div className="bg-card rounded-lg border border-border shadow p-4">
                    <div className="text-2xl font-bold text-purple-600">{summary.pendingAnalysis}</div>
                    <div className="text-sm text-muted-foreground">Pending Analysis</div>
                </div>
            </div>
        );
    };

    // Render filter bar
    const renderFilterBar = () => (
        <div className="flex flex-wrap gap-2 mb-4">
            <select
                className="px-3 py-2 border-input rounded-lg text-sm bg-background text-foreground"
                value={filter.category as string || ''}
                onChange={(e) => setFilter({ ...filter, category: e.target.value as PhotoCategory || undefined })}
            >
                <option value="">All Categories</option>
                <option value="progress">Progress</option>
                <option value="safety">Safety</option>
                <option value="quality">Quality</option>
                <option value="issue">Issue</option>
                <option value="inspection">Inspection</option>
                <option value="material">Material</option>
                <option value="equipment">Equipment</option>
                <option value="site-condition">Site Condition</option>
            </select>

            <select
                className="px-3 py-2 border-input rounded-lg text-sm bg-background text-foreground"
                value={filter.status as string || ''}
                onChange={(e) => setFilter({ ...filter, status: e.target.value as PhotoStatus || undefined })}
            >
                <option value="">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="reviewed">Reviewed</option>
                <option value="approved">Approved</option>
                <option value="flagged">Flagged</option>
            </select>

            <label className="flex items-center gap-2 px-3 py-2 border rounded-lg text-sm cursor-pointer bg-background text-foreground border-input">
                <input
                    type="checkbox"
                    checked={filter.hasSafetyConcerns || false}
                    onChange={(e) => setFilter({ ...filter, hasSafetyConcerns: e.target.checked || undefined })}
                />
                Safety Concerns
            </label>

            <label className="flex items-center gap-2 px-3 py-2 border rounded-lg text-sm cursor-pointer bg-background text-foreground border-input">
                <input
                    type="checkbox"
                    checked={filter.hasQualityIssues || false}
                    onChange={(e) => setFilter({ ...filter, hasQualityIssues: e.target.checked || undefined })}
                />
                Quality Issues
            </label>

            <button
                className="px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setFilter({ projectId: project.id })}
            >
                Clear Filters
            </button>
        </div>
    );

    // Render photo grid
    const renderGrid = () => (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {photos.length === 0 ? (
                <div className="col-span-full text-center py-8 text-muted-foreground">
                    No photos found. Upload your first site photo to get started.
                </div>
            ) : (
                photos.map((photo) => (
                    <div
                        key={photo.id}
                        className="bg-card rounded-lg shadow overflow-hidden cursor-pointer hover:shadow-lg transition-shadow"
                        onClick={() => {
                            setSelectedPhoto(photo);
                            setViewMode('detail');
                        }}
                    >
                        {/* Photo thumbnail */}
                        <div className="aspect-video bg-muted flex items-center justify-center overflow-hidden">
                            {imageUrls[photo.id] ? (
                                <img
                                    src={imageUrls[photo.id]}
                                    alt={photo.caption || photo.fileName}
                                    className="w-full h-full object-cover"
                                />
                            ) : (
                                <svg className="w-12 h-12 text-muted-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                </svg>
                            )}
                        </div>

                        <div className="p-3">
                            <div className="flex items-center gap-2 mb-1">
                                <span className={`px-2 py-0.5 rounded text-xs font-medium ${getCategoryColor(photo.category)}`}>
                                    {getCategoryText(photo.category)}
                                </span>
                                {photo.aiAnalysis && photo.aiAnalysis.safetyConcerns.length > 0 && (
                                    <span className="px-2 py-0.5 rounded text-xs font-medium bg-red-100 text-red-800">
                                        !
                                    </span>
                                )}
                            </div>
                            <p className="text-sm font-medium text-card-foreground truncate">
                                {photo.caption || photo.fileName}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">
                                {new Date(photo.capturedAt).toLocaleDateString()}
                            </p>
                        </div>
                    </div>
                ))
            )}
        </div>
    );

    // Render upload form
    const renderUploadForm = () => (
        <div className="bg-card rounded-lg shadow p-6">
            <h2 className="text-lg font-semibold mb-4">Upload Site Photos</h2>

            <div className="space-y-4">
                <div>
                    <label className="block text-sm font-medium text-card-foreground mb-1">
                        Category
                    </label>
                    <select
                        className="w-full px-3 py-2 border-input bg-background text-foreground placeholder:text-muted-foreground rounded-lg"
                        value={uploadData.category}
                        onChange={(e) => setUploadData({ ...uploadData, category: e.target.value as PhotoCategory })}
                    >
                        <option value="progress">Progress</option>
                        <option value="safety">Safety</option>
                        <option value="quality">Quality</option>
                        <option value="issue">Issue</option>
                        <option value="inspection">Inspection</option>
                        <option value="material">Material</option>
                        <option value="equipment">Equipment</option>
                        <option value="site-condition">Site Condition</option>
                        <option value="other">Other</option>
                    </select>
                </div>

                <div>
                    <label className="block text-sm font-medium text-card-foreground mb-1">
                        Caption
                    </label>
                    <input
                        type="text"
                        className="w-full px-3 py-2 border-input bg-background text-foreground placeholder:text-muted-foreground rounded-lg"
                        value={uploadData.caption}
                        onChange={(e) => setUploadData({ ...uploadData, caption: e.target.value })}
                        placeholder="Brief description of the photo"
                    />
                </div>

                <div>
                    <label className="block text-sm font-medium text-card-foreground mb-1">
                        Description
                    </label>
                    <textarea
                        className="w-full px-3 py-2 border-input bg-background text-foreground placeholder:text-muted-foreground rounded-lg"
                        rows={3}
                        value={uploadData.description}
                        onChange={(e) => setUploadData({ ...uploadData, description: e.target.value })}
                        placeholder="Detailed description of what's shown in the photo"
                    />
                </div>

                <div>
                    <label className="block text-sm font-medium text-card-foreground mb-1">
                        Tags (comma-separated)
                    </label>
                    <input
                        type="text"
                        className="w-full px-3 py-2 border-input bg-background text-foreground placeholder:text-muted-foreground rounded-lg"
                        value={uploadData.tags}
                        onChange={(e) => setUploadData({ ...uploadData, tags: e.target.value })}
                        placeholder="foundation, concrete, inspection"
                    />
                </div>

                <div
                    className="border-2 border-dashed border-border rounded-lg p-8 text-center"
                    onDrop={handleDrop}
                    onDragOver={(e) => e.preventDefault()}
                    onDragEnter={(e) => e.preventDefault()}
                >
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={handleFileSelect}
                    />
                    <svg className="mx-auto h-12 w-12 text-muted-foreground" stroke="currentColor" fill="none" viewBox="0 0 48 48">
                        <path d="M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <p className="mt-2 text-sm text-muted-foreground">
                        Drag and drop photos here, or{' '}
                        <button
                            className="text-blue-600 hover:text-blue-700 font-medium"
                            onClick={() => fileInputRef.current?.click()}
                        >
                            browse
                        </button>
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                        PNG, JPG, GIF up to 10MB
                    </p>
                </div>
            </div>

            <div className="flex justify-end gap-3 mt-6">
                <button
                    className="px-4 py-2 text-card-foreground hover:bg-muted rounded-lg"
                    onClick={() => {
                        setViewMode('grid');
                        resetUploadForm();
                    }}
                >
                    Cancel
                </button>
            </div>
        </div>
    );

    // ========================================================================
    // Analysis Mode Helpers
    // ========================================================================

    const getAnalysisModeName = (mode?: AnalysisMode): string => {
        const names: Record<AnalysisMode, string> = {
            construction: 'Construction Site',
            general: 'General',
            document: 'Document / Text',
            receipt: 'Receipt / Invoice',
        };
        return names[mode || 'construction'];
    };

    const renderAnalysisModeSelector = () => (
        <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Mode:</span>
            <Select value={analysisMode} onValueChange={(v) => setAnalysisMode(v as AnalysisMode)}>
                <SelectTrigger className="w-52 h-9">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="construction">Construction Site</SelectItem>
                    <SelectItem value="general">General Description</SelectItem>
                    <SelectItem value="document">Document / Text</SelectItem>
                    <SelectItem value="receipt">Receipt / Invoice</SelectItem>
                </SelectContent>
            </Select>
        </div>
    );

    const renderAnalysisResults = (analysis: PhotoAnalysis) => {
        const mode = analysis.analysisMode || 'construction';
        switch (mode) {
            case 'general': return renderGeneralResults(analysis);
            case 'document': return renderDocumentResults(analysis);
            case 'receipt': return renderReceiptResults(analysis);
            case 'construction':
            default: return renderConstructionResults(analysis);
        }
    };

    const renderConstructionResults = (analysis: PhotoAnalysis) => (
        <>
            {/* Generated Caption */}
            {analysis.generatedCaption && (
                <div className="mb-3">
                    <p className="text-card-foreground italic">&quot;{analysis.generatedCaption}&quot;</p>
                </div>
            )}

            {/* Detected Elements */}
            {analysis.detectedElements.length > 0 && (
                <div className="mb-3">
                    <h4 className="text-sm font-medium text-muted-foreground mb-1">Detected Elements</h4>
                    <div className="flex flex-wrap gap-1">
                        {analysis.detectedElements.map((element, i) => (
                            <span key={i} className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded text-xs">
                                {element}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {/* Safety Concerns */}
            {analysis.safetyConcerns.length > 0 && (
                <div className="mb-3 p-3 bg-red-50 rounded-lg">
                    <h4 className="text-sm font-medium text-red-800 mb-2">Safety Concerns</h4>
                    {analysis.safetyConcerns.map((concern, i) => (
                        <div key={i} className="mb-2 last:mb-0">
                            <div className="flex items-center gap-2">
                                <span className={`px-2 py-0.5 rounded text-xs font-medium ${concern.severity === 'critical' ? 'bg-red-600 text-white' :
                                    concern.severity === 'high' ? 'bg-red-200 text-red-800' :
                                        concern.severity === 'medium' ? 'bg-yellow-200 text-yellow-800' :
                                            'bg-muted text-muted-foreground'
                                    }`}>
                                    {concern.severity.toUpperCase()}
                                </span>
                                <span className="font-medium text-red-900">{concern.type}</span>
                            </div>
                            <p className="text-sm text-red-700 mt-1">{concern.description}</p>
                            <p className="text-sm text-red-600 mt-1">{concern.recommendation}</p>
                        </div>
                    ))}
                </div>
            )}

            {/* Quality Issues */}
            {analysis.qualityIssues.length > 0 && (
                <div className="mb-3 p-3 bg-orange-50 rounded-lg">
                    <h4 className="text-sm font-medium text-orange-800 mb-2">Quality Issues</h4>
                    {analysis.qualityIssues.map((issue, i) => (
                        <div key={i} className="mb-2 last:mb-0">
                            <div className="flex items-center gap-2">
                                <span className={`px-2 py-0.5 rounded text-xs font-medium ${issue.severity === 'major' ? 'bg-orange-200 text-orange-800' :
                                    issue.severity === 'moderate' ? 'bg-yellow-200 text-yellow-800' :
                                        'bg-muted text-muted-foreground'
                                    }`}>
                                    {issue.severity.toUpperCase()}
                                </span>
                                <span className="font-medium text-orange-900">{issue.type}</span>
                            </div>
                            <p className="text-sm text-orange-700 mt-1">{issue.description}</p>
                            <p className="text-sm text-orange-600 mt-1">{issue.recommendation}</p>
                        </div>
                    ))}
                </div>
            )}

            {/* Progress Assessment */}
            {analysis.progressAssessment && (
                <div className="p-3 bg-blue-50 rounded-lg">
                    <h4 className="text-sm font-medium text-blue-800 mb-2">Progress Assessment</h4>
                    <div className="flex items-center gap-4">
                        <div className="text-2xl font-bold text-blue-600">
                            {analysis.progressAssessment.estimatedCompletion}%
                        </div>
                        <div>
                            <div className="text-sm font-medium text-blue-900">
                                {analysis.progressAssessment.workType}
                            </div>
                            <div className="text-sm text-blue-700">
                                Quality: {analysis.progressAssessment.quality}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </>
    );

    const renderGeneralResults = (analysis: PhotoAnalysis) => (
        <div className="space-y-3">
            {analysis.generatedCaption && (
                <p className="text-card-foreground font-medium italic">&quot;{analysis.generatedCaption}&quot;</p>
            )}
            {analysis.generatedDescription && (
                <div className="p-3 bg-background rounded-lg">
                    <h4 className="text-sm font-medium text-muted-foreground mb-2">Description</h4>
                    <p className="text-card-foreground text-sm leading-relaxed whitespace-pre-wrap">
                        {analysis.generatedDescription}
                    </p>
                </div>
            )}
        </div>
    );

    const renderDocumentResults = (analysis: PhotoAnalysis) => (
        <div className="space-y-3">
            {analysis.generatedCaption && (
                <p className="text-card-foreground font-medium italic">&quot;{analysis.generatedCaption}&quot;</p>
            )}
            {analysis.extractedText && (
                <div className="p-3 bg-background rounded-lg">
                    <h4 className="text-sm font-medium text-muted-foreground mb-2">Extracted Text</h4>
                    <pre className="text-card-foreground text-sm leading-relaxed whitespace-pre-wrap font-mono bg-muted p-3 rounded overflow-x-auto">
                        {analysis.extractedText}
                    </pre>
                </div>
            )}
        </div>
    );

    const renderReceiptResults = (analysis: PhotoAnalysis) => {
        const receipt = analysis.receiptData;
        if (!receipt) {
            return <p className="text-muted-foreground text-sm">No receipt data extracted.</p>;
        }
        return (
            <div className="space-y-3">
                {analysis.generatedCaption && (
                    <p className="text-card-foreground font-medium italic">&quot;{analysis.generatedCaption}&quot;</p>
                )}

                {/* Receipt header info */}
                <div className="grid grid-cols-2 gap-3 p-3 bg-background rounded-lg">
                    {receipt.vendor && (
                        <div>
                            <span className="text-xs text-muted-foreground">Vendor</span>
                            <p className="text-sm font-medium text-card-foreground">{receipt.vendor}</p>
                        </div>
                    )}
                    {receipt.date && (
                        <div>
                            <span className="text-xs text-muted-foreground">Date</span>
                            <p className="text-sm font-medium text-card-foreground">{receipt.date}</p>
                        </div>
                    )}
                    {receipt.total && (
                        <div>
                            <span className="text-xs text-muted-foreground">Total</span>
                            <p className="text-lg font-bold text-green-700">{receipt.total}</p>
                        </div>
                    )}
                    {receipt.taxAmount && (
                        <div>
                            <span className="text-xs text-muted-foreground">Tax</span>
                            <p className="text-sm text-card-foreground">{receipt.taxAmount}</p>
                        </div>
                    )}
                    {receipt.paymentMethod && (
                        <div>
                            <span className="text-xs text-muted-foreground">Payment</span>
                            <p className="text-sm text-card-foreground">{receipt.paymentMethod}</p>
                        </div>
                    )}
                </div>

                {/* Line items table */}
                {receipt.lineItems.length > 0 && (
                    <div className="p-3 bg-background rounded-lg">
                        <h4 className="text-sm font-medium text-muted-foreground mb-2">Line Items</h4>
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="border-b border-border">
                                    <th className="text-left py-1 text-muted-foreground font-medium">Item</th>
                                    <th className="text-right py-1 text-muted-foreground font-medium w-16">Qty</th>
                                    <th className="text-right py-1 text-muted-foreground font-medium w-24">Amount</th>
                                </tr>
                            </thead>
                            <tbody>
                                {receipt.lineItems.map((item, i) => (
                                    <tr key={i} className="border-b border-border/50 last:border-0">
                                        <td className="py-1.5 text-card-foreground">{item.description}</td>
                                        <td className="py-1.5 text-right text-muted-foreground">{item.quantity || '1'}</td>
                                        <td className="py-1.5 text-right text-card-foreground font-medium">{item.amount || '-'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        );
    };

    // Render detail view
    const renderDetail = () => {
        if (!selectedPhoto) return null;

        return (
            <div className="bg-card rounded-lg shadow">
                {/* Header */}
                <div className="p-4 border-b flex justify-between items-start">
                    <div>
                        <div className="flex items-center gap-2 mb-2">
                            <span className={`px-2 py-1 rounded text-sm font-medium ${getCategoryColor(selectedPhoto.category)}`}>
                                {getCategoryText(selectedPhoto.category)}
                            </span>
                            <span className={`px-2 py-1 rounded text-sm font-medium ${getStatusColor(selectedPhoto.status)}`}>
                                {getStatusText(selectedPhoto.status)}
                            </span>
                        </div>
                        <h2 className="text-xl font-semibold text-card-foreground">
                            {selectedPhoto.caption || selectedPhoto.fileName}
                        </h2>
                    </div>
                    <button
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => {
                            setSelectedPhoto(null);
                            setViewMode('grid');
                        }}
                    >
                        ✕
                    </button>
                </div>

                {/* Photo display */}
                <div className="p-4">
                    <div className="aspect-video bg-muted rounded-lg flex items-center justify-center mb-4 overflow-hidden">
                        {imageUrls[selectedPhoto.id] ? (
                            <img
                                src={imageUrls[selectedPhoto.id]}
                                alt={selectedPhoto.caption || selectedPhoto.fileName}
                                className="w-full h-full object-contain"
                            />
                        ) : (
                            <svg className="w-24 h-24 text-muted-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                            </svg>
                        )}
                    </div>

                    {/* Metadata */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                        <div>
                            <div className="text-sm text-muted-foreground">File Name</div>
                            <div className="font-medium">{selectedPhoto.fileName}</div>
                        </div>
                        <div>
                            <div className="text-sm text-muted-foreground">File Size</div>
                            <div className="font-medium">{formatFileSize(selectedPhoto.fileSize)}</div>
                        </div>
                        <div>
                            <div className="text-sm text-muted-foreground">Captured</div>
                            <div className="font-medium">{new Date(selectedPhoto.capturedAt).toLocaleDateString()}</div>
                        </div>
                        <div>
                            <div className="text-sm text-muted-foreground">Uploaded By</div>
                            <div className="font-medium">{selectedPhoto.uploadedBy}</div>
                        </div>
                    </div>

                    {/* Description */}
                    {selectedPhoto.description && (
                        <div className="mb-4">
                            <h3 className="text-sm font-medium text-muted-foreground mb-1">Description</h3>
                            <p className="text-card-foreground">{selectedPhoto.description}</p>
                        </div>
                    )}

                    {/* Tags */}
                    {selectedPhoto.tags.length > 0 && (
                        <div className="mb-4">
                            <h3 className="text-sm font-medium text-muted-foreground mb-2">Tags</h3>
                            <div className="flex flex-wrap gap-2">
                                {selectedPhoto.tags.map((tag, i) => (
                                    <span key={i} className="px-2 py-1 bg-muted text-muted-foreground rounded text-sm">{tag}</span>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* AI Analysis */}
                    {selectedPhoto.aiAnalysis ? (
                        <div className="border rounded-lg p-4 bg-muted">
                            <div className="flex items-center justify-between mb-3">
                                <div className="flex items-center gap-2">
                                    <h3 className="font-medium text-card-foreground">AI Analysis</h3>
                                    <span className="px-2 py-0.5 rounded text-xs bg-purple-100 text-purple-800">
                                        {getAnalysisModeName(selectedPhoto.aiAnalysis.analysisMode)}
                                    </span>
                                </div>
                                <span className="text-xs text-muted-foreground">
                                    {new Date(selectedPhoto.aiAnalysis.analyzedAt).toLocaleString()}
                                </span>
                            </div>

                            {/* Mode-specific results */}
                            {renderAnalysisResults(selectedPhoto.aiAnalysis)}

                            {/* Atlas chain suggestions — turn findings into Risks / Tasks / Cost entries */}
                            <ChainSuggestionBanner
                                suggestions={getPhotoChainSuggestions(selectedPhoto)}
                                onExecuted={() => loadPhotos()}
                            />

                            {/* Re-analyze with different mode */}
                            <div className="mt-4 pt-3 border-t border-border">
                                {renderAnalysisModeSelector()}
                                <button
                                    className="mt-2 px-3 py-1.5 text-sm text-purple-600 hover:bg-purple-50 rounded-lg border border-purple-200"
                                    onClick={() => handleAnalyze(selectedPhoto.id)}
                                    disabled={isAnalyzing}
                                >
                                    {isAnalyzing ? 'Re-analyzing...' : 'Re-analyze'}
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="border rounded-lg p-4 bg-muted">
                            <p className="text-muted-foreground mb-3">This photo has not been analyzed yet.</p>
                            {renderAnalysisModeSelector()}
                            <button
                                className="mt-3 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 disabled:opacity-50"
                                onClick={() => handleAnalyze(selectedPhoto.id)}
                                disabled={isAnalyzing}
                            >
                                {isAnalyzing ? 'Analyzing...' : 'Analyze'}
                            </button>
                        </div>
                    )}
                </div>

                {/* Actions */}
                <div className="p-4 border-t bg-muted flex justify-between">
                    <div className="flex gap-2">
                        <select
                            className="px-3 py-2 border-input rounded-lg text-sm bg-background text-foreground"
                            value={selectedPhoto.status}
                            onChange={(e) => handleStatusChange(selectedPhoto.id, e.target.value as PhotoStatus)}
                        >
                            <option value="pending">Pending</option>
                            <option value="reviewed">Reviewed</option>
                            <option value="approved">Approved</option>
                            <option value="flagged">Flagged</option>
                            <option value="archived">Archived</option>
                        </select>
                    </div>
                    <div className="flex gap-2">
                        <button
                            className="px-4 py-2 text-red-600 hover:bg-red-50 rounded-lg"
                            onClick={() => setDeletingPhoto(selectedPhoto)}
                        >
                            Delete
                        </button>
                    </div>
                </div>
            </div>
        );
    };

    // ── Site-visit report (PDF via print) ──────────────────────────────────────
    const generateSiteReport = () => {
        if (photos.length === 0) {
            toast.error('No photos to report');
            return;
        }
        const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        const card = (p: SitePhoto) => {
            const a = p.aiAnalysis;
            const safety = (a?.safetyConcerns || []).filter((c) => ['high', 'critical'].includes(c.severity));
            const quality = (a?.qualityIssues || []).filter((q) => ['moderate', 'major'].includes(q.severity));
            const img = imageUrls[p.id];
            return `<div class="card">
  ${img ? `<img src="${img}" alt="${escapeHtml(p.caption || p.fileName)}" />` : '<div class="noimg">No preview</div>'}
  <div class="meta">
    <div class="cat">${escapeHtml(getCategoryText(p.category))} · ${escapeHtml(getStatusText(p.status))}</div>
    <div class="cap">${escapeHtml(p.caption || p.fileName)}</div>
    <div class="sub">${new Date(p.capturedAt).toLocaleDateString('en-GB')}${p.location?.area ? ' · ' + escapeHtml(p.location.area) : ''} · ${escapeHtml(p.uploadedBy)}</div>
    ${a?.progressAssessment ? `<div class="line">Progress: ${a.progressAssessment.estimatedCompletion}% · quality ${escapeHtml(a.progressAssessment.quality)}</div>` : ''}
    ${safety.length ? `<div class="warn">⚠ Safety: ${safety.map((c) => escapeHtml(c.type)).join(', ')}</div>` : ''}
    ${quality.length ? `<div class="qual">⚑ Quality: ${quality.map((q) => escapeHtml(q.type)).join(', ')}</div>` : ''}
    ${a?.extractedText ? `<div class="line">Text: ${escapeHtml(a.extractedText.slice(0, 200))}${a.extractedText.length > 200 ? '…' : ''}</div>` : ''}
    ${a?.receiptData?.total ? `<div class="line">Receipt: ${escapeHtml(a.receiptData.vendor || '')} ${escapeHtml(a.receiptData.total)}</div>` : ''}
  </div>
</div>`;
        };
        const html = `<!DOCTYPE html><html><head><title>Site Visit Report — ${escapeHtml(project.name)}</title>
<style>
  @page { margin: 0mm; } body { margin: 16mm; font-family: Arial, sans-serif; color: #1e293b; }
  h1 { font-size: 20px; margin: 0 0 2px; } .head p { color: #64748b; margin: 0 0 16px; font-size: 12px; }
  .stats { display: flex; gap: 16px; margin-bottom: 16px; font-size: 12px; }
  .stats b { font-size: 16px; display: block; }
  .card { display: flex; gap: 12px; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; margin-bottom: 10px; break-inside: avoid; }
  .card img { width: 140px; height: 105px; object-fit: cover; border-radius: 6px; flex-shrink: 0; }
  .noimg { width: 140px; height: 105px; background: #f1f5f9; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #94a3b8; font-size: 11px; }
  .meta { flex: 1; font-size: 12px; } .cat { color: #7c3aed; font-weight: 700; font-size: 10px; text-transform: uppercase; }
  .cap { font-weight: 600; margin: 2px 0; } .sub { color: #64748b; font-size: 11px; }
  .line { margin-top: 3px; } .warn { color: #dc2626; font-weight: 700; margin-top: 3px; } .qual { color: #ea580c; font-weight: 600; margin-top: 3px; }
</style></head><body>
<div class="head"><h1>Site Visit Report — ${escapeHtml(project.name)}</h1><p>Generated ${today} · ${photos.length} photos</p></div>
<div class="stats">
  <div><b>${summary?.total ?? photos.length}</b>Total</div>
  <div><b style="color:#dc2626">${summary?.withSafetyConcerns ?? 0}</b>Safety</div>
  <div><b style="color:#ea580c">${summary?.withQualityIssues ?? 0}</b>Quality</div>
  <div><b style="color:#7c3aed">${summary?.aiAnalyzed ?? 0}</b>Analyzed</div>
</div>
${photos.map(card).join('')}
</body></html>`;
        const ok = printHtmlReport(html);
        if (ok) toast.success('Report sent to printer'); else toast.error('Report failed');
    };

    // ── Timeline view (chronological, grouped by date) ─────────────────────────
    const renderTimeline = () => {
        const sorted = [...photos].sort((a, b) => new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime());
        if (sorted.length === 0) {
            return <div className="text-center py-8 text-muted-foreground">No photos to show on the timeline.</div>;
        }
        const groups: Record<string, SitePhoto[]> = {};
        for (const p of sorted) {
            const key = new Date(p.capturedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
            (groups[key] = groups[key] || []).push(p);
        }
        return (
            <div className="space-y-6">
                {Object.entries(groups).map(([date, ps]) => (
                    <div key={date}>
                        <div className="flex items-center gap-2 mb-2">
                            <div className="h-2 w-2 rounded-full bg-primary" />
                            <h3 className="text-sm font-semibold">{date}</h3>
                            <span className="text-xs text-muted-foreground">({ps.length})</span>
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pl-4 border-l-2 border-border ml-1">
                            {ps.map((p) => (
                                <button
                                    key={p.id}
                                    onClick={() => { setSelectedPhoto(p); setViewMode('detail'); }}
                                    className="text-left rounded-lg border border-border overflow-hidden hover:border-primary/40 transition-colors"
                                >
                                    {imageUrls[p.id] ? (
                                        <img src={imageUrls[p.id]} alt={p.caption || p.fileName} className="w-full h-24 object-cover" />
                                    ) : (
                                        <div className="w-full h-24 bg-muted flex items-center justify-center text-xs text-muted-foreground">No preview</div>
                                    )}
                                    <div className="p-1.5">
                                        <div className={`inline-block text-[9px] px-1 rounded ${getCategoryColor(p.category)}`}>{getCategoryText(p.category)}</div>
                                        <div className="text-xs truncate mt-0.5">{p.caption || p.fileName}</div>
                                        {p.aiAnalysis?.safetyConcerns?.some((c) => ['high', 'critical'].includes(c.severity)) && (
                                            <div className="text-[10px] text-red-600 font-semibold">⚠ Safety</div>
                                        )}
                                    </div>
                                </button>
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        );
    };

    return (
        <div className="photo-documentation">
            {/* Header */}
            <div className="flex justify-between items-center mb-6">
                <h1 className="text-2xl font-bold text-card-foreground">Photo Documentation</h1>
                {(viewMode === 'grid' || viewMode === 'timeline') && (
                    <div className="flex items-center gap-2">
                        <div className="flex rounded-lg border border-border overflow-hidden">
                            <button
                                className={`px-3 py-2 text-sm ${viewMode === 'grid' ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground'}`}
                                onClick={() => setViewMode('grid')}
                            >
                                Grid
                            </button>
                            <button
                                className={`px-3 py-2 text-sm ${viewMode === 'timeline' ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground'}`}
                                onClick={() => setViewMode('timeline')}
                            >
                                Timeline
                            </button>
                        </div>
                        <button
                            className="px-3 py-2 border border-border rounded-lg text-sm hover:bg-muted flex items-center gap-1.5"
                            onClick={generateSiteReport}
                            title="Generate a site-visit report PDF"
                        >
                            <span>🖨️</span> Report
                        </button>
                        <button
                            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"
                            onClick={() => setViewMode('upload')}
                        >
                            <span>📷</span>
                            Upload
                        </button>
                    </div>
                )}
            </div>

            {/* Content */}
            {isLoading ? (
                <div className="text-center py-8 text-muted-foreground">Loading...</div>
            ) : (
                <>
                    {viewMode === 'grid' && (
                        <>
                            {renderSummary()}
                            {renderFilterBar()}
                            {renderGrid()}
                        </>
                    )}
                    {viewMode === 'timeline' && (
                        <>
                            {renderFilterBar()}
                            {renderTimeline()}
                        </>
                    )}
                    {viewMode === 'upload' && renderUploadForm()}
                    {viewMode === 'detail' && renderDetail()}
                </>
            )}

            {/* Delete Confirmation Dialog */}
            <ConfirmDialog
                open={!!deletingPhoto}
                onOpenChange={(open) => !open && setDeletingPhoto(null)}
                title="Delete Photo"
                description={`Are you sure you want to delete "${deletingPhoto?.caption || deletingPhoto?.fileName || 'this photo'}"? This action cannot be undone.`}
                confirmText="Delete"
                variant="destructive"
                onConfirm={handleDelete}
            />
        </div>
    );
}

export default PhotoDocumentation;


