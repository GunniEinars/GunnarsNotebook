/**
 * A single, owned tauri-driver → msedgedriver → app session.
 *
 * This is the ONE place a native harness starts and stops the driver chain.
 * It exists because the old per-harness `spawn(...)` + `td.kill()` pattern
 * leaked: on Windows the spawned driver outlives the node process, and
 * `ChildProcess.kill()` never reaches its descendants. Here the driver is:
 *
 *   • spawned with PIPED stdio (never `inherit`), so a grandchild can never
 *     hold the invoking shell's pipe open after this process exits;
 *   • recorded in a ProcessLedger the moment it is spawned, so cleanup knows
 *     exactly what this run owns;
 *   • stopped with the full dependency order — quit the session, kill the
 *     driver TREE by PID, reap any residual owner of the ports this run
 *     allocated, reap any app instance that appeared during the run, then prove
 *     quiescence — all bounded.
 *
 * Nothing is ever killed by image name globally; every kill addresses a PID tree.
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import { basename, join } from 'node:path';
import seleniumPkg from 'selenium-webdriver';
import {
  ACCEPTANCE_LOCK_PATH, ProcessLedger, acquireSuiteLock, findFreePorts, installAbortHandlers,
  isPortListening, killProcessTree, listProcessesByName, portOwnerPid, sleep, waitFor, waitForQuiescence,
} from './process-lifecycle.mjs';
import { buildVerifiedLaunchEnv } from './test-launch-guard.mjs';

const { Builder, Capabilities } = seleniumPkg;

/** Reject after `ms` with `message`; the underlying promise is left to settle. */
export function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([Promise.resolve(promise), timeout])
    .finally(() => clearTimeout(timer));
}

function forward(stream, prefix) {
  if (!stream) return;
  let buf = '';
  stream.on('data', (d) => {
    buf += d.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) console.log(`${prefix} ${line}`);
  });
  stream.on('error', () => { /* the child went away; nothing to forward */ });
}

/** Poll until both driver ports accept connections, or fail bounded. */
export async function waitForDriverPorts(ports, { timeoutMs = 25000, pollMs = 250 } = {}) {
  const ok = await waitFor(
    async () => (await isPortListening(ports.td)) && (await isPortListening(ports.native)),
    { timeoutMs, pollMs },
  );
  if (!ok) throw new Error(`tauri-driver did not open ports ${ports.td}/${ports.native} within ${timeoutMs}ms`);
}

/**
 * Start the driver chain and open ONE WebDriver session against it, waiting
 * (bounded) for the app UI to mount. On any failure the driver tree is torn
 * down before the error is rethrown — a half-started chain is never left behind.
 */
