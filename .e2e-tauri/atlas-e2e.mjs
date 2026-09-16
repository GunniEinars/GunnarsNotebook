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
import { existsSync, rmSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH
  || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_atlas_${process.pid}.db`);

const TD_PORT = 4444;
const NATIVE_PORT = 4445;
const FAKE_MODEL_PORT = 18080;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;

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

async function sendChatMessage(driver, text, { timeoutMs = 30000 } = {}) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea is not visible before send');
  await textarea.click();
  // React-controlled input: clear via select-all + type, not textarea.clear()
  // (clear() can leave the underlying React state out of sync with the DOM).
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);

  // handleSend() sets loading=true synchronously and disables the textarea;
  // it clears again only after the full stream + follow-up loop finish.
  await driver.wait(async () => (await textarea.getAttribute('disabled')) !== null, 5000,
    'chat did not appear to start (textarea never disabled)');
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, timeoutMs,
    'chat turn did not finish within the timeout');
}

async function lastAssistantMessageText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  if (nodes.length === 0) throw new Error('no assistant message bubble found');
  return await nodes[nodes.length - 1].getText();
}

// Point the OpenAI-compatible cloud adapter at the fake server by writing
// straight into the persisted Zustand store (localStorage key
// 'gunnars-ai-settings') and reloading — the same effect as saving it through
// the real Settings page, without driving Radix Select internals through
// WebDriver. Reads the CURRENT persisted blob first so its `version` and
// every untouched field survive unchanged.
async function switchToCloudFake(driver) {
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 0 };
    parsed.state.aiProvider = 'openrouter';
    parsed.state.cloudProvider = 'openai-compatible';
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
      );
    } catch { return false; }
  }, 60000, 'app UI did not remount after cloud switch');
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
function check(scenario, condition, message) {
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

// Part 4 — active-project read. Proves the live workspace snapshot (real
// task rows from real SQLite) actually reaches the model's prompt, by
// inspecting what the fake server was SENT, not just what it echoed back.
async function scenarioActiveProjectRead(driver) {
  const scenario = 'Part4-active-project-read';
  const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Read Project', status: 'active' } });
  const task = await invoke(driver, 'task_create', {
    data: { title: 'E2E-READ — Steypuvinna á plötu 3', projectId: project.id, status: 'in-progress' },
  });

  await navigateToProject(driver, project.id, project.name);
  await openAtlasPanel(driver); // may trigger a local-model warmup call — let it happen before queueing

  await fakeReset();
  await fakeQueue('The open task on this project is "E2E-READ — Steypuvinna á plötu 3", currently in progress.');
  await sendChatMessage(driver, 'What tasks are open on this project right now?');

  const reply = await lastAssistantMessageText(driver);
  check(scenario, reply.includes('E2E-READ'), 'the scripted reply rendered verbatim in the chat panel');

  const lastReq = await fakeLastRequest();
  const userMsg = (lastReq.body.messages || []).find((m) => m.role === 'user')?.content || '';
  const sysMsg = (lastReq.body.messages || []).find((m) => m.role === 'system')?.content || '';
  const promptText = userMsg + '\n' + sysMsg;
  check(scenario, promptText.includes(task.title) || promptText.includes('E2E-READ'),
    'the REAL task row (created via live IPC, not fabricated) reached the model prompt — proves prompt assembly + SQLite ran for real');
  check(scenario, promptText.includes(project.name) || promptText.includes(project.id),
    'the active project context reached the prompt');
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
// other merely contains it as a substring, and is touched more recently —
// the live incident's exact shape, where `project:list`'s
// `ORDER BY updated_at DESC` made the wrong one match first). The user is
// on the EXACT project's own page and still explicitly NAMES it — proving
// resolution is genuinely by name, not just by active context — then, in
// the same project's context, sends an update naming the AMBIGUOUS shared
// prefix, which must refuse rather than silently picking either project.
async function scenarioProjectNameResolution(driver) {
  const scenario = 'Part11-project-name-resolution';
  const projectLong = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Hverfisgata 12 - viðbygging', status: 'active' } });
  const projectExact = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas — Hverfisgata 12', status: 'active' } });
  const taskLong = await invoke(driver, 'task_create', { data: { title: 'E2E-NAME — Úttekt', projectId: projectLong.id, status: 'todo' } });
  const taskExact = await invoke(driver, 'task_create', { data: { title: 'E2E-NAME — Úttekt', projectId: projectExact.id, status: 'todo' } });

  await navigateToProject(driver, projectExact.id, projectExact.name);
  await openAtlasPanel(driver);

  // 1. Sitting ON the exact project's page, still name it explicitly by its
  // COMPLETE, EXACT name — the live reproduction, verbatim.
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
    'the EXACT-name project\'s row was updated — the complete, unambiguous name was honoured');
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
    JSON.stringify({ name: 'update_rfi', args: { targetName: 'E2E-POLICY — Breytingar á samningi', status: 'closed' } }) +
    '\n```',
    'Done — the RFI has been closed.',
  );
  await sendChatMessage(driver, 'Lokaðu RFI — E2E-POLICY — Breytingar á samningi');

  const lastReq = await fakeLastRequest();
  const sysMsg = (lastReq.body.messages || []).find((m) => m.role === 'system')?.content || '';
  // A real tool ENTRY renders as `- name(args...)` (toolCatalog.ts renderTool);
  // a bare `.includes('create_rfi')` also matches PROSE that mentions the tool
  // by name — fetch_inbox's own description literally says "...create_rfi,
  // create_task) rather than just summarising it." as usage guidance. Match
  // the signature shape so a prose mention of the forbidden tool in a
  // DIFFERENT tool's description can't masquerade as it being advertised.
  const hasToolEntry = (name) => new RegExp(`(?:^|\\n)- ${name}\\(`).test(sysMsg);

  check(scenario, hasToolEntry('update_rfi'), 'the cloud model WAS advertised update_rfi as an actual tool entry for this update-shaped request');
  check(scenario, !hasToolEntry('create_rfi'),
    'the cloud model was NOT advertised create_rfi as an actual tool entry — the write-kind constraint (v3.50.0) applies to cloud, not just local, closing the exact gap that produced the live incident');

  const refreshed = await invoke(driver, 'rfi_list', { projectId: project.id });
  const row = (refreshed || []).find((r) => r.id === rfi.id);
  check(scenario, row?.status === 'closed', 'the real RFI row was actually closed end-to-end on the cloud path');
}

