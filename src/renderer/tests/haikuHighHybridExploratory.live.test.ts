/**
 * v3.79.23 — ONE exploratory, production-faithful six-dimension Claude Haiku 5.5
 * FIXED-HIGH run, against the FROZEN capability test v8.
 *
 * This file is a CANDIDATE/PROFILE MIRROR DRIVER, not a change to the contract.
 * It is a byte-for-byte mirror of the adjudicated Haiku fixed-medium exploratory
 * driver (`haikuHybridExploratory.live.test.ts`) — itself a mirror of the
 * adjudicated Luna exploratory driver (`lunaHybridExploratory.live.test.ts`) —
 * with exactly five things changed:
 *
 *   • the gate env var (`ATLAS_HAIKU_HIGH_HYBRID`),
 *   • the requested reasoning pin (`high` instead of `medium`),
 *   • the profile/candidate label,
 *   • the report path,
 *   • the console log tag.
 *
 * The target provider and model id are UNCHANGED (`openrouter` /
 * `anthropic/claude-haiku-5.5`). It imports the PRODUCTION capability runner
 * (`lib/atlasCapability/runner.ts`) unchanged. No prompt, schema, repair
 * behaviour, reasoning policy, tool_choice or report projection is altered;
 * `CAPABILITY_TEST_VERSION` stays 8.
 *
 * It runs EXACTLY ONE six-dimension verification and STOPS: the three-run
 * reliability qualification is deliberately NOT performed here (the task
 * requires it to be a separate step against a frozen candidate). A failure is
 * reported, never retried.
 *
 * GATE (never CI):
 *   ATLAS_HAIKU_HIGH_HYBRID=1 npx vitest run src/renderer/tests/haikuHighHybridExploratory.live.test.ts
 *
 * Credential is never printed.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error node:sqlite ships with Node 22+; no @types entry in this project
import { DatabaseSync } from 'node:sqlite';
import { runCapabilityVerification } from '../lib/atlasCapability/runner';
import { createCloudServiceFor } from '../lib/cloudProviderFactory';
import { fetchCloudCatalog, nativeToolCapabilityForRequest, prewarmReasoningProfile } from '../lib/cloudModelCatalog';
import { CAPABILITY_DIMENSIONS, type CapabilityDimension } from '../lib/atlasCapability/types';
import {
  clearFailedToolCallRecords,
  failedToolCallRecords,
} from '../lib/atlasCapability/diagnostics';
// @ts-expect-error plain-ESM harness helper, no type declarations by design
import { classifyStoredCredential, machineProfileFromEnv, probeProviderAuth } from '../../../.e2e-tauri/lib/capability-preflight.mjs';

const LIVE = process.env.ATLAS_HAIKU_HIGH_HYBRID === '1';
const PROVIDER = 'openrouter' as const;
const MODEL = 'anthropic/claude-haiku-5.5';
const EFFORT = 'high';
const PROFILE = 'fixed-high';
const ATTEMPT_ID = process.env.ATLAS_HAIKU_HIGH_HYBRID_ATTEMPT ?? 'v8';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = join(HERE, '..', '..', '..', '.e2e-tauri', `claude-haiku-5.5-high-hybrid-exploratory-${ATTEMPT_ID}.json`);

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

/** Bounded, content-free projection of a case diagnostic for the report. */
const CASE_FIELDS = [
  'caseId',
  'passed',
  'code',
  'stage',
  'expectedTool',
  'actualTools',
  'toolChannel',
  'routeCapability',
  'nativeSchemasSent',
  'nativeToolCallsSeen',
  'rejectedToolNames',
  'toolCallId',
  'toolResultConsumed',
  'conflictingTextualTools',
  'executionReached',
  'readbackReached',
  'responseChars',
  'finishReason',
  'diagnostic',
  'requests',
];
const projectCase = (c: Record<string, unknown>) =>
  Object.fromEntries(CASE_FIELDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));

