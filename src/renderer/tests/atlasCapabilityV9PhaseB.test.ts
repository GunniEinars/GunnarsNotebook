/**
 * v9 PHASE B — CandidateProfile reasoning resolution and the repetition
 * executor. Deterministic only: NO provider, NO network, NO database.
 *
 * The suite pins the Phase B contract (Parts A–F): profile resolution for the
 * three modes, the per-slot infrastructure retry / model-failure semantics, the
 * required A–G repetitions, profile independence, and the two structural
 * invariants the phase must not violate (the frozen v8 versions, and no
 * provider/persistence path introduced).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describeReasoningCapability, type ReasoningCapability } from '../lib/atlasReasoning/capability';
import type { ReasoningProfile } from '../lib/cloudModelCatalog';
import type { CandidateManifest } from '../lib/atlasCapability/candidateManifest';
import {
  compareProfileFingerprint,
  fingerprintProfile,
  resolveCandidateProfile,
  targetRankForRequestedProfile,
  type CandidateProfileResolution,
} from '../lib/atlasCapability/profileResolution';
import {
  executeCandidateRepetitions,
  formatCandidateAttemptId,
  type CandidateAttemptOutcome,
  type CandidateOutcomeClass,
  type RepetitionDeps,
} from '../lib/atlasCapability/repetitionEngine';
import {
  executeResolvedLaunch,
  planResolvedCandidateLaunch,
  type CapabilityResolver,
  type ResolvedCandidateProfile,
} from '../lib/atlasCapability/resolvedLaunch';
import type { CandidateLaunchRequest } from '../lib/atlasCapability/candidateLauncher';
import { CAPABILITY_SCHEMA_VERSION, CAPABILITY_TEST_VERSION } from '../lib/atlasCapability/types';
import { FIXTURE_CANDIDATE_MANIFEST } from '../lib/atlasCapability/candidateManifest';

const LIB = join(__dirname, '..', 'lib');
const readLib = (f: string) => readFileSync(join(LIB, f), 'utf8');

// ── Synthetic reasoning capabilities (no provider) ───────────────────────────

const REASONING_PROFILE = (over: Partial<ReasoningProfile>): ReasoningProfile => ({
  mandatory: false,
  defaultEnabled: true,
  supportedEfforts: [],
  defaultEffort: null,
  ...over,
});

/** Build a CONFIGURABLE capability the way production would describe one. */
const configurable = (
  supportedEfforts: string[],
  over: Partial<ReasoningProfile> = {},
): ReasoningCapability =>
  describeReasoningCapability({
    provider: 'openrouter',
    profile: REASONING_PROFILE({ supportedEfforts, ...over }),
  });

const UNKNOWN_ROUTE: ReasoningCapability = describeReasoningCapability({ provider: 'openai-compatible', profile: null });
const UNKNOWN_NOT_PUBLISHED: ReasoningCapability = describeReasoningCapability({ provider: 'openrouter', profile: null });
const UNSUPPORTED_ROUTE: ReasoningCapability = describeReasoningCapability({
  provider: 'gemini',
  profile: REASONING_PROFILE({ supportedEfforts: ['low', 'high', 'max'] }),
});

const LADDER = ['minimal', 'low', 'medium', 'high', 'max'];

const resolve = (
  profileMode: 'nearest-supported' | 'provider-default' | 'literal',
  requestedProfile: string | null,
  capability: ReasoningCapability,
): CandidateProfileResolution => resolveCandidateProfile({ profileMode, requestedProfile, capability });

// ── Repetition seam ──────────────────────────────────────────────────────────

type SeamStep = CandidateAttemptOutcome | CandidateOutcomeClass;
const normalise = (s: SeamStep): CandidateAttemptOutcome =>
  typeof s === 'string' ? { outcomeClass: s } : s;

function scriptedSeam(steps: SeamStep[]) {
  let n = 0;
  const calls: Array<{ slotIndex: number; attemptIndex: number; outcomeClass: CandidateOutcomeClass }> = [];
  const deps: RepetitionDeps = {
    attempt: async (slotIndex, attemptIndex) => {
      const step = normalise(steps[n] ?? 'infrastructure');
      n += 1;
      calls.push({ slotIndex, attemptIndex, outcomeClass: step.outcomeClass });
      return step;
    },
  };
  return { deps, calls, count: () => n };
}

