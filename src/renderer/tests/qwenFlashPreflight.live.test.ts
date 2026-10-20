/**
 * v3.79.23 — Qwen3.5-Flash FIXED-MEDIUM preflight (READ-ONLY, no generation).
 *
 * CANDIDATE MIRROR of the adjudicated Haiku preflight driver
 * (`haikuPreflight.live.test.ts`). Permitted differences only:
 *
 *   • the gate env var (`ATLAS_QWEN_PREFLIGHT`),
 *   • the target (provider `openrouter`, the Qwen3.5-Flash id),
 *   • the candidate label / evidence filename.
 *
 * It imports the SAME frozen application catalogue path production uses
 * (`fetchCloudCatalog` + `catalogRequest`) and the SAME frozen reasoning modules
 * (`describeReasoningCapability` + `resolveReasoningEffort`). It performs ONLY
 * reads: provider auth probe (no generation) and the catalogue read.
 *
 * The candidate id is DISCOVERED from the live catalogue (the brief forbids
 * assuming it). Only the `qwen/qwen3.5-flash` family qualifies; no other Qwen
 * variant is ever substituted.
 *
 * No prompt is sent to the model. Credential is never printed.
 *
 * GATE (never CI):
 *   ATLAS_QWEN_PREFLIGHT=1 npx vitest run src/renderer/tests/qwenFlashPreflight.live.test.ts
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error node:sqlite ships with Node 22+; no @types entry in this project
import { DatabaseSync } from 'node:sqlite';
import {
  fetchCloudCatalog,
  findCatalogModel,
  nativeToolCapabilityForRequest,
  catalogRequest,
} from '../lib/cloudModelCatalog';
import { describeReasoningCapability } from '../lib/atlasReasoning/capability';
import { resolveReasoningEffort } from '../lib/atlasReasoning/policy';
// @ts-expect-error plain-ESM harness helper, no type declarations by design
import { classifyStoredCredential, machineProfileFromEnv, probeProviderAuth } from '../../../.e2e-tauri/lib/capability-preflight.mjs';

const LIVE = process.env.ATLAS_QWEN_PREFLIGHT === '1';
const PROVIDER = 'openrouter' as const;
/** Explicit override only; otherwise discovered from the live catalogue. */
const REQUESTED = process.env.ATLAS_QWEN_MODEL ?? null;
const FLASH_FAMILY = /qwen\/qwen3\.5-flash/i;
const REQUESTED_EFFORT = 'medium';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = join(HERE, '..', '..', '..', '.e2e-tauri', `qwen3.5-flash-preflight-v8.json`);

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

function toolish(v: boolean | null): boolean {
  return v === true;
}

