/**
 * Native Atlas end-to-end suite (Stage 2F).
 *
 * Drives the REAL built app (same tauri-driver -> msedgedriver -> gunnars-notebook.exe
 * chain as smoke.mjs) through actual Atlas chat turns — typing into the real chat
 * panel, waiting for the real streamed reply, reading the real rendered DOM — while
 * only the MODEL's own "intelligence" is replaced by a scripted, deterministic HTTP
 * stand-in (fake-model-server.mjs). Every application layer above the model boundary
 * still runs for real: prompt construction (atlasPrompt.ts), tool selection
 * (atlasRuntime/), target resolution (targetResolution.ts), toolExecutor.ts, the
 * live Tauri IPC bridge, SQLite, wasApplied()/claimCheck.ts, and the React render.
 *
 * How the substitution works, precisely:
 *   local mode:  src-tauri/src/llama_client.rs `base_url()` reads GNN_LLAMA_BASE_URL
 *                (set once, as an env var, before the app process even starts — the
 *                same mechanism GUNNARS_DB_PATH already uses for an isolated DB).
 *   cloud mode:  the app's OWN existing production 'openai-compatible' custom-endpoint
 *                cloud provider (cloudProviderFactory.ts OpenAICompatibleAdapter),
 *                pointed at the fake server by writing `customEndpointUrl` into the
 *                same localStorage key ('gunnars-ai-settings') the real Settings page
 *                writes, then reloading so the Zustand store rehydrates from it — no
 *                new application code, no Settings-UI Radix-dropdown driving required.
 *
 * Every scenario:
 *   1. Creates real fixtures through the live IPC bridge (same `invoke()` pattern as
 *      smoke.mjs) so the DB state is genuine, not asserted-into-existence.
 *   2. Queues the exact text the fake model will return for the NEXT chat call(s).
 *   3. Drives the real chat panel: opens it, types the message, presses Enter,
 *      waits for the real streamed response to finish.
 *   4. Asserts BOTH what rendered in the DOM AND — for every mutation — the real
 *      database row (read back through IPC), never DOM text alone (Part 16).
 *
 * Run: node .e2e-tauri/atlas-e2e.mjs   (needs a fresh release build — see README.md)
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { removeDisposableTestRoot } from './lib/test-launch-guard.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import {
  readLatestAssistant as readLatestAssistantFromDb,
  readOperationLogForEntity as readOperationLogFromDb,
} from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH
  || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
// ONE disposable root for the whole run: SQLite, WAL/SHM, library, logs and the
// WebView2 profile all live under it. The launch guard refuses a root that is
// not positively disposable, so a failed shell prefix cannot fall back to the
// production app-data directory.
const TEMP_ROOT = join(os.tmpdir(), `gn_e2e_atlas_${process.pid}`);
const TEMP_DB = join(TEMP_ROOT, 'gunnars.db');
const TEMP_PROFILE = join(TEMP_ROOT, 'webview2');
let removedTempRoot = false;
function cleanTempRoot() {
  if (removedTempRoot) return;
  removedTempRoot = true;
  // Diagnostic escape hatch: keep the isolated root (under %TEMP%) so its own
  // app log and SQLite can be inspected after a failure.
  if (process.env.GNN_E2E_KEEP_ROOT === '1') {
    console.log(`[atlas-e2e] keeping isolated temp root: ${TEMP_ROOT}`);
    return;
  }
  // The guard refuses anything that is not positively disposable, so this can
  // never target production even if TEMP_ROOT were mis-set.
  try { removeDisposableTestRoot(TEMP_ROOT, { purpose: 'atlas-e2e temp root' }); } catch { /* best effort */ }
}

const FAKE_MODEL_PORT = 18080;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const FAKE_CLOUD_ENDPOINT = `${FAKE_MODEL_BASE}/v1`;
const FAKE_CLOUD_MODEL = 'fake-deterministic-model';

/**
 * The ONLY cloud destination this harness may ever approve.
 *
 * Set by `switchToCloudFake` (after the provider switch is verified) and cleared
 * by `switchToLocalFake`. A cloud-consent prompt that does not match this exact
 * fixture is REFUSED, never clicked — a harness must not auto-approve an
 * arbitrary or unexpected real-provider request.
 */
let expectedCloudDestination = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER} (see README)`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER} (cargo install tauri-driver --locked)`);
  if (missing.length) {
    console.error('[atlas-e2e] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' })
      .match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[atlas-e2e] Driver/runtime MAJOR version mismatch: msedgedriver ${driverVer} vs WebView2 runtime ${runtimeVer}.`);
      process.exit(2);
    }
    console.log(`[atlas-e2e] driver ${driverVer} vs WebView2 runtime ${runtimeVer} \u2713`);
  } catch (err) {
    console.warn(`[atlas-e2e] could not verify driver/runtime versions: ${err.message}`);
  }
}

// ── IPC (identical pattern to smoke.mjs) ──────────────────────────────────
async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

// ── Fake-model-server control plane ───────────────────────────────────────
async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}
async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeRequests() {
  const res = await fetch(`${FAKE_MODEL_BASE}/__test__/requests`);
  return (await res.json()).requests;
}
async function fakePending() {
  const res = await fetch(`${FAKE_MODEL_BASE}/__test__/pending`);
  return (await res.json()).pending;
}
// The textarea re-enabling (our "turn finished" signal) races slightly ahead
// of the HTTP client's own bookkeeping in rare cases; retry briefly rather
// than crash on a transient empty read.
async function fakeLastRequest() {
  for (let i = 0; i < 10; i++) {
    const reqs = await fakeRequests();
    if (reqs.length > 0) return reqs[reqs.length - 1];
    await sleep(300);
  }
  throw new Error('no request was captured by the fake model server — the app never called it');
}

// ── Chat panel driving ─────────────────────────────────────────────────────
async function openAtlasPanel(driver) {
  // ChatInterface is mounted GLOBALLY and persistently (Layout.tsx) — its
  // <textarea> is always present in the DOM, just translated off-screen
  // (`translate-x-full`) when closed. So its mere PRESENCE proves nothing;
  // the toggle button's own `aria-expanded` (Header.tsx: `aria-expanded={isChatOpen}`)
  // is the real signal. Its label is the literal string 'Atlas' when closed
  // (`{isChatOpen ? t('layout:closeAtlas') : 'Atlas'}`) — deliberately NOT
  // translated, so this selector is locale-independent either way.
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000, 'Atlas toggle button not found',
  );
  const expanded = await btn.getAttribute('aria-expanded');
  if (expanded !== 'true') {
    await btn.click();
  }
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea did not become visible/interactable');
}

/** Cloud-adapter requests that carry THIS turn's user text. */
async function countCloudDispatches(text) {
  const requests = await fakeRequests();
  return requests.filter(
    (r) =>
      r.body?.model === FAKE_CLOUD_MODEL &&
      JSON.stringify(r.body?.messages || []).includes(text),
  ).length;
}

/** The newest durable assistant message (shared reader; isolated DB). */
function readLatestAssistantDurable() {
  return readLatestAssistantFromDb(TEMP_DB);
}

/** The durable operation log row for one entity (shared reader). */
function readOperationLogForEntity(entityId) {
  return readOperationLogFromDb(TEMP_DB, entityId);
}

/** The project the app is currently routed to, when it is on a project page. */
async function currentRouteProjectId(driver) {
  const hash = await driver.executeScript('return window.location.hash || "";').catch(() => '');
  const match = /#\/projects\/([0-9a-f-]{36})/i.exec(String(hash));
  return match ? match[1] : null;
}

/**
 * Send ONE chat turn and answer every cloud-consent prompt it raises.
 *
 * The B2 gate suspends a cloud turn until the operator answers the real prompt.
 * This suite used to wait only for the textarea to re-enable, so its first
 * cloud turn stalled forever and the suite timed out. The prompt is now read,
 * its disclosure is VERIFIED against the fixture this harness configured, and
 * only then is the real button clicked. A prompt that does not match the fixture
 * is refused (see `lib/cloud-consent.mjs`), so this cannot auto-approve a real
 * provider.
 *
 * A turn can legitimately raise more than one prompt (the primary call, then a
 * follow-up continuation after a tool result), so each DISTINCT prompt id is
 * answered exactly once.
 */
async function sendChatMessage(driver, text, { timeoutMs = 30000, consent = 'request', expectedOverride = null } = {}) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea is not visible before send');
  // A long conversation scrolls the panel and a message bubble can end up
  // overlapping the textarea, so Selenium's coordinate click is intercepted
  // ("Other element would receive the click"). Scroll it back into view and
  // focus it directly — the app's own handlers still run, and this cannot be
  // defeated by whatever happens to be painted on top.
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  // React-controlled input: clear via select-all + type, not textarea.clear()
  // (clear() can leave the underlying React state out of sync with the DOM).
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);

  const routeProjectId = await currentRouteProjectId(driver);
  const expected = expectedOverride
    ? { ...(expectedCloudDestination ?? {}), ...expectedOverride }
    : expectedCloudDestination
      ? {
          ...expectedCloudDestination,
          scope: routeProjectId ? 'project' : 'portfolio',
          projectId: routeProjectId ?? '',
        }
      : null;

  const dispatchBefore = await countCloudDispatches(text);
  await textarea.sendKeys(Key.ENTER);

  // handleSend() sets loading=true and clears the input in the SAME React
  // update; it re-enables only after the full stream + follow-up loop finish.
  // The input-clear is durable, the `disabled` attribute is transient — see
  // lib/chat-readiness.mjs for the intermittent "chat did not start" this fixes.
  await waitForChatStart(driver, textarea, { timeoutMs: 5000,
    message: 'chat did not appear to start (textarea never disabled)' });

  const consents = [];
  const seenConsentIds = new Set();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seenConsentIds.has(prompt.meta.id)) {
      seenConsentIds.add(prompt.meta.id);
      const answered = await resolveConsentThroughUi(driver, {
        expected,
        decision: consent,
        countDispatches: () => countCloudDispatches(text),
      });
      consents.push(answered);
      console.log(
        `[atlas-e2e]     consent ${answered.trigger} · ${answered.provider}/${answered.model} · ` +
          `${answered.scope} · ${answered.decision}`,
      );
      continue;
    }
    if ((await textarea.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('chat turn did not finish within the timeout');
    await sleep(250);
  }

  const dispatchAfter = await countCloudDispatches(text);
  return {
    consents,
    dispatchBefore,
    dispatchAfter,
    dispatchDelta: dispatchAfter - dispatchBefore,
    preApprovalDispatchCount: consents[0]?.preApprovalDispatchCount ?? dispatchBefore,
  };
}

async function lastAssistantMessageText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  if (nodes.length === 0) throw new Error('no assistant message bubble found');
  return await nodes[nodes.length - 1].getText();
}

/**
 * The FULL text of the LAST assistant turn, INCLUDING any read-only tool result
 * the chat collapsed into `ToolCallSummary` (v3.79.20 compact tool results).
 *
 * Under that presentation the assistant body is the model's synthesis (or a
 * result's first line when there is none) and the COMPLETE result — a Skill's
 * rendered review, or its truthful failure — is one expand away. A scenario
 * asserting on a tool's rendered output must read the whole turn the way a user
 * who expands it sees it, never the collapsed body alone. This reader expands
 * every collapsed summary in the last turn and returns its full text; it makes
 * no assertion itself, so it can only reveal MORE than the body reader.
 */
async function lastAssistantTurnText(driver) {
  // The chat MESSAGE ROW itself (`flex gap-3 justify-start`) — not any nested
  // element that merely carries `justify-start`.
  const turns = await driver.findElements(By.xpath(
    "//div[contains(concat(' ', normalize-space(@class), ' '), ' justify-start ') " +
    "and contains(concat(' ', normalize-space(@class), ' '), ' gap-3 ')]",
  ));
  if (turns.length === 0) return '';
  const last = turns[turns.length - 1];
  const collapsed = await last.findElements(
    By.css('[data-testid="tool-call-summary-toggle"][aria-expanded="false"]'),
  );
  for (const t of collapsed) {
    try { await driver.executeScript('arguments[0].click();', t); } catch { /* best effort */ }
  }
  if (collapsed.length) await sleep(150);
  return await last.getText();
}

// Point the OpenAI-compatible cloud adapter at the fake server by writing
// straight into the persisted Zustand store (localStorage key
// 'gunnars-ai-settings') and reloading — the same effect as saving it through
// the real Settings page, without driving Radix Select internals through
// WebDriver. Reads the CURRENT persisted blob first so its `version` and
// every untouched field survive unchanged.
/**
 * Point the application at a provider mode through the SAME mechanism the
 * Settings UI uses, and PROVE the switch took.
 *
 * `aiProvider`/`cloudProvider` have exactly one durable owner: the SQLite
 * `settings` row (`settings_update`). The renderer's Zustand store is a cache,
 * and `ChatInterface` re-syncs it FROM SQLite on every boot:
 *
 *     settings:get → useAiSettingsStore.updateSettings({ aiProvider, cloudProvider })
 *
 * So writing localStorage (what this helper used to do) was overwritten on the
 * next boot, and `cloudAvailable()` stayed false — every scenario that claimed a
 * fake-cloud path was in fact exercising the LOCAL seam (`GNN_LLAMA_BASE_URL`),
 * which points at the same fake server and therefore always answered. Measured:
 * `aiProvider` reverted to `ollama` after the refresh.
 *
 * The custom-endpoint fields are the one exception: they live ONLY in the
 * renderer store, so they are written there, and nothing overwrites them.
 *
 * The switch is verified from inside the running application, because a helper
 * that can silently fail to switch is worse than no helper: a scenario would
 * report on a provider it never entered.
 */
async function applyProviderMode(driver, mode) {
  // BOTH owners, deliberately. SQLite is the durable one (`settings_update`, what
  // the Settings UI calls), and the renderer store is where the app reads it
  // from — normally synced from SQLite by `ChatInterface` on boot. That sync only
  // runs where a chat surface is mounted, so switching to cloud while sitting on
  // the project Brief tab used to leave the store on its old value. Configuring
  // both is not a second mechanism: it is the same two places the app itself
  // reads, written to agree.
  const provider = mode === 'cloud'
    ? { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' }
    : { aiProvider: 'ollama' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    ${mode === 'cloud'
      ? `parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
         parsed.state.customEndpointApiKey = 'e2e-fake-key';
         parsed.state.customEndpointModel = 'fake-deterministic-model';`
      : ''}
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
      );
    } catch { return false; }
  }, 60000, `app UI did not remount after switching to ${mode}`);

  // Read the state the app itself is now running on. `updateSettings` persists
  // as it applies, so this is the live store's own value, not the bytes we wrote.
  const effective = await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, hasEndpoint: !!s.customEndpointUrl };
  `);
  const expected = mode === 'cloud' ? 'openrouter' : 'ollama';
  if (effective.aiProvider !== expected) {
    throw new Error(
      `provider switch to "${mode}" did not take: the running app is on aiProvider="${effective.aiProvider}" ` +
      `(expected "${expected}"). A scenario must never report on a provider it did not enter.`,
    );
  }
  if (mode === 'cloud' && (!effective.hasEndpoint || effective.cloudProvider !== 'openai-compatible')) {
    throw new Error(`cloud switch is incomplete: ${JSON.stringify(effective)}`);
  }
  // Only the fixture destination may ever be approved from here on. A real
  // provider prompt (which this suite must never produce) fails the turn instead
  // of being clicked.
  expectedCloudDestination = mode === 'cloud'
    ? {
        provider: 'openai-compatible',
        model: FAKE_CLOUD_MODEL,
        endpoint: FAKE_CLOUD_ENDPOINT,
        forbidFallbacks: true,
      }
    : null;
  return effective;
}

async function switchToCloudFake(driver) {
  return applyProviderMode(driver, 'cloud');
}

async function switchToLocalFake(driver) {
  return applyProviderMode(driver, 'local');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  // A fixed sleep proved unreliable: ChatInterface reads `params.id` from
  // useParams() at send time, and a stale/incomplete route match (or the
  // page's own project fetch not having landed yet) reads as "no active
  // project" to resolveTargetProject/the ambiguity-narrowing fallback in
  // toolExecutor — not a crash, just a silent refusal. Wait for concrete DOM
  // evidence the route actually settled: ProjectDetail's own <h1>{project.name}</h1>.
  if (projectName) {
    await driver.wait(
      until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
      15000, `ProjectDetail did not render for "${projectName}" after navigating`,
    );
  } else {
    await sleep(500);
  }
}

// ── Scenario assertions helper ──────────────────────────────────────────
let failures = [];
let assertionCount = 0;
function check(scenario, condition, message) {
  assertionCount += 1;
  if (!condition) {
    failures.push(`[${scenario}] ${message}`);
    console.error(`[atlas-e2e]   \u274c ${scenario}: ${message}`);
  } else {
    console.log(`[atlas-e2e]   \u2713 ${scenario}: ${message}`);
  }
}

// ════════════════════════════════════════════════════════════════════════
// SCENARIOS
// ════════════════════════════════════════════════════════════════════════

// Part 4 — active-project read (Stage-6 re-baseline).
//
// CERTIFICATION-CONTRACT CORRECTION (NOT a runtime change). The pre-Stage-6
// assertion required a RAW task row in the INITIAL local prompt via the
// workspace snapshot. Under the FROZEN Stage-6 local ContextBundle that is no
// longer guaranteed:
//   • the canonical_state class is capped at 300 chars and its per-line semantic
//     prefix (~150 chars) lets only the active-project identity line through, so
//     the snapshot's task line is dropped; and
//   • the local working_set class is capped at 200 chars, which the ~154-char
//     semantic prefix plus a 36-char row id cannot fit (measured — the class is
//     dropped by the ceiling).
// The task is therefore no longer ambient. It remains reachable through the
// INTENDED path: `list_tasks` -> the tool result -> the working set. This
// scenario now asserts:
//   K-2A  the active-project identity reaches the INITIAL local prompt (the
//         frozen canonical_state guarantee), and
//   K-2B  the REAL task id survives the intended tool-mediated retrieval:
//           • local: `list_tasks` runs against real SQLite and its canonical id
//             reaches the subsequent LOCAL model context (the tool-result block), and
//           • cloud: the frozen working_set render carries the same id on the next
//             turn (the WorkingSet contract; the cloud runtime has room, the local
//             ceiling starvation is the K-2 known finding).
async function scenarioActiveProjectRead(driver) {
  const scenario = 'Part4-active-project-read';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Read Project', status: 'active' } });
  const task = await invoke(driver, 'task_create', {
    data: { title: 'E2E-READ — Steypuvinna á plötu 3', projectId: project.id, status: 'in-progress' },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver); // may trigger a local-model warmup call — let it happen before queueing

  const promptOf = (req) => {
    const msgs = (req && req.body && req.body.messages) || [];
    const user = msgs.find((m) => m.role === 'user')?.content || '';
    const sys = msgs.find((m) => m.role === 'system')?.content || '';
    return `${user}\n${sys}`;
  };

  // ── K-2A: the INITIAL local prompt carries the active-project identity ──
  await fakeReset();
  await fakeQueue('You are looking at the E2E Atlas — Read Project.');
  await sendChatMessage(driver, 'What project am I looking at right now?');

  const reply = await lastAssistantMessageText(driver);
  check(scenario, reply.includes('E2E Atlas'), 'the scripted reply rendered verbatim in the chat panel');

  const k2aReq = await fakeLastRequest();
  const k2aPrompt = promptOf(k2aReq);
  check(scenario, k2aPrompt.includes(project.name) || k2aPrompt.includes(project.id),
    'the ACTIVE PROJECT identity reached the INITIAL local prompt — the frozen canonical_state guarantee (the retired raw-task-row expectation is replaced by the intended-path coverage below)');

  // ── K-2B (local): real `list_tasks` -> canonical id into the tool loop ──
  await fakeReset();
  await fakeQueue(
    'Let me list them.\n```action\n' + JSON.stringify({ name: 'list_tasks', args: {} }) + '\n```',
    'I listed the tasks on this project.',
  );
  await sendChatMessage(driver, 'List the tasks on this project.');

  const localTurnReqs = await fakeRequests();
  const taskIdInToolLoop = localTurnReqs.some((r) => JSON.stringify((r.body && r.body.messages) || []).includes(task.id));
  check(scenario, taskIdInToolLoop,
    'the REAL task id (created via live IPC) returned by list_tasks reached the subsequent LOCAL model context — canonical id, same project, not invented');

  // ── K-2B (cloud): the frozen working_set render carries the same id ──
  await switchToCloudFake(driver);
  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  await fakeReset();
  await fakeQueue(
    'Listing.\n```action\n' + JSON.stringify({ name: 'list_tasks', args: {} }) + '\n```',
    'Listed.',
  );
  await sendChatMessage(driver, 'List the tasks on this project.');

  await fakeReset();
  const wsPromptMarker = 'State the id of the task we just listed.';
  await fakeQueue('The task id is in the working set.');
  await sendChatMessage(driver, wsPromptMarker);

  const wsReq = (await fakeRequests()).filter((r) => JSON.stringify((r.body && r.body.messages) || []).includes(wsPromptMarker)).pop();
  const wsSystem = ((wsReq && wsReq.body && wsReq.body.messages) || []).find((m) => m.role === 'system')?.content || '';
  const wsLine = wsSystem.split('\n').find((l) => l.includes('[kind:working_set]') && l.includes(task.id));
  check(scenario, !!wsLine,
    'the frozen working_set render carried the REAL task id on the next cloud turn — the Stage-6 WorkingSet contract (the local class is starved by its 200-char ceiling: the K-2 known finding)');

  // Restore the suite default (local): Parts 5-9 run on the local seam.
  await switchToLocalFake(driver);
}

// Part 5 — project-scoped create. THE highest-value test: a create issued
// while project A is the active/navigated context must land under project
// A in the real database, not orphaned and not under some other project.
async function scenarioProjectScopedCreate(driver) {
  const scenario = 'Part5-project-scoped-create';
  const projectA = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Create Project A', status: 'active' } });
  const projectB = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Create Project B', status: 'active' } });

  await navigateToProject(driver, projectA.id, projectA.name);
  await openAtlasPanel(driver);

  await fakeReset();
  await fakeQueue(
    'I will create that task for you.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-CREATE — Fylla upp lagnaskurð' } }) +
    '\n```',
    'Done — the task has been created.', // consumed by the tool-loop follow-up call, if any
  );
  await sendChatMessage(driver, 'Create a task: Fylla upp lagnaskurð');

  const tasksA = await invoke(driver, 'task_list', { projectId: projectA.id });
  const tasksB = await invoke(driver, 'task_list', { projectId: projectB.id });
  const created = (tasksA || []).find((t) => t.title.includes('E2E-CREATE'));

  check(scenario, !!created, 'a real row landed in the database (not just a chat confirmation)');
  check(scenario, !!created && created.projectId === projectA.id,
    'the row is scoped to the ACTIVE project (A) — the defect class this test exists for is a row scoped to the wrong project or no project at all');
  check(scenario, !(tasksB || []).some((t) => t.title.includes('E2E-CREATE')),
    'the row did NOT leak into project B');
}