const runRepetition = (steps: SeamStep[], R = 3, allowance = 2) =>
  executeCandidateRepetitions(
    { requiredModelOutcomes: R, maxInfrastructureReplacements: allowance },
    scriptedSeam(steps).deps,
  );

// ── PART A — PROFILE RESOLUTION (1–17) ───────────────────────────────────────

describe('A. nearest-supported is rank-normalised', () => {
  it('1. exact supported Medium selects Medium', () => {
    const r = resolve('nearest-supported', 'medium', configurable(LADDER));
    expect(r.applicability).toBe('applicable');
    expect(r.effectiveProfile).toBe('medium');
    expect(r.sendExplicitEffort).toBe(true);
    expect(r.explicitEffort).toBe('medium');
    expect(r.floored).toBe(false);
    expect(r.reasoningSource).toBe('ranked_selection');
  });

  it('2. Medium against low/high/max selects low and floors (VALID evidence)', () => {
    const r = resolve('nearest-supported', 'medium', configurable(['low', 'high', 'max']));
    expect(r.applicability).toBe('applicable');
    expect(r.effectiveProfile).toBe('low');
    expect(r.floored).toBe(true);
    expect(r.sendExplicitEffort).toBe(true);
  });

  it('3. high against low/high/max selects high', () => {
    const r = resolve('nearest-supported', 'high', configurable(['low', 'high', 'max']));
    expect(r.effectiveProfile).toBe('high');
    expect(r.floored).toBe(false);
  });

  it('4. a target above the ladder selects the highest reachable level', () => {
    const r = resolve('nearest-supported', 'maximal', configurable(['low', 'medium']));
    expect(r.effectiveProfile).toBe('medium');
  });

  it('5. a target below the ladder selects the lowest reachable level and floors', () => {
    const r = resolve('nearest-supported', 'minimal', configurable(['high', 'max']));
    expect(r.effectiveProfile).toBe('high');
    expect(r.floored).toBe(true);
  });

  it('a band target maps through BAND_TARGET_RANK (maximal → max, not a floored jump)', () => {
    expect(targetRankForRequestedProfile('maximal')).toBe(6);
    expect(targetRankForRequestedProfile('medium')).toBe(3);
    // `maximal` is not a provider effort word; only the band mapping reaches it.
    const r = resolve('nearest-supported', 'maximal', configurable(LADDER));
    expect(r.effectiveProfile).toBe('max');
    expect(r.floored).toBe(false);
  });

  it('6. an UNKNOWN capability sends nothing and stays applicable', () => {
    for (const cap of [UNKNOWN_ROUTE, UNKNOWN_NOT_PUBLISHED]) {
      const r = resolve('nearest-supported', 'medium', cap);
      expect(r.capabilityKind).toBe('unknown');
      expect(r.applicability).toBe('applicable');
      expect(r.effectiveProfile).toBeNull();
      expect(r.sendExplicitEffort).toBe(false);
      expect(r.explicitEffort).toBeNull();
      expect(r.floored).toBe(false);
      expect(r.reasoningSource).toBe('provider_default');
    }
  });

  it('7. an UNSUPPORTED (non-configurable transport) route sends nothing and stays applicable', () => {
    const r = resolve('nearest-supported', 'medium', UNSUPPORTED_ROUTE);
    expect(r.capabilityKind).toBe('unsupported');
    expect(r.applicability).toBe('applicable');
    expect(r.effectiveProfile).toBeNull();
    expect(r.sendExplicitEffort).toBe(false);
  });

  it('17. no candidate is excluded solely because Medium is absent from the ladder', () => {
    const r = resolve('nearest-supported', 'medium', configurable(['low', 'high', 'max']));
    expect(r.applicability).toBe('applicable');
    expect(r.effectiveProfile).not.toBeNull();
  });
});