export async function startTauriSession({
  appExe, tauriDriverPath, msedgedriverPath, env = {}, ports, ledger,
  label = '', preexistingAppPids = [], capabilities = {}, mount = null,
  driverBootTimeoutMs = 25000, sessionTimeoutMs = 60000, mountTimeoutMs = 90000,
} = {}) {
  // FAIL CLOSED: the app inherits this environment through the driver chain, so
  // it is validated BEFORE any process is spawned. An absent/blank isolation
  // path, a production root (or a parent of one), or a non-disposable path
  // refuses here — a failed PowerShell prefix can never become a production
  // launch. Inherited isolation variables are stripped; only this call's
  // explicit `env` may select the root (see test-launch-guard.mjs).
  const { env: verifiedEnv } = buildVerifiedLaunchEnv(env);
  const td = spawn(
    tauriDriverPath,
    ['--port', String(ports.td), '--native-port', String(ports.native), '--native-driver', msedgedriverPath],
    { env: verifiedEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  ledger.add(td, { role: 'tauri-driver', image: 'tauri-driver.exe' });
  forward(td.stdout, `[td:${label}]`);
  forward(td.stderr, `[td:${label}]`);

  const session = {
    driver: null, td, ports, ledger, label, preexistingAppPids,
    appExe, appImage: basename(appExe), startedAt: new Date().toISOString(), stopped: false,
  };
  // Only warn if the driver dies on its own BEFORE we stopped it. Our own
  // targeted teardown (`taskkill /T /F`) makes it exit non-zero by design.
  td.on('exit', (code) => { if (!session.stopped && code && code !== 0) console.error(`[harness] tauri-driver exited early: ${code}`); });
  try {
    await waitForDriverPorts(ports, { timeoutMs: driverBootTimeoutMs });
    const caps = new Capabilities();
    caps.set('tauri:options', { application: appExe });
    caps.setBrowserName('wry');
    for (const [name, value] of Object.entries(capabilities)) caps.set(name, value);
    session.driver = await withTimeout(
      new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${ports.td}`).build(),
      sessionTimeoutMs,
      `WebDriver session did not start within ${sessionTimeoutMs}ms`,
    );
    const mountCheck = mount || (async (d) => d.executeScript(
      "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
    ));
    const mounted = await waitFor(async () => {
      try { return await mountCheck(session.driver); }
      catch { return false; }
    }, { timeoutMs: mountTimeoutMs, pollMs: 400 });
    if (!mounted) throw new Error(`app UI did not mount within ${mountTimeoutMs}ms`);
    return session;
  } catch (e) {
    await stopTauriSession(session, { cleanupTimeoutMs: 20000 }).catch(() => { /* best effort */ });
    throw e;
  }
}

/**
 * Tear down ONE session and prove its resources are gone. Bounded, idempotent,
 * never throws: it returns the quiescence verdict so the caller can decide
 * whether to abort the suite.
 */
export async function stopTauriSession(session, { cleanupTimeoutMs = 30000 } = {}) {
  if (!session || session.stopped) return { ok: true, already: true };
  session.stopped = true;
  const { ledger, ports } = session;
  const owned = ledger ? ledger.pids() : [];

  // 1. Ask the WebDriver session to close cleanly (bounded; a hang is fine
  //    because step 2 reaps the tree regardless).
  try { if (session.driver) await withTimeout(session.driver.quit(), 15000, 'driver.quit timed out'); } catch { /* reaped below */ }
  session.driver = null;

  // 2. Adopt any app instance this run started (never one that predated it),
  //    then kill every tracked PID's tree in reverse spawn order.
  if (session.appImage && ledger) {
    for (const pid of listProcessesByName(session.appImage)) {
      if (!(session.preexistingAppPids || []).includes(pid)) ledger.note(pid, { role: 'app', image: session.appImage });
    }
  }
  if (ledger) await ledger.killAll({ timeoutMs: 15000 });

  // 3. Any process STILL listening on a port this run allocated and verified
  //    free before launch is, by construction, a residual of this run. Reap it
  //    by PID — the belt-and-braces for a driver that died and orphaned a child.
  for (const port of [ports.td, ports.native]) {
    const pid = portOwnerPid(port);
    if (pid && !owned.includes(pid)) await killProcessTree(pid, { timeoutMs: 10000, reason: `residual owner of port ${port}` });
  }

  // 4. Prove quiet: no owned PID alive, no owned port listening.
  return waitForQuiescence({
    pids: ledger ? ledger.pids() : owned,
    ports: [ports.td, ports.native],
    timeoutMs: cleanupTimeoutMs,
  });
}

/** Convenience: quiescence check for a set of ports without a session. */
export async function assertPortsQuiet(ports, { timeoutMs = 15000 } = {}) {
  return waitForQuiescence({ pids: [], ports, timeoutMs });
}

// ── The canonical harness entry point ───────────────────────────────────────
//
// `openTauriSession()` is the ONE way a harness obtains a driver. It allocates
// free ports, refuses to start while the app is already running (the WebView2
// profile is shared-EXCLUSIVE — a unique per-run profile is not possible from
// test infrastructure), spawns a tracked driver chain, connects, waits for
// mount, and returns a session with `.driver` / `.td` / `.ports` / `.stop()`.
//
// A module-level ledger + registry means `stopAllOpenSessions()` can prove the
// whole process is quiet, so a harness only needs:
//
//   import { openTauriSession } from './lib/tauri-session.mjs';
//   const session = await openTauriSession({ appExe: APP_EXE, env: { GUNNARS_DB_PATH: DB } });
//   ...
//   finally { await session.stop(); }
const sessionLedger = new ProcessLedger();
const openSessions = new Set();
const APP_IMAGE_DEFAULT = 'gunnars-notebook.exe';

// The shared-exclusive WebView2 profile lease. Acquired on the first session
// and held for the life of the harness process (released on exit), so two
// canonical harnesses launched at once cannot both reach an app launch — the
// second refuses with a clear reason instead of colliding on the profile.
let profileLock = null;
function ensureProfileLock() {
  if (profileLock) return;
  const lock = acquireSuiteLock(ACCEPTANCE_LOCK_PATH, { owner: `harness:${process.pid}` });
  if (!lock.acquired) {
    throw Object.assign(
      new Error(`another acceptance harness holds the WebView2 profile lock (pid ${lock.holder?.pid ?? '?'}) — the profile is shared and cannot be isolated; run one harness at a time`),
      { code: 'PROFILE_BUSY', holder: lock.holder },
    );
  }
  profileLock = lock;
  process.on('exit', () => { try { lock.release(); } catch { /* idempotent */ } });
}

/** Refuse to start if the shared-exclusive app/profile is already in use. */
export function assertNoAppRunning(image = APP_IMAGE_DEFAULT) {
  const pids = listProcessesByName(image);
  if (pids.length) {
    throw Object.assign(
      new Error(`${pids.length} ${image} process(es) already running (pids ${pids.join(', ')}); the WebView2 profile is shared and cannot be isolated — close the app first`),
      { code: 'APP_ALREADY_RUNNING', pids },
    );
  }
  return true;
}

export async function openTauriSession({
  appExe, tauriDriverPath, msedgedriverPath, env = {}, capabilities = {}, mount = null, label = '',
  allowExistingApp = false, driverBootTimeoutMs, sessionTimeoutMs, mountTimeoutMs, ledger = sessionLedger,
} = {}) {
  const appImage = basename(appExe || APP_IMAGE_DEFAULT) || APP_IMAGE_DEFAULT;
  // Validate isolation before taking the suite lock / allocating ports, so a
  // refused launch has no side effects at all.
  buildVerifiedLaunchEnv(env);
  ensureProfileLock();
  const preexistingAppPids = listProcessesByName(appImage);
  if (!allowExistingApp && preexistingAppPids.length) {
    throw Object.assign(
      new Error(`${preexistingAppPids.length} ${appImage} process(es) already running (pids ${preexistingAppPids.join(', ')}); the WebView2 profile is shared and cannot be isolated — close the app first`),
      { code: 'APP_ALREADY_RUNNING', pids: preexistingAppPids },
    );
  }
  const [td, native] = await findFreePorts(2);
  const session = await startTauriSession({
    appExe, tauriDriverPath, msedgedriverPath, env, capabilities, mount, label,
    ports: { td, native }, ledger, preexistingAppPids,
    driverBootTimeoutMs, sessionTimeoutMs, mountTimeoutMs,
  });
  openSessions.add(session);
  session.stop = async (opts) => {
    const q = await stopTauriSession(session, opts);
    openSessions.delete(session);
    return q;
  };
  return session;
}

/** Stop every open session (idempotent). Used by the abort guard and finally. */
export async function stopAllOpenSessions(opts) {
  const results = [];
  for (const session of [...openSessions]) {
    results.push(await stopTauriSession(session, opts));
    openSessions.delete(session);
  }
  return results;
}

/**
 * Install ONE abort guard that tears down every open session on Ctrl+C / crash.
 * Call once, early in a harness's main().
 */
export function installSessionAbortGuard() {
  installAbortHandlers({
    onAbort: async () => { await stopAllOpenSessions({ cleanupTimeoutMs: 20000 }); },
    exitCodes: { uncaughtException: 1, unhandledRejection: 1 },
  });
}

export { sleep };
