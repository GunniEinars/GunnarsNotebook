/**
 * Which project is this communication about?
 *
 * Four answers, never three collapsed into one: `trusted` / `ambiguous` /
 * `unresolved` / `none`. The cost of being wrong is asymmetric — a missed
 * association costs a message nobody looked at, recoverable; a WRONG one
 * attaches an inference to the wrong project's contractual record and the PM
 * approves it believing it came from their own correspondence.
 *
 * So the load-bearing case here is project isolation: the same register
 * reference ("RFI-031") can exist on two projects, and that must surface as
 * ambiguity rather than be resolved by picking one. It is provable here because
 * the decision is pure — the caller does the IPC.
 */

import { describe, it, expect } from 'vitest';
import {
  associateCommunication,
  serializeCandidates,
  parseCandidates,
  type AssociationCandidate,
  type AssociationInput,
} from '../lib/communications/association';

const MENNINGARHUS = { id: 'A', name: 'Menningarhús í Skagafirði', projectNr: '24017' };
const OLGERDIN = { id: 'B', name: 'Ölgerðin Borgartúni', projectNr: '24018' };

function input(overrides: Partial<AssociationInput> = {}): AssociationInput {
  return {
    subject: '',
    body: '',
    senderEmail: 'gunnar@verkis.is',
    senderName: 'Gunnar Einarsson',
    threadId: '',
    projects: [],
    knownContacts: new Map(),
    threadProjects: new Map(),
    entityProjects: [],
    ...overrides,
  };
}