// ════════════════════════════════════════════════════════════════════════

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  console.log('[atlas-e2e] starting fake model server …');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(500);

  console.log('[atlas-e2e] starting tauri-driver …');
  const td = spawn(TAURI_DRIVER, [
    '--port', String(TD_PORT),
    '--native-port', String(NATIVE_PORT),
    '--native-driver', MSEDGEDRIVER,
  ], {
    env: {
      ...process.env,
      GUNNARS_DB_PATH: TEMP_DB,
      // The local-mode seam (Part 3): every llama_client.rs request goes to
      // the fake server instead of a real llama-server process. Set BEFORE
      // the app process exists — inherited through the grandchild chain,
      // exactly like GUNNARS_DB_PATH above.
      GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  td.on('exit', (code) => { if (code) console.error(`[atlas-e2e] tauri-driver exited early: ${code}`); });
  await sleep(2500);

  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');

  let driver;
  let hardFailure = null;
  try {
    console.log('[atlas-e2e] launching app + WebDriver session …');
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();

    console.log('[atlas-e2e] waiting for the UI to mount …');
    await driver.wait(async () => {
      try {
        return await driver.executeScript(
          "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
        );
      } catch { return false; }
    }, 60000, 'app UI did not mount within 60s');
    console.log('[atlas-e2e] UI mounted \u2713\n');

    const scenarios = [
      ['Part 4 — active-project read', scenarioActiveProjectRead],
      ['Part 5 — project-scoped create', scenarioProjectScopedCreate],
      ['Part 6 — update by human reference', scenarioUpdateByReference],
      ['Part 7 — ambiguous target refusal', scenarioAmbiguousRefusal],
      ['Part 8 — failure honesty (claimCheck)', scenarioFailureHonesty],
      ['Part 9 — project-switch / working-set isolation', scenarioWorkingSetIsolation],
      ['Part 10 — cloud tool-policy capture', scenarioCloudToolPolicy],
      ['Part 11 — project-NAME resolution (FINAL_READINESS_AUDIT.md P1)', scenarioProjectNameResolution],
    ];

    for (const [label, fn] of scenarios) {
      console.log(`[atlas-e2e] --- ${label} ---`);
      await fn(driver);
      console.log('');
    }

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
    console.log('[atlas-e2e] \u2705 ATLAS E2E SUITE PASSED — 8 scenarios, real desktop app, real IPC/SQLite/prompt-assembly/target-resolution/claimCheck, deterministic model boundary only.');
  } catch (err) {
    hardFailure = err;
    console.error('\n[atlas-e2e] \u274c ATLAS E2E SUITE FAILED:', err?.message || err);
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
    try { fakeServer.kill(); } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  }
  process.exit(hardFailure ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