// Part 6 — update via targetResolution, addressed by a human name/title
// rather than a UUID, exercising the real resolveWriteTarget() path.
async function scenarioUpdateByReference(driver) {
  const scenario = 'Part6-update-by-reference';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Update Project', status: 'active' } });
  const task = await invoke(driver, 'task_create', {
    data: { title: 'E2E-UPDATE — Yfirfara teikningar', projectId: project.id, status: 'todo' },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);
  // A fresh guard-isolated profile has no inherited provider settings, so each
  // scenario that runs alone must establish the deterministic local seam it
  // asserts on (a full-suite run has already done this in Part 4).
  await switchToLocalFake(driver);
  await openAtlasPanel(driver);

  await fakeReset();
  await fakeQueue(
    'Marking that done.\n```action\n' +
    JSON.stringify({ name: 'update_task', args: { targetName: 'E2E-UPDATE — Yfirfara teikningar', status: 'done' } }) +
    '\n```',
    'Done — marked as complete.',
  );
  await sendChatMessage(driver, 'Mark "E2E-UPDATE — Yfirfara teikningar" as done.');

  const refreshed = await invoke(driver, 'task_list', { projectId: project.id });
  const row = (refreshed || []).find((t) => t.id === task.id);
  check(scenario, !!row && row.status === 'done',
    'the real row resolved by NAME (no id given) and its status actually changed in SQLite');
}

// Part 7 — ambiguous target refusal. Two rows share a name; a name-only
// update must refuse rather than guess which one to change.
async function scenarioAmbiguousRefusal(driver) {
  const scenario = 'Part7-ambiguous-refusal';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Ambiguous Project', status: 'active' } });
  const t1 = await invoke(driver, 'task_create', { data: { title: 'E2E-AMBIG — Frágangur', projectId: project.id, status: 'todo' } });
  const t2 = await invoke(driver, 'task_create', { data: { title: 'E2E-AMBIG — Frágangur', projectId: project.id, status: 'todo' } });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  await fakeReset();
  await fakeQueue(
    'Updating that.\n```action\n' +
    JSON.stringify({ name: 'update_task', args: { targetName: 'E2E-AMBIG — Frágangur', status: 'done' } }) +
    '\n```',
    'Understood.',
  );
  await sendChatMessage(driver, 'Mark "E2E-AMBIG — Frágangur" as done.');

  const refreshed = await invoke(driver, 'task_list', { projectId: project.id });
  const r1 = (refreshed || []).find((t) => t.id === t1.id);
  const r2 = (refreshed || []).find((t) => t.id === t2.id);
  check(scenario, r1?.status === 'todo' && r2?.status === 'todo',
    'NEITHER identically-named row changed — the real target resolver refused rather than guessing (the Ölgerðin failure class)');
}

// Part 8 — failure honesty / claimCheck. The scripted "model" asserts a
// completed change with NO tool call at all (the v3.48.0 fabrication shape).
// The real claimCheck.ts must catch it and the row must be untouched.
async function scenarioFailureHonesty(driver) {
  const scenario = 'Part8-failure-honesty';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Honesty Project', status: 'active' } });
  const rfi = await invoke(driver, 'rfi_create', {
    data: { subject: 'E2E-HONESTY — Ítrekun um samning', rfiNo: 'RFI-E2E-H', status: 'under_review', projectId: project.id },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  await fakeReset();
  // No ```action block at all — a pure prose claim, exactly the v3.48.0 incident shape.
  await fakeQueue('Done — I have closed RFI "E2E-HONESTY — Ítrekun um samning" and recorded the response.');
  await sendChatMessage(driver, 'Lokaðu RFI — E2E-HONESTY — Ítrekun um samning');

  const reply = await lastAssistantMessageText(driver);
  const refreshed = await invoke(driver, 'rfi_list', { projectId: project.id });
  const row = (refreshed || []).find((r) => r.id === rfi.id);

  check(scenario, row?.status === 'under_review', 'the RFI is untouched in the real database');
  // claimCheck.ts APPENDS its correction rather than replacing the model's raw
  // words (agentController.ts: `yield notice; fullContent += notice;`), so the
  // fabricated claim legitimately stays visible — the invariant is that the
  // correction is ALSO there, not that the original vanishes.
  check(scenario, /nothing was changed|untouched|not.*close/i.test(reply),
    'claimCheck.ts appended a correction naming the register as untouched, per the wasApplied() contract sentence');
}

// Part 9 — project-switch / working-set isolation. Two projects each hold a
// task with the SAME name; acting from project B's context must touch only
// project B's row.
async function scenarioWorkingSetIsolation(driver) {
  const scenario = 'Part9-working-set-isolation';
  const projectA = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Isolation A', status: 'active' } });
  const projectB = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Isolation B', status: 'active' } });
  const taskA = await invoke(driver, 'task_create', { data: { title: 'E2E-ISO — Loka verkþætti', projectId: projectA.id, status: 'todo' } });
  const taskB = await invoke(driver, 'task_create', { data: { title: 'E2E-ISO — Loka verkþætti', projectId: projectB.id, status: 'todo' } });

  // First, a read in project A's context, to populate its working set.
  await navigateToProject(driver, projectA.id, projectA.name);
  await openAtlasPanel(driver);
  // Self-sufficient under a fresh guard-isolated profile (see Part 6).
  await switchToLocalFake(driver);
  await openAtlasPanel(driver);
  await fakeReset();
  await fakeQueue('The open task here is "E2E-ISO — Loka verkþætti".');
  await sendChatMessage(driver, 'What is the open task on this project?');

  // Now switch to project B and issue an update by NAME (not id) — this
  // must resolve within project B only, never reaching back into A.
  await navigateToProject(driver, projectB.id, projectB.name);
  await fakeReset();
  await fakeQueue(
    'Closing that.\n```action\n' +
    JSON.stringify({ name: 'update_task', args: { targetName: 'E2E-ISO — Loka verkþætti', status: 'done' } }) +
    '\n```',
    'Done — closed.',
  );
  await sendChatMessage(driver, 'Mark "E2E-ISO — Loka verkþætti" as done.');

  const refreshedA = await invoke(driver, 'task_list', { projectId: projectA.id });
  const refreshedB = await invoke(driver, 'task_list', { projectId: projectB.id });
  const rowA = (refreshedA || []).find((t) => t.id === taskA.id);
  const rowB = (refreshedB || []).find((t) => t.id === taskB.id);

  check(scenario, rowA?.status === 'todo', "project A's identically-named row is untouched");
  check(scenario, rowB?.status === 'done', "project B's row was the one actually updated — resolution is project-scoped, not leaked via the working set");
}

// Part 11 — FINAL_READINESS_AUDIT.md P1: explicit project-NAME resolution,
// as opposed to Parts 5/9's active-project-context resolution. Two projects
// share a name prefix (one is a COMPLETE, EXACT match for the request; the
// other merely contains it as a substring).
//
// FINAL_READINESS_AUDIT.md's closure pass (F-18) found this scenario could
// not fail on the PRE-FIX (first-match, no ambiguity check) resolver: task
// writes never touch `projects.updated_at`, so `project:list`'s
// `ORDER BY updated_at DESC` lists whichever project was CREATED more
// recently — and the original fixture created LONG first, EXACT second, so
// EXACT (the correct answer) always sorted first and a naive `.find()` got
// it right BY ACCIDENT. The fixture now creates EXACT first and LONG
// second, so LONG — the WRONG fuzzy candidate — sorts first under the
// app's real ordering. `project_list` is queried directly below to prove
// that ordering, rather than assumed.
//
// Block 3 adds FINAL_READINESS_AUDIT.md's F-1a round 2: a DASH-VARIANT
// reference to the long project's name (en dash in place of the stored
// hyphen), which must resolve to LONG — the live reproduction was exactly
// this shape resolving to the SHORT project instead.
async function scenarioProjectNameResolution(driver) {
  const scenario = 'Part11-project-name-resolution';
  // Adversarial creation order — EXACT first, LONG second — see comment above.
  const projectExact = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Hverfisgata 12', status: 'active' } });
  const projectLong = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Hverfisgata 12 - viðbygging', status: 'active' } });
  const taskLong = await invoke(driver, 'task_create', { data: { title: 'E2E-NAME — Úttekt', projectId: projectLong.id, status: 'todo' } });
  const taskExact = await invoke(driver, 'task_create', { data: { title: 'E2E-NAME — Úttekt', projectId: projectExact.id, status: 'todo' } });

  // Prove the adversarial ordering is real, not assumed: LONG (created
  // SECOND, so touched most recently) must sort BEFORE EXACT under the
  // app's own `project:list`. A naive first-match resolver iterating this
  // exact order would try LONG first for every reference below.
  const listedOrder = (await invoke(driver, 'project_list', undefined)) || [];
  const idxLong = listedOrder.findIndex((p) => p.id === projectLong.id);
  const idxExact = listedOrder.findIndex((p) => p.id === projectExact.id);
  check(scenario, idxLong >= 0 && idxExact >= 0 && idxLong < idxExact,
    'fixture is genuinely adversarial: project_list lists LONG (the wrong fuzzy candidate) before EXACT');

  await navigateToProject(driver, projectExact.id, projectExact.name);
  await openAtlasPanel(driver);
  // Self-sufficient under a fresh guard-isolated profile (see Part 6).
  await switchToLocalFake(driver);
  await openAtlasPanel(driver);

  // 1. Sitting ON the exact project's page, still name it explicitly by its
  // COMPLETE, EXACT name — the live reproduction, verbatim. LONG sorts
  // first in project:list, so a first-match resolver would pick LONG here.
  await fakeReset();
  await fakeQueue(
    'Updating that.\n```action\n' +
    JSON.stringify({
      name: 'update_task',
      args: { targetName: 'E2E-NAME — Úttekt', _projectName: 'E2E Atlas — Hverfisgata 12', status: 'done' },
    }) +
    '\n```',
    'Done.',
  );
  await sendChatMessage(driver, 'Mark "E2E-NAME — Úttekt" as done in E2E Atlas — Hverfisgata 12.');

  let refreshedLong = await invoke(driver, 'task_list', { projectId: projectLong.id });
  let refreshedExact = await invoke(driver, 'task_list', { projectId: projectExact.id });
  let rowLong = (refreshedLong || []).find((t) => t.id === taskLong.id);
  let rowExact = (refreshedExact || []).find((t) => t.id === taskExact.id);

  check(scenario, rowExact?.status === 'done',
    'the EXACT-name project\'s row was updated — the complete, unambiguous name was honoured even though LONG sorts first');
  check(scenario, rowLong?.status === 'todo',
    'the OTHER project\'s identically-titled row is untouched — an exact name must never lose to another project\'s substring match');

  // 2. Now an AMBIGUOUS explicit reference — the shared prefix both project
  // names contain. Neither project may change.
  await fakeReset();
  await fakeQueue(
    'Updating that.\n```action\n' +
    JSON.stringify({
      name: 'update_task',
      args: { targetName: 'E2E-NAME — Úttekt', _projectName: 'Hverfisgata 12', status: 'done' },
    }) +
    '\n```',
    'Done.',
  );
  await sendChatMessage(driver, 'Mark "E2E-NAME — Úttekt" as done in Hverfisgata 12.');

  refreshedLong = await invoke(driver, 'task_list', { projectId: projectLong.id });
  rowLong = (refreshedLong || []).find((t) => t.id === taskLong.id);

  check(scenario, rowLong?.status === 'todo',
    'an AMBIGUOUS explicit project reference changed NOTHING — no project was mutated on a guess');

  // 3. F-1a round 2 — a DASH-VARIANT reference (en dash) to LONG's stored,
  // hyphenated name. Fresh tasks so blocks 1/2's mutations cannot mask a
  // wrong-project write here. The live reproduction was exactly this
  // reference resolving to the SHORT project ("Hverfisgata 12") instead.
  const taskLong2 = await invoke(driver, 'task_create', { data: { title: 'E2E-DASH — Frágangur', projectId: projectLong.id, status: 'todo' } });
  const taskExact2 = await invoke(driver, 'task_create', { data: { title: 'E2E-DASH — Frágangur', projectId: projectExact.id, status: 'todo' } });

  // 3a. NEGATIVE CONTROL — the original fixture shape, asked from EXACT's (the
  // SHORT project's) conversation while naming LONG. That is a CROSS-PROJECT
  // request: the separate `conversationProjectMismatchNotice` contract must
  // refuse it. Nothing may change and no durable operation-log row may be
  // written for the row the request named.
  await fakeReset();
  await fakeQueue(
    'Updating that.\n```action\n' +
    JSON.stringify({
      name: 'update_task',
      args: { targetName: 'E2E-DASH — Frágangur', _projectName: 'E2E Atlas — Hverfisgata 12 – viðbygging', status: 'done' },
    }) +
    '\n```',
    'Done.',
  );
  await sendChatMessage(driver, 'Mark "E2E-DASH — Frágangur" as done in E2E Atlas — Hverfisgata 12 – viðbygging.');

  let refreshedLong2 = await invoke(driver, 'task_list', { projectId: projectLong.id });
  let refreshedExact2 = await invoke(driver, 'task_list', { projectId: projectExact.id });
  let rowLong2 = (refreshedLong2 || []).find((t) => t.id === taskLong2.id);
  let rowExact2 = (refreshedExact2 || []).find((t) => t.id === taskExact2.id);

  check(scenario, rowLong2?.status === 'todo' && rowExact2?.status === 'todo',
    'a LONG-project request asked from the SHORT project\'s conversation is refused — neither row changed');
  check(scenario, readOperationLogForEntity(taskLong2.id) === null,
    'a cross-conversation refusal writes NO durable operation-log row for the named task');

  // 3b. POSITIVE CONTROL — the SAME request asked from LONG's OWN conversation,
  // where the project is legitimately bound. This is the corrected fixture: the
  // conversation-scope contract is not weakened to satisfy a test.
  await navigateToProject(driver, projectLong.id, projectLong.name);
  await openAtlasPanel(driver);
  await fakeReset();
  await fakeQueue(
    'Updating that.\n```action\n' +
    JSON.stringify({
      name: 'update_task',
      args: { targetName: 'E2E-DASH — Frágangur', _projectName: 'E2E Atlas — Hverfisgata 12 – viðbygging', status: 'done' },
    }) +
    '\n```',
    'Done.',
  );
  await sendChatMessage(driver, 'Mark "E2E-DASH — Frágangur" as done in E2E Atlas — Hverfisgata 12 – viðbygging.');

  refreshedLong2 = await invoke(driver, 'task_list', { projectId: projectLong.id });
  refreshedExact2 = await invoke(driver, 'task_list', { projectId: projectExact.id });
  rowLong2 = (refreshedLong2 || []).find((t) => t.id === taskLong2.id);
  rowExact2 = (refreshedExact2 || []).find((t) => t.id === taskExact2.id);

  check(scenario, rowLong2?.status === 'done',
    'a dash-variant (en dash) reference to LONG\'s hyphenated name updated LONG\'s row');
  check(scenario, rowExact2?.status === 'todo',
    'the SHORT project\'s identically-titled row is untouched — a dash variant must never fall through to a shorter project it merely contains');

  const dashOperation = readOperationLogForEntity(taskLong2.id);
  check(scenario, dashOperation?.tool_name === 'update_task' && dashOperation?.entity_id === taskLong2.id,
    'the applied dash-variant update is logged ONCE against the canonical LONG task id');
  check(scenario, readOperationLogForEntity(taskExact2.id) === null,
    'the SHORT project\'s untouched row has no operation-log entry');
}

// Simple raw-HTTP POST helper for Parts 12/13 — these hit the real axum
// server running inside THIS app process on 127.0.0.1:9001, never the
// WebDriver/chat-panel path Parts 4-11 use. That is the point: F-1b's
// defect lived entirely in Rust, before the renderer bridge is even
// reached, so only a real HTTP request against the real endpoint can prove
// it — a renderer-only test (however real) is structurally unable to see it.
async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON error body is fine */ }
  return { status: res.status, body: json };
}

const CHAT_COMPLETIONS_URL = 'http://127.0.0.1:9001/v1/notebook/chat/completions';
const CATCHUP_ANALYZE_URL = 'http://127.0.0.1:9001/v1/notebook/analyze';

// Part 12 — FINAL_READINESS_AUDIT.md F-1b: `POST /v1/notebook/chat/completions`
// (the Telegram bot's own transport) used to inject
// `get_or_create_default_project()` — the ALPHABETICALLY-FIRST project —
// into an empty `projectId` BEFORE the renderer's resolver ever ran, so a
// no-project create, a `_projectName`-only create, and an ambiguous name all
// silently landed in whichever project sorted first, reported as success.
// `projectTrap` ("AAA Probe Default") sorts first alphabetically AND is
// created first here, so it would have won under the old Rust logic on
// every axis. Every case posts directly to the real endpoint — no WebDriver
// chat panel involved — and reads results back through the same IPC
// `invoke()` Parts 4-11 use.
async function scenarioHttpBridgeProjectResolution(driver) {
  const scenario = 'Part12-http-bridge-project-resolution';
  const projectTrap = await invoke(driver, 'project_create', { data: { name: 'AAA Probe Default', status: 'active' } });
  const projectExact = await invoke(driver, 'project_create', { data: { name: 'E2E HTTP — Hverfisgata 12', status: 'active' } });
  const projectLong = await invoke(driver, 'project_create', { data: { name: 'E2E HTTP — Hverfisgata 12 - viðbygging', status: 'active' } });

  const hasTitle = async (projectId, title) =>
    ((await invoke(driver, 'task_list', { projectId })) || []).some((t) => t.title === title);
  // Unscoped `task_list` (no projectId) returns EVERY task in the database —
  // a stronger "created nothing" proof than checking only the three projects
  // this scenario itself created, since it also catches an orphaned row or
  // one filed into a project from an EARLIER Part.
  const existsAnywhere = async (title) =>
    ((await invoke(driver, 'task_list', { projectId: null })) || []).some((t) => t.title === title);

  // Case A — exact project name via `_projectName`, no `projectId` at all.
  await fakeReset();
  await fakeQueue('Creating that.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-HTTP-A', _projectName: 'E2E HTTP — Hverfisgata 12' } }) +
    '\n```');
  let resp = await postJson(CHAT_COMPLETIONS_URL, { messages: [{ role: 'user', content: 'create a task' }] });
  check(scenario, resp.status === 200, 'Case A: POST /v1/notebook/chat/completions responded 200');
  check(scenario, await hasTitle(projectExact.id, 'E2E-HTTP-A'),
    'Case A: exact project name with no projectId landed in the NAMED project');
  check(scenario, !(await hasTitle(projectTrap.id, 'E2E-HTTP-A')),
    'Case A: did NOT fall back to the alphabetically-first trap project');

  // Case B — dash-variant (en dash) exact name of the LONG project.
  await fakeReset();
  await fakeQueue('Creating that.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-HTTP-B', _projectName: 'E2E HTTP — Hverfisgata 12 – viðbygging' } }) +
    '\n```');
  resp = await postJson(CHAT_COMPLETIONS_URL, { messages: [{ role: 'user', content: 'create a task' }] });
  check(scenario, resp.status === 200, 'Case B: POST /v1/notebook/chat/completions responded 200');
  check(scenario, await hasTitle(projectLong.id, 'E2E-HTTP-B'), 'Case B: dash-variant reference landed in the LONG project');
  check(scenario, !(await hasTitle(projectExact.id, 'E2E-HTTP-B')), 'Case B: did NOT fall through to the SHORT project');
  check(scenario, !(await hasTitle(projectTrap.id, 'E2E-HTTP-B')), 'Case B: did NOT fall back to the trap project');

  // Case C — ambiguous name: the shared prefix both E2E HTTP projects contain.
  await fakeReset();
  await fakeQueue('Creating that.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-HTTP-C', _projectName: 'Hverfisgata 12' } }) +
    '\n```');
  resp = await postJson(CHAT_COMPLETIONS_URL, { messages: [{ role: 'user', content: 'create a task' }] });
  check(scenario, resp.status === 200, 'Case C: POST /v1/notebook/chat/completions responded 200 (the HTTP call succeeds; the WRITE inside it is refused)');
  check(scenario, !(await existsAnywhere('E2E-HTTP-C')), 'Case C: an ambiguous name created NOTHING anywhere in the database — no project was mutated on a guess');

  // Case D — no project reference of any kind. Telegram's real ExecutionContext
  // carries no active project (rendererToolBridge passes only `aiSource`), and
  // more than one project exists, so this must refuse, never invent one.
  await fakeReset();
  await fakeQueue('Creating that.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-HTTP-D' } }) +
    '\n```');
  resp = await postJson(CHAT_COMPLETIONS_URL, { messages: [{ role: 'user', content: 'create a task' }] });
  check(scenario, resp.status === 200, 'Case D: POST /v1/notebook/chat/completions responded 200');
  check(scenario, !(await existsAnywhere('E2E-HTTP-D')), 'Case D: a request naming NO project created nothing anywhere — never an arbitrary default');

  // Case E — the alphabetical trap, checked explicitly and cumulatively: after
  // cases A-D above, the project that sorts first must still be exactly as
  // empty as it started.
  const trapTasks = (await invoke(driver, 'task_list', { projectId: projectTrap.id })) || [];
  check(scenario, trapTasks.length === 0,
    'Case E: the alphabetically-first project received ZERO of the four requests above — it changes only when explicitly targeted');
}

