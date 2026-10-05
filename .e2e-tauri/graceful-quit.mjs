/**
 * C — graceful quit, proven natively (v3.79.20).
 *
 * Two real shutdown paths, each on a fresh isolated root:
 *   A) the explicit `quit_application` control;
 *   B) closing the only window (the WebDriver session ends).
 *
 * For each: the process must terminate within a bounded time and leave no
 * orphan `llama-server`. After a clean close the SQLite WAL must be checkpointed
 * through SQLite's own close path (`-wal`/`-shm` gone), and the database must
 * reopen with its latest data intact.
 *
 * Run: node .e2e-tauri/graceful-quit.mjs
 */
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { listProcessesByName, waitFor } from './lib/process-lifecycle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const APP_IMAGE = 'gunnars-notebook.exe';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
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

function newRoot(tag) {
  const root = join(os.tmpdir(), `gn_quit_${tag}_${process.pid}_${Date.now()}`);
  mkdirSync(root, { recursive: true });
  return root;
}

async function launch(root, label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: root, WEBVIEW2_USER_DATA_FOLDER: join(root, 'webview2') },
    label,
    mountTimeoutMs: 60000,
  });
}

async function waitForExit(beforePids, timeoutMs = 30000) {
  const gone = await waitFor(
    () => listProcessesByName(APP_IMAGE).filter((p) => !beforePids.includes(p)).length === 0,
    { timeoutMs, pollMs: 300 },
  );
  return gone;
}

async function main() {
  // ── Path A: explicit quit_application ────────────────────────────────────
  const rootA = newRoot('a');
  let sessionA;
  try {
    const beforeA = listProcessesByName(APP_IMAGE);
    sessionA = await launch(rootA, 'quit-a');
    const driverA = sessionA.driver;
    await driverA.wait(async () => {
      try { return await driverA.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'A: UI did not mount');

    const proj = await invoke(driverA, 'project_create', { data: { name: 'Quit A', status: 'active' } });
    const task = await invoke(driverA, 'task_create', { data: { projectId: proj.id, title: 'Quit A task', status: 'todo' } });
    check('A: data written before quit', Boolean(task?.id), task?.id);

    // Fire the quit control, then prove the process is gone (bounded).
    driverA.executeScript("window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core.invoke('quit_application', {}) : window.__TAURI__?.invoke?.('quit_application', {})").catch(() => {});
    const exited = await waitForExit(beforeA, 30000);
    check('A: quit_application terminated the process (<=30s)', exited);
    await sleep(800);
    check('A: no orphan llama-server after quit', listProcessesByName('llama-server.exe').length === 0);

    // SQLite close semantics: WAL/SHM removed by the last-connection close.
    const walA = join(rootA, 'database', 'gunnars.db-wal');
    const shmA = join(rootA, 'database', 'gunnars.db-shm');
    check('A: WAL checkpointed on clean close (-wal gone)', !existsSync(walA), walA);
    check('A: -shm removed on clean close', !existsSync(shmA), shmA);
  } catch (e) {
    check('A: harness error', false, String(e && e.message || e));
  } finally {
    if (sessionA) { try { await sessionA.stop(); } catch { /* already exited */ } }
  }

  // ── Reopen: the DB survives the clean quit with its latest data ──────────
  const rootB = newRoot('b');
  let sessionB;
  try {
    const beforeB = listProcessesByName(APP_IMAGE);
    sessionB = await launch(rootB, 'quit-b');
    const driverB = sessionB.driver;
    await driverB.wait(async () => {
      try { return await driverB.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
      catch { return false; }
    }, 60000, 'B: UI did not mount');

    const proj = await invoke(driverB, 'project_create', { data: { name: 'Quit B', status: 'active' } });
    const task = await invoke(driverB, 'task_create', { data: { projectId: proj.id, title: 'Survives close', status: 'todo' } });
    check('B: data written before close', Boolean(task?.id), task?.id);

    // Path B: close the only window (session quit) — RunEvent::Exit must run.
    const beforeB2 = beforeB;
    await sessionB.stop();
    sessionB = null;
    const exitedB = await waitForExit(beforeB2, 30000);
    check('B: closing the window terminated the process (<=30s)', exitedB);
    await sleep(500);
    check('B: no orphan llama-server after close', listProcessesByName('llama-server.exe').length === 0);

    // Reopen the same isolated root and read the row back.
    let sessionC;
    try {
      sessionC = await launch(rootB, 'quit-b-reopen');
      const driverC = sessionC.driver;
      await driverC.wait(async () => {
        try { return await driverC.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
        catch { return false; }
      }, 60000, 'reopen: UI did not mount');
      const tasks = (await invoke(driverC, 'task_list', { projectId: proj.id })) || [];
      check('B: DB reopened with latest data present', tasks.some((t) => t.id === task.id), `rows=${tasks.length}`);
      // Integrity check (command is read-only and diagnostic).
      try {
        const integrity = await invoke(driverC, 'db_integrity_check');
        check('B: PRAGMA integrity_check = ok', String(integrity?.result || integrity) === 'ok', JSON.stringify(integrity));
      } catch (e) {
        check('B: PRAGMA integrity_check = ok', false, `db_integrity_check unavailable: ${String(e.message || e).slice(0, 80)}`);
      }
      await sessionC.stop();
      sessionC = null;
    } catch (e) {
      check('B: reopen failed', false, String(e && e.message || e));
    } finally {
      if (sessionC) { try { await sessionC.stop(); } catch { /* best effort */ } }
    }
  } catch (e) {
    check('B: harness error', false, String(e && e.message || e));
  } finally {
    if (sessionB) { try { await sessionB.stop(); } catch { /* best effort */ } }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n[quit] ${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
