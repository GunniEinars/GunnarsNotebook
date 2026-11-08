/**
 * WHO IS PROPOSED TO OWN THIS TASK — and how far can the APP prove it?
 *
 * The task register has ONE ownership representation: the free-text
 * `tasks.assignee` column (`teamRollup.ts` matches it to a contact by name).
 * There is no `assigneeContactId`, no personnel graph and no responsibility
 * record. This module does NOT create one. It answers a smaller, honest
 * question about a REVIEWED task plan:
 *
 *   • explicit   — the USER named this person, in the RELIABLE instruction half
 *                  of their turn, in a clause that clearly describes THIS task;
 *   • suggested  — the MODEL proposed them; the user confirms them by
 *                  approving the plan (never an assertion of duty);
 *   • unassigned — no owner was proposed.
 *
 * A name somewhere in the message is NOT an assignment. A multi-task request
 * associates an owner only through the clause that carries the task text
 * ("1) Steypa – ábyrgð Anna; 2) Málun – ábyrgð Jón"). A single-task plan is the
 * one unambiguous case. Pasted email/document bodies are excluded by the
 * caller (`splitInstructionAndContent`) before this module sees the text.
 *
 * WHY CONTACT MEMBERSHIP IS NOT "SUPPORTED"
 *
 * A project contact list says who has corresponded or been recorded on a
 * project. It does not say who is RESPONSIBLE for a particular task. The
 * release that motivated this module is explicit about that trap: a project
 * manager, client representative, reviewer or document author appearing in the
 * address book must never silently become the owner of work. So a resolved
 * contact is reported as a FACT ("known contact, linked to this project") next
 * to a SUGGESTION — never promoted to `explicit`, and never persisted without
 * the user's plan approval.
 *
 * Failure directions:
 *   • a failed contact read is reported as unavailable, never "not a contact";
 *   • an unknown or other-project contact is still a suggestion (a real person
 *     may simply not be in the register), never a refusal to name them;
 *   • ambiguity is the ENFORCED decision (`ambiguousOwner`), passed in by the
 *     caller, so the card and the write gate cannot disagree;
 *   • every provenance key is CLEARED before the app recomputes it, so a model
 *     cannot claim "explicit", "you asked for owners" or "ambiguous".
 *
 * Pure: no IPC, no store, no model. The caller supplies the contacts it read.
 */

import { resolvePersonIdentity, personNamesLikelySame, type ContactLike } from '../assistant/identity';
import { readOwnerAssignments } from './taskRequestedFields';

/**
 * Every model-supplied key that could otherwise masquerade as an app-authored
 * ownership decision. The proposal payload comes from the model, so these must
 * be cleared before the app recomputes them — a model must never be able to say
 * "the user asked for owners", "this is explicit", or "this contact is
 * ambiguous". ONE list, used by the annotator and by the batch apply.
 */
export const OWNER_PROVENANCE_PAYLOAD_KEYS = [
  'ownerProvenance',
  'ownerNote',
  'ownerKnownContact',
  'ownerInProject',
  'ownerAmbiguous',
  'ownerConflict',
  'ownerRequired',
] as const;

export type OwnerProvenance = 'explicit' | 'suggested' | 'unassigned';

export interface OwnerContactRow {
  id?: unknown;
  name?: unknown;
  email?: unknown;
  company?: unknown;
  isInternal?: unknown;
  /** `project_contacts.projects` is a JSON array string (or an array). */
  projects?: unknown;
}

export interface OwnerAssessment {
  provenance: OwnerProvenance;
  /** App-authored, user-visible provenance phrase. Never model prose. */
  note: string;
  /** True only when the proposed name resolves to exactly ONE contact. */
  knownContact?: boolean;
  /**
   * True when that contact is linked to the plan's project. `undefined` when
   * there is no project context or the contact was not uniquely resolved.
   */
  inProject?: boolean;
  /** The name matches more than one contact. */
  ambiguous?: boolean;
  /** The user named a DIFFERENT person in their own request (a conflict). */
  conflict?: boolean;
}

function projectIdsOf(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v ?? '').trim()).filter(Boolean);
    } catch {
      return [];
    }
  }
  return [];
}

