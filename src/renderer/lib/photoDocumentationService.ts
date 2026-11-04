/**
 * Photo Documentation Service (Phase 2.4)
 * 
 * Manages site photos with AI analysis for construction projects.
 * Features:
 * - Photo upload and organization
 * - AI-powered analysis (using Ollama vision model)
 * - Progress documentation
 * - Safety issue detection
 * - Quality verification
 */

import { tauriAdapter } from './tauriAdapter';
import { appLog, appError } from '../store/useLogStore';
import { providerUsesCloud } from './aiRouting';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { getCloudService } from './cloudProviderFactory';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from './featureCloudConsent';
import type { TurnCloudAuthorization } from './cloudConsent';

// Helper to invoke Tauri commands
async function invoke<T>(channel: string, data?: unknown): Promise<T> {
    return tauriAdapter.invoke<T>(channel, data);
}

// ============================================================================
// Types
// ============================================================================

export type PhotoCategory =
    | 'progress'
    | 'safety'
    | 'quality'
    | 'issue'
    | 'inspection'
    | 'material'
    | 'equipment'
    | 'site-condition'
    | 'other';

export type AnalysisMode = 'construction' | 'general' | 'document' | 'receipt';

export interface ReceiptData {
    vendor?: string;
    date?: string;
    total?: string;
    currency?: string;
    lineItems: Array<{ description: string; amount?: string; quantity?: string }>;
    taxAmount?: string;
    paymentMethod?: string;
}

export type PhotoStatus = 'pending' | 'reviewed' | 'approved' | 'flagged' | 'archived';

export interface SitePhoto {
    id: string;
    projectId: string;
    taskId?: string;

    // File info
    fileName: string;
    filePath: string; // Local storage path
    thumbnailPath?: string;
    fileSize: number;
    mimeType: string;
    width?: number;
    height?: number;

    // Metadata
    category: PhotoCategory;
    status: PhotoStatus;
    caption?: string;
    description?: string;
    tags: string[];

    // Location
    location?: {
        latitude: number;
        longitude: number;
        address?: string;
        area?: string; // e.g., "Floor 2", "North Wing"
    };

    // Timestamps
    capturedAt: Date; // When photo was taken (from EXIF)
    uploadedAt: Date;
    reviewedAt?: Date;
    reviewedBy?: string;

    // People
    uploadedBy: string;

    // AI Analysis
    aiAnalysis?: PhotoAnalysis;

    // References
    relatedPhotos?: string[];
    relatedRFI?: string;
    relatedIssue?: string;

    // Metadata
    notes?: string;
    updatedAt: Date;
}

export interface PhotoAnalysis {
    analyzedAt: Date;
    model: string;

    // Content detection
    detectedElements: string[];
    detectedActivities: string[];
    detectedEquipment: string[];
    detectedMaterials: string[];

    // Safety analysis
    safetyConcerns: SafetyConcern[];
    ppeDetected: string[];
    hazardDetected: string[];

    // Progress analysis
    progressAssessment?: {
        estimatedCompletion: number; // Percentage
        workType: string;
        quality: 'excellent' | 'good' | 'acceptable' | 'poor';
        issues: string[];
    };

    // Quality analysis
    qualityIssues: QualityIssue[];

    // Generated description
    generatedCaption?: string;
    generatedDescription?: string;

    // Analysis mode (absent = 'construction' for backward compat)
    analysisMode?: AnalysisMode;

    // Document mode — extracted text
    extractedText?: string;

    // Receipt mode — structured receipt data
    receiptData?: ReceiptData;

    // Raw AI response
    rawResponse?: string;
}

export interface SafetyConcern {
    severity: 'low' | 'medium' | 'high' | 'critical';
    type: string;
    description: string;
    recommendation: string;
    location?: string;
}

export interface QualityIssue {
    severity: 'minor' | 'moderate' | 'major';
    type: string;
    description: string;
    recommendation: string;
}

export interface PhotoFilter {
    projectId?: string;
    taskId?: string;
    category?: PhotoCategory | PhotoCategory[];
    status?: PhotoStatus | PhotoStatus[];
    uploadedBy?: string;
    dateFrom?: Date;
    dateTo?: Date;
    hasSafetyConcerns?: boolean;
    hasQualityIssues?: boolean;
    tags?: string[];
}

export interface PhotoSummary {
    projectId: string;
    total: number;
    byCategory: Record<PhotoCategory, number>;
    byStatus: Record<PhotoStatus, number>;
    withSafetyConcerns: number;
    withQualityIssues: number;
    recentPhotos: number; // Last 7 days
    aiAnalyzed: number;
    pendingAnalysis: number;
}

