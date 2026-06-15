/**
 * Local CatchUp Handler — Designed for qwen3:4b-instruct on CPU
 *
 * qwen3:4b-instruct upgrade: enhanced multi-item extraction and structured output.
 * Reliable extraction of tasks + events + notes with better context understanding.
 * Optimized for larger context windows and improved reasoning capabilities.
 */

import {
  type CatchUpInput,
  type CatchUpResult,
  type CatchUpItem,
  LOCAL_CATCHUP_POLICY,
  type ICatchUpHandler,
} from './types';

import { MODELS } from '../models';
import { ollamaService } from '../ollamaService';
import { detectLanguage } from './languageDetector';
import { appLog, appWarn, appError } from '../../store/useLogStore';

// Language instruction placed FIRST — model must not underweight it.
const LOCAL_SYSTEM_PROMPT = `LANGUAGE RULE (ABSOLUTE PRIORITY):
The input content is written in {{LANGUAGE}}.
You MUST respond entirely in {{LANGUAGE}}.
Every word of your output — titles, content, all of it — must be in {{LANGUAGE}}.
DO NOT switch to English or any other language under any circumstances.

You are an extraction assistant. Today's date is {{TODAY}}.

Your task is to extract structured items from the content and save them as action blocks.

WHAT TO EXTRACT:
- **Tasks**: action items, to-dos, things someone must do → create_task
- **Events**: meetings, deadlines, scheduled items with a date → create_event
- **Notes**: summaries, decisions, information worth keeping → create_note

RULES:
- Extract ALL relevant items — do not skip anything actionable
- For tasks: include dueDate (YYYY-MM-DD) and priority (low/medium/high/urgent) when clear
- For events: always include startDate (YYYY-MM-DD) and startTime (HH:MM, default 09:00)
- For notes: one summary note capturing key context is enough
- Output ONLY action blocks, nothing else

OUTPUT FORMAT — one block per item, nothing before or after:
\`\`\`action
{"tool": "create_task", "args": {"title": "Task title", "priority": "medium", "dueDate": "YYYY-MM-DD"}, "confidence": 0.9}
\`\`\`
\`\`\`action
{"tool": "create_event", "args": {"title": "Event title", "startDate": "YYYY-MM-DD", "startTime": "HH:MM"}, "confidence": 0.85}
\`\`\`
\`\`\`action
{"tool": "create_note", "args": {"title": "Summary title", "content": "Key context..."}, "confidence": 0.95}
\`\`\`

confidence rules:
- 1.0 = exact quote from source (e.g., "John will send the report by Friday")
- 0.75-0.99 = clearly implied action, date, or decision
- 0.5-0.74 = inferred or ambiguous — needs human review
- < 0.5 = very uncertain — still include, user can decide

Use as many blocks as needed. If there is nothing to extract in a category, skip it.`;

/**
 * Local CatchUp Handler
 */
export class LocalCatchUpHandler implements ICatchUpHandler {
  readonly policy = LOCAL_CATCHUP_POLICY;