/** Turn the raw `contact:list` rows into the resolver's own shape. */
export function contactFactsFromRows(rows: readonly OwnerContactRow[] | undefined): ContactLike[] {
  const out: ContactLike[] = [];
  for (const row of rows ?? []) {
    const name = String(row?.name ?? '').trim();
    if (!name) continue;
    out.push({
      id: String(row?.id ?? ''),
      name,
      email: String(row?.email ?? ''),
      ...(row?.company ? { company: String(row.company) } : {}),
      ...(row?.isInternal === true ? { isInternal: true } : {}),
      projectIds: projectIdsOf(row?.projects),
    });
  }
  return out;
}

/**
 * Does the user's request ask for owners on the tasks at all?
 *
 * Deliberately narrow: a responsibility LABEL followed by one person (handled
 * by `readRequestedTaskFields`) is not this. This is the plural/every-task
 * demand ("with owners", "assign an owner to each task", "með
 * ábyrgðarmönnum"). It changes PRESENTATION only — a missing owner is
 * highlighted, never invented and never blocked.
 *
 * Icelandic boundaries use `(?<!\p{L})` … `(?!\p{L})`, never `\b`: `\b` is
 * ASCII-only and never fires after ð/á/ö.
 */
const OWNER_REQUIREMENT: RegExp[] = [
  /(?<![\p{L}\d])(?:with|including)\s+(?:an?\s+|the\s+)?(?:owners?|assignees?)(?![\p{L}\d])/iu,
  /(?<![\p{L}\d])assign\s+(?:an?\s+)?(?:owner|assignee)(?![\p{L}\d])/iu,
  /(?<![\p{L}\d])(?:owners?|assignees?)\s+(?:are|is)\s+(?:required|mandatory)(?![\p{L}\d])/iu,
  /(?<![\p{L}\d])(?:each|every)\s+(?:task|one)(?![\p{L}\d])[^.\n]{0,60}(?:owner|assignee)(?![\p{L}\d])/iu,
  /(?<![\p{L}\d])með\s+(?:ábyrgðarmönnum|eigendum)(?![\p{L}\d])/iu,
  /(?<![\p{L}\d])(?:hver(?:jum)?|hvert)\s+verk\p{L}*[^.\n]{0,40}(?:ábyrgðarmaður|eigandi)(?![\p{L}\d])/iu,
  /(?<![\p{L}\d])ábyrgðarmaður\s+(?:á|fyrir)\s+hver\p{L}*(?![\p{L}\d])/iu,
  /(?<![\p{L}\d])(?:tilgreina|skrá)\s+ábyrgðarmann(?![\p{L}\d])/iu,
];

export function detectOwnerRequirement(message: string | undefined): boolean {
  const text = String(message ?? '');
  if (!text.trim()) return false;
  return OWNER_REQUIREMENT.some((pattern) => pattern.test(text));
}

export interface AssessOwnerInput {
  assignee: string | undefined;
  /**
   * The AUTHORITATIVE operator-instruction half of the turn — never the full
   * typed message (which may contain pasted documents), never a model prompt.
   */
  userMessage: string | undefined;
  contacts: readonly ContactLike[];
  /** False when the contact read FAILED — never reported as "not a contact". */
  contactsKnown?: boolean;
  projectId?: string;
  /** The title of the task this owner is proposed for, for association. */
  taskTitle?: string;
  /** How many tasks the reviewed plan contains. */
  planItemCount?: number;
  /**
   * The ENFORCED ambiguity decision (`ambiguousOwner(...).length > 1`). Passed
   * in so display and persistence cannot disagree; this module has no second
   * ambiguity rule.
   */
  ownerIsAmbiguous?: boolean;
}

const MAX_NOTE_NAME = 60;

function shortName(name: string): string {
  const text = String(name ?? '').trim();
  return text.length > MAX_NOTE_NAME ? `${text.slice(0, MAX_NOTE_NAME - 1)}…` : text;
}

function quotedNames(names: readonly string[]): string {
  const picked = names.slice(0, 2).map((name) => `"${shortName(name)}"`);
  return names.length > 2 ? `${picked.join(', ')}…` : picked.join(' or ');
}

/** Words that carry no task identity, so they cannot prove association. */
const TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'with', 'from', 'this', 'that', 'task', 'tasks',
  'og', 'eða', 'fyrir', 'með', 'við', 'að', 'í', 'á', 'um', 'verk', 'verkþáttur',
  'verkþætti', 'verkþættir', 'verkþátta', 'þessa', 'þessum', 'þetta',
]);

function titleWords(text: string | undefined): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 1 && !TITLE_STOPWORDS.has(word));
}