// ============================================================================
// Photo CRUD Operations
// ============================================================================

/**
 * Create a new photo entry
 */
export async function createPhoto(data: {
    projectId: string;
    taskId?: string;
    fileName: string;
    filePath: string;
    fileSize: number;
    mimeType: string;
    category: PhotoCategory;
    caption?: string;
    description?: string;
    tags?: string[];
    location?: SitePhoto['location'];
    capturedAt?: Date;
    uploadedBy: string;
}): Promise<SitePhoto> {
    const photo: SitePhoto = {
        id: crypto.randomUUID(),
        projectId: data.projectId,
        taskId: data.taskId,
        fileName: data.fileName,
        filePath: data.filePath,
        fileSize: data.fileSize,
        mimeType: data.mimeType,
        category: data.category,
        status: 'pending',
        caption: data.caption,
        description: data.description,
        tags: data.tags || [],
        location: data.location,
        capturedAt: data.capturedAt || new Date(),
        uploadedAt: new Date(),
        uploadedBy: data.uploadedBy,
        updatedAt: new Date(),
    };

    // Store in localStorage (would be database in production)
    const photos = await getStoredPhotos();
    photos.push(photo);
    await storePhotos(photos);

    return photo;
}

/**
 * List photos with optional filtering
 */
export async function listPhotos(filter?: PhotoFilter): Promise<SitePhoto[]> {
    let photos = await getStoredPhotos();

    if (filter) {
        if (filter.projectId) {
            photos = photos.filter(p => p.projectId === filter.projectId);
        }
        if (filter.taskId) {
            photos = photos.filter(p => p.taskId === filter.taskId);
        }
        if (filter.category) {
            const categories = Array.isArray(filter.category) ? filter.category : [filter.category];
            photos = photos.filter(p => categories.includes(p.category));
        }
        if (filter.status) {
            const statuses = Array.isArray(filter.status) ? filter.status : [filter.status];
            photos = photos.filter(p => statuses.includes(p.status));
        }
        if (filter.uploadedBy) {
            photos = photos.filter(p => p.uploadedBy === filter.uploadedBy);
        }
        if (filter.dateFrom) {
            photos = photos.filter(p => new Date(p.capturedAt) >= filter.dateFrom!);
        }
        if (filter.dateTo) {
            photos = photos.filter(p => new Date(p.capturedAt) <= filter.dateTo!);
        }
        if (filter.hasSafetyConcerns) {
            photos = photos.filter(p =>
                p.aiAnalysis && p.aiAnalysis.safetyConcerns.length > 0
            );
        }
        if (filter.hasQualityIssues) {
            photos = photos.filter(p =>
                p.aiAnalysis && p.aiAnalysis.qualityIssues.length > 0
            );
        }
        if (filter.tags && filter.tags.length > 0) {
            photos = photos.filter(p =>
                filter.tags!.some(tag => p.tags.includes(tag))
            );
        }
    }

    // Sort by captured date, newest first
    return photos.sort((a, b) =>
        new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime()
    );
}

/**
 * Get a single photo by ID
 */
export async function getPhoto(id: string): Promise<SitePhoto | null> {
    const photos = await getStoredPhotos();
    return photos.find(p => p.id === id) || null;
}

/**
 * Update a photo
 */
export async function updatePhoto(id: string, data: Partial<SitePhoto>): Promise<SitePhoto> {
    const photos = await getStoredPhotos();
    const index = photos.findIndex(p => p.id === id);

    if (index === -1) {
        throw new Error(`Photo not found: ${id}`);
    }

    photos[index] = {
        ...photos[index],
        ...data,
        updatedAt: new Date()
    };
    await storePhotos(photos);

    return photos[index];
}

/**
 * Delete a photo
 */
export async function deletePhoto(id: string): Promise<void> {
    const photos = await getStoredPhotos();
    const filtered = photos.filter(p => p.id !== id);
    await storePhotos(filtered);
}

// ============================================================================
// AI Analysis
// ============================================================================

/**
 * Analyze a photo using AI vision model
 */
/**
 * Mode-aware vision analysis.
 *
 * In cloud mode with an image-capable provider (Gemini / OpenRouter), uses the
 * cloud model's NATIVE vision — far better for safety scenes, defects, documents,
 * and receipts. Otherwise (local mode, hybrid-without-image-cloud, OpenAI-compatible,
 * Ollama Cloud, or any cloud failure) falls back to local qwen3-vl.
 *
 * No longer hard-fails when Ollama is down — a cloud-only user can analyze photos
 * without running Ollama at all. Only throws if NEITHER path is available.
 */
