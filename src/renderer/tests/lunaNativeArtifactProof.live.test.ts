/**
 * v3.79.23 — the NARROW live artifact proof: ONE create case, ONE edit case.
 *
 * Phase 15 of the native-artifact migration. Before any six-dimension
 * qualification, prove on the REAL provider + model (`openai/gpt-6-luna` via
 * OpenRouter, fixed `medium` reasoning, temperature 0) that production's
 * capability-driven NATIVE artifact path works end to end:
 *
 *   CREATE — targeted native artifact schema sent, a native `create_artifact`
 *            call returned, args valid, the SAME normalizer/validator ran, the
 *            ONE bounded repair ran only if the structure needed it, the create
 *            pipeline reached execution, the document was created with the
 *            required content, and the native result continuation was consumed.
 *   EDIT   — targeted native edit schema sent, a native `edit_artifact` call
 *            returned, the target resolved, the mutation applied, unrelated
 *            blocks preserved, the canonical readback passed, and the native
 *            result continuation was consumed.
 *
 * It drives the PRODUCTION runner (`lib/atlasCapability/runner.ts`) with the
 * narrow-proof seam (`only` + `onlyCaseIds`), so no second implementation exists.
 * A failure is reported, never retried. No semantic retry.
 *
 * GATE (never CI):
 *   ATLAS_LUNA_ARTIFACT=1 npx vitest run src/renderer/tests/lunaNativeArtifactProof.live.test.ts
 *
 * Credential is never printed.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error node:sqlite ships with Node 22+; no @types entry in this project
import { DatabaseSync } from 'node:sqlite';
import { runCapabilityVerification, type CapabilityRunOptions } from '../lib/atlasCapability/runner';
import { createCloudServiceFor } from '../lib/cloudProviderFactory';
import { fetchCloudCatalog, nativeToolCapabilityForRequest, prewarmReasoningProfile } from '../lib/cloudModelCatalog';
import { artifactCreateTraces, clearArtifactCreateTraces } from '../lib/artifacts/createDiagnostic';
import type { CapabilityCaseDiagnostic, CapabilityDimensionResult } from '../lib/atlasCapability/types';
// @ts-expect-error plain-ESM harness helper, no type declarations by design
import { classifyStoredCredential, machineProfileFromEnv, probeProviderAuth } from '../../../.e2e-tauri/lib/capability-preflight.mjs';

const LIVE = process.env.ATLAS_LUNA_ARTIFACT === '1';
const PROVIDER = 'openrouter' as const;
const MODEL = 'openai/gpt-6-luna';
const EFFORT = 'medium';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_DIR = join(HERE, '..', '..', '..', '.e2e-tauri');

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

const CASE_FIELDS = [
  'caseId',
  'passed',
  'code',
  'stage',
  'expectedTool',
  'actualTools',
  'toolChannel',
  'artifactChannel',
  'routeCapability',
  'nativeSchemasSent',
  'nativeToolCallsSeen',
  'rejectedToolNames',
  'toolCallId',
  'toolResultConsumed',
  'conflictingTextualTools',
  'executionReached',
  'readbackReached',
  'structure',
  'repair',
  'repairCode',
  'responseChars',
  'finishReason',
  'completionTokens',
  'reasoningTokens',
  'diagnostic',
  'requests',
];
const projectCase = (c: Record<string, unknown>) =>
  Object.fromEntries(CASE_FIELDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));

const dimOf = (record: NonNullable<Awaited<ReturnType<typeof runCapabilityVerification>>>, d: string) =>
  record.dimensions[d as keyof typeof record.dimensions] as CapabilityDimensionResult;
const caseOf = (d: CapabilityDimensionResult, id: string): CapabilityCaseDiagnostic | undefined =>
  d.cases.find((c) => c.caseId === id);

async function run(cfg: Pick<CapabilityRunOptions, 'only' | 'onlyCaseIds'>, service: ReturnType<typeof createCloudServiceFor>) {
  return runCapabilityVerification({
    target: { provider: PROVIDER, model: MODEL },
    service,
    reasoning: { effort: EFFORT },
    timeoutMs: 120_000,
    ...cfg,
  });
}

function writeReport(name: string, report: unknown): void {
  try {
    writeFileSync(join(REPORT_DIR, name), JSON.stringify(report, null, 2));
  } catch {
    /* best effort */
  }
  // eslint-disable-next-line no-console
  console.log(`[luna-native-artifact] ${name}`, JSON.stringify(report));
}

