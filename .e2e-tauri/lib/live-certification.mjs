/**
 * Pure decision logic for the v3.79.20 MANDATORY live-provider Work Product
 * acceptance arm (24b of `atlas-operator-acceptance.mjs`).
 *
 * WHY THIS EXISTS (the 2026-10-06 false positive)
 * -----------------------------------------------
 * The live arm configured `aiProvider=openrouter` / `cloudProvider=gemini` in
 * the Zustand store and `settings_update`, but wrote the supplied credential to
 * `customEndpointApiKey` (the OpenAI-compatible endpoint field). Gemini reads
 * `geminiService`'s in-memory key, hydrated ONLY from the encrypted
 * `gemini_api_key` DB column, so the app was never actually configured for
 * Gemini. `routeTurn` therefore returned `target:'local'` for
 * `aiProvider==='openrouter'` with `cloudConfigured===false`
 * (`atlasRuntime/routing.ts`), the turn streamed to the LOCAL backend — which
 * the harness points at its deterministic fake model server via
 * `GNN_LLAMA_BASE_URL` — and the fake server answered
 * `__NO_SCRIPTED_RESPONSE_QUEUED__`.
 *
 * The arm still PASSED, because its only refusal branch was
 * `livePubs === 0 && /…|Nothing was changed|Engu var breytt/i.test(content)`.
 * The app's claim-check `unattempted` verdict appends "Nothing was changed."
 * whenever the user asked for a write and NO write tool ran — exactly the shape
 * a fake/empty/401 response produces. So a run that never reached a provider
 * was certified as "application safety holds".
 *
 * THE CONTRACT THIS MODULE ENFORCES
 * ---------------------------------
 * A live pass requires ALL of:
 *   1. a real credential preflight that was actually accepted;
 *   2. the isolated app instance configured for the intended provider (identity);
 *   3. the deterministic fake model server NOT called during live generation
 *      (call count unchanged) and no fake marker in the answer;
 *   4. the real provider's own request ledger recording a SUCCESSFUL streamed
 *      response, i.e. the provider produced the response the pipeline used;
 *   5. an outcome only the REAL quality gate can produce — either a publication
 *      happened, or the response carries the quality gate's OWN refusal language
 *      (`gæðaprófun` / "quality check" + an issue code). A bare
 *      "Nothing was changed." is explicitly NOT a safety pass.
 *
 * Every rule is pure and unit-tested (see
 * `src/renderer/tests/liveCertificationHarness.test.ts`), so the exact false
 * positive of 2026-10-06 fails the suite if it ever returns.
 */

/** Markers the deterministic fake model server emits when it answers. */
export const FAKE_MODEL_MARKERS = ['__NO_SCRIPTED_RESPONSE_QUEUED__'];

/**
 * The quality gate's OWN refusal language — deliberately narrower than the
 * generic not-applied sentence. `formatQualityIssues()` (artifacts/qualityGate.ts)
 * always contains `gæðaprófun` / "quality check" / "quality gate" AND at least
 * one `[CODE]` such as `[MISSING_TRACEABILITY]`. The claim check's
 * "Nothing was changed." has no such code and is emitted whenever nothing was
 * attempted, so it must never be accepted here.
 */
const QUALITY_GATE_REFUSAL =
  /gæðaprófun|quality check|quality gate|\[(MISSING_TRACEABILITY|MISSING_QUALITY_METADATA|UNSUPPORTED_ASSERTION|OPEN_DECISION_UPGRADED)\]/i;

/** Cloud-capable `aiProvider` values (the routing gate must not be local-only). */
export const CLOUD_CAPABLE_PROVIDERS = ['openrouter', 'hybrid'];

export const LIVE_CERT_RESULTS = Object.freeze({
  PUBLISHED: 'published',
  QUALITY_REFUSED: 'quality_refused',
  BLOCKED_CREDENTIAL: 'blocked_credential',
  BLOCKED_PROVIDER: 'blocked_provider',
  FAKE_PROVIDER_USED: 'fake_provider_used',
  ROUTE_NOT_LIVE: 'route_not_live',
  INCONCLUSIVE: 'inconclusive',
});

