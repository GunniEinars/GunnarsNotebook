/**
 * Provider-independent professional FILE intake (2026-11-10).
 *
 * The proposal system learned this lesson on DeepSeek Direct: a provider can
 * ignore `tool_choice: 'required'` and answer with prose. A file request has the
 * same failure shape, measured live: after listing the project's documents the
 * model answered in prose while `create_docx` was available and forced.
 *
 * This accepts ONE explicitly delimited JSON block as an alternative channel into
 * the SAME tool. It executes nothing itself:
 *   • the tool must be one this turn actually requested;
 *   • the arguments must be a plain object;
 *   • the app-resolved project and source documents are the only authority — a
 *     model-supplied project, path, sourcePath or outputPath is refused;
 *   • the tool still runs through the ONE executor, with its grant, envelope,
 *     lifecycle gate, source resolution, verification and read-back.
 *
 * Content IS model-authored here, exactly as it is in a native tool call. The
 * app never invents a title, a table, a measurement or a file.
 */

export interface FileIntakeResult {
  ok: boolean;
  tool?: string;
  args?: Record<string, unknown>;
  code?: string;
  reason?: string;
}

const BLOCK = /```atlas-file-json\s*\n([\s\S]*?)\n```/gi;
const FORBIDDEN_ARG_KEYS = new Set([
  'projectId',
  'project',
  'project_id',
  'sourcePath',
  'source_path',
  'outputPath',
  'output_path',
  'path',
  'filePath',
  'file_path',
]);
const ABSOLUTE_PATH = /(?:^[A-Za-z]:[\\/]|^\\\\|^\/\/)/;
const MAX_INTAKE_CHARS = 512 * 1024;

function hasForbiddenPath(value: unknown): boolean {
  // Explicit stack, not self-recursion: the repository's guard treats any
  // self-call as a potential unbounded loop, and an iterative walk is equally
  // clear here. A depth bound still protects a pathological object.
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.depth > 12) return true;
    if (typeof current.value === 'string') {
      if (ABSOLUTE_PATH.test(current.value.trim()) || current.value.includes('\u0000')) {
        return true;
      }
      continue;
    }
    if (!current.value || typeof current.value !== 'object') continue;
    if (Array.isArray(current.value)) {
      for (const item of current.value) {
        stack.push({ value: item, depth: current.depth + 1 });
      }
      continue;
    }
    for (const [key, child] of Object.entries(current.value as Record<string, unknown>)) {
      if (FORBIDDEN_ARG_KEYS.has(key) && typeof child === 'string' && child.trim()) {
        return true;
      }
      stack.push({ value: child, depth: current.depth + 1 });
    }
  }
  return false;
}

function contentFieldPresent(tool: string, args: Record<string, unknown>): boolean {
  if (tool.startsWith('create_')) {
    if (tool === 'create_docx' || tool === 'create_pdf') {
      return Array.isArray(args.blocks) && args.blocks.length > 0;
    }
    if (tool === 'create_xlsx') {
      return Array.isArray(args.sheets) && args.sheets.length > 0;
    }
    if (tool === 'create_pptx') {
      return Array.isArray(args.slides) && args.slides.length > 0;
    }
    return true;
  }
  if (tool === 'edit_docx' || tool === 'edit_xlsx' || tool === 'edit_image') {
    return Array.isArray(args.ops) || Array.isArray(args.operations);
  }
  if (tool === 'annotate_pdf') {
    return Array.isArray(args.annotations)
      ? args.annotations.length > 0
      : args.x !== undefined && args.y !== undefined && String(args.text ?? '').trim().length > 0;
  }
  return true;
}

/**
 * Parse the ONE `atlas-file-json` block. The whole reply must be that block:
 * prose around it is a refusal, because a file request must not be satisfied by
 * a document-shaped answer.
 */
export function parseFileIntake(text: string, allowedTools: readonly string[]): FileIntakeResult {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, code: 'empty', reason: 'The model returned no file content.' };
  if (raw.length > MAX_INTAKE_CHARS) {
    return { ok: false, code: 'too_large', reason: 'The structured file request is too large.' };
  }
  BLOCK.lastIndex = 0;
  const matches = Array.from(raw.matchAll(BLOCK));
  if (matches.length !== 1) {
    return {
      ok: false,
      code: 'block_required',
      reason: 'The reply did not contain exactly one atlas-file-json block.',
    };
  }
  const match = matches[0];
  const outside = `${raw.slice(0, match.index)}${raw.slice((match.index ?? 0) + match[0].length)}`.trim();
  if (outside) {
    return {
      ok: false,
      code: 'prose_outside',
      reason: 'The reply carried prose outside the file block; a file request cannot be answered in prose.',
    };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    return { ok: false, code: 'invalid_json', reason: 'The file block is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'invalid_shape', reason: 'The file block must be a JSON object.' };
  }
  const tool = String(parsed.tool ?? '').trim();
  if (!tool) return { ok: false, code: 'tool_required', reason: 'The file block does not name a tool.' };
  if (!allowedTools.includes(tool)) {
    return {
      ok: false,
      code: 'tool_not_authorized',
      reason: `The file block names "${tool}", which this request did not authorise.`,
    };
  }
  const args = parsed.args;
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, code: 'args_required', reason: 'The file block needs an args object.' };
  }
  if (hasForbiddenPath(args)) {
    return {
      ok: false,
      code: 'app_owned_authority',
      reason: 'The file block supplied a project or a filesystem path; the app owns both.',
    };
  }
  if (!contentFieldPresent(tool, args as Record<string, unknown>)) {
    return {
      ok: false,
      code: 'content_required',
      reason: 'The file block did not include the content the requested file needs.',
    };
  }
  return { ok: true, tool, args: args as Record<string, unknown> };
}

/** The strict follow-up contract for a provider that answered a file turn in prose. */
export function fileIntakeInstruction(tools: readonly string[]): string {
  const names = tools.map((tool) => `\`${tool}\``).join(', ');
  return (
    `\n\nFILE ACTION CONTRACT — this is a REAL file request and the file has NOT been produced.\n` +
    `Reply with EXACTLY one fenced block and NOTHING else (no prose, no summary, no Markdown around it):\n` +
    '```atlas-file-json\n' +
    `{"tool":"${tools[0] ?? 'create_docx'}","args":{ /* the tool arguments */ }}\n` +
    '```\n' +
    `The tool must be one of: ${names}. Put the complete content in "args": for a Word document, ` +
    '`blocks` (heading/paragraph/bullets/table/image with a project documentId); for Excel, `sheets` ' +
    'with rows and formulas; for PowerPoint, `slides`; for PDF, `blocks`; for an edit, the exact `ops`/' +
    '`operations`. Use source document IDs the project supplied. Do NOT include projectId, project, path, ' +
    'sourcePath or outputPath — the application resolves the project and every file. This is not a plan: ' +
    'it is the file content, and the app will execute it through the same verified file tool.'
  );
}
