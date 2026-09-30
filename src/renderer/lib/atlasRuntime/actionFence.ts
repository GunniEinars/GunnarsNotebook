/**
 * The text-action fence the chat stream hides from the user — and the ONE
 * recogniser every consumer of a fenced action shares.
 *
 * Models dispatch writes as a fenced ```action block after (or instead of) a
 * sentence of prose. The stream shows the prose and never the block — but it
 * arrives in chunks, and a chunk boundary can fall INSIDE the marker. The old
 * filter only withheld a partial marker at the very start of the reply, so
 * "Marking that done.\n```actio" reached the screen whenever prose came first
 * (found by the 3.67.1 native harness, in the refusal replies).
 *
 * 3.79.4 — the fence NAME is provider-variable, and the family was retyped in
 * `agentController.parseMarkdownBlockTools` (json|tool|action),
 * `agentCapability/probes.ts` (the same three) and `routedChat` (the same three
 * again). The release verification then failed on the real request because
 * Gemini Direct wrapped a valid Artifact action in ```` ```artifact ````: no
 * consumer knew the name, no tool was parsed, and the raw JSON became the
 * answer. The family now lives HERE, once:
 *
 * Pure: the caller owns the state (what is withheld) and passes it back in.
 */

/**
 * The fence language names that carry a model-dispatched action block.
 *
 * `action` is what the directive teaches (`surface_cloud.md` / `surface_local.md`).
 * `json` and `tool` are the long-standing tolerances `parseMarkdownBlockTools`
 * and the Rust reader have always accepted (a 4B that fences its action as
 * JSON is still dispatching an action). `ac` is the legacy local-model shorthand
 * the display-strip paths have recognised since 3.12.7 — dropping it here would
 * be a silent regression for every consumer that knew it. `artifact` is the
 * provider variance this list exists for: the 3.79.4 Icelandic acceptance run
 * wrote ```` ```artifact ```` around an otherwise perfect `create_artifact`.
 *
 * ONLY these names. An arbitrary code fence (`typescript`, `sql`, `yaml`,
 * `banana`) is CONTENT: a model must not gain execution by renaming its fence,
 * and a JSON example in ordinary documentation must stay ordinary text.
 *
 * Matching is case-sensitive, exactly as the parser has always been: the
 * providers' captured shapes are lower-case, and accepting `Action`/`JSON`
 * would widen what can execute without any evidence that it occurs. `ac` is a
 * prefix of `action`, so every lookup takes the LONGEST match at a position.
 */
export const ACTION_FENCE_NAMES: readonly string[] = ['action', 'json', 'tool', 'ac', 'artifact'];

/** ```` ```action ```` — the canonical marker the directive names. */
export const ACTION_FENCE = '```action';

/** Every recognised marker, longest first so a shorter name never shadows a longer one. */
export const ACTION_FENCE_MARKERS: readonly string[] = ACTION_FENCE_NAMES.map((name) => `\`\`\`${name}`).sort(
  (a, b) => b.length - a.length
);

/** The char after a name must not continue it into another language name (` ```actionable `). */
function fenceNameEndsAt(content: string, at: number): boolean {
  // Unicode-aware, exactly like the Rust reader's `fence_name_ended`
  // (`char::is_alphanumeric`): "```toolé" continues the name, so it is not the
  // `tool` fence — an ASCII-only class called it a fence and let the renderer
  // execute a body the routed (Rust) reader refuses. The contract is ONE rule in
  // two languages; the classes must match.
  const rest = content.slice(at);
  return rest.length === 0 || !/^[\p{L}\p{N}_-]/u.test(rest);
}

/** The recognised name written at `at`, or undefined. Longest match wins. */
function actionFenceNameAt(content: string, at: number): string | undefined {
  for (const marker of ACTION_FENCE_MARKERS) {
    if (content.startsWith(marker, at) && fenceNameEndsAt(content, at + marker.length)) {
      return marker.slice(3);
    }
  }
  return undefined;
}

export interface ActionFenceBlock {
  /** The fence name as written (one of `ACTION_FENCE_NAMES`). */
  name: string;
  /** Everything between the opening and closing fences, untrimmed. */
  body: string;
  /** The whole fenced block, fences included. */
  raw: string;
  /** Offset of the opening marker in the content. */
  start: number;
}