export interface PhotoAnalysisOptions {
  /**
   * `interactive` only from the Photo Documentation UI, where the global cloud
   * consent host can render the prompt. A headless caller (an agent/tool path)
   * must either reuse a live turn authorization or stays on the local model.
   */
  surface?: 'interactive' | 'headless';
  signal?: AbortSignal;
  /** A live cloud authorization from an enclosing turn, reused as-is. */
  authorization?: TurnCloudAuthorization | null;
  projectName?: string;
}

/** Exported for the P1-02 cloud-egress regression; callers use `analyzePhoto`. */
export async function runVisionAnalysis(
    base64: string,
    prompt: string,
    photo: { id: string; projectId: string },
    options: PhotoAnalysisOptions = {}
): Promise<{ response: string; model: string }> {
    const { aiProvider, cloudProvider } = useAiSettingsStore.getState() as {
        aiProvider: string;
        cloudProvider: string;
    };
    let cloudConfigured = false;
    try { cloudConfigured = getCloudService().isConfigured(); } catch { cloudConfigured = false; }
    const useCloud = providerUsesCloud(aiProvider) && cloudConfigured;
    const cloudSupportsImages = cloudProvider === 'gemini' || cloudProvider === 'openrouter';

    let cloudError: string | null = null;

    // ── Cloud-native vision (preferred in cloud mode) ──
    //
    // P1-02: an `aiProvider`/`cloudProvider` selection is NOT consent. The image
    // bytes leave the machine only when the existing cloud-consent authority
    // grants this exact operation (feature `photo_analysis`, this photo, this
    // project, this provider/model/endpoint set). A refusal sends nothing and
    // the local qwen3-vl model reads the image instead.
    if (useCloud && cloudSupportsImages) {
        const dataUrl = `data:image/jpeg;base64,${base64}`;
        try {
            const gate = await authorizeFeatureCloudDispatch({
                feature: 'photo_analysis',
                subjectId: photo.id,
                projectId: photo.projectId,
                projectName: options.projectName,
                surface: options.surface ?? 'headless',
                content: prompt,
                payload: [{ role: 'user', content: prompt }],
                imageDataUrls: [dataUrl],
                signal: options.signal,
                authorization: options.authorization,
            });
            if (!gate.allowed) {
                cloudError = gate.notice;
                appLog('[PhotoDoc]', 'Cloud vision was not authorized; using local qwen3-vl', {
                    outcome: gate.outcome,
                });
            } else {
                const svc = featureCloudService(gate);
                const res = await svc.chat(prompt, undefined, { images: [dataUrl], maxTokens: 2048 });
                const text = res?.response?.trim();
                if (text) {
                    const modelName = (() => { try { return svc.getModel(); } catch { return cloudProvider; } })();
                    return { response: text, model: modelName };
                }
                cloudError = 'cloud vision returned empty';
            }
        } catch (e) {
            cloudError = String(e);
            console.warn('[PhotoDoc] Cloud vision failed — falling back to local qwen3-vl:', cloudError);
        }
    }

    // ── Local / fallback vision (qwen3-vl via Ollama) ──
    try {
        const text = await ollamaService.analyzeImage(base64, prompt, MODELS.vision);
        return { response: text, model: MODELS.vision };
    } catch (localErr) {
        const detail = cloudError
            ? `Cloud vision failed (${cloudError}) and local vision failed (${String(localErr)}).`
            : `Local vision (Ollama qwen3-vl) is unavailable: ${String(localErr)}. Start Ollama, or switch to Gemini/OpenRouter cloud mode.`;
        throw new Error(`Photo analysis unavailable. ${detail}`);
    }
}

export async function analyzePhoto(
    photoId: string,
    mode: AnalysisMode = 'construction',
    options: PhotoAnalysisOptions = {}
): Promise<PhotoAnalysis> {
    const photo = await getPhoto(photoId);
    if (!photo) {
        throw new Error(`Photo not found: ${photoId}`);
    }

    try {
        // Document mode gets higher resolution for text readability
        const maxDimension = mode === 'document' ? 1280 : 1024;
        const imageBase64 = await readImageAsBase64(photo.filePath, maxDimension);

        // Mode-specific prompt
        const prompt = createModePrompt(mode, photo.category);

        // Mode-aware vision (cloud-native when available, else local qwen3-vl)
        const { response, model } = await runVisionAnalysis(imageBase64, prompt, photo, options);

        // Dispatch to mode-specific parser
        let analysis: PhotoAnalysis;
        switch (mode) {
            case 'general':
                analysis = parseGeneralResponse(response, model);
                break;
            case 'document':
                analysis = parseDocumentResponse(response, model);
                break;
            case 'receipt':
                analysis = parseReceiptResponse(response, model);
                break;
            case 'construction':
            default:
                analysis = parseAnalysisResponse(response, model);
                analysis.analysisMode = 'construction';
                break;
        }

        // Update the photo with analysis
        await updatePhoto(photoId, { aiAnalysis: analysis });

        return analysis;
    } catch (error) {
        console.error('Error analyzing photo:', error);
        throw error;
    }
}

