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
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
}
function skip(name, why) {
  results.push({ name, ok: true, skipped: true, detail: why });
  console.log(`  SKIP  ${name} - ${why}`);
}

async function fakeQueue(...responses) {
  // A turn may make more than one model call (initial + a bounded follow-up), so
  // a trailing benign reply keeps a follow-up from consuming the NEXT scenario's
  // scripted response. `fakeReset()` precedes every scenario, so leftovers clear.
  const withTrailing = [...responses, 'Done.'];
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses: withTrailing }),
  });
}
async function fakeReset() { await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' }); }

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
  // Local seam + the background loop and watchers OFF, so a timer-driven model
  // call cannot consume a scripted turn's response and shift every later case.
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

const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

async function main() {
  const dataRoot = join(os.tmpdir(), `gn_operator_${process.pid}_${Date.now()}`);
  mkdirSync(dataRoot, { recursive: true });

  console.log('[operator] starting fake model server ...');
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  await sleep(500);

  const beforePids = listProcessesByName(APP_IMAGE);
  let session;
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
    await fakeQueue('Her er yfirlitid.', action('list_tasks', {}));
    const readTurn = await operator.turn(token, { message: 'Listadu verkefnin', conversationId: 'op-read', projectId: project.id });
    check('22 authenticated read turn -> 200', readTurn.status === 200, `status=${readTurn.status}`);
    check('22 turn returns content', typeof readTurn.body?.content === 'string' && readTurn.body.content.length > 0, String(readTurn.body?.content || '').slice(0, 80));

    // ── 16: a listing response is not a false mutation correction ───────────
    check('16 listing response not corrected as a mutation', !/Nothing was changed/i.test(String(readTurn.body?.content || '')), String(readTurn.body?.content || '').slice(0, 120));

    // ── 1 + 23: delete RFI by title, then confirm ───────────────────────────
    const rfi1 = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'Lokid profun', status: 'submitted' } });
    await fakeReset();
    await fakeQueue('Eg eydi thessari beidni.', action('delete_rfi', { targetName: 'Lokid profun' }));
    const turn1 = await operator.turn(token, { message: "Eyða RFI 'Lokid profun'", conversationId: 'op-del', projectId: project.id });
    check('23 delete asks for confirmation', turn1.status === 200 && turn1.body?.confirmationRequired === true, JSON.stringify(turn1.body).slice(0, 160));
    const yes = await operator.turn(token, { message: 'yes', conversationId: 'op-del', projectId: project.id });
    const rfisAfter = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    check('1 confirmed delete removed the exact row', !rfisAfter.some((r) => r.id === rfi1.id), `remaining=${rfisAfter.length}`);

    // Diagnostic: what did the renderer actually do on the op-del turn?
    try {
      const pending = await (await fetch(`${FAKE_BASE}/__test__/pending`)).json();
      const reqs = await (await fetch(`${FAKE_BASE}/__test__/requests`)).json();
      const list = reqs.requests || [];
      console.log(`  [diag] op-del pending=${pending.pending} modelCalls=${list.length}`);
      for (const r of list.slice(-4)) {
        const body = r.body || {};
        const msgs = Array.isArray(body.messages) ? body.messages : [];
        const last = msgs[msgs.length - 1]?.content;
        console.log('   call', r.path, 'msgs=', msgs.length, 'lastUser=', String(last || '').replace(/\s+/g, ' ').slice(0, 120));
      }
    } catch (e) {
      console.log('  [diag] fake introspection failed:', String(e.message || e).slice(0, 120));
    }

    // ── 2: a fabricated id is an honest refusal ─────────────────────────────
    const before2 = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    await fakeReset();
    await fakeQueue('Eg eydi.', action('delete_rfi', { id: '00000000-0000-4000-8000-000000000000' }));
    const turn2 = await operator.turn(token, { message: 'Eyða RFI 00000000', conversationId: 'op-fab', projectId: project.id });
    const after2 = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    check('2 fabricated target refused, nothing deleted', after2.length === before2.length && turn2.body?.confirmationRequired !== true, String(turn2.body?.content || '').slice(0, 100));

    // ── 3: confirmation binds the RESOLVED canonical target ─────────────────
    const rfiA = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'A beidni', status: 'submitted' } });
    const rfiB = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'B beidni', status: 'submitted' } });
    await fakeReset();
    await fakeQueue('Eg eydi A.', action('delete_rfi', { targetName: 'A beidni' }));
    const turn3 = await operator.turn(token, { message: "Eyða RFI 'A beidni'", conversationId: 'op-sub', projectId: project.id });
    check('3 proposal bound to A', turn3.body?.confirmationRequired === true, JSON.stringify(turn3.body).slice(0, 120));
    await operator.turn(token, { message: 'yes', conversationId: 'op-sub', projectId: project.id });
    const after3 = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    check('3 stored canonical target deleted (A gone, B kept)', !after3.some((r) => r.id === rfiA.id) && after3.some((r) => r.id === rfiB.id), `rows=${after3.length}`);

    // ── 4: target disappears before confirmation -> refusal ─────────────────
    const rfi4 = await invoke(driver, 'rfi_create', { data: { projectId: project.id, subject: 'Hverfur', status: 'submitted' } });
    await fakeReset();
    await fakeQueue('Eg eydi.', action('delete_rfi', { targetName: 'Hverfur' }));
    await operator.turn(token, { message: "Eyða RFI 'Hverfur'", conversationId: 'op-gone', projectId: project.id });
    await invoke(driver, 'rfi_delete', { id: rfi4.id }); // row vanishes before the yes
    const yes4 = await operator.turn(token, { message: 'yes', conversationId: 'op-gone', projectId: project.id });
    check('4 row gone before confirm -> honest refusal', /Nothing was changed|not found|no longer|matching/i.test(String(yes4.body?.content || '')), String(yes4.body?.content || '').slice(0, 120));

    // ── 5: project frozen before confirmation -> refusal ────────────────────
    const rfi5 = await invoke(driver, 'rfi_create', { data: { projectId: other.id, subject: 'I frystu', status: 'submitted' } });
    await fakeReset();
    await fakeQueue('Eg eydi.', action('delete_rfi', { targetName: 'I frystu' }));
    await operator.turn(token, { message: "Eyða RFI 'I frystu'", conversationId: 'op-frozen', projectId: other.id });
    await invoke(driver, 'project_lifecycle_set', { id: other.id, lifecycle: 'frozen' });
    const yes5 = await operator.turn(token, { message: 'yes', conversationId: 'op-frozen', projectId: other.id });
    const otherRfis = (await invoke(driver, 'rfi_list', { projectId: other.id })) || [];
    check('5 frozen project refuses the confirmed delete (row remains)', otherRfis.some((r) => r.id === rfi5.id), String(yes5.body?.content || '').slice(0, 120));
    await invoke(driver, 'project_lifecycle_set', { id: other.id, lifecycle: 'active' });

    // ── 6 + 7: update a task by quoted title; a document-like title ─────────
    const t6 = await invoke(driver, 'task_create', { data: { projectId: project.id, title: 'Steypa vegg', status: 'todo', dueDate: Date.now() + 86400000 } });
    await fakeReset();
    await fakeQueue('Uppfaeri.', action('update_task', { targetName: 'Steypa vegg', status: 'done' }));
    await operator.turn(token, { message: "Lokaðu verkþættinum 'Steypa vegg'", conversationId: 'op-t6', projectId: project.id });
    const t6after = (await invoke(driver, 'task_get', { id: t6.id })) || {};
    check('6 update task by quoted title applied', t6after.status === 'done', `status=${t6after.status}`);

    const t7 = await invoke(driver, 'task_create', { data: { projectId: project.id, title: 'Skyrsla um steypu', status: 'todo' } });
    await fakeReset();
    await fakeQueue('Uppfaeri.', action('update_task', { targetName: 'Skyrsla um steypu', status: 'done' }));
    await operator.turn(token, { message: "Lokaðu verkþættinum 'Skyrsla um steypu'", conversationId: 'op-t7', projectId: project.id });
    const t7after = (await invoke(driver, 'task_get', { id: t7.id })) || {};
    check('7 document-like task title resolves to the task', t7after.status === 'done', `status=${t7after.status}`);

    // ── 12: an update that names no date leaves the date unchanged ──────────
    const dueBefore = t6after.dueDate;
    await fakeReset();
    await fakeQueue('Uppfaeri.', action('update_task', { targetName: 'Steypa vegg', priority: 'high' }));
    await operator.turn(token, { message: "Setja forgang á 'Steypa vegg'", conversationId: 'op-t12', projectId: project.id });
    const t12after = (await invoke(driver, 'task_get', { id: t6.id })) || {};
    check('12 date unchanged when no date requested', t12after.dueDate === dueBefore, `${dueBefore} -> ${t12after.dueDate}`);

    // ── 8: project-less RFI create is refused ───────────────────────────────
    const before8 = (await invoke(driver, 'rfi_list', {})) || [];
    await fakeReset();
    await fakeQueue('By til.', action('create_rfi', { subject: 'An verkefnis' }));
    const turn8 = await operator.turn(token, { message: 'Búðu til RFI', conversationId: 'op-p8' });
    const after8 = (await invoke(driver, 'rfi_list', {})) || [];
    check('8 project-less RFI create refused', after8.length === before8.length, String(turn8.body?.content || '').slice(0, 120));

    // ── 9/10/15: RFI numbering on an authorised create ──────────────────────
    await fakeReset();
    await fakeQueue('By til.', action('create_rfi', { subject: 'Numeraprof' }));
    await operator.turn(token, { message: 'Búðu til RFI um numeraprof', conversationId: 'op-p9', projectId: project.id });
    const rfis9 = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    const numbered = rfis9.find((r) => r.subject === 'Numeraprof');
    check('9/15 authorised create lands in the project with an RFI-NNN number', Boolean(numbered) && /RFI-\d+/.test(String(numbered?.rfiNo || numbered?.rfiNumber || '')), `rfiNo=${numbered?.rfiNo}`);
    check('9 create used the effective project', numbered?.projectId === project.id, `projectId=${numbered?.projectId}`);

    // ── 11: coordination milestone with no date -> null date ────────────────
    await fakeReset();
    await fakeQueue('By til.', action('create_coordination_milestone', { name: 'Samraeming an dagsetningar', status: 'active' }));
    await operator.turn(token, { message: 'Búðu til samraemingarfasa', conversationId: 'op-p11', projectId: project.id });
    const milestones = (await invoke(driver, 'coordination_milestone_list', { projectId: project.id })) || [];
    const ms = milestones.find((m) => m.name === 'Samraeming an dagsetningar');
    check('11 milestone created with a null date', Boolean(ms) && (ms.dueDate === null || ms.dueDate === undefined || ms.dueDate === 0), `dueDate=${ms && ms.dueDate}`);

    // ── 17: a mutation for the wrong register is refused ────────────────────
    const tasksBefore17 = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    await fakeReset();
    await fakeQueue('Uppfaeri ahaettu.', action('update_risk', { targetName: 'Engin slik ahaetta', status: 'closed' }));
    const turn17 = await operator.turn(token, { message: 'Lokaðu áhættunni', conversationId: 'op-p17', projectId: project.id });
    const tasksAfter17 = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    check('17 wrong-register mutation changes nothing', tasksAfter17.length === tasksBefore17.length, String(turn17.body?.content || '').slice(0, 100));

    // ── 20: isolated data root ──────────────────────────────────────────────
    const status = await invoke(driver, 'data_root_status');
    check('20 data_root_status isolated', status?.isolated === true, JSON.stringify(status));

    // ── 18: effective provider label is local ───────────────────────────────
    const eff = await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const s = raw ? (JSON.parse(raw).state || {}) : {};
      return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider };
    `);
    check('18 effective provider is the local backend', eff?.aiProvider === 'ollama', JSON.stringify(eff));

    skip('13 model-invented owner dropped', 'needs a live/structured update fixture beyond the scripted action block');
    skip('14 model-invented priority dropped', 'needs a live/structured update fixture beyond the scripted action block');
    skip('19 compact tool result presentation', 'UI presentation assertion; covered by unit suite + smoke, not the operator path');
    skip('24 formal Work Product synthetic quality', 'deterministic gate proven by workProductQuality.test.ts; native wiring of the gate into the artifact path is not implemented');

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

  const failed = results.filter((r) => !r.ok);
  const verified = results.filter((r) => !r.skipped);
  console.log(`\n[operator] ${verified.length - failed.length}/${verified.length} verified checks passed (${results.filter((r) => r.skipped).length} skipped)`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