describe.runIf(LIVE)(`Luna native artifact proof — ${MODEL} @ ${EFFORT}`, () => {
  it('CREATE: a native create_artifact is sent, normalized, executed, read back and continued', async () => {
    const key = resolveKey();
    const auth = await probeProviderAuth({ provider: PROVIDER, model: MODEL, apiKey: key });
    expect(auth.code, 'provider auth preflight').toBe('OK');
    await fetchCloudCatalog(PROVIDER, { key });
    await prewarmReasoningProfile(MODEL);
    expect(nativeToolCapabilityForRequest(PROVIDER, MODEL), 'route capability').toBe('supported');

    const service = createCloudServiceFor(PROVIDER);
    service.setApiKey(key);
    service.setModel(MODEL);

    // Phase 9 — retain the decisive create bytes under the isolated gate. The
    // capture is inert without this flag, so ordinary production stores nothing.
    (globalThis as any).__GN_ARTIFACT_DIAG__ = true;
    clearArtifactCreateTraces();

    const record = await run(
      { only: ['artifact_create', 'tool_result_followup'], onlyCaseIds: ['create-plan', 'followup-create-1'] },
      service,
    );
    if (!record) throw new Error('capability runner returned null (aborted)');

    const create = dimOf(record, 'artifact_create');
    const c = caseOf(create, 'create-plan') ?? ({} as CapabilityCaseDiagnostic);
    const followup = dimOf(record, 'tool_result_followup');
    const f = caseOf(followup, 'followup-create-1') ?? ({} as CapabilityCaseDiagnostic);
    const report = {
      kind: 'artifact_create',
      provider: PROVIDER,
      model: MODEL,
      reasoning: record.reasoning,
      routeCapability: record.routeCapability,
      create: projectCase(c as unknown as Record<string, unknown>),
      createState: create.state,
      createCode: create.code ?? null,
      /** The gated CREATE diagnostic trace — raw args, issues, repair reply, final shape. */
      createDiagnostic: artifactCreateTraces(),
      followup: projectCase(f as unknown as Record<string, unknown>),
      followupState: followup.state,
      at: new Date().toISOString(),
    };
    writeReport('luna-native-artifact-create.json', report);
    (globalThis as any).__GN_ARTIFACT_DIAG__ = false;

    expect(record.routeCapability, 'route capability').toBe('supported');
    expect(create.state, 'create dimension verified').toBe('verified');
    expect(c.artifactChannel, 'native create channel').toBe('native');
    expect(c.actualTools, 'create_artifact selected').toContain('create_artifact');
    expect(c.executionReached, 'create pipeline executed').toBe(true);
    expect(c.readbackReached, 'create read back with required content').toBe(true);
    expect(c.nativeSchemasSent, 'targeted document schemas sent').toBeGreaterThan(0);
    expect(c.toolCallId, 'provider tool_call_id preserved').toBeTruthy();
    expect(['canonical', 'normalized', 'repaired']).toContain(c.structure);
    expect(['not_needed', 'ok']).toContain(c.repair);
    expect(followup.state, 'native result continuation consumed').toBe('verified');
    expect(f.toolResultConsumed).toBe(true);
  }, 600_000);

  it('EDIT: a native edit_artifact is sent, targeted, applied, read back and continued', async () => {
    const key = resolveKey();
    await fetchCloudCatalog(PROVIDER, { key });
    await prewarmReasoningProfile(MODEL);

    const service = createCloudServiceFor(PROVIDER);
    service.setApiKey(key);
    service.setModel(MODEL);

    const record = await run(
      { only: ['artifact_edit', 'tool_result_followup'], onlyCaseIds: ['edit-paragraph', 'followup-edit-1'] },
      service,
    );
    if (!record) throw new Error('capability runner returned null (aborted)');

    const edit = dimOf(record, 'artifact_edit');
    const c = caseOf(edit, 'edit-paragraph') ?? ({} as CapabilityCaseDiagnostic);
    const followup = dimOf(record, 'tool_result_followup');
    const f = caseOf(followup, 'followup-edit-1') ?? ({} as CapabilityCaseDiagnostic);
    const report = {
      kind: 'artifact_edit',
      provider: PROVIDER,
      model: MODEL,
      reasoning: record.reasoning,
      routeCapability: record.routeCapability,
      edit: projectCase(c as unknown as Record<string, unknown>),
      editState: edit.state,
      editCode: edit.code ?? null,
      followup: projectCase(f as unknown as Record<string, unknown>),
      followupState: followup.state,
      at: new Date().toISOString(),
    };
    writeReport('luna-native-artifact-edit.json', report);

    expect(record.routeCapability, 'route capability').toBe('supported');
    expect(edit.state, 'edit dimension verified').toBe('verified');
    expect(c.artifactChannel, 'native edit channel').toBe('native');
    expect(c.actualTools, 'edit_artifact selected').toContain('edit_artifact');
    expect(c.executionReached, 'edit pipeline executed').toBe(true);
    expect(c.readbackReached, 'requested change present + other blocks preserved').toBe(true);
    expect(c.nativeSchemasSent, 'targeted document schemas sent').toBeGreaterThan(0);
    expect(c.toolCallId, 'provider tool_call_id preserved').toBeTruthy();
    expect(['canonical', 'normalized', 'repaired']).toContain(c.structure);
    expect(['not_needed', 'ok']).toContain(c.repair);
    expect(followup.state, 'native result continuation consumed').toBe('verified');
    expect(f.toolResultConsumed).toBe(true);
  }, 600_000);
});
