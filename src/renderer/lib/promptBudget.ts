/**
 * Prompt budget fitting — decides what survives when the assembled context
 * exceeds the model's char budget.
 *
 * Extracted from agentController because the previous inline version had a
 * sign bug that silently destroyed the user's question:
 *
 *   remaining = maxContextChars - systemPrompt.length
 *
 * went negative whenever the directive was larger than the budget (local mode:
 * a ~13.5 KB system prompt against an 8000-char budget, i.e. *every* local turn).
 * `substring(0, negative)` clamps to "", so the model received a full Atlas
 * persona and a user message of literally "...".
 *
 * Rules enforced here, in priority order:
 *   1. The user's latest message ALWAYS survives with at least USER_FLOOR_CHARS.
 *      It is the only thing the turn is actually about.
 *   2. History is spent newest-first with whatever is left over.
 *   3. A system prompt that alone exceeds the budget is a directive-size defect,
 *      not a runtime condition — it is reported so callers can log it loudly.
 *
 * Zero imports on purpose: unit-testable without the Tauri module graph.
 */

export interface BudgetMessage {
  role: string;
  content: string;
}

export interface BudgetResult {
  messages: BudgetMessage[];
  /** Prior-history turns dropped to fit. */
  droppedHistory: number;
  /** True when the user message had to be cut (not merely history-starved). */
  userTruncated: boolean;
  /**
   * Chars by which the system prompt alone exceeds the budget. > 0 means the
   * directive is too big for this mode and must be shrunk — the budget could
   * not be honoured and the user message was preserved anyway.
   */
  systemOverflowChars: number;
}

/**
 * Never send the model less than this much of the user's question, no matter
 * how large the system prompt is. ~1200 chars ≈ 300 tokens covers essentially
 * every interactive question plus a short paste.
 */
export const USER_FLOOR_CHARS = 1200;

/** Reserve for the "..." ellipsis marker plus a little slack. */
const TRUNCATION_MARKER_SLACK = 20;

/**
 * Cut `text` to at most `limit` chars, preferring a sentence boundary, then a
 * word boundary. Returns the text unchanged when it already fits.
 */
export function truncateAtBoundary(text: string, limit: number): string {
  if (limit <= 0) return '';
  if (text.length <= limit) return text;

  const hard = text.substring(0, Math.max(0, limit - TRUNCATION_MARKER_SLACK));

  // Prefer the last complete sentence, but only if it keeps something substantial.
  const sentenceMatch = hard.match(/[.?!][\s\n]+[^.?!]*$/);
  if (sentenceMatch && sentenceMatch.index && sentenceMatch.index > 50) {
    return hard.substring(0, sentenceMatch.index + 1);
  }

  const lastBoundary = Math.max(hard.lastIndexOf(' '), hard.lastIndexOf('\n'));
  if (lastBoundary > 20) return hard.substring(0, lastBoundary);

  return hard;
}

/**
 * Fit `[system, ...history, user]` into `maxContextChars`.
 *
 * `messages` must be system-first with the latest user message last — the shape
 * agentController assembles. Anything else is returned untouched.
 */
export function fitMessagesToBudget(
  messages: BudgetMessage[],
  maxContextChars: number
): BudgetResult {
  const unchanged: BudgetResult = {
    messages,
    droppedHistory: 0,
    userTruncated: false,
    systemOverflowChars: 0,
  };

  if (messages.length < 2) return unchanged;
  const systemMsg = messages[0];
  const userMsg = messages[messages.length - 1];
  if (systemMsg.role !== 'system' || userMsg.role !== 'user') return unchanged;

  const total = messages.reduce((sum, m) => sum + m.content.length, 0);
  if (total <= maxContextChars) return unchanged;

  // Rule 3: report (don't silently absorb) a system prompt that blows the budget.
  const afterSystem = maxContextChars - systemMsg.content.length;
  const systemOverflowChars = afterSystem < USER_FLOOR_CHARS ? USER_FLOOR_CHARS - afterSystem : 0;

  // Rule 1: the user message gets its floor even if that overshoots the budget.
  const userAllowance = Math.max(afterSystem, USER_FLOOR_CHARS);
  const userTruncated = userMsg.content.length > userAllowance;
  const userContent = userTruncated
    ? `${truncateAtBoundary(userMsg.content, userAllowance)}...`
    : userMsg.content;

  // Rule 2: spend what genuinely remains on history, newest-first.
  const historyBudget = afterSystem - userContent.length;
  const priorHistory = messages.slice(1, -1);
  const keptHistory: BudgetMessage[] = [];
  let historySpent = 0;
  for (let i = priorHistory.length - 1; i >= 0; i--) {
    const turn = priorHistory[i];
    if (historySpent + turn.content.length > historyBudget) break;
    historySpent += turn.content.length;
    keptHistory.unshift(turn);
  }

  return {
    messages: [systemMsg, ...keptHistory, { role: 'user', content: userContent }],
    droppedHistory: priorHistory.length - keptHistory.length,
    userTruncated,
    systemOverflowChars,
  };
}
