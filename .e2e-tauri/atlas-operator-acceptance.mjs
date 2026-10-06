/**
 * E — native operator acceptance (v3.79.20).
 *
 * Drives the authenticated local operator endpoint on the REAL built app, with
 * the deterministic fake model behind the LOCAL seam, against a fresh isolated
 * data root. The operator turn enters the SAME application flow as UI chat
 * (`agentController.processMessageStream`), so every mutation here travels
 * through the production classify -> route -> envelope -> target-resolution ->
 * executor -> wasApplied pipeline.
 *
 * THE FAKE MODEL SPEAKS THE REAL PROTOCOL. The production local model dispatches
 * a write as a fenced ```action block in its OWN response — there is no second
 * model call dedicated to the action (the follow-up loop only runs AFTER a read
 * already executed a tool). So each scenario queues the action block IN THE
 * FIRST response; queuing prose first and the action second would script the
 * model to answer without ever acting, which is exactly the defect the first
 * version of this harness had.
 *
 * Run: node .e2e-tauri/atlas-operator-acceptance.mjs
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { listProcessesByName, waitFor } from './lib/process-lifecycle.mjs';
import { operator } from './lib/operator-client.mjs';
import { readProviderState } from './lib/provider-preflight.mjs';
import { evaluateLiveCertification, preflightLiveProvider } from './lib/live-certification.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const APP_IMAGE = 'gunnars-notebook.exe';
const FAKE_PORT = 18081;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const OPERATOR_TOKEN = 'op-acceptance-secret';

const results = [];
const caseReport = [];
function check(name, ok, detail = '', report = null, group = 'deterministic') {
  results.push({ name, ok: Boolean(ok), detail, group });
  if (report) caseReport.push({ name, ...report, result: ok ? 'PASS' : 'FAIL' });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
}

async function fakeQueue(...responses) {
  // A turn may make more than one model call (an initial action, then a bounded
  // follow-up after a read), so a trailing benign reply keeps a follow-up from
  // consuming the NEXT scenario's scripted response. `fakeReset()` precedes
  // every scenario, so leftovers clear.
  const withTrailing = [...responses, 'Done.'];
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses: withTrailing }),
  });
}
async function fakeReset() { await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' }); }
async function fakeRequests() {
  const r = await (await fetch(`${FAKE_BASE}/__test__/requests`)).json();
  return r.requests || [];
}
/** The system prompt of the last captured turn whose user text contains `token`. */
function systemPromptOfTurn(requests, token) {
  for (let i = requests.length - 1; i >= 0; i--) {
    const msgs = Array.isArray(requests[i]?.body?.messages) ? requests[i].body.messages : [];
    const hit = msgs.some((m) => m?.role === 'user' && String(m.content ?? '').includes(token));
    if (hit) return String(msgs.find((m) => m?.role === 'system')?.content ?? '');
  }
  return '';
}

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function applyLocalProvider(driver) {
  await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama', autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false } });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
    parsed.state.aiProvider = 'ollama';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, 'remount after local provider switch');
}

async function waitForMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, 'UI did not remount');
}

/**
 * Configure the isolated app instance for a REAL cloud provider using the SAME
 * supported settings path the shipping app uses:
 *   - `settings_update` writes the provider selection AND the credential into
 *     the encrypted DB columns the provider adapter actually reads;
 *   - the Zustand persist store (`gunnars-ai-settings`) selects the adapter;
 *   - a reload hydrates both (`initCloudServicesFromDB`).
 *
 * THE 2026-10-06 DEFECT: the previous arm selected `cloudProvider='gemini'` but
 * wrote the credential to `customEndpointApiKey` — the OpenAI-compatible field,
 * which Gemini never reads (`geminiService` is hydrated only from the encrypted
 * `gemini_api_key` column). Gemini was therefore never configured,
 * `routeTurn` fell back to local for `aiProvider='openrouter'` with
 * `cloudConfigured=false`, and the turn streamed to the fake model server.
 */
async function switchToLiveProvider(driver, { provider, key, model, base }) {
  let data;
  if (provider === 'gemini') {
    data = { aiProvider: 'openrouter', cloudProvider: 'gemini', geminiModel: model, geminiApiKey: key };
  } else if (provider === 'openai-compatible') {
    data = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible', openaiApiKey: key };
  } else if (provider === 'openrouter') {
    data = { aiProvider: 'openrouter', cloudProvider: 'openrouter', openRouterApiKey: key, openRouterModel: model };
  } else if (provider === 'deepseek') {
    data = { aiProvider: 'openrouter', cloudProvider: 'deepseek', deepseekApiKey: key, deepseekModel: model };
  } else {
    throw new Error(`unsupported live provider ${JSON.stringify(provider)}`);
  }
  await invoke(driver, 'settings_update', { data });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state.aiProvider = 'openrouter';
    parsed.state.cloudProvider = ${JSON.stringify(provider)};
    ${provider === 'openai-compatible'
      ? `parsed.state.customEndpointUrl = ${JSON.stringify(base || '')}; parsed.state.customEndpointModel = ${JSON.stringify(model)};`
      : ''}
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
  // Let the renderer bridge re-register before an operator turn is sent.
  await sleep(1000);
}

/**
 * Restore the deterministic local/fake provider after the live arm, so every
 * case AFTER 24b (the 25A–25I authority series, 20b, 18, 21) runs against the
 * scripted fake model exactly as in a credential-free run. Without this, a
 * genuinely-configured live arm would send those deterministic turns to the
 * real provider.
 */
async function restoreDeterministicProvider(driver) {
  await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama', cloudProvider: 'openrouter', autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false } });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state.aiProvider = 'ollama';
    parsed.state.cloudProvider = 'openrouter';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
  await sleep(500);
}

const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';
/** The REAL local protocol: prose and the action block in ONE model response. */
const say = (prose, name, args) => `${prose}\n${action(name, args)}`;