/**
 * Every recognised action-fenced block, in order. An UNTERMINATED block is not
 * a block (the old regex required its closing fence too) — a model that opened a
 * fence and never closed it has not dispatched anything.
 */
export function parseActionFences(content: string): ActionFenceBlock[] {
  const text = String(content ?? '');
  const out: ActionFenceBlock[] = [];
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf('```', from);
    if (at === -1) break;
    const name = actionFenceNameAt(text, at);
    if (!name) {
      from = at + 3;
      continue;
    }
    const bodyStart = at + 3 + name.length;
    const close = text.indexOf('```', bodyStart);
    if (close === -1) break;
    out.push({ name, body: text.slice(bodyStart, close), raw: text.slice(at, close + 3), start: at });
    from = close + 3;
  }
  return out;
}

/**
 * Offset of the earliest recognised action fence OPENER, or -1.
 *
 * The opener counts even before its body or closing fence has arrived: that is
 * what the stream hides from (a model that opened the marker has begun its
 * block), and what `extractPrefixBeforeFirstAction` cuts at. `parseActionFences`
 * is the stricter read — a block without its closing fence is not a block.
 */
export function indexOfActionFence(content: string): number {
  const text = String(content ?? '');
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf('```', from);
    if (at === -1) return -1;
    if (actionFenceNameAt(text, at)) return at;
    from = at + 3;
  }
  return -1;
}

/** Does this content carry a recognised action fence opener? */
export function hasActionFence(content: string): boolean {
  return indexOfActionFence(content) !== -1;
}

/**
 * The content with every TERMINATED code fence whose name is NOT a recognised
 * action name blanked out — for the JSON fallback readers only.
 *
 * Those readers (`parseJsonArrayTools` / `parseJsonObjectTools`) have always
 * accepted a tool-named JSON object as a dispatch, fence or no fence, because a
 * local model writes its action as bare JSON. The fence NAME must not change
 * that either way: a JSON example inside ```` ```sql ````/```` ```typescript ````
 * is documentation, and a model must not gain execution by renaming its fence
 * (3.79.4, Area 11). Unfenced text and a BARE fence keep the tolerance — the
 * model cannot name a language and still dispatch, which is the shape a 4B is
 * known to write.
 *
 * A fence with no closing fence is not a fence (the same rule
 * `parseActionFences` applies), so its content counts as unfenced.
 */
export function maskForeignNamedFences(content: string): string {
  const text = String(content ?? '');
  const out: string[] = [];
  let from = 0;
  let cursor = 0;
  while (cursor < text.length) {
    const at = text.indexOf('```', cursor);
    if (at === -1) break;
    const recognised = actionFenceNameAt(text, at);
    // Skip past a recognised block — its body is read by the fence parser.
    const searchFrom = at + 3;
    const close = text.indexOf('```', searchFrom);
    if (recognised) {
      if (close === -1) break;
      cursor = close + 3;
      continue;
    }
    const lineEnd = text.indexOf('\n', searchFrom);
    const written = text.slice(searchFrom, lineEnd === -1 ? text.length : lineEnd).trim();
    // A NAMED fence is content. "Named" is: a non-empty info string that is not
    // itself a JSON payload. A BARE fence (``` on its own line) keeps the
    // fallback tolerance, and a single-line `` ```{"tool":…}`` is still the
    // model dispatching without a language — but EVERY other info string
    // (`sql`, ` json`, `123`, `_x`, `sql; drop`) names a code fence, and the
    // JSON inside it must not execute. This is the SAME predicate the Rust
    // reader's `blank_foreign_named_fences` applies (3.79.5); before this the
    // two readers disagreed in BOTH directions (`123` executed here, ` json`
    // executed there).
    const named = written.length > 0 && !written.startsWith('{') && !written.startsWith('[');
    if (!named || close === -1) {
      cursor = searchFrom;
      continue;
    }
    out.push(text.slice(from, at));
    out.push(' ');
    from = close + 3;
    cursor = close + 3;
  }
  out.push(text.slice(from));
  return out.join('');
}

