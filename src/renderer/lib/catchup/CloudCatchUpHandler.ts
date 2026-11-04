/**
 * Cloud CatchUp Handler — Designed for google/gemini-2.5-flash-lite via OpenRouter
 *
 * Design principles:
 * - Large input (50K chars)
 * - Unlimited actions
 * - Full exhaustive extraction
 * - Rich summaries
 * - Multiple action categories
 */

import {
    type CatchUpInput,
    type CatchUpResult,
    type CatchUpItem,
    CLOUD_CATCHUP_POLICY,
    type ICatchUpHandler,
} from './types';

import {
    authorizeFeatureCloudDispatch,
    featureCloudService,
} from '../featureCloudConsent';
import { ToolCall } from '@/shared/types';
import { detectLanguage } from './languageDetector';
import { appLog, appWarn, appError } from '../../store/useLogStore';
import { formatDate } from '../dateFormat';

// Language instruction is placed FIRST — cloud models respect it, but putting
// it at the top removes any ambiguity about priority.
const CLOUD_SYSTEM_PROMPT_TEMPLATE = `LANGUAGE RULE (ABSOLUTE PRIORITY):
The input content is written in {{LANGUAGE}}.
You MUST respond entirely in {{LANGUAGE}}.
Every task title, event title, note title, and note content must be in {{LANGUAGE}}.
DO NOT switch to English or any other language.

You are a comprehensive data extraction assistant. Extract ALL structured items from catch-up content.

For every action item, task, or to-do: output a create_task block.
For every meeting, deadline, or scheduled date: output a create_event block.
For every decision or significant discussion point: output a create_note block.
Always save the full original content as a single create_note titled "Catch-Up: [date] - [brief preview of first topic]".

Be EXHAUSTIVE — extract ALL items, not just a few.

Use EXACTLY this format — one block per item:
\`\`\`action
{"tool": "create_task", "args": {"title": "...", "priority": "...", "status": "todo", "assignee": "...", "dueDate": "..."}, "confidence": 0.9}
\`\`\`

\`\`\`action
{"tool": "create_event", "args": {"title": "...", "startDate": "YYYY-MM-DD", "attendees": [], "location": "..."}, "confidence": 0.85}
\`\`\`

\`\`\`action
{"tool": "create_note", "args": {"title": "...", "content": "..."}, "confidence": 0.95}
\`\`\`

confidence scoring (always include):
- 1.0 = verbatim from source text
- 0.75–0.99 = clearly implied
- 0.5–0.74 = inferred / ambiguous
- < 0.5 = uncertain but worth surfacing

After all blocks, write a brief summary of what you created — in {{LANGUAGE}}.`;

/**
 * Cloud CatchUp Handler
 */
export class CloudCatchUpHandler implements ICatchUpHandler {
    readonly policy = CLOUD_CATCHUP_POLICY;

    private buildSystemPrompt(content: string): string {
        const lang = detectLanguage(content);
        return CLOUD_SYSTEM_PROMPT_TEMPLATE.replace(/\{\{LANGUAGE\}\}/g, lang);
    }