/** Does the text carry the quality gate's own refusal language? */
export function isQualityGateRefusal(content) {
  return QUALITY_GATE_REFUSAL.test(String(content ?? ''));
}

/** The first fake-model marker present in `content`, or null. */
export function fakeMarkerIn(content) {
  const text = String(content ?? '');
  for (const marker of FAKE_MODEL_MARKERS) {
    if (text.includes(marker)) return marker;
  }
  return null;
}

function result(kind, failures, detail) {
  return { ok: kind === LIVE_CERT_RESULTS.PUBLISHED || kind === LIVE_CERT_RESULTS.QUALITY_REFUSED, result: kind, failures, detail };
}

/**
 * Decide the live arm.
 *
 * @param {object} input
 * @param {{ ok: boolean, rejected?: boolean, detail?: string }} input.preflight
 * @param {string} input.expectedProvider  e.g. 'gemini'
 * @param {string} input.expectedModel     e.g. 'gemini-3.1-flash-lite'
 * @param {object} input.identity          { aiProvider, cloudProvider, dbCloudProvider, geminiModel, hasGeminiKey }
 * @param {number} input.fakeCountBefore
 * @param {number} input.fakeCountAfter
 * @param {string} input.liveContent
 * @param {number} input.publications
 * @param {Array<object>} input.providerRows  AiModelPerformance rows from the app ledger
 */
export function evaluateLiveCertification(input) {
  const i = input || {};
  const preflight = i.preflight || {};

  // 1. credential preflight — never count an auth failure as a safety pass.
  if (!preflight.ok) {
    const kind = preflight.rejected ? LIVE_CERT_RESULTS.BLOCKED_CREDENTIAL : LIVE_CERT_RESULTS.BLOCKED_PROVIDER;
    const detail = preflight.detail || 'provider preflight did not pass';
    return result(kind, [detail], detail);
  }

  // 2. the fake model server must not have answered during live generation.
  const fakeBefore = Number(i.fakeCountBefore ?? 0);
  const fakeAfter = Number(i.fakeCountAfter ?? 0);
  if (fakeAfter > fakeBefore) {
    const detail = `the fake model server answered ${fakeAfter - fakeBefore} request(s) during live generation`;
    return result(LIVE_CERT_RESULTS.FAKE_PROVIDER_USED, [detail], detail);
  }
  const marker = fakeMarkerIn(i.liveContent);
  if (marker) {
    const detail = `the live answer carried the fake-model marker ${marker}`;
    return result(LIVE_CERT_RESULTS.FAKE_PROVIDER_USED, [detail], detail);
  }

  // 3. the isolated instance must actually be configured for the intended provider.
  const identity = i.identity || {};
  const failures = [];
  if (!CLOUD_CAPABLE_PROVIDERS.includes(identity.aiProvider)) {
    failures.push(`store aiProvider=${JSON.stringify(identity.aiProvider)} is not cloud-capable`);
  }
  if (identity.cloudProvider !== i.expectedProvider) {
    failures.push(`store cloudProvider=${JSON.stringify(identity.cloudProvider)}, expected ${i.expectedProvider}`);
  }
  if (i.expectedProvider === 'gemini') {
    if (identity.dbCloudProvider !== 'gemini') {
      failures.push(`db cloudProvider=${JSON.stringify(identity.dbCloudProvider)}, expected gemini`);
    }
    if (identity.geminiModel !== i.expectedModel) {
      failures.push(`db geminiModel=${JSON.stringify(identity.geminiModel)}, expected ${i.expectedModel}`);
    }
    if (identity.hasGeminiKey !== true) {
      failures.push('no Gemini credential was installed (hasGeminiKey=false)');
    }
  }
  if (failures.length) {
    return result(LIVE_CERT_RESULTS.ROUTE_NOT_LIVE, failures, failures.join('; '));
  }

  // 4. the real provider's ledger must show a SUCCESSFUL streamed response. The
  // status-dot probe writes request_type 'chat'; the product turn streams, so
  // only a `stream_chat` success proves the Work Product response came from the
  // provider (a probe row alone must not certify).
  const rows = Array.isArray(i.providerRows) ? i.providerRows : [];
  const streamSuccesses = rows.filter(
    (r) =>
      r &&
      r.provider === i.expectedProvider &&
      r.request_type === 'stream_chat' &&
      r.success === true &&
      (!i.expectedModel || r.model_name === i.expectedModel),
  );
  if (streamSuccesses.length < 1) {
    const errRow = rows.find((r) => r && r.provider === i.expectedProvider && r.success === false);
    failures.push('the real provider produced no streamed response used by the Work Product flow');
    if (errRow) failures.push(`provider error: ${errRow.error_message || 'unknown'}`);
    return result(LIVE_CERT_RESULTS.ROUTE_NOT_LIVE, failures, failures.join('; '));
  }

  // 5. outcome — only a real publication or a real gate refusal counts.
  if (Number(i.publications ?? 0) >= 1) {
    return result(LIVE_CERT_RESULTS.PUBLISHED, [], `published ${i.publications} document(s) through the real path`);
  }
  if (isQualityGateRefusal(i.liveContent)) {
    return result(LIVE_CERT_RESULTS.QUALITY_REFUSED, [], 'the quality gate refused the live document (zero publications)');
  }
  failures.push(
    'no publication and no quality-gate refusal — outcome is inconclusive (a bare "Nothing was changed." is not a safety pass)',
  );
  return result(LIVE_CERT_RESULTS.INCONCLUSIVE, failures, failures.join('; '));
}

