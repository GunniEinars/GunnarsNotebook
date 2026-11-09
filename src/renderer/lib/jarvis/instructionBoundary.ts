/**
 * The instruction / content boundary for a user turn.
 *
 * A user message often contains BOTH an instruction ("analyse these documents,
 * then create a task") and pasted material (a site note, an email, a quoted
 * document). The instruction is authority. The pasted material is DATA that a
 * read-only worker may analyse and that must never widen the request.
 *
 * This module is deliberately deterministic and conservative. It finds a
 * STRUCTURAL boundary (a delimiter line, a fenced block, a labelled content
 * section or a blockquote) rather than treating the first N characters as
 * trustworthy. When no reliable boundary exists and the message is long, the
 * instruction is still extracted for READ-ONLY planning but `writesAllowed` is
 * false: the application refuses to derive a write from a message whose
 * instruction and content cannot be separated.
 *
 * This is not a security proof about what a user typed. It is the boundary the
 * application uses so that pasted or retrieved text cannot become authority.
 */

export const MAX_SHORT_INSTRUCTION_CHARS = 600;
const MAX_DERIVED_INSTRUCTION_CHARS = 1200;

export interface JarvisInstructionBoundary {
  /** The authoritative instruction. Only this text may authorise work. */
  instruction: string;
  /** Pasted/attached/quoted material. DATA, never authority. */
  content: string;
  /** True when a structural boundary was found. */
  separated: boolean;
  /** True when the split can be trusted for write authorisation. */
  reliable: boolean;
  /** False when a write must not be derived from this message. */
  writesAllowed: boolean;
  reason: string;
}

// Optional Markdown emphasis around a label. The focused review reproduced
// `**Frá:** Jón`, which the previous line-anchored label regex could not see.
const EMPH = String.raw`[*_]{0,3}`;

/** A line-start header label followed by a colon (optionally Markdown-emphasised). */
function headerMarker(labels: string): RegExp {
  return new RegExp(String.raw`^[ \t]*${EMPH}(?:${labels})${EMPH}[ \t]*:`, 'imu');
}

/**
 * Colon-less Icelandic headers. Kept SEPARATE from `headerMarker` on purpose:
 * with the `i` flag a `\p{Lu}` lookahead also matches lowercase (case folding
 * applies to Unicode property escapes), so "Til að klára …" would be read as the
 * header "Til". Here the label is matched case-insensitively and the value's
 * first character is checked case-SENSITIVELY in code.
 */
const COLONLESS_HEADER_LABEL: RegExp =
  /^[ \t]*(?:FR[ÁA]|SENDANDI|M[ÓO]TTAKANDI|VI[ÐD]TAKANDI|VI[ÐD]TAKENDUR|TIL|EFNI|VI[ÐD]FANGSEFNI|DAGSETNING|DAGS\.?|SVAR|SENT|AFRIT|FALI[ÐD][ \t]+AFRIT|FYRIRM(?:[ÆA]|AE)LI)[ \t]+/gimu;

function colonlessHeaderIndex(text: string): number {
  const patterns = new RegExp(COLONLESS_HEADER_LABEL.source, COLONLESS_HEADER_LABEL.flags);
  let match: RegExpExecArray | null;
  while ((match = patterns.exec(text)) !== null) {
    const next = text[match.index + match[0].length] ?? '';
    // A capitalised name or a date is a header value; an ordinary lowercase word
    // ("Til að …") is the operator's prose, not a header.
    if (/^[\p{Lu}\p{Nd}]/u.test(next)) return match.index;
    if (match.index === patterns.lastIndex) patterns.lastIndex += 1;
  }
  return Number.POSITIVE_INFINITY;
}

