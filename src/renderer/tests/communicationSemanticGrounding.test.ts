/**
 * Semantic entity grounding — the ten scenarios the release names, replayed.
 *
 * The canonical case, from the live register this was built against:
 *
 *   RFI-031  "Foundation detail clarification"
 *   question "Confirm reinforcement arrangement around lift pit."
 *
 *   email: "We checked the lift pit detail with the structural engineer. Use the
 *           arrangement shown on drawing A-402; no additional bars are required."
 *
 * That email names neither the reference nor the subject. Before this release
 * the candidate list came back EMPTY, the model correctly produced an
 * information-only finding, and the answer that was sitting in the mailbox was
 * unreachable. Retrieval now proposes candidates; the model still interprets;
 * the app still validates; authority still decides.
 *
 * Two properties are pinned throughout and are the whole safety story:
 *
 *   1. `collectEntityCandidates` only ever looks at rows of the ONE project it
 *      was given, so a similar RFI in another project can never be selected.
 *   2. Retrieval is a SHORTLIST. A ranker that always returns something teaches
 *      the model that every message is about something, so "no plausible
 *      candidate" stays a real, reachable answer.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { rankEntityCandidates, type RankableEntity } from '../lib/communications/candidateRanking';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

let rfiRows: any[] = [];
let deliverableRows: any[] = [];
let taskRows: any[] = [];
let riskRows: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'rfi:list':
      return rfiRows.filter((r) => r.projectId === args?.projectId);
    case 'deliverable_list':
      return deliverableRows.filter((r) => r.projectId === args?.projectId);
    case 'task:list':
      return taskRows.filter((r) => r.projectId === args?.projectId);
    case 'risk:list':
      return riskRows.filter((r) => r.projectId === args?.projectId);
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

const RFI_031 = 'aaaaaaaa-1111-4111-8111-111111111111';
const RFI_045 = 'bbbbbbbb-1111-4111-8111-111111111111';
const RFI_OTHER = 'cccccccc-1111-4111-8111-111111111111';
const AF_102 = 'dddddddd-1111-4111-8111-111111111111';

beforeEach(() => {
  rfiRows = [
    {
      id: RFI_031,
      projectId: PROJECT,
      rfiNo: 'RFI-031',
      subject: 'Foundation detail clarification',
      question: 'Confirm reinforcement arrangement around lift pit.',
      status: 'submitted',
    },
    {
      id: RFI_045,
      projectId: PROJECT,
      rfiNo: 'RFI-045',
      subject: 'Roof membrane specification',
      question: 'Which membrane class is required at the parapet upstand?',
      status: 'submitted',
    },
    {
      // The same subject in ANOTHER project. It must never be offered.
      id: RFI_OTHER,
      projectId: OTHER,
      rfiNo: 'RFI-031',
      subject: 'Foundation detail clarification',
      question: 'Confirm reinforcement arrangement around lift pit.',
      status: 'submitted',
    },
  ];
  deliverableRows = [
    {
      id: AF_102,
      projectId: PROJECT,
      code: 'AF-102',
      title: 'Burðarþolsteikningar',
      description: 'Load-bearing drawings for the lift pit and stair core',
      status: 'in_progress',
      plannedDue: 1_790_000_000_000,
    },
  ];
  taskRows = [
    { id: 'eeeeeeee-1111-4111-8111-111111111111', projectId: PROJECT, title: 'Steypa í lyftugryfju', status: 'in-progress' },
  ];
  riskRows = [
    { id: 'ffffffff-1111-4111-8111-111111111111', projectId: PROJECT, title: 'Seinkun á steypu vegna veðurs', status: 'open', riskScore: 16 },
  ];
  invoke.mockClear();
});

const collect = async (text: string, threadLinkedIds?: string[]) => {
  const { collectEntityCandidates } = await import('../lib/communications/entityCandidates');
  return collectEntityCandidates(PROJECT, text, threadLinkedIds ? { threadLinkedIds } : {});
};

const LIFT_PIT_EMAIL =
  'We checked the lift pit detail with the structural engineer. Use the arrangement shown on drawing A-402; no additional bars are required.';
const PROMISE_EMAIL = "We'll answer the lift-pit question tomorrow.";
const RETRACTION_EMAIL =
  'Ignore our previous response on the lift pit. The structural engineer is revising it.';

describe('1. the message names the reference explicitly', () => {
  it('offers that exact row, and ranks it first', async () => {
    const candidates = await collect('Please close RFI-031, the answer is in the attached memo.');
    expect(candidates[0].id).toBe(RFI_031);
    expect(candidates[0].label).toBe('RFI-031');
    expect(candidates[0].detail).toContain('names "RFI-031"');
  });
});

describe('2. the message never says RFI-031 but matches its question', () => {
  it('still offers the row — this is the whole point of the release', async () => {
    const candidates = await collect(LIFT_PIT_EMAIL);
    expect(candidates.map((c) => c.id)).toContain(RFI_031);
    expect(candidates[0].id).toBe(RFI_031);
    // The label is what the REGISTER shows, not the comparison form — the model
    // must see `RFI-031`, because that is what the PM sees on screen.
    expect(candidates[0].label).toBe('RFI-031');
    // The REASON travels with the row, so the model judges a relationship rather
    // than being handed an unexplained id.
    expect(candidates[0].detail).toContain('matched:');
    expect(candidates[0].detail).toMatch(/shared|shares/);
  });

  it('does not offer a different RFI whose wording does not match', async () => {
    // One shared content word ("required") is a coincidence and must not be
    // enough — see MIN_CANDIDATE_SCORE. This is the case that proves the floor.
    const candidates = await collect(LIFT_PIT_EMAIL);
    expect(candidates.map((c) => c.id)).not.toContain(RFI_045);
  });
});

describe('2b. a HEAVY paraphrase still grounds, and a change of subject does not', () => {
  it('finds the row from a sentence that shares only the subject matter', async () => {
    // The ordinary construction email: no reference number, different words,
    // the same question underneath. Two shared content words (stemmed) are the
    // admission rule; the inflection differs on purpose ("reinforcement" vs the
    // register's "reinforcement arrangement", "pit" vs "lift pit").
    const paraphrase =
      'The engineer looked at the pit reinforcement and says the layout on the drawing is fine.';
    const candidates = await collect(paraphrase);
    expect(candidates.map((c) => c.id)).toContain(RFI_031);
  });

  it('offers NOTHING for an email about a different subject', async () => {
    // The asymmetry that keeps the shortlist honest: a ranker that always
    // returns something teaches the model that every message is about a row.
    const candidates = await collect('Invoice 4471 is attached for the September works. Regards, Arkís.');
    expect(candidates).toHaveLength(0);
  });
});

describe('3. a same-thread follow-up inherits the entity as a strong candidate', () => {
  it('offers it even when the follow-up shares almost no wording', async () => {
    // Thread memory, written from a previous VALIDATED finding, is a prior — the
    // message still has to be interpreted against it, and the evidence check is
    // unchanged.
    const followUp = 'Structural engineer confirmed. Proceed.';
    expect((await collect(followUp)).map((c) => c.id)).not.toContain(RFI_031);
    const withMemory = await collect(followUp, [RFI_031]);
    expect(withMemory.map((c) => c.id)).toContain(RFI_031);
    expect(withMemory[0].detail).toContain('thread');
  });

  it('memory never EXCLUDES a row the message is actually about', async () => {
    // A thread once grounded to RFI-045 must not stop RFI-031 from being found —
    // and must not out-rank it either. Memory is a PRIOR, not an override, which
    // is why the thread bonus sits below a strong semantic match.
    const withWrongMemory = await collect(LIFT_PIT_EMAIL, [RFI_045]);
    expect(withWrongMemory.map((c) => c.id)).toContain(RFI_031);
    expect(withWrongMemory[0].id).toBe(RFI_031);
    // The linked row is still offered — a prior is still information.
    expect(withWrongMemory.map((c) => c.id)).toContain(RFI_045);
  });
});

describe('4–6. the RELATION, not the mention, decides what may happen', () => {
  it('4. "we will answer tomorrow" is related, not an answer', async () => {
    const { validateFindings } = await import('../lib/communications/findings');
    const candidates = await collect(PROMISE_EMAIL);
    const { validated } = validateFindings({
      findings: [
        { kind: 'rfi_answer', entityType: 'rfi', entityId: RFI_031, evidence: PROMISE_EMAIL, certainty: 'confirmed', relation: 'related', statusText: 'answered' },
      ],
      candidates,
      projectId: PROJECT,
      text: PROMISE_EMAIL,
      timestamp: Date.now(),
    });
    expect(validated).toHaveLength(1);
    expect(validated[0].action).toBeNull();
    expect(validated[0].infoReason).toMatch(/related to this item/);
    expect(validated[0].relation).toBe('related');
  });

  it('5. "no additional bars are required" is an answer, and earns the update', async () => {
    const { validateFindings } = await import('../lib/communications/findings');
    const candidates = await collect(LIFT_PIT_EMAIL);
    const { validated } = validateFindings({
      findings: [
        // `statusText` is required for an rfi_answer — a finding must state which
        // status it establishes, and an unknown word is refused by the register
        // vocabulary rather than coerced into one.
        { kind: 'rfi_answer', entityType: 'rfi', entityId: RFI_031, evidence: LIFT_PIT_EMAIL, certainty: 'confirmed', relation: 'answers', statusText: 'answered' },
      ],
      candidates,
      projectId: PROJECT,
      text: LIFT_PIT_EMAIL,
      timestamp: Date.now(),
    });
    expect(validated[0].action).not.toBeNull();
    expect(validated[0].relation).toBe('answers');
  });

  it('6. a retraction is neither an update nor a fabrication — a person decides', async () => {
    const { validateFindings } = await import('../lib/communications/findings');
    const candidates = await collect(RETRACTION_EMAIL);
    const { validated } = validateFindings({
      findings: [
        { kind: 'rfi_answer', entityType: 'rfi', entityId: RFI_031, evidence: RETRACTION_EMAIL, certainty: 'confirmed', relation: 'supersedes', statusText: 'answered' },
      ],
      candidates,
      projectId: PROJECT,
      text: RETRACTION_EMAIL,
      timestamp: Date.now(),
    });
    expect(validated[0].action).toBeNull();
    expect(validated[0].infoReason).toMatch(/supersedes/);
    expect(validated[0].infoReason).toMatch(/Nothing was changed|person to decide/);
  });
});

describe('7–10. isolation, ambiguity, and honest emptiness', () => {
  it('7. a similar RFI in ANOTHER project is never selectable', async () => {
    // The isolation guarantee, at the retrieval layer: the pool is built from
    // `rfi:list` for ONE project, so the other project's RFI-031 cannot appear
    // even though it is byte-identical in wording.
    const candidates = await collect(LIFT_PIT_EMAIL);
    expect(candidates.map((c) => c.id)).not.toContain(RFI_OTHER);
    expect(candidates.every((c) => c.id !== RFI_OTHER)).toBe(true);
  });

  it('8. two plausible same-project rows stay ambiguous rather than being resolved', async () => {
    // Both rows share the distinctive wording; the ranker offers BOTH and does
    // not pick. The model gets the list; nothing is chosen for it.
    rfiRows[1] = {
      ...rfiRows[1],
      subject: 'Foundation detail clarification — parapet',
      question: 'Confirm reinforcement arrangement around the lift pit edge.',
    };
    const candidates = await collect(LIFT_PIT_EMAIL);
    const ids = candidates.map((c) => c.id);
    expect(ids).toContain(RFI_031);
    expect(ids).toContain(RFI_045);
    // Neither is asserted as THE match — the packet carries reasons, not a verdict.
    expect(candidates[0].detail).toContain('matched:');
  });

  it('9. no plausible candidate returns nothing at all', async () => {
    const candidates = await collect(
      'Faktúra fyrir kaffi og rúlluternur í fundarherberginu, greiðist í næstu viku.',
    );
    expect(candidates).toEqual([]);
  });
});

describe('the architecture is not RFI-only', () => {
  it('grounds a Deliverable from its description', async () => {
    const candidates = await collect('The lift pit drawings will be issued on Friday.');
    expect(candidates.map((c) => c.id)).toContain(AF_102);
    expect(candidates.find((c) => c.id === AF_102)!.entityType).toBe('deliverable');
  });

  it('grounds a Task from its title', async () => {
    const candidates = await collect('Steypa í lyftugryfju hefst á mánudag.');
    expect(candidates.map((c) => c.id)).toContain('eeeeeeee-1111-4111-8111-111111111111');
  });

  it('grounds a Risk from its title', async () => {
    const candidates = await collect('Veður gæti seinkað steypu á næstu dögum.');
    expect(candidates.map((c) => c.id)).toContain('ffffffff-1111-4111-8111-111111111111');
  });
});

describe('rankEntityCandidates — the rules, pure', () => {
  const pool: RankableEntity[] = [
    { id: 'r1', entityType: 'rfi', label: 'RFI-031', status: 'submitted', searchText: 'Confirm reinforcement around lift pit' },
    { id: 'r2', entityType: 'rfi', label: 'RFI-045', status: 'submitted', searchText: 'Which membrane class at the parapet upstand' },
    { id: 't1', entityType: 'task', label: 'Steypa í lyftugryfju', status: 'todo', searchText: '' },
  ];

  it('is deterministic — same input, same order', () => {
    const a = rankEntityCandidates(pool, 'lift pit reinforcement confirmation');
    const b = rankEntityCandidates(pool, 'lift pit reinforcement confirmation');
    expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
  });

  it('weights a rare shared token above a common one', () => {
    // "lift", "pit" and "reinforcement" all belong to r1 and to nothing else in
    // this pool, so the ranker must put r1 first rather than tie-break on
    // insertion order — and a task sharing none of them is not offered at all.
    const ranked = rankEntityCandidates(pool, 'lift pit reinforcement');
    expect(ranked[0].id).toBe('r1');
    expect(ranked.map((c) => c.id)).not.toContain('t1');
  });

  it('bounds the shortlist and refuses to pad it', () => {
    const many: RankableEntity[] = Array.from({ length: 40 }, (_, i) => ({
      id: `x${i}`,
      entityType: 'task',
      label: `Steypa verkþáttur ${i}`,
      status: 'todo',
      searchText: 'steypa grunnur',
    }));
    const ranked = rankEntityCandidates(many, 'steypa grunnur');
    expect(ranked.length).toBeLessThanOrEqual(8);
    // A per-type cap so one register cannot crowd out the others.
    expect(ranked.filter((c) => c.entityType === 'task').length).toBeLessThanOrEqual(4);
  });

  it('an empty pool and an empty message are both safe', () => {
    expect(rankEntityCandidates([], 'anything')).toEqual([]);
    expect(rankEntityCandidates(pool, '')).toEqual([]);
  });

  it('counts words, not letters: an exact identifier beats every soft signal', () => {
    const ranked = rankEntityCandidates(pool, 'RFI-045 needs nothing');
    expect(ranked[0].id).toBe('r2');
    expect(ranked[0].matchedOn).toContain('names "RFI-045"');
  });
});
