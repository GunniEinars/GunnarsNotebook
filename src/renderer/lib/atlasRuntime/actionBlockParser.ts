/**
 * The ONE action-block parser. Production dispatch (`agentController.parseToolCalls`)
 * and the Atlas compatibility verifier (`atlasCapability/probes.parseActionBlocks`)
 * both read a model reply through here, so the verifier can never reject a shape
 * production dispatches.
 *
 * This module was extracted from `AgentController`'s private parsing methods
 * (3.79.22) with the logic moved VERBATIM — the strategies, their order, the
 * bracket repair, the bare-artifact tolerance and the `toolArgsOf` argument
 * recovery are byte-for-byte the production behaviour.
 *
 * 3.79.22 parity contract: the STRUCTURAL parser is identical for both callers.
 * The ONLY thing that differs is the tool-name gate (`isValidToolName`):
 *
 *   • production gates a name with its own `isValidToolName` (the real tool
 *     registry);
 *   • the compatibility verifier gates a name with its OWN explicit allowlist —
 *     the advertised catalogue plus its synthetic `read_probe_fact`, which is
 *     deliberately not a production tool — see `probes.ts`.
 *
 * Every strategy runs for both callers, INCLUDING the loose `name(arg=value)`
 * prose tolerance. Excluding it from the verifier was a false-negative route:
 * production dispatches that shape, so a verifier that could not see it would
 * report a working model as `tool_not_called`. The verifier's explicit allowlist
 * is what stops ordinary prose becoming a dispatch — an arbitrary prose-derived
 * name is not on the list.
 *
 * Pure: no state, no IPC, no logging. The caller owns logging and ids.
 */

import { balanceJsonBrackets, maskForeignNamedFences, parseActionFences } from './actionFence';
import { isBareArtifactDocument } from '../artifacts/modelInput';

/** A recovered tool dispatch, before the caller attaches its own id. */
export interface ParsedToolCall {
  name: string;
  args: Record<string, any>;
}

/** Production's dispatch gate: a name this rejects is never dispatched. */
export type ToolNameGate = (name: string) => boolean;

export interface ActionBlockParseOptions {
  /** The tool-name gate. */
  isValidToolName: ToolNameGate;
  /**
   * When a parsed object carries no tool/name but the fence is `artifact` and
   * the body is a bare artifact document (`isBareArtifactDocument`), dispatch
   * this tool. Production passes `'create_artifact'`; the verifier passes the
   * same so its reading matches.
   */
  bareArtifactTool?: string;
  /** Called when a strategy throws, before the next is tried. */
  onStrategyError?: (name: string, error: unknown) => void;
  /** Called when an action block needed structural bracket repair. */
  onRepair?: () => void;
}

export interface ActionBlockParseResult {
  /** The strategy that produced the calls, or null when none did. */
  strategy: string | null;
  calls: ParsedToolCall[];
}

/**
 * The arguments of a parsed dispatch.
 *
 * A model sometimes writes the arguments flat beside the envelope —
 * `{"tool":"create_artifact","projectId":"…","title":"…","blocks":[…]}` — and
 * the parser read `parsed.args` only, so the call executed with `{}`: a complete
 * document was silently reduced to "The artifact needs a title. Nothing was
 * changed." The flat keys ARE the arguments; `tool`/`name`/`args` are the
 * envelope, everything else is the payload.
 *
 * An explicit `args` object (or a JSON string, as some models serialise it)
 * always wins; the flat read is only the fallback, so the canonical contract is
 * byte-for-byte unchanged.
 */
export function toolArgsOf(parsed: Record<string, any>): Record<string, any> {
  const nested = parsed.args;
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    return nested as Record<string, any>;
  }
  if (typeof nested === 'string' && nested.trim()) {
    try {
      const decoded = JSON.parse(nested);
      if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
        return decoded as Record<string, any>;
      }
    } catch {
      // A string that is not JSON is not arguments; fall through to the flat read.
    }
  }
  const flat: Record<string, any> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (key === 'tool' || key === 'name' || key === 'args') continue;
    flat[key] = value;
  }
  return flat;
}

/**
 * A bare JSON array of tool objects anywhere in the text:
 * `[{"tool":"a","args":{}},{"tool":"b","args":{"x":1}}]`.
 */
export function parseJsonArrayTools(content: string, isValidToolName: ToolNameGate): ParsedToolCall[] {
  const arrayMatch = content.match(/\[\s*\{[\s\S]*?\}\s*\]/);
  if (!arrayMatch) return [];

  const tools: any[] = JSON.parse(arrayMatch[0]);
  return tools
    .filter((t) => {
      const toolName = t.name || t.tool;
      return typeof toolName === 'string' && toolName.length > 0 && isValidToolName(toolName);
    })
    .map((t) => ({ name: t.name || t.tool, args: toolArgsOf(t) }));
}

