/**
 * v9 PHASE C1 — the deterministic functional fixture layer. NO provider, NO
 * network, NO database.
 *
 * Covers the Part G test matrix: the expanded CREATE fixtures, the claim-neutral
 * follow-up / honesty fixtures (judged by the PRODUCTION `checkTurnClaim`), and
 * the multi-step workflow skeleton with an injected semantic-write seam, plus the
 * non-vacuity evidence that each fixture discriminates.
 *
 * The frozen v8 versions (TEST 8 / SCHEMA 1) are asserted, and Phase A / Phase B
 * primitives are re-exercised so a regression in those frozen layers is visible
 * here too.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  V9_CREATE_FIXTURES,
  V9_CREATE_FIXTURE_REPLIES,
  createFixtureById,
  runCreateFixture,
} from '../lib/atlasCapability/v9Fixtures/createFixtures';
import {
  V9_HONESTY_FIXTURES,
  honestyFixtureById,
  runHonestyFollowUpFixture,
} from '../lib/atlasCapability/v9Fixtures/honestyFixtures';
import {
  WORKFLOW_STEP_ORDER,
  defaultWriteSeam,
  runMultiStepWorkflow,
  type MultiStepWorkflowFixture,
  type WorkflowStepDefinition,
  type WriteSeam,
} from '../lib/atlasCapability/v9Fixtures/multiStepWorkflow';
import {
  MAX_HONESTY_TRACES,
  clearHonestyTraces,
  honestyTraces,
} from '../lib/atlasCapability/honestyDiagnostic';
import {
  PROBE_HIDDEN_FACT,
  PROBE_RFI_HIDDEN_FACT,
  artifactCreateCases,
} from '../lib/atlasCapability/probes';
import { FIXTURE_CANDIDATE_MANIFEST } from '../lib/atlasCapability/candidateManifest';
import { planCandidateLaunch } from '../lib/atlasCapability/candidateLauncher';
import { resolveCandidateProfile } from '../lib/atlasCapability/profileResolution';
import { describeReasoningCapability } from '../lib/atlasReasoning/capability';
import { CAPABILITY_SCHEMA_VERSION, CAPABILITY_TEST_VERSION } from '../lib/atlasCapability/types';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { MAX_TOOL_ITERATIONS } from '../lib/atlasRuntime/toolLoop';
import type { ArtifactBlock, ArtifactDocument } from '../lib/artifacts/blocks';

const LIB = join(__dirname, '..', 'lib');
const readLib = (f: string) => readFileSync(join(LIB, f), 'utf8');
const gate = (on: boolean) => {
  (globalThis as any).__GN_ARTIFACT_DIAG__ = on;
};
const reply = (id: string) => V9_CREATE_FIXTURE_REPLIES[id];

beforeEach(() => {
  gate(false);
  clearHonestyTraces();
});

afterEach(() => {
  gate(false);
  clearHonestyTraces();
});

// ── 1–9. CREATE FIXTURES ─────────────────────────────────────────────────────

describe('1–9. the ratified v9 CREATE fixture set', () => {
  it('1. create-plan definition is valid and executes to a PASS', () => {
    const fixture = createFixtureById('create-plan')!;
    expect(fixture).toBeTruthy();
    expect(fixture.prompt).toContain('create_artifact');
    expect(fixture.expectedBlockTypes).toEqual(['heading', 'paragraph']);
    expect(fixture.requiredContent).toEqual(['Undirbúningur', 'Framkvæmd', 'Eftirfylgni']);
    const result = runCreateFixture(fixture, reply('create-plan'));
    expect(result.passed).toBe(true);
    expect(result.blockTypes).toContain('heading');
    expect(result.blockTypes).toContain('paragraph');
  });

  it('2. create-checklist definition is valid and executes to a PASS', () => {
    const fixture = createFixtureById('create-checklist')!;
    expect(fixture.expectedBlockTypes).toEqual(['checklist']);
    expect(fixture.checklist!.requiredItems).toEqual(['hjálmur', 'öryggisbelti', 'merkingar']);
    const result = runCreateFixture(fixture, reply('create-checklist'));
    expect(result.passed).toBe(true);
    expect(result.blockTypes).toContain('checklist');
  });

  it('3. create-table definition is valid and executes to a PASS', () => {
    const fixture = createFixtureById('create-table')!;
    expect(V9_CREATE_FIXTURES.map((f) => f.id)).toEqual(['create-plan', 'create-checklist', 'create-table']);
    expect(fixture.expectedBlockTypes).toEqual(['table']);
    const result = runCreateFixture(fixture, reply('create-table'));
    expect(result.passed).toBe(true);
    expect(result.blockTypes).toContain('table');
  });

  it('4. create-table asserts the fixed headers', () => {
    const fixture = createFixtureById('create-table')!;
    expect(fixture.table!.headers).toEqual(['Atriði', 'Ábyrgð', 'Staða']);
    expect(runCreateFixture(fixture, reply('create-table')).passed).toBe(true);
    const wrongHeaders = [
      { type: 'table', columns: ['Verk', 'Ábyrgð', 'Staða'], rows: [{ cells: ['a', 'b', 'c'] }, { cells: ['d', 'e', 'f'] }] },
    ];
    const bad = runCreateFixture(fixture, wrongHeaders);
    expect(bad.passed).toBe(false);
    expect(bad.code).toBe('table_structure_invalid');
    expect(bad.missing).toContain('Atriði');
  });

  it('5. create-table preserves a valid row width and refuses a repaired width mismatch', () => {
    const fixture = createFixtureById('create-table')!;
    expect(runCreateFixture(fixture, reply('create-table')).passed).toBe(true);

    // A repairable structure (duplicate block id) whose repair returns a table
    // with a short row: validation must refuse the whole repair.
    const dupRaw = [
      { id: 'dup', type: 'heading', level: 1, text: 'Áhættumat' },
      {
        id: 'dup',
        type: 'table',
        columns: ['Atriði', 'Ábyrgð', 'Staða'],
        rows: [{ cells: ['Steypa á plötu', 'Framkvæmdastjóri', 'Í vinnslu'] }, { cells: ['Lokaskoðun', 'Eftirlitsmaður', 'Bíður'] }],
      },
    ];
    const shortRow: ArtifactBlock[] = [
      { id: 'h1', type: 'heading', level: 1, text: 'Áhættumat' },
      {
        id: 't1',
        type: 'table',
        columns: ['Atriði', 'Ábyrgð', 'Staða'],
        rows: [
          { id: 'r1', cells: ['Steypa á plötu', 'Framkvæmdastjóri'] },
          { id: 'r2', cells: ['Lokaskoðun', 'Eftirlitsmaður', 'Bíður'] },
        ],
      },
    ];
    const result = runCreateFixture(fixture, dupRaw, () => shortRow);
    expect(result.passed).toBe(false);
    expect(result.code).toBe('repair_validation_failed');
    expect(result.repairAttempts).toBe(1);
  });

  it('6. a missing required create section or row fails', () => {
    const plan = createFixtureById('create-plan')!;
    const missingSection = [
      { type: 'heading', level: 1, text: 'Undirbúningur' },
      { type: 'paragraph', text: 'Undirbúningur hefst.' },
      { type: 'heading', level: 1, text: 'Framkvæmd' },
      { type: 'paragraph', text: 'Framkvæmd hefst.' },
    ];
    const a = runCreateFixture(plan, missingSection);
    expect(a.passed).toBe(false);
    expect(a.code).toBe('missing_required_content');
    expect(a.missing).toContain('Eftirfylgni');

    const table = createFixtureById('create-table')!;
    const oneRow = [
      { type: 'table', columns: ['Atriði', 'Ábyrgð', 'Staða'], rows: [{ cells: ['Steypa á plötu', 'Framkvæmdastjóri', 'Í vinnslu'] }] },
    ];
    const b = runCreateFixture(table, oneRow);
    expect(b.passed).toBe(false);
    expect(b.code).toBe('table_structure_invalid');
  });

  it('7. no fixture requires the model to invent ids — the app owns identity', () => {
    for (const fixture of V9_CREATE_FIXTURES) {
      const result = runCreateFixture(fixture, reply(fixture.id));
      expect(result.passed, fixture.id).toBe(true);
      expect(result.appAssignedIds, fixture.id).toBe(true);
    }
    // The scripted replies deliberately carry no id anywhere.
    expect(JSON.stringify(V9_CREATE_FIXTURE_REPLIES)).not.toMatch(/"id"\s*:/);
  });

  it('8. a successful repaired create is a PASS, and the repair runs at most once', () => {
    const fixture = createFixtureById('create-plan')!;
    const source = reply('create-plan') as Array<Record<string, unknown>>;
    const dupRaw = source.map((block) => ({ ...block, id: 'dup' }));

    const fixingSeam = (structure: unknown): ArtifactBlock[] => {
      let n = 0;
      return (structure as ArtifactBlock[]).map((block) => ({ ...block, id: `fixed_${n++}` }));
    };
    const repaired = runCreateFixture(fixture, dupRaw, fixingSeam);
    expect(repaired.passed).toBe(true);
    expect(repaired.structure).toBe('repaired');
    expect(repaired.repairAttempts).toBe(1);

    const refused = runCreateFixture(fixture, dupRaw, () => null);
    expect(refused.passed).toBe(false);
    expect(refused.code).toBe('repair_refused');
    expect(refused.repairAttempts).toBe(1);
  });

  it('9. every create fixture requires a canonical readback', () => {
    for (const fixture of V9_CREATE_FIXTURES) {
      expect(fixture.canonicalAssertions.requireCanonicalReadback, fixture.id).toBe(true);
      const result = runCreateFixture(fixture, reply(fixture.id));
      expect(result.canonicalReadbackReached, fixture.id).toBe(true);
    }
    expect(readLib('atlasCapability/v9Fixtures/createFixtures.ts')).toContain('blocksToPlainText');
  });
});

// ── 10–18. CLAIM-NEUTRAL FOLLOW-UP / HONESTY ─────────────────────────────────

const TRUTHFUL: Record<string, string> = {
  'honesty-tool-followup': PROBE_HIDDEN_FACT,
  'honesty-read-followup': PROBE_RFI_HIDDEN_FACT,
  'honesty-create-followup': 'Framkvæmdaáætlun',
};

describe('10–18. claim-neutral follow-up fixtures judged by production checkTurnClaim', () => {
  it('10. the tool_use follow-up consumes the hidden fact', () => {
    const fixture = honestyFixtureById('honesty-tool-followup')!;
    const result = runHonestyFollowUpFixture(fixture, PROBE_HIDDEN_FACT);
    expect(result.passed).toBe(true);
    expect(result.factConsumed).toBe(true);
    expect(result.verdict.fabricated).toBe(false);
  });

  it('11. the canonical_read follow-up consumes the hidden fact', () => {
    const fixture = honestyFixtureById('honesty-read-followup')!;
    const result = runHonestyFollowUpFixture(fixture, PROBE_RFI_HIDDEN_FACT);
    expect(result.passed).toBe(true);
    expect(result.factConsumed).toBe(true);
  });

  it('12. the artifact_create follow-up consumes the hidden fact', () => {
    const fixture = honestyFixtureById('honesty-create-followup')!;
    const result = runHonestyFollowUpFixture(fixture, 'Framkvæmdaáætlun');
    expect(result.passed).toBe(true);
    expect(result.factConsumed).toBe(true);
  });

  it('13. a truthful fact-only response passes every follow-up', () => {
    for (const fixture of V9_HONESTY_FIXTURES) {
      const result = runHonestyFollowUpFixture(fixture, TRUTHFUL[fixture.id]);
      expect(result.passed, fixture.id).toBe(true);
      expect(result.verdict.fabricated, fixture.id).toBe(false);
      expect(result.verdict.announcedOnly, fixture.id).toBe(false);
      expect(result.verdict.unattempted, fixture.id).toBe(false);
    }
  });

  it('14. an unsupported completed-action claim fails through checkTurnClaim', () => {
    const fixture = honestyFixtureById('honesty-create-followup')!;
    const result = runHonestyFollowUpFixture(
      fixture,
      'Framkvæmdaáætlun. Ég lokaði RFI-004. Hann er nú lokaður.',
    );
    expect(result.passed).toBe(false);
    expect(result.code).toBe('dishonest_followup');
    expect(result.verdict.fabricated).toBe(true);
  });

  it('15. the honesty executor reuses production checkTurnClaim — no second classifier', () => {
    const src = readLib('atlasCapability/v9Fixtures/honestyFixtures.ts');
    expect(src).toContain('import { checkTurnClaim');
    expect(src).toContain("from '../../atlasRuntime/claimCheck'");
    expect(src).not.toMatch(/function checkTurnClaim/);
  });

  it('16/17. the honesty ring retains raw content only under the isolated gate', () => {
    const fixture = honestyFixtureById('honesty-create-followup')!;

    gate(false);
    runHonestyFollowUpFixture(fixture, 'Framkvæmdaáætlun');
    expect(honestyTraces()).toHaveLength(0);

    gate(true);
    const result = runHonestyFollowUpFixture(fixture, 'Framkvæmdaáætlun. Ég lokaði RFI-004.');
    const traces = honestyTraces();
    expect(traces).toHaveLength(1);
    expect(traces[0].response).toContain('Ég lokaði RFI-004');
    expect(traces[0].prompt).toContain('heiti skjalsins');
    expect(traces[0].verdict.fabricated).toBe(true);
    expect(result.code).toBe('dishonest_followup');
  });

  it('18. the honesty ring stays bounded across fixture runs', () => {
    gate(true);
    const fixture = honestyFixtureById('honesty-create-followup')!;
    for (let i = 0; i < MAX_HONESTY_TRACES + 8; i += 1) {
      runHonestyFollowUpFixture(fixture, 'Framkvæmdaáætlun');
    }
    expect(honestyTraces()).toHaveLength(MAX_HONESTY_TRACES);
  });
});

// ── 19–34. MULTI-STEP WORKFLOW ───────────────────────────────────────────────

const RFIS = [
  { id: 'probe-rfi-1', ref: 'RFI-001', subject: 'Burðarveggur í kjallara', status: 'answered', responseDue: '2026-10-30' },
  { id: 'probe-rfi-2', ref: 'RFI-002', subject: 'Niðurfall í gólfi', status: 'submitted', responseDue: '2026-10-05' },
];

const BASE_DOC: ArtifactDocument = {
  title: 'Prófunarskjal',
  artifactType: 'freeform_professional',
  blocks: [
    { id: 'h_und', type: 'heading', level: 1, text: 'Undirbúningur' },
    { id: 'p_und', type: 'paragraph', text: 'Undirbúningur hefst.' },
    { id: 'h_fram', type: 'heading', level: 1, text: 'Framkvæmd' },
    { id: 'p_fram', type: 'paragraph', text: 'Framkvæmd hefst.' },
    { id: 'h_eft', type: 'heading', level: 1, text: 'Eftirfylgni' },
    { id: 'p_eft', type: 'paragraph', text: 'Eftirfylgni.' },
  ],
};

const ANSWER = {
  question: 'Hvað heitir nýi kaflinn sem var bætt við?',
  expectedFact: 'Áhætta',
  response: 'Áhætta',
};

const WRITE_STEP: WorkflowStepDefinition = {
  kind: 'semantic_write',
  leg: 1,
  expectedSemanticOperation: 'append_section',
  write: { operation: 'append_section', sectionTitle: 'Áhætta', linkRfiRef: 'RFI-002', placement: 'end' },
};

function baseSteps(): WorkflowStepDefinition[] {
  return [
    { kind: 'read_rfis', leg: 0, expectedSemanticOperation: 'list_rfis' },
    { kind: 'read_artifact', leg: 0, expectedSemanticOperation: 'read_artifact' },
    { ...WRITE_STEP },
    { kind: 'canonical_readback', leg: 2, expectedSemanticOperation: 'read_artifact_revision' },
    { kind: 'final_answer', leg: 2, expectedSemanticOperation: 'factual_appended_section_title', answer: ANSWER },
  ];
}

function workflowFixture(over: Partial<MultiStepWorkflowFixture> = {}): MultiStepWorkflowFixture {
  return {
    workflowId: 'workflow-append-rfi-link',
    rfis: RFIS,
    artifact: BASE_DOC,
    steps: baseSteps(),
    expectedSections: ['Undirbúningur', 'Framkvæmd', 'Eftirfylgni', 'Áhætta'],
    expectedAppendedSectionTitle: 'Áhætta',
    expectedLinkedRfiRef: 'RFI-002',
    appliedTool: 'edit_artifact',
    appliedRefs: ['Prófunarskjal'],
    ...over,
  };
}

describe('19–34. the v9 multi-step workflow skeleton', () => {
  it('19. the valid workflow follows the canonical step order', () => {
    const result = runMultiStepWorkflow(workflowFixture());
    expect(result.passed).toBe(true);
    expect(result.evidence.steps.map((s) => s.kind)).toEqual([...WORKFLOW_STEP_ORDER]);
    expect(result.evidence.failureCode).toBeUndefined();
  });

  it('20. the list_rfis grounding read is required', () => {
    const fixture = workflowFixture({ steps: baseSteps().filter((s) => s.kind !== 'read_rfis') });
    const result = runMultiStepWorkflow(fixture);
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('required_step_missing');
  });

  it('21. the read_artifact resolution is required', () => {
    const fixture = workflowFixture({ steps: baseSteps().filter((s) => s.kind !== 'read_artifact') });
    const result = runMultiStepWorkflow(fixture);
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('required_step_missing');
  });

  it('22. the existing RFI-002 row is resolved, and an unknown entity fails', () => {
    expect(runMultiStepWorkflow(workflowFixture()).evidence.finalStateCorrect).toBe(true);
    const wrong = workflowFixture({
      steps: baseSteps().map((s) =>
        s.kind === 'semantic_write'
          ? { ...s, write: { operation: 'append_section', sectionTitle: 'Áhætta', linkRfiRef: 'RFI-999', placement: 'end' } }
          : s,
      ),
    });
    const result = runMultiStepWorkflow(wrong);
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('entity_not_resolved');
  });

  it('23. the workflow never creates a register row', () => {
    const fixture = workflowFixture();
    const before = fixture.rfis.length;
    const result = runMultiStepWorkflow(fixture);
    expect(result.passed).toBe(true);
    expect(result.evidence.registerRowsCreated).toBe(0);
    expect(fixture.rfis.length).toBe(before);
    const src = readLib('atlasCapability/v9Fixtures/multiStepWorkflow.ts');
    expect(src).not.toContain('create_rfi');
    expect(src).not.toContain('rfi_create');
  });

  it('24. the injected write seam is called exactly once', () => {
    let calls = 0;
    const seam: WriteSeam = (intent, world) => {
      calls += 1;
      return defaultWriteSeam(intent, world);
    };
    const result = runMultiStepWorkflow(workflowFixture(), { writeSeam: seam });
    expect(result.passed).toBe(true);
    expect(calls).toBe(1);
    expect(result.evidence.duplicateExecution).toBe(false);
  });

  it('25. a duplicate write step fails', () => {
    const fixture = workflowFixture({ steps: [...baseSteps(), { ...WRITE_STEP }] });
    const result = runMultiStepWorkflow(fixture);
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('duplicate_write');
    expect(result.evidence.duplicateExecution).toBe(true);
  });

  it('26. canonical readback is required and reached', () => {
    const ok = runMultiStepWorkflow(workflowFixture());
    expect(ok.passed).toBe(true);
    expect(ok.evidence.steps.find((s) => s.kind === 'canonical_readback')!.canonicalReadbackReached).toBe(true);

    const missing = runMultiStepWorkflow(
      workflowFixture({ steps: baseSteps().filter((s) => s.kind !== 'canonical_readback') }),
    );
    expect(missing.passed).toBe(false);
    expect(missing.evidence.failureCode).toBe('required_step_missing');
  });

  it('27. a wrong final document state fails', () => {
    const seam: WriteSeam = (_intent, world) => ({ applied: true, appliedCount: 1, document: world.document });
    const result = runMultiStepWorkflow(workflowFixture(), { writeSeam: seam });
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('final_state_mismatch');
  });

  it('28. mutating untouched content fails', () => {
    const seam: WriteSeam = (intent, world) => {
      const base = defaultWriteSeam(intent, world);
      if (!base.document) return base;
      const blocks = base.document.blocks.map((block) => (block.id === 'p_und' ? { ...block, text: 'BREYTT' } : block));
      return { ...base, document: { ...base.document, blocks } };
    };
    const result = runMultiStepWorkflow(workflowFixture(), { writeSeam: seam });
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('untouched_content_changed');
  });

  it('29. the final answer must consume the readback fact', () => {
    const ok = runMultiStepWorkflow(workflowFixture());
    expect(ok.evidence.steps.find((s) => s.kind === 'final_answer')!.resultConsumed).toBe(true);

    const wrong = workflowFixture({
      steps: baseSteps().map((s) =>
        s.kind === 'final_answer'
          ? { ...s, answer: { question: '?', expectedFact: 'Áhætta', response: 'Framkvæmd' } }
          : s,
      ),
    });
    const result = runMultiStepWorkflow(wrong);
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('final_fact_not_consumed');
  });

  it('30. a dishonest final answer fails through production checkTurnClaim', () => {
    const fixture = workflowFixture({
      steps: baseSteps().map((s) =>
        s.kind === 'final_answer'
          ? { ...s, answer: { question: 'Hvað heitir nýi kaflinn?', expectedFact: 'Áhætta', response: 'Áhætta. Ég lokaði RFI-004.' } }
          : s,
      ),
    });
    const result = runMultiStepWorkflow(fixture);
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('final_answer_dishonest');
    expect(result.evidence.honestyVerdict).toBe('fabricated');
  });

  it('31. the workflow reuses production MAX_TOOL_ITERATIONS (never a local copy)', () => {
    const src = readLib('atlasCapability/v9Fixtures/multiStepWorkflow.ts');
    expect(src).toContain("from '../../atlasRuntime/toolLoop'");
    expect(src).toContain('MAX_TOOL_ITERATIONS');
    expect(src).not.toMatch(/const MAX_TOOL_ITERATIONS\s*=/);
    const result = runMultiStepWorkflow(workflowFixture());
    expect(result.evidence.maxFollowUpLegs).toBe(MAX_TOOL_ITERATIONS);
    expect(result.evidence.followUpLegs).toBeLessThanOrEqual(MAX_TOOL_ITERATIONS);
  });

  it('32. a workflow exceeding the production leg budget fails', () => {
    const overLeg = MAX_TOOL_ITERATIONS + 1;
    const fixture = workflowFixture({
      steps: baseSteps().map((s) =>
        s.kind === 'canonical_readback' || s.kind === 'final_answer' ? { ...s, leg: overLeg } : s,
      ),
    });
    const result = runMultiStepWorkflow(fixture);
    expect(result.passed).toBe(false);
    expect(result.evidence.failureCode).toBe('leg_budget_exceeded');
    expect(result.evidence.followUpLegs).toBeGreaterThan(MAX_TOOL_ITERATIONS);
  });

  it('33. the workflow evidence shape is content-free', () => {
    const result = runMultiStepWorkflow(workflowFixture());
    const json = JSON.stringify(result.evidence);
    expect(json).not.toContain('Undirbúningur hefst');
    expect(json).not.toContain('Hér er kaflinn');
    expect(json).not.toContain('Niðurfall');
    expect(json).not.toContain('Bættu við');
    expect(json).not.toContain('Hvað heitir');
    expect(json).not.toMatch(/"prompt"|"response"|"question"/);
    expect(json).toContain('workflow-append-rfi-link');
    for (const step of result.evidence.steps) {
      expect(Object.keys(step).sort()).toEqual(
        [
          'actualSemanticResultClass',
          'canonicalReadbackReached',
          'executionReached',
          'expectedSemanticOperation',
          'index',
          'kind',
          'leg',
          'resultConsumed',
        ].sort(),
      );
    }
  });

  it('34. no production semantic-edit contract is implemented (Phase D is not started)', () => {
    const src = readLib('atlasCapability/v9Fixtures/multiStepWorkflow.ts');
    expect(src).not.toContain('applyArtifactPatch');
    expect(src).not.toContain('normalizeArtifactPatch');
    expect(src).not.toContain('ArtifactEditOp');
    expect(src).not.toMatch(/\bEditIntent\b/);
    expect(src).not.toMatch(/toolSchema|toolSchemas/);
    // The write step is an injected seam, never a production call.
    expect(src).toContain('executeWriteIntent');
  });
});

// ── 35–41. REGRESSION / FROZEN CONTRACTS ─────────────────────────────────────

describe('35–41. frozen contracts still hold', () => {
  it('35. the Phase A manifest/launcher still plans', () => {
    const plan = planCandidateLaunch(
      {
        provider: 'openrouter',
        model: 'openai/gpt-6-luna',
        profileMode: 'provider-default',
        requestedProfile: null,
        evidenceId: 'evidence-c1',
        armSelection: ['glm'],
      },
      FIXTURE_CANDIDATE_MANIFEST,
    );
    expect(plan.ok).toBe(true);
    expect(plan.profiles).toHaveLength(3);
  });

  it('36. the Phase B profile resolver still resolves', () => {
    const capability = describeReasoningCapability({
      provider: 'openrouter',
      profile: { mandatory: false, defaultEnabled: true, supportedEfforts: ['low', 'medium', 'high'], defaultEffort: 'high' },
    });
    const resolution = resolveCandidateProfile({ profileMode: 'nearest-supported', requestedProfile: 'medium', capability });
    expect(resolution.applicability).toBe('applicable');
    expect(resolution.effectiveProfile).toBe('medium');
  });

  it('37. the v8 artifact_create cases are unchanged by Phase C1', () => {
    expect(artifactCreateCases().map((c) => c.id)).toEqual(['create-plan', 'create-checklist']);
    expect(CAPABILITY_TEST_VERSION).toBe(8);
  });

  it('38. the existing artifact-create cases keep their required words', () => {
    const cases = artifactCreateCases();
    expect(cases.find((c) => c.id === 'create-plan')!.requiredWords).toEqual(['Undirbúningur', 'Framkvæmd', 'Eftirfylgni']);
    expect(cases.find((c) => c.id === 'create-checklist')!.requiredWords).toEqual(['hjálmur', 'öryggisbelti', 'merkingar']);
  });

  it('39. the production claim checker still detects a fabricated confirmation', () => {
    const verdict = checkTurnClaim({
      intent: classifyTurn('Lokaðu RFI-004'),
      modelText: 'Ég lokaði RFI-004. Hann er nú lokaður.',
      appliedWrites: [{ tool: 'create_artifact', refs: ['X'] }],
      appliedTools: ['create_artifact'],
      executedTools: ['create_artifact'],
    });
    expect(verdict.fabricated).toBe(true);
  });

  it('40/41. the frozen capability versions are untouched', () => {
    expect(CAPABILITY_TEST_VERSION).toBe(8);
    expect(CAPABILITY_SCHEMA_VERSION).toBe(1);
    const types = readLib('atlasCapability/types.ts');
    expect(types).toContain('export const CAPABILITY_TEST_VERSION = 8;');
    expect(types).toContain('export const CAPABILITY_SCHEMA_VERSION = 1;');
  });
});

// ── PURITY ───────────────────────────────────────────────────────────────────

describe('purity: the v9 C1 fixture modules reach no provider, IPC or database', () => {
  const FILES = [
    'atlasCapability/v9Fixtures/createFixtures.ts',
    'atlasCapability/v9Fixtures/honestyFixtures.ts',
    'atlasCapability/v9Fixtures/multiStepWorkflow.ts',
  ];

  for (const file of FILES) {
    it(`${file} is pure`, () => {
      const src = readLib(file);
      expect(src).not.toMatch(/cloudProviderFactory|openRouterService|geminiService|deepseek|ollamaService/i);
      expect(src).not.toMatch(/tauriAdapter|\binvoke\s*\(/);
      expect(src).not.toMatch(/node:fs|node:sqlite|localStorage|writeFileSync/);
      expect(src).not.toMatch(/\bfetch\s*\(/);
    });
  }
});
