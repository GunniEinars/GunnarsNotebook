/**
 * 3.79.0 — should a document turn include its source IMAGES as visual evidence?
 *
 * The bounded vocabulary for "include the photographs in the report" and its
 * negatives, and the small list of photo-derived work products where inclusion
 * is PERMITTED (never commanded) without being asked for. Pure linguistics —
 * the app classifies, the model still writes the document.
 *
 * Three rules this module exists for, all tested:
 *
 *   • A NEGATIVE always wins and always NARROWS. "Text only", "no photos",
 *     "ekki myndir", "án mynda" forbid visual blocks whatever else the message
 *     says — negative image language never widens any capability.
 *   • Explicit inclusion names the images themselves ("include the photos",
 *     "settu myndirnar inn", "show the source images").
 *   • Implicit eligibility is deliberately tiny: only a work product that is
 *     ABOUT photographs (existing-conditions survey, snagging/defect/damage
 *     report, visual inspection, úttekt, ástandsskoðun, gallaskrá) may include
 *     them unasked. A weekly report or an ordinary summary never does, merely
 *     because an image was available.
 */

export type VisualInclusionPolicy = 'explicit_include' | 'explicit_exclude' | 'implicit' | 'none';

/** Icelandic first; `\p{L}` boundaries everywhere (`\b` is ASCII-only). */
const INCLUDE_PATTERNS: RegExp[] = [
  // "settu myndirnar inn", "hafðu myndirnar með", "notaðu myndirnar",
  // "myndirnar sem sýna …", "með myndum".
  /(?<!\p{L})(?:settu|setja|hafðu|hafa|notaðu|nota|taktu|taka)\s+(?:\p{L}+\s+){0,4}?mynd\p{L}*/iu,
  /(?<!\p{L})mynd\p{L}*\s+með(?!\p{L})/iu,
  /(?<!\p{L})(?:innifel\p{L}*|innifél\p{L}*)\s+(?:\p{L}+\s+){0,4}?mynd\p{L}*/iu,
  // English: include/add/show/use/put the photos/images/pictures.
  /\b(?:include|add|show|use|put|attach|embed|insert)\b(?:\s+\w+){0,4}?\s+(?:the\s+|these\s+|those\s+|all\s+)*(?:photos?|photographs?|images?|pictures?|figures?)\b/i,
  /\b(?:photos?|photographs?|images?|pictures?)\b(?:\s+\w+){0,3}?\s+(?:in|into)\s+(?:the|this)\s+(?:report|document|survey|work\s*product|minutes|plan|brief)\b/i,
  /\bsource\s+images?\b/i,
];

const EXCLUDE_PATTERNS: RegExp[] = [
  /\btext[- ]only\b/i,
  /\b(?:no|without|exclude|omit|don'?t\s+include|do\s+not\s+include|skip)\s+(?:\w+\s+){0,3}?(?:photos?|photographs?|images?|pictures?|figures?)\b/i,
  /(?<!\p{L})aðeins\s+text\p{L}*/iu,
  /(?<!\p{L})(?:ekki|án)\s+(?:\p{L}+\s+){0,3}?mynd\p{L}*/iu,
  /(?<!\p{L})eng(?:ar|in|a|um)\s+mynd\p{L}*/iu,
  /(?<!\p{L})mynd(?:ir|irnar)?\s+(?:ekki|allsekki|alls\s+ekki)(?!\p{L})/iu,
];

/**
 * Work products that are ABOUT photographs. Implicit PERMISSION only — the
 * model still decides per image whether showing it helps verification, and the
 * bundle's material decides whether the document is really derived from them.
 */
const IMPLICIT_PATTERNS: RegExp[] = [
  /(?<!\p{L})ástands(?:skoðun|könnun|mat)\p{L}*/iu,
  /(?<!\p{L})(?:vettvangs|staðar)(?:skoðun|könnun|athugun)\p{L}*/iu,
  /(?<!\p{L})(?:gallaskr|gallalist|galla\s*skrá)\p{L}*/iu,
  /(?<!\p{L})skemmd\p{L}*(?:skýrsl\p{L}*|mat\p{L}*|yfirlit\p{L}*)/iu,
  /(?<!\p{L})úttekt\p{L}*/iu,
  /(?<!\p{L})(?:ljós)?mynd\p{L}*\s*(?:skýrsl|úttekt|yfirlit)\p{L}*/iu,
  /\bexisting[- ]conditions?\b/i,
  /\bcondition\s+(?:survey|report|assessment)\b/i,
  /\bsnagging\b/i,
  /\bsnag\s+list\b/i,
  /\bdefect\s+(?:report|survey|list)\b/i,
  /\bdamage\s+(?:report|survey|assessment)\b/i,
  /\bvisual\s+inspection\b/i,
  /\bsite\s+(?:survey|observation|inspection)s?\b/i,
  /\bphoto\s+(?:survey|report)\b/i,
  /\bfrom\s+(?:these|the)\s+(?:photos?|images?|photographs?)\b/i,
  /\b(?:úr|frá)\s+(?:þessum|myndunum)\b/iu,
];

function any(patterns: RegExp[], text: string): boolean {
  return patterns.some((p) => p.test(text));
}

/**
 * Classify one message. Exclude is checked FIRST — the negative is the one
 * direction that must never be overridden by another phrase in the message.
 */
export function visualInclusionPolicy(message: string): VisualInclusionPolicy {
  const text = String(message ?? '');
  if (any(EXCLUDE_PATTERNS, text)) return 'explicit_exclude';
  if (any(INCLUDE_PATTERNS, text)) return 'explicit_include';
  if (any(IMPLICIT_PATTERNS, text)) return 'implicit';
  return 'none';
}

/**
 * The line the runtime renders into the prompt for a document turn. `none`
 * renders nothing: an ordinary document must not be nudged toward images.
 */
export function renderVisualInclusionLine(policy: VisualInclusionPolicy): string {
  switch (policy) {
    case 'explicit_include':
      return (
        'The user asked for the photographs: include the source images as `visual_evidence` blocks — one per image, ' +
        'with `sourceType:"source"` and `sourceId` copied EXACTLY from the canonical id list this message carries ' +
        '("NOTEBOOK SOURCES THIS REQUEST WAS BUILT FROM"), plus a short `caption` in your own words. Include ONLY ' +
        "images you were actually shown; never name another project's source, a file path or a URL."
      );
    case 'explicit_exclude':
      return (
        'The user asked for a text-only document: do NOT add `visual_evidence` blocks, whatever sources are ' +
        'available. A negative about images narrows the document — it never widens anything else.'
      );
    case 'implicit':
      return (
        'This is a photo-derived work product. When the document is materially built from the site photographs the ' +
        'context showed, include those images as `visual_evidence` blocks (one per image, `sourceId` from the ' +
        '`[id:…]` shown, short `caption`) where showing the evidence helps verify an observation. Do not add images ' +
        "that do not bear on the document, and never name a source you were not shown."
      );
    case 'none':
    default:
      return '';
  }
}