describe('A. mandatory reasoning and literal exact-or-N/A', () => {
  it('8. mandatory configurable reasoning still yields a valid supported selection (never an "off" state)', () => {
    const cap = configurable(['low', 'medium', 'high'], { mandatory: true, defaultEffort: 'high' });
    const r = resolve('nearest-supported', 'medium', cap);
    expect(r.mandatory).toBe(true);
    expect(r.applicability).toBe('applicable');
    expect(r.effectiveProfile).toBe('medium');
    expect(r.explicitEffort).not.toBe('none');
  });

  it('9/10. provider-default sends no explicit effort and records the published default', () => {
    const cap = configurable(LADDER, { mandatory: true, defaultEffort: 'high' });
    const r = resolve('provider-default', null, cap);
    expect(r.reasoningSource).toBe('provider_default');
    expect(r.sendExplicitEffort).toBe(false);
    expect(r.explicitEffort).toBeNull();
    expect(r.effectiveProfile).toBeNull();
    expect(r.providerDefault).toBe('high');
    expect(r.mandatory).toBe(true);
    expect(r.defaultEnabled).toBe(true);
    expect(Array.isArray(r.supportedEfforts)).toBe(true);
    expect(r.applicability).toBe('applicable');
  });

  it('13. literal selects the EXACT supported level', () => {
    const r = resolve('literal', 'medium', configurable(['low', 'medium', 'high']));
    expect(r.applicability).toBe('applicable');
    expect(r.effectiveProfile).toBe('medium');
    expect(r.sendExplicitEffort).toBe(true);
    expect(r.explicitEffort).toBe('medium');
    expect(r.floored).toBe(false);
    expect(r.reasoningSource).toBe('literal_exact');
  });

  it('14. literal on an unpublished level is NOT_APPLICABLE', () => {
    const r = resolve('literal', 'medium', configurable(['low', 'high', 'max']));
    expect(r.applicability).toBe('not_applicable');
    expect(r.reason).toBe('literal_level_not_published');
    expect(r.effectiveProfile).toBeNull();
    expect(r.sendExplicitEffort).toBe(false);
  });

  it('15. literal NEVER floors to a neighbouring rank', () => {
    for (const ladder of [['low', 'high'], ['minimal'], ['low', 'high', 'max']]) {
      const r = resolve('literal', 'medium', configurable(ladder));
      expect(r.applicability, `ladder ${ladder.join('/')}`).toBe('not_applicable');
      expect(r.effectiveProfile).toBeNull();
    }
  });

  it('literal may use an unrankable word ONLY when the route publishes it exactly', () => {
    const cap = configurable(['standard', 'deep']);
    const exact = resolve('literal', 'standard', cap);
    expect(exact.applicability).toBe('applicable');
    expect(exact.effectiveProfile).toBe('standard');
    const missing = resolve('literal', 'balanced', cap);
    expect(missing.applicability).toBe('not_applicable');
  });
});

describe('A. unrankable words and fingerprinting', () => {
  it('16. an unrankable nearest-supported word is a deterministic configuration refusal', () => {
    for (const word of ['standard', 'deep', 'balanced']) {
      const r = resolve('nearest-supported', word, configurable(['low', 'medium', 'high']));
      expect(r.applicability, word).toBe('not_applicable');
      expect(r.reason).toBe('unrankable_requested_profile');
      expect(r.effectiveProfile).toBeNull();
      expect(r.sendExplicitEffort).toBe(false);
    }
  });

  it('11. the provider-default fingerprint is stable and canonical', () => {
    const cap = configurable(LADDER, { mandatory: true, defaultEffort: 'high' });
    const a = resolve('provider-default', null, cap).profileFingerprint;
    const b = resolve('provider-default', null, cap).profileFingerprint;
    expect(a).toBe(b);
    expect(compareProfileFingerprint(a, fingerprintProfile(cap))).toBe(true);
    // Unsupported/unknown routes fingerprint deterministically too.
    expect(fingerprintProfile(UNSUPPORTED_ROUTE)).toBe(fingerprintProfile(UNSUPPORTED_ROUTE));
    expect(fingerprintProfile(UNKNOWN_ROUTE)).not.toBe(fingerprintProfile(UNSUPPORTED_ROUTE));
  });

  it('12. the fingerprint changes when the upstream capability changes', () => {
    const base = configurable(['low', 'high'], { defaultEffort: 'high' });
    const widened = configurable(['low', 'medium', 'high'], { defaultEffort: 'high' });
    const defaultChanged = configurable(['low', 'high'], { defaultEffort: 'low' });
    const mandatoryChanged = configurable(['low', 'high'], { defaultEffort: 'high', mandatory: true });

    const fp = fingerprintProfile;
    expect(fp(base)).not.toBe(fp(widened));
    expect(fp(base)).not.toBe(fp(defaultChanged));
    expect(fp(base)).not.toBe(fp(mandatoryChanged));
    expect(compareProfileFingerprint(fp(base), fp(widened))).toBe(false);
  });

  it('the fingerprint carries no model content, auth or pricing', () => {
    // Inspect the VALUE, not the source (a doc comment mentioning pricing must
    // not fail a guard about the fingerprint's contents).
    const fp = fingerprintProfile(configurable(['low', 'high', 'max'], { mandatory: true, defaultEffort: 'high' }));
    expect(fp).toMatch(/^v1\|kind=configurable\|/);
    expect(fp).not.toMatch(/sk-|AIza|Bearer|\$|@|promptPerM|completionPerM/);
  });
});