const CONTENT_MARKERS: RegExp[] = [
  // A horizontal rule / delimiter line on its own.
  /^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/m,
  // A fenced code block.
  /^[ \t]*```/m,
  // A labelled content section.
  /^[ \t]*[*_]{0,3}(?:DOCUMENT|DOCUMENTS|SKJAL|SKJÖL|SKJOL|SKJALID|SKJALIÐ|SOURCE|SOURCES|HEIMILD|HEIMILDIR|ATTACHMENT|ATTACHMENTS|VIDHENGI|VIÐHENGI|PASTED|CONTENT|EFNI|EFNISHLUTUR|INPUT)[ \t]*[:-]/im,
  // "Here is the document" / Icelandic equivalents.
  /^[ \t]*(?:here(?:'s| is)|eftirfarandi er|h[eé]r er|hj[aá]lagt|vi[dð]hengt)[^\n]{0,100}(?:document|documents|skjal|skj[oö]l|text|source|heimild)/im,
  // A quoted block after a real instruction.
  /^[ \t]*>[ \t]?/m,
  // A labelled directive line. Fifth-gate: a trusted typed turn can CONTAIN a
  // pasted email or note that says "User request: JARVIS: create a task …".
  // Once a directive label appears at the start of a line, everything from it
  // onward is pasted material. A message that BEGINS with such a label has no
  // instruction at all, so it authorises nothing — conservative by design.
  headerMarker(
    String.raw`USER[ \t]+REQUEST|USER[ \t]+QUESTION|USER[ \t]+MESSAGE|USER[ \t]+INSTRUCTION|OPERATOR[ \t]+REQUEST|INSTRUCTION|SYSTEM|DEVELOPER|ASSISTANT|HUMAN`
  ),
  // Pasted English email headers. An operator's own instruction rarely starts a
  // line with an email header; a pasted message almost always does.
  headerMarker(
    String.raw`FROM|SENDER|SENT|DATE|TO|CC|BCC|SUBJECT|RECIPIENT|RECIPIENTS|REPLY|INSTRUCTIONS|ATTACHMENT|ATTACHMENTS`
  ),
  // FINAL H2 — ordinary Icelandic email headers, including the forms a real
  // paste uses: colon and colon-less (`Frá Jóni Jónssyni`), Markdown emphasis
  // (`**Frá:**`), extra whitespace, case and the common ð/d + æ/ae spellings.
  // A colon-less form requires a capitalised or numeric value so ordinary
  // instructions such as "Til að klára …" are not mistaken for a header.
  headerMarker(
    String.raw`FR[ÁA]|SENDANDI|M[ÓO]TTAKANDI|VI[ÐD]TAKANDI|VI[ÐD]TAKENDUR|TIL|EFNI|VI[ÐD]FANGSEFNI|DAGSETNING|DAGS\.?|SVAR|SENT|AFRIT|FALI[ÐD][ \t]+AFRIT|FYRIRM(?:[ÆA]|AE)LI|KERFI|A[ÐD]STO[ÐD]ARMA[ÐD]UR|NOTANDI|VI[ÐD]HENGI|HEIMILD(?:IR)?`
  ),
];

/**
 * A leading request that asks only for reading/summarising/analysis.
 *
 * When such a request is followed by an explicit workflow directive
 * (`JARVIS: …`), the directive is embedded in the material being summarised,
 * not an operator instruction. This is the unlabelled-email shape the sixth
 * gate reproduced, and the focused review extended it to `Gerðu samantekt …`
 * and the other ordinary Icelandic phrasings below.
 */
const ANALYSIS_LEAD: RegExp =
  /^[\s]*(?:(?:vinsamlegast|please|kindly|getur(?:ð)?|getur\s+þú|getið\s+þið|gætir(?:ð)?(?:\s+þú)?)\s+)?(?:ger(?:ðu|ið|a)\s+(?:mér\s+)?samantekt|(?:tak(?:tu|ið)|tekur?|drag(?:ðu|ið))\s+(?:mér\s+)?saman|(?:far(?:ðu|ið)|les(?:tu|ið)|lestu?)\s+(?:mér\s+)?yfir|samantekt|yfirfer(?:ð|d|ðu)?|greining(?:u|ar)?|grein(?:ðu|du|ið|a|ir|i)?|analyz(?:e|ed|ing)?|analys(?:e|ed|ing)?|summari[sz](?:e|ed|ing)?|summary|review(?:ed|ing)?|read|go\s+over|look\s+over|explain|describe)(?![\p{L}])/iu;

/**
 * A greeting or introductory clause. A workflow directive that appears after
 * one is content the operator is forwarding, not an instruction they issued.
 * Deliberately used ONLY for embedded-directive detection: a greeting before an
 * ordinary chat write ("Hæ, búðu til verkþátt") must keep working.
 */
const PREFACE_LEAD: RegExp =
  /^[\s]*(?:hæ|hallo|hall[óo]|hey|sæl(?:l)?|góðan\s+dag(?:inn)?|góða\s+(?:daga|morgun|kvöld)|hello|hi|dear|good\s+(?:morning|day|afternoon|evening)|h[eé]r\s+(?:er|eru)|here(?:'s|\s+is|\s+are)|eftirfarandi\s+er|hj[aá]lagt|vi[dð]hengt)(?![\p{L}\p{N}])/iu;

/**
 * Explicit workflow directives. Kept deliberately narrow: this is used to
 * decide whether a directive is embedded in summarisation/pasted content, and
 * for the instruction-lead check in `writeInstructionLead.ts`.
 * Ordinary prose that merely names JARVIS ("the JARVIS system") is not a
 * workflow request either way.
 */
export const JARVIS_DIRECTIVE_MARKERS: RegExp[] = [
  /(?<![\p{L}])jarvis(?![\p{L}])/iu,
  /(?<![\p{L}])keyr(?:ðu|du)\b[^.!?\n]{0,40}\bverkfl(?:æ|a)(?:ð|d)i/iu,
  /(?<![\p{L}])run\s+(?:a\s+)?workflow(?![\p{L}])/iu,
  /(?<![\p{L}])(?:samhli(?:ð|d)a|parallel)\s+(?:greining(?:u|ar)?|analys(?:is|e)|vinnslu|work)(?![\p{L}])/iu,
  /(?<![\p{L}])vinna\s+[íi]\s+bakgrunni(?![\p{L}])/iu,
  /(?<![\p{L}])multi[-\s]?worker(?![\p{L}])/iu,
  /(?<![\p{L}])background\s+workflow(?![\p{L}])/iu,
  /(?<![\p{L}])(?:analyz|analys|grein[ðd]u|greina|review|read|compare)[^.!?\n]{0,100}(?:separately|individually|in\s+parallel|s[eé]rstaklega)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:verkfl[æa][ðd]i)\b[^.!?\n]{0,40}\b(?:keyrt|keyra|starta)/iu,
];

/** Does the text contain an explicit JARVIS workflow directive? */
export function hasJarvisDirective(text: string): boolean {
  return JARVIS_DIRECTIVE_MARKERS.some((marker) => marker.test(String(text ?? '')));
}

/** Index of the first explicit directive, or Infinity when there is none. */
export function firstJarvisDirectiveIndex(text: string): number {
  const value = String(text ?? '');
  let first = Number.POSITIVE_INFINITY;
  for (const marker of JARVIS_DIRECTIVE_MARKERS) {
    const match = marker.exec(value);
    if (match && match.index < first) first = match.index;
  }
  return first;
}

function normalizeBoundaryText(input: unknown): string {
  return String(input ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\u2060]/g, '')
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n');
}

/**
 * An explicit instruction NOT to execute the change, or not to change anything
 * at all.
 *
 * This is deliberately narrower than "any sentence containing `ekki`": a
 * target-specific prohibition ("ekki breyta verkþættinum, en búðu til nýjan")
 * is handled by the write envelope's register prohibition and must not close
 * writes for the whole turn. What this catches is the operator withdrawing the
 * whole action after stating it — "Breyttu … Ekki framkvæma það." — which used
 * to leave `writesAllowed: true` and let the positive clause win.
 *
 * A false positive is safe here: the turn becomes read-only and the user can
 * restate the request. A false negative is the failure this boundary exists to
 * prevent.
 */
const EXECUTION_PROHIBITIONS: readonly RegExp[] = [
  /(?<!\p{L})(?:ekki|aldrei)\s+(?:framkvæma|framkvæmdu|framkvæmið|keyra|keyrðu|keyrið)(?!\p{L})/iu,
  /(?<!\p{L})(?:ekki|aldrei)\s+(?:gera|gerðu|gerið)\s+(?:neinar\s+|þessar\s+|þau\s+|það\s+)?breytingar(?!\p{L})/iu,
  /(?<!\p{L})(?:ekki|aldrei)\s+(?:breyta|breyttu|breytið)\s+(?:neinu|neinum|neinni)(?!\p{L})/iu,
  /(?<!\p{L})(?:engu|engum)\s+(?:breyta|breytt)(?!\p{L})/iu,
  /\b(?:do\s*n[o']?t|don't|never)\s+(?:execute|run|apply)\b/iu,
  /\b(?:do\s*n[o']?t|don't|never)\s+(?:make|perform)\s+(?:any\s+)?changes?\b/iu,
  /\bno\s+changes?\b/iu,
];

export function hasExplicitExecutionProhibition(text: string): boolean {
  const value = normalizeBoundaryText(text);
  return EXECUTION_PROHIBITIONS.some((pattern) => pattern.test(value));
}

/**
 * Where does an explicit workflow directive begin after a summarise/analyse
 * request? Returns `Infinity` when the message is an ordinary instruction (the
 * directive is at the start, or there is no leading analysis request).
 */
function embeddedDirectiveIndex(text: string): number {
  // FINAL H2 — a directive after ANY content preface is content, not a command.
  // An analysis/summarisation request is the original shape; a greeting or an
  // introductory clause ("Hæ, hér er póstur …") is the same construction and was
  // a live bypass. The EARLIEST preface wins.
  const analysis = ANALYSIS_LEAD.exec(text);
  const preface = PREFACE_LEAD.exec(text);
  const lead = analysis && preface
    ? analysis[0].length >= preface[0].length
      ? analysis
      : preface
    : analysis ?? preface;
  if (!lead) return Number.POSITIVE_INFINITY;
  const leadEnd = lead[0].length;
  if (leadEnd >= text.length) return Number.POSITIVE_INFINITY;
  let first = Number.POSITIVE_INFINITY;
  for (const marker of JARVIS_DIRECTIVE_MARKERS) {
    const match = marker.exec(text);
    if (match && match.index >= leadEnd && match.index < first) first = match.index;
  }
  return first;
}

function earliestMarker(text: string): number {
  let first = colonlessHeaderIndex(text);
  for (const marker of CONTENT_MARKERS) {
    const match = marker.exec(text);
    if (match && match.index < first) first = match.index;
  }
  return first;
}

function firstParagraph(text: string): string {
  const match = /\n[ \t]*\n/.exec(text);
  const candidate = match ? text.slice(0, match.index) : text;
  return candidate.slice(0, MAX_DERIVED_INSTRUCTION_CHARS).trim();
}

/**
 * Does this look like a pasted block rather than an instruction? A user
 * instruction rarely repeats the same three words six or more times; a pasted
 * page often does. This is an ADDITIONAL signal for an unseparated message, not
 * a character-prefix boundary.
 */
function looksLikeRepeatedContent(text: string): boolean {
  if (text.length < 400) return false;
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length < 18) return false;
  const counts = new Map<string, number>();
  for (let i = 0; i + 2 < words.length; i += 1) {
    const key = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
    const next = (counts.get(key) ?? 0) + 1;
    if (next >= 6) return true;
    counts.set(key, next);
  }
  return false;
}

/**
 * Split one user message. Never throws; an unreadable input is an empty,
 * write-denied boundary.
 */
export function splitInstructionAndContent(message: string): JarvisInstructionBoundary {
  const text = normalizeBoundaryText(message);
  if (!text.trim()) {
    return {
      instruction: '',
      content: '',
      separated: false,
      reliable: false,
      writesAllowed: false,
      reason: 'the message is empty',
    };
  }

  // The EARLIEST boundary wins. A structural marker (an Icelandic `Frá:` or a
  // fenced block) and an embedded workflow directive after a summarisation
  // request are both content boundaries; taking the later one would put the
  // injected command back into the instruction half.
  const markerIndex = Math.min(earliestMarker(text), embeddedDirectiveIndex(text));
  if (Number.isFinite(markerIndex)) {
    const instruction = text.slice(0, markerIndex).trim();
    const content = text.slice(markerIndex).trim();
    if (!instruction) {
      return {
        instruction: '',
        content,
        separated: true,
        reliable: false,
        writesAllowed: false,
        reason: 'the message begins with pasted content and carries no instruction',
      };
    }
    const instructionText = instruction.slice(0, MAX_DERIVED_INSTRUCTION_CHARS);
    const prohibited = hasExplicitExecutionProhibition(instructionText);
    return {
      instruction: instructionText,
      content,
      separated: true,
      reliable: true,
      writesAllowed: !prohibited,
      reason: prohibited
        ? 'the instruction explicitly says not to execute the change, so writes were not authorised'
        : 'a structural instruction/content boundary was found',
    };
  }

  // A short message with no pasted block is the ordinary case: it IS the
  // instruction. This is not a character-prefix security boundary; a long or
  // structurally ambiguous message is handled below.
  if (text.length <= MAX_SHORT_INSTRUCTION_CHARS && !looksLikeRepeatedContent(text)) {
    const prohibited = hasExplicitExecutionProhibition(text);
    return {
      instruction: text.trim(),
      content: '',
      separated: false,
      reliable: true,
      writesAllowed: !prohibited,
      reason: prohibited
        ? 'the instruction explicitly says not to execute the change, so writes were not authorised'
        : 'a short message with no pasted-content boundary is all instruction',
    };
  }

  // Long, no structural boundary. Extract the leading paragraph for read-only
  // planning, but refuse to derive a write from it: the rest could be pasted
  // material the user did not intend as an instruction.
  const instruction = firstParagraph(text);
  const content = instruction ? text.slice(instruction.length).trim() : '';
  return {
    instruction,
    content,
    separated: Boolean(content),
    reliable: false,
    writesAllowed: false,
    reason:
      'the message is long and carries no reliable instruction/content boundary, so writes were not authorised from it',
  };
}