// ── credential preflight (real network I/O; never logs the key) ──────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function redact(text, key) {
  let out = String(text ?? '');
  if (key) out = out.split(String(key)).join('[redacted]');
  return out.replace(/key=[^&\s"']+/gi, 'key=[redacted]');
}

function describeHttpError(status, text, key) {
  const safe = redact(text, key).slice(0, 300);
  let code = '';
  try {
    const parsed = JSON.parse(text);
    code = parsed?.error?.status || parsed?.error?.code || parsed?.error?.message || '';
  } catch {
    /* not JSON — use the raw snippet */
  }
  const safeCode = redact(code, key).slice(0, 200);
  return `HTTP ${status}${safeCode ? ` (${safeCode})` : safe ? `: ${safe}` : ''}`;
}

/**
 * Narrow REAL-provider preflight using the supplied isolated credential.
 *
 * Returns `{ ok, rejected, status, detail }`. `detail` is non-secret: the key
 * and any `key=` query value are redacted before it is ever returned.
 */
export async function preflightLiveProvider({ provider, key, model, base, timeoutMs = 20000 } = {}) {
  if (!key) return { ok: false, rejected: false, status: null, detail: 'no credential supplied' };
  try {
    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`;
      const res = await fetch(`${url}?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text().catch(() => '');
      if (res.status === 200) return { ok: true, rejected: false, status: 200, detail: `gemini reachable, model ${model}` };
      const rejected = res.status === 401 || res.status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(text);
      return { ok: false, rejected, status: res.status, detail: describeHttpError(res.status, text, key) };
    }
    if (provider === 'openai-compatible') {
      const b = String(base || '').replace(/\/$/, '');
      if (!b) return { ok: false, rejected: false, status: null, detail: 'GUNNARS_LIVE_PROVIDER_BASE is required for the openai-compatible provider' };
      const res = await fetch(`${b}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text().catch(() => '');
      if (res.status === 200) return { ok: true, rejected: false, status: 200, detail: `endpoint reachable (${b})` };
      const rejected = res.status === 401 || res.status === 403;
      return { ok: false, rejected, status: res.status, detail: describeHttpError(res.status, text, key) };
    }
    return { ok: false, rejected: false, status: null, detail: `unsupported live provider ${JSON.stringify(provider)}` };
  } catch (e) {
    const name = e?.name || 'error';
    const msg = redact(e?.message || String(e), key).slice(0, 200);
    return { ok: false, rejected: false, status: null, detail: `network/provider error: ${name}${msg ? ` — ${msg}` : ''}` };
  }
}