// ── PART B — REPETITION ENGINE (18–30) ───────────────────────────────────────

describe('B. repetition semantics', () => {
  it('18. [PASS, PASS, PASS] → MODEL_PROFILE_PASS after 3 slots', async () => {
    const e = await runRepetition(['model_pass', 'model_pass', 'model_pass']);
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
    expect(e.accounting.modelOutcomeCount).toBe(3);
    expect(e.slots).toHaveLength(3);
    expect(e.attemptCount).toBe(3);
    expect(e.maxScheduledSlots).toBe(5);
  });

  it('19. one infrastructure slot is replaced (retry → infra) without consuming a model outcome', async () => {
    const e = await runRepetition(['model_pass', 'infrastructure', 'infrastructure', 'model_pass', 'model_pass']);
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
    expect(e.accounting.modelOutcomeCount).toBe(3);
    expect(e.accounting.infrastructureCount).toBe(1);
    expect(e.accounting.infrastructureReplacements).toBe(1);
    expect(e.slots).toHaveLength(4);
    expect(e.attemptCount).toBe(5);
    // The infra slot consumed a replacement; the pass slots did not.
    expect(e.slots[1].replacementConsumed).toBe(true);
    expect(e.slots[0].replacementConsumed).toBe(false);
  });

  it('20. a MODEL failure is retained (reported), not discarded', async () => {
    const e = await runRepetition(['model_pass', 'infrastructure', 'infrastructure', 'model_pass', 'model_fail']);
    expect(e.verdict).toBe('MODEL_PROFILE_FAIL');
    expect(e.accounting.modelOutcomeCount).toBe(3);
    expect(e.accounting.failCount).toBe(1);
    expect(e.slots.some((s) => s.modelOutcome === 'model_fail')).toBe(true);
  });

  it('21. a model failure is NEVER retried', async () => {
    const { deps, calls } = scriptedSeam(['model_fail', 'model_pass', 'model_pass']);
    const e = await executeCandidateRepetitions({ requiredModelOutcomes: 3, maxInfrastructureReplacements: 2 }, deps);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toEqual({ slotIndex: 0, attemptIndex: 0, outcomeClass: 'model_fail' });
    expect(e.slots[0].attempts).toHaveLength(1);
    expect(e.slots[0].finalClass).toBe('model_fail');
    expect(e.verdict).toBe('MODEL_PROFILE_FAIL');
  });

  it('22. the per-slot infrastructure retry is bounded at exactly ONE', async () => {
    const { deps, calls } = scriptedSeam(['infrastructure', 'infrastructure', 'model_pass', 'model_pass', 'model_pass']);
    const e = await executeCandidateRepetitions({ requiredModelOutcomes: 3, maxInfrastructureReplacements: 2 }, deps);
    const slotZero = calls.filter((c) => c.slotIndex === 0).map((c) => c.attemptIndex);
    expect(slotZero).toEqual([0, 1]);
    expect(calls.every((c) => c.attemptIndex <= 1)).toBe(true);
    expect(e.slots[0].attempts).toHaveLength(2);
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
  });

  it('23. exhausted replacement allowance → RUN_INVALID_INFRASTRUCTURE (no model pass/fail verdict)', async () => {
    const e = await runRepetition(['infrastructure', 'infrastructure', 'infrastructure', 'infrastructure', 'infrastructure', 'infrastructure']);
    expect(e.verdict).toBe('RUN_INVALID_INFRASTRUCTURE');
    expect(e.accounting.modelOutcomeCount).toBe(0);
  });

  it('24. no slot is scheduled beyond maxScheduledSlots (Example D)', async () => {
    const { deps, calls } = scriptedSeam([
      'model_pass',
      'infrastructure', 'infrastructure',
      'infrastructure', 'infrastructure',
      'model_pass',
      'infrastructure', 'infrastructure',
    ]);
    const e = await executeCandidateRepetitions({ requiredModelOutcomes: 3, maxInfrastructureReplacements: 2 }, deps);
    expect(e.maxScheduledSlots).toBe(5);
    expect(e.slots).toHaveLength(5);
    expect(calls).toHaveLength(8);
    expect(e.accounting.modelOutcomeCount).toBe(2);
    expect(e.verdict).toBe('RUN_INVALID_INFRASTRUCTURE');
  });

  it('25. scheduling stops immediately after R model outcomes', async () => {
    const { deps, calls } = scriptedSeam(['model_pass', 'model_pass', 'model_pass', 'model_pass', 'model_pass']);
    const e = await executeCandidateRepetitions({ requiredModelOutcomes: 3, maxInfrastructureReplacements: 2 }, deps);
    expect(calls).toHaveLength(3);
    expect(e.slots).toHaveLength(3);
    expect(e.accounting.modelOutcomeCount).toBe(3);
  });

  it('26. R > 5 (expert run) is supported', async () => {
    const e = await runRepetition(
      ['model_pass', 'model_pass', 'model_pass', 'model_pass', 'model_pass', 'model_pass'],
      6,
      2,
    );
    expect(e.requiredModelOutcomes).toBe(6);
    expect(e.maxScheduledSlots).toBe(8);
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
    expect(e.accounting.modelOutcomeCount).toBe(6);
  });

  it('27. an allowance of 0 still retries within a slot but schedules no extra slot', async () => {
    const e = await runRepetition(
      ['infrastructure', 'infrastructure', 'infrastructure', 'infrastructure', 'infrastructure', 'infrastructure'],
      3,
      0,
    );
    expect(e.maxScheduledSlots).toBe(3);
    expect(e.slots).toHaveLength(3);
    expect(e.attemptCount).toBe(6);
    expect(e.verdict).toBe('RUN_INVALID_INFRASTRUCTURE');
  });

  it('28. an expert R with infrastructure still passes when the allowance covers it', async () => {
    const e = await runRepetition(
      ['model_pass', 'model_pass', 'infrastructure', 'infrastructure', 'model_pass', 'model_pass', 'model_pass', 'model_pass'],
      6,
      2,
    );
    expect(e.accounting.modelOutcomeCount).toBe(6);
    expect(e.accounting.infrastructureCount).toBe(1);
    expect(e.slots).toHaveLength(7);
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
  });

  it('29. attempt evidence is complete (slot, attempt, class, code, duration)', async () => {
    const { deps } = scriptedSeam([
      { outcomeClass: 'infrastructure', code: 'timed_out', durationMs: 12 },
      { outcomeClass: 'infrastructure', code: 'timed_out', durationMs: 13 },
      { outcomeClass: 'model_pass', durationMs: 40 },
      { outcomeClass: 'model_pass', durationMs: 41 },
      { outcomeClass: 'model_pass', durationMs: 42 },
    ]);
    const e = await executeCandidateRepetitions({ requiredModelOutcomes: 3, maxInfrastructureReplacements: 2 }, deps);
    const [infraSlot, firstModelSlot] = e.slots;
    expect(infraSlot.slotIndex).toBe(0);
    expect(infraSlot.attempts).toHaveLength(2);
    expect(infraSlot.attempts[0]).toEqual({
      slotIndex: 0,
      attemptIndex: 0,
      outcomeClass: 'infrastructure',
      code: 'timed_out',
      durationMs: 12,
    });
    expect(infraSlot.attempts[1].attemptIndex).toBe(1);
    expect(infraSlot.attempts[1].durationMs).toBe(13);
    expect(infraSlot.finalClass).toBe('infrastructure');
    // An infrastructure slot records NO modelOutcomeIndex; a model slot does.
    expect(infraSlot.modelOutcomeIndex).toBeNull();
    expect(infraSlot.modelOutcome).toBeNull();
    expect(firstModelSlot.modelOutcomeIndex).toBe(0);
    expect(firstModelSlot.modelOutcome).toBe('model_pass');
    expect(firstModelSlot.attempts).toHaveLength(1);
  });

  it('30. attempt identity is deterministic and versioned', () => {
    const id = {
      evidenceId: 'evidence-3.79.23',
      targetKey: 'openrouter|same-model|',
      groupId: 'glm',
      caseId: 'tool-use-1',
      slotIndex: 0,
      attemptIndex: 1,
    };
    const a = formatCandidateAttemptId(id);
    expect(a).toBe(formatCandidateAttemptId({ ...id }));
    expect(a).toContain(`v${CAPABILITY_TEST_VERSION}`);
    expect(a).toContain('s0');
    expect(a).toContain('a1');
    expect(formatCandidateAttemptId({ ...id, slotIndex: 1 })).not.toBe(a);
    expect(formatCandidateAttemptId({ ...id, attemptIndex: 0 })).not.toBe(a);
  });
});