/**
 * Analyze multiple photos in batch
 */
export async function analyzePhotos(
    photoIds: string[],
    mode: AnalysisMode = 'construction'
): Promise<Map<string, PhotoAnalysis>> {
    const results = new Map<string, PhotoAnalysis>();

    for (const id of photoIds) {
        try {
            const analysis = await analyzePhoto(id, mode);
            results.set(id, analysis);
        } catch (error) {
            console.error(`Failed to analyze photo ${id}:`, error);
        }
    }

    return results;
}

/**
 * Create analysis prompt based on photo category
 */
function createAnalysisPrompt(category: PhotoCategory): string {
    const basePrompt = `Analyze this construction site photo. Provide a detailed analysis including:

1. DETECTED ELEMENTS: List all visible construction elements, materials, and equipment.
2. ACTIVITIES: What work activities are visible or in progress?
3. SAFETY ASSESSMENT: Identify any safety concerns, PPE usage, or hazards.
4. QUALITY ASSESSMENT: Note any quality issues or workmanship concerns.
5. PROGRESS: Estimate the completion percentage of visible work.
6. CAPTION: Write a brief, professional caption for this photo.`;

    const categoryPrompts: Record<PhotoCategory, string> = {
        progress: `\n\nFocus on: Work progress, completed tasks, and construction sequence.`,
        safety: `\n\nFocus on: Safety compliance, PPE usage, potential hazards, and safety equipment.`,
        quality: `\n\nFocus on: Workmanship quality, compliance with standards, and any defects.`,
        issue: `\n\nFocus on: Identifying the issue, its severity, and potential causes.`,
        inspection: `\n\nFocus on: Compliance with specifications, code requirements, and inspection readiness.`,
        material: `\n\nFocus on: Material identification, quantity, condition, and storage compliance.`,
        equipment: `\n\nFocus on: Equipment type, condition, safety features, and proper usage.`,
        'site-condition': `\n\nFocus on: Site layout, access, environmental conditions, and site organization.`,
        other: ``,
    };

    return basePrompt + (categoryPrompts[category] || '');
}

/**
 * Parse AI response into structured analysis
 */
function parseAnalysisResponse(response: string, model: string): PhotoAnalysis {
    const analysis: PhotoAnalysis = {
        analyzedAt: new Date(),
        model,
        detectedElements: [],
        detectedActivities: [],
        detectedEquipment: [],
        detectedMaterials: [],
        safetyConcerns: [],
        ppeDetected: [],
        hazardDetected: [],
        qualityIssues: [],
        rawResponse: response,
    };

    // Extract detected elements
    const elementsMatch = response.match(/DETECTED ELEMENTS?:?\s*([\s\S]*?)(?=ACTIVITIES|ACTIVITY|$)/i);
    if (elementsMatch) {
        analysis.detectedElements = extractList(elementsMatch[1]);
    }

    // Extract activities
    const activitiesMatch = response.match(/ACTIVIT(?:Y|IES):?\s*([\s\S]*?)(?=SAFETY|PROGRESS|QUALITY|CAPTION|$)/i);
    if (activitiesMatch) {
        analysis.detectedActivities = extractList(activitiesMatch[1]);
    }

    // Extract safety concerns
    const safetyMatch = response.match(/SAFETY(?:\s+ASSESSMENT)?:?\s*([\s\S]*?)(?=QUALITY|PROGRESS|CAPTION|$)/i);
    if (safetyMatch) {
        const safetyText = safetyMatch[1];

        // Look for PPE mentions
        const ppeItems = ['hard hat', 'helmet', 'safety vest', 'gloves', 'safety glasses', 'boots', 'harness'];
        for (const ppe of ppeItems) {
            if (safetyText.toLowerCase().includes(ppe)) {
                analysis.ppeDetected.push(ppe);
            }
        }

        // Look for hazard mentions
        const hazardKeywords = ['hazard', 'danger', 'risk', 'unsafe', 'violation'];
        if (hazardKeywords.some(kw => safetyText.toLowerCase().includes(kw))) {
            analysis.hazardDetected.push('Potential hazard detected');
            analysis.safetyConcerns.push({
                severity: 'medium',
                type: 'General',
                description: safetyText.trim().substring(0, 200),
                recommendation: 'Review safety protocols and address identified concerns.',
            });
        }
    }

    // Extract quality issues
    const qualityMatch = response.match(/QUALITY(?:\s+ASSESSMENT)?:?\s*([\s\S]*?)(?=PROGRESS|CAPTION|$)/i);
    if (qualityMatch) {
        const qualityText = qualityMatch[1];
        if (qualityText.toLowerCase().includes('issue') || qualityText.toLowerCase().includes('defect')) {
            analysis.qualityIssues.push({
                severity: 'moderate',
                type: 'General',
                description: qualityText.trim().substring(0, 200),
                recommendation: 'Review and address quality concerns.',
            });
        }
    }

    // Extract progress
    const progressMatch = response.match(/PROGRESS:?\s*([\s\S]*?)(?=CAPTION|$)/i);
    if (progressMatch) {
        const progressText = progressMatch[1];
        const percentMatch = progressText.match(/(\d+)%/);

        analysis.progressAssessment = {
            estimatedCompletion: percentMatch ? parseInt(percentMatch[1]) : 50,
            workType: analysis.detectedActivities[0] || 'Construction work',
            quality: 'good',
            issues: [],
        };
    }

    // Extract caption
    const captionMatch = response.match(/CAPTION:?\s*([\s\S]*?)$/i);
    if (captionMatch) {
        analysis.generatedCaption = captionMatch[1].trim().substring(0, 200);
    }

    return analysis;
}

