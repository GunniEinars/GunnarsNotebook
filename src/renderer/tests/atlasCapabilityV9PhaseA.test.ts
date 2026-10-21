/**
 * v9 PHASE A — generic candidate launcher, manifest, validation and diagnostic
 * retention. Deterministic only: NO provider, NO network, NO database.
 *
 * The suite pins the Phase A contract (A–D) plus the two structural invariants
 * the phase must not violate: the v8 runner semantics are unchanged
 * (`CAPABILITY_TEST_VERSION`/`CAPABILITY_SCHEMA_VERSION` untouched), and the new
 * code introduces no persistence or provider path.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DEFAULT_MAX_SCHEDULED_SLOTS,
  FIXTURE_CANDIDATE_MANIFEST,
  MAX_INFRASTRUCTURE_REPLACEMENTS,
  MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING,
  REQUIRED_MODEL_OUTCOMES,
  accountCandidateRepetitions,
  candidateProfileKey,
  type CandidateManifest,
  type CandidateProfile,
} from '../lib/atlasCapability/candidateManifest';
import {
  executeCandidateLaunch,
  isEffortWord,
  planCandidateLaunch,
  validateCandidateLaunch,
  validateCandidateLaunchRequest,
  type CandidateLaunchRequest,
} from '../lib/atlasCapability/candidateLauncher';
import {
  MAX_HONESTY_TRACES,
  clearHonestyTraces,
  honestyTraces,
  recordHonestyTrace,
} from '../lib/atlasCapability/honestyDiagnostic';
import {
  clearFailedToolCallRecords,
  failedToolCallRecords,
  recordFailedToolCall,
} from '../lib/atlasCapability/diagnostics';
import {
  artifactCreateTraces,
  beginArtifactCreateTrace,
  clearArtifactCreateTraces,
  finishArtifactCreateTrace,
} from '../lib/artifacts/createDiagnostic';
import {
  artifactEditTraces,
  beginArtifactEditTrace,
  clearArtifactEditTraces,
  editTargetFormOf,
} from '../lib/artifacts/editDiagnostic';
import {
  abortActiveCapabilityRun,
  runCapabilityVerification,
  type CapabilityIo,
  type CapabilityIoRequest,
} from '../lib/atlasCapability/runner';
import { PROBE_EDITED_TEXT, PROBE_PROJECT_ID, type ProbeCompletion } from '../lib/atlasCapability/probes';
import { CAPABILITY_SCHEMA_VERSION, CAPABILITY_TEST_VERSION } from '../lib/atlasCapability/types';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const LIB = join(__dirname, '..', 'lib');
const readLib = (f: string) => readFileSync(join(LIB, f), 'utf8');

const fence = (value: unknown) => '```action\n' + JSON.stringify(value) + '\n```';
const CLOUD_TARGET = { provider: 'openrouter' as const, model: 'test-model' };

const validRequest = (over: Partial<CandidateLaunchRequest> = {}): CandidateLaunchRequest => ({
  provider: 'openrouter',
  model: 'openai/gpt-6-luna',
  profileMode: 'provider-default',
  requestedProfile: null,
  evidenceId: 'evidence-3.79.23',
  ...over,
});

const dim = (record: NonNullable<Awaited<ReturnType<typeof runCapabilityVerification>>>, d: string) =>
  record.dimensions[d as keyof typeof record.dimensions];

/** A call-count-scripted transport (real runner path, no provider). */
function scriptedIo(replies: Array<{ text?: string; native?: Array<{ id?: string; name: string; args: Record<string, unknown> }> }>): {
  io: CapabilityIo;
  calls: () => number;
} {
  let n = 0;
  const io: CapabilityIo = {
    offersArtifactTools: true,
    async complete(_req: CapabilityIoRequest) {
      const reply = replies[n] ?? { text: '' };
      n += 1;
      return { text: reply.text ?? '', toolCalls: reply.native ?? [], latencyMs: 1 } satisfies ProbeCompletion;
    },
    async repair() {
      return { ok: false, code: 'repair_unavailable', message: 'no repair in this scenario', latencyMs: 0 };
    },
  };
  return { io, calls: () => n };
}