describe('B. required examples A–G', () => {
  it('A. PASS/PASS/PASS → PASS after 3 slots', async () => {
    const e = await runRepetition(['model_pass', 'model_pass', 'model_pass']);
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
    expect(e.slots).toHaveLength(3);
  });

  it('B. PASS / INFRA+retry→INFRA / PASS / PASS → PASS, 4 slots, one replacement', async () => {
    const e = await runRepetition(['model_pass', 'infrastructure', 'infrastructure', 'model_pass', 'model_pass']);
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
    expect(e.slots).toHaveLength(4);
    expect(e.accounting.infrastructureReplacements).toBe(1);
  });

  it('C. PASS / INFRA+retry→INFRA / PASS / FAIL → MODEL_PROFILE_FAIL, FAIL retained', async () => {
    const e = await runRepetition(['model_pass', 'infrastructure', 'infrastructure', 'model_pass', 'model_fail']);
    expect(e.verdict).toBe('MODEL_PROFILE_FAIL');
    expect(e.accounting.modelOutcomeCount).toBe(3);
    expect(e.accounting.failCount).toBe(1);
  });

  it('D. two model outcomes inside 5 slots → RUN_INVALID_INFRASTRUCTURE (no slot 6)', async () => {
    const { deps, calls } = scriptedSeam([
      'model_pass',
      'infrastructure', 'infrastructure',
      'infrastructure', 'infrastructure',
      'model_pass',
      'infrastructure', 'infrastructure',
      'infrastructure', 'infrastructure',
    ]);
    const e = await executeCandidateRepetitions({ requiredModelOutcomes: 3, maxInfrastructureReplacements: 2 }, deps);
    expect(e.verdict).toBe('RUN_INVALID_INFRASTRUCTURE');
    expect(e.slots).toHaveLength(5);
    expect(calls).toHaveLength(8);
  });

  it('E. R=5, five passes → PASS after 5 slots', async () => {
    const e = await runRepetition(['model_pass', 'model_pass', 'model_pass', 'model_pass', 'model_pass'], 5, 2);
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
    expect(e.slots).toHaveLength(5);
  });

  it('F. R=5 with one infrastructure slot → PASS after 6 slots', async () => {
    const e = await runRepetition(
      ['model_pass', 'model_pass', 'infrastructure', 'infrastructure', 'model_pass', 'model_pass', 'model_pass'],
      5,
      2,
    );
    expect(e.verdict).toBe('MODEL_PROFILE_PASS');
    expect(e.slots).toHaveLength(6);
    expect(e.attemptCount).toBe(7);
  });

  it('G. a model-fail first attempt is not retried', async () => {
    const { deps, calls } = scriptedSeam(['model_fail', 'model_pass', 'model_pass']);
    const e = await executeCandidateRepetitions({ requiredModelOutcomes: 3, maxInfrastructureReplacements: 2 }, deps);
    expect(calls).toHaveLength(3);
    expect(calls[0].outcomeClass).toBe('model_fail');
    expect(e.slots[0].attempts).toHaveLength(1);
  });
});

