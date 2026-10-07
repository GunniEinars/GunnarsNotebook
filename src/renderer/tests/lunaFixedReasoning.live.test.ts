/**
 * GPT-6 Luna — FIXED-REASONING primary-brain qualification (v3.79.23).
 *
 * WHAT THIS IS
 *
 * A live, gated qualification of `openai/gpt-6-luna` (OpenRouter) as a candidate
 * PRIMARY Atlas brain, at a PINNED reasoning effort. It drives the PRODUCTION
 * capability runner (`lib/atlasCapability/runner.ts`) — the same six-dimension
 * verifier the Settings card runs — through the REAL OpenRouter transport
 * (`createCloudServiceFor('openrouter')`), so every probe is a real provider
 * request and every dimension is judged by the app's own parsers and validators.
 *
 * WHY IT IS A NODE TEST AND NOT ONLY THE NATIVE HARNESS
 *
 * The runner's `reasoning: { effort }` pin is the ONLY way to prove
 * `requested = medium` AND `effective = medium` in the record; the Settings card
 * does not pass it. Running the runner directly against the real service proves
 * the pin end-to-end with exact attribution, without a build+WebDriver round trip
 * per attempt.
 *
 * CREDENTIAL
 *
 * Never pasted, never printed. `OPENROUTER_API_KEY` if set, otherwise the real
 * encrypted key is decrypted in memory with the machine's own PBKDF2 salt via the
 * established `.e2e-tauri/lib/capability-preflight.mjs` helper.
 *
 * GATE
 *
 *   ATLAS_LUNA_LIVE=1 npx vitest run src/renderer/tests/lunaFixedReasoning.live.test.ts
 *
 * Without the flag NOTHING runs and no request is made.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error node:sqlite ships with Node 22+; no @types entry in this project
import { DatabaseSync } from 'node:sqlite';
import { runCapabilityVerification } from '../lib/atlasCapability/runner';
import { createCloudServiceFor, type CloudService } from '../lib/cloudProviderFactory';
import { prewarmReasoningProfile } from '../lib/cloudModelCatalog';
import { CAPABILITY_DIMENSIONS, type CapabilityDimension } from '../lib/atlasCapability/types';
// @ts-expect-error plain-ESM harness helper, no type declarations by design
import {
  classifyStoredCredential,
  machineProfileFromEnv,
  probeProviderAuth,
} from '../../../.e2e-tauri/lib/capability-preflight.mjs';

const LIVE = process.env.ATLAS_LUNA_LIVE === '1';
const PROVIDER = 'openrouter' as const;
const MODEL = 'openai/gpt-6-luna';
const FIXED_EFFORT = 'medium';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = join(HERE, '..', '..', '..', '.e2e-tauri', 'luna-live-qualification-report.json');

interface CallRecord {
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningEffort: string | null;
  ok: boolean;
}

/** Resolve the OpenRouter key without ever logging it. */
function resolveKey(): string {
  const env = process.env.OPENROUTER_API_KEY;
  if (env && env.trim()) return env.trim();
  const appData = process.env.APPDATA || process.env.HOME || '';
  const dbPath = join(appData, 'com.gunnar.notebook', 'database', 'gunnars.db');
  const saltPath = join(appData, 'gunnars-notebook', '.encryption_salt');
  if (!existsSync(dbPath) || !existsSync(saltPath)) throw new Error('no OpenRouter credential available');
  const salt = readFileSync(saltPath);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare('SELECT open_router_api_key AS k FROM settings').get() as { k: string | null };
  db.close();
  const cls = classifyStoredCredential(row.k, { salt, machine: machineProfileFromEnv() });
  if (cls.state !== 'usable' || !cls.plaintext) throw new Error(`credential not usable: ${cls.state}`);
  return String(cls.plaintext);
}

function wrapWithRecorder(service: CloudService, calls: CallRecord[]): CloudService {
  const original = service.chat.bind(service);
  service.chat = async (prompt: string, systemPrompt?: string, options?: any) => {
    const started = Date.now();
    try {
      const res = await original(prompt, systemPrompt, options);
      calls.push({
        latencyMs: Date.now() - started,
        inputTokens: res.usage?.prompt_tokens ?? null,
        outputTokens: res.usage?.completion_tokens ?? null,
        reasoningEffort: res.reasoningEffort ?? null,
        ok: true,
      });
      return res;
    } catch (e) {
      calls.push({
        latencyMs: Date.now() - started,
        inputTokens: null,
        outputTokens: null,
        reasoningEffort: null,
        ok: false,
      });
      throw e;
    }
  };
  return service;
}

interface RunSummary {
  run: number;
  effort: string;
  dimensions: Record<string, { state: string; code?: string | null; stage?: string | null }>;
  cases: Record<string, unknown[]>;
  verified: number;
  failed: number;
  reasoning: { requested: string | null; effective: string | null } | null;
  calls: CallRecord[];
}

