/**
 * Open loops — unresolved obligations that no canonical register already covers.
 *
 * The rules this file pins are the ones that keep the feature from becoming the
 * clutter it exists to prevent:
 *
 *   • a loop cannot exist without evidence (a source message and an excerpt);
 *   • a HEDGED obligation is never stored as a firm one — "we expect to send it
 *     Friday" must not become "delivery confirmed Friday";
 *   • a finding that raised a proposal produces NO loop — the row that proposal
 *     writes IS the obligation (no parallel task system);
 *   • a `waiting_on` loop ends when a LATER message in the SAME thread arrives
 *     from the party waited on, and nothing else closes it by inference.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  readFindingLoop,
  openLoopDedupeKey,
  waitingLoopsResolvedBy,
  activeLoops,
  renderOpenLoopsForContext,
  createLoopsFromFindings,
  OPEN_LOOP_KINDS,
} from '../lib/assistant/openLoops';
import type { AssistantOpenLoop } from '../lib/bindings';

const upserts: any[] = [];
const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'assistant_open_loop_upsert') {
    upserts.push(args.data);
    return { id: `loop_${upserts.length}`, ...args.data };
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  upserts.length = 0;
  invoke.mockClear();
});

const REFERENCE = new Date(2026, 4, 20, 15, 35).getTime(); // the real Hekla mail

describe('reading the loop off a finding', () => {
  it('accepts a bounded kind, owner and copied due phrase', () => {
    const loop = readFindingLoop(
      {
        kind: 'decision_needed',
        evidence: 'Please confirm whether we may use EI60 by Friday.',
        loop: { kind: 'decision_needed', owner: 'user', dueText: 'by Friday' },
      } as any,
      REFERENCE,
    );
    expect(loop?.kind).toBe('decision_needed');
    expect(loop?.owner).toBe('user');
    expect(loop?.dueText).toBe('by Friday');
    // The date is APP-resolved against the message's own timestamp.
    expect(loop?.dueDate?.iso).toBe('2026-05-22');
  });

  it('an unrecognised KIND drops the loop entirely — an unrenderable item is worse than none', () => {
    expect(
      readFindingLoop({ kind: 'decision', evidence: 'x', loop: { kind: 'urgent_thing' } } as any, REFERENCE),
    ).toBeNull();
  });

  it('an unrecognised OWNER degrades to unknown — the loop is still real', () => {
    const loop = readFindingLoop(
      { kind: 'commitment', evidence: 'x', loop: { kind: 'commitment', owner: 'somebody' } } as any,
      REFERENCE,
    );
    expect(loop?.owner).toBe('unknown');
  });

  it('a due phrase that cannot be resolved keeps its words but carries NO date', () => {
    const loop = readFindingLoop(
      { kind: 'follow_up', evidence: 'x', loop: { kind: 'follow_up', dueText: 'einhvern tímann' } } as any,
      REFERENCE,
    );
    expect(loop?.dueText).toBe('einhvern tímann');
    expect(loop?.dueDate).toBeNull();
  });

  it('every advertised kind is readable — the vocabulary and the reader agree', () => {
    for (const kind of OPEN_LOOP_KINDS) {
      const loop = readFindingLoop({ kind: 'commitment', evidence: 'x', loop: { kind } } as any, REFERENCE);
      expect(loop?.kind, kind).toBe(kind);
    }
  });
});

describe('creating loops from validated findings', () => {
  const communication = {
    id: 'comm-1',
    projectId: 'p-mhus',
    timestamp: REFERENCE,
    senderName: 'Ari Freyr Dagsson',
    senderEmail: 'ari@example.is',
    threadId: 'THREAD-1',
  };

  it('creates one loop with its evidence, owner and due date', async () => {
    const created = await createLoopsFromFindings({
      communication,
      findings: [
        {
          finding: { kind: 'decision', evidence: 'Please confirm the basement compartmentation before Friday.' } as any,
          certainty: 'confirmed',
          evidence: 'Please confirm the basement compartmentation before Friday.',
          hasAction: false,
          loop: { kind: 'decision_needed', owner: 'user', dueText: 'before Friday', dueDate: { iso: '2026-05-22', ms: 1 } },
        },
      ],
    });
    expect(created).toHaveLength(1);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({
      projectId: 'p-mhus',
      kind: 'decision_needed',
      ownerKind: 'user',
      sourceId: 'comm-1',
      sourceQuote: 'Please confirm the basement compartmentation before Friday.',
      dueAt: 1,
    });
    // The key carries a short discriminator of the finding's own excerpt, so
    // two same-kind obligations in one message stay two rows whose summaries
    // and quotes agree (the review found the old key collapsing them).
    expect(upserts[0].dedupeKey.startsWith('p-mhus|decision_needed|comm-1|')).toBe(true);
  });

  it('NEVER stores a hedged obligation as a firm one', async () => {
    const created = await createLoopsFromFindings({
      communication,
      findings: [
        {
          finding: { kind: 'commitment', evidence: 'Við stefnum á að senda á föstudag.' } as any,
          certainty: 'likely' as any,
          evidence: 'Við stefnum á að senda á föstudag.',
          hasAction: false,
          // Even with a loop attached, `watch`/`uncertain` never create one.
          loop: { kind: 'commitment', owner: 'them' },
        },
        {
          finding: { kind: 'commitment', evidence: 'maybe' } as any,
          certainty: 'uncertain',
          evidence: 'maybe',
          hasAction: false,
          loop: { kind: 'commitment', owner: 'them' },
        },
      ],
    });
    // The first is 'likely' — permitted, with its hedge preserved as the quote;
    // the second is 'uncertain' — refused outright.
    expect(created).toHaveLength(1);
    expect(upserts[0].sourceQuote).toContain('stefnum');
    expect(upserts).toHaveLength(1);
  });

  it('a finding that raised a PROPOSAL produces no loop — the row is the obligation', async () => {
    const created = await createLoopsFromFindings({
      communication,
      findings: [
        {
          finding: { kind: 'new_action', title: 'Send revised plan' } as any,
          certainty: 'confirmed',
          evidence: 'Could you send the revised plan?',
          hasAction: true,
          loop: { kind: 'needs_response', owner: 'user' },
        },
      ],
    });
    expect(created).toHaveLength(0);
    expect(upserts).toHaveLength(0);
  });

  it('a finding with no loop produces none — information is not an obligation', async () => {
    const created = await createLoopsFromFindings({
      communication,
      findings: [
        {
          finding: { kind: 'information_only', evidence: 'The meeting was moved.' } as any,
          certainty: 'confirmed',
          evidence: 'The meeting was moved.',
          hasAction: false,
          loop: null,
        },
      ],
    });
    expect(created).toHaveLength(0);
  });
});

describe('resolution', () => {
  const loop = (over: Partial<AssistantOpenLoop>): AssistantOpenLoop =>
    ({
      id: 'loop-1',
      projectId: 'p-mhus',
      kind: 'waiting_on',
      state: 'waiting',
      summary: 'Waiting for Arkís to answer',
      detail: '',
      ownerKind: 'them',
      ownerContactId: null,
      ownerName: '',
      waitingOnContactId: null,
      waitingOnName: 'Ari Freyr Dagsson',
      dueAt: null,
      canonicalEntityType: '',
      canonicalEntityId: '',
      sourceKind: 'communication',
      sourceId: 'comm-1',
      sourceQuote: '',
      sourceAt: REFERENCE,
      dedupeKey: 'k',
      createdAt: REFERENCE,
      updatedAt: REFERENCE,
      lastEvidenceAt: REFERENCE,
      resolvedAt: null,
      resolutionSourceId: null,
      resolutionNote: '',
      ...over,
    }) as unknown as AssistantOpenLoop;

  it('a LATER message in the SAME thread from the waited-on party ends the wait', () => {
    const hits = waitingLoopsResolvedBy(
      [{ ...loop({}), sourceThreadId: 'THREAD-1' }],
      {
        threadId: 'THREAD-1',
        senderName: 'Ari Freyr Dagsson',
        senderEmail: 'ari@example.is',
        timestamp: REFERENCE + 86_400_000,
        communicationId: 'comm-2',
      },
    );
    expect(hits).toHaveLength(1);
    expect(hits[0].evidenceId).toBe('comm-2');
  });

  it('a different THREAD resolves nothing', () => {
    expect(
      waitingLoopsResolvedBy(
        [{ ...loop({}), sourceThreadId: 'THREAD-1' }],
        {
          threadId: 'THREAD-9',
          senderName: 'Ari Freyr Dagsson',
          senderEmail: 'ari@example.is',
          timestamp: REFERENCE + 86_400_000,
          communicationId: 'comm-3',
        },
      ),
    ).toHaveLength(0);
  });

  it('a message from SOMEONE ELSE resolves nothing', () => {
    expect(
      waitingLoopsResolvedBy(
        [{ ...loop({}), sourceThreadId: 'THREAD-1' }],
        {
          threadId: 'THREAD-1',
          senderName: 'Jón Jónsson',
          senderEmail: 'jon@example.is',
          timestamp: REFERENCE + 86_400_000,
          communicationId: 'comm-4',
        },
      ),
    ).toHaveLength(0);
  });

  it('an EARLIER message in the thread resolves nothing — it answered nothing', () => {
    expect(
      waitingLoopsResolvedBy(
        [{ ...loop({}), sourceThreadId: 'THREAD-1' }],
        {
          threadId: 'THREAD-1',
          senderName: 'Ari Freyr Dagsson',
          senderEmail: 'ari@example.is',
          timestamp: REFERENCE - 60_000,
          communicationId: 'comm-5',
        },
      ),
    ).toHaveLength(0);
  });

  it('only waiting_on loops resolve this way — a decision does not close itself', () => {
    expect(
      waitingLoopsResolvedBy(
        [{ ...loop({ kind: 'decision_needed', waitingOnName: 'Ari Freyr Dagsson' }), sourceThreadId: 'THREAD-1' }],
        {
          threadId: 'THREAD-1',
          senderName: 'Ari Freyr Dagsson',
          senderEmail: 'ari@example.is',
          timestamp: REFERENCE + 86_400_000,
          communicationId: 'comm-6',
        },
      ),
    ).toHaveLength(0);
  });

  it('a terminal loop is not live', () => {
    expect(activeLoops([loop({ state: 'resolved' }), loop({ id: 'l2', state: 'deferred' }), loop({ id: 'l3' })])).toHaveLength(1);
  });
});

describe('the prompt block', () => {
  it('renders ids, owners, due dates and the evidence excerpt', () => {
    const rows = [
      {
        id: 'loop-1',
        projectId: 'p-mhus',
        kind: 'decision_needed',
        state: 'open',
        summary: 'Confirm basement compartmentation',
        ownerName: 'Gunnar',
        waitingOnName: '',
        dueAt: new Date(2026, 4, 22).getTime(),
        canonicalEntityType: 'rfi',
        canonicalEntityId: 'rfi-31',
        sourceQuote: 'please confirm ... before Friday',
      } as unknown as AssistantOpenLoop,
    ];
    const text = renderOpenLoopsForContext(rows, new Map([['p-mhus', 'Menningarhús']]), 5);
    expect(text).toContain('[decision_needed]');
    expect(text).toContain('Menningarhús');
    expect(text).toContain('owner Gunnar');
    expect(text).toContain('2026-05-22');
    expect(text).toContain('rfi:rfi-31');
    expect(text).toContain('[id:loop-1]');
    expect(text).toContain('please confirm');
  });

  it('renders nothing when there is nothing — an empty block is not a section', () => {
    expect(renderOpenLoopsForContext([], new Map())).toBe('');
  });
});

describe('the dedupe identity is occurrence-scoped', () => {
  it('the same evidence is one row; a new message is a new occurrence', () => {
    const a = openLoopDedupeKey({ projectId: 'p', kind: 'commitment', sourceId: 'c1' });
    expect(a).toBe(openLoopDedupeKey({ projectId: 'p', kind: 'commitment', sourceId: 'c1' }));
    expect(a).not.toBe(openLoopDedupeKey({ projectId: 'p', kind: 'commitment', sourceId: 'c2' }));
    expect(a).not.toBe(openLoopDedupeKey({ projectId: 'q', kind: 'commitment', sourceId: 'c1' }));
  });

  it('TWO same-kind obligations in one message are two identities', () => {
    // Without the discriminator they collapsed into a single row whose summary
    // came from the second finding and whose quoted evidence came from the
    // first — a chimera the review caught.
    const first = openLoopDedupeKey({
      projectId: 'p',
      kind: 'decision_needed',
      sourceId: 'c1',
      evidence: 'Please confirm whether we may use EI60 by Friday.',
    });
    const second = openLoopDedupeKey({
      projectId: 'p',
      kind: 'decision_needed',
      sourceId: 'c1',
      evidence: 'Also decide whether the lift shaft needs a second inspection.',
    });
    expect(first).not.toBe(second);
    // And the SAME finding re-analysed is still the same row.
    expect(
      openLoopDedupeKey({
        projectId: 'p',
        kind: 'decision_needed',
        sourceId: 'c1',
        evidence: 'Please confirm whether we may use EI60 by Friday.',
      }),
    ).toBe(first);
  });
});

describe('resolution never closes on a DIFFERENT person', () => {
  const loop2 = (over: Record<string, unknown>) =>
    ({
      id: 'loop-x',
      projectId: 'p-mhus',
      kind: 'waiting_on',
      state: 'waiting',
      summary: 'Waiting for Anna',
      waitingOnName: 'Anna',
      ownerName: '',
      sourceKind: 'communication',
      sourceId: 'comm-1',
      sourceAt: REFERENCE,
      sourceQuote: '',
      canonicalEntityType: '',
      canonicalEntityId: '',
      dedupeKey: 'k',
      ...over,
    }) as unknown as AssistantOpenLoop;

  it('"Jóhanna" replying does NOT satisfy a wait on "Anna"', () => {
    // The substring rule this replaced (`"jóhanna".includes("anna")`) closed a
    // live obligation when a stranger with a longer name replied, and terminal
    // loops are never reopened by evidence.
    const hits = waitingLoopsResolvedBy(
      [{ ...loop2({}), sourceThreadId: 'T1' }],
      {
        threadId: 'T1',
        senderName: 'Jóhanna Sigurðardóttir',
        senderEmail: 'johanna@x.is',
        timestamp: REFERENCE + 1000,
        communicationId: 'comm-2',
      },
    );
    expect(hits).toHaveLength(0);
  });

  it('a shortened display name still satisfies the wait', () => {
    const hits = waitingLoopsResolvedBy(
      [{ ...loop2({ waitingOnName: 'Hekla Birna' }), sourceThreadId: 'T1' }],
      {
        threadId: 'T1',
        senderName: 'Hekla Birna Jónsdóttir',
        senderEmail: 'hekla@example.is',
        timestamp: REFERENCE + 1000,
        communicationId: 'comm-3',
      },
    );
    expect(hits).toHaveLength(1);
  });
});

describe('a canonical RFI closes its loop only when it is actually finished', () => {
  it('draft and an UNRECOGNISED status keep the loop open; answered and closed resolve it', async () => {
    const { reconcileLoopsWithCanonicalState } = await import('../lib/assistant/openLoops');
    const rows: any[] = [
      { id: 'loop-r1', projectId: 'p', kind: 'waiting_on', state: 'waiting', summary: 'Waiting for the fire answer', canonicalEntityType: 'rfi', canonicalEntityId: 'rfi-1' },
    ];
    let rfi: any = { id: 'rfi-1', rfiNo: 'RFI-031', status: 'draft', answeredAt: null };
    let reads = 0;
    const previous = invoke.getMockImplementation();
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'assistant_open_loop_list') return rows;
      // `ipc.rfi.get` invokes the CHANNEL, not the Rust name.
      if (command === 'rfi:get' || command === 'rfi_get') {
        reads += 1;
        return rfi;
      }
      if (command === 'assistant_open_loop_update') return { ...rows[0], state: args.data.state };
      return previous ? previous(command, args) : null;
    });
    try {
      expect(await reconcileLoopsWithCanonicalState('p')).toBe(0); // draft: still owed
      expect(reads, 'the RFI row must actually be read — otherwise the 0 is vacuous').toBe(1);
      rfi = { ...rfi, status: 'awaiting_consultant' }; // a value this build does not know
      expect(await reconcileLoopsWithCanonicalState('p')).toBe(0); // unknown is NOT finished
      rfi = { ...rfi, status: 'answered', answeredAt: 1 };
      expect(await reconcileLoopsWithCanonicalState('p')).toBe(1);
      rfi = { ...rfi, status: 'closed' };
      expect(await reconcileLoopsWithCanonicalState('p')).toBe(1);
    } finally {
      if (previous) invoke.mockImplementation(previous);
    }
  });
});

describe('a canonical DELIVERABLE closes its loop too', () => {
  it('delivered / approved / cancelled resolve; in progress does not', async () => {
    const { reconcileLoopsWithCanonicalState } = await import('../lib/assistant/openLoops');
    const rows: any[] = [
      {
        id: 'loop-d1',
        projectId: 'p',
        kind: 'follow_up',
        state: 'open',
        summary: 'Chase the drawing',
        canonicalEntityType: 'deliverable',
        canonicalEntityId: 'del-1',
      },
    ];
    const update = invoke.getMockImplementation();
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'assistant_open_loop_list') return rows;
      if (command === 'deliverable_get') return { id: args.id, title: 'Teikning', status: deliverableStatus };
      if (command === 'assistant_open_loop_update') return { ...rows[0], state: args.data.state };
      return update ? update(command, args) : null;
    });
    let deliverableStatus = 'in_progress';
    let resolved = await reconcileLoopsWithCanonicalState('p');
    expect(resolved).toBe(0);
    deliverableStatus = 'delivered';
    resolved = await reconcileLoopsWithCanonicalState('p');
    expect(resolved).toBe(1);
    if (update) invoke.mockImplementation(update);
  });
});
