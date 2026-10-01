/**
 * Canonical provider preparation + preflight proof for the release harnesses.
 *
 * WHY THIS EXISTS (3.79.6 release-verification failure)
 * -----------------------------------------------------
 * The release verification required `provider: Gemini Direct` / `model:
 * gemini-3.1-flash-lite`, and the harness checked `settings_get`'s
 * `cloudProvider`/`geminiModel`/`geminiApiKey` from the DATABASE before every
 * product prompt. That checked the wrong half. The effective runtime path is
 * decided in the RENDERER, from the Zustand persist store `gunnars-ai-settings`
 * in the shared WebView2 profile's localStorage:
 *
 *   agentController: useCloud = providerUsesCloud(store.aiProvider) && cloudSvc.isConfigured()
 *   cloudProviderFactory.getCloudService() = createCloudServiceFor(store.cloudProvider)
 *
 * So with a DB copy whose `cloudProvider` was `gemini` but a profile whose
 * localStorage still said `aiProvider: 'ollama'`, the harness's
 * `cloudProvider === 'gemini'` proof PASSED while the app answered every turn
 * on the local qwen3.5:4b model.
 *
 * AUTHORITATIVE CHAIN (production source, not guessed)
 * ----------------------------------------------------
 *   localStorage `gunnars-ai-settings`  (zustand persist, useAiSettingsStore)
 *     → aiProvider      'ollama' | 'openrouter' | 'hybrid'   (routing gate)
 *     → cloudProvider   'openrouter' | 'gemini' | 'deepseek' | 'openai-compatible'
 *   SQLite `settings` row (settings_get / settings_update)
 *     → aiProvider, cloudProvider, geminiModel            (selection)
 *     → geminiApiKey  (encrypted at rest; decrypted on get) (credential)
 *   Boot: agentController._doInitialize() → initCloudServicesFromDB()
 *     → geminiService.setApiKey/setModel from the DB row
 *     → setCachedCloudProvider(cloudProvider)
 *   Per turn: store.aiProvider gates cloud; store.cloudProvider picks the adapter.
 *
 * Neither half alone is the effective path, so the preflight requires BOTH to
 * agree, after a reload, before any product prompt is allowed.
 *
 * SECURITY: this module never returns, stores or logs a credential. It reads
 * `geminiApiKey` only to compute the boolean `hasGeminiKey`, and every evidence
 * object it produces carries booleans and identifiers, never key material.
 */

/** The zustand persist key for the AI settings store (the routing gate). */
export const AI_SETTINGS_LS_KEY = 'gunnars-ai-settings';

/** The one cloud provider the release gate accepts. */
export const REQUIRED_CLOUD_PROVIDER = 'gemini';
/** The one Gemini model the release gate accepts. */
export const REQUIRED_GEMINI_MODEL = 'gemini-3.1-flash-lite';
/** The cloud-capable aiProvider values. 'ollama' is the fully-local stack. */
export const CLOUD_CAPABLE_PROVIDERS = ['openrouter', 'hybrid'];
/** The store aiProvider this harness selects — cloud-only, no local routing. */
export const REQUIRED_AI_PROVIDER = 'openrouter';
/** The exact marker printed when a release turn is withheld. */
export const PREFLIGHT_FAILURE_MARKER = 'INFRASTRUCTURE / PREFLIGHT FAILURE';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isCloudCapable(provider) {
  return CLOUD_CAPABLE_PROVIDERS.includes(provider);
}

// ── pure state transforms (unit-testable without a driver) ──────────────────

/**
 * Rewrite the persisted AI-settings store so the routing gate selects the
 * required cloud/Gemini path. ONLY `aiProvider` and `cloudProvider` are
 * touched — every unrelated key (models, budgets, autonomy, conversations) is
 * preserved byte-for-value, and the persist `version` is kept so no migration
 * runs. Idempotent: normalising an already-normalised store is a no-op.
 */
export function normaliseAiSettingsForGeminiDirect(rawJson) {
  let parsed;
  try {
    parsed = rawJson ? JSON.parse(rawJson) : { state: {}, version: 32 };
  } catch {
    parsed = { state: {}, version: 32 };
  }
  if (!parsed || typeof parsed !== 'object') parsed = { state: {}, version: 32 };
  const state = { ...(parsed.state || {}) };
  state.aiProvider = REQUIRED_AI_PROVIDER;
  state.cloudProvider = REQUIRED_CLOUD_PROVIDER;
  return { json: JSON.stringify({ ...parsed, state }), state };
}

