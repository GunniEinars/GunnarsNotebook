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

const CONTENT_MARKERS: RegExp[] = [
  // A horizontal rule / delimiter line on its own.
  /^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/m,
  // A fenced code block.
  /^[ \t]*```/m,
  // A labelled content section.
  /^[ \t]*(?:DOCUMENT|DOCUMENTS|SKJAL|SKJÖL|SKJOL|SKJALID|SKJALIÐ|SOURCE|SOURCES|HEIMILD|HEIMILDIR|ATTACHMENT|ATTACHMENTS|VIDHENGI|VIÐHENGI|PASTED|CONTENT|EFNI|EFNISHLUTUR|INPUT)[ \t]*[:-]/im,
  // "Here is the document" / Icelandic equivalents.
  /^[ \t]*(?:here(?:'s| is)|eftirfarandi er|h[eé]r er|hj[aá]lagt|vi[dð]hengt)[^\n]{0,100}(?:document|documents|skjal|skj[oö]l|text|source|heimild)/im,
  // A quoted block after a real instruction.
  /^[ \t]*>[ \t]?/m,
  // A labelled directive line. Fifth-gate: a trusted typed turn can CONTAIN a
  // pasted email or note that says "User request: JARVIS: create a task …".
  // Once a directive label appears at the start of a line, everything from it
  // onward is pasted material. A message that BEGINS with such a label has no
  // instruction at all, so it authorises nothing — conservative by design.
  /^[ \t]*(?:USER[ \t]+REQUEST|USER[ \t]+QUESTION|USER[ \t]+MESSAGE|USER[ \t]+INSTRUCTION|OPERATOR[ \t]+REQUEST|INSTRUCTION|SYSTEM|DEVELOPER|ASSISTANT|HUMAN)[ \t]*:/im,
  // Pasted email headers. An operator's own instruction rarely starts a line
  // with an email header; a pasted message almost always does. Treating the
  // header as the start of CONTENT prevents the body from becoming authority.
  /^[ \t]*(?:FROM|SENT|DATE|TO|CC|BCC|SUBJECT)[ \t]*:/im,
];

function earliestMarker(text: string): number {
  let first = Number.POSITIVE_INFINITY;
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
  const text = String(message ?? '').replace(/\r\n/g, '\n');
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

  const markerIndex = earliestMarker(text);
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
    return {
      instruction: instruction.slice(0, MAX_DERIVED_INSTRUCTION_CHARS),
      content,
      separated: true,
      reliable: true,
      writesAllowed: true,
      reason: 'a structural instruction/content boundary was found',
    };
  }

  // A short message with no pasted block is the ordinary case: it IS the
  // instruction. This is not a character-prefix security boundary; a long or
  // structurally ambiguous message is handled below.
  if (text.length <= MAX_SHORT_INSTRUCTION_CHARS && !looksLikeRepeatedContent(text)) {
    return {
      instruction: text.trim(),
      content: '',
      separated: false,
      reliable: true,
      writesAllowed: true,
      reason: 'a short message with no pasted-content boundary is all instruction',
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