  /**
   * Build a system prompt with today's date and detected language injected.
   */
  private buildSystemPrompt(content: string): string {
    const today = new Date().toLocaleDateString('en-GB', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    const lang = detectLanguage(content);
    return LOCAL_SYSTEM_PROMPT.replace(/\{\{TODAY\}\}/g, today).replace(/\{\{LANGUAGE\}\}/g, lang);
  }

  /**
   * Execute CatchUp with strict local limits
   */
  async execute(input: CatchUpInput): Promise<CatchUpResult> {
    const startTime = Date.now();
    const policy = this.policy;

    // 1. Truncate input if too large
    let processedContent = input.content;
    let truncated = false;
    let truncationReason: string | undefined;

    if (input.content.length > policy.maxInputChars) {
      processedContent =
        input.content.substring(0, policy.maxInputChars - 100) +
        '\n\n[... content truncated for local processing. Continue with next batch to process remaining items.]';
      truncated = true;
      truncationReason = `Input exceeded ${policy.maxInputChars} chars, truncated`;
    }

    // 2. Build project context if provided
    let projectContext = '';
    if (input.projectContext?.projectName) {
      projectContext = `\nTarget Project: "${input.projectContext.projectName}"\n`;
    }

    // 3. Vision pre-pass — describe each image with qwen3-vl before building the main prompt
    if (input.attachedImages && input.attachedImages.length > 0) {
      const descriptions: string[] = [];
      for (const img of input.attachedImages) {
        try {
          appLog('[LocalCatchUpHandler]', `Vision pre-pass: ${img.name}`);
          const desc = await ollamaService.analyzeImage(
            img.base64,
            'Describe this image in full detail. Extract all visible text, tables, diagrams, action items, dates, names, and numbers.',
            MODELS.vision
          );
          if (desc?.trim()) {
            descriptions.push(`[IMAGE: ${img.name}]\n${desc.trim()}`);
          }
        } catch (imgErr) {
          appWarn('[LocalCatchUpHandler]', `Vision pre-pass failed for ${img.name}`, { error: String(imgErr) });
        }
      }
      if (descriptions.length > 0) {
        processedContent = `${processedContent}\n\n[ATTACHED IMAGE CONTENTS]\n${descriptions.join('\n\n')}`;
      }
    }

    // 4. Build extraction prompt
    const userPrompt = `${projectContext}
Extract tasks, events, and a summary note from this content:

${processedContent}

Output action blocks only.`;

    // 5. Build system prompt with detected language
    const systemPrompt = this.buildSystemPrompt(processedContent);

    const detectedLang = detectLanguage(processedContent);
    appLog('[LocalCatchUpHandler]', 'Executing', {
      maxInput: policy.maxInputChars,
      maxActions: policy.maxActions,
      extractionMode: policy.extractionMode,
      detectedLang,
    });

    try {
      const response = await ollamaService.executeChatRequest(
        userPrompt,
        systemPrompt,
        input.abortSignal, // Wire the abort signal through
        MODELS.foreground
      );

      const rawContent = response.content || '';
      appLog('[LocalCatchUpHandler]', `Response: ${rawContent.length} chars`, {
        preview: rawContent.substring(0, 300),
      });

      // 5. Parse response into items
      const items = this.parseActionBlocks(rawContent);

      // 6. Check for continuation
      const hasMore =
        rawContent.includes('CONTINUE') ||
        (truncated && input.content.length > policy.maxInputChars);

      const continuationToken = hasMore
        ? btoa(
            JSON.stringify({
              offset: policy.maxInputChars,
              itemsFound: items.length,
            })
          )
        : undefined;

      return {
        mode: 'local',
        items,
        hasMore,
        continuationToken,
        processingTimeMs: Date.now() - startTime,
        truncated,
        truncationReason,
      };
    } catch (error) {
      appError('[LocalCatchUpHandler]', 'executeChatRequest failed', { error: String(error) });
      return {
        mode: 'local',
        items: [],
        hasMore: false,
        processingTimeMs: Date.now() - startTime,
        truncated: false,
      };
    }
  }

  /**
   * Continue to next batch (local mode)
   */
  async continue(token: string, input: CatchUpInput): Promise<CatchUpResult> {
    try {
      const state = JSON.parse(atob(token));
      const offset = state.offset || 0;

      const nextChunk = input.content.substring(offset, offset + this.policy.maxInputChars);
      if (!nextChunk) {
        return { mode: 'local', items: [], hasMore: false, processingTimeMs: 0, truncated: false };
      }

      return this.execute({
        ...input,
        content: `[CONTINUING FROM PREVIOUS BATCH - items ${state.itemsFound + 1} onwards]\n\n${nextChunk}`,
      });
    } catch (error) {
      console.error('[LocalCatchUpHandler] Continue error:', error);
      return { mode: 'local', items: [], hasMore: false, processingTimeMs: 0, truncated: false };
    }
  }

  // ── Parsing ────────────────────────────────────────────────────────────────

  /**
   * Map a parsed JSON action object to a CatchUpItem.
   * Returns null if the tool name is unrecognised.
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
        priority: args.priority || 'medium',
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
        content: args.content || '',
        confidence,
      };
    }
    return null;
  }

  /**
   * Parse action blocks from model response.
   *
   * Strategy 1 — Fence extraction (primary):
   *   Matches everything between ` ```action … ``` ` using a non-greedy
   *   dotall capture. Because the regex captures the full block in one group,
   *   nested braces inside JSON string values cannot cause early termination.
   *
   * Strategy 2 — Balanced-brace JSON walk (fallback):
   *   When no fences are present, walks the raw string character-by-character
   *   tracking depth. Correctly handles nested objects and quoted strings
   *   containing `}` characters.
   */
  private parseActionBlocks(content: string): CatchUpItem[] {
    const items: CatchUpItem[] = [];

    appLog('[LocalCatchUpHandler]', `Parsing response (${content.length} chars)`);

    // ── Strategy 1: Fence extraction ─────────────────────────────────────
    const fenceRegex = /```(?:action|ac)\s*\n?([\s\S]*?)```/g;
    let fenceMatch: RegExpExecArray | null;

    while ((fenceMatch = fenceRegex.exec(content)) !== null) {
      const rawBlock = fenceMatch[1].trim();
      if (!rawBlock) continue;

      // Try direct parse first
      try {
        const item = this.mapParsedItem(JSON.parse(rawBlock));
        if (item) {
          items.push(item);
          continue;
        }
      } catch {
        /* fall through to brace-walk */
      }

      // Block may have minor whitespace/formatting issues — use brace walker
      const extracted = this.extractFirstJsonObject(rawBlock);
      if (extracted) {
        try {
          const item = this.mapParsedItem(JSON.parse(extracted));
          if (item) items.push(item);
        } catch {
          /* skip */
        }
      }
    }

    // ── Strategy 2: Raw balanced-brace scan ───────────────────────────────
    // Only when no fences were found (model omitted the markdown wrapper).
    if (items.length === 0) {
      appLog('[LocalCatchUpHandler]', 'No fences found; falling back to brace-walk scan');
      const objects = this.extractAllJsonObjects(content);
      for (const raw of objects) {
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (typeof parsed.tool === 'string') {
            const item = this.mapParsedItem(parsed);
            if (item) items.push(item);
          }
        } catch {
          /* skip */
        }
      }
    }

    if (items.length === 0) {
      appWarn('[LocalCatchUpHandler]', 'Zero items parsed from response', {
        responsePreview: content.substring(0, 500),
      });
    } else {
      appLog(
        '[LocalCatchUpHandler]',
        `Parsed ${items.length} item(s)`,
        items.map((i) => `${i.type}:${i.title}`)
      );
    }

    return items.slice(0, this.policy.maxActions);
  }

  /**
   * Walk `text` and return the first complete top-level JSON object string.
   */
  private extractFirstJsonObject(text: string): string | null {
    return this.extractAllJsonObjects(text)[0] ?? null;
  }

  /**
   * Walk `text` character-by-character and extract every balanced top-level
   * JSON object `{ … }`.  Correctly skips braces inside quoted strings and
   * respects backslash-escaped characters.
   */
  private extractAllJsonObjects(text: string): string[] {
    const results: string[] = [];
    let i = 0;

    while (i < text.length) {
      // Scan forward until we hit an opening brace
      if (text[i] !== '{') {
        i++;
        continue;
      }

      let depth = 0;
      let inString = false;
      let escape = false;
      const start = i;
      let found = false;

      for (let j = i; j < text.length; j++) {
        const ch = text[j];

        if (escape) {
          escape = false;
          continue;
        }
        if (ch === '\\' && inString) {
          escape = true;
          continue;
        }
        if (ch === '"') {
          inString = !inString;
          continue;
        }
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

      // Unclosed object — nothing more to find
      if (!found) break;
    }

    return results;
  }
}

export default LocalCatchUpHandler;
