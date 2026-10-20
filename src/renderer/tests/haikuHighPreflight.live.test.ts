/**
 * v3.79.23 — Claude Haiku 5.5 FIXED-HIGH preflight (READ-ONLY, no generation).
 *
 * This is a CANDIDATE/PROFILE MIRROR of the adjudicated fixed-medium preflight
 * (`haikuPreflight.live.test.ts`). The frozen v8 contract requires, BEFORE any
 * model-generation call, that the live OpenRouter route truthfully represents a
 * FIXED reasoning effort. This file differs from the medium preflight in exactly
 * five axes and nothing else:
 *
 *   • the gate env var (`ATLAS_HAIKU_HIGH_PREFLIGHT`),
 *   • the requested effort (`high` instead of `medium`),
 *   • the profile/candidate label,
 *   • the report path,
 *   • the truthfulness identifier names (`highRepresentable` / `truthfulHigh`).
 *
 * It performs ONLY reads:
 *
 *   • provider auth probe (no generation),
 *   • the SAME application catalogue path production uses (`fetchCloudCatalog`
 *     and `catalogRequest`),
 *   • the SAME frozen reasoning modules against the live record
 *     (`describeReasoningCapability` + `resolveReasoningEffort`).
 *
 * It returns the exact id / canonical slug / supported_parameters / context /
 * reasoning profile / tool + tool_choice support, and the requested-vs-effective
 * effort for a pinned `high` override. No prompt is sent to the model.
 *
 * GATE (never CI):
 *   ATLAS_HAIKU_HIGH_PREFLIGHT=1 npx vitest run src/renderer/tests/haikuHighPreflight.live.test.ts
 *
 * Credential is never printed.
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

const LIVE = process.env.ATLAS_HAIKU_HIGH_PREFLIGHT === '1';
const PROVIDER = 'openrouter' as const;
const CANDIDATE = process.env.ATLAS_HAIKU_MODEL ?? 'anthropic/claude-haiku-5.5';
const REQUESTED_EFFORT = 'high';
const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = join(HERE, '..', '..', '..', '.e2e-tauri', `claude-haiku-5.5-high-preflight-v8.json`);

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

describe.runIf(LIVE)(`Claude Haiku HIGH preflight — ${CANDIDATE}`, () => {
  it('reads the live route and proves a truthful fixed high with NO generation', async () => {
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
        .filter((m) => /anthropic/i.test(String(m?.id ?? '')) && /haiku/i.test(String(m?.id ?? '')))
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
    const highRepresentable = supportedEfforts.map((e) => e.toLowerCase()).includes('high');
    const truthfulHigh =
      capability.kind === 'configurable' && highRepresentable && resolution.effort === REQUESTED_EFFORT;

    const report = {
      provider: PROVIDER,
      candidateRequested: CANDIDATE,
      profile: 'fixed-high',
      exactCatalogueId: record?.id ?? (exactIds.includes(CANDIDATE) ? CANDIDATE : null),
      canonicalSlug: canonicalSlug ?? record?.canonicalSlug ?? null,
      authCode: auth.code,
      authStatus: auth.status ?? null,
      modelExists: !!record,
      haikuIdsInCatalogue: exactIds,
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
      highTruthfullyRepresentable: truthfulHigh,
      at: new Date().toISOString(),
    };
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* best effort */
    }
    // eslint-disable-next-line no-console
    console.log('[haiku-high-preflight]', JSON.stringify(report));

    expect(auth.code, 'provider auth preflight').toBe('OK');
    expect(report.modelExists, 'exact catalogue entry exists').toBe(true);
    expect(report.exactCatalogueId, 'exact catalogue id').toBe(CANDIDATE);
    expect(toolish(toolsSupported), 'native tools supported').toBe(true);
    expect(toolish(toolChoiceSupported), 'tool_choice supported').toBe(true);
    expect(capability.kind, 'reasoning configurable').toBe('configurable');
    expect(highRepresentable, 'high is a published effort').toBe(true);
    expect(resolution.effort, 'requested high → effective high').toBe(REQUESTED_EFFORT);
    expect(resolution.floored, 'high resolution is not floored').toBe(false);
    expect(truthfulHigh, 'fixed high truthfully representable').toBe(true);
  }, 120_000);
});

function toolish(v: boolean | null): boolean {
  return v === true;
}
