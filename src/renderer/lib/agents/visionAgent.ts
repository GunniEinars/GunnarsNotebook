/**
 * Vision Agent - Processes images using qwen3-vl:4b
 * 
 * Features:
 * - Photo analysis for construction sites
 * - OCR and text extraction from images
 * - Diagram understanding
 * - Safety issue detection from images
 * - Progress documentation analysis
 * 
 * Uses qwen3-vl:4b which replaces both llava and deepseek-ocr
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext, Photo } from '../agentContext';
import { AppEvent } from '../eventBus';
import { ollamaService } from '../ollamaService';
import { MODELS } from '../models';

const VISION_AGENT_CONFIG: AgentConfig = {
    id: 'vision-agent',
    name: 'Vision Agent',
    description: 'Analyzes images using unified model for OCR and visual understanding',
    model: MODELS.vision, // qwen3-vl:4b-instruct for vision tasks
    triggers: ['photo:uploaded', 'document:scanned'],
    priority: 'medium',
    debounce: 500,
    maxConcurrent: 1,  // Vision is resource-intensive
    enabled: true,
};

/**
 * Photo analysis prompt for construction sites
 */
const PHOTO_ANALYSIS_PROMPT = `Analyze this construction/site photo. Look for:

1. **Category**: What type of work/area is shown?
2. **Progress**: What stage of construction?
3. **Issues**: Any visible problems, defects, or concerns?
4. **Safety**: Any safety hazards or PPE concerns?
5. **Equipment**: What tools/equipment are visible?
6. **Materials**: What materials are being used?

Respond with JSON only:
{
  "category": "progress" | "issue" | "safety" | "equipment" | "material" | "inspection" | "other",
  "description": "detailed description of what is shown",
  "progress": {
    "stage": "foundation" | "framing" | "electrical" | "plumbing" | "finishing" | "other",
    "percentComplete": 0-100,
    "notes": "progress notes"
  },
  "issues": ["issue 1", "issue 2"],
  "safetyConcerns": ["concern 1"],
  "equipment": ["equipment 1"],
  "materials": ["material 1"],
  "suggestedTags": ["tag1", "tag2"],
  "ocrText": "any visible text in the image",
  "confidence": 0.0-1.0
}`;

/**
 * OCR prompt for document/scanned images
 */
const OCR_PROMPT = `Extract all text from this image. This appears to be a document or scanned paper.

Respond with JSON only:
{
  "text": "all extracted text",
  "documentType": "invoice" | "receipt" | "contract" | "drawing" | "letter" | "form" | "other",
  "keyFields": {
    "title": "document title if visible",
    "date": "date if visible",
    "parties": ["involved parties"],
    "amounts": ["monetary amounts"],
    "referenceNumbers": ["any reference/ID numbers"]
  },
  "confidence": 0.0-1.0
}`;

/**
 * Safety analysis prompt
 */
const SAFETY_ANALYSIS_PROMPT = `Analyze this construction site photo specifically for safety concerns.

Check for:
- PPE compliance (hard hats, safety vests, goggles, gloves, boots)
- Fall protection (harnesses, guardrails, scaffolding safety)
- Electrical hazards
- Excavation/trench safety
- Fire hazards
- Chemical/hazardous material storage
- Equipment safety
- Housekeeping (clean work area)

Respond with JSON only:
{
  "safe": true/false,
  "ppeCompliance": {
    "hardHats": true/false/null,
    "safetyVests": true/false/null,
    "goggles": true/false/null,
    "gloves": true/false/null,
    "boots": true/false/null
  },
  "hazards": [
    {
      "type": "hazard type",
      "severity": "low" | "medium" | "high" | "critical",
      "location": "where in the image",
      "recommendation": "how to fix"
    }
  ],
  "recommendations": ["general safety recommendations"],
  "confidence": 0.0-1.0
}`;

/**
 * Vision Agent implementation using qwen3-vl:4b
 */
export class VisionAgent extends BaseAgent {
    constructor() {
        super(VISION_AGENT_CONFIG);
    }

