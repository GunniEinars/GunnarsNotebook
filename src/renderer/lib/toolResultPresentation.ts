/**
 * The ONE deterministic boundary between a tool's raw result and the chat body.
 *
 * A READ-ONLY tool's result is real, formatted data (`Found 24 tasks …` followed
 * by one line per row, each carrying its canonical id). The model must receive it
 * whole — that contract is unchanged and lives elsewhere (`agentController`'s
 * follow-up loop passes the full text). But the USER does not need a wall of rows
 * in the assistant bubble; the answer should be the model's synthesis, with the
 * raw result one click away and still complete.
 *
 * This module is pure. It takes the assembled assistant body and the turn's tool
 * calls, and returns:
 *
 *   • `body`    — what remains once each read-only result block is removed
 *                 (the synthesis, or a concise first line when there is none);
 *   • `results` — the call name plus its FULL result text, for the expandable
 *                 summary to render verbatim.
 *
 * It NEVER truncates or rewrites a result: the same bytes are shown in the
 * summary. It removes an occurrence only by exact match, so it cannot eat
 * unrelated model prose, and only a read-only call is ever removed — a write's
 * receipt ("Task … created.") stays exactly where it was.
 */
import type { ToolCall } from '@/shared/types';
import { isWriteOperationName } from './writePredicate';

export interface PresentedToolResult {
  name: string;
  result: string;
}

export interface PresentedTurn {
  /** The assistant body after read-only tool-result blocks are removed. */
  body: string;
  /** Read-only results, verbatim, in the order the calls ran. */
  results: PresentedToolResult[];
}

/** A useful, non-misleading row count for a listing result (0 = not a listing). */
export function toolResultRowCount(result: string): number {
  if (!result) return 0;
  const found = result.match(/^\s*Found\s+(\d+)\b/im);
  if (found) return Number(found[1]);
  // No "Found N" header (e.g. a search result): count the explicit row lines.
  const rows = result.split('\n').filter((line) => /^\s*[-*•]\s+\S/.test(line));
  return rows.length;
}

/** The first non-blank line, trimmed — a concise stand-in when synthesis is absent. */
function firstLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l.length > 0);
  return line ?? '';
}

/**
 * The CHAT receipt for a successful READ.
 *
 * A read result is evidence for the model, not the answer. Appending the whole
 * listing to the assistant body is what produced the owner's 96 KB raw dump and
 * made a read-only project analysis look like an execution trace. The full text
 * still travels in `toolCalls[].resultContent` (collapsed diagnostics) and in
 * the model's own follow-up fact block below; the visible receipt is short.
 *
 * A refusal/error is different: its first line is the explanation the user needs
 * (and often the `wasApplied()` contract sentence), so it is kept verbatim.
 */
export function buildReadToolReceipt(name: string, result: string): string {
  const text = String(result ?? '').trim();
  if (!text) return `Read ${name}.`;
  const head = firstLine(text);
  if (
    /^(?:error\b|could not\b|the .* could not\b|no\b|nothing\b|which\b|not applied\b|not created\b|not produced\b|failed\b)/i.test(
      head
    )
  ) {
    return head.length > 300 ? `${head.slice(0, 299)}…` : head;
  }
  const rows = toolResultRowCount(text);
  if (rows > 0) return `Read ${rows} record(s) from ${name}.`;
  // A zero-row result carries its own explanation ("No documents matched …",
  // "The mailbox could not be read …"). That sentence is the useful receipt.
  return head.length > 300 ? `${head.slice(0, 299)}…` : head;
}

/**
 * The bounded fact block the MODEL receives for one executed tool.
 *
 * The model still needs the fields it must reason over (ids, dates, statuses,
 * excerpts). It never needs the whole 115 KB register dump in the follow-up
 * prompt, and sending it is how the synthesising call was crowded out. Writes
 * keep their short receipts untouched; reads are bounded per call and then
 * bounded in total by `boundToolFacts`.
 */
export function buildToolFactsForModel(
  name: string,
  result: string,
  maxChars = 6000
): string {
  const text = String(result ?? '').trim();
  if (!text) return '';
  if (isWriteOperationName(name)) return text;
  const bounded =
    text.length > maxChars ? `${text.slice(0, maxChars)}\n… (bounded; ${text.length} chars total)` : text;
  return `[${name}]\n${bounded}`;
}

/** Total cap on the tool facts carried into ONE follow-up request. */
export function boundToolFacts(blocks: string[], maxChars = 24000): string {
  const out: string[] = [];
  let used = 0;
  for (const block of blocks) {
    if (!block) continue;
    const cost = block.length + 2;
    if (used + cost > maxChars) {
      out.push('… (more tool output omitted; the full results are in the collapsed diagnostics)');
      break;
    }
    out.push(block);
    used += cost;
  }
  return out.join('\n\n');
}

/**
 * Split an assistant body into its concise half and the read-only tool results
 * it carried. Deterministic and idempotent: feeding `body` back in removes
 * nothing (the result text is no longer present).
 */
export function splitToolResults(content: string, calls?: ToolCall[]): PresentedTurn {
  const source = content ?? '';
  const results: PresentedToolResult[] = [];
  let body = source;
  let removedAny = false;

  for (const call of calls ?? []) {
    const result = call?.resultContent;
    if (!result || !result.trim()) continue;
    if (isWriteOperationName(call.name)) continue;
    results.push({ name: call.name, result });
    const at = body.indexOf(result);
    if (at >= 0) {
      body = body.slice(0, at) + body.slice(at + result.length);
      removedAny = true;
    }
  }

  // NO-OP unless something was actually removed: a message with no read result
  // (every user message, every write) must render byte-identical to before.
  if (!removedAny) return { body: source, results };

  body = body.replace(/\n{3,}/g, '\n\n').trim();
  if (!body && results.length > 0) body = firstLine(results[0].result);
  return { body, results };
}

/**
 * The ONE presentation decision for an assistant message.
 *
 * A read-only tool result is normally collapsed behind the expandable summary —
 * the model's synthesis is the answer. That rule is wrong for an APP-OWNED
 * deterministic answer (the B2 project overview): there the tool result IS the
 * answer, and collapsing it would leave the user with only a header while the
 * exact counts, priorities and UNKNOWN disclosures sat behind a disclosure.
 *
 * The app marks that answer on the metadata channel a model cannot write to
 * (`deterministic` / `deterministicOverviewAnswer`), so this decision cannot be
 * forged by prose. Pure and unit-testable.
 */
export function presentAssistantContent(
  content: string,
  calls?: ToolCall[],
  metadata?: Record<string, unknown> | null
): PresentedTurn {
  const appOwned =
    metadata?.deterministic === true ||
    metadata?.deterministicOverviewAnswer === true ||
    metadata?.deterministicReconciliationAnswer === true;
  return appOwned ? { body: content ?? '', results: [] } : splitToolResults(content, calls);
}