describe('one strong deterministic signal resolves the project', () => {
  it('trusts a project number in the subject', () => {
    const res = associateCommunication(
      input({
        subject: 'RE: 24017 Menningarhús — RFI-031',
        body: 'Sjá fylgiskjal.',
        projects: [MENNINGARHUS, OLGERDIN],
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('A');
    expect(res.source).toBe('number');
    expect(res.candidates).toHaveLength(1);
  });

  it('trusts a full project name when no number matches', () => {
    const res = associateCommunication(
      input({
        subject: 'Menningarhús í Skagafirði — samantekt',
        projects: [MENNINGARHUS, OLGERDIN],
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('A');
    expect(res.source).toBe('name');
  });

  it('refuses to choose when two projects are named', () => {
    const res = associateCommunication(
      input({
        subject: 'Menningarhús í Skagafirði og Ölgerðin Borgartúni',
        projects: [MENNINGARHUS, OLGERDIN],
      })
    );
    expect(res.state).toBe('ambiguous');
    expect(res.projectId).toBeNull();
    expect(res.candidates).toHaveLength(2);
  });
});

describe('project isolation: one reference on two projects is never resolved silently', () => {
  const entities = [
    { reference: 'RFI-031', projectId: 'A', projectName: MENNINGARHUS.name },
    { reference: 'RFI-031', projectId: 'B', projectName: OLGERDIN.name },
  ];

  it('surfaces both projects as ambiguous when nothing else points at one', () => {
    const res = associateCommunication(
      input({ subject: 'RFI-031 uppfærsla', projects: [MENNINGARHUS, OLGERDIN], entityProjects: entities })
    );
    expect(res.state).toBe('ambiguous');
    expect(res.state).not.toBe('trusted');
    expect(res.projectId).toBeNull();
    expect(res.candidates.map((c) => c.projectId).sort()).toEqual(['A', 'B']);
  });

  it('resolves the numbered project even while a second project owns the same reference', () => {
    // The brief that specified this module predicted `trusted A`; an earlier
    // implementation refused it as a contradiction between two "strong" signals.
    // That refusal was wrong for the product, and this test pins why:
    // per-project RFI numbering starts at 001 on every job, so two live projects
    // holding an `RFI-031` is the ORDINARY case. Refusing on it would ask the PM a
    // question about nearly every project email.
    //
    // The mail's own identification of its project ("24017") decides. The
    // reference is not evidence for B — B merely happens to number its RFIs the
    // same way — and B's rows are never even offered as candidates for it.
    const res = associateCommunication(
      input({
        subject: 'RE: 24017 — RFI-031 uppfærsla',
        projects: [MENNINGARHUS, OLGERDIN],
        entityProjects: entities,
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('A');
    expect(res.source).toBe('number');
    // Both candidates are still RECORDED — the evidence stays inspectable — but
    // exactly one entry per project, even though A was seen twice (number + entity).
    expect(res.candidates.map((c) => c.projectId).sort()).toEqual(['A', 'B']);
    expect(res.candidates.filter((c) => c.projectId === 'A')).toHaveLength(1);
    expect(res.candidates.filter((c) => c.projectId === 'B')).toHaveLength(1);
  });

  it('trusts the numbered project when the reference belongs to it alone', () => {
    const res = associateCommunication(
      input({
        subject: 'RE: 24017 — RFI-031 uppfærsla',
        projects: [MENNINGARHUS, OLGERDIN],
        entityProjects: [entities[0]],
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('A');
    expect(res.source).toBe('number');
    expect(res.candidates.filter((c) => c.projectId === 'A')).toHaveLength(1);
  });
});

describe('thread memory is inherited, never defended against the text', () => {
  it('trusts a confirmed thread with no other signal', () => {
    const res = associateCommunication(
      input({
        subject: 'Fundargerð — mánaðarleg',
        body: 'Sjá viðhengi.',
        threadId: 'T-9',
        threadProjects: new Map([['T-9', 'A']]),
        projects: [MENNINGARHUS, OLGERDIN],
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('A');
    expect(res.source).toBe('thread');
  });

  it('treats a contradicting project number as ambiguity, not as thread truth', () => {
    const res = associateCommunication(
      input({
        subject: 'RE: 24018 fundur',
        threadId: 'T-9',
        threadProjects: new Map([['T-9', 'A']]),
        projects: [MENNINGARHUS, OLGERDIN],
      })
    );
    expect(res.state).toBe('ambiguous');
    expect(res.state).not.toBe('trusted');
    expect(res.projectId).toBeNull();
  });
});

describe('a decision the PM already made outranks every signal', () => {
  it('takes the user answer even when the text names another project', () => {
    const res = associateCommunication(
      input({
        subject: 'Menningarhús í Skagafirði — samantekt',
        projects: [MENNINGARHUS, OLGERDIN],
        userDecision: { state: 'trusted', projectId: 'B' },
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('B');
    expect(res.source).toBe('user');
    expect(res.candidates).toEqual([]);
  });

  it('keeps "not project-related" answered, so the PM is never asked again', () => {
    const res = associateCommunication(
      input({
        subject: 'Menningarhús í Skagafirði — samantekt',
        projects: [MENNINGARHUS, OLGERDIN],
        userDecision: { state: 'none' },
      })
    );
    expect(res.state).toBe('unresolved');
    expect(res.projectId).toBeNull();
    expect(res.source).toBe('user');
    expect(res.candidates).toEqual([]);
  });
});

describe('a weak signal is recorded, never trusted', () => {
  it('records a distinctive-token match as unresolved', () => {
    const project = { id: 'A', name: 'Menningarhúsið í Skagafirði' };
    const res = associateCommunication(
      input({
        subject: 'Staða',
        body: 'Framvinda í Skagafirði hefur seinkað.',
        projects: [project],
      })
    );
    expect(res.state).toBe('unresolved');
    expect(res.projectId).toBeNull();
    expect(res.source).toBe('token');
    expect(res.candidates.length).toBeGreaterThan(0);
    expect(res.candidates[0].source).toBe('token');
  });
});

describe('nothing pointing at a project resolves to nothing', () => {
  it('records no candidates at all', () => {
    const res = associateCommunication(
      input({
        subject: 'Pizza fyrir alla',
        body: 'Kvöldverður á föstudaginn.',
        projects: [MENNINGARHUS, OLGERDIN],
      })
    );
    expect(res.state).toBe('unresolved');
    expect(res.projectId).toBeNull();
    expect(res.candidates).toEqual([]);
    expect(res.source).toBe('none');
  });
});

describe('the strength order agrees with the text engine MATCH_TIER_ORDER', () => {
  // `ASSOCIATION_SIGNAL_STRENGTH` (association.ts) and `MATCH_TIER_ORDER`
  // (projectTextMatch.ts) are two orderings of one domain concept, and neither
  // module can import the other's number without a cycle. So the guard is
  // behavioural: for the shared tiers, a text matching one project by a stronger
  // tier and another by a weaker one must resolve to the stronger one. A drift
  // between the two lists flips one of these, which is the point.
  //
  // The stronger tiers cannot be compared this way — number vs name is refused
  // as genuine ambiguity between the mail's OWN identifiers (`thread`/`number`/
  // `name`) — so each case pairs a resolving tier with the weak token tier.

  it('name beats a distinctive token', () => {
    const res = associateCommunication(
      input({
        subject: 'Menningarhús í Skagafirði — svör við Ölgerðin',
        projects: [MENNINGARHUS, OLGERDIN],
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('A');
    expect(res.source).toBe('name');
    // The weaker signal was SEEN and still lost — not absent from the evidence.
    expect(res.candidates.map((c) => c.projectId)).toContain('B');
  });

  it('number beats a distinctive token', () => {
    const res = associateCommunication(
      input({
        subject: 'RE: 24017 — Ölgerðin mál',
        projects: [MENNINGARHUS, OLGERDIN],
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('A');
    expect(res.source).toBe('number');
    expect(res.candidates.map((c) => c.projectId)).toContain('B');
  });

  it('an abbreviation beats a distinctive token', () => {
    const samraeming = { id: 'D', name: 'Samræming Hafnarfjarðar' };
    const res = associateCommunication(
      input({
        subject: 'M-hús samræming',
        projects: [MENNINGARHUS, samraeming],
      })
    );
    expect(res.state).toBe('trusted');
    expect(res.projectId).toBe('A');
    expect(res.source).toBe('abbreviation');
    expect(res.candidates.map((c) => c.projectId)).toContain('D');
  });
});

describe('candidate persistence', () => {
  const candidates: AssociationCandidate[] = [
    { projectId: 'A', projectName: 'Menningarhús í Skagafirði', matchedOn: 'project name', source: 'name' },
    { projectId: 'B', projectName: 'Ölgerðin Borgartúni', matchedOn: '"ölgerðin"', source: 'token' },
  ];

  it('round-trips candidates through the stored JSON', () => {
    expect(parseCandidates(serializeCandidates(candidates))).toEqual(candidates);
  });

  it('parses nothing out of nothing, or out of junk', () => {
    expect(parseCandidates('')).toEqual([]);
    expect(parseCandidates(null)).toEqual([]);
    expect(parseCandidates(undefined)).toEqual([]);
    expect(parseCandidates('{oops')).toEqual([]);
    expect(parseCandidates('{"projectId":"A"}')).toEqual([]);
  });

  it('caps what is stored', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...candidates[0], projectId: `P${i}` }));
    expect(JSON.parse(serializeCandidates(many))).toHaveLength(8);
  });
});

describe("the project's OWN identification is never discarded for a row reference", () => {
  /**
   * The bug this pins, found while adding project lifecycle.
   *
   * A mail reading `RE: RFI-031 — Menningarhús` names its project AND cites an
   * RFI number. Per-project numbering restarts at 001 on every job, so another
   * live project holding `RFI-031` is the ordinary case rather than a
   * coincidence — and this module is explicit about what must happen: the
   * message's own identification decides, and a register reference is consulted
   * only when no project was named.
   *
   * It did not happen. `ASSOCIATION_SIGNAL_STRENGTH` ranked `entity` above
   * `name`, and `add()` keeps ONE candidate per project — so the name candidate
   * for the named project was replaced by its entity candidate, the
   * identification filter found nothing, the decision fell through to the
   * row-reference branch and the answer came back AMBIGUOUS. A real email naming
   * its own project was filed as a question for the PM.
   */
  it('resolves on the name even when another project holds the same reference', () => {
    const result = associateCommunication(
      input({
        subject: 'RE: RFI-031 — Menningarhús í Skagafirði',
        body: 'Hér er svarið.',
        projects: [MENNINGARHUS, OLGERDIN],
        entityProjects: [
          { reference: 'RFI-031', projectId: 'A', projectName: 'Menningarhús í Skagafirði' },
          { reference: 'RFI-031', projectId: 'B', projectName: 'Ölgerðin Borgartúni' },
        ],
      }),
    );

    expect(result.state).toBe('trusted');
    expect(result.projectId).toBe('A');
    expect(result.source).toBe('name');
  });

  it('still refuses when NO project is named — that is where isolation lives', () => {
    // The same two references with no project name must remain ambiguous. This
    // pair of assertions is what makes the fix safe: the name decides when there
    // is one, and nothing decides when there is not.
    const result = associateCommunication(
      input({
        subject: 'RE: RFI-031',
        body: 'Hér er svarið.',
        projects: [MENNINGARHUS, OLGERDIN],
        entityProjects: [
          { reference: 'RFI-031', projectId: 'A', projectName: 'Menningarhús í Skagafirði' },
          { reference: 'RFI-031', projectId: 'B', projectName: 'Ölgerðin Borgartúni' },
        ],
      }),
    );

    expect(result.state).toBe('ambiguous');
    expect(result.projectId).toBeNull();
  });

  it('lets the project NUMBER decide, above everything else', () => {
    const result = associateCommunication(
      input({
        subject: 'RE: 24018 — kvittun',
        body: '',
        projects: [MENNINGARHUS, OLGERDIN],
      }),
    );
    expect(result.state).toBe('trusted');
    expect(result.projectId).toBe('B');
    expect(result.source).toBe('number');
  });
});