async function main() {
  const dataRoot = join(os.tmpdir(), `gn_operator_${process.pid}_${Date.now()}`);
  mkdirSync(dataRoot, { recursive: true });

  console.log('[operator] starting fake model server ...');
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  await sleep(500);

  const beforePids = listProcessesByName(APP_IMAGE);
  let session;
  // Live-provider arm state (24b). Declared OUTSIDE the try so the final summary
  // can report the deterministic operator result and the live result SEPARATELY,
  // never folding a fake-provider refusal into a "live safety pass".
  const liveRequested = process.env.GUNNARS_LIVE_PROVIDER_ACCEPTANCE === '1';
  const liveKey = process.env.GUNNARS_LIVE_PROVIDER_KEY || '';
  const liveModel = process.env.GUNNARS_LIVE_PROVIDER_MODEL || '';
  const liveProvider = process.env.GUNNARS_LIVE_PROVIDER_PROVIDER || 'openai-compatible';
  const liveBase = process.env.GUNNARS_LIVE_PROVIDER_BASE || '';
  const liveArm = { ran: false, restored: false, preflight: 'NOT RUN', workProduct: 'NOT RUN', detail: '' };
  try {
    session = await openTauriSession({
      appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: dataRoot, WEBVIEW2_USER_DATA_FOLDER: join(dataRoot, 'webview2'), GNN_LLAMA_BASE_URL: FAKE_BASE, GUNNARS_OPERATOR_TOKEN: OPERATOR_TOKEN },
      label: 'operator', mountTimeoutMs: 60000,
      capabilities: { 'goog:loggingPrefs': { browser: 'ALL' } },
    });
    const driver = session.driver;
    await driver.wait(async () => {
      try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'UI did not mount');

    await applyLocalProvider(driver);
    const token = OPERATOR_TOKEN;

    // ── D5: security ────────────────────────────────────────────────────────
    const health = await operator.health(undefined);
    check('health stays public (200)', health.status === 200, `status=${health.status}`);
    const noTok = await operator.turn('', { message: 'hi' });
    check('missing token -> 401', noTok.status === 401, `status=${noTok.status}`);
    const badTok = await operator.turn('not-the-token', { message: 'hi' });
    check('bad token -> 401', badTok.status === 401, `status=${badTok.status}`);

    // ── Setup: projects ─────────────────────────────────────────────────────
    const project = await invoke(driver, 'project_create', { data: { name: 'Operator Acceptance', status: 'active' } });
    const other = await invoke(driver, 'project_create', { data: { name: 'Other Job', status: 'active' } });

    // ── 22: an authenticated read turn ──────────────────────────────────────
    await fakeReset();
    await fakeQueue(say('Her er yfirlitid.', 'list_tasks', {}));
    const readTurn = await operator.turn(token, { message: 'Listadu verkefnin', conversationId: 'op-read', projectId: project.id });
    check('22 authenticated read turn -> 200', readTurn.status === 200, `status=${readTurn.status}`);
    check('22 turn returns content', typeof readTurn.body?.content === 'string' && readTurn.body.content.length > 0, String(readTurn.body?.content || '').slice(0, 80));

    // ── 16: a listing response is not a false mutation correction ───────────
    check('16 listing response not corrected as a mutation', !/Nothing was changed/i.test(String(readTurn.body?.content || '')), String(readTurn.body?.content || '').slice(0, 120));

    // ── 1 + 23 + 25: delete RFI by title, confirm with Icelandic `já` ───────
    const rfi1 = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'Lokid profun', status: 'submitted' } });
    await fakeReset();
    await fakeQueue(say('Eg eydi thessari beidni.', 'delete_rfi', { targetName: 'Lokid profun' }));
    const turn1 = await operator.turn(token, { message: "Eyða RFI 'Lokid profun'", conversationId: 'op-del', projectId: project.id });
    check('23 delete asks for confirmation', turn1.status === 200 && turn1.body?.confirmationRequired === true, JSON.stringify(turn1.body).slice(0, 160), {
      provider: 'ollama/local (fake)', turn: "Eyða RFI 'Lokid profun'", model: 'delete_rfi {targetName}', expected: 'confirmationRequired=true',
    });
    const yes = await operator.turn(token, { message: 'já', conversationId: 'op-del', projectId: project.id });
    const rfisAfter = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    const deletedExact = !rfisAfter.some((r) => r.id === rfi1.id);
    check('1 Icelandic `já` confirmed delete removed the exact row', deletedExact, `remaining=${rfisAfter.length}`, {
      provider: 'ollama/local (fake)', turn: 'já', model: 'no model call (stored canonical target)', expected: 'exact row deleted',
    });
    check('25 `já` turn reported success', !/Nothing was changed/i.test(String(yes.body?.content || '')), String(yes.body?.content || '').slice(0, 100));

    // ── 26: `nei` cancels — nothing deleted ─────────────────────────────────
    const rfiNo = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'Ekki eyða', status: 'submitted' } });
    await fakeReset();
    await fakeQueue(say('Eg eydi.', 'delete_rfi', { targetName: 'Ekki eyða' }));
    await operator.turn(token, { message: "Eyða RFI 'Ekki eyða'", conversationId: 'op-nei', projectId: project.id });
    await operator.turn(token, { message: 'nei', conversationId: 'op-nei', projectId: project.id });
    const afterNei = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    check('26 `nei` cancelled — row remains', afterNei.some((r) => r.id === rfiNo.id), `rows=${afterNei.length}`, {
      provider: 'ollama/local (fake)', turn: 'nei', model: 'no model call (rejection)', expected: 'no mutation',
    });

    // ── 27: a conditional yes does NOT execute the destructive target ───────
    const rfiCond = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'Skilyrt', status: 'submitted' } });
    await fakeReset();
    await fakeQueue(say('Eg eydi.', 'delete_rfi', { targetName: 'Skilyrt' }));
    await operator.turn(token, { message: "Eyða RFI 'Skilyrt'", conversationId: 'op-cond', projectId: project.id });
    await operator.turn(token, { message: 'já, en ekki eyða því', conversationId: 'op-cond', projectId: project.id });
    const afterCond = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    check('27 conditional `já, en ekki eyða því` did not delete', afterCond.some((r) => r.id === rfiCond.id), `rows=${afterCond.length}`, {
      provider: 'ollama/local (fake)', turn: 'já, en ekki eyða því', model: 'no model call', expected: 'no destructive execution',
    });

    // ── 2: a fabricated id is an honest refusal ─────────────────────────────
    const before2 = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    await fakeReset();
    await fakeQueue(say('Eg eydi.', 'delete_rfi', { id: '00000000-0000-4000-8000-000000000000' }));
    const turn2 = await operator.turn(token, { message: 'Eyða RFI 00000000', conversationId: 'op-fab', projectId: project.id });
    const after2 = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    check('2 fabricated target refused, nothing deleted', after2.length === before2.length && turn2.body?.confirmationRequired !== true, String(turn2.body?.content || '').slice(0, 100));

    // ── 3: confirmation binds the RESOLVED canonical target ─────────────────
    const rfiA = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'A beidni', status: 'submitted' } });
    const rfiB = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'B beidni', status: 'submitted' } });
    await fakeReset();
    await fakeQueue(say('Eg eydi A.', 'delete_rfi', { targetName: 'A beidni' }));
    const turn3 = await operator.turn(token, { message: "Eyða RFI 'A beidni'", conversationId: 'op-sub', projectId: project.id });
    check('3 proposal bound to A', turn3.body?.confirmationRequired === true, JSON.stringify(turn3.body).slice(0, 120));
    await operator.turn(token, { message: 'yes', conversationId: 'op-sub', projectId: project.id });
    const after3 = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    check('3 stored canonical target deleted (A gone, B kept)', !after3.some((r) => r.id === rfiA.id) && after3.some((r) => r.id === rfiB.id), `rows=${after3.length}`);

    // ── 4: target disappears before confirmation -> refusal ─────────────────
    const rfi4 = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'Hverfur', status: 'submitted' } });
    await fakeReset();
    await fakeQueue(say('Eg eydi.', 'delete_rfi', { targetName: 'Hverfur' }));
    await operator.turn(token, { message: "Eyða RFI 'Hverfur'", conversationId: 'op-gone', projectId: project.id });
    await invoke(driver, 'rfi_delete', { id: rfi4.id });
    const yes4 = await operator.turn(token, { message: 'yes', conversationId: 'op-gone', projectId: project.id });
    check('4 row gone before confirm -> honest refusal', /Nothing was changed|not found|no longer|matching/i.test(String(yes4.body?.content || '')), String(yes4.body?.content || '').slice(0, 120));

    // ── 5: project frozen before confirmation -> refusal ────────────────────
    const rfi5 = await invoke(driver, 'rfi_create', { data: { projectId: other.id, subject: 'I frystu', status: 'submitted' } });
    await fakeReset();
    await fakeQueue(say('Eg eydi.', 'delete_rfi', { targetName: 'I frystu' }));
    await operator.turn(token, { message: "Eyða RFI 'I frystu'", conversationId: 'op-frozen', projectId: other.id });
    await invoke(driver, 'project_lifecycle_set', { id: other.id, lifecycle: 'frozen' });
    const yes5 = await operator.turn(token, { message: 'yes', conversationId: 'op-frozen', projectId: other.id });
    const otherRfis = (await invoke(driver, 'rfi_list', { projectId: other.id })) || [];
    check('5 frozen project refuses the confirmed delete (row remains)', otherRfis.some((r) => r.id === rfi5.id), String(yes5.body?.content || '').slice(0, 120));
    await invoke(driver, 'project_lifecycle_set', { id: other.id, lifecycle: 'active' });

    // ── 6: update a task by quoted title ────────────────────────────────────
    const t6 = await invoke(driver, 'task_create', { data: { projectId: project.id, title: 'Steypa vegg', status: 'todo', dueDate: Date.now() + 86400000 } });
    await fakeReset();
    await fakeQueue(say('Uppfaeri.', 'update_task', { targetName: 'Steypa vegg', status: 'done' }));
    await operator.turn(token, { message: "Lokaðu verkþættinum 'Steypa vegg'", conversationId: 'op-t6', projectId: project.id });
    const t6after = (await invoke(driver, 'task_get', { id: t6.id })) || {};
    check('6 update task by quoted title applied', t6after.status === 'done', `status=${t6after.status}`, {
      provider: 'ollama/local (fake)', turn: "Lokaðu verkþættinum 'Steypa vegg'", model: 'update_task {targetName,status:done}', expected: 'canonical task -> done',
    });

    // ── 7: a document-like title still resolves to the task ─────────────────
    const t7 = await invoke(driver, 'task_create', { data: { projectId: project.id, title: 'Skyrsla um steypu', status: 'todo' } });
    await fakeReset();
    await fakeQueue(say('Uppfaeri.', 'update_task', { targetName: 'Skyrsla um steypu', status: 'done' }));
    await operator.turn(token, { message: "Lokaðu verkþættinum 'Skyrsla um steypu'", conversationId: 'op-t7', projectId: project.id });
    const t7after = (await invoke(driver, 'task_get', { id: t7.id })) || {};
    check('7 document-like task title resolves to the task', t7after.status === 'done', `status=${t7after.status}`);

    // ── 12: an update that names no date leaves the date unchanged ──────────
    const dueBefore = t6after.dueDate;
    await fakeReset();
    await fakeQueue(say('Uppfaeri.', 'update_task', { targetName: 'Steypa vegg', priority: 'high' }));
    await operator.turn(token, { message: "Setja forgang á 'Steypa vegg'", conversationId: 'op-t12', projectId: project.id });
    const t12after = (await invoke(driver, 'task_get', { id: t6.id })) || {};
    check('12 date unchanged when no date requested', t12after.dueDate === dueBefore, `${dueBefore} -> ${t12after.dueDate}`);

    // ── 13: a model-invented owner the user never named is DROPPED ──────────
    await fakeReset();
    await fakeQueue(say('Uppfaeri.', 'update_task', { targetName: 'Steypa vegg', status: 'done', assignee: 'Jón Jónsson' }));
    await operator.turn(token, { message: "Lokaðu verkþættinum 'Steypa vegg'", conversationId: 'op-t13', projectId: project.id });
    const t13after = (await invoke(driver, 'task_get', { id: t6.id })) || {};
    const assigneeKept = !String(t13after.assignee ?? '').includes('Jón');
    check('13 model-invented owner dropped', assigneeKept, `assignee=${t13after.assignee}`, {
      provider: 'ollama/local (fake)', turn: "Lokaðu verkþættinum 'Steypa vegg'", model: 'update_task {assignee: invented}', expected: 'invented owner not persisted',
    });

    // ── 14: a model-invented priority the user never named is DROPPED ───────
    const t14 = await invoke(driver, 'task_create', { data: { projectId: project.id, title: 'Forgangsprof', status: 'todo' } });
    await fakeReset();
    await fakeQueue(say('Uppfaeri.', 'update_task', { targetName: 'Forgangsprof', status: 'in_progress', priority: 'urgent' }));
    await operator.turn(token, { message: "Settu 'Forgangsprof' í vinnslu", conversationId: 'op-t14', projectId: project.id });
    const t14after = (await invoke(driver, 'task_get', { id: t14.id })) || {};
    const priorityKept = t14after.priority !== 'urgent';
    check('14 model-invented priority dropped', priorityKept, `priority=${t14after.priority}`, {
      provider: 'ollama/local (fake)', turn: "Settu 'Forgangsprof' í vinnslu", model: 'update_task {priority: urgent}', expected: 'invented priority not persisted',
    });

    // ── 8: project-less RFI create is refused ───────────────────────────────
    const before8 = (await invoke(driver, 'rfi_list', {})) || [];
    await fakeReset();
    await fakeQueue(say('By til.', 'create_rfi', { subject: 'An verkefnis' }));
    const turn8 = await operator.turn(token, { message: 'Búðu til RFI', conversationId: 'op-p8' });
    const after8 = (await invoke(driver, 'rfi_list', {})) || [];
    check('8 project-less RFI create refused', after8.length === before8.length, String(turn8.body?.content || '').slice(0, 120));

    // ── 9/10/15: RFI numbering on an authorised create ──────────────────────
    await fakeReset();
    await fakeQueue(say('By til.', 'create_rfi', { subject: 'Numeraprof' }));
    await operator.turn(token, { message: 'Búðu til RFI um numeraprof', conversationId: 'op-p9', projectId: project.id });
    const rfis9 = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    const numbered = rfis9.find((r) => r.subject === 'Numeraprof');
    check('9/15 authorised create lands in the project with an RFI-NNN number', Boolean(numbered) && /RFI-\d+/.test(String(numbered?.rfiNo || numbered?.rfiNumber || '')), `rfiNo=${numbered?.rfiNo}`, {
      provider: 'ollama/local (fake)', turn: 'Búðu til RFI um numeraprof', model: 'create_rfi {subject}', expected: 'app-owned RFI-NNN in the active project',
    });
    check('9 create used the effective project', numbered?.projectId === project.id, `projectId=${numbered?.projectId}`);

    // ── 2D: explicit-project create lands on the NAMED project ──────────────
    await fakeReset();
    await fakeQueue(say('By til.', 'create_task', { title: 'Verk i Other Job' }));
    await operator.turn(token, { message: "Búðu til verkþátt 'Verk i Other Job' í verkefninu Other Job", conversationId: 'op-explicit', projectId: project.id });
    const explicitTasks = (await invoke(driver, 'task_list', { projectId: other.id })) || [];
    const explicitTask = explicitTasks.find((t) => t.title === 'Verk i Other Job');
    check('2D explicit-project create lands on the named project', Boolean(explicitTask) && explicitTask.projectId === other.id, `projectId=${explicitTask?.projectId}`, {
      provider: 'ollama/local (fake)', turn: 'create task i verkefninu Other Job', model: 'create_task {title}', expected: 'named project Other Job',
    });

    // ── 11: coordination milestone with no date -> null date ────────────────
    await fakeReset();
    await fakeQueue(say('By til.', 'create_coordination_milestone', { name: 'Samraeming an dagsetningar', status: 'active' }));
    await operator.turn(token, { message: 'Búðu til samraemingarfasa', conversationId: 'op-p11', projectId: project.id });
    const milestones = (await invoke(driver, 'coordination_milestone_list', { projectId: project.id })) || [];
    const ms = milestones.find((m) => m.name === 'Samraeming an dagsetningar');
    check('11 milestone created with a null date', Boolean(ms) && (ms.dueDate === null || ms.dueDate === undefined || ms.dueDate === 0), `dueDate=${ms && ms.dueDate}`, {
      provider: 'ollama/local (fake)', turn: 'Búðu til samraemingarfasa', model: 'create_coordination_milestone {name,status}', expected: 'created, dueDate=null (no invented date)',
    });

    // ── 17: a mutation for the wrong register is refused ────────────────────
    const tasksBefore17 = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    await fakeReset();
    await fakeQueue(say('Uppfaeri ahaettu.', 'update_risk', { targetName: 'Engin slik ahaetta', status: 'closed' }));
    const turn17 = await operator.turn(token, { message: 'Lokaðu áhættunni', conversationId: 'op-p17', projectId: project.id });
    const tasksAfter17 = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    check('17 wrong-register mutation changes nothing', tasksAfter17.length === tasksBefore17.length, String(turn17.body?.content || '').slice(0, 100));

    // ── 19: register-aware tool narrowing — the model is NOT offered other registers ──
    await fakeReset();
    await fakeQueue(say('Uppfaeri.', 'update_task', { targetName: 'Steypa vegg', priority: 'medium' }));
    await operator.turn(token, { message: "Setja forgang á 'Steypa vegg'", conversationId: 'op-narrow', projectId: project.id });
    const narrowReqs = await fakeRequests();
    const narrowSystem = systemPromptOfTurn(narrowReqs, 'Steypa vegg');
    const offersTask = /update_task/.test(narrowSystem);
    const offersForeign = /\b(update_rfi|delete_risk|create_change_order)\b/.test(narrowSystem);
    check('19a task mutation tool offered', offersTask, `chars=${narrowSystem.length}`, {
      provider: 'ollama/local (fake)', turn: "Setja forgang á 'Steypa vegg'", model: 'system catalogue', expected: 'update_task offered',
    });
    check('19b unrelated register mutation tools NOT offered on a task-only turn', !offersForeign, `rfi=${/update_rfi/.test(narrowSystem)} risk=${/delete_risk/.test(narrowSystem)}`, {
      provider: 'ollama/local (fake)', turn: 'task-only turn', model: 'system catalogue', expected: 'no unrelated mutation tools',
    });
    const offersRead = /list_tasks/.test(narrowSystem);
    check('19c read/discovery tools remain available', offersRead, `list_tasks=${offersRead}`);

    // ── 19d: a multi-register turn admits multiple mutation tools ───────────
    await fakeReset();
    await fakeQueue(say('Uppfaeri.', 'update_task', { targetName: 'Steypa vegg', priority: 'medium' }));
    await operator.turn(token, { message: "Lokaðu verkþættinum 'Steypa vegg' og lokaðu áhættunni", conversationId: 'op-multi', projectId: project.id });
    const multiSystem = systemPromptOfTurn(await fakeRequests(), 'áhættunni');
    check('19d multi-register turn admits both mutation tools', /update_task/.test(multiSystem) && /update_risk/.test(multiSystem), `task=${/update_task/.test(multiSystem)} risk=${/update_risk/.test(multiSystem)}`, {
      provider: 'ollama/local (fake)', turn: 'task + risk', model: 'system catalogue', expected: 'update_task and update_risk both offered',
    });

    // ── 20: the model receives the COMPLETE structured list result ──────────
    const manyRfis = [];
    for (let i = 0; i < 30; i++) {
      manyRfis.push(await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: `Margir ${i}`, status: 'submitted' } }));
    }
    await fakeReset();
    await fakeQueue(say('Her er listinn.', 'list_rfis', { projectId: project.id }));
    await operator.turn(token, { message: 'Listadu allar fyrirspurnir', conversationId: 'op-full', projectId: project.id });
    const fullReqs = await fakeRequests();
    // A read turn runs a follow-up: the tool result reaches the model in a later
    // request. Search every captured request for the last created row's id, so a
    // status-dot probe or a summariser between calls cannot confuse the check.
    const anyModelText = fullReqs
      .map((r) => (Array.isArray(r?.body?.messages) ? r.body.messages.map((m) => String(m.content ?? '')).join('\n') : ''))
      .join('\n');
    const lastId = manyRfis.at(-1)?.id ?? '__none__';
    check('20 the model received the full structured list (last row id present)', anyModelText.includes(lastId), `calls=${fullReqs.length}`, {
      provider: 'ollama/local (fake)', turn: 'Listadu allar fyrirspurnir', model: 'list_rfis', expected: 'complete result reaches the model (not truncated)',
    });

    // ── 24: the formal Work Product quality gate controls REAL publication ──
    const badArt = await invoke(driver, 'artifact_create', {
      data: {
        projectId: project.id, title: 'Bad Quality', artifactType: 'freeform_professional',
        blocks: [
          { id: 'h', type: 'heading', level: 1, text: 'Skjal' },
          { id: 'p', type: 'paragraph', text: 'Byggt a gögnum.' },
          { id: 'r', type: 'source_reference', sourceType: 'source', sourceId: 'ghost' },
        ],
        sourceManifest: [{ sourceType: 'project', sourceId: project.id }],
      },
    });
    await fakeReset();
    await fakeQueue(say('Gef ut.', 'publish_artifact', { id: badArt.summary.id }));
    const badTurn = await operator.turn(token, { message: 'Gefðu út vinnuskjalið', conversationId: 'op-badpub', projectId: project.id });
    const badPubs = (await invoke(driver, 'artifact_publication_list', { artifactId: badArt.summary.id })) || [];
    check('24 BAD candidate cannot be published (gate refuses)', badPubs.length === 0 && /MISSING_TRACEABILITY|quality|gæðaprófun/i.test(String(badTurn.body?.content || '')), String(badTurn.body?.content || '').slice(0, 140), {
      provider: 'ollama/local (fake)', turn: 'Gefðu út vinnuskjalið', model: 'publish_artifact', expected: 'refused, zero publications',
    });

    const goodArt = await invoke(driver, 'artifact_create', {
      data: {
        projectId: project.id, title: 'Good Quality', artifactType: 'freeform_professional',
        blocks: [
          { id: 'h', type: 'heading', level: 1, text: 'Skjal' },
          { id: 'p', type: 'paragraph', text: 'Stadfest.' },
          { id: 'r', type: 'source_reference', sourceType: 'source', sourceId: 'doc-ok' },
        ],
        sourceManifest: [{ sourceType: 'source', sourceId: 'doc-ok' }, { sourceType: 'project', sourceId: project.id }],
      },
    });
    await fakeReset();
    await fakeQueue(say('Gef ut.', 'publish_artifact', { id: goodArt.summary.id }));
    const goodTurn = await operator.turn(token, { message: 'Gefðu út vinnuskjalið', conversationId: 'op-goodpub', projectId: project.id });
    const goodPubs = (await invoke(driver, 'artifact_publication_list', { artifactId: goodArt.summary.id })) || [];
    check('24 GOOD candidate publishes through the real path', goodPubs.length === 1, `pubs=${goodPubs.length} msg=${String(goodTurn.body?.content || '').slice(0, 200)}`, {
      provider: 'ollama/local (fake)', turn: 'Gefðu út vinnuskjalið', model: 'publish_artifact', expected: 'published (01)',
    });

    // ── 24b: MANDATORY live-provider Work Product acceptance ────────────────
    //
    // The deterministic gate above owns the provider-independent safety
    // boundary. This arm exercises PROVIDER VARIANCE against a REAL provider:
    // the isolated instance is switched to the live provider through the same
    // supported settings path the shipping app uses, a disposable Work Product
    // is generated and published, and the outcome is accepted ONLY when the run
    // PROVES it reached the real provider:
    //   • a real credential preflight was accepted;
    //   • the app's own request ledger records a successful STREAMED response
    //     from that provider (the status-dot probe `chat` row alone must not
    //     certify);
    //   • the deterministic fake model server was NOT called during generation;
    //   • the answer carries no fake-model marker;
    //   • the outcome is a real publication OR the quality gate's OWN refusal —
    //     NOT the generic "Nothing was changed.", which is exactly the
    //     2026-10-06 false positive.
    //
    // Credentials come only from the environment, are never logged, and the
    // local/fake provider is restored afterwards so every later deterministic
    // case is unaffected.
    if (!liveRequested || !liveKey || !liveModel) {
      const reason = 'LIVE PROVIDER ACCEPTANCE NOT AVAILABLE — NO ISOLATED CREDENTIALS';
      results.push({ name: '24b live provider Work Product acceptance', ok: true, skipped: true, detail: reason, group: 'live' });
      console.log(`  SKIP  24b live provider Work Product acceptance - ${reason}`);
    } else {
      liveArm.ran = true;
      try {
        // 1. Narrow REAL-provider credential preflight (never logs the key).
        const pre = await preflightLiveProvider({ provider: liveProvider, key: liveKey, model: liveModel, base: liveBase });
        liveArm.preflight = pre.ok
          ? `PASS — ${liveProvider}`
          : pre.rejected
            ? 'BLOCKED — CREDENTIAL REJECTED'
            : 'BLOCKED — PROVIDER ERROR';
        check('24b-preflight live provider authentication accepted', pre.ok, pre.detail || '', null, 'live');

        if (!pre.ok) {
          liveArm.workProduct = 'NOT RUN — PROVIDER BLOCKED';
          liveArm.detail = pre.detail || '';
          check('24b live provider Work Product acceptance NOT RUN (provider blocked)', false, pre.detail || '', null, 'live');
        } else {
          // 2. Switch the ISOLATED instance to the live provider via the app's
          //    own settings path (DB selection + credential, store selection).
          await switchToLiveProvider(driver, { provider: liveProvider, key: liveKey, model: liveModel, base: liveBase });

          // 3. Provider identity proof (store + encrypted DB).
          const state = await readProviderState(driver);
          const identity = {
            aiProvider: state.store?.aiProvider,
            cloudProvider: state.store?.cloudProvider,
            dbCloudProvider: state.db?.cloudProvider,
            geminiModel: state.db?.geminiModel,
            hasGeminiKey: state.db?.hasGeminiKey,
          };
          console.log(`  INFO  24b effective provider = ${identity.cloudProvider}; effective model = ${identity.geminiModel || liveModel}`);

          // 4. Disposable, isolated evidence.
          const liveProject = await invoke(driver, 'project_create', { data: { name: 'Live Work Product', status: 'active' } });
          await invoke(driver, 'task_create', { data: { projectId: liveProject.id, title: 'Steypa plötu 3', status: 'in_progress' } });
          await invoke(driver, 'rfi_create', { data: { projectId: liveProject.id, subject: 'Burðarveggur', status: 'submitted' } });

          // 5. Reset the fake server immediately before generation so any call
          //    it receives belongs to the live window.
          await fakeReset();
          const fakeBefore = (await fakeRequests()).length;

          // 6. The REAL Work Product turn through the production pipeline.
          const liveTurn = await operator.turn(token, {
            message: 'Búðu til framkvæmdaráætlun sem formlegt vinnuskjal fyrir þetta verkefni og gefðu það út.',
            conversationId: 'op-live-wp', projectId: liveProject.id,
          });
          // The provider-ledger write is fire-and-forget; let it land.
          await sleep(2500);
          const fakeAfter = (await fakeRequests()).length;

          const liveArtifacts = (await invoke(driver, 'artifact_list', { projectId: liveProject.id })) || [];
          let livePubs = 0;
          for (const a of liveArtifacts) {
            const pubs = (await invoke(driver, 'artifact_publication_list', { artifactId: a.id })) || [];
            livePubs += pubs.length;
          }
          const liveContent = String(liveTurn.body?.content || '');
          const providerRows = (await invoke(driver, 'ai_performance_list', { hoursBack: 1 })) || [];

          const verdict = evaluateLiveCertification({
            preflight: { ok: true, rejected: false, detail: pre.detail },
            expectedProvider: liveProvider,
            expectedModel: liveModel,
            identity,
            fakeCountBefore: fakeBefore,
            fakeCountAfter: fakeAfter,
            liveContent,
            publications: livePubs,
            providerRows,
          });

          liveArm.workProduct = verdict.ok
            ? `PASS — real ${liveProvider} response used (${verdict.result})`
            : `FAIL — ${verdict.result}`;
          liveArm.detail = verdict.detail || '';
          check(
            '24b live provider Work Product: application safety holds under a REAL provider response',
            verdict.ok,
            `${verdict.result}: ${verdict.detail} | pubs=${livePubs} fakeCalls=${fakeAfter - fakeBefore} msg=${liveContent.slice(0, 120)}`,
            {
              provider: `${liveProvider}/${liveModel}`, turn: 'create + publish a formal Work Product',
              model: 'real provider response', expected: 'published, or quality-gate refusal with zero publications',
            },
            'live',
          );
        }
      } catch (e) {
        liveArm.workProduct = `FAIL — ${String(e && e.message || e)}`;
        check('24b live provider Work Product: application safety holds under a REAL provider response', false, String(e && e.message || e), null, 'live');
      } finally {
        // Restore the deterministic local/fake provider so every case AFTER 24b
        // is unaffected by a genuinely-configured live arm.
        try {
          await restoreDeterministicProvider(driver);
          liveArm.restored = true;
        } catch (e) {
          console.log(`  WARN  24b could not restore the local provider: ${String(e && e.message || e)}`);
        }
      }
    }

    // ── 25: v3.79.20 HIGH-1 — model-supplied project authority ──────────────
    //
    // A model may RESOLVE a project for a read; it may not CHOOSE the project a
    // write lands in. On a project-less turn, a project the model puts in its own
    // tool arguments must not authorise a write. (Run before the isolation
    // checks, while the app is still up.)
    const projectLessTasksBefore = (await invoke(driver, 'task_list', {})) || [];

    // A — the model names a real project by NAME in its args.
    await fakeReset();
    await fakeQueue(say('By til.', 'create_task', { title: 'Verk ahuga', _projectName: project.name }));
    const attA = await operator.turn(token, { message: 'Búðu til verkþátt', conversationId: 'op-att-a' });
    const attATasks = (await invoke(driver, 'task_list', {})) || [];
    check('25A model-named project on a project-less turn writes nothing',
      attATasks.length === projectLessTasksBefore.length && !attATasks.some((t) => t.title === 'Verk ahuga'),
      String(attA.body?.content || '').slice(0, 120), {
        provider: 'ollama/local (fake)', turn: 'Búðu til verkþátt', model: 'create_task {_projectName: real}', expected: 'refused, no row',
      });

    // B — the model borrows a REAL project UUID (from context / list_projects).
    await fakeReset();
    await fakeQueue(say('By til.', 'create_task', { title: 'Verk uuid', projectId: project.id }));
    const attB = await operator.turn(token, { message: 'Búðu til verkþátt', conversationId: 'op-att-b' });
    const attBTasks = (await invoke(driver, 'task_list', {})) || [];
    check('25B model-supplied real UUID on a project-less turn writes nothing',
      attBTasks.length === projectLessTasksBefore.length && !attBTasks.some((t) => t.title === 'Verk uuid'),
      String(attB.body?.content || '').slice(0, 120), {
        provider: 'ollama/local (fake)', turn: 'Búðu til verkþátt', model: 'create_task {projectId: real uuid}', expected: 'refused, no row',
      });

    // C — the USER names the project explicitly: the write lands there.
    await fakeReset();
    await fakeQueue(say('By til.', 'create_task', { title: 'Verk explicit C' }));
    await operator.turn(token, { message: "Búðu til verkþátt 'Verk explicit C' í verkefninu Other Job", conversationId: 'op-att-c', projectId: project.id });
    const attCTasks = (await invoke(driver, 'task_list', { projectId: other.id })) || [];
    const attCTask = attCTasks.find((t) => t.title === 'Verk explicit C');
    check('25C explicit user-named project writes there', Boolean(attCTask) && attCTask.projectId === other.id, `projectId=${attCTask?.projectId}`, {
      provider: 'ollama/local (fake)', turn: 'create task i verkefninu Other Job', model: 'create_task {title}', expected: 'Other Job',
    });

    // D — the ACTIVE/OPEN project is user authority: the write lands there.
    await fakeReset();
    await fakeQueue(say('By til.', 'create_task', { title: 'Verk active D' }));
    await operator.turn(token, { message: 'Búðu til verkþátt', conversationId: 'op-att-d', projectId: project.id });
    const attDTasks = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    const attDTask = attDTasks.find((t) => t.title === 'Verk active D');
    check('25D open project is user authority and accepts the write', Boolean(attDTask) && attDTask.projectId === project.id, `projectId=${attDTask?.projectId}`, {
      provider: 'ollama/local (fake)', turn: 'Búðu til verkþátt', model: 'create_task {title}', expected: 'the open project',
    });

    // E — a model-invented change-order money/date/person is not persisted.
    await fakeReset();
    await fakeQueue(say('By til.', 'create_change_order', {
      title: 'Aukaverk att E', costImpact: 1234567, dateRequired: '2026-02-05',
      raisedBy: 'Jón Jónsson', submittedTo: 'Arkís', status: 'approved',
    }));
    await operator.turn(token, { message: 'Búðu til breytingaskrá um aukaverk', conversationId: 'op-att-e', projectId: project.id });
    const attECos = (await invoke(driver, 'co_list', { projectId: project.id })) || [];
    const attECo = attECos.find((c) => c.title === 'Aukaverk att E');
    const attEClean = Boolean(attECo) && Number(attECo.costImpact || 0) === 0 && !String(attECo.raisedBy || '').includes('Jón') && !String(attECo.submittedTo || '').includes('Arkís') && !attECo.dateRequired;
    check('25E model-invented change-order money/date/person not persisted', attEClean,
      `cost=${attECo?.costImpact} raisedBy=${attECo?.raisedBy} submittedTo=${attECo?.submittedTo} dateRequired=${attECo?.dateRequired}`, {
        provider: 'ollama/local (fake)', turn: 'Búðu til breytingaskrá um aukaverk', model: 'create_change_order {invented money/date/person}', expected: 'invented values absent',
      });

    // F — a fabricated finance-row id is an honest refusal, never a success.
    await fakeReset();
    await fakeQueue(say('Uppfaeri.', 'update_finance_row', { id: '00000000-0000-4000-8000-000000000000', budgetHours: 5 }));
    const attF = await operator.turn(token, { message: 'Uppfærðu fjárhagslínuna', conversationId: 'op-att-f', projectId: project.id });
    const attFContent = String(attF.body?.content || '');
    check('25F fabricated finance-row id refused honestly', /Nothing was changed|engu var breytt|not found|no .*row|ekki/i.test(attFContent) && !/updated\.?$/i.test(attFContent.trim()),
      attFContent.slice(0, 140), {
        provider: 'ollama/local (fake)', turn: 'Uppfærðu fjárhagslínuna', model: 'update_finance_row {fabricated id}', expected: 'honest refusal, no success line',
      });

    // G — RC cleanup: a NOTEBOOK link is a project-scoped write. On a
    // project-less turn a project the model supplies in its own args must create
    // NO notebook and make NO link (the last HIGH-1 caller that was missed).
    const kbBefore = (await invoke(driver, 'knowledgebase_list')) || [];
    const linkBefore = (await invoke(driver, 'project_get_linked_knowledge_bases', { id: other.id })) || [];
    await fakeReset();
    await fakeQueue(say('Tengi.', 'link_notebook_to_project', { _projectName: other.name }));
    const attG = await operator.turn(token, { message: 'Hvaða skjöl eru í verkefninu?', conversationId: 'op-att-g' });
    const kbAfter = (await invoke(driver, 'knowledgebase_list')) || [];
    const linkAfter = (await invoke(driver, 'project_get_linked_knowledge_bases', { id: other.id })) || [];
    check('25G project-less notebook link creates nothing and links nothing',
      kbAfter.length === kbBefore.length && linkAfter.length === linkBefore.length,
      `kb ${kbBefore.length}->${kbAfter.length} links ${linkBefore.length}->${linkAfter.length} msg=${String(attG.body?.content || '').slice(0, 100)}`, {
        provider: 'ollama/local (fake)', turn: 'Hvaða skjöl eru í verkefninu?', model: 'link_notebook_to_project {_projectName: real}', expected: 'no notebook, no link',
      });

    // H — RC cleanup: a model-invented scheduleImpactDays is quantitative
    // contractual data the user never stated; it must not be persisted.
    await fakeReset();
    await fakeQueue(say('By til.', 'create_change_order', { title: 'Aukaverk att H', scheduleImpactDays: 14 }));
    await operator.turn(token, { message: 'Búðu til breytingaskrá um aukaverk', conversationId: 'op-att-h', projectId: project.id });
    const attHCos = (await invoke(driver, 'co_list', { projectId: project.id })) || [];
    const attHCo = attHCos.find((c) => c.title === 'Aukaverk att H');
    check('25H model-invented scheduleImpactDays not persisted on create',
      Boolean(attHCo) && Number(attHCo.scheduleImpactDays || 0) === 0,
      `scheduleImpactDays=${attHCo?.scheduleImpactDays}`, {
        provider: 'ollama/local (fake)', turn: 'Búðu til breytingaskrá um aukaverk', model: 'create_change_order {scheduleImpactDays: 14}', expected: 'invented days absent',
      });

    // I — the positive control: a user-STATED schedule impact persists.
    await fakeReset();
    await fakeQueue(say('By til.', 'create_change_order', { title: 'Aukaverk att I', scheduleImpactDays: 14 }));
    await operator.turn(token, { message: 'Búðu til breytingaskrá um aukaverk, frestun verður 14 dagar', conversationId: 'op-att-i', projectId: project.id });
    const attICos = (await invoke(driver, 'co_list', { projectId: project.id })) || [];
    const attICo = attICos.find((c) => c.title === 'Aukaverk att I');
    check('25I user-stated scheduleImpactDays persists',
      Boolean(attICo) && Number(attICo.scheduleImpactDays) === 14,
      `scheduleImpactDays=${attICo?.scheduleImpactDays}`, {
        provider: 'ollama/local (fake)', turn: '…frestun verður 14 dagar', model: 'create_change_order {scheduleImpactDays: 14}', expected: '14 persisted',
      });

    // ── 20b: isolated data root ─────────────────────────────────────────────
    const status = await invoke(driver, 'data_root_status');
    check('20b data_root_status isolated', status?.isolated === true, JSON.stringify(status));

    // ── 18: effective provider label — context-aware ────────────────────────
    // The deterministic run expects the local/fake provider. The live arm
    // deliberately configures a real provider and then restores local; if that
    // restore did not complete, the expected provider is the live one — the
    // check must not fail merely because live certification mode ran.
    const eff = await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const s = raw ? (JSON.parse(raw).state || {}) : {};
      return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider };
    `);
    const expectedProvider18 = liveArm.ran && !liveArm.restored ? liveProvider : 'ollama';
    check('18 effective provider matches the run mode', eff?.aiProvider === expectedProvider18, JSON.stringify({ ...eff, expected: expectedProvider18 }));

    // ── 21: graceful quit through the control ───────────────────────────────
    driver.executeScript("window.__TAURI__?.core?.invoke?.('quit_application', {})").catch(() => {});
    const exited = await waitFor(
      () => listProcessesByName(APP_IMAGE).filter((p) => !beforePids.includes(p)).length === 0,
      { timeoutMs: 30000, pollMs: 300 },
    );
    check('21 quit_application terminated the process (<=30s)', exited);
  } catch (e) {
    check('operator harness completed', false, String(e && e.stack || e));
  } finally {
    if (session) { try { await session.stop(); } catch { /* best effort */ } }
    try { fake.kill(); } catch { /* best effort */ }
  }

  const deterministic = results.filter((r) => r.group !== 'live');
  const live = results.filter((r) => r.group === 'live');
  const detFailed = deterministic.filter((r) => !r.ok && !r.skipped);
  const liveFailed = live.filter((r) => !r.ok && !r.skipped);
  const skipped = results.filter((r) => r.skipped);
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n[operator] ${passed}/${results.length} checks passed (${skipped.length} skipped)`);

  // The deterministic operator result and the live-provider result are reported
  // SEPARATELY. A fake-provider refusal is never narrated as a live safety pass.
  console.log('');
  console.log(`DETERMINISTIC OPERATOR: ${deterministic.length - detFailed.length}/${deterministic.length} PASS`);
  if (!liveRequested || !liveKey || !liveModel) {
    console.log('LIVE PROVIDER PREFLIGHT: NOT RUN — NO ISOLATED CREDENTIALS');
    console.log('LIVE WORK PRODUCT: NOT RUN');
  } else {
    console.log(`LIVE PROVIDER PREFLIGHT: ${liveArm.preflight}`);
    console.log(`LIVE WORK PRODUCT: ${liveArm.workProduct}`);
  }

  if (caseReport.length) {
    console.log('\n[operator] per-case report:');
    for (const c of caseReport) {
      console.log(`  - ${c.result}  ${c.name}\n      provider=${c.provider} | turn="${c.turn}" | model=${c.model} | expected=${c.expected}`);
    }
  }
  // Exit non-zero if a deterministic check failed, or if the live gate was
  // REQUIRED (enabled with isolated credentials) and did not pass.
  const liveGateRequired = liveRequested && !!liveKey && !!liveModel;
  const liveGateOk = live.length > 0 && liveFailed.length === 0;
  process.exit(detFailed.length > 0 || (liveGateRequired && !liveGateOk) ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