/**
 * Extract list items from text
 */
function extractList(text: string): string[] {
    const items: string[] = [];

    // Match bullet points or numbered items
    const bulletPattern = /[-*]\s*(.+)/g;
    const numberedPattern = /\d+[.)]\s*(.+)/g;

    let match;
    while ((match = bulletPattern.exec(text)) !== null) {
        items.push(match[1].trim());
    }
    while ((match = numberedPattern.exec(text)) !== null) {
        items.push(match[1].trim());
    }

    // If no list format found, split by commas or newlines
    if (items.length === 0) {
        const parts = text.split(/[,\n]/).map(s => s.trim()).filter(s => s.length > 0);
        items.push(...parts.slice(0, 5));
    }

    return items;
}

// ============================================================================
// Analysis Mode Prompts & Parsers
// ============================================================================

/**
 * Create prompt for a specific analysis mode.
 * Construction mode delegates to the existing category-aware prompt.
 */
function createModePrompt(mode: AnalysisMode, category?: PhotoCategory): string {
    switch (mode) {
        case 'construction':
            return createAnalysisPrompt(category || 'other');

        case 'general':
            return `Describe this image in detail. What do you see?

Include: objects, people, environment, colors, text, and any notable details.
Be thorough but concise. Do not invent things that are not visible.

At the end, write a one-sentence CAPTION suitable for a photo archive.`;

        case 'document':
            return `Extract ALL text visible in this image.
Preserve the original layout and formatting as closely as possible.
Include headers, body text, handwritten notes, labels, numbers, and any other readable content.
If text is partially obscured or unclear, indicate with [unclear].

At the end, write a brief CAPTION describing the document type (e.g., "Meeting notes from whiteboard", "Printed invoice").`;

        case 'receipt':
            return `This is a receipt or invoice. Extract the following structured data:

VENDOR: (business or store name)
DATE: (transaction date in YYYY-MM-DD format if possible)
TOTAL: (total amount including currency symbol)
TAX: (tax amount if visible, otherwise "N/A")
PAYMENT: (payment method if visible, otherwise "N/A")

LINE ITEMS:
- (item description) | (quantity or "1") | (amount)
- ...

List every line item visible on the receipt. Use the exact numbers shown.

CAPTION: (one-sentence description, e.g., "Hardware store receipt for building materials")`;
    }
}

/** Empty analysis skeleton shared by non-construction parsers */
function emptyAnalysis(model: string, mode: AnalysisMode, response: string): PhotoAnalysis {
    return {
        analyzedAt: new Date(),
        model,
        analysisMode: mode,
        detectedElements: [],
        detectedActivities: [],
        detectedEquipment: [],
        detectedMaterials: [],
        safetyConcerns: [],
        ppeDetected: [],
        hazardDetected: [],
        qualityIssues: [],
        rawResponse: response,
    };
}

function parseGeneralResponse(response: string, model: string): PhotoAnalysis {
    const captionMatch = response.match(/CAPTION:?\s*([\s\S]*?)$/i);
    const description = captionMatch
        ? response.substring(0, captionMatch.index).trim()
        : response.trim();

    return {
        ...emptyAnalysis(model, 'general', response),
        generatedDescription: description,
        generatedCaption: captionMatch?.[1]?.trim().substring(0, 300) || undefined,
    };
}

