/**
 * Language Detector — lightweight heuristic, no external dependencies.
 *
 * Returns a human-readable language name suitable for injection into
 * AI system prompts (e.g. "Icelandic", "English", "German").
 *
 * Strategy:
 *  1. Check for language-specific Unicode character blocks / letters.
 *     Icelandic has distinctive characters (þ ð æ ö á é í ó ú ý Þ Ð Æ)
 *     that don't appear in other Latin-script languages.
 *  2. Fall back to "English" for plain Latin text.
 *
 * Extend the SIGNATURES table to add more languages as needed.
 */

interface LanguageSignature {
    name: string;
    /** Regex that matches characters/patterns unique to this language */
    pattern: RegExp;
    /** Minimum number of matches required for confident detection */
    minMatches: number;
}

const SIGNATURES: LanguageSignature[] = [
    // Icelandic — þ/Þ (thorn), ð/Ð (eth), and accented vowels (á é í ó ú ý æ ö)
    // These characters are essentially unique to Icelandic in normal text.
    {
        name: 'Icelandic',
        pattern: /[þÞðÐæÆ]|[áéíóúýÁÉÍÓÚÝ]/g,
        minMatches: 2,
    },
    // Norwegian / Danish — øØ and åÅ  (ø without thorn/eth → not Icelandic)
    {
        name: 'Norwegian',
        pattern: /[øØåÅ]/g,
        minMatches: 3,
    },
    // Swedish — åÅ + äÄ + öÖ
    {
        name: 'Swedish',
        pattern: /[åÅäÄöÖ]/g,
        minMatches: 3,
    },
    // German — üÜ + ßẞ
    {
        name: 'German',
        pattern: /[üÜßẞ]/g,
        minMatches: 2,
    },
    // French — common accented vowels + cedilla, without Nordic chars
    {
        name: 'French',
        pattern: /[àâçèêëîïôùûüœæ]/gi,
        minMatches: 3,
    },
    // Spanish — inverted punctuation + ñ + accented vowels
    {
        name: 'Spanish',
        pattern: /[ñÑ¿¡]|[áéíóú]/gi,
        minMatches: 2,
    },
    // Arabic script
    {
        name: 'Arabic',
        pattern: /[\u0600-\u06FF]/g,
        minMatches: 5,
    },
    // Cyrillic script (Russian, Bulgarian, etc.)
    {
        name: 'Russian',
        pattern: /[\u0400-\u04FF]/g,
        minMatches: 5,
    },
    // CJK (Chinese/Japanese/Korean) — broad check; sufficient for prompt routing
    {
        name: 'Chinese',
        pattern: /[\u4E00-\u9FFF]/g,
        minMatches: 5,
    },
    // Japanese kana
    {
        name: 'Japanese',
        pattern: /[\u3040-\u309F\u30A0-\u30FF]/g,
        minMatches: 3,
    },
];

/**
 * Detect the primary language of `text`.
 *
 * Returns a human-readable name ("Icelandic", "English", …).
 * Defaults to "English" when no signature matches.
 */
export function detectLanguage(text: string): string {
    if (!text || text.trim().length === 0) return 'English';

    // Evaluate all signatures; pick the one with the most matches
    // (handles mixed-script edge cases by choosing the dominant one).
    let bestName = 'English';
    let bestCount = 0;

    for (const sig of SIGNATURES) {
        // Reset lastIndex before exec loop (global regex retains state)
        const re = new RegExp(sig.pattern.source, sig.pattern.flags.includes('g') ? sig.pattern.flags : sig.pattern.flags + 'g');
        const matches = text.match(re);
        const count = matches?.length ?? 0;

        if (count >= sig.minMatches && count > bestCount) {
            bestCount = count;
            bestName = sig.name;
        }
    }

    return bestName;
}

/**
 * Returns true when text appears to be in the given language.
 */
export function isLanguage(text: string, language: string): boolean {
    return detectLanguage(text) === language;
}