async function qualifyOnce(service: CloudService, run: number): Promise<RunSummary> {
  const calls: CallRecord[] = [];
  const wrapped = wrapWithRecorder(service, calls);
  const record = await runCapabilityVerification({
    target: { provider: PROVIDER, model: MODEL },
    service: wrapped,
    // THE PIN — fixed/manual medium. Every probe is sent at this effort; the
    // policy validates it against the model's own supported levels.
    reasoning: { effort: FIXED_EFFORT },
    timeoutMs: 120_000,
  });
  if (!record) throw new Error(`run ${run}: capability runner returned null (aborted)`);
  const dimensions: RunSummary['dimensions'] = {};
  const cases: Record<string, unknown[]> = {};
  let verified = 0;
  let failed = 0;
  for (const dim of CAPABILITY_DIMENSIONS as readonly CapabilityDimension[]) {
    const d = record.dimensions[dim];
    dimensions[dim] = { state: d?.state ?? 'missing', code: d?.code ?? null, stage: d?.stage ?? null };
    cases[dim] = (d?.cases ?? []).map((c) => ({ ...c }));
    if (d?.state === 'verified') verified += 1;
    else failed += 1;
  }
  return { run, effort: FIXED_EFFORT, dimensions, cases, verified, failed, reasoning: record.reasoning ?? null, calls };
}

describe.runIf(LIVE)(`GPT-6 Luna fixed-reasoning qualification (${MODEL} @ ${FIXED_EFFORT})`, () => {
  it('runs 1 exploratory + 3 reliability attempts pinned at fixed medium, no retries', async () => {
    const key = resolveKey();
    const auth = await probeProviderAuth({ provider: PROVIDER, model: MODEL, apiKey: key });
    expect(auth.code, 'provider auth preflight').toBe('OK');

    // Learn the model's own reasoning profile BEFORE the runs so the capability is
    // configurable and the pin validates against the LIVE published levels.
    await prewarmReasoningProfile(MODEL);

    const service = createCloudServiceFor(PROVIDER);
    service.setApiKey(key);
    service.setModel(MODEL);

    const summaries: RunSummary[] = [];
    // Phase 5 — ONE exploratory attempt. A failure STOPS here (no retry-until-green).
    const exploratory = await qualifyOnce(service, 0);
    summaries.push(exploratory);
    // eslint-disable-next-line no-console
    console.log(
      `[luna] exploratory: ${exploratory.verified}/${CAPABILITY_DIMENSIONS.length} ` +
        `reasoning=${JSON.stringify(exploratory.reasoning)} dims=${JSON.stringify(exploratory.dimensions)}`,
    );

    if (exploratory.failed === 0) {
      for (let run = 1; run <= 3; run++) {
        const s = await qualifyOnce(service, run);
        summaries.push(s);
        // eslint-disable-next-line no-console
        console.log(`[luna] reliability run ${run}: ${s.verified}/6 reasoning=${JSON.stringify(s.reasoning)} dims=${JSON.stringify(s.dimensions)}`);
      }
    }

    const allCalls = summaries.flatMap((s) => s.calls);
    const usage = {
      totalCalls: allCalls.length,
      okCalls: allCalls.filter((c) => c.ok).length,
      inputTokens: allCalls.reduce((a, c) => a + (c.inputTokens ?? 0), 0),
      outputTokens: allCalls.reduce((a, c) => a + (c.outputTokens ?? 0), 0),
      latenciesMs: allCalls.map((c) => c.latencyMs).sort((a, b) => a - b),
      reasoningEfforts: [...new Set(allCalls.map((c) => c.reasoningEffort))],
    };
    const report = {
      provider: PROVIDER,
      model: MODEL,
      requestedEffort: FIXED_EFFORT,
      live: true,
      authPreflight: auth.code,
      startedAt: new Date().toISOString(),
      runs: summaries,
      usage: {
        ...usage,
        medianLatencyMs: usage.latenciesMs.length ? usage.latenciesMs[Math.floor(usage.latenciesMs.length / 2)] : null,
      },
    };
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
      // eslint-disable-next-line no-console
      console.log(`[luna] report: ${REPORT_PATH}`);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn(`[luna] could not write report: ${String(e)}`);
    }

    // Assertions — a failure here is a qualification failure, reported not hidden.
    for (const s of summaries) {
      expect(s.failed, `run ${s.run} dimensions: ${JSON.stringify(s.dimensions)}`).toBe(0);
      expect(s.reasoning?.requested, `run ${s.run} requested effort`).toBe(FIXED_EFFORT);
      expect(s.reasoning?.effective, `run ${s.run} effective effort`).toBe(FIXED_EFFORT);
    }
    expect(usage.reasoningEfforts).toEqual([FIXED_EFFORT]);
    expect(usage.okCalls).toBe(usage.totalCalls);
    if (exploratory.failed === 0) expect(summaries.length).toBe(4);
  }, 1_800_000);
});
