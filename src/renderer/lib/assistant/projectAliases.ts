/**
 * PROJECT ALIASES — the shorthand people actually type, pointing AT canonical
 * projects.
 *
 * WHY THIS EXISTS
 *
 * Nobody writes "Menningarhús í Skagafirði" in a subject line. They write
 * "M-hús, brunahólfun í kjallara", and Gunnar says "m-húsið". The canonical
 * name-matching engine already understands a great deal of that (see
 * `projectTextMatch.ts`: number → name → abbreviation read FROM the text →
 * known sender → distinctive word, with the Icelandic definite-article fold),
 * and it must always be tried FIRST — an alias store is not a second set of
 * project names.
 *
 * What the engine cannot derive is a genuinely non-obvious nickname ("G9",
 * "Skagafjörður-verkefnið"), and a nickname that only a person can confirm. That
 * is what lives here, with provenance:
 *
 *   user      a person confirmed it ("m-húsið er Menningarhús"). The strongest
 *             source, and the only one allowed to MOVE an alias from one project
 *             to another.
 *   observed  the app saw the exact token in ≥2 messages that the canonical
 *             engine independently places on the same project. Stable observed
 *             references, per the release's alias rules.
 *   field     an existing project nickname field, when one is ever added.
 *
 * THE SAFETY RULE, ENFORCED IN RUST
 *
 * One alias key maps to at most one project, and only a `user` source may
 * replace an existing mapping. Two mappings for one alias is exactly the
 * ambiguity that would force a guess about which project "m-húsið" is — and the
 * release's answer to ambiguity is to ask, never to guess. An unrecognised
 * shorthand therefore resolves to NOTHING, the assistant says it does not know,
 * and the user's answer is learned as a `user` alias.
 *
 * INVALIDATION
 *
 * Deleting the project deletes its aliases (FK cascade). A person's later
 * confirmation REPLACES a mapping (one key, one project), and that is currently
 * the only way an alias moves or disappears — there is deliberately no
 * delete-shaped tool, because removing a memory row is not something a model
 * should be offered; when a UI action for it exists it belongs beside the
 * project's own settings, not in the assistant's tool catalogue.
 */

import { ipc } from '../ipc';
import type { AssistantAlias } from '../bindings';
import { appWarn } from '../../store/useLogStore';
import { encodeEvidenceValue } from '../evidence/serialize';
import { foldDefinite } from './identity';

/**
 * The comparison key for an alias.
 *
 * Separators, case and the Icelandic definite article carry no meaning for a
 * shorthand: "m-húsið", "M-Hús" and "m hús" are one key. Accents DO carry
 * meaning and are never stripped — the same rule `teamRollup.ts` applies to
 * people's names, and for the same reason: "mhus" is not obviously "m-hús" and
 * should not silently be treated as it.
 */