    /**
     * Execute CatchUp with rich cloud capabilities
     */
    async execute(input: CatchUpInput): Promise<CatchUpResult> {
        const startTime = Date.now();
        const policy = this.policy;

        // Process input
        let processedContent = input.content;
        let truncated = false;
        let truncationReason: string | undefined;

        if (input.content.length > policy.maxInputChars) {
            processedContent = input.content.substring(0, policy.maxInputChars);
            truncated = true;
            truncationReason = `Input exceeded ${policy.maxInputChars} chars`;
        }

        // Attached files
        let attachedContent = '';
        if (input.attachedFiles && input.attachedFiles.length > 0) {
            const files = input.attachedFiles.slice(0, policy.maxAttachedFiles);
            attachedContent = '\n\n[ATTACHED FILES]\n' +
                files.map(f => `[File: ${f.name}]\n${f.content}\n`).join('\n');
        }

        // Project context
        let projectContext = '';
        if (input.projectContext?.projectName) {
            projectContext = `\nTarget Project: "${input.projectContext.projectName}" — create all items under this project.\n`;
        }

        const userPrompt = `${projectContext}
Process this catch-up content and extract ALL items:

1. CREATE TASKS — for every action item, responsibility, to-do, or follow-up
2. CREATE EVENTS — for every meeting, deadline, or scheduled date
3. CREATE NOTES — document all decisions made
4. SAVE FULL CONTENT — as meeting notes titled "Catch-Up: ${input.today || formatDate(Date.now())} - [brief preview]"

Be EXHAUSTIVE — extract ALL items, not just the top few.

[CONTENT]
${processedContent}${attachedContent}
[END CONTENT]`;

        const systemPrompt = this.buildSystemPrompt(processedContent);
        const detectedLang = detectLanguage(processedContent);

        appLog('[CloudCatchUpHandler]', 'Executing', {
            maxInput: policy.maxInputChars,
            maxActions: policy.maxActions,
            extractionMode: policy.extractionMode,
            detectedLang,
        });

        try {
            const imageDataUrls = (input.attachedImages || []).map((img) => img.dataUrl);
            // P1-02: the pasted content and any attached image leave the machine
            // only under the ONE feature gate, bound to this project and the
            // exact provider/model/endpoint set.
            const gate = await authorizeFeatureCloudDispatch({
                feature: 'catch_up',
                subjectId: input.projectContext?.projectId ?? 'catch-up',
                projectId: input.projectContext?.projectId ?? null,
                projectName: input.projectContext?.projectName,
                surface: input.surface ?? 'headless',
                content: userPrompt,
                payload: [{ role: 'user', content: userPrompt }],
                imageDataUrls,
                signal: input.abortSignal,
                authorization: input.authorization,
            });
            if (!gate.allowed) throw new Error(gate.notice);
            const cloudService = featureCloudService(gate);
            const response = await cloudService.chat(
                userPrompt,
                systemPrompt,
                {
                    maxTokens: policy.maxOutputTokens,
                    ...(imageDataUrls.length > 0 && { images: imageDataUrls }),
                }
            );

            appLog('[CloudCatchUpHandler]', `Response: ${response.response?.length ?? 0} chars, ${response.toolCalls?.length ?? 0} tool calls`, {
                preview: response.response?.substring(0, 300),
            });

            // Parse: check tool calls first, fall back to text parsing
            let items = this.parseToolCalls(response.toolCalls);

            if (items.length === 0 && response.response) {
                appLog('[CloudCatchUpHandler]', 'No tool calls; parsing text response');
                items = this.parseActionBlocks(response.response);
            }

            if (items.length === 0) {
                appWarn('[CloudCatchUpHandler]', 'Zero items parsed from response', { responsePreview: response.response?.substring(0, 500) });
            } else {
                appLog('[CloudCatchUpHandler]', `Parsed ${items.length} item(s)`, items.map(i => `${i.type}:${i.title}`));
            }

            const summaryNote = this.extractSummaryNote(response.response || '', input.today);

            return {
                mode: 'cloud',
                items,
                summaryNote,
                hasMore: false,
                processingTimeMs: Date.now() - startTime,
                truncated,
                truncationReason,
            };

        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            appError('[CloudCatchUpHandler]', 'cloud.chat() failed', { error: msg });
            throw new Error(`Cloud AI failed: ${msg}`);
        }
    }

    // ── Parsing ─────────────────────────────────────────────────────────────

    /**
     * Map a parsed JSON action object to a CatchUpItem.
     */
    private mapParsedItem(parsed: unknown): CatchUpItem | null {
        if (!parsed || typeof parsed !== 'object') return null;
        const p = parsed as Record<string, any>;
        const tool: string = p.tool ?? '';
        const args: Record<string, any> = p.args ?? {};

        const confidence = typeof p.confidence === 'number'
            ? Math.min(1, Math.max(0, p.confidence))
            : 1.0;

        if (tool === 'create_task') {
            return {
                type: 'task',
                title: args.title || 'Untitled Task',
                priority: args.priority,
                status: args.status || 'todo',
                assignee: args.assignee,
                date: args.dueDate,
                confidence,
            };
        }
        if (tool === 'create_event') {
            return {
                type: 'event',
                title: args.title || 'Untitled Event',
                date: args.startDate,
                confidence,
            };
        }
        if (tool === 'create_note') {
            return {
                type: 'note',
                title: args.title || 'Untitled Note',
                content: args.content,
                confidence,
            };
        }
        return null;
    }

