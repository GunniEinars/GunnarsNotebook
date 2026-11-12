/**
 * Which project is this communication about?
 *
 * The app has to answer this BEFORE any project reasoning, and the answer has
 * four values, never three collapsed into one (the `ProjectScopeState` lesson):
 * `trusted`, `ambiguous`, `unresolved`, `none`.
 *
 * The cost of getting it wrong is asymmetric and severe. A missed association
 * costs a message nobody looked at — recoverable, invisible. A WRONG one
 * attaches an inference to the wrong project's contractual record, and the PM
 * approves it believing it came from their own correspondence. So every rule here
 * is the conservative one: a single weak signal never resolves, two real
 * candidates are always surfaced rather than ranked away, and a message nothing
 * points at is recorded silently rather than queued for classification.
 *
 * Deterministic first, and only deterministic: no model call runs before an
 * association is `trusted`, so an ambiguous message cannot be reasoned about at
 * all, let alone mutated from (§46).
 */

import {
  matchAllTextToProjects,
  type ProjectRef,
  type ProjectTextCandidate,
} from '../projectTextMatch';
import type { AssociationSource, AssociationState } from './types';

/** One project the evidence could mean, with why. */
export interface AssociationCandidate {
  projectId: string;
  projectName: string;
  matchedOn: string;
  source: AssociationSource;
}

export interface AssociationResult {
  state: Exclude<AssociationState, 'none'>;
  projectId: string | null;
  candidates: AssociationCandidate[];
  /** A human-readable sentence about what the evidence was. Never model prose. */
  evidence: string;
  source: AssociationSource;
}

export interface AssociationInput {
  subject: string;
  body: string;
  senderEmail: string;
  senderName: string;
  /** Provider thread identity ('' when the provider gave none). */
  threadId: string;
  projects: ProjectRef[];
  /** sender email/name → projects whose correspondence already contains them. */
  knownContacts: Map<string, string[]>;
  /** threadId → projectId, from previously CONFIRMED associations. */
  threadProjects: Map<string, string>;
  /**
   * Register references found in the text, already resolved against REAL rows:
   * `{ reference: 'RFI-031', projectId }`. Two projects holding an RFI-031
   * produce two entries — which is exactly the isolation guarantee, not an
   * inconvenience.
   */
  entityProjects: Array<{ reference: string; projectId: string; projectName: string }>;
  /**
   * A decision the PM already made about THIS message (or its thread). Outranks
   * every signal: a human answer is not evidence to be weighed.
   */
  userDecision?: { state: AssociationState; projectId?: string | null } | null;
}

/**
 * Signals that identify the PROJECT (not merely a row inside some project).
 *
 * A mail that says "24017 Menningarhús" has named its project. A mail that says
 * "RFI-031" has named a ROW, and per-project numbering starts at 001 on every job,
 * so two live projects holding an `RFI-031` is the ordinary case rather than a
 * coincidence — treating that as a contradiction with the mail's own project
 * number would ask the PM a question about almost every project email.
 *
 * This is not a licence to guess: with NO project number or name, two projects
 * holding the reference is exactly the ambiguity §10 is about, and that case is
 * still refused below.
 */
const PROJECT_IDENTIFICATION_SOURCES: readonly AssociationSource[] = [
  'thread',
  'number',
  'name',
  'participant',
];

function toCandidate(c: ProjectTextCandidate): AssociationCandidate {
  return { projectId: c.projectId, projectName: c.projectName, matchedOn: c.matchedOn, source: c.tier };
}

/**
 * Decide one communication's project association.
 *
 * Pure: the caller does the IPC (projects, contacts, threads, references) so the
 * decision itself is unit-testable without a backend, which is the only way the
 * isolation case can be proved rather than hoped for.
 */