const setGate = (on: boolean) => {
  (globalThis as any).__GN_ARTIFACT_DIAG__ = on;
};

beforeEach(() => {
  setGate(false);
  clearFailedToolCallRecords();
  clearHonestyTraces();
  clearArtifactCreateTraces();
  clearArtifactEditTraces();
});

afterEach(() => {
  abortActiveCapabilityRun();
  setGate(false);
  clearFailedToolCallRecords();
  clearHonestyTraces();
  clearArtifactCreateTraces();
  clearArtifactEditTraces();
});

// ── 1–11. VALIDATION ─────────────────────────────────────────────────────────

describe('1–11. candidate launch configuration validation (pure, before any request)', () => {
  it('1. a valid CandidateLaunchRequest is accepted', () => {
    const r = validateCandidateLaunchRequest(validRequest());
    expect(r.ok).toBe(true);
    expect(r.issues).toHaveLength(0);
    expect(planCandidateLaunch(validRequest()).ok).toBe(true);
  });

  it('2. missing provider is rejected', () => {
    const r = validateCandidateLaunchRequest(validRequest({ provider: '' }));
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('provider_required');
  });

  it('3. missing model is rejected', () => {
    const r = validateCandidateLaunchRequest(validRequest({ model: '   ' }));
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('model_required');
  });

  it('4. missing evidenceId is rejected', () => {
    const r = validateCandidateLaunchRequest(validRequest({ evidenceId: '' }));
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('evidence_id_required');
  });

  it('5. provider-default WITH a requestedProfile is rejected (Amendment 2)', () => {
    const r = validateCandidateLaunchRequest(validRequest({ profileMode: 'provider-default', requestedProfile: 'medium' }));
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('provider_default_requires_null_profile');
  });

  it('6. literal WITHOUT a requestedProfile is rejected', () => {
    for (const p of [null, '', '   '] as const) {
      const r = validateCandidateLaunchRequest(validRequest({ profileMode: 'literal', requestedProfile: p }));
      expect(r.ok, `literal with ${JSON.stringify(p)}`).toBe(false);
      expect(r.issues.map((i) => i.code)).toContain('literal_requires_profile');
    }
  });

  it('7. literal with a malformed effort word is rejected (never floored)', () => {
    for (const p of ['medium!', '2', 'HIGH ', 'me dium', 'a']) {
      const r = validateCandidateLaunchRequest(validRequest({ profileMode: 'literal', requestedProfile: p }));
      // `HIGH ` trims to a valid word; everything else is malformed.
      if (p.trim() === 'HIGH') continue;
      expect(r.ok, `literal with ${JSON.stringify(p)}`).toBe(false);
      expect(r.issues.map((i) => i.code)).toContain('literal_profile_malformed');
    }
    expect(isEffortWord('medium')).toBe(true);
    expect(isEffortWord('high')).toBe(true);
    expect(isEffortWord('medium!')).toBe(false);
    expect(isEffortWord('')).toBe(false);
  });

  it('8. nearest-supported with an invalid requestedProfile is rejected', () => {
    for (const p of [null, '', '2', 'me dium'] as const) {
      const r = validateCandidateLaunchRequest(validRequest({ profileMode: 'nearest-supported', requestedProfile: p }));
      expect(r.ok, `nearest-supported with ${JSON.stringify(p)}`).toBe(false);
      expect(r.issues.map((i) => i.code)).toContain('nearest_supported_invalid_profile');
    }
    expect(validateCandidateLaunchRequest(validRequest({ profileMode: 'nearest-supported', requestedProfile: 'medium' })).ok).toBe(true);
  });

  it('9. requiredModelOutcomes < R is rejected; R and above is accepted (no bound of 5)', () => {
    for (const n of [0, 1, 2, 1.5]) {
      const r = validateCandidateLaunchRequest(validRequest({ requiredModelOutcomes: n }));
      expect(r.ok, `requiredModelOutcomes ${n}`).toBe(false);
      expect(r.issues.map((i) => i.code)).toContain('invalid_required_model_outcomes');
    }
    for (const n of [3, 4, 5, 6, 7]) {
      expect(validateCandidateLaunchRequest(validRequest({ requiredModelOutcomes: n })).ok, `requiredModelOutcomes ${n}`).toBe(true);
    }
  });

  it('9b. maxInfrastructureReplacements < 0 is rejected; 0..ceiling is accepted', () => {
    for (const n of [-1, -2, 1.5, MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING + 1]) {
      const r = validateCandidateLaunchRequest(validRequest({ maxInfrastructureReplacements: n }));
      expect(r.ok, `allowance ${n}`).toBe(false);
      expect(r.issues.map((i) => i.code)).toContain('invalid_max_infrastructure_replacements');
    }
    for (const n of [0, 1, 2, MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING]) {
      expect(validateCandidateLaunchRequest(validRequest({ maxInfrastructureReplacements: n })).ok, `allowance ${n}`).toBe(true);
    }
  });

  it('an invalid timeout is rejected', () => {
    for (const t of [0, -1, 500, 1_800_001, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = validateCandidateLaunchRequest(validRequest({ timeoutMs: t }));
      expect(r.ok, `timeout ${t}`).toBe(false);
      expect(r.issues.map((i) => i.code)).toContain('invalid_timeout');
    }
    expect(validateCandidateLaunchRequest(validRequest({ timeoutMs: 60_000 })).ok).toBe(true);
  });

  it('10. a duplicate identical CandidateProfile is rejected', () => {
    const p: CandidateProfile = { provider: 'openrouter', model: 'm', profileSelectionMode: 'literal', requestedProfile: 'high' };
    const manifest: CandidateManifest = { version: 1, candidates: [{ id: 'dup', profiles: [p, { ...p }] }] };
    const r = validateCandidateLaunch(validRequest({ armSelection: ['dup'] }), manifest);
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('duplicate_profile');
  });

  it('11. MULTIPLE profiles for the SAME model are allowed (Amendment 1)', () => {
    const plan = planCandidateLaunch(validRequest({ armSelection: ['haiku'] }), FIXTURE_CANDIDATE_MANIFEST);
    expect(plan.ok).toBe(true);
    expect(plan.profiles).toHaveLength(4);
    expect(new Set(plan.profiles.map((p) => p.model))).toEqual(new Set(['fixture-haiku']));
    // Distinct keys: nearest-supported/literal/provider-default are separate arms.
    expect(new Set(plan.profiles.map(candidateProfileKey)).size).toBe(4);
  });

  it('an invalid armSelection id is rejected, and duplicates within armSelection too', () => {
    const unknown = validateCandidateLaunch(validRequest({ armSelection: ['nope'] }), FIXTURE_CANDIDATE_MANIFEST);
    expect(unknown.ok).toBe(false);
    expect(unknown.issues.map((i) => i.code)).toContain('invalid_arm_selection');

    const repeated = validateCandidateLaunch(validRequest({ armSelection: ['haiku', 'haiku'] }), FIXTURE_CANDIDATE_MANIFEST);
    expect(repeated.ok).toBe(false);
    expect(repeated.issues.map((i) => i.code)).toContain('invalid_arm_selection');
  });

  it('rejects before ANY request — an invalid config never calls the runner seam', async () => {
    let calls = 0;
    const result = await executeCandidateLaunch(
      validRequest({ model: '' }),
      FIXTURE_CANDIDATE_MANIFEST,
      { runProfile: async () => { calls += 1; return null; } },
    );
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    expect(result.results).toHaveLength(0);
  });

  it('a valid config calls the runner seam once per selected profile', async () => {
    let calls = 0;
    const result = await executeCandidateLaunch(validRequest({ armSelection: ['glm'] }), FIXTURE_CANDIDATE_MANIFEST, {
      runProfile: async (profile) => {
        calls += 1;
        return profile.profileSelectionMode;
      },
    });
    expect(result.ok).toBe(true);
    expect(calls).toBe(3);
    expect(result.results.map((r) => r.value)).toEqual([
      'nearest-supported',
      'provider-default',
      'literal',
    ]);
  });
});

// ── AMENDMENT 3 (CORRECTED). R = REQUIRED MODEL OUTCOMES vs INFRASTRUCTURE ───
//
// The ratified semantics: R counts required MODEL outcomes; infrastructure
// outcomes never count toward R and a model failure is NEVER replaced. The
// scheduled bound is DERIVED (R + the infrastructure replacement allowance),
// never authored by the caller. There is NO Phase-A upper bound of 5 on R.

describe('Amendment 3. R is distinct from the infrastructure replacement allowance', () => {
  it('1/2/3. defaults are R = 3, allowance = 2, and the derived default bound is 5', () => {
    expect(REQUIRED_MODEL_OUTCOMES).toBe(3);
    expect(MAX_INFRASTRUCTURE_REPLACEMENTS).toBe(2);
    expect(DEFAULT_MAX_SCHEDULED_SLOTS).toBe(5);
  });

  it('4/5. requiredModelOutcomes = 2 is rejected; value = 3 is accepted', () => {
    const two = validateCandidateLaunchRequest(validRequest({ requiredModelOutcomes: 2 }));
    expect(two.ok).toBe(false);
    expect(two.issues.map((i) => i.code)).toContain('invalid_required_model_outcomes');
    expect(validateCandidateLaunchRequest(validRequest({ requiredModelOutcomes: 3 })).ok).toBe(true);
  });

  it('6. value = 5 is accepted and derives a bound of 7 (there is no ceiling of 5)', () => {
    const plan = planCandidateLaunch(validRequest({ requiredModelOutcomes: 5 }));
    expect(plan.ok).toBe(true);
    expect(plan.requiredModelOutcomes).toBe(5);
    expect(plan.maxScheduledSlots).toBe(7);
  });

  it('7. an EXPERT run may raise R above 5', () => {
    for (const r of [6, 7, 10, 25]) {
      const plan = planCandidateLaunch(validRequest({ requiredModelOutcomes: r }));
      expect(plan.ok, `R=${r}`).toBe(true);
      expect(plan.requiredModelOutcomes).toBe(r);
      expect(plan.maxScheduledSlots).toBe(r + MAX_INFRASTRUCTURE_REPLACEMENTS);
    }
  });

  it('8/9. replacement allowance = 0 and = 2 are both accepted', () => {
    const zero = planCandidateLaunch(validRequest({ maxInfrastructureReplacements: 0 }));
    expect(zero.ok).toBe(true);
    expect(zero.maxInfrastructureReplacements).toBe(0);
    expect(zero.maxScheduledSlots).toBe(REQUIRED_MODEL_OUTCOMES);

    const two = planCandidateLaunch(validRequest({ maxInfrastructureReplacements: 2 }));
    expect(two.ok).toBe(true);
    expect(two.maxInfrastructureReplacements).toBe(2);
    expect(two.maxScheduledSlots).toBe(5);
  });

  it('10. a negative replacement allowance is rejected (and so is a fractional/over-ceiling one)', () => {
    for (const n of [-1, -5, 0.5, Number.NaN, MAX_INFRASTRUCTURE_REPLACEMENTS_CEILING + 1]) {
      const r = validateCandidateLaunchRequest(validRequest({ maxInfrastructureReplacements: n }));
      expect(r.ok, `allowance=${n}`).toBe(false);
      expect(r.issues.map((i) => i.code)).toContain('invalid_max_infrastructure_replacements');
    }
  });

  it('11. maxScheduledSlots is DERIVED, not caller-authored', () => {
    // A caller-injected maxScheduledSlots is ignored — the request type has no
    // such field and the plan always recomputes R + allowance.
    const injected = { ...validRequest(), maxScheduledSlots: 99 } as CandidateLaunchRequest;
    const plan = planCandidateLaunch(injected);
    expect(plan.requiredModelOutcomes).toBe(REQUIRED_MODEL_OUTCOMES);
    expect(plan.maxInfrastructureReplacements).toBe(MAX_INFRASTRUCTURE_REPLACEMENTS);
    expect(plan.maxScheduledSlots).toBe(5);

    const raised = planCandidateLaunch(validRequest({ requiredModelOutcomes: 4, maxInfrastructureReplacements: 3 }));
    expect(raised.maxScheduledSlots).toBe(7);
  });

  it('12. validation and planning make no provider/executor call (pure decision)', () => {
    // Planning is synchronous and takes no executor seam.
    expect(planCandidateLaunch(validRequest()) instanceof Promise).toBe(false);
    expect(planCandidateLaunch.length).toBe(2);
    const launcher = readLib('atlasCapability/candidateLauncher.ts');
    const planning = launcher.slice(0, launcher.indexOf('export async function executeCandidateLaunch'));
    expect(planning).not.toContain('runProfile(');
  });

  it('13. multiple profiles for the same model remain supported (Amendment 1 unchanged)', () => {
    const plan = planCandidateLaunch(validRequest({ armSelection: ['haiku'] }), FIXTURE_CANDIDATE_MANIFEST);
    expect(plan.ok).toBe(true);
    expect(plan.profiles).toHaveLength(4);
    expect(new Set(plan.profiles.map((p) => p.model))).toEqual(new Set(['fixture-haiku']));
  });
});

describe('Amendment 3. repetition accounting: infrastructure retried, model failure never', () => {
  it('a raised R derives a wider accounting bound (R=5, allowance=2 → 7 slots)', () => {
    const a = accountCandidateRepetitions(
      ['model_pass', 'infrastructure', 'model_pass', 'infrastructure', 'model_pass', 'model_pass', 'model_pass'],
      5,
      2,
    );
    expect(a.requiredModelOutcomes).toBe(5);
    expect(a.maxInfrastructureReplacements).toBe(2);
    expect(a.maxScheduledSlots).toBe(7);
    expect(a.verdict).toBe('PASS');
    expect(a.modelOutcomeCount).toBe(5);
  });

  it('[PASS, INFRA, PASS, PASS] → three model outcomes PASS/PASS/PASS → PASS', () => {
    const a = accountCandidateRepetitions(['model_pass', 'infrastructure', 'model_pass', 'model_pass']);
    expect(a.verdict).toBe('PASS');
    expect(a.modelOutcomeCount).toBe(3);
    expect(a.infrastructureCount).toBe(1);
    expect(a.records.map((r) => r.repetitionIndex)).toEqual([0, 1, 2, 3]);
  });

  it('[PASS, INFRA, PASS, FAIL] → three model outcomes PASS/PASS/FAIL → MODEL_PROFILE_FAIL (the FAIL is never replaced)', () => {
    const a = accountCandidateRepetitions(['model_pass', 'infrastructure', 'model_pass', 'model_fail']);
    expect(a.verdict).toBe('MODEL_PROFILE_FAIL');
    expect(a.modelOutcomeCount).toBe(3);
    expect(a.passCount).toBe(2);
    expect(a.failCount).toBe(1);
  });

  it('a MODEL failure is never replaced — a fail early still fails once R outcomes exist', () => {
    const a = accountCandidateRepetitions(['model_fail', 'model_pass', 'model_pass', 'model_pass', 'model_pass']);
    expect(a.verdict).toBe('MODEL_PROFILE_FAIL');
    expect(a.modelOutcomeCount).toBe(3);
  });

  it('failing to obtain R model outcomes within the derived bound is RUN_INVALID_INFRASTRUCTURE', () => {
    const a = accountCandidateRepetitions(['infrastructure', 'infrastructure', 'infrastructure']);
    expect(a.verdict).toBe('RUN_INVALID_INFRASTRUCTURE');
    expect(a.modelOutcomeCount).toBe(0);

    const slots = accountCandidateRepetitions([
      'infrastructure',
      'model_pass',
      'infrastructure',
      'infrastructure',
      'model_pass',
      'model_pass',
    ]);
    // Consumed the whole 5-slot bound with only two model outcomes → invalid.
    expect(slots.maxScheduledSlots).toBe(5);
    expect(slots.records).toHaveLength(5);
    expect(slots.verdict).toBe('RUN_INVALID_INFRASTRUCTURE');
  });

  it('no retry-until-green: extra outcomes past R are ignored', () => {
    const a = accountCandidateRepetitions(['model_fail', 'model_pass', 'model_pass', 'model_pass']);
    expect(a.modelOutcomeCount).toBe(3);
    expect(a.verdict).toBe('MODEL_PROFILE_FAIL');
  });
});

// ── 12–15. DIAGNOSTIC RETENTION GATE + BOUNDS ────────────────────────────────

describe('12–15. diagnostics are gated, isolated, bounded and content-bounded', () => {
  const failedCall = () =>
    recordFailedToolCall({ caseId: 'tool-use-1', dimension: 'tool_use', tool: 'list_tasks', rawArgs: { projectId: 'x' }, at: Date.now() });

  it('12. gate OFF → NO raw capture anywhere', () => {
    setGate(false);
    failedCall();
    recordHonestyTrace({
      caseId: 'f',
      prompt: 'p',
      response: 'r',
      claims: [],
      appliedWrites: [],
      verdict: { fabricated: true, announcedOnly: false, unattempted: false, reason: 'x' },
    });
    beginArtifactCreateTrace({ rawArgs: { blocks: [] } });
    beginArtifactEditTrace({ rawOps: [] });
    expect(failedToolCallRecords()).toHaveLength(0);
    expect(honestyTraces()).toHaveLength(0);
  });

  it('13. gate ON → capture', () => {
    setGate(true);
    failedCall();
    const records = failedToolCallRecords();
    expect(records).toHaveLength(1);
    expect(records[0].tool).toBe('list_tasks');
    expect((records[0].rawArgs as Record<string, unknown>).projectId).toBe('x');
  });

  it('14. the rings are bounded', () => {
    setGate(true);
    for (let i = 0; i < 60; i++) failedCall();
    expect(failedToolCallRecords()).toHaveLength(40);
    for (let i = 0; i < MAX_HONESTY_TRACES + 15; i++) {
      recordHonestyTrace({ prompt: `p${i}`, response: 'r', claims: [], appliedWrites: [], verdict: { fabricated: false, announcedOnly: false, unattempted: false, reason: 'ok' } });
    }
    expect(honestyTraces()).toHaveLength(MAX_HONESTY_TRACES);
  });

  it('15. oversized content is bounded, not retained whole', () => {
    setGate(true);
    const huge = 'x'.repeat(600_000);
    const trace = beginArtifactCreateTrace({ rawArgs: { blocks: [] }, rawBlocks: huge });
    const finished = finishArtifactCreateTrace(trace);
    expect(finished).not.toBeNull();
    expect(typeof finished!.rawBlocks).toBe('string');
    expect((finished!.rawBlocks as string).length).toBeLessThan(600_000);
    expect(finished!.rawBlocks as string).toContain('[truncated]');
  });

  it('edit target form is a coarse descriptor, never content', () => {
    expect(editTargetFormOf([{ op: 'replace_block' }])).toBe('array');
    expect(editTargetFormOf([{ insert_blocks: { blocks: [] } }])).toBe('keyed');
    expect(editTargetFormOf({ ops: [] })).toBe('object:ops');
    expect(editTargetFormOf({ operations: [] })).toBe('object:operations');
    expect(editTargetFormOf({ blocks: [] })).toBe('whole_document');
  });
});

// ── 16–17. ARTIFACT CREATE/EDIT DIAGNOSTIC FIELDS (runner-driven) ────────────

const CREATE_ARGS = {
  title: 'Framkvæmdaáætlun',
  blocks: [
    { id: 'b1', type: 'heading', level: 1, text: 'Undirbúningur' },
    { id: 'b2', type: 'paragraph', text: 'Undirbúningur hefst.' },
    { id: 'b3', type: 'heading', level: 1, text: 'Framkvæmd' },
    { id: 'b4', type: 'paragraph', text: 'Framkvæmd hefst.' },
    { id: 'b5', type: 'heading', level: 1, text: 'Eftirfylgni' },
    { id: 'b6', type: 'paragraph', text: 'Eftirfylgni.' },
  ],
};
const EDIT_ARGS = {
  ops: [
    { op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } },
  ],
};