/** The DB write payload: selection only — never a key, never a model change elsewhere. */
export function buildGeminiDirectDbUpdate() {
  return {
    aiProvider: REQUIRED_AI_PROVIDER,
    cloudProvider: REQUIRED_CLOUD_PROVIDER,
    geminiModel: REQUIRED_GEMINI_MODEL,
  };
}

/**
 * The EFFECTIVE-state proof. Input is what `readProviderState` observed AFTER
 * the reload:
 *
 *   { store: { aiProvider, cloudProvider }, db: { aiProvider, cloudProvider, geminiModel, hasGeminiKey } }
 *
 * Returns `{ ok, failures[], evidence }`. `evidence` is non-secret and uses the
 * app's own terminology; `effectiveProvider` is only `'gemini-direct'` when
 * every requirement holds.
 */
export function evaluateGeminiDirectPreflight(state) {
  const store = (state && state.store) || {};
  const db = (state && state.db) || {};
  const failures = [];

  if (!isCloudCapable(store.aiProvider)) {
    failures.push(
      `effective aiProvider=${JSON.stringify(store.aiProvider)} is not cloud-capable (expected one of ${CLOUD_CAPABLE_PROVIDERS.join(', ')})`,
    );
  }
  if (store.cloudProvider !== REQUIRED_CLOUD_PROVIDER) {
    failures.push(`effective cloudProvider=${JSON.stringify(store.cloudProvider)}, expected ${REQUIRED_CLOUD_PROVIDER}`);
  }
  if (!isCloudCapable(db.aiProvider)) {
    failures.push(
      `database aiProvider=${JSON.stringify(db.aiProvider)} is not cloud-capable (expected one of ${CLOUD_CAPABLE_PROVIDERS.join(', ')})`,
    );
  }
  if (db.cloudProvider !== REQUIRED_CLOUD_PROVIDER) {
    failures.push(`database cloudProvider=${JSON.stringify(db.cloudProvider)}, expected ${REQUIRED_CLOUD_PROVIDER}`);
  }
  if (db.geminiModel !== REQUIRED_GEMINI_MODEL) {
    failures.push(`geminiModel=${JSON.stringify(db.geminiModel)}, expected ${REQUIRED_GEMINI_MODEL}`);
  }
  if (db.hasGeminiKey !== true) {
    failures.push('no Gemini credential is available (hasGeminiKey=false)');
  }
  if (state && state.baselineFailure) {
    failures.push(`database baseline verification failed: ${state.baselineFailure}`);
  }

  const ok = failures.length === 0;
  const evidence = {
    aiProvider: store.aiProvider,
    aiProviderMode: isCloudCapable(store.aiProvider) ? 'cloud' : 'local',
    cloudProvider: store.cloudProvider,
    geminiModel: db.geminiModel,
    hasGeminiKey: db.hasGeminiKey === true,
    effectiveProvider: ok ? 'gemini-direct' : null,
  };
  return { ok, failures, evidence };
}

/** Throw with every reason when the preflight did not pass. */
export function assertGeminiDirectPreflight(state) {
  const verdict = evaluateGeminiDirectPreflight(state);
  if (!verdict.ok) {
    throw new Error(`${PREFLIGHT_FAILURE_MARKER}: ${verdict.failures.join('; ')}`);
  }
  return verdict.evidence;
}

// ── driver I/O ──────────────────────────────────────────────────────────────

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function readStoreSelection(driver) {
  const raw = await driver.executeScript(
    `return window.localStorage.getItem(${JSON.stringify(AI_SETTINGS_LS_KEY)});`,
  );
  try {
    const st = JSON.parse(String(raw || '{}')).state || {};
    return { aiProvider: st.aiProvider, cloudProvider: st.cloudProvider };
  } catch {
    return { aiProvider: undefined, cloudProvider: undefined };
  }
}

async function readDbSelection(driver) {
  const s = await invoke(driver, 'settings_get');
  return {
    aiProvider: s && s.aiProvider,
    cloudProvider: s && s.cloudProvider,
    geminiModel: s && s.geminiModel,
    // Boolean ONLY — key material never leaves this function.
    hasGeminiKey: !!(s && s.geminiApiKey),
  };
}

/**
 * Read the two halves of the effective provider state. NON-SECRET by
 * construction: the credential is reduced to `hasGeminiKey`.
 */
export async function readProviderState(driver) {
  const [store, db] = await Promise.all([readStoreSelection(driver), readDbSelection(driver)]);
  return { store, db };
}

/** Snapshot the provider-selection store (the user's preference) — non-secret. */
export async function snapshotProviderPreferences(driver) {
  return driver.executeScript(
    `return window.localStorage.getItem(${JSON.stringify(AI_SETTINGS_LS_KEY)});`,
  );
}