export function associateCommunication(input: AssociationInput): AssociationResult {
  // A human decision outranks everything, including contradictory text: the PM
  // was asked and answered, and re-litigating that on every poll is how the same
  // question gets asked forever.
  if (input.userDecision && input.userDecision.state !== 'unresolved') {
    if (input.userDecision.state === 'none' || !input.userDecision.projectId) {
      return {
        state: 'unresolved',
        projectId: null,
        candidates: [],
        evidence: 'Not project-related',
        source: 'user',
      };
    }
    return {
      state: 'trusted',
      projectId: input.userDecision.projectId,
      candidates: [],
      evidence: 'Confirmed by the user',
      source: 'user',
    };
  }

  /** projectId → strongest candidate seen for that project. */
  const byProject = new Map<string, AssociationCandidate>();
  const add = (candidate: AssociationCandidate) => {
    const existing = byProject.get(candidate.projectId);
    if (!existing || strengthOf(candidate.source) < strengthOf(existing.source)) {
      byProject.set(candidate.projectId, candidate);
    } else if (existing.source === candidate.source && existing.matchedOn !== candidate.matchedOn) {
      // Same project and same strength by a second route: keep the first, but the
      // second reason is worth knowing about.
      existing.matchedOn = `${existing.matchedOn}; ${candidate.matchedOn}`;
    }
  };

  // 1. Thread memory: a confirmed `thread → project` is inherited. §13 — the
  //    whole point is that the PM is never asked the same question twice.
  const threadProject = input.threadId ? input.threadProjects.get(input.threadId) : undefined;
  if (threadProject) {
    const known = input.projects.find((p) => p.id === threadProject);
    if (known) {
      add({
        projectId: known.id,
        projectName: known.name,
        matchedOn: 'this thread was already linked to this project',
        source: 'thread',
      });
    }
  }

  // 2. The project's own name/number/abbreviation/contact, via the shared engine.
  for (const c of matchAllTextToProjects(
    input.subject,
    input.body,
    input.senderEmail,
    input.senderName,
    input.projects,
    input.knownContacts,
  )) {
    add(toCandidate(c));
  }

  // 3. A register reference the message names ("RFI-031"), resolved against real
  //    rows. Two projects containing that reference produce two candidates — the
  //    ambiguity is surfaced, never resolved by picking one.
  for (const ref of input.entityProjects) {
    add({
      projectId: ref.projectId,
      projectName: ref.projectName,
      matchedOn: `${ref.reference} exists on this project`,
      source: 'entity',
    });
  }

  const candidates = [...byProject.values()].sort((a, b) => strengthOf(a.source) - strengthOf(b.source));
  if (candidates.length === 0) {
    return { state: 'unresolved', projectId: null, candidates: [], evidence: 'No project signal', source: 'none' };
  }

  const describe = (list: AssociationCandidate[]) => list.map((c) => `${c.projectName} (${c.matchedOn})`).join('; ');
  const distinct = (list: AssociationCandidate[]) => [...new Set(list.map((c) => c.projectId))];

  // ── 1. The message's OWN identification of the project ───────────────────
  //
  // Two of these disagreeing is a real question ("24017" in the subject, a
  // different project's name in the body), and one of them alone decides it.
  const textual = candidates.filter((c) => PROJECT_IDENTIFICATION_SOURCES.includes(c.source));
  const textualProjects = distinct(textual);
  if (textualProjects.length > 1) {
    return {
      state: 'ambiguous',
      projectId: null,
      candidates,
      evidence: describe(textual),
      source: textual[0].source,
    };
  }
  if (textualProjects.length === 1) {
    const winner = textual.find((c) => c.projectId === textualProjects[0])!;
    return {
      state: 'trusted',
      projectId: winner.projectId,
      candidates,
      evidence: `${winner.projectName} — ${winner.matchedOn}`,
      source: winner.source,
    };
  }

  // ── 2. No project named: a REGISTER REFERENCE, resolved against real rows ─
  //
  // This is where the isolation guarantee lives. `RFI-031` existing in two
  // projects is two candidates and a question, never a coin flip.
  const entities = candidates.filter((c) => c.source === 'entity');
  const entityProjects = distinct(entities);
  if (entityProjects.length > 1) {
    return {
      state: 'ambiguous',
      projectId: null,
      candidates,
      evidence: describe(entities),
      source: 'entity',
    };
  }
  if (entityProjects.length === 1) {
    const winner = entities[0];
    return {
      state: 'trusted',
      projectId: winner.projectId,
      candidates,
      evidence: `${winner.projectName} — ${winner.matchedOn}`,
      source: 'entity',
    };
  }

  // ── 3. An abbreviation people actually type ──────────────────────────────
  const abbreviation = candidates.find((c) => c.source === 'abbreviation');
  if (abbreviation) {
    return {
      state: 'trusted',
      projectId: abbreviation.projectId,
      candidates,
      evidence: `${abbreviation.projectName} — ${abbreviation.matchedOn}`,
      source: 'abbreviation',
    };
  }

  // ── 4. A genuine signal, never an identification ─────────────────────────
  //
  // A single distinctive WORD from a project name, or a sender who already
  // corresponds on one: enough to record "this probably concerns X" and never
  // enough to start proposing changes to X's records.
  return {
    state: 'unresolved',
    projectId: null,
    candidates,
    evidence: `Weak signal only: ${describe(candidates)}`,
    source: candidates[0].source,
  };
}