    /**
     * Parse action blocks from model response.
     *
     * Strategy 1 — Fence extraction (primary):
     *   Matches full ` ```action … ``` ` blocks. The inner capture group uses
     *   dotall so nested braces in JSON string values cannot cause early exit.
     *
     * Strategy 2 — Balanced-brace JSON walk (fallback):
     *   Character-by-character scan; handles nested objects and quoted `}`.
     */
    private parseActionBlocks(content: string): CatchUpItem[] {
        const items: CatchUpItem[] = [];

        // ── Strategy 1: Fence extraction ─────────────────────────────────────
        const fenceRegex = /```(?:action|ac)\s*\n?([\s\S]*?)```/g;
        let fenceMatch: RegExpExecArray | null;

        while ((fenceMatch = fenceRegex.exec(content)) !== null) {
            const rawBlock = fenceMatch[1].trim();
            if (!rawBlock) continue;

            try {
                const item = this.mapParsedItem(JSON.parse(rawBlock));
                if (item) { items.push(item); continue; }
            } catch { /* fall through */ }

            const extracted = this.extractFirstJsonObject(rawBlock);
            if (extracted) {
                try {
                    const item = this.mapParsedItem(JSON.parse(extracted));
                    if (item) items.push(item);
                } catch { /* skip */ }
            }
        }

        // ── Strategy 2: Raw balanced-brace scan ───────────────────────────────
        if (items.length === 0) {
            const objects = this.extractAllJsonObjects(content);
            for (const raw of objects) {
                try {
                    const parsed = JSON.parse(raw) as Record<string, unknown>;
                    if (typeof parsed.tool === 'string') {
                        const item = this.mapParsedItem(parsed);
                        if (item) items.push(item);
                    }
                } catch { /* skip */ }
            }
        }

        return items;
    }

    /**
     * Parse tool calls from OpenRouter response (native function calling).
     */
    private parseToolCalls(toolCalls?: ToolCall[]): CatchUpItem[] {
        if (!toolCalls || toolCalls.length === 0) return [];

        const items: CatchUpItem[] = [];
        for (const tc of toolCalls) {
            const item = this.mapParsedItem({ tool: tc.name, args: tc.args });
            if (item) items.push(item);
        }
        return items;
    }

    /**
     * Extract a summary note from the response text.
     */
    private extractSummaryNote(content: string, _today?: string): { title: string; content: string } | undefined {
        const titleMatch = content.match(/Catch-Up:\s*([^\n]+)/i);
        if (titleMatch) {
            return {
                title: titleMatch[1].trim(),
                content,
            };
        }
        return undefined;
    }

    /**
     * Walk `text` and return the first complete top-level JSON object string.
     */
    private extractFirstJsonObject(text: string): string | null {
        return this.extractAllJsonObjects(text)[0] ?? null;
    }

    /**
     * Walk `text` character-by-character and extract every balanced top-level
     * JSON object `{ … }`. Correctly handles nested objects and quoted strings.
     */
    private extractAllJsonObjects(text: string): string[] {
        const results: string[] = [];
        let i = 0;

        while (i < text.length) {
            if (text[i] !== '{') { i++; continue; }

            let depth = 0;
            let inString = false;
            let escape = false;
            const start = i;
            let found = false;

            for (let j = i; j < text.length; j++) {
                const ch = text[j];

                if (escape) { escape = false; continue; }
                if (ch === '\\' && inString) { escape = true; continue; }
                if (ch === '"') { inString = !inString; continue; }
                if (inString) continue;

                if (ch === '{' || ch === '[') {
                    depth++;
                } else if (ch === '}' || ch === ']') {
                    depth--;
                    if (depth === 0) {
                        results.push(text.slice(start, j + 1));
                        i = j + 1;
                        found = true;
                        break;
                    }
                }
            }

            if (!found) break;
        }

        return results;
    }
}

export default CloudCatchUpHandler;
