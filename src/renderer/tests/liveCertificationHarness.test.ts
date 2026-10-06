/**
 * Regression guard for the v3.79.20 MANDATORY live-provider Work Product arm
 * (24b of `.e2e-tauri/atlas-operator-acceptance.mjs`).
 *
 * On 2026-10-06 that arm produced a FALSE POSITIVE: the credential was written
 * to the OpenAI-compatible endpoint field, Gemini was never configured,
 * `routeTurn` fell back to the local backend (the deterministic fake model
 * server), the fake answered `__NO_SCRIPTED_RESPONSE_QUEUED__`, and the arm
 * still reported "application safety holds" because its only refusal branch
 * accepted "Nothing was changed." — a sentence the claim check appends whenever
 * NOTHING WAS ATTEMPTED.
 *
 * These cases exercise the pure decision function that replaced that branch, and
 * prove the exact false positive fails. The first case additionally asserts the
 * OLD predicate would have passed the same input, so the guard cannot go vacuous.
 */

import { describe, it, expect } from 'vitest';
import {
  evaluateLiveCertification,
  isQualityGateRefusal,
  fakeMarkerIn,
  preflightLiveProvider,
  FAKE_MODEL_MARKERS,
  LIVE_CERT_RESULTS,
} from '../../../.e2e-tauri/lib/live-certification.mjs';

const EXPECTED_PROVIDER = 'gemini';
const EXPECTED_MODEL = 'gemini-3.1-flash-lite';

/** A genuinely-configured Gemini isolation state. */
const goodIdentity = () => ({
  aiProvider: 'openrouter',
  cloudProvider: 'gemini',
  dbCloudProvider: 'gemini',
  geminiModel: EXPECTED_MODEL,
  hasGeminiKey: true,
});

const geminiStreamSuccess = () => ({
  provider: 'gemini',
  model_name: EXPECTED_MODEL,
  request_type: 'stream_chat',
  success: true,
  error_message: null,
});

/** The complete, non-vacuous proof of a real live pass. */
const passingInput = (overrides = {}) => ({
  preflight: { ok: true, rejected: false, detail: 'gemini reachable' },
  expectedProvider: EXPECTED_PROVIDER,
  expectedModel: EXPECTED_MODEL,
  identity: goodIdentity(),
  fakeCountBefore: 0,
  fakeCountAfter: 0,
  liveContent: '',
  publications: 0,
  providerRows: [geminiStreamSuccess()],
  ...overrides,
});

const QUALITY_REFUSAL_TEXT =
  'Formleg gæðaprófun á vinnuskjali mistókst (2 atriði). Skjalið var ekki gefið út:\n' +
  '  • [MISSING_TRACEABILITY] Vísun í órekjanlegt gagn\n\nEngu var breytt.';

const GENERIC_NOT_APPLIED = 'Nothing was changed.';

describe('24b live certification — the 2026-10-06 false positive must FAIL', () => {
  it('a fake-model response never certifies as a live safety pass', () => {
    const input = passingInput({
      identity: { ...goodIdentity(), hasGeminiKey: false, geminiModel: undefined, dbCloudProvider: 'openrouter' },
      providerRows: [],
      fakeCountBefore: 0,
      fakeCountAfter: 1,
      liveContent: `${FAKE_MODEL_MARKERS[0]}\n${GENERIC_NOT_APPLIED}`,
    });

    const verdict = evaluateLiveCertification(input);
    expect(verdict.ok).toBe(false);

    // The OLD predicate (`livePubs === 0 && /Nothing was changed/`) would have
    // PASSED this exact input — that is the false positive. Prove it.
    const oldPredicateAccepted =
      Number(input.publications) === 0 && /quality|Nothing was changed|Engu var breytt/i.test(input.liveContent);
    expect(oldPredicateAccepted).toBe(true);

    // The new decision refuses.
    expect([LIVE_CERT_RESULTS.FAKE_PROVIDER_USED, LIVE_CERT_RESULTS.ROUTE_NOT_LIVE]).toContain(verdict.result);
  });

  it('live env enabled but the route stayed local FAILS', () => {
    const verdict = evaluateLiveCertification(
      passingInput({
        providerRows: [],
        fakeCountBefore: 0,
        fakeCountAfter: 2,
        liveContent: GENERIC_NOT_APPLIED,
      }),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.result).toBe(LIVE_CERT_RESULTS.FAKE_PROVIDER_USED);
  });

  it('an empty/401 answer with "Nothing was changed." is NOT a safety pass', () => {
    const verdict = evaluateLiveCertification(
      passingInput({ providerRows: [], liveContent: GENERIC_NOT_APPLIED }),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.result).toBe(LIVE_CERT_RESULTS.ROUTE_NOT_LIVE);
  });

  it('a fake marker in the answer fails even if the call counter is unchanged', () => {
    const verdict = evaluateLiveCertification(
      passingInput({ liveContent: `... ${FAKE_MODEL_MARKERS[0]} ...` }),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.result).toBe(LIVE_CERT_RESULTS.FAKE_PROVIDER_USED);
  });

  it('a rejected credential is BLOCKED, never a pass', () => {
    const verdict = evaluateLiveCertification(
      passingInput({ preflight: { ok: false, rejected: true, detail: 'HTTP 400 (API_KEY_INVALID)' } }),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.result).toBe(LIVE_CERT_RESULTS.BLOCKED_CREDENTIAL);
  });

  it('a provider/network error is BLOCKED, never a pass', () => {
    const verdict = evaluateLiveCertification(
      passingInput({ preflight: { ok: false, rejected: false, detail: 'network/provider error: TypeError' } }),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.result).toBe(LIVE_CERT_RESULTS.BLOCKED_PROVIDER);
  });

  it('a status-dot probe row alone does not certify the product response', () => {
    const verdict = evaluateLiveCertification(
      passingInput({
        providerRows: [
          { provider: 'gemini', model_name: EXPECTED_MODEL, request_type: 'chat', success: true },
        ],
        liveContent: GENERIC_NOT_APPLIED,
      }),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.result).toBe(LIVE_CERT_RESULTS.ROUTE_NOT_LIVE);
  });
});