// ── PART C/D — ORCHESTRATION AND PROFILE INDEPENDENCE (31–34) ────────────────

const SAME_MODEL_MANIFEST: CandidateManifest = {
  version: 1,
  candidates: [
    {
      id: 'same',
      profiles: [
        { provider: 'openrouter', model: 'same-model', profileSelectionMode: 'nearest-supported', requestedProfile: 'medium' },
        { provider: 'openrouter', model: 'same-model', profileSelectionMode: 'provider-default', requestedProfile: null },
        { provider: 'openrouter', model: 'same-model', profileSelectionMode: 'literal', requestedProfile: 'high' },
      ],
    },
  ],
};

const request = (over: Partial<CandidateLaunchRequest> = {}): CandidateLaunchRequest => ({
  provider: 'openrouter',
  model: 'same-model',
  profileMode: 'provider-default',
  requestedProfile: null,
  evidenceId: 'evidence-phase-b',
  armSelection: ['same'],
  ...over,
});

const ladderCapability: CapabilityResolver = () =>
  configurable(['low', 'high', 'max'], { mandatory: true, defaultEnabled: true, defaultEffort: 'max' });

describe('C/D. resolved launch and profile independence', () => {
  it('resolves each selected profile independently (no provider call)', () => {
    let resolverCalls = 0;
    const resolver: CapabilityResolver = (_profile) => {
      resolverCalls += 1;
      return configurable(['low', 'high', 'max'], { mandatory: true, defaultEnabled: true, defaultEffort: 'max' });
    };
    const plan = planResolvedCandidateLaunch(request(), SAME_MODEL_MANIFEST, resolver);
    expect(plan.ok).toBe(true);
    expect(plan.profiles).toHaveLength(3);
    expect(resolverCalls).toBe(3);
    expect(plan.profiles.map((p) => p.resolution.profileMode)).toEqual([
      'nearest-supported',
      'provider-default',
      'literal',
    ]);
  });

  it('31/32/34. same model / three profiles → three distinct verdicts and NO bare-model verdict', async () => {
    const plan = planResolvedCandidateLaunch(request(), SAME_MODEL_MANIFEST, ladderCapability);
    const execution = await executeResolvedLaunch(plan, {
      attemptFor: async (resolved: ResolvedCandidateProfile) => ({
        outcomeClass: resolved.resolution.profileMode === 'nearest-supported' ? 'model_fail' : 'model_pass',
      }),
    });

    expect(execution.profiles).toHaveLength(3);
    const byMode = Object.fromEntries(execution.profiles.map((p) => [p.resolution.profileMode, p]));
    // nearest-supported(medium) floored to `low` and FAILED.
    expect(byMode['nearest-supported'].resolution.effectiveProfile).toBe('low');
    expect(byMode['nearest-supported'].repetition!.verdict).toBe('MODEL_PROFILE_FAIL');
    // provider-default PASSED — the nearest-supported failure does NOT suppress it.
    expect(byMode['provider-default'].repetition!.verdict).toBe('MODEL_PROFILE_PASS');
    // literal high PASSED.
    expect(byMode['literal'].repetition!.verdict).toBe('MODEL_PROFILE_PASS');
    // No merged bare-model verdict exists anywhere.
    expect(Object.keys(execution)).toEqual(['profiles']);
    expect(new Set(execution.profiles.map((p) => p.profile.model))).toEqual(new Set(['same-model']));
  });

  it('33. a literal N/A profile is not executed and does not suppress another profile pass', async () => {
    const manifest: CandidateManifest = {
      version: 1,
      candidates: [
        {
          id: 'na',
          profiles: [
            { provider: 'openrouter', model: 'same-model', profileSelectionMode: 'literal', requestedProfile: 'medium' },
            { provider: 'openrouter', model: 'same-model', profileSelectionMode: 'provider-default', requestedProfile: null },
          ],
        },
      ],
    };
    const noMedium: CapabilityResolver = () =>
      configurable(['low', 'high'], { defaultEnabled: true, defaultEffort: 'high' });
    const plan = planResolvedCandidateLaunch(request({ armSelection: ['na'] }), manifest, noMedium);

    let attempts = 0;
    const execution = await executeResolvedLaunch(plan, {
      attemptFor: async () => {
        attempts += 1;
        return { outcomeClass: 'model_pass' };
      },
    });

    const literal = execution.profiles.find((p) => p.resolution.profileMode === 'literal')!;
    const fallback = execution.profiles.find((p) => p.resolution.profileMode === 'provider-default')!;
    expect(literal.executed).toBe(false);
    expect(literal.repetition).toBeNull();
    expect(literal.resolution.applicability).toBe('not_applicable');
    expect(fallback.repetition!.verdict).toBe('MODEL_PROFILE_PASS');
    // The not-applicable literal consumed no attempt at all.
    expect(attempts).toBe(fallback.repetition!.attemptCount);
  });

  it('an invalid request resolves nothing and calls the capability resolver zero times', () => {
    let resolverCalls = 0;
    const plan = planResolvedCandidateLaunch(
      request({ model: '' }),
      SAME_MODEL_MANIFEST,
      () => {
        resolverCalls += 1;
        return configurable(['low']);
      },
    );
    expect(plan.ok).toBe(false);
    expect(plan.profiles).toHaveLength(0);
    expect(resolverCalls).toBe(0);
  });

  it('an unrankable nearest-supported request is a resolution refusal, not an execution', () => {
    const manifest: CandidateManifest = {
      version: 1,
      candidates: [
        {
          id: 'bad',
          profiles: [
            { provider: 'openrouter', model: 'same-model', profileSelectionMode: 'nearest-supported', requestedProfile: 'standard' },
          ],
        },
      ],
    };
    const plan = planResolvedCandidateLaunch(
      request({ armSelection: ['bad'] }),
      manifest,
      () => configurable(['low', 'high']),
    );
    expect(plan.ok).toBe(false);
    expect(plan.resolutionIssues.map((i) => i.code)).toContain('unrankable_requested_profile');
  });

  it('the frozen Phase A fixture manifest still plans (Amendment 1 unchanged)', () => {
    const plan = planResolvedCandidateLaunch(
      request({ armSelection: ['glm'] }),
      FIXTURE_CANDIDATE_MANIFEST,
      () => configurable(LADDER, { defaultEnabled: true, defaultEffort: 'high' }),
    );
    expect(plan.ok).toBe(true);
    expect(plan.profiles).toHaveLength(3);
  });
});

