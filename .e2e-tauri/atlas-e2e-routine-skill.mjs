/**
 * Gate A, Routine -> Skill: the one path `atlas-e2e.mjs` cannot reach.
 *
 * `intentRunner` is driven by the autonomous loop's own timer, and there is no
 * "run now" hook anywhere in the app (deliberately - the runner is not a user
 * command). The only deterministic native trigger is the loop's STARTUP tick,
 * which fires `runDueIntents()` 15s after boot, before the rate-limit gate and
 * with no model call for a deterministic Skill.
 *
 * So this harness runs in two phases against ONE temp database:
 *   phase 1 - boot, seed Project A (one overdue task), Project B (empty), and a
 *             DUE `run_skill(deadline_review)` Routine scoped to A, then quit.
 *   phase 2 - boot again on the same database. The startup tick evaluates the
 *             due Routine through the REAL executor, real IPC and real SQLite.
 *             A second app boot is what makes the occurrence deterministic
 *             rather than dependent on where a long scenario list happens to be
 *             when the 15s timer lands.
 *
 * Proves: stored canonical project used, correct Skill runs, validated result,
 * structural delivery decision, occurrence advances exactly once, Routine
 * stays active, and a sibling project with no work is NOT the one reviewed.
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, rmSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH
  || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_routine_skill_${process.pid}.db`);

const TD_PORT = 4444;
const NATIVE_PORT = 4445;
const FAKE_MODEL_PORT = 18080;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
function check(_scenario, cond, msg) {
  if (cond) { console.log(`[routine-skill]   \u2713 ${msg}`); }
  else { console.error(`[routine-skill]   \u2717 ${msg}`); failures.push(msg); }
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER} (see README)`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[routine-skill] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const dv = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2 = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const rv = existsSync(wv2)
      ? readdirSync(wv2).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (dv && rv && dv !== rv) {
      console.error(`[routine-skill] Driver/runtime MAJOR mismatch: ${dv} vs ${rv}.`);
      process.exit(2);
    }
    console.log(`[routine-skill] driver ${dv} vs WebView2 runtime ${rv} \u2713`);
  } catch (err) {
    console.warn(`[routine-skill] version check skipped: ${err.message}`);
  }
}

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

async function newSession() {
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
      );
    } catch { return false; }
  }, 60000, 'app UI did not mount within 60s');
  return driver;
}

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  console.log('[routine-skill] starting fake model server (empty queue) ...');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(500);

  console.log('[routine-skill] starting tauri-driver ...');
  const td = spawn(TAURI_DRIVER, [
    '--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER,
  ], {
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(2500);

  let driver = null;
  let hardFailure = null;
  try {
    // ---- PHASE 1: seed -----------------------------------------------------
    console.log('\n[routine-skill] --- PHASE 1: seed a due run_skill Routine ---');
    driver = await newSession();
    console.log('[routine-skill] phase-1 UI mounted \u2713');

    const projectA = await invoke(driver, 'project_create', { data: { name: 'E2E RoutineSkill A', status: 'active' } });
    const projectB = await invoke(driver, 'project_create', { data: { name: 'E2E RoutineSkill B (no work)', status: 'active' } });
    // Project C carries the Project Pulse routine, in its OWN project so the
    // existing Project A assertions stay exactly as they were. One overdue task,
    // so the deterministic review has a priority to name — which is also what
    // proves the pulse read C's registers and nobody else's.
    const projectC = await invoke(driver, 'project_create', { data: { name: 'E2E RoutineSkill C (pulse)', status: 'active' } });
    const taskC = await invoke(driver, 'task_create', {
      data: { title: 'E2E-PULSE — Steypuvinna á plötu 3', projectId: projectC.id, status: 'todo', dueDate: Date.now() - 2 * 86_400_000 },
    });
    const taskA = await invoke(driver, 'task_create', {
      data: { title: 'E2E-ROUTINE â€” Yfirfara steypuprÃ³fanir', projectId: projectA.id, status: 'todo', dueDate: Date.now() - 3 * 86_400_000 },
    });
    console.log(`[routine-skill] A=${projectA.id.slice(0, 8)} B=${projectB.id.slice(0, 8)} C=${projectC.id.slice(0, 8)} taskC=${taskC.id.slice(0, 8)}`);

    const seededFireAt = Date.now() - 60_000; // due now
    const intent = await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: projectA.id,
        kind: 'reminder',
        title: 'E2E routine skill occurrence',
        detail: 'Seeded by the Routine->Skill gate harness.',
        fireAt: seededFireAt,
        conditionType: 'always',
        action: 'run_skill',
        actionPayload: JSON.stringify({ skillId: 'deadline_review', skillVersion: 1, input: { lookaheadDays: 14 } }),
        commitmentKind: 'routine',
        recurrenceRule: JSON.stringify({ type: 'daily', hour: 8, minute: 0 }),
      },
    });
    if (!intent?.id) throw new Error('scheduled_intent_create returned no id');
    check('seed', intent.status === 'pending', 'seeded Routine starts pending');
    check('seed', intent.commitmentKind === 'routine', 'seeded row is commitment_kind=routine');
    check('seed', intent.projectId === projectA.id, 'seeded row stores Project A as its canonical project');

    // The SAME shape a weekly Project Pulse Routine is persisted as — by the
    // Pulse card, or by chat ("run a project pulse every Monday"). If this fires
    // correctly, the scheduled path and `Run Pulse` are the same implementation:
    // same Skill, same executor, same snapshot, same validation, same renderer.
    const pulseIntent = await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: projectC.id,
        kind: 'reminder',
        title: 'E2E weekly project pulse',
        detail: 'Seeded by the Routine->Skill gate harness.',
        fireAt: Date.now() - 60_000,
        conditionType: 'always',
        action: 'run_skill',
        actionPayload: JSON.stringify({ skillId: 'project_pulse', skillVersion: 1, input: { lookaheadDays: 7 } }),
        commitmentKind: 'routine',
        recurrenceRule: JSON.stringify({ type: 'weekly', weekday: 1, hour: 8, minute: 0 }),
      },
    });
    if (!pulseIntent?.id) throw new Error('scheduled_intent_create (project_pulse) returned no id');
    check('seed', pulseIntent.commitmentKind === 'routine', 'the Project Pulse Routine is commitment_kind=routine');
    check('seed', pulseIntent.projectId === projectC.id, 'the Project Pulse Routine stores Project C as its canonical project');

    await driver.quit();
    driver = null;
    console.log('[routine-skill] phase-1 app closed');

    // ---- PHASE 2: let the startup tick run it ------------------------------
    console.log('\n[routine-skill] --- PHASE 2: reboot; startup tick evaluates the due Routine ---');
    driver = await newSession();
    console.log('[routine-skill] phase-2 UI mounted \u2713 (waiting for the 15s startup tick)');

    let row = null;
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      const rows = await invoke(driver, 'scheduled_intent_list', { projectId: projectA.id, status: 'pending' });
      const candidate = (rows || [])[0];
      if (candidate && candidate.firedAt != null && candidate.fireAt > seededFireAt) { row = candidate; break; }
      await sleep(2000);
    }

    check('run', !!row, 'the due Routine was evaluated by the real startup tick (fired_at stamped, fire_at advanced)');
    if (row) {
      check('run', row.status === 'pending', 'Routine is still active after firing (pending, not terminal)');
      check('run', row.commitmentKind === 'routine', 'row is still commitment_kind=routine');
      check('run', row.projectId === projectA.id, 'the Skill ran against the STORED canonical project (A), not a re-resolved one');
      check('run', typeof row.fireAt === 'number' && row.fireAt > seededFireAt + 3_600_000,
        'occurrence advanced to a real future date (next daily occurrence), not left due');
      check('run', typeof row.resultSummary === 'string' && /Overdue|Due soon|No overdue/i.test(row.resultSummary),
        `resultSummary carries the deadline_review render ("${String(row.resultSummary).slice(0, 60)}")`);
      // Project A has one overdue task; B has none. A "No overdue" summary would
      // mean the review ran against B (or nothing) - this discriminates.
      check('run', /Overdue|Due soon/i.test(row.resultSummary),
        'the review saw Project A\'s overdue work, not an empty sibling project');
    }

    const aRows = (await invoke(driver, 'scheduled_intent_list', { projectId: projectA.id })) || [];
    const bRows = (await invoke(driver, 'scheduled_intent_list', { projectId: projectB.id })) || [];
    check('run', aRows.length === 1, `exactly ONE intent row exists for Project A (got ${aRows.length}) - the occurrence did not clone`);
    check('run', bRows.length === 0, 'The sibling Project B is still untouched (no routine reattached to it)');

    // ── Project Pulse through the SAME routine path ──────────────────────────
    // The weekly review is not a second implementation: the scheduled occurrence
    // runs `run_skill(project_pulse)` through the one executor, builds the
    // deterministic snapshot from the STORED project, and delivers through the
    // same renderer. Cloud is not configured in this harness, so this is the
    // deterministic review — the honest offline/local behaviour.
    let pulseRow = null;
    const pulseDeadline = Date.now() + 150_000;
    while (Date.now() < pulseDeadline) {
      const rows = await invoke(driver, 'scheduled_intent_list', { projectId: projectC.id, status: 'pending' });
      const candidate = (rows || []).find((r) => String(r.actionPayload || '').includes('project_pulse'));
      if (candidate && candidate.firedAt != null && candidate.fireAt > Date.now() - 60_000) { pulseRow = candidate; break; }
      await sleep(2000);
    }
    check('pulse', !!pulseRow, 'the weekly Project Pulse Routine was evaluated by the real startup tick');
    if (pulseRow) {
      check('pulse', pulseRow.projectId === projectC.id, 'it ran against the STORED canonical project (C)');
      check('pulse', pulseRow.status === 'pending', 'the weekly Routine is still active after firing');
      const rule = (() => { try { return JSON.parse(pulseRow.recurrenceRule || '{}'); } catch { return {}; } })();
      check('pulse', rule.type === 'weekly' && rule.weekday === 1 && rule.hour === 8,
        `the weekly occurrence advanced from the SAME weekly rule (${JSON.stringify(rule)})`);
      // Project C's only overdue task is its top priority, so the headline names
      // it. A summary naming Project A's task — or nothing at all — would mean the
      // pulse read the wrong project or skipped the register.
      check('pulse', /E2E-PULSE/.test(String(pulseRow.resultSummary || '')),
        `resultSummary carries the pulse render naming Project C's own work ("${String(pulseRow.resultSummary).slice(0, 70)}")`);
      check('pulse', !/E2E-ROUTINE/.test(String(pulseRow.resultSummary || '')),
        'the pulse never saw the sibling project\'s work');
    }

    // A weekly review that found something is a durable outcome, not just this
    // cycle's message — one Activity row for the Routine, exactly like every
    // other Skill-backed commitment (§21: existing surfaces, no second store).
    const cActivity = (await invoke(driver, 'atlas_activity_list', { projectId: projectC.id, includeResolved: true, limit: 20 })) || [];
    check('pulse', cActivity.some((r) => r.sourceId === pulseIntent.id && r.eventType === 'routine.result_material'),
      'the finding was recorded on the existing Atlas Activity ledger');

    const cRows = (await invoke(driver, 'scheduled_intent_list', { projectId: projectC.id })) || [];
    check('pulse', cRows.length === 1, `exactly ONE intent row exists for Project C (got ${cRows.length})`);

    if (failures.length > 0) {
      throw new Error(`${failures.length} assertion(s) failed:\n  - ${failures.join('\n  - ')}`);
    }
    console.log('\n[routine-skill] \u2705 ROUTINE -> SKILL GATE PASSED - real startup tick, real executor, real IPC/SQLite, correct stored project, occurrence advanced exactly once.');
  } catch (err) {
    hardFailure = err;
    console.error('\n[routine-skill] \u274c ROUTINE -> SKILL GATE FAILED:', err?.message || err);
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
    try { fakeServer.kill(); } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  }
  process.exit(hardFailure ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