    /**
     * Process an event
     */
    async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
        switch (event.type) {
            case 'photo:uploaded':
                return this.analyzePhoto(event.data, context);

            case 'document:scanned':
                return this.extractText(event.data, context);

            default:
                return null;
        }
    }

    /**
     * Analyze a photo for construction insights
     */
    private async analyzePhoto(
        data: { photo?: Photo; projectId?: string; imageBase64?: string },
        _context: AgentContext
    ): Promise<AgentResult | null> {
        const { photo, projectId, imageBase64 } = data;

        if (!photo && !imageBase64) {
            return null;
        }

        try {
            // Use vision model for analysis
            const analysis = await this.callVisionModel<{
                category: string;
                description: string;
                progress?: {
                    stage: string;
                    percentComplete: number;
                    notes: string;
                };
                issues: string[];
                safetyConcerns: string[];
                equipment: string[];
                materials: string[];
                suggestedTags: string[];
                ocrText: string;
                confidence: number;
            }>(PHOTO_ANALYSIS_PROMPT, imageBase64 || photo?.thumbnail_base64);

            if (!analysis) {
                return null;
            }

            // Determine result type and priority based on findings
            const hasSafetyConcerns = analysis.safetyConcerns && analysis.safetyConcerns.length > 0;
            const hasIssues = analysis.issues && analysis.issues.length > 0;

            const messages: string[] = [
                `Category: ${analysis.category}`,
                analysis.description,
            ];

            if (analysis.progress) {
                messages.push(`Progress: ${analysis.progress.stage} (~${analysis.progress.percentComplete}%)`);
            }

            if (hasIssues) {
                messages.push(`Issues: ${analysis.issues.join(', ')}`);
            }

            if (hasSafetyConcerns) {
                messages.push(`⚠️ Safety: ${analysis.safetyConcerns.join(', ')}`);
            }

            if (analysis.ocrText) {
                messages.push(`Text detected: "${analysis.ocrText.substring(0, 100)}..."`);
            }

            return {
                agentId: this.config.id,
                type: hasSafetyConcerns ? 'warning' : 'insight',
                title: hasSafetyConcerns ? 'Safety Concerns Detected' : 'Photo Analyzed',
                message: messages.join('\n'),
                priority: hasSafetyConcerns ? 'high' : 'medium',
                actions: hasSafetyConcerns ? [
                    {
                        label: 'Create Safety Issue',
                        action: 'create_safety_issue',
                        data: { analysis, photoId: photo?.id },
                    },
                ] : [],
                data: {
                    analysis,
                    photoId: photo?.id,
                    projectId,
                },
                timestamp: Date.now(),
                projectId,
                read: false,
            };
        } catch (error) {
            console.error('[VisionAgent] Error analyzing photo:', error);
            return null;
        }
    }

    /**
     * Extract text from a scanned document
     */
    private async extractText(
        data: { imageBase64?: string; projectId?: string },
        _context: AgentContext
    ): Promise<AgentResult | null> {
        const { imageBase64, projectId } = data;

        if (!imageBase64) {
            return null;
        }

        try {
            const result = await this.callVisionModel<{
                text: string;
                documentType: string;
                keyFields: {
                    title?: string;
                    date?: string;
                    parties?: string[];
                    amounts?: string[];
                    referenceNumbers?: string[];
                };
                confidence: number;
            }>(OCR_PROMPT, imageBase64);

            if (!result || !result.text) {
                return null;
            }

            const messages: string[] = [
                `Document Type: ${result.documentType}`,
                `Extracted ${result.text.length} characters`,
            ];

            if (result.keyFields.title) {
                messages.push(`Title: ${result.keyFields.title}`);
            }
            if (result.keyFields.date) {
                messages.push(`Date: ${result.keyFields.date}`);
            }
            if (result.keyFields.referenceNumbers?.length) {
                messages.push(`References: ${result.keyFields.referenceNumbers.join(', ')}`);
            }

            return {
                agentId: this.config.id,
                type: 'info',
                title: 'Document Scanned',
                message: messages.join('\n'),
                priority: 'medium',
                actions: [
                    {
                        label: 'Create Note',
                        action: 'create_note',
                        data: { text: result.text, documentType: result.documentType },
                    },
                ],
                data: {
                    ocrResult: result,
                    projectId,
                },
                timestamp: Date.now(),
                projectId,
                read: false,
            };
        } catch (error) {
            console.error('[VisionAgent] Error extracting text:', error);
            return null;
        }
    }

    /**
     * Call the vision model with an image
     */
    private async callVisionModel<T>(
        prompt: string,
        imageBase64?: string
    ): Promise<T | null> {
        try {
            const messages: { role: 'user'; content: string; images?: string[] }[] = [
                {
                    role: 'user',
                    content: prompt,
                    ...(imageBase64 ? { images: [imageBase64] } : {}),
                },
            ];

            const response = await ollamaService.chat(messages, {
                model: this.config.model,
                stream: false,
            });

            // Try to extract JSON from the response
            const jsonMatch = response.content?.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                return JSON.parse(jsonMatch[0]) as T;
            }

            return null;
        } catch (error) {
            console.error('[VisionAgent] Error calling vision model:', error);
            return null;
        }
    }

    /**
     * Perform safety analysis on a photo
     */
    async analyzeSafety(
        imageBase64: string,
        projectId?: string
    ): Promise<AgentResult | null> {
        try {
            const analysis = await this.callVisionModel<{
                safe: boolean;
                ppeCompliance: Record<string, boolean | null>;
                hazards: Array<{
                    type: string;
                    severity: string;
                    location: string;
                    recommendation: string;
                }>;
                recommendations: string[];
                confidence: number;
            }>(SAFETY_ANALYSIS_PROMPT, imageBase64);

            if (!analysis) {
                return null;
            }

            const criticalHazards = analysis.hazards?.filter(h => h.severity === 'critical') || [];
            const highHazards = analysis.hazards?.filter(h => h.severity === 'high') || [];

            const messages: string[] = [
                analysis.safe ? '✅ No immediate safety concerns detected' : '⚠️ Safety concerns detected',
            ];

            if (criticalHazards.length > 0) {
                messages.push(`🚨 CRITICAL: ${criticalHazards.map(h => h.type).join(', ')}`);
            }
            if (highHazards.length > 0) {
                messages.push(`⚠️ HIGH: ${highHazards.map(h => h.type).join(', ')}`);
            }

            if (analysis.recommendations?.length > 0) {
                messages.push(`Recommendations: ${analysis.recommendations.slice(0, 3).join(', ')}`);
            }

            return {
                agentId: this.config.id,
                type: analysis.safe ? 'info' : 'warning',
                title: 'Safety Analysis',
                message: messages.join('\n'),
                priority: criticalHazards.length > 0 ? 'critical' : highHazards.length > 0 ? 'high' : 'medium',
                actions: !analysis.safe ? [
                    {
                        label: 'Create Safety Report',
                        action: 'create_safety_report',
                        data: { analysis, projectId },
                    },
                ] : [],
                data: { analysis, projectId },
                timestamp: Date.now(),
                projectId,
                read: false,
            };
        } catch (error) {
            console.error('[VisionAgent] Error analyzing safety:', error);
            return null;
        }
    }
}