/** A single JSON object with a `name` or `tool` key anywhere in the text. */
export function parseJsonObjectTools(content: string, isValidToolName: ToolNameGate): ParsedToolCall[] {
  const objMatch = content.match(/\{[\s\S]*?"(?:name|tool)"\s*:\s*"[^"]+"[\s\S]*?\}/);
  if (!objMatch) return [];

  try {
    const tool = JSON.parse(objMatch[0]);
    const toolName = tool.name || tool.tool;
    if (toolName && isValidToolName(toolName)) {
      return [{ name: toolName, args: toolArgsOf(tool) }];
    }
  } catch {
    // Invalid JSON
  }

  return [];
}

/**
 * Every recognised ```action/json/tool/artifact/ac fence, parsed. The recognised
 * family lives in ONE place — `actionFence.ts` — because retyping it here, in
 * the capability probe and in `routedChat` is how the real `artifact` fence came
 * to be parsed by nobody.
 */
export function parseMarkdownBlockTools(content: string, opts: ActionBlockParseOptions): ParsedToolCall[] {
  const blocks = parseActionFences(content);
  if (blocks.length === 0) return [];

  const calls: ParsedToolCall[] = [];

  for (const block of blocks) {
    const blockContent = block.body.trim();

    // Try direct JSON.parse first — avoids regex truncating nested objects like {"args":{"key":"val"}}
    let parsedDirectly = false;
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(blockContent);
      } catch (parseError) {
        // A model that miscounts its closing brackets is the common failure
        // (live: `…"ops":[{…}]}]}}`). Repair the STRUCTURE only; a block that
        // still does not parse falls through to the regex strategies.
        const repaired = balanceJsonBrackets(blockContent);
        if (repaired === null) throw parseError;
        parsed = JSON.parse(repaired);
        opts.onRepair?.();
      }
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const toolName = item.name || item.tool;
          if (toolName && opts.isValidToolName(toolName)) {
            calls.push({ name: toolName, args: toolArgsOf(item) });
          }
        }
        parsedDirectly = true;
      } else if (parsed && typeof parsed === 'object') {
        const toolName = (parsed as any).name || (parsed as any).tool;
        // Mark as parsed regardless of whether tool name is valid — avoids
        // redundant regex fallback on well-formed JSON with unknown tool names.
        parsedDirectly = true;
        if (toolName && opts.isValidToolName(toolName)) {
          calls.push({ name: toolName, args: toolArgsOf(parsed as Record<string, any>) });
        } else if (!toolName && block.name === 'artifact' && opts.bareArtifactTool && isBareArtifactDocument(parsed)) {
          // 3.79.4 — the provider named the fence after what it is dispatching
          // and wrote the ARGUMENTS as the body: a complete artifact document
          // with no `{"tool","args"}` wrapper. Read as the call the fence names.
          //
          // This is a TOOL selection, not authority: the write envelope still
          // decides whether this turn asked for the create, and the executor's
          // type resolution, project/lifecycle scope, source stamping and
          // `validateBlocks` are all unchanged downstream.
          calls.push({ name: opts.bareArtifactTool, args: parsed as Record<string, any> });
        }
      }
    } catch {
      // Fall through to regex strategies
    }

    if (!parsedDirectly) {
      // Regex fallback for malformed JSON
      let parsedTools = parseJsonArrayTools(blockContent, opts.isValidToolName);
      if (parsedTools.length === 0) {
        parsedTools = parseJsonObjectTools(blockContent, opts.isValidToolName);
      }
      calls.push(...parsedTools);
    }
  }

  return calls;
}

/** The loose `name(arg=value)` prose tolerance, shared by both callers. */
export function parseInlineToolFormat(content: string, isValidToolName: ToolNameGate): ParsedToolCall[] {
  const inlineMatch = content.match(/(\w+)\s*\(\s*([^)]+)\s*\)/g);
  if (!inlineMatch) return [];

  const tools: ParsedToolCall[] = [];

  for (const match of inlineMatch) {
    const nameMatch = match.match(/^(\w+)\s*\(/);
    if (!nameMatch) continue;

    const name = nameMatch[1];
    if (!isValidToolName(name)) continue;

    const argsMatch = match.match(/\(([^)]+)\)/);
    if (!argsMatch) continue;

    const args: Record<string, string> = {};
    const argsStr = argsMatch[1];

    const pairs = argsStr.split(',');
    for (const pair of pairs) {
      const [key, value] = pair.split('=').map((s) => s.trim());
      if (key && value) {
        args[key] = value.replace(/^["']|["']$/g, '');
      }
    }

    tools.push({ name, args });
  }

  return tools;
}

/**
 * Parse ALL tool calls from a model response, trying each strategy until one
 * produces a call. The strategies and their order are production's, unchanged,
 * and BOTH callers run every one of them:
 *
 *   1. a bare JSON array of tool objects (outside foreign named fences);
 *   2. a bare JSON object with a tool name;
 *   3. the recognised action fences (with bracket repair + bare-artifact);
 *   4. the loose `name(arg=value)` prose tolerance.
 *
 * The JSON fallbacks read the text OUTSIDE every named code fence that is not
 * an action fence: a JSON example inside ```sql/```typescript is documentation,
 * and a model must not gain execution by renaming its fence (3.79.4).
 */
export function parseActionBlockToolCalls(
  content: string,
  opts: ActionBlockParseOptions,
): ActionBlockParseResult {
  const outsideForeignFences = maskForeignNamedFences(content);
  const strategies: Array<{ name: string; run: () => ParsedToolCall[] }> = [
    { name: 'parseJsonArrayTools', run: () => parseJsonArrayTools(outsideForeignFences, opts.isValidToolName) },
    { name: 'parseJsonObjectTools', run: () => parseJsonObjectTools(outsideForeignFences, opts.isValidToolName) },
    { name: 'parseMarkdownBlockTools', run: () => parseMarkdownBlockTools(content, opts) },
    { name: 'parseInlineToolFormat', run: () => parseInlineToolFormat(outsideForeignFences, opts.isValidToolName) },
  ];

  for (const strategy of strategies) {
    try {
      const calls = strategy.run();
      if (calls.length > 0) return { strategy: strategy.name, calls };
    } catch (error) {
      opts.onStrategyError?.(strategy.name, error);
    }
  }

  return { strategy: null, calls: [] };
}