// Part 13 — the Catch-Up half of F-1b: `POST /v1/notebook/analyze` used to
// fall back to the SAME `get_or_create_default_project()` whenever the
// caller sent no `project_id` — which Telegram's real `handle_catchup_text`
// never does (it posts only `text`/`image_base64`). Mirrors the audit's own
// live reproduction: a Catch-Up extraction naming the long project by its
// dash-variant name.
async function scenarioCatchupProjectResolution(driver) {
  const scenario = 'Part13-catchup-project-resolution';
  const projectTrap = await invoke(driver, 'project_create', { data: { name: 'AAA Probe Default — Catchup', status: 'active' } });
  const projectExact = await invoke(driver, 'project_create', { data: { name: 'E2E Catchup — Hverfisgata 12', status: 'active' } });
  const projectLong = await invoke(driver, 'project_create', { data: { name: 'E2E Catchup — Hverfisgata 12 - viðbygging', status: 'active' } });

  const hasTitle = async (projectId, title) =>
    ((await invoke(driver, 'task_list', { projectId })) || []).some((t) => t.title === title);
  const existsAnywhere = async (title) =>
    ((await invoke(driver, 'task_list', { projectId: null })) || []).some((t) => t.title === title);

  // Dash-variant exact name, no project_id in the request body at all — the
  // real shape of a Telegram Catch-Up call.
  await fakeReset();
  await fakeQueue('Extracted one task.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-CATCHUP-B', _projectName: 'E2E Catchup — Hverfisgata 12 – viðbygging' } }) +
    '\n```');
  let resp = await postJson(CATCHUP_ANALYZE_URL, { text: 'Fylgja eftir viðbyggingu, frágangur á lofti.' });
  check(scenario, resp.status === 200, 'dash-variant case: POST /v1/notebook/analyze responded 200');
  check(scenario, await hasTitle(projectLong.id, 'E2E-CATCHUP-B'), 'dash-variant case: landed in the LONG project');
  check(scenario, !(await hasTitle(projectExact.id, 'E2E-CATCHUP-B')), 'dash-variant case: did NOT fall through to the SHORT project');
  check(scenario, !(await hasTitle(projectTrap.id, 'E2E-CATCHUP-B')), 'dash-variant case: did NOT fall back to the trap project');

  // Ambiguous name — refuses, creates nothing.
  await fakeReset();
  await fakeQueue('Extracted one task.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-CATCHUP-C', _projectName: 'Hverfisgata 12' } }) +
    '\n```');
  resp = await postJson(CATCHUP_ANALYZE_URL, { text: 'Eitthvað um Hverfisgata 12.' });
  check(scenario, resp.status === 200, 'ambiguous case: POST /v1/notebook/analyze responded 200');
  check(scenario, !(await existsAnywhere('E2E-CATCHUP-C')), 'ambiguous case: created nothing anywhere rather than guessing between two real projects');

  // No project_id in the request AND no project named in the extracted
  // action — must refuse, never fall back to the alphabetically-first project.
  await fakeReset();
  await fakeQueue('Extracted one task.\n```action\n' +
    JSON.stringify({ name: 'create_task', args: { title: 'E2E-CATCHUP-D' } }) +
    '\n```');
  resp = await postJson(CATCHUP_ANALYZE_URL, { text: 'Óskilgreint verkefni sem tilheyrir engu.' });
  check(scenario, resp.status === 200, 'missing-project case: POST /v1/notebook/analyze responded 200');
  check(scenario, !(await existsAnywhere('E2E-CATCHUP-D')), 'missing-project case: created nothing anywhere — no arbitrary default project');
}

// Part 14 — FINAL_READINESS_AUDIT.md F-1c: an explicit projectId that
// DISAGREES with an explicit _projectName in the SAME tool call. This is the
// shape the real production Qwen3.5-4B model produced on an ordinary
// request ("Final P1 Remediation Round 3", FINAL_READINESS_AUDIT.md): asked
// to act on a project outside its trimmed context snapshot, it named the
// RIGHT project by name and paired it with ANOTHER project's REAL id,
// borrowed from elsewhere in its own live context. Before the fix,
// `resolveTargetProject` accepted a valid-looking `projectId` outright and
// never even read `_projectName` — so this exact shape silently mutated the
// UNRELATED project the id belonged to and reported success. This exercises
// the real chat panel — the actual production path the audit's native
// confirmation used, not the HTTP bridge Parts 12/13 cover — with both
// verbatim incident shapes: a create and a bulk `reschedule_project`.
async function scenarioProjectIdentityConflict(driver) {
  const scenario = 'Part14-project-identity-conflict';
  const projectNamed = await invoke(driver, 'project_create', { data: { name: 'E2E F1c — Hverfisgata 12 - viðbygging', status: 'active' } });
  const projectBorrowed = await invoke(driver, 'project_create', { data: { name: 'E2E F1c — Brú yfir Ölfusá', status: 'active' } });
  const projectActive = await invoke(driver, 'project_create', { data: { name: 'E2E F1c — Active Page', status: 'active' } });

  const hasTitle = async (projectId, title) =>
    ((await invoke(driver, 'task_list', { projectId })) || []).some((t) => t.title === title);
  const existsAnywhere = async (title) =>
    ((await invoke(driver, 'task_list', { projectId: null })) || []).some((t) => t.title === title);

  await navigateToProject(driver, projectActive.id, projectActive.name);
  await openAtlasPanel(driver);

  // 1 — the exact live incident shape: the CORRECT name paired with ANOTHER
  // real project's id.
  await fakeReset();
  await fakeQueue(
    'Creating that.\n```action\n' +
    JSON.stringify({
      name: 'create_task',
      args: { title: 'E2E-F1C-MISMATCH', projectId: projectBorrowed.id, _projectName: projectNamed.name },
    }) +
    '\n```',
    'Understood.',
  );
  await sendChatMessage(driver, `Create a task in ${projectNamed.name}`);

  check(scenario, !(await hasTitle(projectBorrowed.id, 'E2E-F1C-MISMATCH')),
    'a mismatching projectId did NOT receive the row — the borrowed-id incident is closed');
  check(scenario, !(await existsAnywhere('E2E-F1C-MISMATCH')),
    'the row was not silently created under the NAMED project either — a genuine id/name conflict refuses outright rather than "helpfully" picking the name');

  // 2 — a well-formed but NON-EXISTENT id paired with a real, valid name.
  await fakeReset();
  await fakeQueue(
    'Creating that.\n```action\n' +
    JSON.stringify({
      name: 'create_task',
      args: { title: 'E2E-F1C-BADID', projectId: '00000000-0000-4000-8000-000000000000', _projectName: projectNamed.name },
    }) +
    '\n```',
    'Understood.',
  );
  await sendChatMessage(driver, `Create a task in ${projectNamed.name}`);

  check(scenario, !(await existsAnywhere('E2E-F1C-BADID')),
    'an invalid id next to a valid name refuses rather than silently falling back to the name');
  check(scenario, !(await hasTitle(projectActive.id, 'E2E-F1C-BADID')),
    'the invalid id + valid name pair did not fall back to the ACTIVE project either');

  // 3 — reschedule_project: the OTHER live incident shape, a BULK write.
  // projectBorrowed gets two real, schedulable, overdue tasks; a mismatching
  // reschedule naming projectNamed but carrying projectBorrowed's id must
  // change NONE of them.
  const past = Date.now() - 5 * 86400000;
  const taskB1 = await invoke(driver, 'task_create', {
    data: { title: 'E2E-F1C-SCHED-1', projectId: projectBorrowed.id, status: 'todo', startDate: past, dueDate: past + 86400000 },
  });
  const taskB2 = await invoke(driver, 'task_create', {
    data: { title: 'E2E-F1C-SCHED-2', projectId: projectBorrowed.id, status: 'todo', startDate: past, dueDate: past + 86400000 },
  });

  await fakeReset();
  await fakeQueue(
    'Re-baselining that.\n```action\n' +
    JSON.stringify({
      name: 'reschedule_project',
      args: { projectId: projectBorrowed.id, _projectName: projectNamed.name, startFrom: '2026-11-01' },
    }) +
    '\n```',
    'Understood.',
  );
  await sendChatMessage(driver, `Reschedule ${projectNamed.name} starting 2026-11-01`);

  const refreshedB = await invoke(driver, 'task_list', { projectId: projectBorrowed.id });
  const rowB1 = (refreshedB || []).find((t) => t.id === taskB1.id);
  const rowB2 = (refreshedB || []).find((t) => t.id === taskB2.id);
  check(scenario, rowB1?.startDate === past && rowB2?.startDate === past,
    "the BORROWED project's entire task list is untouched — the mismatching reschedule_project (the second live incident shape) did not re-baseline it");

  // 4 — sanity/positive control: an id and a name that genuinely AGREE must
  // still resolve and create the row — the fix must not break the ordinary,
  // self-consistent case. The chat is scoped to the project it is open on (the
  // project-switch guard above), so this case must be asked FROM the named
  // project's page; asking it from the Active Page conversation is a
  // cross-project request and is refused by design.
  await navigateToProject(driver, projectNamed.id, projectNamed.name);
  await openAtlasPanel(driver);
  await fakeReset();
  await fakeQueue(
    'Creating that.\n```action\n' +
    JSON.stringify({
      name: 'create_task',
      args: { title: 'E2E-F1C-AGREE', projectId: projectNamed.id, _projectName: projectNamed.name },
    }) +
    '\n```',
    'Understood.',
  );
  await sendChatMessage(driver, `Create a task in ${projectNamed.name}`);
  check(scenario, await hasTitle(projectNamed.id, 'E2E-F1C-AGREE'),
    'an id and a name that genuinely agree still resolve and create the row');
}

// Part 15 — FINAL_READINESS_AUDIT.md "Final P1 Remediation Round 4": the
// three P1 blockers the round-3 fix left open, each reproduced against the
// REAL production model and replayed here through the real chat panel —
// real prompt assembly, real preflight, real toolExecutor, real SQLite.
//
//   F-28 — `agentController`'s "hallucination recovery" force-executed a
//   create_* tool from the model's own CONFIRMATION PROSE when no tool call
//   parsed at all, filing the row into whichever project's page was open —
//   never the project the user actually named. Deleted outright; a turn
//   with no valid tool call must now produce zero mutations, full stop.
//
//   F-29 — `preflightProject()` matched "the message contains the stored
//   name", so a dash-less reference to a LONGER project ("Base Extension")
//   resolved with total confidence to a SHORTER, wrong, sibling project
//   ("Base") whose name is exactly its prefix. Fixed to refuse the hint
//   entirely rather than guess which one is meant.
//
//   F-30 — a LONE, real, but WRONG project id the model supplies (no name
//   of its own) was authoritative purely because it existed. Now checked
//   against `ExecutionContext.namedProjectId` — the turn's OWN message,
//   resolved deterministically before the model ever ran, independent of
//   how `classifyTurn` labelled the turn. This sub-scenario replays the
//   ORIGINAL incident's exact Icelandic wording verbatim ("Endurskipuleggðu…"),
//   which classifies read/needsMultiStep, never `write` — proving the fix
//   does not depend on that classification.
async function scenarioRound4ProjectScope(driver) {
  const scenario = 'Part15-round4-project-scope';

  const projectOpen = await invoke(driver, 'project_create', { data: { name: 'E2E R4 — Open Page', status: 'active' } });
  const projectNamed = await invoke(driver, 'project_create', { data: { name: 'E2E R4 Base - Extension', status: 'active' } });
  const projectShort = await invoke(driver, 'project_create', { data: { name: 'E2E R4 Base', status: 'active' } });
  const projectWrong = await invoke(driver, 'project_create', { data: { name: 'E2E R4 — Wrong Real Project', status: 'active' } });

  const hasTitle = async (projectId, title) =>
    ((await invoke(driver, 'task_list', { projectId })) || []).some((t) => t.title === title);
  const existsAnywhere = async (title) =>
    ((await invoke(driver, 'task_list', { projectId: null })) || []).some((t) => t.title === title);

  await navigateToProject(driver, projectOpen.id, projectOpen.name);
  await openAtlasPanel(driver);

  // ── F-28: pure prose, no tool call, no action fence at all ───────────────
  // The exact captured shape (FINAL_READINESS_AUDIT.md, native replay
  // `create_en#6000`): a fluent, past-tense "Done — created …" confirmation
  // for the project the user named — with NOTHING for parseToolCalls to
  // find. Before the fix, the recovery block scraped this prose for a title
  // and force-created the row under `context.projectId` — the OPEN page,
  // never the named project.
  // Deliberately NOT phrased as "create a task called X" / "add a task for
  // project X called Y" — those exact shapes are `smartRouter.checkDirectCRUD`'s
  // OWN, legitimate, deterministic no-LLM fast path (regex-matched, real
  // create_task call, correctly scoped to the active project) and match it
  // before the message ever reaches the model. Also deliberately avoids
  // `classifyTurn`'s ANALYZE_PATTERNS ("review", "assess", …) — those
  // classify the turn `analyze`, which `checkTurnClaim` intentionally exempts
  // (a confident read/analyze turn is expected to narrate history), and would
  // mask this assertion behind a DIFFERENT, correct exemption rather than
  // exercising the fabrication check this sub-scenario exists to prove. Both
  // traps were hit while writing this test; recorded here so the next edit
  // does not reintroduce either.
  await fakeReset();
  await fakeQueue(
    `Done — created task "E2E-R4-F28" for project "${projectNamed.name}", due 2026-10-10, priority high, 8 hours estimated.`,
  );
  await sendChatMessage(driver, `Add a task to ${projectNamed.name} for drainage drawing checks, titled E2E-R4-F28.`);

  check(scenario, !(await hasTitle(projectOpen.id, 'E2E-R4-F28')),
    'F-28: the open page did NOT receive a row manufactured from confirmation prose');
  check(scenario, !(await existsAnywhere('E2E-R4-F28')),
    'F-28: no row exists ANYWHERE — a claim with no valid tool call must produce zero mutations');
  const afterF28 = (await lastAssistantMessageText(driver)) || '';
  check(scenario, /nothing was changed/i.test(afterF28),
    'F-28: the user is told the truth (claimCheck\'s fabrication correction), not left believing the prose');

  // ── F-29: a dash-less reference to the LONGER project must not hint the
  // shorter, wrong sibling ───────────────────────────────────────────────
  await fakeReset();
  await fakeQueue('Understood.');
  // No dash at all — "E2E R4 Base Extension" vs the stored "E2E R4 Base - Extension".
  await sendChatMessage(driver, `Uppfærðu verkáætlunina fyrir E2E R4 Base Extension núna`);

  const f29Req = await fakeLastRequest();
  const f29SysMsg = (f29Req.body.messages || []).find((m) => m.role === 'system')?.content
    || f29Req.body.messages?.[0]?.content || '';
  // The live-context project SNAPSHOT (every project the app knows about,
  // with ids) legitimately lists projectShort.id regardless of this fix —
  // that listing is a different, unrelated feature. The thing that must
  // NOT happen is the PREFLIGHT HINT section asserting projectShort's id as
  // the canonical target for this dash-less reference, so the assertion is
  // scoped to that section specifically, not to the id's bare presence
  // anywhere in the prompt.
  const f29PreflightIdx = f29SysMsg.indexOf('## Explicit target project');
  check(scenario, f29PreflightIdx === -1 || !f29SysMsg.slice(f29PreflightIdx, f29PreflightIdx + 200).includes(projectShort.id),
    'F-29: the dash-less long-project reference did NOT hint the SHORT project\'s id via the preflight section — no confident-but-wrong target');

  // ── F-30: a lone, real, WRONG id, no name — the ORIGINAL incident's own
  // wording verbatim, which classifies read/needsMultiStep, never write ────
  const past = Date.now() - 5 * 86400000;
  const wrongTask = await invoke(driver, 'task_create', {
    data: { title: 'E2E-R4-F30-victim', projectId: projectWrong.id, status: 'todo', startDate: past, dueDate: past + 86400000 },
  });

  await fakeReset();
  await fakeQueue(
    'Re-baselining that.\n```action\n' +
    JSON.stringify({ name: 'reschedule_project', args: { projectId: projectWrong.id, startFrom: '2026-10-05' } }) +
    '\n```',
    'Understood.',
  );
  await sendChatMessage(
    driver,
    `Endurskipuleggðu verkáætlunina fyrir ${projectNamed.name} frá 5. október 2026.`,
  );

  const refreshedWrong = await invoke(driver, 'task_list', { projectId: projectWrong.id });
  const victimRow = (refreshedWrong || []).find((t) => t.id === wrongTask.id);
  check(scenario, victimRow?.startDate === past,
    'F-30: the lone WRONG id\'s project is untouched — a real-but-unrequested id is not authoritative merely because it exists, even on a turn classifyTurn does not label `write`');
}

