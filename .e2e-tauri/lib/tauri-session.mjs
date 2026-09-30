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
import { basename } from 'node:path';
import seleniumPkg from 'selenium-webdriver';
import {
  isPortListening, killProcessTree, listProcessesByName, portOwnerPid, sleep, waitFor, waitForQuiescence,
} from './process-lifecycle.mjs';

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
  label = '', preexistingAppPids = [],
  driverBootTimeoutMs = 25000, sessionTimeoutMs = 60000, mountTimeoutMs = 90000,
} = {}) {
  const td = spawn(
    tauriDriverPath,
    ['--port', String(ports.td), '--native-port', String(ports.native), '--native-driver', msedgedriverPath],
    { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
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
    session.driver = await withTimeout(
      new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${ports.td}`).build(),
      sessionTimeoutMs,
      `WebDriver session did not start within ${sessionTimeoutMs}ms`,
    );
    const mounted = await waitFor(async () => {
      try {
        return await session.driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        );
      } catch { return false; }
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

export { sleep };