/**
 * Split not-yet-shown text into what can be shown now and what must be withheld.
 *
 * `pending` is everything received since the last thing shown (the previous
 * withheld tail plus the new chunk).
 *
 *   • a complete fence (any recognised name) → show the prose before it;
 *     `fenced` is true and the caller stops showing anything for the rest of
 *     the turn;
 *   • a trailing PARTIAL fence (any suffix that is a prefix of any marker) →
 *     withhold exactly that suffix, show the rest;
 *   • otherwise → show everything.
 *
 * `fence` overrides the family with ONE explicit marker (kept for callers that
 * need a single-marker split; production passes none).
 */
export function splitAtActionFence(pending: string, fence?: string): {
  show: string;
  held: string;
  fenced: boolean;
} {
  const text = String(pending ?? '');
  if (fence) {
    const at = text.indexOf(fence);
    if (at >= 0) return { show: text.slice(0, at), held: '', fenced: true };
    for (let k = Math.min(fence.length - 1, text.length); k > 0; k--) {
      if (fence.startsWith(text.slice(-k))) {
        return { show: text.slice(0, text.length - k), held: text.slice(-k), fenced: false };
      }
    }
    return { show: text, held: '', fenced: false };
  }
  const at = indexOfActionFence(text);
  if (at >= 0) return { show: text.slice(0, at), held: '', fenced: true };
  const longest = Math.max(...ACTION_FENCE_MARKERS.map((m) => m.length));
  for (let k = Math.min(longest - 1, text.length); k > 0; k--) {
    const tail = text.slice(-k);
    if (ACTION_FENCE_MARKERS.some((marker) => marker.startsWith(tail))) {
      return { show: text.slice(0, text.length - k), held: tail, fenced: false };
    }
  }
  return { show: text, held: '', fenced: false };
}

/**
 * Repair ONLY the bracket structure of an action block that failed to parse.
 *
 * Live (Gemini 3.1 Flash-Lite), an edit arrived as
 * `{"tool":…,"args":{…,"ops":[{…}]}]}}` — one stray `]` and one extra `}` —
 * and the whole turn ended with "Action could not be completed". A closer that
 * closes nothing open is dropped; closers still owed at the end are appended.
 * String contents are never touched and nothing is invented: the repaired call
 * still goes through every validation a well-formed one does.
 *
 * 3.79.4 — a closer that cannot close the INNERMOST opener is first given the
 * closers the provider dropped: live (Gemini Direct, the Icelandic survey
 * acceptance run 3) the 4th table row's `cells` array arrived as
 * `…"Krefst yfirferðar …"}]}},{…` — the `]` that closes `cells` was missing, so
 * the `}` that closes the row met an open `[`. Dropping that `}` (the old rule)
 * nested three following blocks INSIDE the table's rows and the document was
 * refused ("a row with 0 cells against 4 columns") — one missing delimiter
 * costing a whole turn. Inserting what the input is missing recovers exactly
 * the structure the model wrote: `]}`, then the `}` closes the row.
 *
 * Returns the repaired text, or null when there was nothing to repair or the
 * problem is not structural (an unterminated string).
 */
export function balanceJsonBrackets(text: string): string | null {
  const out: string[] = [];
  const owed: string[] = [];
  let inString = false;
  let escaped = false;
  let changed = false;
  for (const ch of text) {
    if (inString) {
      out.push(ch);
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out.push(ch);
    } else if (ch === '{' || ch === '[') {
      owed.push(ch === '{' ? '}' : ']');
      out.push(ch);
    } else if (ch === '}' || ch === ']') {
      // The deepest open opener this closer can legally close. `-1` means it
      // closes nothing open at all — a stray closer, dropped.
      const matchAt = owed.lastIndexOf(ch);
      if (matchAt === -1) {
        changed = true;
        continue;
      }
      // Everything inside it was left unclosed by the provider: close those
      // first (innermost first), then let this closer do its own job.
      if (matchAt < owed.length - 1) {
        changed = true;
        for (const missing of owed.splice(matchAt + 1).reverse()) out.push(missing);
      }
      owed.splice(matchAt, 1);
      out.push(ch);
    } else {
      out.push(ch);
    }
  }
  if (inString) return null;
  if (owed.length > 0) {
    changed = true;
    while (owed.length > 0) out.push(owed.pop() as string);
  }
  return changed ? out.join('') : null;
}