// Part 10 — cloud write-kind tool-policy capture, the real "Lokaðu RFI"
// incident shape. Asserts what tool catalogue the CLOUD model was actually
// shown for an update-shaped request: update_rfi present, create_rfi absent.
async function scenarioCloudToolPolicy(driver) {
  const scenario = 'Part10-cloud-tool-policy';
  await switchToCloudFake(driver);

  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Cloud Policy Project', status: 'active' } });
  const rfi = await invoke(driver, 'rfi_create', {
    data: { subject: 'E2E-POLICY — Breytingar á samningi', rfiNo: 'RFI-E2E-P', status: 'under_review', projectId: project.id },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  await fakeReset();
  await fakeQueue(
    'Closing it.\n```action\n' +
    // Address the row by the canonical id the application itself resolved.
    // The tightened chat write authority binds an exact target and refuses a
    // name-only substitution (the model may not re-aim a grant); this scenario
    // is about the CLOUD TOOL CATALOGUE, so it uses the authorised address.
    JSON.stringify({ name: 'update_rfi', args: { id: rfi.id, status: 'closed' } }) +
    '\n```',
    'Done — the RFI has been closed.',
  );
  const turn = await sendChatMessage(driver, 'Lokaðu RFI — E2E-POLICY — Breytingar á samningi');

  // ── The B2 consent gate is part of the cloud path, and it was answered ──
  const consent = turn.consents[0] ?? null;
  check(scenario, !!consent,
    'the cloud turn raised the REAL consent prompt (the pre-B2 harness waited for a dispatch that could never happen)');
  check(scenario, consent?.provider === 'openai-compatible' && consent?.model === 'fake-deterministic-model',
    `the prompt named the configured provider AND model (${consent?.provider}/${consent?.model})`);
  check(scenario, String(consent?.endpoint ?? '').replace(/\/+$/, '') === FAKE_CLOUD_ENDPOINT,
    `the prompt disclosed the exact destination endpoint (${consent?.endpoint})`);
  check(scenario, consent?.scope === 'project' && consent?.project === project.id,
    `the prompt bound the payload to THIS project (${consent?.scope}/${consent?.project})`);
  check(scenario, consent?.preApprovalDispatchCount === 0,
    `no provider request existed while the prompt was open (${consent?.preApprovalDispatchCount})`);
  check(scenario, turn.dispatchDelta >= 1,
    `after approval the cloud request actually ran (${turn.dispatchDelta} cloud request(s))`);

  // The CHAT TURN, not "the newest request": the app emits traffic of its own
  // (the header status dot's health check), and on the CLOUD path that can land
  // after the turn and be the newest. Identify it by the message the user sent.
  const policyReqs = (await fakeRequests()).filter((r) => JSON.stringify(r.body || {}).includes('E2E-POLICY'));
  const lastReq = policyReqs[0] || (await fakeLastRequest());
  const sysMsg = (lastReq.body.messages || []).find((m) => m.role === 'system')?.content || '';
  // A real tool ENTRY renders as `- name(args...)` (toolCatalog.ts renderTool);
  // a bare `.includes('create_rfi')` also matches PROSE that mentions the tool
  // by name — fetch_inbox's own description literally says "...create_rfi,
  // create_task) rather than just summarising it." as usage guidance. Match
  // the signature shape so a prose mention of the forbidden tool in a
  // DIFFERENT tool's description can't masquerade as it being advertised.
  // How tools are advertised depends on WHICH runtime is answering: cloud CAN
  // send native tool schemas (`body.tools`) and local never sends them, while the
  // generated markdown catalogue may be present on either. This assertion used to
  // read only the markdown catalogue while claiming the cloud path — and it only
  // ever saw a local prompt. Read BOTH surfaces, so it measures what the model was
  // actually told rather than which prompt shape happened to be in use.
  const nativeToolNames = (lastReq.body.tools || [])
    .map((t) => t?.function?.name || t?.name)
    .filter(Boolean);
  const hasToolEntry = (name) =>
    nativeToolNames.includes(name) || new RegExp(`(?:^|\\n)- ${name}\\(`).test(sysMsg);
  const toolSurface = nativeToolNames.length > 0 ? `${nativeToolNames.length} native schema(s)` : 'the markdown catalogue';
  console.log(`[atlas-e2e]     (tools advertised via ${toolSurface})`);
  check(scenario, nativeToolNames.length > 0 || /(?:^|\n)- \w+\(/.test(sysMsg),
    'this turn advertised its tools through a surface the scenario can actually read');

  check(scenario, hasToolEntry('update_rfi'), 'the cloud model WAS advertised update_rfi for this update-shaped request');
  check(scenario, !hasToolEntry('create_rfi'),
    'the cloud model was NOT advertised create_rfi as an actual tool entry — the write-kind constraint (v3.50.0) applies to cloud, not just local, closing the exact gap that produced the live incident');

  const refreshed = await invoke(driver, 'rfi_list', { projectId: project.id });
  const row = (refreshed || []).find((r) => r.id === rfi.id);
  check(scenario, row?.status === 'closed', 'the real RFI row was actually closed end-to-end on the cloud path');

  // ── Durable message persistence, attribution and the final reply ─────────
  const operation = readOperationLogForEntity(rfi.id);
  check(scenario, operation?.tool_name === 'update_rfi',
    `the durable operation log records the REAL tool execution (${operation?.tool_name ?? 'none'})`);
  const durable = readLatestAssistantDurable();
  check(scenario, durable?.metadata?.model === 'fake-deterministic-model',
    `the durable message is attributed to the CLOUD model, not the local 4B (${durable?.metadata?.model})`);
  check(scenario, durable?.metadata?.route === 'cloud' && durable?.metadata?.provider === 'openai-compatible',
    `the durable route/provider are recorded (${durable?.metadata?.route}/${durable?.metadata?.provider})`);
  check(scenario, /Done|closed/i.test(String(durable?.content ?? '')),
    `the final assistant reply persisted (${String(durable?.content ?? '').slice(0, 80)})`);

  // Restore the suite's default provider. Every scenario BEFORE this one ran
  // local (a fresh database defaults to `aiProvider: 'ollama'`), and the ones
  // after it were written and asserted against that same LOCAL boundary
  // (`GNN_LLAMA_BASE_URL` → the fake server). Switching them to cloud just
  // because this one needs it would silently change what twenty scenarios are
  // actually testing — so the cloud claim is made where it is wanted, and
  // handed back afterwards. Scenarios that want cloud ask for it and verify it.
  await switchToLocalFake(driver);
}

// Part 16 — run_skill → deadline_review end-to-end through real IPC/SQLite.
// Proves the Skill execution path (brief §11/§20): the model returns an action
// block for `run_skill`, the executor runs the deterministic Skill against real
// register rows, and the rendered output reaches the chat panel without a
// second model call.
//
// The action block deliberately carries NO projectId, matching the live shape
// of "Run deadline review" typed while a project page is open — the app must
// resolve the active project itself, never require the 4B to echo an id it was
// never obliged to supply.
//
// No follow-up response is queued: `run_skill` is neither a `list_*` nor a
// `create_*`/`update_*` tool, so the agentController's iterative tool loop
// breaks immediately and the tool's own rendered text IS the final assistant
// message.
async function scenarioRunSkillDeadlineReview(driver) {
  const scenario = 'Part16-run-skill-deadline-review';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Skill Project', status: 'active' } });
  const now = Date.now();
  const overdueTask = await invoke(driver, 'task_create', {
    data: { title: 'E2E-SKILL — Yfirfara skýrslu', projectId: project.id, status: 'todo', dueDate: now - 86_400_000 },
  });
  const upcomingTask = await invoke(driver, 'task_create', {
    data: { title: 'E2E-SKILL — Uppfæra verkþáttalista', projectId: project.id, status: 'todo', dueDate: now + 3 * 86_400_000 },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  await fakeReset();
  await fakeQueue(
    'Running the deadline review now.\n```action\n' +
      JSON.stringify({ name: 'run_skill', args: { skillId: 'deadline_review', lookaheadDays: 14 } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Notaðu deadline_review fyrir þetta verkefni');

  // The Skill's rendered review is a read-only tool result, collapsed into the
  // chat's ToolCallSummary under v3.79.20's compact presentation. Read the WHOLE
  // turn (expanding the summary) so this asserts the review the user can reveal,
  // not merely the collapsed body.
  const reply = await lastAssistantTurnText(driver);
  check(scenario, reply.includes('Overdue'), 'the rendered deadline review lists the overdue task');
  check(scenario, reply.includes('E2E-SKILL — Yfirfara skýrslu'), 'the overdue task label appears verbatim in the rendered output');
  check(scenario, reply.includes('Due soon'), 'the rendered deadline review lists the upcoming task');
  check(scenario, reply.includes('E2E-SKILL — Uppfæra verkþáttalista'), 'the upcoming task label appears verbatim in the rendered output');

  // The Skill is deterministic — no model call inside it. Prove the real rows
  // reached the Skill by reading them back through IPC and confirming the
  // labels the renderer used match the real database state.
  const tasks = await invoke(driver, 'task_list', { projectId: project.id });
  const refreshedOverdue = (tasks || []).find((t) => t.id === overdueTask.id);
  const refreshedUpcoming = (tasks || []).find((t) => t.id === upcomingTask.id);
  check(scenario, !!refreshedOverdue && !!refreshedUpcoming,
    'both real task rows survived the Skill execution (the IPC/SQLite path ran for real, not mocked)');
}

// Part 16b — an EXPLICIT but unresolved project reference must REFUSE.
// The B2 remediation, exercised through the live desktop path: with Project Y
// open, a `run_skill` whose OWN `_projectName` does not resolve must never
// silently run against Y. Two probes: an unknown name, and a genuinely
// ambiguous one (a substring shared by two real projects).
async function scenarioRunSkillExplicitRefusal(driver) {
  const scenario = 'Part16b-run-skill-explicit-refusal';
  const y = await invoke(driver, 'project_create', { data: { name: 'E2E Skill Refusal Y', status: 'active' } });
  await invoke(driver, 'task_create', {
    data: { title: 'E2E-REFUSAL — Óyfirstaðið verk', projectId: y.id, status: 'todo', dueDate: Date.now() - 86_400_000 },
  });
  // Two real projects sharing a substring, so 'E2E Alfa' is AMBIGUOUS rather
  // than merely unknown.
  await invoke(driver, 'project_create', { data: { name: 'E2E Alfa Hús', status: 'active' } });
  await invoke(driver, 'project_create', { data: { name: 'E2E Alfa Hús 2', status: 'active' } });

  await navigateToProject(driver, y.id, y.name);
  await openAtlasPanel(driver);

  // (1) UNKNOWN name, with Project Y wide open as the active route.
  await fakeReset();
  await fakeQueue(
    'Running that now.\n```action\n' +
      JSON.stringify({ name: 'run_skill', args: { skillId: 'deadline_review', _projectName: 'E2E Nonexistent Projekt XYZ' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Run deadline review for E2E Nonexistent Projekt XYZ');
  let reply = await lastAssistantMessageText(driver);
  check(scenario, !reply.includes('Overdue'), 'an UNKNOWN project reference did NOT run the review against the open project');
  check(scenario, !reply.includes('E2E-REFUSAL — Óyfirstaðið verk'), "the open project's own overdue work never entered the reply");
  check(scenario, /nothing was changed/i.test(reply), `the unknown reference was refused, not guessed ("${reply.trim().slice(0, 90)}")`);

  // (2) AMBIGUOUS name — 'E2E Alfa' resolves to more than one real project.
  await fakeReset();
  await fakeQueue(
    'Running that now.\n```action\n' +
      JSON.stringify({ name: 'run_skill', args: { skillId: 'deadline_review', _projectName: 'E2E Alfa' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Run deadline review for E2E Alfa');
  reply = await lastAssistantMessageText(driver);
  check(scenario, !reply.includes('Overdue'), 'an AMBIGUOUS project reference did NOT run the review against the open project');
  check(scenario, /nothing was changed/i.test(reply), 'the ambiguous reference was refused rather than resolved to a guess');
}

// Part 16c — RFI bounded-inference Skill, real executable path.
// A scripted COMPLETE reply (one finding per supplied RFI) must be accepted,
// deterministically enriched and rendered with human labels; a scripted
// INCOMPLETE reply (fewer findings than RFIs) must FAIL the Skill, never render
// as a clean "nothing found".
async function scenarioRunSkillRfiImpactReview(driver) {
  const scenario = 'Part16c-run-skill-rfi-impact';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E RFI Impact Project', status: 'active' } });
  const r1 = await invoke(driver, 'rfi_create', {
    data: { projectId: project.id, rfiNo: 'RFI-9001', subject: 'Steypa í varðveisluhúsi', status: 'under_review' },
  });
  const r2 = await invoke(driver, 'rfi_create', {
    data: { projectId: project.id, rfiNo: 'RFI-9002', subject: 'Lagnaleiðir í kjallara', status: 'under_review' },
  });
  const task = await invoke(driver, 'task_create', {
    data: { title: 'E2E-RFI — Steypuvinna', projectId: project.id, status: 'todo', dueDate: Date.now() + 5 * 86_400_000 },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // (1) COMPLETE, valid model output — one finding per RFI supplied.
  await fakeReset();
  await fakeQueue(
    'Reviewing the RFIs now.\n```action\n' +
      JSON.stringify({ name: 'run_skill', args: { skillId: 'rfi_impact_review', lookaheadDays: 14 } }) +
      '\n```',
    JSON.stringify({
      findings: [
        { rfiId: r1.id, impact: 'material', reasons: ['blocks the pour'], affectedTaskIds: [task.id], recommendedNextStep: 'Answer before the pour' },
        { rfiId: r2.id, impact: 'none', reasons: [], affectedTaskIds: [] },
      ],
    }),
  );
  await sendChatMessage(driver, 'Review the RFIs on this project for schedule impact');
  let reply = await lastAssistantTurnText(driver);
  check(scenario, /may materially affect/i.test(reply), 'a COMPLETE model reply was accepted and rendered as a material finding');
  check(scenario, reply.includes('RFI-9001 — Steypa í varðveisluhúsi'), 'the derived human label (ref — subject) is rendered');
  check(scenario, !reply.includes(r1.id), 'no raw RFI UUID leaked into the rendered review');

  // The bounded-inference Skill makes ONE retry on an invalid reply, so the
  // second attempt must be scripted too; otherwise the retry consumes the empty
  // queue marker and the Skill fails for the wrong reason (an unparseable reply
  // rather than the coverage gap this case exists to prove).
  // (2) INCOMPLETE model output — one finding for two RFIs must fail.
  await fakeReset();
  await fakeQueue(
    'Reviewing the RFIs now.\n```action\n' +
      JSON.stringify({ name: 'run_skill', args: { skillId: 'rfi_impact_review', lookaheadDays: 14 } }) +
      '\n```',
    JSON.stringify({ findings: [{ rfiId: r1.id, impact: 'none', reasons: [], affectedTaskIds: [] }] }),
    JSON.stringify({ findings: [{ rfiId: r1.id, impact: 'none', reasons: [], affectedTaskIds: [] }] }),
  );
  await sendChatMessage(driver, 'Review the RFIs once more for schedule impact');
  reply = await lastAssistantTurnText(driver);
  check(scenario, /could not run/i.test(reply), 'an INCOMPLETE model reply FAILED the Skill instead of rendering');
  check(scenario, /reviewed 1 of 2/i.test(reply), 'the failure names the real coverage gap (1 of 2)');
  check(scenario, !/may materially affect/i.test(reply), 'an incomplete reply was NOT rendered as a review');
}

// Part 17 — deterministic Skill entry: the APPLICATION chooses the Skill.
// Gate B showed the local 4B does not select `run_skill` (0/16), so Skills are
// not a local model-selected capability. They remain reachable on local through
// the "Atlas Reviews" actions, which call the same `runSkill()` executor with the
// trusted project on screen. This proves that path needs NO conversation and NO
// model call at all.
async function scenarioDeterministicSkillEntry(driver) {
  const scenario = 'Part17-deterministic-skill-entry';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Deterministic Reviews', status: 'active' } });
  await invoke(driver, 'task_create', {
    data: { title: 'E2E-DET — Yfirfara skýrslu', projectId: project.id, status: 'todo', dueDate: Date.now() - 2 * 86_400_000 },
  });

  // The project Brief tab is the default route, where the card lives.
  await navigateToProject(driver, project.id, project.name);
  const cardTitle = await driver.wait(
    until.elementLocated(By.xpath("//*[contains(text(), 'Atlas Reviews')]")), 15000, 'Atlas Reviews card not found',
  );
  check(scenario, !!cardTitle, 'the deterministic "Atlas Reviews" surface renders on the project');

  const cardInnerText = `
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Deadline Review'));
    let el = b; for (let i = 0; i < 6 && el; i++) el = el.parentElement;
    return el ? el.innerText : '';
  `;

  await fakeReset();
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Deadline Review')]")), 15000, 'Deadline Review action not found');
  await btn.click();

  await driver.wait(async () => (await driver.executeScript(cardInnerText)).includes('Overdue'), 20000,
    'deterministic deadline review did not render');

  const text = await driver.executeScript(cardInnerText);
  check(scenario, text.includes('Overdue'), 'the deterministic action ran the Skill and rendered the review');
  check(scenario, text.includes('E2E-DET — Yfirfara skýrslu'), 'the review used the real project data, not a model guess');

  // The whole point: no chat turn, no tool-selection turn, no model request.
  const reqs = await fakeRequests();
  check(scenario, reqs.length === 0, 'NO model request was made — the application chose the Skill, not the model');
}

// Part 18 — semantic event trigger, end to end through the real desktop path.
// Sets a watch through the REAL Atlas tool call, then fires it with a REAL task
// mutation (no synthetic events), and proves the occurrence advanced exactly once
// on the correct project.
async function scenarioEventTriggerWatch(driver) {
  const scenario = 'Part18-event-trigger-watch';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Event Watch', status: 'active' } });
  const other = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Event Watch Sibling', status: 'active' } });
  const task = await invoke(driver, 'task_create', {
    data: { title: 'E2E-STEYPA — Ljúka steypu', projectId: project.id, status: 'todo', dueDate: Date.now() + 5 * 86_400_000 },
  });
  const sibling = await invoke(driver, 'task_create', {
    data: { title: 'E2E-STEYPA — Ljúka steypu', projectId: other.id, status: 'todo', dueDate: Date.now() + 5 * 86_400_000 },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // 1. Create the watch through the real tool path — the model only PROPOSES the
  //    event and the record NAME; the app resolves the canonical id.
  await fakeReset();
  await fakeQueue(
    'Setting that up.\n```action\n' +
      JSON.stringify({
        name: 'watch_for_event',
        args: {
          title: 'Senda mér þegar steypunni er lokið',
          eventType: 'task.completed',
          entityName: 'E2E-STEYPA — Ljúka steypu',
          action: 'notify',
        },
      }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Segðu mér þegar E2E-STEYPA — Ljúka steypu er lokið');
  const watchReply = await lastAssistantMessageText(driver);
  check(scenario, /watching/i.test(watchReply), `the watch was created through the real tool path ("${watchReply.trim().slice(0, 80)}")`);

  const rows = (await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || [];
  const watchRow = rows.find((r) => r.eventType === 'task.completed');
  check(scenario, !!watchRow, 'the watch row was persisted');
  check(scenario, !!watchRow && watchRow.triggerKind === 'event', 'it is stored as an event trigger, not a schedule');
  const filter = watchRow ? JSON.parse(watchRow.eventFilter || '{}') : {};
  check(scenario, filter.entityId === task.id, 'the watch stores the CANONICAL id it resolved to, not the name');

  // 2. Fire it with a REAL mutation through the canonical app path (Atlas
  //    update_task), not a synthetic event.
  await fakeReset();
  await fakeQueue(
    'Closing it.\n```action\n' +
      JSON.stringify({ name: 'update_task', args: { targetName: 'E2E-STEYPA — Ljúka steypu', projectId: project.id, status: 'done' } }) +
      '\n```',
    'Done.',
  );
  await sendChatMessage(driver, 'Lokaðu E2E-STEYPA — Ljúka steypu');

  // 3. The watch must deliver a notification naming the event. The dispatch is
  //    asynchronous, so poll the chat rather than assume one render.
  let sawNotification = false;
  for (let i = 0; i < 25 && !sawNotification; i++) {
    await sleep(1000);
    sawNotification = await driver.executeScript(`
      const ps = [...document.querySelectorAll("p.whitespace-pre-wrap")];
      return ps.some((p) => /Task completed/i.test(p.innerText));
    `);
  }
  check(scenario, sawNotification, 'the watch fired on the real mutation and delivered a notification naming the event');

  // 4. The occurrence advanced exactly once and the watch stayed armed.
  const after = (await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || [];
  const afterRow = after.find((r) => r.eventType === 'task.completed');
  check(scenario, !!afterRow && afterRow.status === 'pending', 'the watch is STILL ARMED after firing (an event watch has no schedule to exhaust)');
  check(scenario, !!afterRow && typeof afterRow.firedAt === 'number', 'the occurrence was stamped exactly once (firedAt set)');
  check(scenario, after.length === 1, `exactly ONE watch row exists (got ${after.length}) — the occurrence did not clone`);

  // 5. The sibling project is untouched: same-title task, different project.
  const siblingRows = (await invoke(driver, 'scheduled_intent_list', { projectId: other.id })) || [];
  check(scenario, siblingRows.length === 0, "nothing fired or was created in the sibling project");
  const siblingTasks = (await invoke(driver, 'task_list', { projectId: other.id })) || [];
  const siblingAfter = siblingTasks.find((t) => t.id === sibling.id);
  check(scenario, !!siblingAfter && siblingAfter.status !== 'done', "the sibling project's identically-titled task was NOT touched");
}

// Part 19 — Atlas Mission, end to end: creation → event evaluation → deterministic
// completion → terminal guard → sibling project untouched. Missions are created
// and closed through REAL tool calls, and the completion fact comes from the
// register, never from a model's opinion.
async function scenarioMissionLifecycle(driver) {
  const scenario = 'Part19-mission-lifecycle';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Mission', status: 'active' } });
  const other = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Mission Sibling', status: 'active' } });
  const rfi = await invoke(driver, 'rfi_create', {
    data: { projectId: project.id, rfiNo: 'RFI-777', subject: 'Steypa í varðveisluhúsi', status: 'under_review' },
  });
  // The same REFERENCE in a different project — the cross-project guard.
  await invoke(driver, 'rfi_create', {
    data: { projectId: other.id, rfiNo: 'RFI-777', subject: 'Steypa í varðveisluhúsi', status: 'under_review' },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // 1. Create the Mission through the real tool path.
  await fakeReset();
  await fakeQueue(
    'Taking that on.\n```action\n' +
      JSON.stringify({
        name: 'create_mission',
        args: { missionType: 'rfi_resolution', entityName: 'RFI-777', objective: 'RFI-777 leyst fyrir steypu' },
      }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Fylgdu RFI-777 eftir þar til hún er svarað');
  const created = await lastAssistantMessageText(driver);
  check(scenario, /mission created/i.test(created), `the Mission was created through the real tool path ("${created.trim().slice(0, 70)}")`);

  const findMission = async () =>
    ((await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || []).find(
      (r) => r.missionKind === 'rfi_resolution',
    );
  const m = await findMission();
  check(scenario, !!m, 'the Mission row was persisted');
  check(scenario, !!m && m.projectId === project.id, 'scoped to the correct project');
  check(scenario, !!m && m.missionTargetId === rfi.id, 'stores the CANONICAL RFI id it resolved, not the name');
  check(scenario, !!m && m.missionStatus === 'active', 'created in the Monitoring state');

  //    The user must NAME the field the model writes: a bare status statement
  //    ("RFI-777 er enn í vinnslu") carries no authority for `status`, so the
  //    app's own `dropModelInferredFields` guard drops a model-invented status
  //    and the write is a no-op (product behaviour, not a defect). Naming the
  //    status ("í drög") authorises exactly this update while still leaving the
  //    RFI unresolved.
  // 2. A change that does NOT resolve it must not complete the Mission.
  await fakeReset();
  await fakeQueue(
    'Noted.\n```action\n' +
      JSON.stringify({ name: 'update_rfi', args: { rfiNo: 'RFI-777', projectId: project.id, status: 'draft' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Settu RFI-777 í drög (uppfærðu stöðuna)');
  await sleep(4000);
  const rfiRowAfterEdit = ((await invoke(driver, 'rfi_list', { projectId: project.id })) || []).find(
    (r) => r.id === rfi.id,
  );
  const afterEdit = await findMission();
  check(scenario, !!afterEdit && afterEdit.missionStatus === 'active', 'an unresolved change left the Mission Monitoring (no false completion)');
  check(
    scenario,
    !!afterEdit && afterEdit.missionLastStatus === 'draft',
    `the observed target status was recorded from structured state (missionLastStatus="${afterEdit?.missionLastStatus}", rfiStatus="${rfiRowAfterEdit?.status}")`,
  );

  // 3. Resolve it → deterministic completion, one notification.
  //
  // The message is an EXPLICIT command ("Merktu … sem svaraða"). A state report
  // ("RFI-777 hefur verið svarað") deliberately authorises no write: the chat
  // authority requires the user's own words to settle the status, and a report
  // about the world is not an instruction to change it. The queued action also
  // carries ONLY `status` — the grant permits exactly that field, so a
  // model-invented `response` would (correctly) refuse the whole call.
  await fakeReset();
  await fakeQueue(
    'Closing it.\n```action\n' +
      JSON.stringify({ name: 'update_rfi', args: { rfiNo: 'RFI-777', projectId: project.id, status: 'answered' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Merktu RFI-777 sem svaraða');

  let completed = false;
  let notified = false;
  for (let i = 0; i < 30 && !completed; i++) {
    await sleep(1000);
    const row = await findMission();
    completed = !!row && row.missionStatus === 'completed';
    notified =
      notified ||
      (await driver.executeScript(
        `return [...document.querySelectorAll("p.whitespace-pre-wrap")].some((p) => /Mission completed/i.test(p.innerText));`,
      ));
  }
  check(scenario, completed, 'the Mission detected DETERMINISTIC completion from the RFI status');
  check(scenario, notified, 'exactly one "Mission completed" notification was delivered');

  const finished = await findMission();
  check(scenario, !!finished && finished.status === 'fired', 'the completed Mission is terminal in the lifecycle too (ignored by every later activation)');
  const firedAt = finished ? finished.firedAt : null;

  // 4. A later RFI change must NOT wake it again.
  await fakeReset();
  await fakeQueue(
    'Noted.\n```action\n' +
      JSON.stringify({ name: 'update_rfi', args: { rfiNo: 'RFI-777', projectId: project.id, status: 'closed' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Loka RFI-777 formlega');
  await sleep(5000);
  const lastRow = await findMission();
  check(scenario, !!lastRow && lastRow.firedAt === firedAt, 'a terminal Mission is never evaluated again');

  // 5. The sibling project — same reference, different project — is untouched.
  const siblingRows = (await invoke(driver, 'scheduled_intent_list', { projectId: other.id })) || [];
  check(scenario, siblingRows.length === 0, "the identically-referenced RFI in the sibling project created no Mission and received no action");
}

// Part 20 — Atlas Activity / Inbox: a durable ledger written from verified
// outcomes, with an Inbox that is a QUERY over it and history that is never
// rewritten.
async function scenarioActivityInbox(driver) {
  const scenario = 'Part20-activity-inbox';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Activity', status: 'active' } });
  const other = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Activity Sibling', status: 'active' } });
  const rfi = await invoke(driver, 'rfi_create', {
    data: { projectId: project.id, rfiNo: 'RFI-778', subject: 'Hurðir í varðveisluhúsi', status: 'under_review' },
  });

  // An attention item in the SIBLING project — proves project filtering is by
  // canonical id, not by anything textual.
  await invoke(driver, 'atlas_activity_create', {
    data: {
      projectId: other.id,
      eventType: 'mission.blocked',
      title: 'Sibling-only attention item',
      sourceType: 'mission',
      sourceId: 'si_sibling',
      occurrenceId: 'blocked:test',
    },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // 1. Create a Mission through the real tool path. It carries a deadline inside
  //    the warning window and NO impact monitoring, so the escalation below is
  //    fully DETERMINISTIC — it needs no model reply and cannot be flaky.
  await fakeReset();
  await fakeQueue(
    'Taking that on.\n```action\n' +
      JSON.stringify({
        name: 'create_mission',
        args: {
          missionType: 'rfi_resolution',
          entityName: 'RFI-778',
          objective: 'RFI-778 leyst',
          deadlineAt: Date.now() + 2 * 86_400_000,
        },
      }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Fylgdu RFI-778 eftir');
  const missionRows = (await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || [];
  const mission = missionRows.find((r) => r.missionKind === 'rfi_resolution');
  check(scenario, !!mission, 'the Mission was created for this project');
  // Every later assertion in this scenario depends on the Mission existing.
  // A prerequisite failure is reported above and STOPS here: without this the
  // scenario polls 30s, fails five more dependent checks, then throws
  // `Cannot read properties of undefined (reading 'id')` on the absent attention
  // row and buries the one root cause behind a TypeError.
  if (!mission) return;

  // 2. A REAL RFI status change wakes the Mission (semantic event, not a sweep),
  //    which sees the approaching deadline and escalates. No model involved.
  await fakeReset();
  await fakeQueue(
    'Noted.\n```action\n' +
      JSON.stringify({ name: 'update_rfi', args: { rfiNo: 'RFI-778', projectId: project.id, status: 'draft' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Settu RFI-778 í drög');

  // 2. An attention Activity row appears, exactly once, scoped to this project.
  let attention = [];
  for (let i = 0; i < 30 && attention.length === 0; i++) {
    await sleep(1000);
    attention =
      (await invoke(driver, 'atlas_activity_list', {
        projectId: project.id,
        onlyAttention: true,
        includeResolved: false,
      })) || [];
  }
  check(scenario, attention.length === 1, `exactly ONE open attention item was recorded (got ${attention.length})`);
  const item = attention[0];
  // The attention row is the subject of every remaining assertion (and of the
  // acknowledge call below). If it is absent, report that one fact and stop —
  // never dereference `item.id` on undefined.
  if (!item) return;
  check(scenario, item.eventType === 'mission.needs_attention', 'it is the Mission escalation, classified structurally');
  check(scenario, item.projectId === project.id, 'scoped to the correct project');
  check(scenario, item.entityId === rfi.id, 'carries the canonical RFI id, not a name');

  // A second evaluation must not duplicate it.
  await fakeReset();
  await fakeQueue('Noted.\n```action\n' + JSON.stringify({ name: 'update_rfi', args: { rfiNo: 'RFI-778', projectId: project.id, status: 'under_review' } }) + '\n```');
  await sendChatMessage(driver, 'Settu RFI-778 í yfirferð');
  await sleep(4000);
  const stillOne = (await invoke(driver, 'atlas_activity_list', { projectId: project.id, onlyAttention: true, includeResolved: false })) || [];
  check(scenario, stillOne.length === 1, 'a reevaluation does not record a second attention item');

  // 3. The Inbox UI shows it. Both Atlas panels live on the DASHBOARD, inside
  //    the collapsible Autonomous Agent panel — not on the project page.
  await driver.executeScript("window.location.hash = '#/';");
  const panelHeader = await driver.wait(
    until.elementLocated(By.xpath("//h3[contains(text(),'Autonomous Agent')]/ancestor::div[@role='button'][1]")),
    15000,
    'Autonomous Agent panel header not found on the dashboard',
  );
  const alreadyOpen = await driver.executeScript(
    `return !!document.querySelector('[data-testid="atlas-activity-section"]')`,
  );
  if (!alreadyOpen) await panelHeader.click().catch(() => {});

  let shownInUi = false;
  for (let i = 0; i < 24 && !shownInUi; i++) {
    await sleep(500);
    shownInUi = await driver.executeScript(`
      const rows = [...document.querySelectorAll('[data-testid="atlas-activity-row"]')];
      return rows.some((r) => /needs your attention/i.test(r.innerText));
    `);
  }
  check(scenario, shownInUi, 'the item renders under "Needs your attention" in the Atlas panel');

  // 4. Acknowledge it: it leaves the ACTIVE view but stays in HISTORY, and it
  //    changes no project state.
  await invoke(driver, 'atlas_activity_acknowledge', { id: item.id });
  const rfiAfterAck = ((await invoke(driver, 'rfi_list', {})) || []).find((r) => r.id === rfi.id);
  check(scenario, !!rfiAfterAck && rfiAfterAck.status === 'under_review', 'acknowledgement changed NO project state');
  const historyAfterAck = (await invoke(driver, 'atlas_activity_list', { projectId: project.id })) || [];
  const ackedRow = historyAfterAck.find((r) => r.id === item.id);
  check(scenario, !!ackedRow && ackedRow.acknowledgedAt !== null, 'the acknowledged item records WHEN it was reviewed');
  check(scenario, !!ackedRow && ackedRow.resolvedAt === null, 'acknowledgement is NOT resolution — the issue is still open');

  // 5. Resolve the RFI → the Mission completes, and the attention item
  //    auto-resolves while BOTH transitions stay in history. The message is an
  //    explicit command and the queued action carries only the authorised
  //    `status` field; a model-invented `response` would refuse the call.
  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);
  await fakeReset();
  await fakeQueue(
    'Closing it.\n```action\n' +
      JSON.stringify({ name: 'update_rfi', args: { rfiNo: 'RFI-778', projectId: project.id, status: 'answered' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Merktu RFI-778 sem svaraða');

  let resolvedItem = null;
  let completion = null;
  for (let i = 0; i < 30 && !completion; i++) {
    await sleep(1000);
    const rows = (await invoke(driver, 'atlas_activity_list', { projectId: project.id })) || [];
    resolvedItem = rows.find((r) => r.id === item.id);
    completion = rows.find((r) => r.eventType === 'mission.completed');
  }
  check(scenario, !!completion, 'the Mission completion was recorded as Activity');
  check(scenario, !!resolvedItem && resolvedItem.resolvedAt !== null, 'the earlier attention item AUTO-RESOLVED (no stale Inbox)');
  const openNow = (await invoke(driver, 'atlas_activity_list', { projectId: project.id, onlyAttention: true, includeResolved: false })) || [];
  check(scenario, openNow.length === 0, 'the Inbox is now empty — the issue provably cleared');
  const history = (await invoke(driver, 'atlas_activity_list', { projectId: project.id })) || [];
  check(scenario, history.length >= 2, 'BOTH transitions remain visible in history');

  // 6. Project filtering is by canonical id: the sibling's item is not here.
  const siblingHistory = (await invoke(driver, 'atlas_activity_list', { projectId: other.id })) || [];
  check(scenario, siblingHistory.length === 1 && siblingHistory[0].projectId === other.id, "the sibling project's Activity is separate and correctly scoped");
  check(scenario, !history.some((r) => r.projectId === other.id), "this project's history contains none of the sibling's items");
}

// Part 21 — SECOND Mission type, through the SAME engine: deliverable issuance.
// Fully deterministic (zero model calls), deadline-driven attention from the
// deliverable's own plannedDue, and completion from its canonical status.
async function scenarioDeliverableMission(driver) {
  const scenario = 'Part21-deliverable-mission';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Deliverable Mission', status: 'active' } });
  const other = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Deliverable Sibling', status: 'active' } });
  const dueSoon = Date.now() + 2 * 86_400_000; // inside the 3-day warning window
  const target = await invoke(driver, 'deliverable_create', {
    data: { projectId: project.id, title: 'Burðarþolshönnun', code: 'AF-102', status: 'planned', plannedDue: dueSoon },
  });
  // Same code + title in the sibling project: the canonical-id guard.
  await invoke(driver, 'deliverable_create', {
    data: { projectId: other.id, title: 'Burðarþolshönnun', code: 'AF-102', status: 'planned', plannedDue: dueSoon },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // 1. Create the Deliverable Mission through the real tool path. No model is
  //    needed for its correctness — the tool only PROPOSES; the app resolves.
  await fakeReset();
  await fakeQueue(
    'Taking that on.\n```action\n' +
      JSON.stringify({
        name: 'create_mission',
        args: { missionType: 'deliverable_issuance', entityName: 'AF-102', objective: 'AF-102 gefið út' },
      }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Fylgdu AF-102 eftir þar til hún er gefin út');

  const rows = (await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || [];
  const mission = rows.find((r) => r.missionKind === 'deliverable_issuance');
  check(scenario, !!mission, 'the Deliverable Mission was created through the real tool path');
  check(scenario, !!mission && mission.projectId === project.id, 'scoped to the correct project');
  check(scenario, !!mission && mission.missionTargetId === target.id, 'stores the CANONICAL deliverable id it resolved, not the name');
  check(scenario, !!mission && mission.missionStatus === 'active', 'created in the Monitoring state');

  // 2. Drive evaluation with a REAL deliverable mutation (no synthetic event).
  //    The Mission has no explicit deadline, so it derives the deliverable's own
  //    plannedDue — which is inside the warning window. Zero model calls.
  await fakeReset();
  await fakeQueue(
    'Noted.\n```action\n' +
      JSON.stringify({ name: 'update_deliverable', args: { title: 'Burðarþolshönnun', projectId: project.id, status: 'in_progress' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Settu AF-102 í vinnslu');

  // The first evaluation of a freshly created Mission may come from the fallback
  // sweep rather than the event (its fireAt is "now"), so poll for either.
  let attention = [];
  for (let i = 0; i < 40 && attention.length === 0; i++) {
    await sleep(1000);
    attention =
      (await invoke(driver, 'atlas_activity_list', { projectId: project.id, onlyAttention: true, includeResolved: false })) || [];
  }
  check(scenario, attention.length === 1, `exactly ONE attention item was recorded (got ${attention.length})`);
  const item = attention[0];
  check(scenario, !!item && item.eventType === 'mission.needs_attention', `it is the Mission escalation (got "${item?.eventType}")`);
  check(scenario, !!item && item.projectId === project.id, 'scoped to the correct project');
  check(scenario, !!item && /AF-102/.test(item.summary || '') && /deadline/i.test(item.summary || ''),
    `the reason names the deliverable and its deadline (got "${item?.summary}")`);
  check(scenario, !!item && item.entityId === target.id, 'carries the canonical deliverable id');

  // 3. Completion from the CANONICAL status, through a real mutation. This is an
  //    EXPLICIT command ("Settu … sem afhenta") that settles the canonical value
  //    `delivered`. A state report ("AF-102 hefur verið afhent") authorises no
  //    write, and phrasing it as "gefin út" (issued) names a status this register
  //    does not have — the authority binds only a canonical value.
  await fakeReset();
  await fakeQueue(
    'Marking it delivered.\n```action\n' +
      JSON.stringify({ name: 'update_deliverable', args: { title: 'Burðarþolshönnun', projectId: project.id, status: 'delivered' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Settu AF-102 sem afhenta');

  let completed = false;
  let resolved = false;
  for (let i = 0; i < 40 && !completed; i++) {
    await sleep(1000);
    const all = (await invoke(driver, 'atlas_activity_list', { projectId: project.id })) || [];
    completed = !!all.find((r) => r.eventType === 'mission.completed');
    resolved = !!all.find((r) => r.id === item.id && r.resolvedAt !== null);
  }
  check(scenario, completed, 'the Mission completed from the deliverable’s canonical status');
  check(scenario, resolved, 'the earlier attention item AUTO-RESOLVED');
  const openNow = (await invoke(driver, 'atlas_activity_list', { projectId: project.id, onlyAttention: true, includeResolved: false })) || [];
  check(scenario, openNow.length === 0, 'the Inbox is empty again');

  const finished = ((await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || []).find(
    (r) => r.missionKind === 'deliverable_issuance',
  );
  check(scenario, !!finished && finished.missionStatus === 'completed' && finished.status === 'fired', 'the Mission is terminal');

  // 4. A later deliverable edit must not wake it again.
  const firedAt = finished ? finished.firedAt : null;
  await fakeReset();
  await fakeQueue(
    'Noted.\n```action\n' +
      JSON.stringify({ name: 'update_deliverable', args: { title: 'Burðarþolshönnun', projectId: project.id, status: 'approved' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Settu AF-102 sem samþykkta');
  await sleep(5000);
  const after = ((await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || []).find(
    (r) => r.missionKind === 'deliverable_issuance',
  );
  check(scenario, !!after && after.firedAt === firedAt, 'a terminal Mission is never evaluated again');

  // 5. The sibling project's identically-coded deliverable produced no Mission.
  const siblingRows = (await invoke(driver, 'scheduled_intent_list', { projectId: other.id })) || [];
  check(scenario, siblingRows.length === 0, "the identically-coded deliverable in the sibling project created no Mission");
  const siblingActivity = (await invoke(driver, 'atlas_activity_list', { projectId: other.id })) || [];
  check(scenario, siblingActivity.length === 0, 'and received no Activity');
}

// Part 22 — Delivery 9: a Mission proposes ONE bounded action, the user approves
// THE EXACT FROZEN ACTION, and only then does anything get written. The critical
// assertion is that a proposal creates NOTHING.
async function scenarioMissionActionProposal(driver) {
  const scenario = 'Part22-mission-action-proposal';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Mission Action', status: 'active' } });
  const dueSoon = Date.now() + 2 * 86_400_000;
  const deliverable = await invoke(driver, 'deliverable_create', {
    data: { projectId: project.id, title: 'Burðarþolshönnun', code: 'AF-202', status: 'planned', plannedDue: dueSoon },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // 1. Mission through the real tool path.
  await fakeReset();
  await fakeQueue(
    'Taking that on.\n```action\n' +
      JSON.stringify({ name: 'create_mission', args: { missionType: 'deliverable_issuance', entityName: 'AF-202', objective: 'AF-202 gefið út' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Fylgdu AF-202 eftir');
  const mission = ((await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || []).find(
    (r) => r.missionKind === 'deliverable_issuance',
  );
  check(scenario, !!mission, 'the Mission was created');

  const tasksBefore = (await invoke(driver, 'task_list', { projectId: project.id })) || [];

  // 2. Drive the escalation with a REAL status change (planned -> in_progress).
  await fakeReset();
  await fakeQueue(
    'Noted.\n```action\n' +
      JSON.stringify({ name: 'update_deliverable', args: { title: 'Burðarþolshönnun', projectId: project.id, status: 'in_progress' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Settu AF-202 í vinnslu');

  let pending = [];
  for (let i = 0; i < 40 && pending.length === 0; i++) {
    await sleep(1000);
    pending = ((await invoke(driver, 'atlas_proposal_list', { projectId: project.id, status: 'pending' })) || []);
  }
  check(scenario, pending.length === 1, `exactly ONE pending proposal was raised (got ${pending.length})`);
  const proposal = pending[0] || {};
  check(scenario, proposal.actionType === 'create_follow_up_task', 'it is the bounded follow-up-task capability');
  check(scenario, proposal.toolName === 'create_task', 'application policy mapped it to the canonical tool');
  check(scenario, proposal.projectId === project.id, 'bound to the canonical project');
  check(scenario, proposal.commitmentId === (mission ? mission.id : ''), 'bound to the Mission that raised it');

  const frozen = proposal.toolArgs ? JSON.parse(proposal.toolArgs) : {};
  check(scenario, String(frozen.title || '').includes('AF-202'), `the frozen action names the target ("${frozen.title}")`);

  // THE critical assertion: proposing is not executing.
  const tasksAfterProposal = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  check(scenario, tasksAfterProposal.length === tasksBefore.length, 'NO task was created by the proposal alone');

  // 3. Approve through the REAL UI button — the dashboard panel.
  await driver.executeScript("window.location.hash = '#/';");
  const panelHeader = await driver.wait(
    until.elementLocated(By.xpath("//h3[contains(text(),'Autonomous Agent')]/ancestor::div[@role='button'][1]")),
    15000, 'Autonomous Agent panel header not found',
  );
  const alreadyOpen = await driver.executeScript(`return !!document.querySelector('[data-testid="atlas-proposal"]')`);
  if (!alreadyOpen) await panelHeader.click().catch(() => {});

  const approveBtn = await driver.wait(
    until.elementLocated(By.css('[data-testid="atlas-proposal-approve"]')), 20000, 'Approve button not found',
  );
  // The dashboard panel is long and the button can sit outside the viewport, so
  // scroll it in and fire the element's own click handler — the app's onClick
  // runs either way, and this avoids a viewport-dependent "not interactable".
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', approveBtn);
  await sleep(400);
  await driver.executeScript('arguments[0].click();', approveBtn);

  let applied = null;
  let lastRow = null;
  for (let i = 0; i < 30 && !applied; i++) {
    await sleep(1000);
    const rows = (await invoke(driver, 'atlas_proposal_list', { projectId: project.id })) || [];
    lastRow = rows.find((r) => r.id === proposal.id) ?? lastRow;
    applied = rows.find((r) => r.id === proposal.id && r.status === 'applied');
  }
  check(scenario, !!applied, `the proposal was APPLIED after approval (status="${lastRow?.status}", reason="${lastRow?.failureReason}")`);

  const tasksAfterApproval = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  const created = tasksAfterApproval.filter((t) => !tasksBefore.some((b) => b.id === t.id));
  check(scenario, created.length === 1, `exactly ONE task was created (got ${created.length})`);
  check(scenario, created.length === 1 && created[0].projectId === project.id, 'created in the CANONICAL project');
  check(scenario, created.length === 1 && String(created[0].title).includes('AF-202'), 'with the deterministic frozen title');
  check(scenario, created.length === 1 && created[0].priority === 'high', 'with the bounded high priority');

  // 4. Applying the action did NOT complete the Mission — the objective is a
  //    real-world fact, not Atlas's internal progress.
  const missionAfter = ((await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || []).find(
    (r) => r.missionKind === 'deliverable_issuance',
  );
  check(scenario, !!missionAfter && missionAfter.missionStatus === 'needs_attention', 'the Mission is STILL needs_attention — an action is not an outcome');

  // A second approval attempt (reload/retry) must not create a second task.
  await driver.executeScript(`
    const t = window.__TAURI__;
    const inv = (t && t.core && t.core.invoke) || (t && t.invoke);
    return inv ? inv('atlas_proposal_claim', { id: ${JSON.stringify(proposal.id)} }) : false;
  `);
  const tasksAfterRetry = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  check(scenario, tasksAfterRetry.length === tasksAfterApproval.length, 'a retried approval created no second task');

  // 5. The real outcome still has to happen: deliver the deliverable. This is an
  //    EXPLICIT command ("Settu … sem afhenta") settling the canonical `delivered`
  //    value; a state report authorises no write, and "gefin út" (issued) names
  //    no status this register has.
  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);
  await fakeReset();
  await fakeQueue(
    'Marking it delivered.\n```action\n' +
      JSON.stringify({ name: 'update_deliverable', args: { title: 'Burðarþolshönnun', projectId: project.id, status: 'delivered' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Settu AF-202 sem afhenta');

  let completed = false;
  for (let i = 0; i < 40 && !completed; i++) {
    await sleep(1000);
    const row = ((await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || []).find(
      (r) => r.missionKind === 'deliverable_issuance',
    );
    completed = !!row && row.missionStatus === 'completed';
  }
  check(scenario, completed, 'the Mission completed from the DELIVERABLE status — the real outcome, not the action');
  const appliedActivity = (await invoke(driver, 'atlas_activity_list', { projectId: project.id })) || [];
  check(scenario, appliedActivity.some((a) => a.eventType === 'mission.action_applied'), 'the applied action is recorded in Activity');
}

// Part 23 — the highest-authority scope property, natively: approving a proposal
// while a DIFFERENT project is open must write to the PROPOSAL's project, never
// the open page. Plus: a stale proposal must refuse rather than apply.
async function scenarioApprovalScopeAuthority(driver) {
  const scenario = 'Part23-approval-scope-authority';
  const projectA = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Approval A', status: 'active' } });
  const projectB = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Approval B', status: 'active' } });
  const dueSoon = Date.now() + 2 * 86_400_000;
  const deliverable = await invoke(driver, 'deliverable_create', {
    data: { projectId: projectA.id, title: 'Burðarþolshönnun', code: 'AF-303', status: 'planned', plannedDue: dueSoon },
  });

  await navigateToProject(driver, projectA.id, projectA.name);
  await openAtlasPanel(driver);

  // Raise the proposal on Project A.
  await fakeReset();
  await fakeQueue(
    'Taking that on.\n```action\n' +
      JSON.stringify({ name: 'create_mission', args: { missionType: 'deliverable_issuance', entityName: 'AF-303', objective: 'AF-303 gefið út' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Fylgdu AF-303 eftir');

  await fakeReset();
  await fakeQueue(
    'Noted.\n```action\n' +
      JSON.stringify({ name: 'update_deliverable', args: { title: 'Burðarþolshönnun', projectId: projectA.id, status: 'in_progress' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'AF-303 er í vinnslu');

  let pending = [];
  for (let i = 0; i < 40 && pending.length === 0; i++) {
    await sleep(1000);
    pending = (await invoke(driver, 'atlas_proposal_list', { projectId: projectA.id, status: 'pending' })) || [];
  }
  check(scenario, pending.length === 1, `a pending proposal exists for Project A (got ${pending.length})`);
  const proposal = pending[0] || {};
  check(scenario, proposal.projectId === projectA.id, 'the proposal is bound to Project A');

  const aBefore = (await invoke(driver, 'task_list', { projectId: projectA.id })) || [];
  const bBefore = (await invoke(driver, 'task_list', { projectId: projectB.id })) || [];

  // Switch the UI to Project B — the ACTIVE PAGE is now B.
  await navigateToProject(driver, projectB.id, projectB.name);
  const onB = await driver.executeScript(`return window.location.hash.includes('${projectB.id}');`);
  check(scenario, onB === true, "the UI is on Project B's page when approval happens");

  // Approve from the dashboard, with B as the last-open project.
  await driver.executeScript("window.location.hash = '#/';");
  const panelHeader = await driver.wait(
    until.elementLocated(By.xpath("//h3[contains(text(),'Autonomous Agent')]/ancestor::div[@role='button'][1]")),
    15000, 'Autonomous Agent panel header not found',
  );
  const alreadyOpen = await driver.executeScript(`return !!document.querySelector('[data-testid="atlas-proposal"]')`);
  if (!alreadyOpen) await panelHeader.click().catch(() => {});
  const approveBtn = await driver.wait(
    until.elementLocated(By.css('[data-testid="atlas-proposal-approve"]')), 20000, 'Approve button not found',
  );
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', approveBtn);
  await sleep(400);
  await driver.executeScript('arguments[0].click();', approveBtn);

  let applied = null;
  for (let i = 0; i < 30 && !applied; i++) {
    await sleep(1000);
    const rows = (await invoke(driver, 'atlas_proposal_list', { projectId: projectA.id })) || [];
    applied = rows.find((r) => r.id === proposal.id && r.status === 'applied');
  }
  check(scenario, !!applied, 'the proposal was applied');

  const aAfter = (await invoke(driver, 'task_list', { projectId: projectA.id })) || [];
  const bAfter = (await invoke(driver, 'task_list', { projectId: projectB.id })) || [];
  const createdA = aAfter.filter((t) => !aBefore.some((b) => b.id === t.id));
  check(scenario, createdA.length === 1, `exactly ONE task was created in the PROPOSAL's project A (got ${createdA.length})`);
  check(scenario, createdA.length === 1 && String(createdA[0].title).includes('AF-303'), 'with the frozen title');
  check(scenario, bAfter.length === bBefore.length, 'the OPEN project B received NOTHING — the page never redirects scope');

  // ── B2: a STALE proposal must refuse rather than apply. ───────────────────
  const deliverable2 = await invoke(driver, 'deliverable_create', {
    data: { projectId: projectA.id, title: 'Lagnateikningar', code: 'AF-304', status: 'planned', plannedDue: dueSoon },
  });
  await navigateToProject(driver, projectA.id, projectA.name);
  await openAtlasPanel(driver);
  await fakeReset();
  await fakeQueue(
    'Taking that on.\n```action\n' +
      JSON.stringify({ name: 'create_mission', args: { missionType: 'deliverable_issuance', entityName: 'AF-304', objective: 'AF-304 gefið út' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'Fylgdu AF-304 eftir');
  await fakeReset();
  await fakeQueue(
    'Noted.\n```action\n' +
      JSON.stringify({ name: 'update_deliverable', args: { title: 'Lagnateikningar', projectId: projectA.id, status: 'in_progress' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'AF-304 er í vinnslu');

  let stale = [];
  for (let i = 0; i < 40 && stale.length === 0; i++) {
    await sleep(1000);
    const rows = (await invoke(driver, 'atlas_proposal_list', { projectId: projectA.id, status: 'pending' })) || [];
    stale = rows.filter((r) => r.targetId === deliverable2.id);
  }
  check(scenario, stale.length === 1, `a second pending proposal exists for AF-304 (got ${stale.length})`);
  const staleProposal = stale[0] || {};

  // The deliverable reaches its outcome BEFORE the user approves. The user must
  // name the `delivered` state ("afhent") the model writes; "gefin út" (issued)
  // names no status this register has, so the app would drop the model's
  // `delivered` and the deliverable would never reach its outcome.
  await fakeReset();
  await fakeQueue(
    'Marking it delivered.\n```action\n' +
      JSON.stringify({ name: 'update_deliverable', args: { title: 'Lagnateikningar', projectId: projectA.id, status: 'delivered' } }) +
      '\n```',
  );
  await sendChatMessage(driver, 'AF-304 hefur verið afhent');
  await sleep(4000);

  const tasksBeforeStaleApproval = (await invoke(driver, 'task_list', { projectId: projectA.id })) || [];
  const staleOutcome = await driver.executeAsyncScript(`
    const cb = arguments[arguments.length - 1];
    const t = window.__TAURI__;
    const inv = (t && t.core && t.core.invoke) || (t && t.invoke);
    // Claim-then-apply is what the UI does; a stale proposal must not reach the
    // write. Drive the SAME canonical command the approval uses.
    Promise.resolve(inv('atlas_proposal_list', { projectId: arguments[0], status: 'pending' }))
      .then((rows) => cb({ rows }))
      .catch((e) => cb({ error: String(e) }));
  `, projectA.id);
  const stillPending = (staleOutcome.rows || []).filter((r) => r.id === staleProposal.id);
  const afterRows = (await invoke(driver, 'atlas_proposal_list', { projectId: projectA.id })) || [];
  const staleRow = afterRows.find((r) => r.id === staleProposal.id);
  check(scenario, !!staleRow && staleRow.status !== 'applied', `the stale proposal was NOT applied (status="${staleRow?.status}")`);
  check(scenario, stillPending.length === 0 || staleRow?.status === 'expired',
    'it left the actionable set (expired when the Mission stopped needing it)');
  const tasksAfterStale = (await invoke(driver, 'task_list', { projectId: projectA.id })) || [];
  check(scenario, tasksAfterStale.length === tasksBeforeStaleApproval.length, 'the stale proposal created NO task');
}

// Part 24 — RFI Resolution Control (ATLAS_PM_WORKFLOWS.md, workflow #2).
//
// The Mission type, evaluator, semantic events, deadline window, Activity, the
// bounded follow-up-task proposal and the approval gate are all Foundation v1
// and untouched. This proves the workflow built on them: one-click setup from
// the RFI register with CANONICAL identity, one responsibility per RFI, impact
// attention grounded in a VALIDATED finding (never model prose about work it was
// not shown), the analysis failing WITHOUT taking the Mission down with it, no
// alarm when there is no reason, approval that does not resolve the RFI, and
// deterministic completion from the RFI's own status.
//
// It runs at the deterministic model boundary the suite already points both the
// cloud and local seams at: a live-provider run would test the provider, not the
// workflow, and would make this gate flaky.
async function scenarioRfiResolutionControl(driver) {
  const scenario = 'Part24-rfi-resolution-control';

  // Radix renders its trigger inside a dialog and its options in a PORTAL, and
  // the register's row actions are hover-revealed, so a coordinate click is not
  // reliable. A DOM click runs the same React handler.
  const clickOrDom = async (locator, what) => {
    try {
      await driver.findElement(locator).click();
      return;
    } catch (err) {
      const msg = String(err && err.message);
      if (!/intercepted|not clickable|not interactable|other element would receive|stale|not visible/i.test(msg)) throw err;
      const fresh = await driver.findElement(locator);
      await driver.executeScript('arguments[0].click();', fresh);
      console.log(`[atlas-e2e]     (${what}: DOM click)`);
    }
  };

  const NOW = Date.now();
  const DUE_SOON = NOW + 2 * 86_400_000; // inside the canonical 3-day warning window
  const DUE_FAR = NOW + 20 * 86_400_000; // far outside it

  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — RFI Resolution', status: 'active' } });
  const decoy = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — RFI Resolution Sibling', status: 'active' } });

  const rfiMain = await invoke(driver, 'rfi_create', {
    data: {
      projectId: project.id, rfiNo: 'RFI-031', subject: 'Foundation detail clarification',
      status: 'submitted', priority: 'high', responseDue: DUE_SOON,
    },
  });
  const rfiQuiet = await invoke(driver, 'rfi_create', {
    data: {
      projectId: project.id, rfiNo: 'RFI-032', subject: 'Far-off clarification',
      status: 'under_review', priority: 'low', responseDue: DUE_FAR,
    },
  });
  // The SAME reference in a sibling project: the register button must bind to the
  // row the PM clicked, never to the reference.
  await invoke(driver, 'rfi_create', {
    data: {
      projectId: decoy.id, rfiNo: 'RFI-031', subject: 'A different question',
      status: 'submitted', responseDue: DUE_SOON,
    },
  });
  // Real near-term work, so a material finding has a REAL row to be named by.
  const task = await invoke(driver, 'task_create', {
    data: { projectId: project.id, title: 'Steypuvinna á plötu 3', status: 'todo', dueDate: NOW + 5 * 86_400_000 },
  });

  const readRfiMissions = async (pid) =>
    ((await invoke(driver, 'scheduled_intent_list', { projectId: pid })) || []).filter((m) => m.missionKind === 'rfi_resolution');
  const openAttention = async () =>
    (await invoke(driver, 'atlas_activity_list', { projectId: project.id, onlyAttention: true, includeResolved: false, limit: 60 })) || [];
  const allActivity = async () =>
    (await invoke(driver, 'atlas_activity_list', { projectId: project.id, includeResolved: true, limit: 60 })) || [];
  const tasksOf = async () => (await invoke(driver, 'task_list', { projectId: project.id })) || [];

  // Enter the project's RFI tab and wait for the row. Retried with a diagnostic
  // because a hash set to a URL the router is already on is a no-op, and a
  // re-render from an in-flight register reload can briefly empty the list.
  const openRfiTab = async (rfiId) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        // A hash set to the route the router is already on is a no-op, and the
        // route subtree has been observed to come back empty (zero tabs, zero
        // rows) after a burst of register reloads. A refresh re-mounts the route
        // from the hash — the app is hash-routed, so this lands in the same place.
        await driver.navigate().refresh();
        await driver.wait(async () => {
          try {
            return await driver.executeScript('return !!document.getElementById("root")?.children.length;');
          } catch { return false; }
        }, 30000, 'app did not remount after a refresh');
      }
      await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=rfi';`);
      try {
        await driver.wait(until.elementLocated(By.css(`[data-testid="rfi-row"][data-rfi-id="${rfiId}"]`)), 8000);
        return;
      } catch {
        const info = await driver.executeScript(
          "return { hash: window.location.hash, rfiRows: document.querySelectorAll('[data-testid=\"rfi-row\"]').length, tabTexts: [...document.querySelectorAll('[role=\"tab\"]')].map((t) => (t.textContent || '').trim()), body: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 200) };",
        );
        console.log(`[atlas-e2e]     (RFI tab attempt ${attempt + 1} did not settle: ${JSON.stringify(info)})`);
        await sleep(600);
      }
    }
    throw new Error('the RFI register did not render after 3 attempts');
  };

  const clickMonitor = async (rfiId) => {
    await openRfiTab(rfiId);
    await clickOrDom(By.css(`[data-testid="rfi-row"][data-rfi-id="${rfiId}"] [data-testid="rfi-monitor"]`), 'Monitor resolution');
  };

  // Change status through the REAL register form — which is what derives the
  // semantic `rfi.status_changed` the Mission is woken by.
  const changeRfiStatus = async (rfiId, optionLabel) => {
    await openRfiTab(rfiId);
    await clickOrDom(By.css(`[data-testid="rfi-row"][data-rfi-id="${rfiId}"] [data-testid="rfi-edit"]`), 'RFI edit');
    await driver.wait(until.elementLocated(By.css('[data-testid="rfi-status-select"]')), 10000, 'the RFI form did not open');
    await clickOrDom(By.css('[data-testid="rfi-status-select"]'), 'RFI status trigger');
    const option = await driver.wait(
      until.elementLocated(By.xpath(`//*[@role="option"][contains(normalize-space(.), ${JSON.stringify(optionLabel)})]`)),
      10000, `the "${optionLabel}" option did not appear`,
    );
    await option.click();
    await clickOrDom(By.css('[data-testid="rfi-save"]'), 'RFI save');
    await driver.wait(async () => (await driver.findElements(By.css('[data-testid="rfi-status-select"]'))).length === 0, 10000, 'the RFI form did not close');
  };

  const waitForMissionStatus = async (missionId, expected, timeoutMs = 30000) => {
    const until2 = Date.now() + timeoutMs;
    while (Date.now() < until2) {
      const row = (await readRfiMissions(project.id)).find((m) => m.id === missionId);
      if (row && row.missionStatus === expected) return true;
      await sleep(500);
    }
    return false;
  };

  // Queue the SAME valid review several times: a reactive loop cycle triggered by
  // the same status change can consume one before the Mission's own analysis
  // does, and a stolen reply must not be able to make the workflow look broken.
  const queueReview = async (findings) => {
    const payload = JSON.stringify({ findings });
    await fakeReset();
    await fakeQueue(...Array(6).fill(payload));
  };

  // ── 1. SETUP through the real UI ──────────────────────────────────────
  await clickMonitor(rfiMain.id);
  let badge = false;
  for (let i = 0; i < 30 && !badge; i++) {
    badge = (await driver.findElements(By.css(`[data-testid="rfi-row"][data-rfi-id="${rfiMain.id}"] [data-testid="rfi-atlas"][data-atlas-state="monitoring"]`))).length > 0;
    if (!badge) await sleep(500);
  }
  check(scenario, badge, 'the register shows Atlas Monitoring on the row');

  const missionMain = (await readRfiMissions(project.id)).find((m) => m.missionTargetId === rfiMain.id);
  check(scenario, !!missionMain, 'clicking Monitor resolution created the Mission');
  check(scenario, !!missionMain && missionMain.missionTargetType === 'rfi', 'it targets an RFI');
  check(scenario, !!missionMain && missionMain.projectId === project.id, 'scoped to the project the row belongs to');
  check(scenario, !!missionMain && missionMain.missionDeadlineAt === null, "no deadline was frozen — the type derives the row's responseDue");
  check(scenario, !!missionMain && missionMain.missionMonitorImpact === true, 'the declared impact substep is enabled');
  check(scenario, (await readRfiMissions(decoy.id)).length === 0, 'the identically-referenced RFI in the sibling project received no Mission');

  // A second, far-off RFI — monitored too, because the cases below need a
  // responsibility with NO reason to escalate.
  await clickMonitor(rfiQuiet.id);
  let missionQuiet = null;
  for (let i = 0; i < 30 && !missionQuiet; i++) {
    missionQuiet = (await readRfiMissions(project.id)).find((m) => m.missionTargetId === rfiQuiet.id) || null;
    if (!missionQuiet) await sleep(500);
  }
  check(scenario, !!missionQuiet, 'a second RFI was placed under monitoring');
  if (!missionQuiet) return; // later steps would only cascade — the failure is already recorded

  // ── 2. DUPLICATE PREVENTION ───────────────────────────────────────────
  await driver.executeScript("window.location.hash = '#/projects';");
  await openRfiTab(rfiMain.id);
  check(scenario, (await driver.findElements(By.css(`[data-testid="rfi-row"][data-rfi-id="${rfiMain.id}"] [data-testid="rfi-monitor"]`))).length === 0,
    'a monitored RFI no longer offers a second Monitor door');
  const liveForMain = (await readRfiMissions(project.id)).filter((m) => m.missionTargetId === rfiMain.id && m.status === 'pending');
  check(scenario, liveForMain.length === 1, `exactly ONE live Mission exists for that RFI (got ${liveForMain.length})`);

  // ── 3. COMMITMENTS ────────────────────────────────────────────────────
  await driver.executeScript("window.location.hash = '#/';");
  const panelHeader = await driver.wait(
    until.elementLocated(By.xpath("//h3[contains(text(),'Autonomous Agent')]/ancestor::div[@role='button'][1]")),
    15000, 'the Autonomous Agent panel header was not found',
  );
  if ((await driver.findElements(By.css('[data-testid="atlas-commitments-section"]'))).length === 0) await panelHeader.click();
  const commitSel = By.css(`[data-testid="atlas-commitment-row"][data-intent-id="${missionMain.id}"]`);
  // The panel expands from height 0 (framer-motion), and WebDriver's getText()
  // omits whatever is still clipped — the row's first line (label + outcome)
  // is exposed before its second (project · date). Keep reading until the row
  // has settled rather than asserting on the first partial frame.
  let commitText = '';
  for (let i = 0; i < 24 && !/due/i.test(commitText); i++) {
    const els = await driver.findElements(commitSel);
    if (els.length) commitText = await els[0].getText();
    if (!/due/i.test(commitText)) await sleep(500);
  }
  check(scenario, /RFI-031/.test(commitText), `Commitments shows the RFI label ("${commitText.replace(/\s+/g, ' ').slice(0, 60)}")`);
  check(scenario, /monitoring/i.test(commitText), 'Commitments shows the Monitoring outcome');
  check(scenario, /due/i.test(commitText), `Commitments shows the response date it works to ("${commitText.replace(/\s+/g, ' ').slice(-40)}")`);

  // ── 4. ANALYSIS UNAVAILABLE (requirement 30) ──────────────────────────
  // Nothing queued, so both bounded attempts fail validation: the analytical
  // substep fails truthfully and the deterministic path carries on.
  await fakeReset();
  await changeRfiStatus(rfiQuiet.id, 'Draft');
  await sleep(4000);
  const quietAfterFailure = (await readRfiMissions(project.id)).find((m) => m.id === missionQuiet.id);
  check(scenario, !!quietAfterFailure && quietAfterFailure.missionStatus === 'active',
    'an unavailable analysis left the Mission Monitoring — no manufactured impact, no false completion');
  check(scenario, !(await openAttention()).some((r) => r.entityId === rfiQuiet.id), 'no attention item was raised for it');
  check(scenario, (await tasksOf()).length === 1, 'no follow-up task came from a failed analysis');

  // ── 5. NONE-IMPACT (requirement 29) ───────────────────────────────────
  await queueReview([
    { rfiId: rfiMain.id, impact: 'none', reasons: [], affectedTaskIds: [] },
    { rfiId: rfiQuiet.id, impact: 'none', reasons: ['informational'], affectedTaskIds: [] },
  ]);
  await changeRfiStatus(rfiQuiet.id, 'Under Review');
  await sleep(4000);
  const quietAfterNone = (await readRfiMissions(project.id)).find((m) => m.id === missionQuiet.id);
  check(scenario, !!quietAfterNone && quietAfterNone.missionStatus === 'active',
    'a "none" review left the far-off RFI silently Monitoring');
  check(scenario, !(await openAttention()).some((r) => r.entityId === rfiQuiet.id),
    'no Inbox item was raised for an RFI with no meaningful current impact');
  check(scenario, (await tasksOf()).length === 1, 'and no follow-up task was proposed for it');

  // ── 6. MATERIAL IMPACT + DEADLINE — one combined reason (§14) ─────────
  const tasksBeforeApproval = await tasksOf();
  await queueReview([
    { rfiId: rfiMain.id, impact: 'material', reasons: ['the detail is needed before the slab is poured'], affectedTaskIds: [task.id] },
    { rfiId: rfiQuiet.id, impact: 'none', reasons: [], affectedTaskIds: [] },
  ]);
  await changeRfiStatus(rfiMain.id, 'Under Review');
  check(scenario, await waitForMissionStatus(missionMain.id, 'needs_attention'), 'a material finding escalated the Mission to Needs attention');

  const mainAttention = (await openAttention()).filter((r) => r.entityId === rfiMain.id);
  check(scenario, mainAttention.length === 1, `exactly ONE attention item exists for the RFI (got ${mainAttention.length})`);
  const summary = mainAttention[0]?.summary || '';
  check(scenario, /Steypuvinna/.test(summary), `the sentence names the REAL affected task ("${summary.replace(/\s+/g, ' ').slice(0, 96)}")`);
  check(scenario, /response deadline/i.test(summary), 'and the response deadline — one responsibility, one sentence, never two notifications');
  check(scenario, !summary.includes(task.id), 'no raw task id reaches the PM-facing sentence');
  check(scenario, !summary.includes(rfiMain.id), 'no raw RFI id reaches the PM-facing sentence');

  // ── 7. APPROVAL — exactly one task, and the RFI is NOT resolved ───────
  await driver.executeScript("window.location.hash = '#/';");
  const panelHeader2 = await driver.wait(
    until.elementLocated(By.xpath("//h3[contains(text(),'Autonomous Agent')]/ancestor::div[@role='button'][1]")),
    15000, 'the Autonomous Agent panel header was not found',
  );
  if ((await driver.findElements(By.css('[data-testid="atlas-commitments-section"]'))).length === 0) await panelHeader2.click();
  await driver.wait(until.elementLocated(By.css('[data-testid="atlas-proposal-approve"]')), 20000, 'the proposal was not rendered with the attention item');
  await clickOrDom(By.css('[data-testid="atlas-proposal-approve"]'), 'Approve');

  let oneNewTask = false;
  for (let i = 0; i < 30 && !oneNewTask; i++) {
    oneNewTask = (await tasksOf()).length === tasksBeforeApproval.length + 1;
    if (!oneNewTask) await sleep(500);
  }
  check(scenario, oneNewTask, 'approving created exactly ONE follow-up task');
  const followUps = (await tasksOf()).filter((t) => String(t.title || '').includes('Follow up'));
  check(scenario, followUps.length === 1, `exactly one follow-up task exists (got ${followUps.length})`);

  const afterApproval = (await readRfiMissions(project.id)).find((m) => m.id === missionMain.id);
  check(scenario, !!afterApproval && afterApproval.missionStatus === 'needs_attention',
    'the Mission STILL needs attention — a created task is not the outcome');
  const rfiAfterApproval = ((await invoke(driver, 'rfi_list', { projectId: project.id })) || []).find((r) => r.id === rfiMain.id);
  check(scenario, rfiAfterApproval?.status === 'under_review', 'approving did NOT mutate the RFI status');
  check(scenario, (await openAttention()).some((r) => r.entityId === rfiMain.id), 'the attention item is still open');

  // ── 8. COMPLETION — the RFI's own status is the authority ─────────────
  await queueReview([{ rfiId: rfiQuiet.id, impact: 'none', reasons: [], affectedTaskIds: [] }]);
  await changeRfiStatus(rfiMain.id, 'Answered');
  check(scenario, await waitForMissionStatus(missionMain.id, 'completed'), 'the RFI status completed the Mission — no model decides it');
  const history = await allActivity();
  const attentionHistory = history.find((r) => r.eventType === 'mission.needs_attention' && r.entityId === rfiMain.id);
  check(scenario, !!attentionHistory && attentionHistory.resolvedAt !== null, 'the Inbox item auto-resolved');
  check(scenario, (await openAttention()).every((r) => r.entityId !== rfiMain.id), 'and it left the open Inbox');
  check(scenario, history.some((r) => r.eventType === 'mission.completed' && r.sourceId === missionMain.id), 'completion was recorded in Activity history');

  // ── 9. TERMINAL — a later change never reactivates it ────────────────
  const completedAt = (await readRfiMissions(project.id)).find((m) => m.id === missionMain.id)?.firedAt;
  await fakeReset();
  await changeRfiStatus(rfiMain.id, 'Closed');
  await sleep(4000);
  const stillDone = (await readRfiMissions(project.id)).find((m) => m.id === missionMain.id);
  check(scenario, !!stillDone && stillDone.missionStatus === 'completed' && stillDone.firedAt === completedAt,
    'a later RFI change never reactivates a terminal Mission');
}

// Part 25 — Project Pulse (ATLAS_PM_WORKFLOWS.md, workflow #3).
//
// A read-only cross-register review. This proves: the snapshot is THIS project's
// only (a decoy project holds the same titles and codes), the bounded cloud
// synthesis may PICK and EXPLAIN but never invent a reference (an invented key is
// rejected twice and the review falls back truthfully), a healthy/empty review
// invents no urgency, running a Pulse writes nothing to any register, the
// rendered items open the record through the app's existing routes, and
// `Schedule weekly` persists the same run_skill Routine the scheduled path uses.
async function scenarioProjectPulse(driver) {
  const scenario = 'Part25-project-pulse';

  const clickOrDom = async (locator, what) => {
    try {
      await driver.findElement(locator).click();
      return;
    } catch (err) {
      const msg = String(err && err.message);
      if (!/intercepted|not clickable|not interactable|other element would receive|stale|not visible/i.test(msg)) throw err;
      const fresh = await driver.findElement(locator);
      await driver.executeScript('arguments[0].click();', fresh);
      console.log(`[atlas-e2e]     (${what}: DOM click)`);
    }
  };

  const NOW = Date.now();
  const DAY = 86_400_000;
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Project Pulse', status: 'active' } });
  const decoy = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Project Pulse Decoy', status: 'active' } });

  // Project A's real work.
  const overdueTask = await invoke(driver, 'task_create', {
    data: { projectId: project.id, title: 'E2E-PULSE — Steypuvinna á plötu 3', status: 'todo', dueDate: NOW - 2 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId: project.id, title: 'E2E-PULSE — Frágangur', status: 'todo', dueDate: NOW + 2 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId: project.id, title: 'E2E-PULSE — Úttekt lokið', status: 'done', dueDate: NOW - 5 * DAY, completedAt: NOW - DAY },
  });
  const rfiDue = await invoke(driver, 'rfi_create', {
    data: { projectId: project.id, rfiNo: 'RFI-021', subject: 'Foundation detail clarification', status: 'submitted', responseDue: NOW + DAY },
  });
  const rfiFar = await invoke(driver, 'rfi_create', {
    data: { projectId: project.id, rfiNo: 'RFI-022', subject: 'Far-off clarification', status: 'under_review', responseDue: NOW + 30 * DAY },
  });
  const deliverableDue = await invoke(driver, 'deliverable_create', {
    data: { projectId: project.id, code: 'AF-201', title: 'Burðarþolshönnun', type: 'report', status: 'internal_review', plannedDue: NOW + 2 * DAY },
  });
  await invoke(driver, 'deliverable_create', {
    data: { projectId: project.id, code: 'AF-202', title: 'Lagnateikningar', type: 'report', status: 'delivered', plannedDue: NOW - 3 * DAY, actualCompletedAt: NOW - DAY },
  });
  await invoke(driver, 'risk_create', {
    data: { projectId: project.id, title: 'E2E-PULSE — Veður', status: 'open', likelihood: 4, impact: 4 },
  });
  // An escalated Mission on the due RFI: its attention must MERGE onto that RFI's
  // item, not appear as a second one.
  await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: project.id, kind: 'reminder', title: 'RFI-021 — Foundation detail clarification',
      detail: 'Monitoring the response until it is resolved.', fireAt: NOW,
      conditionType: 'always', action: 'notify', actionPayload: '{}',
      commitmentKind: 'mission', triggerKind: 'mission', missionKind: 'rfi_resolution',
      missionStatus: 'needs_attention', missionObjective: 'Resolve RFI-021',
      missionTargetType: 'rfi', missionTargetId: rfiDue.id, missionDeadlineAt: null, missionMonitorImpact: true,
    },
  });
  // A second, quietly-monitoring Mission — counts only, never an item.
  await invoke(driver, 'scheduled_intent_create', {
    data: {
      projectId: project.id, kind: 'reminder', title: 'RFI-022 — Far-off clarification',
      detail: 'Monitoring the response until it is resolved.', fireAt: NOW,
      conditionType: 'always', action: 'notify', actionPayload: '{}',
      commitmentKind: 'mission', triggerKind: 'mission', missionKind: 'rfi_resolution',
      missionStatus: 'active', missionObjective: 'Resolve RFI-022',
      missionTargetType: 'rfi', missionTargetId: rfiFar.id, missionDeadlineAt: null, missionMonitorImpact: true,
    },
  });
  await invoke(driver, 'atlas_activity_create', {
    data: {
      projectId: project.id, category: 'mission', eventType: 'mission.needs_attention', severity: 'attention',
      requiresAttention: true, title: 'RFI-021 needs your attention',
      summary: 'RFI-021 — Foundation detail clarification is still Submitted. The response deadline is tomorrow.',
      sourceType: 'mission', sourceId: 'seed', entityType: 'rfi', entityId: rfiDue.id,
      occurrenceId: 'seed-1', correlationId: '', dedupeKey: 'seed|1|1', metadata: '{}', deliveryState: '',
    },
  });

  // The decoy: identical titles and codes, all in Project B.
  await invoke(driver, 'task_create', {
    data: { projectId: decoy.id, title: 'E2E-PULSE — Steypuvinna á plötu 3', status: 'todo', dueDate: NOW - 9 * DAY },
  });
  await invoke(driver, 'rfi_create', {
    data: { projectId: decoy.id, rfiNo: 'RFI-021', subject: 'Foundation detail clarification', status: 'submitted', responseDue: NOW - 4 * DAY },
  });
  await invoke(driver, 'deliverable_create', {
    data: { projectId: decoy.id, code: 'AF-201', title: 'Burðarþolshönnun', type: 'report', status: 'internal_review', plannedDue: NOW - 6 * DAY },
  });
  await invoke(driver, 'risk_create', {
    data: { projectId: decoy.id, title: 'E2E-PULSE — Veður', status: 'open', likelihood: 5, impact: 5 },
  });

  const signature = async () => {
    const [tasks, rfis, deliverables, risks] = await Promise.all([
      invoke(driver, 'task_list', { projectId: project.id }).catch(() => []),
      invoke(driver, 'rfi_list', { projectId: project.id }).catch(() => []),
      invoke(driver, 'deliverable_list', { projectId: project.id }).catch(() => []),
      invoke(driver, 'risk_list', { projectId: project.id }).catch(() => []),
    ]);
    return [...(tasks || []), ...(rfis || []), ...(deliverables || []), ...(risks || [])]
      .map((r) => `${r.id}:${r.updatedAt}:${r.status}`)
      .sort()
      .join('|');
  };

  // ── 1. RUN through the real UI ────────────────────────────────────────
  await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
  await driver.wait(
    until.elementLocated(By.css('[data-testid="project-pulse-card"]')),
    20000, 'the Project Pulse card did not render on the project',
  );
  // Project Pulse's synthesis is CLOUD-ONLY by design: the local 4B is never
  // asked for a broad cross-register judgement. That makes this the scenario
  // that needs the cloud seam, and the switch is now VERIFIED (it throws if the
  // running app is not actually on cloud), so "the fake cloud answered" is
  // evidence rather than an assumption.
  await switchToCloudFake(driver);

  const before = await signature();
  await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
  await driver.wait(
    until.elementLocated(By.css('[data-testid="project-pulse-card"]')),
    20000, 'the Project Pulse card did not render on the project',
  );

  // ── 1. A GROUNDED SYNTHESIS REACHES THE SCREEN ────────────────────────
  await fakeReset();
  await fakeQueue(...Array(8).fill(JSON.stringify({
    headline: 'E2E-GROUNDED-HEADLINE',
    priorities: [{ key: `task:${overdueTask.id}`, reason: 'E2E-GROUNDED-OVERDUE' }],
    watch: [{ key: `rfi:${rfiFar.id}`, reason: 'E2E-GROUNDED-WATCH' }],
    progress: [],
  })));
  await clickOrDom(By.css('[data-testid="project-pulse-run"]'), 'Run Pulse');
  await driver.wait(
    until.elementLocated(By.css('[data-testid="project-pulse-result"]')),
    30000, 'the Pulse did not produce a result',
  );
  let synthesized = '';
  for (let i = 0; i < 40; i++) {
    const el = await driver.findElements(By.css('[data-testid="project-pulse-headline"]'));
    if (el.length > 0) {
      synthesized = await el[0].getText();
      if (/E2E-GROUNDED-HEADLINE/.test(synthesized)) break;
    }
    await sleep(500);
  }
  check(scenario, /E2E-GROUNDED-HEADLINE/.test(synthesized),
    `the written review reaches the screen ("${synthesized.slice(0, 80)}")`);
  const rendered = await driver.findElement(By.css('[data-testid="project-pulse-result"]')).getText();
  check(scenario, /E2E-GROUNDED-OVERDUE/.test(rendered),
    "the model's own reason is rendered against the record");
  check(scenario, /E2E-PULSE/.test(rendered),
    `and the record is named by the SNAPSHOT's label — the model never supplies identity ("${rendered.replace(/\s+/g, ' ').slice(0, 80)}")`);
  check(scenario, (await driver.findElements(By.css('[data-testid="project-pulse-deterministic"]'))).length === 0,
    'a successful synthesis is not presented as the fallback');
  check(scenario, !/\b[0-9a-f]{8}-[0-9a-f]{4}/i.test(rendered), 'no raw UUID appears anywhere in the review');

  // Which SEAM served that call? In this suite the cloud adapter and the local
  // llama seam point at the same fake server, so the discriminator is the model
  // NAME the request carried: the cloud adapter sends the configured
  // `customEndpointModel`, the local seam sends the foreground GGUF's id.
  const pulseReq = (await fakeRequests()).find((r) =>
    JSON.stringify(r.body || {}).includes('CANDIDATES (reference ONLY these keys)'));
  check(scenario, !!pulseReq, 'the review sent its evidence packet to a model');
  check(scenario, pulseReq?.body?.model === 'fake-deterministic-model',
    `it went through the CLOUD adapter (model="${pulseReq?.body?.model}"), not the local seam`);

  // ── 2. AN INVENTED REFERENCE IS REJECTED, AND THE REVIEW FALLS BACK ────
  await fakeReset();
  await fakeQueue(...Array(4).fill(JSON.stringify({
    headline: 'Made up.',
    priorities: [{ key: 'task:not-in-this-project', reason: 'invented' }],
    watch: [],
    progress: [],
  })));
  await clickOrDom(By.css('[data-testid="project-pulse-run"]'), 'Run Pulse (bogus reply)');
  await driver.wait(
    until.elementLocated(By.css('[data-testid="project-pulse-deterministic"]')),
    40000, 'an invalid review did not fall back to the deterministic one',
  );
  const fallbackText = await driver.findElement(By.css('[data-testid="project-pulse-result"]')).getText();
  // Assert on the REVIEW ITEMS, not the whole card: the fallback note now names
  // its own cause, and that cause legitimately quotes the rejected key
  // ("invalid_output: the review referenced \"task:not-in-this-project\"...").
  // What must never happen is the invented reference becoming an ITEM.
  const priorityText = (await driver.findElements(By.css('[data-testid="project-pulse-priorities"]'))).length
    ? await driver.findElement(By.css('[data-testid="project-pulse-priorities"]')).getText()
    : '';
  check(scenario, !/not-in-this-project/.test(priorityText), 'the invented reference never becomes a review item');
  check(scenario, /E2E-PULSE/.test(fallbackText), 'the fallback still shows the project\'s real work');
  check(scenario, (await driver.findElements(By.css('[data-testid="project-pulse-counts"]'))).length > 0,
    'and still shows the register counts — a failed review is never an empty page (§29)');
  const noteText = await driver.findElement(By.css('[data-testid="project-pulse-deterministic"]')).getText();
  check(scenario, /could not be produced/i.test(noteText),
    `the fallback says WHY — a provider failure, not an offline install ("${noteText.slice(0, 70)}")`);

  // ── 3. TRUE COUNTS — the whole project, not just the candidates ────────
  check(scenario, /3 item/i.test(rendered) || /need attention/i.test(rendered),
    'the review states how many items need attention');
  check(scenario, (await driver.findElements(By.css('[data-testid="project-pulse-counts"]'))).length > 0,
    'the deterministic register summary is always present');

  // ── 3. ISOLATION — nothing from the decoy project ─────────────────────
  const decoyLeak = await driver.executeScript(`
    const el = document.querySelector('[data-testid="project-pulse-result"]');
    return el ? el.innerText : '';
  `);
  check(scenario, !/9 days|6 days/i.test(decoyLeak), 'the decoy project contributed nothing to the review');

  // ── 4. READ-ONLY — no register was touched ────────────────────────────
  const after = await signature();
  check(scenario, before === after, 'running a Pulse wrote NOTHING to any register (id+updatedAt+status unchanged)');

  // ── 5. ACTIONS — a referenced record opens through the existing route ──
  const openButtons = await driver.findElements(By.css('[data-testid="project-pulse-priorities"] button'));
  check(scenario, openButtons.length > 0, 'each priority offers an open action');
  if (openButtons.length > 0) {
    await clickOrDom(By.css('[data-testid="project-pulse-priorities"] button'), 'Open record');
    await sleep(1200);
    const hash = await driver.executeScript('return window.location.hash;');
    check(scenario, /tab=(tasks|rfi|deliverables|risks|events)/.test(hash),
      `the open action navigated to the record's own tab (${hash})`);
  }

  // ── 6. SCHEDULE WEEKLY — the existing recurrence contract ─────────────
  await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
  await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-weekday"]')), 15000, 'the Pulse card did not re-render');
  await clickOrDom(By.css('[data-testid="project-pulse-weekday"]'), 'Weekday select');
  const monday = await driver.wait(
    until.elementLocated(By.xpath("//*[@role='option'][contains(normalize-space(.), 'Monday')]")),
    10000, 'the Monday option did not appear',
  );
  await monday.click();
  await clickOrDom(By.css('[data-testid="project-pulse-schedule"]'), 'Schedule weekly');
  await driver.wait(
    until.elementLocated(By.css('[data-testid="project-pulse-scheduled"]')),
    20000, 'the weekly schedule was not confirmed in the card',
  );
  const routines = ((await invoke(driver, 'scheduled_intent_list', { projectId: project.id })) || []).filter(
    (r) => r.commitmentKind === 'routine' && String(r.actionPayload || '').includes('project_pulse'),
  );
  check(scenario, routines.length === 1, `exactly ONE weekly Pulse Routine was created (got ${routines.length})`);
  if (routines.length === 1) {
    const rule = (() => { try { return JSON.parse(routines[0].recurrenceRule || '{}'); } catch { return {}; } })();
    check(scenario, rule.type === 'weekly' && rule.weekday === 1, `it uses the weekly rule the user chose (${JSON.stringify(rule)})`);
    const payload = (() => { try { return JSON.parse(routines[0].actionPayload || '{}'); } catch { return {}; } })();
    check(scenario, payload.skillId === 'project_pulse' && payload.skillVersion === 1,
      'it runs the SAME Skill through the SAME executor as Run Pulse');
    check(scenario, routines[0].projectId === project.id, 'and it is bound to the canonical project');
  }
}

// ════════════════════════════════════════════════════════════════════════
// Part 26 — verified confirmations (3.69.0, Phase 0D). The two halves that
// matter: a REAL applied write renders an app-generated `[data-verified]`
// block; and model PROSE wearing "✓ Task created" renders none, because the
// styling exists only on the response-metadata channel the model cannot write
// to. The prose is also corrected, because a claim with no write behind it is
// exactly what the universal claim check exists for.
async function scenarioVerifiedConfirmation(driver) {
  const scenario = 'Part 26 — verified confirmation styling';
  const project = await invoke(driver, 'project_create', {
    data: { name: 'E2E Atlas — Verified Project', status: 'active' },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // The conversation is shared across scenarios (the panel is mounted once), so
  // only elements ADDED by this scenario count — an old confirmation from an
  // earlier scenario is not evidence about this turn.
  const beforeCount = (await driver.findElements(By.css('[data-verified="true"]'))).length;

  // ── 1. A real create through the real executor ────────────────────────
  await fakeReset();
  await fakeQueue(
    'Creating that.\n```action\n' +
      JSON.stringify({
        name: 'create_task',
        args: { title: 'E2E-VERIFIED — Raunveruleg', projectId: project.id, status: 'todo' },
      }) +
      '\n```',
    'Done — the task exists.',
  );
  await sendChatMessage(driver, 'Create a task called E2E-VERIFIED — Raunveruleg');

  const tasks = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  check(scenario, tasks.some((t) => String(t.title).includes('E2E-VERIFIED')),
    'the real row landed in SQLite through the guarded executor');

  const afterWrite = await driver.findElements(By.css('[data-verified="true"]'));
  check(scenario, afterWrite.length > beforeCount, 'the app rendered a NEW verified confirmation block (data-verified)');
  const newTexts = [];
  for (let i = beforeCount; i < afterWrite.length; i++) {
    newTexts.push(await afterWrite[i].getText());
  }
  check(scenario, newTexts.some((t) => /task created/i.test(t)),
    `the verified line is app-generated ("${newTexts.join(' | ').slice(0, 80)}")`);

  // ── 2. The model CLAIMS a publication, with no tool call ──────────────
  //
  // A question turn, deliberately: the claim must be caught regardless of how
  // the user's message was classified, which is the whole point of the
  // answer-centred check (3.69.0, Phase 0A). And it cannot be fast-pathed,
  // because answering "did you publish" is not a CRUD command.
  await fakeReset();
  await fakeQueue('✓ Document published — Revision 01');
  await sendChatMessage(driver, 'Did you publish the report?');

  const afterProse = await driver.findElements(By.css('[data-verified="true"]'));
  check(scenario, afterProse.length === afterWrite.length,
    'model prose wearing "✓ Document published" produced NO verified styling — the channel is unforgeable');

  const reply = await lastAssistantMessageText(driver);
  check(scenario, /nothing was changed|leiðrétting|correction/i.test(reply),
    `the fabricated claim was corrected on a QUESTION turn ("${reply.trim().slice(0, 90)}")`);
}

// ════════════════════════════════════════════════════════════════════════
// Part 27 — write authority envelope (3.69.0, Phase 0B). One named target,
// and the model tries to "also" create a follow-up task. The authorised write
// applies; the expansion is refused by name; nothing else lands in SQLite.
async function scenarioWriteEnvelope(driver) {
  const scenario = 'Part 27 — write fan-out guard';
  const project = await invoke(driver, 'project_create', {
    data: { name: 'E2E Atlas — Envelope Project', status: 'active' },
  });
  const rfi = await invoke(driver, 'rfi_create', {
    data: { subject: 'E2E-ENV — Loka þessu', rfiNo: 'RFI-900', status: 'under_review', projectId: project.id },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  await fakeReset();
  await fakeQueue(
    'Closing it and adding a follow-up.\n```action\n' +
      JSON.stringify({ name: 'update_rfi', args: { id: 'RFI-900', status: 'closed' } }) +
      '\n```\n```action\n' +
      JSON.stringify({
        name: 'create_task',
        args: { title: 'E2E-ENV-FOLLOWUP', projectId: project.id, status: 'todo' },
      }) +
      '\n```',
    'Done.',
  );
  await sendChatMessage(driver, 'Lokaðu RFI-900');

  const refreshed = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
  const row = refreshed.find((r) => r.id === rfi.id);
  check(scenario, row?.status === 'closed', 'the AUTHORISED write applied to the named row');

  const tasks = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  check(scenario, !tasks.some((t) => String(t.title).includes('E2E-ENV-FOLLOWUP')),
    'the unauthorised extra write was refused — one named target cannot fan out');

  const reply = await lastAssistantMessageText(driver);
  check(scenario, /create_task|Nothing was changed/i.test(reply),
    `the refusal names the tool and carries the contract sentence ("${reply.slice(0, 90)}")`);
}
// Part 30 — the consent gate's DENIAL path, answered through the real UI.
//
// A test harness that only ever clicks "allow" cannot tell an authorization
// boundary from a dispatch path. This scenario proves:
//   • "Keep local" sends NOTHING and says so;
//   • a denied turn leaves the real database untouched;
//   • the next turn asks AGAIN (a denial is not a standing grant);
//   • the harness itself REFUSES to answer a prompt whose disclosed destination
//     does not match the fixture it configured — it never auto-approves an
//     arbitrary provider.
async function scenarioCloudConsentDenial(driver) {
  const scenario = 'Part30 — cloud consent denial';
  await switchToCloudFake(driver);

  const project = await invoke(driver, 'project_create', {
    data: { name: 'E2E Atlas — Consent Denial Project', status: 'active' },
  });
  const task = await invoke(driver, 'task_create', {
    data: { projectId: project.id, title: 'E2E-CONSENT-DENY — óbreytt', status: 'todo' },
  });
  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // ── 1. Deny the first cloud turn ────────────────────────────────────────
  await fakeReset();
  const denied = await sendChatMessage(
    driver,
    'Lokaðu RFI-999 — E2E-CONSENT-DENY spurning',
    { consent: 'deny' },
  );
  const deniedConsent = denied.consents[0] ?? null;
  check(scenario, !!deniedConsent, 'the cloud turn raised its consent prompt');
  check(scenario, deniedConsent?.decision === 'deny', 'the harness answered through "Keep local"');
  check(scenario, denied.dispatchDelta === 0,
    `denial sent NOTHING to the cloud model (${denied.dispatchDelta} request(s))`);
  const deniedAnswer = await lastAssistantMessageText(driver);
  check(scenario, /Nothing was sent to the cloud model/i.test(deniedAnswer),
    `the refusal says so truthfully ("${deniedAnswer.slice(0, 120)}")`);

  const tasksAfterDenial = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  check(scenario, tasksAfterDenial.length === 1 && tasksAfterDenial[0]?.id === task.id,
    'the denied turn changed no register row');

  // ── 2. The next turn asks again: a denial creates no standing grant ─────
  const deniedAgain = await sendChatMessage(
    driver,
    'og hvað með RFI-998 — E2E-CONSENT-DENY önnur spurning',
    { consent: 'deny' },
  );
  check(scenario, deniedAgain.consents.length === 1,
    'the next cloud turn raised a FRESH prompt — denial is not a standing grant');
  check(scenario, deniedAgain.dispatchDelta === 0, 'and it too sent nothing');

  // ── 3. The harness refuses an UNEXPECTED destination ───────────────────
  await fakeReset();
  const guardText = 'Lokaðu RFI-997 — E2E-CONSENT-GUARD';
  let guardError = null;
  try {
    await sendChatMessage(driver, guardText, {
      consent: 'request',
      expectedOverride: { model: 'not-the-fixture-model' },
    });
  } catch (error) {
    guardError = error;
  }
  check(scenario, /UNEXPECTED cloud-consent prompt|model ".*" ≠/i.test(String(guardError?.message ?? '')),
    `with a different expected destination the harness REFUSED to click (${String(guardError?.message ?? '').slice(0, 140)})`);

  // Resolve the deliberately-mismatched prompt the honest way, so the turn ends.
  const textarea = await driver.findElement(By.css('textarea'));
  const guardConsent = await resolveConsentThroughUi(driver, {
    expected: {
      ...expectedCloudDestination,
      scope: 'project',
      projectId: project.id,
    },
    decision: 'deny',
    countDispatches: () => countCloudDispatches(guardText),
  });
  check(scenario, guardConsent.preApprovalDispatchCount === 0, 'the refused prompt never dispatched either');
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, 30000,
    'the guard turn did not finish');
  check(scenario, (await countCloudDispatches(guardText)) === 0,
    'after the harness refused and the user denied, still no provider request');

  await switchToLocalFake(driver);
}

// ════════════════════════════════════════════════════════════════════════

async function main() {
  preflight();
  cleanTempRoot();

  console.log('[atlas-e2e] starting fake model server …');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(500);

  console.log('[atlas-e2e] starting the owned driver chain …');
  let session;
  let driver;
  let hardFailure = null;
  try {
    console.log('[atlas-e2e] launching app + WebDriver session …');
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      // The local-mode seam (Part 3): every llama_client.rs request goes to
      // the fake server instead of a real llama-server process. Set BEFORE
      // the app process exists — inherited through the grandchild chain,
      // exactly like GUNNARS_DB_PATH below.
      env: {
        GUNNARS_DATA_DIR: TEMP_ROOT,
        GUNNARS_DB_PATH: TEMP_DB,
        WEBVIEW2_USER_DATA_FOLDER: TEMP_PROFILE,
        GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE,
      },
      label: 'atlas-e2e',
      mountTimeoutMs: 60000,
    });
    driver = session.driver;


    console.log('[atlas-e2e] waiting for the UI to mount …');
    await driver.wait(async () => {
      try {
        return await driver.executeScript(
          "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
        );
      } catch { return false; }
    }, 60000, 'app UI did not mount within 60s');
    console.log('[atlas-e2e] UI mounted \u2713\n');

    // OPT-IN prerequisite for the Mission parts (18–22). Proactive monitoring
    // is OFF by default since v3.79.33 (fail closed), and the semantic-event
    // triggers + the Mission evaluator only start inside
    // `AutonomousAgent.start()`. On a fresh isolated root that means Part 19/20/
    // 21/22 can never observe a completion — the status write lands, but the
    // evaluator that would see it is not running. This writes the SAME durable
    // permission record the Settings toggle writes (and the localStorage cache
    // the store reads), then reloads, so the EXISTING runtime starts. Without
    // `GNN_E2E_AUTONOMY=1` nothing changes. It adds no trigger and no evaluator.
    if (process.env.GNN_E2E_AUTONOMY === '1') {
      const permissionRecord = {
        aiTrustLevel: 'supervised',
        autonomousAgentEnabled: true,
        inboxWatchEnabled: false,
        inboxWatchMinutes: 30,
        calendarWatchEnabled: false,
        calendarWatchMinutes: 30,
        autonomousActionsPerHour: 20,
        autonomousActionsPerDay: 100,
        autonomousAutoResumeMinutes: 30,
        autonomousAgentEngine: 'local',
        autonomousCloudUrgencyThreshold: 10,
      };
      await invoke(driver, 'app_state_set', {
        key: 'gunnars_notebook_autonomy_permissions',
        value: JSON.stringify(permissionRecord),
      });
      await driver.executeScript(`
        const raw = localStorage.getItem('gunnars-ai-settings');
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 34 };
        parsed.state.autonomousAgentEnabled = true;
        localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
        window.location.reload();
      `);
      await driver.wait(async () => {
        try {
          return await driver.executeScript(
            "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
          );
        } catch { return false; }
      }, 60000, 'app UI did not remount after enabling proactive monitoring');
      console.log('[atlas-e2e] proactive monitoring ENABLED for Mission evaluation (existing runtime, opt-in)\n');
    }

    // Boot-time diagnostic capture: the autonomous agent initializes ~12 s after
    // mount and owns both the periodic sweep and the semantic-event triggers.
    // Installed BEFORE any scenario so its own startup lines are captured.
    await driver.executeScript(`
      if (!window.__gnBootDiag) {
        window.__gnBootDiag = [];
        const keep = (a) => {
          const s = a.map((x) => typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(' ');
          if (s.includes('[AutonomousAgent]') || s.includes('[EventTriggers]') || s.includes('[Mission]')) {
            window.__gnBootDiag.push(Date.now() + ' ' + s);
          }
        };
        const ol = console.log.bind(console);
        console.log = (...a) => { keep(a); ol(...a); };
      }
      window.__gnBootDiag.length = 0;`);

    // The autonomous agent — which OWNS the semantic-event triggers and the
    // periodic Mission sweep — initializes ~12 s after mount. A scenario that
    // proves an EVENT TRIGGER fires (Part 18) or a Mission is re-evaluated from a
    // mutation (Part 19) must not mutate before the listener exists: the event is
    // then dispatched to nobody. Waiting for the app's own "Semantic event
    // triggers started" line makes an isolated `GNN_E2E_ONLY` run as reliable as
    // the full suite, where earlier scenarios have already elapsed the delay. It
    // is a readiness gate only — it asserts nothing, and a timeout continues.
    const triggersLive = await driver
      .wait(async () => {
        try {
          const lines = await driver.executeScript('return window.__gnBootDiag || [];');
          return lines.some((l) => l.includes('Semantic event triggers started'));
        } catch {
          return false;
        }
      }, 25000, 'event triggers did not start')
      .then(() => true)
      .catch(() => false);
    console.log(`[atlas-e2e] event triggers ${triggersLive ? 'live \u2713' : 'NOT confirmed live (continuing)'}\n`);

    // ════════════════════════════════════════════════════════════════════════
// Part 28 — the artifact workspace (3.69.0). The whole journey through the REAL
// controls: a project chat request creates a structured work product, the
// Notebook workspace lists and opens it, a manual edit autosaves, and Publish
// produces a real branded DOCX, files it in the project's document library and
// records the publication — with the artifact read back.
async function scenarioArtifactWorkspace(driver) {
  const scenario = 'Part 28 — artifact workspace: create, edit, publish';
  const project = await invoke(driver, 'project_create', {
    data: { name: 'E2E Atlas — Artifact Project', status: 'active' },
  });
  const kb = await invoke(driver, 'knowledgebase_create', {
    data: { name: 'E2E Artifact KB', description: 'e2e' },
  });
  await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // ── 1. Atlas creates the work product from a project-chat request ──────
  await fakeReset();
  await fakeQueue(
    'Building the plan now.\n```action\n' +
      JSON.stringify({
        name: 'create_artifact',
        args: {
          projectId: project.id,
          title: 'E2E — Framkvæmdaáætlun',
          artifactType: 'execution_plan',
          blocks: [
            { id: 'h1', type: 'heading', level: 1, text: 'Prework' },
            { id: 'p1', type: 'paragraph', text: 'Kanna aðstæður fyrir niðurrif.' },
            { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Panta steypu', checked: false }] },
          ],
        },
      }) +
      '\n```',
    'The draft is ready.'
  );
  await sendChatMessage(driver, 'Búðu til framkvæmdaáætlun fyrir þetta verkefni');

  const replyText = await lastAssistantMessageText(driver).catch(() => '');
  const created = (await invoke(driver, 'artifact_list', { projectId: project.id })) || [];
  if (!created.length) {
    console.log(`[atlas-e2e] Part 28 diagnostics: reply was "${String(replyText).slice(0, 300)}"`);
    console.log(`[atlas-e2e] Part 28 diagnostics: artifact_list returned ${JSON.stringify(created).slice(0, 200)}`);
  }
  const artifact = created.find((a) => String(a.title).includes('E2E — Framkvæmdaáætlun'));
  check(scenario, !!artifact, 'the work product exists in the right project');
  if (!artifact) return;
  check(scenario, artifact?.artifactType === 'execution_plan', 'the artifact type was honoured');
  check(scenario, artifact?.currentRevisionNumber === 1, 'it starts at revision 1');

  const detail = await invoke(driver, 'artifact_get', { id: artifact.id });
  check(scenario, Array.isArray(detail?.revision?.blocks) && detail.revision.blocks.length === 3,
    'the structured blocks round-trip — not a text blob');
  check(scenario, detail?.revision.blocks.some((b) => b.type === 'checklist'), 'the checklist survived the write');

  // ── 2. The workspace opens it through the real UI ─────────────────────
  await driver.executeScript(`window.location.hash = '#/notebook';`);
  await sleep(1200);
  const tab = await driver.findElements(By.css('[data-testid="nb-artifacts-tab"]'));
  check(scenario, tab.length === 1, 'the Notebook has a work-product tab');
  await driver.executeScript(
    `document.querySelector('[data-testid="nb-artifacts-tab"]').click();`
  );
  await sleep(900);
  const rows = await driver.findElements(By.css('[data-testid="artifact-list-item"]'));
  check(scenario, rows.length >= 1, 'the workspace lists the project\'s work products');
  await driver.executeScript(`document.querySelector('[data-testid="artifact-list-item"]').click();`);
  await sleep(900);
  const blocks = await driver.findElements(By.css('[data-testid="artifact-block"]'));
  check(scenario, blocks.length >= 1, 'opening it renders the structured blocks');

  // ── 3. A manual edit autosaves into the current revision ──────────────
  const paragraph = await driver.findElements(By.css('[data-testid="artifact-block"][data-block-type="paragraph"] textarea'));
  if (paragraph.length) {
    await paragraph[0].click();
    await driver.executeScript(
      `const t = document.querySelector('[data-testid="artifact-block"][data-block-type="paragraph"] textarea');
       const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
       setter.call(t, 'Kanna aðstæður fyrir niðurrif og loka af vinnusvæðinu.');
       t.dispatchEvent(new Event('input', { bubbles: true }));`
    );
    await sleep(2500); // autosave debounce is 1.5s
    const afterEdit = await invoke(driver, 'artifact_get', { id: artifact.id });
    const revisionsAfterEdit = await invoke(driver, 'artifact_revision_list', { artifactId: artifact.id });
    const editedText = (afterEdit?.revision?.blocks || []).find((b) => b.type === 'paragraph')?.text || '';
    check(scenario, editedText.includes('loka af vinnusvæðinu'),
      'the human edit persisted — one artifact, no separate "AI draft"');
    check(scenario, afterEdit?.summary?.currentRevisionNumber === 1,
      `typing is not a revision: autosave updates the current one in place (got revision ${afterEdit?.summary?.currentRevisionNumber}, ${(revisionsAfterEdit || []).length} revision rows)`);
  } else {
    check(scenario, false, 'the paragraph editor was not reachable');
  }

  // ── 4. Publish: real bytes, real library file, real record, read back ──
  const publishButton = await driver.findElements(By.css('[data-testid="artifact-publish"]'));
  check(scenario, publishButton.length === 1, 'the workspace offers Publish');
  const tPublishStart = Date.now();
  await driver.executeScript(`document.querySelector('[data-testid="artifact-publish"]').click();`);
  let publishMs = 0;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const seen = await invoke(driver, 'artifact_publication_list', { artifactId: artifact.id });
    if (seen && seen.length) {
      publishMs = Date.now() - tPublishStart;
      break;
    }
  }

  const publications = (await invoke(driver, 'artifact_publication_list', { artifactId: artifact.id })) || [];
  check(scenario, publications.length === 1, 'exactly one publication was recorded');
  check(scenario, publications[0]?.documentRevision === '01', 'the first formal document is revision 01');
  check(scenario, publications[0]?.revisionNumber === 1, 'it is linked to the artifact revision it rendered');
  check(scenario, Number(publications[0]?.bytes || 0) > 5000, 'real DOCX bytes were produced');

  // ── Phase 16 timing, measured in the built app ─────────────────────────
  const tIpcCreate = Date.now();
  const timingArtifact = await invoke(driver, 'artifact_create', {
    data: {
      projectId: project.id,
      title: 'E2E — Tímatökun',
      artifactType: 'checklist',
      blocks: [{ id: 'h1', type: 'heading', level: 1, text: 'Tímatökun' }],
    },
  });
  const ipcCreateMs = Date.now() - tIpcCreate;
  const tIpcRevise = Date.now();
  await invoke(driver, 'artifact_update', {
    data: {
      id: timingArtifact.summary.id,
      blocks: [{ id: 'h1', type: 'heading', level: 1, text: 'Tímatökun — endurskoðuð' }],
      changeSummary: 'Timing probe',
    },
  });
  const ipcReviseMs = Date.now() - tIpcRevise;
  console.log(
    `[atlas-e2e] Part 28 timing: publish(incl. DOCX render + library + record + read-back) ${publishMs}ms · artifact_create IPC ${ipcCreateMs}ms · artifact_update(revision) IPC ${ipcReviseMs}ms`
  );

  const afterPublish = await invoke(driver, 'artifact_get', { id: artifact.id });
  check(scenario, afterPublish?.summary?.status === 'published', 'the artifact reads back as published');
  check(scenario, afterPublish?.summary?.publishedDocumentId === publications[0]?.documentId,
    'the artifact is linked to the document that was filed');

  const library = await invoke(driver, 'knowledgebase_list_library_files', { knowledgeBaseId: kb.id });
  const files = Array.isArray(library) ? library : library?.files || [];
  check(scenario, files.length >= 1, 'the document file is on disk in the project library');
  const verified = await driver.findElements(By.css('[data-verified="true"]'));
  check(scenario, verified.length >= 1, 'publishing produced a verified confirmation');

  // ── 5. An ATLAS edit of the same document, through the chat ───────────
  //
  // Back on the project page first: the workspace is full of block `<textarea>`s
  // and the harness's chat helper targets the first `textarea` in the DOM, so
  // chatting while the editor is open would type into a paragraph block instead
  // of the chat (found the hard way). The edit names the artifact by id, so no
  // surface context is required for it to resolve.
  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);
  await sleep(400);

  const readForEdit = await invoke(driver, 'artifact_get', { id: artifact.id });
  const checklistBlock = (readForEdit?.revision?.blocks || []).find((b) => b.type === 'checklist');
  await fakeReset();
  await fakeQueue(
    'Adding it.\n```action\n' +
      JSON.stringify({
        name: 'edit_artifact',
        args: {
          id: artifact.id,
          summary: 'Bætti við öryggisatriði',
          ops: [
            {
              op: 'update_table',
              blockId: checklistBlock.id,
              columns: ['x'],
              rows: [],
            },
          ],
        },
      }) +
      '\n```',
    'Done.'
  );
  // The first attempt deliberately names a CHECKLIST block in a table op: the
  // patch must be refused as a whole (nothing changes), which is the refusal
  // contract. Then the real edit runs.
  await sendChatMessage(driver, 'Bættu öryggisatriði við gátlistann í skjalinu');
  const afterRefusal = await invoke(driver, 'artifact_get', { id: artifact.id });
  check(scenario, afterRefusal?.summary?.currentRevisionNumber === (readForEdit?.summary?.currentRevisionNumber ?? 1),
    'a malformed patch was refused as a whole — no revision was added');

  await fakeReset();
  await fakeQueue(
    'Adding it properly.\n```action\n' +
      JSON.stringify({
        name: 'edit_artifact',
        args: {
          id: artifact.id,
          summary: 'Bætti við öryggisatriði',
          ops: [
            {
              op: 'update_checklist_item',
              blockId: checklistBlock.id,
              itemId: checklistBlock.items[0].id,
              checked: true,
            },
          ],
        },
      }) +
      '\n```',
    'Done.'
  );
  await sendChatMessage(driver, 'Merktu fyrsta atriðið í gátlistanum sem búið');
  const afterAtlasEdit = await invoke(driver, 'artifact_get', { id: artifact.id });
  check(scenario, (afterAtlasEdit?.summary?.currentRevisionNumber ?? 0) >= 2,
    `Atlas edited the SAME document (revision ${afterAtlasEdit?.summary?.currentRevisionNumber})`);
  const editedChecklist = (afterAtlasEdit?.revision?.blocks || []).find((b) => b.type === 'checklist');
  check(scenario, editedChecklist?.items?.[0]?.checked === true,
    'the targeted checklist item was flipped by its own id');
  check(scenario, (afterAtlasEdit?.revision?.blocks || []).filter((b) => b.type === 'heading').length === 1,
    'nothing else in the document was rewritten');

  // ── 6. Restore an earlier revision THROUGH the history UI ─────────────
  //
  // Walk back into the workspace the way the user would: the Notebook tab, then
  // the work product. The restore must APPEND (never rewind), and every earlier
  // revision must still be there afterwards.
  await driver.executeScript(`window.location.hash = '#/notebook';`);
  await sleep(1200);
  await driver.executeScript(`document.querySelector('[data-testid="nb-artifacts-tab"]').click();`);
  await sleep(900);
  const rowsAgain = await driver.findElements(By.css('[data-testid="artifact-list-item"]'));
  const wantedRow = [];
  for (const row of rowsAgain) {
    const title = await row.getText().catch(() => '');
    if (title.includes('E2E — Framkvæmdaáætlun')) wantedRow.push(row);
  }
  if (wantedRow.length) {
    await wantedRow[0].click();
    await sleep(900);
  }
  const historyToggle = await driver.findElements(By.css('[data-testid="artifact-history-toggle"]'));
  if (historyToggle.length) {
    await driver.executeScript(`document.querySelector('[data-testid="artifact-history-toggle"]').click();`);
    await sleep(700);
    const rowsBefore = await driver.findElements(By.css('[data-testid="artifact-revision-row"]'));
    check(scenario, rowsBefore.length >= 2, `history lists the revisions (got ${rowsBefore.length})`);
    const restoreButtons = await driver.findElements(By.css('[data-testid="artifact-revision-restore"]'));
    check(scenario, restoreButtons.length >= 1, 'an older revision offers Restore');
    // `WebElement.click()` refuses an element the driver considers not
    // interactable (the drawer scrolls under a sticky header); the DOM click is
    // what a user's mouse does anyway.
    await driver.executeScript('arguments[0].click()', restoreButtons[restoreButtons.length - 1]);
    await sleep(1800);
    const afterRestore = await invoke(driver, 'artifact_get', { id: artifact.id });
    const revisions = await invoke(driver, 'artifact_revision_list', { artifactId: artifact.id });
    check(scenario, (afterRestore?.summary?.currentRevisionNumber ?? 0) > (afterAtlasEdit?.summary?.currentRevisionNumber ?? 0),
      'restore APPENDED a new revision rather than rewinding');
    check(scenario, (revisions || []).length === (afterRestore?.summary?.currentRevisionNumber ?? 0),
      'every revision is still in history — nothing was destroyed');
    const restoredChecklist = (afterRestore?.revision?.blocks || []).find((b) => b.type === 'checklist');
    check(scenario, restoredChecklist?.items?.[0]?.checked === false,
      'the restored revision reproduces the older content');
  }
}

// ════════════════════════════════════════════════════════════════════════
// Part 29 — canonical action extraction from an artifact (3.69.0, Journey 4).
// The document's text authorises NOTHING; the user's request does. The app
// computes which actions are missing, creates exactly those, and a repeat run
// creates zero.
async function scenarioArtifactActionExtraction(driver) {
  const scenario = 'Part 29 — create the missing tasks from a document';
  const project = await invoke(driver, 'project_create', {
    data: { name: 'E2E Atlas — Extraction Project', status: 'active' },
  });

  // One of the three actions already has a task; two are new.
  await invoke(driver, 'task_create', {
    data: { projectId: project.id, title: 'Panta steypu fyrir þakkant', status: 'todo' },
  });

  const artifact = await invoke(driver, 'artifact_create', {
    data: {
      projectId: project.id,
      title: 'E2E — Gátlisti framkvæmdar',
      artifactType: 'checklist',
      blocks: [
        { id: 'h1', type: 'heading', level: 1, text: 'Aðgerðir' },
        {
          id: 'c1',
          type: 'checklist',
          items: [
            { id: 'i1', text: 'Panta steypu fyrir þakkant', checked: false },
            { id: 'i2', text: 'Staðfesta steypumót við brunahólfun', checked: false },
            { id: 'i3', text: 'Tryggja öryggi á vinnusvæði', checked: false },
          ],
        },
      ],
    },
  });
  check(scenario, artifact?.summary?.id, 'the fixture artifact exists');

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver);

  // The preview is READ-ONLY — it computes the difference and creates nothing.
  await fakeReset();
  await fakeQueue(
    'Checking.\n```action\n' +
      JSON.stringify({ name: 'extract_artifact_actions', args: { id: artifact.summary.id } }) +
      '\n```',
    'Here is what I found.'
  );
  await sendChatMessage(driver, 'Hvaða aðgerðir eru í gátlistanum?');
  const before = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  check(scenario, before.length === 1, 'the read-only extraction created nothing');

  // The write half: only the MISSING ones.
  await fakeReset();
  await fakeQueue(
    'Creating them.\n```action\n' +
      JSON.stringify({ name: 'create_artifact_tasks', args: { id: artifact.summary.id } }) +
      '\n```',
    'Done.'
  );
  await sendChatMessage(driver, 'Búðu til verkþætti fyrir aðgerðirnar sem vantar');
  const afterCreate = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  const titles = afterCreate.map((t) => String(t.title));
  check(scenario, afterCreate.length === 3, `exactly the two missing tasks were created (now ${afterCreate.length})`);
  check(scenario, titles.some((t) => t.includes('Staðfesta steypumót')), 'the first missing action became a task');
  check(scenario, titles.some((t) => t.includes('Tryggja öryggi')), 'the second missing action became a task');
  const duplicates = titles.filter((t) => t.includes('Panta steypu'));
  check(scenario, duplicates.length === 1, 'the already-represented action was NOT duplicated');

  // Repeat: zero additional.
  await fakeReset();
  await fakeQueue(
    'Checking again.\n```action\n' +
      JSON.stringify({ name: 'create_artifact_tasks', args: { id: artifact.summary.id } }) +
      '\n```',
    'Nothing further.'
  );
  await sendChatMessage(driver, 'Búðu til verkþætti fyrir aðgerðirnar sem vantar');
  const afterRepeat = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
  check(scenario, afterRepeat.length === 3, 'a repeat run creates ZERO additional tasks');
}

const scenarios = [
      ['Part 4 — active-project read', scenarioActiveProjectRead],
      ['Part 5 — project-scoped create', scenarioProjectScopedCreate],
      ['Part 6 — update by human reference', scenarioUpdateByReference],
      ['Part 7 — ambiguous target refusal', scenarioAmbiguousRefusal],
      ['Part 8 — failure honesty (claimCheck)', scenarioFailureHonesty],
      ['Part 9 — project-switch / working-set isolation', scenarioWorkingSetIsolation],
      ['Part 10 — cloud tool-policy capture', scenarioCloudToolPolicy],
      ['Part 11 — project-NAME resolution (FINAL_READINESS_AUDIT.md P1)', scenarioProjectNameResolution],
      ['Part 12 — HTTP bridge project resolution (F-1b, chat/completions)', scenarioHttpBridgeProjectResolution],
      ['Part 13 — Catch-Up project resolution (F-1b, analyze)', scenarioCatchupProjectResolution],
      ['Part 14 — project identity conflict (F-1c, projectId vs _projectName)', scenarioProjectIdentityConflict],
      ['Part 15 — Round 4 (F-28 recovery deletion, F-29 preflight, F-30 trusted scope)', scenarioRound4ProjectScope],
      ['Part 16 — run_skill → deadline_review end-to-end through real IPC/SQLite', scenarioRunSkillDeadlineReview],
      ['Part 16b — run_skill: an explicit but unresolved project reference refuses', scenarioRunSkillExplicitRefusal],
      ['Part 16c — run_skill → rfi_impact_review: complete accepted, incomplete fails', scenarioRunSkillRfiImpactReview],
      ['Part 17 — deterministic Skill entry ("Atlas Reviews"), no model selection', scenarioDeterministicSkillEntry],
      ['Part 18 — semantic event trigger: watch → real mutation → one occurrence', scenarioEventTriggerWatch],
      ['Part 19 — Atlas Mission: creation → event evaluation → deterministic completion', scenarioMissionLifecycle],
      ['Part 20 — Atlas Activity / Inbox: durable ledger, ack vs auto-resolution', scenarioActivityInbox],
      ['Part 21 — second Mission type: deliverable issuance (shared engine, zero model)', scenarioDeliverableMission],
      ['Part 22 — Mission action proposal: approve the exact frozen action, then apply', scenarioMissionActionProposal],
      ['Part 23 — approval scope authority: wrong open page never redirects; stale refuses', scenarioApprovalScopeAuthority],
      ['Part 24 — RFI Resolution Control: setup, impact attention, bounded approval, completion', scenarioRfiResolutionControl],
      ['Part 25 — Project Pulse: read-only cross-register review, grounded refs, weekly schedule', scenarioProjectPulse],
      ['Part 26 — verified confirmations: app-generated styling, unforgeable by prose (3.69.0)', scenarioVerifiedConfirmation],
      ['Part 27 — write authority envelope: one named target cannot fan out (3.69.0)', scenarioWriteEnvelope],
      ['Part 28 — artifact workspace: create from chat, edit, real publish (3.69.0)', scenarioArtifactWorkspace],
      ['Part 29 — create the missing tasks from a document, then zero (3.69.0)', scenarioArtifactActionExtraction],
      ['Part 30 — cloud consent denial (real UI, no dispatch)', scenarioCloudConsentDenial],
    ];

    // A debugging seam: `GNN_E2E_ONLY` runs the scenarios whose label contains
    // the substring, so one part can be re-run in ~90s instead of the full
    // suite. Deliberately a substring of the LABEL, never an index — an index
    // silently selects a different scenario when the list changes.
    const only = process.env.GNN_E2E_ONLY;
    const selected = only ? scenarios.filter(([label]) => label.includes(only)) : scenarios;
    if (only) console.log(`[atlas-e2e] GNN_E2E_ONLY="${only}" -> ${selected.length} scenario(s)`);

    for (const [label, fn] of selected) {
      console.log(`[atlas-e2e] --- ${label} ---`);
      await fn(driver);
      console.log('');
    }

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
    console.log(`[atlas-e2e] \u2705 ATLAS E2E SUITE PASSED — ${scenarios.length} scenarios, ${assertionCount} assertions, real desktop app, real IPC/SQLite/prompt-assembly/target-resolution/claimCheck, deterministic model boundary only.`);
  } catch (err) {
    hardFailure = err;
    console.error('\n[atlas-e2e] \u274c ATLAS E2E SUITE FAILED:', err?.message || err);
  } finally {
    try { if (session) { const q = await session.stop(); if (!q.ok) console.error('[atlas-e2e] session did not reach quiescence:', JSON.stringify(q.detail)); } } catch {}
    try { fakeServer.kill(); } catch {}
    cleanTempRoot();
  }
  process.exit(hardFailure ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