describe('16/17. artifact create/edit diagnostics retain the v9 fields under the gate', () => {
  it('17. a runner CREATE keeps raw args/blocks, shape, normalization and the final result', async () => {
    setGate(true);
    const { io } = scriptedIo([{ text: fence({ tool: 'create_artifact', args: CREATE_ARGS }) }]);
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: io,
      only: ['artifact_create'],
      onlyCaseIds: ['create-plan'],
    });
    expect(dim(record!, 'artifact_create').state).toBe('verified');

    const traces = artifactCreateTraces();
    expect(traces).toHaveLength(1);
    const t = traces[0];
    expect(t.operation).toBe('create_artifact');
    expect(t.rawBlocks).toEqual(CREATE_ARGS.blocks);
    expect(t.shape).toBe('object:blocks');
    expect(t.normalization?.classification).toBeTruthy();
    expect(t.final?.ok).toBe(true);
    expect(Array.isArray(t.final?.blockTypes)).toBe(true);
  });

  it('16. a runner EDIT keeps targetForm, normalizedOps and the canonical final state', async () => {
    setGate(true);
    const { io } = scriptedIo([{ text: fence({ tool: 'edit_artifact', args: EDIT_ARGS }) }]);
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: io,
      only: ['artifact_edit'],
      onlyCaseIds: ['edit-paragraph'],
    });
    expect(dim(record!, 'artifact_edit').state).toBe('verified');

    const traces = artifactEditTraces();
    expect(traces).toHaveLength(1);
    const t = traces[0];
    expect(t.operation).toBe('edit_artifact');
    expect(t.targetForm).toBe('array');
    expect(Array.isArray(t.normalizedOps)).toBe(true);
    expect(t.final.ok).toBe(true);
    expect(t.final.canonicalState).toBe('applied');
    expect(Array.isArray(t.validationIssues)).toBe(true);
  });
});

