/**
 * v3.79.23 — Xiaomi MiMo-V2.6-Flash FIXED-MEDIUM preflight (READ-ONLY, no generation).
 *
 * This file is a CANDIDATE MIRROR of the adjudicated Haiku preflight driver
 * (`haikuPreflight.live.test.ts`). Permitted differences only:
 *
 *   • the gate env var (`ATLAS_MIMO_PREFLIGHT`),
 *   • the target (provider `openrouter`, model `xiaomi/mimo-v2.6-flash`),
 *   • the candidate label / evidence filename.
 *
 * It imports the SAME frozen application catalogue path production uses
 * (`fetchCloudCatalog` + `catalogRequest`) and the SAME frozen reasoning modules
 * (`describeReasoningCapability` + `resolveReasoningEffort`). It performs ONLY
 * reads: provider auth probe (no generation) and the catalogue read.
 *
 * No prompt is sent to the model. Credential is never printed.
 *
 * GATE (never CI):
 *   ATLAS_MIMO_PREFLIGHT=1 npx vitest run src/renderer/tests/mimoPreflight.live.test.ts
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

const LIVE = process.env.ATLAS_MIMO_PREFLIGHT === '1';
const PROVIDER = 'openrouter' as const;
const CANDIDATE = process.env.ATLAS_MIMO_MODEL ?? 'xiaomi/mimo-v2.6-flash';
const REQUESTED_EFFORT = 'medium';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = join(HERE, '..', '..', '..', '.e2e-tauri', `mimo-v2.6-flash-preflight-v8.json`);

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

describe.runIf(LIVE)(`MiMo-V2.6-Flash preflight — ${CANDIDATE}`, () => {
  it('reads the live route and proves a truthful fixed medium with NO generation', async () => {
    const key = resolveKey();

    // 1. Auth (read-only; the provider auth endpoint performs no generation).
    const auth = await probeProviderAuth({ provider: PROVIDER, model: CANDIDATE, apiKey: key });

    // 2. The application catalogue path production reads (force a fresh read).
    const catalog = await fetchCloudCatalog(PROVIDER, { key, force: true });
    const record = findCatalogModel(catalog.models, CANDIDATE);
    const routeCapability = nativeToolCapabilityForRequest(PROVIDER, CANDIDATE);

    // 3. The raw published parameters for the exact id, via the app's own URL builder.
    let supportedParameters: string[] | null = null;
    let rawReasoning: unknown = null;
    let canonicalSlug: string | null = null;
    let contextLength: number | null = null;
    let maxCompletionTokens: number | null = null;
    let exactIds: string[] = [];
    try {
      const { url, headers } = catalogRequest(PROVIDER, key, '');
      const res = await fetch(url, { headers });
      const json: any = await res.json();
      const rows: any[] = Array.isArray(json?.data) ? json.data : [];
      exactIds = rows
        .filter((m) => /mimo/i.test(String(m?.id ?? '')))
        .map((m) => String(m.id));
      const match = rows.find((m) => String(m?.id ?? '') === CANDIDATE) ?? null;
      if (match) {
        supportedParameters = Array.isArray(match.supported_parameters)
          ? (match.supported_parameters as unknown[]).map(String)
          : null;
        rawReasoning = match.reasoning ?? null;
        canonicalSlug = String(match.canonical_slug ?? '') || null;
        const ctx = Number(match.context_length);
        contextLength = Number.isFinite(ctx) && ctx > 0 ? ctx : null;
        const mo = Number(match?.top_provider?.max_completion_tokens);
        maxCompletionTokens = Number.isFinite(mo) && mo > 0 ? mo : null;
      }
    } catch {
      /* best effort: the parsed record below still carries the essentials */
    }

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
      supportedParameters !== null
        ? supportedParameters.includes('tools')
        : record?.toolCalling ?? null;
    const toolChoiceSupported = supportedParameters !== null ? supportedParameters.includes('tool_choice') : null;
    const supportedEfforts = profile?.supportedEfforts ?? [];
    const mediumRepresentable = supportedEfforts.map((e) => e.toLowerCase()).includes('medium');
    const truthfulMedium =
      capability.kind === 'configurable' && mediumRepresentable && resolution.effort === REQUESTED_EFFORT;

    const report = {
      provider: PROVIDER,
      candidateRequested: CANDIDATE,
      exactCatalogueId: record?.id ?? (exactIds.includes(CANDIDATE) ? CANDIDATE : null),
      canonicalSlug: canonicalSlug ?? record?.canonicalSlug ?? null,
      authCode: auth.code,
      authStatus: auth.status ?? null,
      modelExists: !!record,
      mimoIdsInCatalogue: exactIds,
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
    console.log('[mimo-preflight]', JSON.stringify(report));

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

function toolish(v: boolean | null): boolean {
  return v === true;
}
