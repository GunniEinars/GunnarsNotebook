/**
 * Stage 3 — DETERMINISTIC PROPOSAL ROUTING (release remediation).
 *
 * The Stage-3 release blocker: "Leggðu til þrjú RFI" (suggest three RFIs) is a
 * PROPOSAL, but the classifier had no proposal concept. The turn fell through to
 * `converse` with an UNRESTRICTED write envelope, and the real model called
 * `create_rfi` ×3. The writes were refused only because the model happened to
 * have picked a frozen project — safety by luck, not by design.
 *
 * These tests drive the PRODUCTION path (`classifyTurn` → `routeCapability` →
 * `deriveWriteEnvelope` → `selectTools` → `checkWriteAuthority`) and, for the
 * faulty-model case, the REAL `toolExecutor.execute`. They pin the invariant the
 * release turns on:
 *
 *   > Proposal language never authorises canonical creation. The model may only
 *   > exercise the proposal-capable path until the user gives a genuine positive
 *   > create instruction.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { routeCapability, envelopeHintFor, renderCapabilityForPrompt } from '../lib/atlasRuntime/capability';
import { deriveWriteEnvelope, checkWriteAuthority } from '../lib/atlasRuntime/writeEnvelope';
import { selectTools } from '../lib/atlasRuntime/toolSelection';
import { getChatTools } from '../lib/toolSchemas';
import { decideContinuityTurn } from '../lib/atlasRuntime/continuityTurn';
import { recordProposalSet, emptyWorkflowState } from '../lib/atlasRuntime/workflowContinuity';
import { clearWorkingSet } from '../lib/workingSet';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

// ── The pure routing chain ────────────────────────────────────────────────────

const chain = (message: string) => {
  const intent = classifyTurn(message);
  const capability = routeCapability(message, intent, {});
  const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
  return { intent, capability, envelope };
};

const subsetFor = (message: string) => {
  const { intent } = chain(message);
  const selection = selectTools({ target: 'cloud', intent, available: getChatTools() });
  return selection.tools.map((t) => t.function.name);
};

describe('Stage 3 — proposal language routes to the proposal capability', () => {
  const PROPOSALS = [
    'Leggðu til þrjú RFI út frá þessum upplýsingum.',
    'Suggest three RFIs.',
    'Suggest three RFIs from these findings.',
    'Propose three RFIs.',
    'Draft an RFI.',
    'Draft an RFI for this issue.',
    'Can you suggest three RFIs?',
    'Leggðu til þrjú RFI.',
    'Gerðu drög að RFI.',
    'Útbúðu drög að RFI.',
    'Gerðu tillögu að RFI.',
    'Sýndu mér möguleg RFI.',
    'recommend three RFIs',
    'prepare a draft RFI',
    'give me three possible RFIs',
    'Leggðu til þrjú RFI en ekki stofna þau ennþá.',
    'Suggest three RFIs but don\'t create anything yet.',
    'Draft an RFI but don\'t save it.',
  ];

  for (const message of PROPOSALS) {
    it(`"${message}" → proposal, and authorises ZERO canonical create`, () => {
      const { intent, capability, envelope } = chain(message);
      expect(intent.proposal).toBe(true);
      expect(capability.target).toBe('propose_canonical_records');
      expect(envelope.proposalOnly).toBe(true);
      expect(checkWriteAuthority('create_rfi', envelope)).toMatchObject({ allowed: false });
      expect(checkWriteAuthority('create_task', envelope)).toMatchObject({ allowed: false });
      expect(checkWriteAuthority('update_rfi', envelope)).toMatchObject({ allowed: false });
      // The proposal tool itself is a READ: it records continuity, not a row.
      expect(checkWriteAuthority('propose_canonical_records', envelope)).toMatchObject({ allowed: true });
    });
  }

  it('proposal-only: the model is OFFERED propose_canonical_records and NOT create_rfi', () => {
    const names = subsetFor('Leggðu til þrjú RFI.');
    expect(names).toContain('propose_canonical_records');
    expect(names).not.toContain('create_rfi');
    expect(names).not.toContain('create_task');
    expect(names).not.toContain('apply_workflow_proposals');
  });

  it('the capability instruction names the tool, the register and the no-create rule', () => {
    const { capability } = chain('Leggðu til þrjú RFI.');
    const line = renderCapabilityForPrompt(capability, 'cloud');
    expect(line).toContain('propose_canonical_records');
    expect(line).toContain('"rfi"');
    expect(line).toMatch(/do NOT call any create_/);
  });

  it('the Icelandic and English proposal phrasings are the same decision', () => {
    const is = chain('Leggðu til þrjú RFI.');
    const en = chain('Suggest three RFIs.');
    expect(is.capability.target).toBe(en.capability.target);
    expect(is.capability.proposalRegister).toBe('rfi');
    expect(en.capability.proposalRegister).toBe('rfi');
  });

  it('a proposal turn DOES create structured state — it is not a generic refusal', () => {
    const { capability } = chain('Suggest three RFIs.');
    // The capability is the structured proposal set, NOT answer_in_chat, and it
    // is not one of the generic no-write answers.
    expect(capability.target).toBe('propose_canonical_records');
    expect(capability.reason).toMatch(/proposal/i);
  });
});

describe('Stage 3 — positive create stays create (no over-correction)', () => {
  const CREATES = ['Create three RFIs.', 'Stofnaðu þrjú RFI.', 'Create an RFI for this.', 'Stofnaðu RFI fyrir þetta.'];

  for (const message of CREATES) {
    it(`"${message}" → canonical create with normal authority`, () => {
      const { intent, capability, envelope } = chain(message);
      expect(intent.proposal).toBeFalsy();
      expect(capability.target).toBe('create_canonical_records');
      expect(envelope.proposalOnly).toBeUndefined();
      expect(checkWriteAuthority('create_rfi', envelope)).toMatchObject({ allowed: true });
    });
  }

  it('a durable work product ("Draft a new execution plan") keeps its artifact route', () => {
    const { intent, capability } = chain('Draft a new execution plan.');
    expect(intent.proposal).toBeFalsy();
    expect(capability.target).toBe('create_artifact');
  });
});

describe('Stage 3 — advisory and analysis are not proposals', () => {
  it('"Should we create an RFI?" is advisory — no write, no proposal', () => {
    const { intent, capability, envelope } = chain('Should we create an RFI?');
    expect(intent.proposal).toBeFalsy();
    expect(intent.noWrite).toBe(true);
    expect(capability.target).toBe('answer_in_chat');
    expect(checkWriteAuthority('create_rfi', envelope)).toMatchObject({ allowed: false });
  });

  it('"What RFIs might be needed here?" is an answer, not a proposal', () => {
    const { intent, capability } = chain('What RFIs might be needed here?');
    expect(intent.proposal).toBeFalsy();
    expect(capability.target).toBe('answer_in_chat');
  });

  it('a statement about a draft is not a proposal request', () => {
    const { intent, capability } = chain('The draft RFI needs review.');
    expect(intent.proposal).toBeFalsy();
    expect(capability.target).toBe('answer_in_chat');
  });
});

describe('Stage 3 — mixed proposal + create is staged conservatively', () => {
  const MIXED = [
    'Suggest three RFIs and create the first one.',
    'Propose three RFIs, then create the first two.',
    'Leggðu til þrjú RFI og stofnaðu það fyrsta.',
  ];

  for (const message of MIXED) {
    it(`"${message}" proposes and authorises NO canonical create in the same turn`, () => {
      const { capability, envelope } = chain(message);
      expect(capability.target).toBe('propose_canonical_records');
      expect(checkWriteAuthority('create_rfi', envelope)).toMatchObject({ allowed: false });
      // The subset must not offer the create the mixed phrasing names.
      expect(subsetFor(message)).not.toContain('create_rfi');
    });
  }
});

describe('Stage 3 — the proposal-set subset reference resolves deterministically', () => {
  it('"Sýndu mér annað atriðið." selects item #2 and writes nothing', () => {
    const base = emptyWorkflowState();
    const { state } = recordProposalSet(base, {
      kind: 'rfi',
      projectId: PROJECT,
      items: [
        { kind: 'rfi', title: 'One', payload: { subject: 'One' } },
        { kind: 'rfi', title: 'Two', payload: { subject: 'Two' } },
        { kind: 'rfi', title: 'Three', payload: { subject: 'Three' } },
      ],
    });
    const decision = decideContinuityTurn({
      message: 'Sýndu mér annað atriðið.',
      intent: classifyTurn('Sýndu mér annað atriðið.'),
      state,
      activeProjectId: PROJECT,
    });
    expect(decision.mode).toBe('show');
    expect(decision.itemIds).toEqual(['P1.2']);
  });
});

// ── The faulty model, through the REAL executor ───────────────────────────────
//
// The system must not depend on model obedience. A model that ignores the
// instruction and emits `create_rfi` anyway must be refused by the application,
// while `propose_canonical_records` still records the set.

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => mockInvoke(command, args),
    listen: async () => () => {},
  },
}));

let appState: Record<string, string> = {};
let rfis: any[] = [];
let createCalls: any[] = [];

const mockInvoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'appState:get':
      return appState[args?.key] ?? null;
    case 'appState:set':
      appState[args.key] = args.value;
      return undefined;
    case 'project:list':
      return [{ id: PROJECT, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' }];
    case 'project:get':
      return { id: PROJECT, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' };
    case 'rfi:list':
      return [...rfis];
    case 'rfi:create': {
      createCalls.push(args);
      const row = { id: `rfi-${rfis.length + 1}`, ...args };
      rfis.push(row);
      return row;
    }
    default:
      return null;
  }
});

beforeEach(() => {
  appState = {};
  rfis = [];
  createCalls = [];
  clearWorkingSet();
  mockInvoke.mockClear();
});

const run = async (message: string, name: string, args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  const { intent } = chain(message);
  const capability = routeCapability(message, intent, {});
  const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
  return toolExecutor.execute(
    { name, args } as any,
    {
      sessionId: 'conv-proposal-routing',
      projectId: PROJECT,
      turnId: 'turn_1',
      rawUserMessage: message,
      writeEnvelope: envelope,
      mutationAuthority: testAuthority([
        'create_rfi',
        'create_task',
        'update_rfi',
        'create_artifact',
        'apply_workflow_proposals',
      ]),
    } as any
  );
};

describe('Stage 3 — a faulty model cannot bypass the proposal route', () => {
  const MESSAGE = 'Leggðu til þrjú RFI út frá þessum upplýsingum.';

  it('forced create_rfi ×3 creates NOTHING (the envelope refuses each call)', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await run(MESSAGE, 'create_rfi', {
        projectId: PROJECT,
        subject: `Invented ${i + 1}`,
        question: 'x',
      });
      expect(res.metadata).toMatchObject({ notApplied: true });
    }
    expect(rfis).toHaveLength(0);
    expect(createCalls).toHaveLength(0);
  });

  it('forced apply_workflow_proposals on a proposal turn creates NOTHING', async () => {
    const res = await run(MESSAGE, 'apply_workflow_proposals', { setId: 'P1', itemIds: ['P1.1'] });
    expect(res.metadata).toMatchObject({ notApplied: true });
    expect(rfis).toHaveLength(0);
  });

  it('propose_canonical_records records the structured set and creates nothing', async () => {
    const res = await run(MESSAGE, 'propose_canonical_records', {
      register: 'rfi',
      objective: 'Release inspection',
      items: [
        { subject: 'Confirm wall penetration dimensions' },
        { subject: 'Clarify fire stopping detail' },
        { subject: 'Confirm lift pit reinforcement' },
      ],
    });
    expect(rfis).toHaveLength(0);
    expect(createCalls).toHaveLength(0);
    expect(res.metadata?.workflowReferent?.setId).toBe('P1');
    expect(res.metadata?.workflowReferent?.items?.map((i: any) => i.itemId)).toEqual(['P1.1', 'P1.2', 'P1.3']);
    expect(res.content).toContain('NOTHING was created');
  });

  it('the positive create turn still creates (the later authorised write)', async () => {
    const res = await run('Stofnaðu þrjú RFI.', 'create_rfi', {
      projectId: PROJECT,
      subject: 'Authorised RFI',
      question: 'x',
    });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(rfis).toHaveLength(1);
  });
});