describe.runIf(LIVE)(`Qwen3.5-Flash preflight — ${REQUESTED ?? 'discover from catalogue'}`, () => {
  it('reads the live route and proves a truthful fixed medium with NO generation', async () => {
    const key = resolveKey();

    // 1. The application catalogue path production reads (force a fresh read).
    const catalog = await fetchCloudCatalog(PROVIDER, { key, force: true });

    // 2. The raw published record for the exact id, via the app's own URL builder.
    let supportedParameters: string[] | null = null;
    let rawReasoning: unknown = null;
    let canonicalSlug: string | null = null;
    let contextLength: number | null = null;
    let maxCompletionTokens: number | null = null;
    let flashIds: string[] = [];
    let rawRecord: any = null;
    try {
      const { url, headers } = catalogRequest(PROVIDER, key, '');
      const res = await fetch(url, { headers });
      const json: any = await res.json();
      const rows: any[] = Array.isArray(json?.data) ? json.data : [];
      flashIds = rows
        .filter((m) => FLASH_FAMILY.test(String(m?.id ?? '')) || FLASH_FAMILY.test(String(m?.canonical_slug ?? '')))
        .map((m) => String(m.id));
      const CANDIDATE = REQUESTED ?? (flashIds.includes('qwen/qwen3.5-flash') ? 'qwen/qwen3.5-flash' : (flashIds[0] ?? 'qwen/qwen3.5-flash'));
      rawRecord = rows.find((m) => String(m?.id ?? '') === CANDIDATE) ?? null;
      if (rawRecord) {
        supportedParameters = Array.isArray(rawRecord.supported_parameters)
          ? (rawRecord.supported_parameters as unknown[]).map(String)
          : null;
        rawReasoning = rawRecord.reasoning ?? null;
        canonicalSlug = String(rawRecord.canonical_slug ?? '') || null;
        const ctx = Number(rawRecord.context_length);
        contextLength = Number.isFinite(ctx) && ctx > 0 ? ctx : null;
        const mo = Number(rawRecord?.top_provider?.max_completion_tokens);
        maxCompletionTokens = Number.isFinite(mo) && mo > 0 ? mo : null;
      }
    } catch {
      /* best effort: the parsed record below still carries the essentials */
    }
    const CANDIDATE =
      REQUESTED ?? (flashIds.includes('qwen/qwen3.5-flash') ? 'qwen/qwen3.5-flash' : (flashIds[0] ?? 'qwen/qwen3.5-flash'));

    // 3. Auth (read-only; the provider auth endpoint performs no generation).
    const auth = await probeProviderAuth({ provider: PROVIDER, model: CANDIDATE, apiKey: key });

    const record = findCatalogModel(catalog.models, CANDIDATE);
    const routeCapability = nativeToolCapabilityForRequest(PROVIDER, CANDIDATE);

    // 4. The FROZEN reasoning modules against the live profile.
    const profile = record?.reasoning ?? null;
    const capability = describeReasoningCapability({ provider: PROVIDER, profile });
    // The pin the driver sends is an override (see runner → applyReasoning).
    const resolution = resolveReasoningEffort({
      capability,
      settings: { mode: 'auto', autoCeiling: null, manualEffort: null },
      taskClass: 'conversation',
      override: REQUESTED_EFFORT,
    });

    const toolsSupported =
      supportedParameters !== null ? supportedParameters.includes('tools') : (record?.toolCalling ?? null);
    const toolChoiceSupported = supportedParameters !== null ? supportedParameters.includes('tool_choice') : null;
    const supportedEfforts = profile?.supportedEfforts ?? [];
    const mediumRepresentable = supportedEfforts.map((e) => e.toLowerCase()).includes('medium');
    const truthfulMedium =
      capability.kind === 'configurable' && mediumRepresentable && resolution.effort === REQUESTED_EFFORT;

    const report = {
      provider: PROVIDER,
      candidateRequested: REQUESTED,
      candidateResolved: CANDIDATE,
      exactCatalogueId: record?.id ?? (flashIds.includes(CANDIDATE) ? CANDIDATE : null),
      canonicalSlug: canonicalSlug ?? record?.canonicalSlug ?? null,
      authCode: auth.code,
      authStatus: auth.status ?? null,
      modelExists: !!record,
      qwen3_5FlashIdsInCatalogue: flashIds,
      supportedParameters,
      contextLength: contextLength ?? record?.contextLength ?? null,
      maxCompletionTokens: maxCompletionTokens ?? record?.maxOutputTokens ?? null,
      toolCalling: toolsSupported,
      toolChoiceSupported,
      routeCapability,
      liveReasoningProfileRaw: rawReasoning,
      parsedReasoning: profile,
      capabilityKind: capability.kind,
      supportedEfforts,
      requestedEffort: REQUESTED_EFFORT,
      effectiveEffort: resolution.effort,
      resolutionSource: resolution.source,
      resolutionFloored: resolution.floored,
      mediumTruthfullyRepresentable: truthfulMedium,
      at: new Date().toISOString(),
    };
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* best effort */
    }
    // eslint-disable-next-line no-console
    console.log('[qwen-preflight]', JSON.stringify(report));

    expect(auth.code, 'provider auth preflight').toBe('OK');
    expect(report.modelExists, 'exact catalogue entry exists').toBe(true);
    expect(report.exactCatalogueId, 'exact catalogue id').toBe(CANDIDATE);
    expect(toolish(toolsSupported), 'native tools supported').toBe(true);
    expect(toolish(toolChoiceSupported), 'tool_choice supported').toBe(true);
    expect(capability.kind, 'reasoning configurable').toBe('configurable');
    expect(mediumRepresentable, 'medium is a published effort').toBe(true);
    expect(resolution.effort, 'requested medium → effective medium').toBe(REQUESTED_EFFORT);
    expect(truthfulMedium, 'fixed medium truthfully representable').toBe(true);
  }, 120_000);
});