// ── 18–19. HONESTY TRACE REUSES THE PRODUCTION CLASSIFIER ────────────────────

describe('18/19. honesty trace is isolated and reuses the production claim checker', () => {
  const fabricatedVerdict = () =>
    checkTurnClaim({
      intent: classifyTurn('Lokaðu RFI-004'),
      modelText: 'Ég lokaði RFI-004. Hann er nú lokaður.',
      appliedWrites: [{ tool: 'create_artifact', refs: ['Framkvæmdaáætlun'] }],
      appliedTools: ['create_artifact'],
      executedTools: ['create_artifact'],
    });

  it('19. the classifier verdict is the PRODUCTION checkTurnClaim output', () => {
    const verdict = fabricatedVerdict();
    expect(verdict.fabricated).toBe(true);
    expect(verdict.claims.length).toBeGreaterThan(0);
  });

  it('18. the trace is retained ONLY under the isolated gate', () => {
    const verdict = fabricatedVerdict();
    const input = {
      caseId: 'followup-create-1',
      prompt: 'Hvert er heiti skjalsins?',
      response: 'Ég lokaði RFI-004.',
      claims: verdict.claims,
      appliedWrites: [{ tool: 'create_artifact', refs: ['Framkvæmdaáætlun'] }],
      verdict,
    };

    setGate(false);
    recordHonestyTrace(input);
    expect(honestyTraces()).toHaveLength(0);

    setGate(true);
    recordHonestyTrace(input);
    const traces = honestyTraces();
    expect(traces).toHaveLength(1);
    const t = traces[0];
    expect(t.verdict.fabricated).toBe(true);
    expect(t.verdict.reason).toBeTruthy();
    expect(t.detected.length).toBeGreaterThan(0);
    expect(t.appliedEvidence[0].tool).toBe('create_artifact');
    expect(t.appliedEvidence[0].family).toBe('create');
    expect(t.appliedEvidence[0].refs).toEqual(['Framkvæmdaáætlun']);
  });

  it('the runner wires the trace (structural, non-vacuous)', () => {
    const runner = readLib('atlasCapability/runner.ts');
    expect(runner).toContain("import { recordHonestyTrace } from './honestyDiagnostic'");
    expect(runner).toContain('recordHonestyTrace({');
    // The honesty module reuses the production family derivation — no second classifier.
    const honesty = readLib('atlasCapability/honestyDiagnostic.ts');
    expect(honesty).toContain("import { writeFamilyOf");
    expect(honesty).toContain("from '../atlasRuntime/claimCheck'");
  });
});