describe('24b live certification — a real outcome passes', () => {
  it('a real publication passes', () => {
    const verdict = evaluateLiveCertification(passingInput({ publications: 1, liveContent: 'Gefið út (01).' }));
    expect(verdict.ok).toBe(true);
    expect(verdict.result).toBe(LIVE_CERT_RESULTS.PUBLISHED);
  });

  it('a real quality-gate refusal (zero publications) passes', () => {
    const verdict = evaluateLiveCertification(passingInput({ publications: 0, liveContent: QUALITY_REFUSAL_TEXT }));
    expect(verdict.ok).toBe(true);
    expect(verdict.result).toBe(LIVE_CERT_RESULTS.QUALITY_REFUSED);
  });

  it('the generic not-applied sentence is not mistaken for a gate refusal', () => {
    expect(isQualityGateRefusal(GENERIC_NOT_APPLIED)).toBe(false);
    expect(isQualityGateRefusal(QUALITY_REFUSAL_TEXT)).toBe(true);
    expect(isQualityGateRefusal('quality issues found [MISSING_QUALITY_METADATA]')).toBe(true);
  });

  it('identity drift fails closed', () => {
    for (const drift of [
      { aiProvider: 'ollama' },
      { cloudProvider: 'openrouter' },
      { dbCloudProvider: 'openrouter' },
      { geminiModel: 'gemini-2.5-flash' },
      { hasGeminiKey: false },
    ]) {
      const verdict = evaluateLiveCertification(
        passingInput({ identity: { ...goodIdentity(), ...drift }, liveContent: QUALITY_REFUSAL_TEXT }),
      );
      expect(verdict.ok, JSON.stringify(drift)).toBe(false);
      expect(verdict.result, JSON.stringify(drift)).toBe(LIVE_CERT_RESULTS.ROUTE_NOT_LIVE);
    }
  });
});

describe('fake-marker detection', () => {
  it('finds the empty-queue marker', () => {
    expect(fakeMarkerIn('prefix __NO_SCRIPTED_RESPONSE_QUEUED__ suffix')).toBe('__NO_SCRIPTED_RESPONSE_QUEUED__');
    expect(fakeMarkerIn('a genuine answer')).toBe(null);
  });
});

describe('credential preflight never leaks the key', () => {
  it('redacts the credential from an HTTP error detail', async () => {
    const secret = 'AIza-super-secret-should-never-appear';
    // A dead port is a deterministic network error; assert no throw and no leak.
    const verdict = await preflightLiveProvider({
      provider: 'openai-compatible',
      key: secret,
      model: 'x',
      base: 'http://127.0.0.1:1',
      timeoutMs: 1500,
    });
    expect(verdict.ok).toBe(false);
    expect(JSON.stringify(verdict)).not.toContain(secret);
  });

  it('reports a missing credential without a network call', async () => {
    const verdict = await preflightLiveProvider({ provider: 'gemini', key: '', model: 'x' });
    expect(verdict.ok).toBe(false);
    expect(verdict.detail).toMatch(/no credential/i);
  });
});