export function aliasKeyFor(alias: string): string {
  return String(alias ?? '')
    .toLowerCase()
    .replace(/[\s\-_.,;:!?()[\]{}/\\"'|]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(foldDefinite)
    .join('');
}

/**
 * A shorthand worth remembering.
 *
 * Two characters, not three: project CODES are real ("G9"), and the matching
 * rule already makes short keys safe — anything under four characters must BE
 * the whole text, never a substring of it (`aliasesMentionedIn`). The floor
 * exists to reject a stray letter, not to reject a project code.
 */
export const MIN_ALIAS_CHARS = 2;

/**
 * Every alias this text mentions.
 *
 * Whole-token aliases must match the ENTIRE squashed text ("g9" alone); longer
 * ones may appear inside it ("mhús" in "lokaðu rfi á mhús"). The length gate is
 * what stops a two-character key from matching half the vocabulary.
 */
export function aliasesMentionedIn(text: string, aliases: AssistantAlias[]): AssistantAlias[] {
  const squashed = aliasKeyFor(text);
  if (!squashed) return [];
  const out: AssistantAlias[] = [];
  for (const row of aliases) {
    const key = String(row.aliasKey ?? '');
    if (!key) continue;
    if (key.length >= 4 ? textMentionsAliasKey(text, key) : squashed === key) {
      out.push(row);
    }
  }
  return out;
}

/**
 * Does `text` contain the alias as WHOLE WORDS?
 *
 * True when some run of consecutive words — normalised exactly as
 * `aliasKeyFor` normalises (case, separators, the definite article) and joined —
 * equals the key. So "M-hús", "m hús", "mhús" and "M-húsið" all mention
 * `m-húsið`.
 *
 * It replaced a containment test on the whole text with every separator
 * removed, which ran words together: "fram húsinu" squashed to `framhus` and so
 * "mentioned" the alias `mhus` (the 3.67.1 review). A false mention is not
 * harmless here — it is evidence for which project a message belongs to, and
 * the input to LEARNING an alias.
 */
export function textMentionsAliasKey(text: string, key: string): boolean {
  if (!key) return false;
  const words = String(text ?? '')
    .toLowerCase()
    .replace(/[\s\-_.,;:!?()[\]{}/\\"'|]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(foldDefinite);
  for (let i = 0; i < words.length; i++) {
    let run = '';
    for (let j = i; j < words.length && run.length < key.length; j++) {
      run += words[j];
      if (run === key) return true;
    }
  }
  return false;
}

export async function loadProjectAliases(projectId?: string): Promise<AssistantAlias[]> {
  try {
    return (await ipc.assistantAlias.list(projectId)) ?? [];
  } catch (e) {
    // Aliases are an enhancement to retrieval; a failure degrades to "no
    // aliases known", never to a broken search.
    appWarn('[Assistant]', 'Could not load project aliases', { error: String(e) });
    return [];
  }
}

export interface RememberAliasInput {
  projectId: string;
  alias: string;
  source: 'user' | 'observed' | 'field';
  evidence: string;
  sourceCommunicationId?: string;
}

/**
 * Persist one alias. Refusals (an observed alias trying to move an existing
 * mapping) come back as `null` with the reason logged — the caller's next move
 * is to ASK the user, not to force it.
 */
export async function rememberAlias(input: RememberAliasInput): Promise<AssistantAlias | null> {
  const key = aliasKeyFor(input.alias);
  if (!input.projectId || key.length < MIN_ALIAS_CHARS) return null;
  try {
    return await ipc.assistantAlias.upsert({
      projectId: input.projectId,
      alias: input.alias.trim(),
      aliasKey: key,
      source: input.source,
      evidence: input.evidence,
      sourceCommunicationId: input.sourceCommunicationId,
    });
  } catch (e) {
    appWarn('[Assistant]', 'An alias was not stored', {
      alias: input.alias,
      projectId: input.projectId,
      reason: String(e),
    });
    return null;
  }
}

/**
 * Should this token be learned as an OBSERVED alias?
 *
 * Pure, so the rule is testable without a mailbox. It is deliberately strict —
 * the release says "ask rather than permanently learning a bad alias", so an
 * observed alias is only written when the evidence is already association-grade:
 * at least two DIFFERENT messages name the token, and every one of them is
 * independently placed on the same ONE project by the canonical engine (a
 * project number, full name or abbreviation match — never the weak token tier).
 */
export interface ObservedAliasInput {
  token: string;
  /** For each matching message: the single project the canonical engine placed it on, or null. */
  placements: Array<{ projectId: string | null; communicationId: string }>;
}

export function shouldLearnObservedAlias(input: ObservedAliasInput): { projectId: string } | null {
  const token = String(input.token ?? '').trim();
  if (aliasKeyFor(token).length < MIN_ALIAS_CHARS) return null;
  const ids = input.placements.map((p) => p.projectId).filter((id): id is string => !!id);
  if (ids.length < 2 || ids.length !== input.placements.length) return null;
  const distinct = [...new Set(ids)];
  if (distinct.length !== 1) return null;
  return { projectId: distinct[0] };
}

/**
 * The one-line rendering used in the assistant context block.
 *
 * An OBSERVED alias is learned from message text, so the token itself is
 * untrusted: it goes through the ONE encoding contract, and `(confirmed)` —
 * which states that a HUMAN confirmed the mapping — is the application's word
 * and can never come out of an alias.
 */
export function renderAliasLine(aliases: AssistantAlias[]): string {
  if (aliases.length === 0) return '';
  const byProject = new Map<string, string[]>();
  for (const a of aliases) {
    const list = byProject.get(a.projectId) ?? [];
    list.push(`"${encodeEvidenceValue(a.alias, 60)}"${a.source === 'user' ? ' (confirmed)' : ''}`);
    byProject.set(a.projectId, list);
  }
  return [...byProject.values()].map((list) => list.slice(0, 6).join(', ')).join('; ');
}