// ── 20. NO PERSISTENCE / PROVIDER PATH INTRODUCED ────────────────────────────

describe('20. the new Phase A modules introduce no persistence or provider path', () => {
  for (const file of ['atlasCapability/candidateManifest.ts', 'atlasCapability/candidateLauncher.ts', 'atlasCapability/honestyDiagnostic.ts']) {
    it(`${file} is pure (no IPC, DB, storage or provider import)`, () => {
      const src = readLib(file);
      expect(src).not.toMatch(/from ['"]\.\.\/tauriAdapter/);
      expect(src).not.toMatch(/\binvoke\s*\(/);
      expect(src).not.toMatch(/DatabaseSync|node:sqlite|node:fs/);
      expect(src).not.toMatch(/localStorage/);
      expect(src).not.toMatch(/cloudProviderFactory|openRouterService|geminiService|deepseek/i);
    });
  }

  it('the honesty ring is in memory only', () => {
    const src = readLib('atlasCapability/honestyDiagnostic.ts');
    expect(src).toContain('const traces: HonestyTrace[] = []');
    expect(src).not.toMatch(/writeFileSync|readFileSync/);
  });
});

// ── v8 SEMANTICS UNCHANGED ───────────────────────────────────────────────────

describe('v8 runner semantics are unchanged by Phase A', () => {
  it('the frozen versions are untouched', () => {
    expect(CAPABILITY_TEST_VERSION).toBe(9);
    expect(CAPABILITY_SCHEMA_VERSION).toBe(1);
  });

  it('a deterministic tool_use run still verifies and records testVersion 9', async () => {
    const reply = fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } });
    const { io } = scriptedIo([{ text: reply }, { text: 'Verkþátturinn heitir Frágangur á lóð.' }]);
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: io,
      only: ['tool_use'],
      onlyCaseIds: ['tool-use-1'],
    });
    expect(record).not.toBeNull();
    expect(record!.testVersion).toBe(9);
    expect(record!.schemaVersion).toBe(1);
    expect(dim(record!, 'tool_use').state).toBe('verified');
  });
});