function parseDocumentResponse(response: string, model: string): PhotoAnalysis {
    const captionMatch = response.match(/CAPTION:?\s*([\s\S]*?)$/i);
    const extractedText = captionMatch
        ? response.substring(0, captionMatch.index).trim()
        : response.trim();

    return {
        ...emptyAnalysis(model, 'document', response),
        extractedText,
        generatedCaption: captionMatch?.[1]?.trim().substring(0, 300) || undefined,
    };
}

function parseReceiptResponse(response: string, model: string): PhotoAnalysis {
    // Use non-greedy capture that stops at the next known field label or newline
    const matchField = (label: string) => {
        const re = new RegExp(`${label}:?\\s*(.+?)(?=\\n|\\s+(?:VENDOR|DATE|TOTAL|TAX|PAYMENT|CAPTION|LINE ITEMS):| *$)`, 'i');
        return response.match(re)?.[1]?.trim();
    };
    const vendor = matchField('VENDOR');
    const date = matchField('DATE');
    const total = matchField('TOTAL');
    const tax = matchField('TAX');
    const payment = matchField('PAYMENT');
    const caption = matchField('CAPTION');

    // Parse line items
    const lineItemsMatch = response.match(/LINE ITEMS:?\s*([\s\S]*?)(?=CAPTION|$)/i);
    const lineItems: ReceiptData['lineItems'] = [];
    if (lineItemsMatch) {
        const lines = lineItemsMatch[1].split('\n').filter(l => l.trim().startsWith('-'));
        for (const line of lines) {
            const parts = line.replace(/^-\s*/, '').split('|').map(s => s.trim());
            if (parts[0]) {
                lineItems.push({
                    description: parts[0],
                    quantity: parts[1] || undefined,
                    amount: parts[2] || undefined,
                });
            }
        }
    }

    return {
        ...emptyAnalysis(model, 'receipt', response),
        receiptData: {
            vendor,
            date,
            total,
            lineItems,
            taxAmount: tax !== 'N/A' ? tax : undefined,
            paymentMethod: payment !== 'N/A' ? payment : undefined,
        },
        generatedCaption: caption?.substring(0, 300),
    };
}

/**
 * Read image file as base64
 */