/**
 * Is this owner clause clearly about THIS task?
 *
 * The acceptance rule is strict: a name somewhere in the instruction is not an
 * assignment. The clause must name the task (full title, or at least two
 * distinctive words, or the single distinctive word of a short title). A
 * single-task plan is the one unambiguous case: the only task is the subject of
 * the whole instruction.
 *
 * This is deliberately conservative — a paraphrase of the task title that the
 * model wrote, rather than the user, will NOT become `explicit`.
 */
function associatedWithTask(
  clause: string,
  taskTitle: string | undefined,
  planItemCount: number | undefined
): boolean {
  if ((planItemCount ?? 0) === 1) return true;
  const title = String(taskTitle ?? '').trim();
  if (!title) return false;
  const clauseNorm = String(clause ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const titleNorm = title.toLowerCase().replace(/\s+/g, ' ').trim();
  if (titleNorm.length >= 4 && clauseNorm.includes(titleNorm)) return true;
  const wanted = titleWords(title);
  if (wanted.length === 0) return false;
  const present = new Set(titleWords(clause));
  const overlap = wanted.filter((word) => present.has(word));
  if (wanted.length === 1) return overlap.length === 1 && wanted[0].length >= 5;
  return overlap.length >= 2;
}

/**
 * Classify ONE proposed owner for display. It never changes the value and
 * never decides authority; the reviewed plan remains the only source applied.
 */
export function assessProposedOwner(input: AssessOwnerInput): OwnerAssessment {
  const assignee = String(input.assignee ?? '').trim();
  if (!assignee) {
    return { provenance: 'unassigned', note: 'not specified' };
  }

  // The ONE enforced ambiguity rule. If the executor will block this owner,
  // the card says so; there is no second algorithm here.
  if (input.ownerIsAmbiguous === true) {
    return {
      provenance: 'suggested',
      note: 'suggested — this name matches more than one contact; confirm the right one',
      ambiguous: true,
    };
  }

  const assignments = readOwnerAssignments(input.userMessage);
  const namedNames = Array.from(new Set(assignments.flatMap((entry) => entry.names)));
  if (namedNames.length > 0) {
    const matched = assignments.filter((entry) =>
      entry.names.some((name) => personNamesLikelySame(name, assignee))
    );
    if (matched.length === 0) {
      return {
        provenance: 'suggested',
        note: `suggested — you named ${quotedNames(namedNames)}`,
        conflict: true,
      };
    }
    const matchedAmbiguous = matched.some(
      (entry) =>
        entry.ambiguous && entry.names.some((name) => personNamesLikelySame(name, assignee))
    );
    if (matchedAmbiguous) {
      // ONE label yielded several people ("Anna eða Jón") — the request did not
      // settle a single owner for the task.
      return {
        provenance: 'suggested',
        note: `suggested — you named more than one person for this task (${quotedNames(
          matched.flatMap((entry) => entry.names)
        )}); confirm one`,
        ambiguous: true,
      };
    }
    const associated = matched.some((entry) =>
      associatedWithTask(entry.text, input.taskTitle, input.planItemCount)
    );
    if (associated) return { provenance: 'explicit', note: 'from your request' };
    return {
      provenance: 'suggested',
      note: 'suggested — this name appears in your request but is not clearly attached to this task; confirm',
    };
  }

  if (input.contactsKnown === false) {
    return {
      provenance: 'suggested',
      note: 'suggested — confirm (the contact list could not be read)',
    };
  }

  const identity = resolvePersonIdentity(assignee, [...input.contacts], []);
  if (identity.state === 'ambiguous') {
    // Several contact RECORDS share this name. The stored value is the name
    // itself, so this is a display fact, not a reason to invent an identity.
    return {
      provenance: 'suggested',
      note: 'suggested — confirm (a known contact name with more than one record)',
      knownContact: true,
    };
  }
  if (identity.state === 'resolved') {
    const person = identity.person;
    const linked = input.projectId ? person.projectIds.includes(input.projectId) : undefined;
    const known = Boolean(person.contactId);
    if (linked === false) {
      return {
        provenance: 'suggested',
        note: 'suggested — known contact, but not linked to this project',
        knownContact: known,
        inProject: false,
      };
    }
    return {
      provenance: 'suggested',
      note: linked === true ? 'suggested — confirm (known project contact)' : 'suggested — confirm',
      knownContact: known,
      inProject: linked,
    };
  }

  return {
    provenance: 'suggested',
    note: 'suggested — not a known contact; confirm the name',
    knownContact: false,
  };
}