/**
 * Strength of a signal. Lower is stronger, and the order is the product's, not a
 * numeric convenience: a human's answer, then the provider's own thread identity,
 * then how Verkís files work (project number), then a reference to a real row,
 * then a full name, then an abbreviation people actually type, then the weak
 * half.
 *
 * The five tiers the text engine produces are numbered HERE once, and
 * `association.test.ts` asserts the text engine's own local ordering agrees with
 * this table — two orderings of one domain concept drift exactly the way
 * `taskStatus.ts` and `riskStatus.ts` exist to prevent.
 */
const ASSOCIATION_SIGNAL_STRENGTH: Record<AssociationSource, number> = {
  user: 0,
  thread: 5,
  number: 10,
  name: 20,
  // A participant is the project's OWN client/consultant/supplier, derived from
  // its canonical contacts and observed correspondence. It identifies the
  // project (which is why it sits with `name`, not with `contact`), but a little
  // below the project's own name. Two projects claiming the same participant is
  // two candidates and a question, never a silent choice.
  participant: 22,
  // `entity` sits BELOW every way a message can identify its own PROJECT, and
  // that placement is load-bearing rather than cosmetic.
  //
  // It used to sit at 15 — above `name` — which silently discarded the project's
  // own identification. `add()` keeps the strongest candidate per project, so a
  // mail saying "RE: RFI-031 — Menningarhús" produced two candidates for
  // Menningarhús: `name` (20) and `entity` (15). The entity won, the name was
  // thrown away, the `PROJECT_IDENTIFICATION_SOURCES` filter below found nothing,
  // and the decision fell through to the row-reference branch — where `RFI-031`
  // also existing on another project makes the answer AMBIGUOUS.
  //
  // Per-project RFI numbering restarts at 001 on every job, so that is not an
  // edge case; it is the ordinary shape of a real email. The module's own doc
  // comment states the rule ("the message's OWN identification of the project"
  // decides first, and a register reference is consulted only when no project was
  // named) — the table simply contradicted it. Now it does not.
  entity: 25,
  abbreviation: 30,
  contact: 40,
  token: 50,
  none: 99,
};

function strengthOf(source: AssociationSource): number {
  return ASSOCIATION_SIGNAL_STRENGTH[source] ?? ASSOCIATION_SIGNAL_STRENGTH.token;
}

/** Candidates as the JSON stored on the communication row. */
export function serializeCandidates(candidates: AssociationCandidate[]): string {
  return JSON.stringify(candidates.slice(0, 8));
}

export function parseCandidates(json: string | null | undefined): AssociationCandidate[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c) => c && typeof c === 'object' && typeof c.projectId === 'string')
      .map((c) => ({
        projectId: String(c.projectId),
        projectName: String(c.projectName ?? ''),
        matchedOn: String(c.matchedOn ?? ''),
        source: (c.source ?? 'token') as AssociationSource,
      }));
  } catch {
    return [];
  }
}