export async function getImageDataUrl(filePath: string): Promise<string> {
    try {
        // Use Tauri's fs_read command to read the file
        const result = await invoke<number[]>('fs_read', { path: filePath });

        // Convert Uint8Array to base64 without spreading (avoids stack overflow)
        const bytes = new Uint8Array(result);
        let binary = '';
        const chunkSize = 8192;
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode.apply(null, Array.from(bytes.slice(i, i + chunkSize)));
        }
        const base64 = btoa(binary);

        // Determine mime type from file path extension
        const ext = filePath.split('.').pop()?.toLowerCase() || 'jpg';
        const mimeType = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
        return `data:${mimeType};base64,${base64}`;
    } catch (error) {
        console.error('Error reading image file (data URL):', error);
        throw new Error(`Failed to read image: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/**
 * Save photo file to app storage
 */
export async function savePhotoFile(projectId: string, fileName: string, base64Data: string): Promise<string> {
    try {
        // Decode base64 to bytes
        const binaryString = atob(base64Data);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }

        // Construct path in app data directory
        const path = `photos/${projectId}/${fileName}`;

        // Use fs_write to save the file
        await invoke('fs_write', { path, data: Array.from(bytes) });

        console.log('[savePhotoFile] Saved photo to:', path);
        return path;
    } catch (error) {
        console.error('Error saving photo file:', error);
        throw error;
    }
}

/**
 * Read an image file and return as base64, resized for vision model efficiency.
 * qwen3-vl on CPU takes ~9 min for full-res images but <1 min for 512px.
 * Ollama's qwen3vl processor requires images ≥32px on each dimension.
 */
async function readImageAsBase64(filePath: string, maxDimension: number = 1024): Promise<string> {
    const MAX_DIMENSION = maxDimension; // 1024 default; 1280 for document mode
    const MIN_DIMENSION = 64;  // Safety margin above qwen3vl's 32px minimum

    try {
        // Use Tauri's fs_read command to read the file
        const result = await invoke<number[]>('fs_read', { path: filePath });

        // Convert byte array to Uint8Array for Blob creation
        const uint8 = new Uint8Array(result);
        const blob = new Blob([uint8]);
        const objectUrl = URL.createObjectURL(blob);

        try {
            // Load image to get dimensions and resize
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = () => reject(new Error('Failed to decode image'));
                el.src = objectUrl;
            });

            // Calculate resize dimensions (maintain aspect ratio)
            let { width, height } = img;
            if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
                const scale = MAX_DIMENSION / Math.max(width, height);
                width = Math.max(MIN_DIMENSION, Math.round(width * scale));
                height = Math.max(MIN_DIMENSION, Math.round(height * scale));
            }
            // Ensure minimum dimensions for qwen3vl
            width = Math.max(MIN_DIMENSION, width);
            height = Math.max(MIN_DIMENSION, height);

            // Resize via canvas
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas 2D context unavailable');
            ctx.drawImage(img, 0, 0, width, height);

            // Export as JPEG (much smaller than PNG for photos)
            const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
            const base64 = dataUrl.split(',')[1]; // Strip data:image/jpeg;base64, prefix
            console.log(`[PhotoDoc] Resized image ${img.naturalWidth}x${img.naturalHeight} → ${width}x${height} (${Math.round(base64.length / 1024)}KB base64)`);
            return base64;
        } finally {
            URL.revokeObjectURL(objectUrl);
        }
    } catch (error) {
        console.error('Error reading/resizing image:', error);
        throw new Error(`Failed to read image: ${error instanceof Error ? error.message : String(error)}`);
    }
}

// ============================================================================
// Photo Summary & Analytics
// ============================================================================

/**
 * Get photo summary for a project
 */
export async function getPhotoSummary(projectId: string): Promise<PhotoSummary> {
    const photos = await listPhotos({ projectId });
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const byCategory: Record<PhotoCategory, number> = {
        progress: 0,
        safety: 0,
        quality: 0,
        issue: 0,
        inspection: 0,
        material: 0,
        equipment: 0,
        'site-condition': 0,
        other: 0,
    };

    const byStatus: Record<PhotoStatus, number> = {
        pending: 0,
        reviewed: 0,
        approved: 0,
        flagged: 0,
        archived: 0,
    };

    let withSafetyConcerns = 0;
    let withQualityIssues = 0;
    let recentPhotos = 0;
    let aiAnalyzed = 0;
    let pendingAnalysis = 0;

    for (const photo of photos) {
        byCategory[photo.category]++;
        byStatus[photo.status]++;

        if (photo.aiAnalysis) {
            aiAnalyzed++;
            if (photo.aiAnalysis.safetyConcerns.length > 0) {
                withSafetyConcerns++;
            }
            if (photo.aiAnalysis.qualityIssues.length > 0) {
                withQualityIssues++;
            }
        } else {
            pendingAnalysis++;
        }

        if (new Date(photo.capturedAt) >= sevenDaysAgo) {
            recentPhotos++;
        }
    }

    return {
        projectId,
        total: photos.length,
        byCategory,
        byStatus,
        withSafetyConcerns,
        withQualityIssues,
        recentPhotos,
        aiAnalyzed,
        pendingAnalysis,
    };
}

/**
 * Get photos with safety concerns
 */
export async function getPhotosWithSafetyConcerns(projectId?: string): Promise<SitePhoto[]> {
    return listPhotos({ projectId, hasSafetyConcerns: true });
}

/**
 * Get photos with quality issues
 */
export async function getPhotosWithQualityIssues(projectId?: string): Promise<SitePhoto[]> {
    return listPhotos({ projectId, hasQualityIssues: true });
}

// ============================================================================
// Local Storage Helpers (Fallback)
// ============================================================================

const PHOTO_STORAGE_KEY = 'gunnars_notebook_photos';

/**
 * Photo RECORDS live in SQLite (`site_photos`, schema v27); localStorage is now
 * only a cache and a migration source.
 *
 * They used to live in localStorage alone, which put them outside the database
 * — and therefore outside the backup. A user could export a "full backup", lose
 * the machine, restore, and find every safety concern and quality issue Atlas
 * had ever recorded against a site photo simply gone, with the images still
 * sitting on disk and nothing to say what they were. It also made them
 * invisible to everything outside the renderer.
 *
 * The read path prefers SQLite, falls back to localStorage, and migrates
 * whatever localStorage still holds on first use. The write path writes both,
 * so a downgrade to an older build does not strand the records.
 */

/** Dates survive JSON as strings; the service works in Date objects. */
function hydratePhoto(photo: any): SitePhoto {
    return {
        ...photo,
        capturedAt: new Date(photo.capturedAt),
        uploadedAt: new Date(photo.uploadedAt),
        reviewedAt: photo.reviewedAt ? new Date(photo.reviewedAt) : undefined,
        updatedAt: new Date(photo.updatedAt),
        aiAnalysis: photo.aiAnalysis
            ? { ...photo.aiAnalysis, analyzedAt: new Date(photo.aiAnalysis.analyzedAt) }
            : undefined,
    };
}

function readLocalStoragePhotos(): SitePhoto[] {
    try {
        const stored = localStorage.getItem(PHOTO_STORAGE_KEY);
        if (stored) return JSON.parse(stored).map(hydratePhoto);
    } catch (error) {
        appError('[Photos]', 'Could not read the localStorage cache', { error: String(error) });
    }
    return [];
}

/** Has this session already folded any legacy localStorage rows into SQLite? */
let migratedFromLocalStorage = false;

async function getStoredPhotos(): Promise<SitePhoto[]> {
    try {
        const rows = (await tauriAdapter.invoke<any[]>('sitePhoto:list', undefined)) ?? [];

        // One-time lift of anything still only in localStorage. Done once per
        // session and only when the local cache holds ids the database does not,
        // so it cannot resurrect a photo the user deleted on another build.
        if (!migratedFromLocalStorage) {
            migratedFromLocalStorage = true;
            const local = readLocalStoragePhotos();
            const known = new Set(rows.map((r: any) => r.id));
            const missing = local.filter((p) => !known.has(p.id));
            if (missing.length > 0) {
                const merged = [...rows.map(hydratePhoto), ...missing];
                await storePhotos(merged);
                appLog('[Photos]', 'Migrated photo records out of localStorage', {
                    migrated: missing.length,
                });
                return merged;
            }
        }

        return rows.map(hydratePhoto);
    } catch (error) {
        // The backend is the source of truth, but losing the panel entirely
        // because one IPC call failed is worse than showing the cache.
        appError('[Photos]', 'Could not read photos from the database — using the cache', {
            error: String(error),
        });
        return readLocalStoragePhotos();
    }
}

async function storePhotos(photos: SitePhoto[]): Promise<void> {
    // localStorage first: it cannot fail in a way that loses the write, and it
    // keeps an older build readable.
    try {
        localStorage.setItem(PHOTO_STORAGE_KEY, JSON.stringify(photos));
    } catch (error) {
        appError('[Photos]', 'Could not update the localStorage cache', { error: String(error) });
    }
    try {
        await tauriAdapter.invoke('sitePhoto:sync', { photos });
    } catch (error) {
        appError('[Photos]', 'Could not persist photos to the database', { error: String(error) });
        throw error;
    }
}
// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Get category display text
 */
export function getCategoryText(category: PhotoCategory): string {
    const categoryMap: Record<PhotoCategory, string> = {
        progress: 'Progress',
        safety: 'Safety',
        quality: 'Quality',
        issue: 'Issue',
        inspection: 'Inspection',
        material: 'Material',
        equipment: 'Equipment',
        'site-condition': 'Site Condition',
        other: 'Other',
    };
    return categoryMap[category];
}

/**
 * Get category color class
 */
export function getCategoryColor(category: PhotoCategory): string {
    const colorMap: Record<PhotoCategory, string> = {
        progress: 'bg-blue-100 text-blue-800',
        safety: 'bg-red-100 text-red-800',
        quality: 'bg-purple-100 text-purple-800',
        issue: 'bg-orange-100 text-orange-800',
        inspection: 'bg-green-100 text-green-800',
        material: 'bg-yellow-100 text-yellow-800',
        equipment: 'bg-gray-100 text-gray-800',
        'site-condition': 'bg-teal-100 text-teal-800',
        other: 'bg-gray-100 text-gray-600',
    };
    return colorMap[category];
}

/**
 * Get status display text
 */
export function getStatusText(status: PhotoStatus): string {
    const statusMap: Record<PhotoStatus, string> = {
        pending: 'Pending',
        reviewed: 'Reviewed',
        approved: 'Approved',
        flagged: 'Flagged',
        archived: 'Archived',
    };
    return statusMap[status];
}

/**
 * Get status color class
 */
export function getStatusColor(status: PhotoStatus): string {
    const colorMap: Record<PhotoStatus, string> = {
        pending: 'bg-yellow-100 text-yellow-800',
        reviewed: 'bg-blue-100 text-blue-800',
        approved: 'bg-green-100 text-green-800',
        flagged: 'bg-red-100 text-red-800',
        archived: 'bg-gray-100 text-gray-600',
    };
    return colorMap[status];
}

/**
 * Format file size for display
 */
export function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Check if file is an image
 */
export function isImageFile(mimeType: string): boolean {
    return mimeType.startsWith('image/');
}