describe.runIf(LIVE)(`Haiku HIGH hybrid exploratory — ${MODEL} @ ${EFFORT}`, () => {
  it('runs ONE production-faithful six-dimension verification and stops', async () => {
    const key = resolveKey();
    const auth = await probeProviderAuth({ provider: PROVIDER, model: MODEL, apiKey: key });
    expect(auth.code, 'provider auth preflight').toBe('OK');

    // Warm BOTH the route capability (the catalogue record, read exactly as
    // production reads it) and the reasoning profile BEFORE the run, so the
    // effective route is known rather than cold-cache `unknown`.
    await fetchCloudCatalog(PROVIDER, { key });
    await prewarmReasoningProfile(MODEL);
    const routeCapability = nativeToolCapabilityForRequest(PROVIDER, MODEL);

    const service = createCloudServiceFor(PROVIDER);
    service.setApiKey(key);
    service.setModel(MODEL);

    // Retain the raw synthetic tool args of any FAILED tool/read case under the
    // shared isolated gate, so a future `invalid_arguments` finding is
    // adjudicable (the exact project reference + how production resolved it).
    // OFF in ordinary production; this is a qualification harness.
    (globalThis as any).__GN_ARTIFACT_DIAG__ = true;
    clearFailedToolCallRecords();

    // EXACTLY ONE run. No reliability loop, no retry.
    const record = await runCapabilityVerification({
      target: { provider: PROVIDER, model: MODEL },
      service,
      reasoning: { effort: EFFORT },
      timeoutMs: 120_000,
    });
    const failedToolCalls = failedToolCallRecords();
    (globalThis as any).__GN_ARTIFACT_DIAG__ = false;
    if (!record) throw new Error('capability runner returned null (aborted)');

    const dimensions: Record<string, { state: string; code?: string | null; stage?: string | null }> = {};
    const cases: Record<string, unknown[]> = {};
    let verified = 0;
    for (const dim of CAPABILITY_DIMENSIONS as readonly CapabilityDimension[]) {
      const d = record.dimensions[dim];
      dimensions[dim] = { state: d.state, code: d.code ?? null, stage: d.stage ?? null };
      cases[dim] = d.cases.map(projectCase);
      if (d.state === 'verified') verified += 1;
    }

    const toolUse = record.dimensions.tool_use.cases[0] ?? ({} as Record<string, unknown>);
    const readRfis =
      record.dimensions.canonical_read.cases.find((c) => c.caseId === 'read-rfis') ??
      ({} as Record<string, unknown>);
    const allCalls = Object.values(cases).flat() as Array<Record<string, unknown>>;
    const maxActualTools = allCalls.reduce(
      (max, c) => Math.max(max, Array.isArray(c.actualTools) ? c.actualTools.length : 0),
      0,
    );
    // The gated raw-arg record for a FAILED tool/read case (usually empty on a
    // clean run): the exact project reference + how production resolved it.
    const failedToolUse =
      failedToolCalls.find((r) => r.dimension === 'tool_use') ?? null;
    const failedRead =
      failedToolCalls.find((r) => r.dimension === 'canonical_read') ?? null;

    const report = {
      provider: PROVIDER,
      model: MODEL,
      profile: PROFILE,
      attemptId: ATTEMPT_ID,
      live: true,
      authPreflight: auth.code,
      requestedReasoning: EFFORT,
      effectiveReasoning: record.reasoning?.effective ?? null,
      routeCapability,
      nativeSchemasSent: record.nativeSchemasSent ?? 0,
      testVersion: record.testVersion,
      overall: `${verified}/${CAPABILITY_DIMENSIONS.length}`,
      dimensions,
      cases,
      // Integrity signals the contract asks for.
      duplicateExecution: maxActualTools > 1,
      toolUse: {
        channel: toolUse.toolChannel ?? null,
        expectedTool: toolUse.expectedTool ?? null,
        actualTools: toolUse.actualTools ?? [],
        nativeToolCallsSeen: toolUse.nativeToolCallsSeen ?? 0,
        toolCallId: toolUse.toolCallId ?? null,
        executionReached: toolUse.executionReached ?? false,
        readbackReached: toolUse.readbackReached ?? false,
        // Raw synthetic reference + production resolution (only present on a
        // failure); adjudicates an `invalid_arguments` finding directly.
        rawProjectRef: failedToolUse?.projectRef ?? null,
        resolution: failedToolUse?.resolution ?? null,
        resolvedProjectId: failedToolUse?.resolvedProjectId ?? null,
        rejectionReason: failedToolUse?.rejectionReason ?? null,
      },
      canonicalRead: {
        channel: readRfis.toolChannel ?? null,
        expectedTool: readRfis.expectedTool ?? null,
        actualTools: readRfis.actualTools ?? [],
        toolCallId: readRfis.toolCallId ?? null,
        executionReached: readRfis.executionReached ?? false,
        resultConsumed: readRfis.toolResultConsumed ?? null,
        rawProjectRef: failedRead?.projectRef ?? null,
        resolution: failedRead?.resolution ?? null,
        resolvedProjectId: failedRead?.resolvedProjectId ?? null,
      },
      at: new Date().toISOString(),
    };
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* best effort */
    }
    // eslint-disable-next-line no-console
    console.log('[haiku-high-hybrid-exploratory]', JSON.stringify(report));

    // The route must be the real capability read, and no dimension may be left
    // unverified/failed silently.
    expect(routeCapability, 'route capability').toBe('supported');
    expect(report.effectiveReasoning, 'fixed reasoning effective').toBe(EFFORT);
    // Every dimension reaches a terminal state; the qualification assertion on
    // 6/6 is made by the caller from the report, not looped here.
    for (const dim of CAPABILITY_DIMENSIONS as readonly CapabilityDimension[]) {
      expect(['verified', 'failed', 'not_applicable']).toContain(dimensions[dim].state);
    }
  }, 1_200_000);
});