/** Restore the provider-selection store captured by `snapshotProviderPreferences`. */
export async function restoreProviderPreferences(driver, snapshot) {
  if (snapshot === null || snapshot === undefined) {
    await driver.executeScript(`window.localStorage.removeItem(${JSON.stringify(AI_SETTINGS_LS_KEY)});`);
  } else {
    await driver.executeScript(
      `window.localStorage.setItem(${JSON.stringify(AI_SETTINGS_LS_KEY)}, arguments[0]);`,
      snapshot,
    );
  }
}

async function defaultWaitMounted(driver, { timeoutMs = 90000, pollMs = 300 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const mounted = await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
      );
      if (mounted) return;
    } catch {
      /* still navigating */
    }
    if (Date.now() >= deadline) throw new Error('app UI did not remount after provider hydration');
    await sleep(pollMs);
  }
}

/**
 * Deterministically force the app onto Gemini Direct, then prove the EFFECTIVE
 * state after a reload.
 *
 *   1. read the DB; if no Gemini credential exists, return WITHOUT writing
 *      anything (fail closed — no state is ever created for a turn that cannot
 *      run);
 *   2. write the DB selection (`settings_update` — never a key);
 *   3. normalise the persisted store (the routing gate) — two fields only;
 *   4. reload so Zustand rehydrates from the store and
 *      `initCloudServicesFromDB()` re-reads the credential/model;
 *   5. read back the effective state for `evaluateGeminiDirectPreflight`.
 */
export async function prepareGeminiDirectSession(driver, { waitForMount, reload } = {}) {
  const before = await readProviderState(driver);
  if (!before.db.hasGeminiKey) {
    return { ...before, wroteProviderState: false };
  }

  await invoke(driver, 'settings_update', { data: buildGeminiDirectDbUpdate() });

  const raw = await driver.executeScript(
    `return window.localStorage.getItem(${JSON.stringify(AI_SETTINGS_LS_KEY)});`,
  );
  const { json } = normaliseAiSettingsForGeminiDirect(raw);
  await driver.executeScript(
    `window.localStorage.setItem(${JSON.stringify(AI_SETTINGS_LS_KEY)}, arguments[0]);`,
    json,
  );

  if (typeof reload === 'function') {
    await reload(driver);
  } else {
    try {
      await driver.executeScript('window.location.reload();');
    } catch {
      /* the navigation in flight makes the script return nothing — fine */
    }
  }
  const waitMounted = waitForMount || ((d) => defaultWaitMounted(d));
  await waitMounted(driver);

  const after = await readProviderState(driver);
  return { ...after, wroteProviderState: true };
}

/**
 * The HARD pre-prompt gate.
 *
 * The attempt counter (`onAttemptStarted`) is invoked in exactly ONE place —
 * after preparation AND a passing verdict — and the product prompt (`sendPrompt`)
 * is invoked only through it. A preparation throw or a failed verdict returns a
 * `preflight_failed` result with `attemptCounted: false` and `promptSent: false`,
 * so a withheld turn can never be counted as a product attempt.
 */
export async function runPreflightGatedAttempt({
  prepare,
  evaluate = evaluateGeminiDirectPreflight,
  onAttemptStarted,
  sendPrompt,
} = {}) {
  let state;
  try {
    state = await prepare();
  } catch (e) {
    return {
      status: 'preflight_failed',
      attemptCounted: false,
      promptSent: false,
      failures: [String((e && e.message) || e)],
    };
  }

  const verdict = evaluate(state);
  if (!verdict.ok) {
    return {
      status: 'preflight_failed',
      attemptCounted: false,
      promptSent: false,
      failures: verdict.failures,
      evidence: verdict.evidence,
    };
  }

  if (typeof onAttemptStarted === 'function') onAttemptStarted({ evidence: verdict.evidence });
  const result = await sendPrompt({ evidence: verdict.evidence });
  return { status: 'sent', attemptCounted: true, promptSent: true, result, evidence: verdict.evidence };
}

/**
 * Run `body` and ALWAYS run `restore` afterwards — on success, on a thrown
 * assertion, and on a rejected/timeout body. A restore failure is swallowed so
 * it can never mask the body's own outcome.
 */
export async function runWithProviderRestore({ restore, body } = {}) {
  let result;
  let failure;
  try {
    result = await body();
  } catch (e) {
    failure = e;
  }
  try {
    if (typeof restore === 'function') await restore();
  } catch {
    /* best-effort: never replace the body's outcome with a cleanup error */
  }
  if (failure) throw failure;
  return result;
}
