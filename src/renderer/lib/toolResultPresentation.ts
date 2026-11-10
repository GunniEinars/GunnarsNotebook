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