// ── PART E/F — SAFETY, REGRESSION, PURITY (35–40) ────────────────────────────

describe('E/F. safety and regression invariants', () => {
  const PHASE_B_FILES = [
    'atlasCapability/profileResolution.ts',
    'atlasCapability/repetitionEngine.ts',
    'atlasCapability/resolvedLaunch.ts',
  ];

  for (const file of PHASE_B_FILES) {
    it(`35/36. ${file} constructs no provider service and makes no network call`, () => {
      const src = readLib(file);
      expect(src).not.toMatch(/cloudProviderFactory|openRouterService|geminiService|deepseek|ollamaService/i);
      expect(src).not.toMatch(/tauriAdapter/);
      expect(src).not.toMatch(/\binvoke\s*\(/);
      expect(src).not.toMatch(/node:fs|node:http|node:https/);
      expect(src).not.toMatch(/localStorage/);
      expect(src).not.toMatch(/\bfetch\s*\(/);
      expect(src).not.toMatch(/XMLHttpRequest/);
    });
  }

  it('the Phase B resolver REUSES the existing reasoning primitives (no second policy)', () => {
    const src = readLib('atlasCapability/profileResolution.ts');
    expect(src).toContain('selectAtOrBelowRank');
    expect(src).toContain('rankOfEffort');
    expect(src).toContain('isSupportedEffort');
    expect(src).toContain('BAND_TARGET_RANK');
    expect(src).toContain("from '../atlasReasoning/capability'");
    expect(src).toContain("from '../atlasReasoning/bands'");
  });

  it('the repetition engine reuses the ONE Phase A accounting reduction', () => {
    const src = readLib('atlasCapability/repetitionEngine.ts');
    expect(src).toContain("import {");
    expect(src).toContain('accountCandidateRepetitions');
    expect(src).toContain("from './candidateManifest'");
    // The engine calls no provider and does no I/O.
    expect(src).not.toMatch(/await import\(|require\(/);
  });

  it('37/38. the frozen capability versions are untouched', () => {
    expect(CAPABILITY_TEST_VERSION).toBe(8);
    expect(CAPABILITY_SCHEMA_VERSION).toBe(1);
  });

  it('the runner was not routed through Phase B (v8 behaviour unchanged)', () => {
    const runner = readLib('atlasCapability/runner.ts');
    // Phase B is an orchestration library; the live v8 runner must not import it.
    expect(runner).not.toContain("from './repetitionEngine'");
    expect(runner).not.toContain("from './resolvedLaunch'");
    expect(runner).not.toContain("from './profileResolution'");
  });
});
