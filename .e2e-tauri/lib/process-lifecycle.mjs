/**
 * Shared process-lifecycle kernel for the native (WebView2) harnesses.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every harness used to hard-code tauri-driver on :4444 and msedgedriver on
 * :4445, `spawn(...)` them, and tear them down with `td.kill()`. On Windows a
 * spawned child is NOT tied to the lifetime of the node process that spawned
 * it, and `ChildProcess.kill()` terminates ONLY the process it is called on.
 * The release verification hit both halves at once:
 *
 *   • a crashed / Ctrl+C'd / killed harness left tauri-driver (holding :4444)
 *     and msedgedriver alive as ORPHANS — reproduced: spawn, exit without
 *     killing, driver survives;
 *   • the next harness then called `usingServer('http://127.0.0.1:4444')`,
 *     which CONNECTS TO THE ORPHAN whatever spawned, and the orphan's
 *     msedgedriver launched another app instance. Every invocation spawned
 *     more app windows while the single orphan chain served them — so killing
 *     the window or msedgedriver did not stop it.
 *
 * This module owns the rules that make a run single-owner, bounded, and
 * self-cleaning, so those two failures cannot recur. It uses Node built-ins
 * only, so the rules can be unit-tested with fake children (no driver, no app,
 * no provider).
 *
 * The ownership rule is deliberately narrow: a process is "owned" only if this
 * run SPAWNED it (the ledger) or it appeared on a port this run allocated and
 * verified free before launch, or it is one of a known image that provably did
 * not exist before this suite started. Nothing is ever killed by image name
 * globally — every kill is addressed to a specific PID's tree.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { join } from 'node:path';

/**
 * The ONE single-owner lock every harness that can use the shared WebView2
 * profile must hold. Because the profile cannot be isolated per run (Tauri
 * forces it), exclusivity IS the safety property: one acceptance harness per
 * machine at a time, and a second refuses cleanly.
 */
export const ACCEPTANCE_LOCK_PATH = join(os.tmpdir(), 'gn-acceptance.lock');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A stable per-run identity: scenario + run index + pid + short time. */
export function makeRunId(scenario, index) {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `gn_acceptance_${String(scenario).replace(/[^a-z0-9]+/gi, '_')}_${index}_${process.pid}_${stamp}`;
}

/** Poll `predicate` until it is truthy or the deadline passes. Never throws. */
export async function waitFor(predicate, { timeoutMs = 15000, pollMs = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let ok = false;
    try { ok = await predicate(); } catch { ok = false; }
    if (ok) return true;
    if (Date.now() >= deadline) return false;
    await sleep(pollMs);
  }
}

/**
 * Reserve `count` distinct free TCP ports by binding them all at once and then
 * releasing. Binding simultaneously guarantees the ports differ; the
 * single-owner suite lock removes the race with another harness.
 */
export async function findFreePorts(count = 2) {
  const servers = [];
  try {
    for (let i = 0; i < count; i++) {
      const srv = net.createServer();
      srv.unref();
      await new Promise((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', resolve);
      });
      servers.push(srv);
    }
    return servers.map((s) => s.address().port);
  } finally {
    await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  }
}

/**
 * True only if something is accepting connections on the port right now. A
 * socket in TIME_WAIT does not accept, so it reads as not-listening — which is
 * exactly the "TIME_WAIT is fine, LISTEN is not" quiescence rule.
 */
export function isPortListening(port, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (v) => { if (settled) return; settled = true; sock.destroy(); resolve(v); };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, host);
  });
}

/** The PID LISTENING on a local TCP port, or null (via netstat -ano). */
export function portOwnerPid(port) {
  const out = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
  for (const line of (out.stdout || '').split(/\r?\n/)) {
    if (!/LISTENING/i.test(line)) continue;
    const cols = line.trim().split(/\s+/);
    if (!/^TCP/i.test(cols[0] || '')) continue;
    const m = (cols[1] || '').match(/:(\d+)$/);
    if (m && Number(m[1]) === port) {
      const pid = Number(cols[cols.length - 1]);
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
  }
  return null;
}

/** Is a PID alive? `process.kill(pid, 0)` throws ESRCH when gone. */
export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return e && e.code === 'EPERM'; }
}

/** The image name for a PID ("gunnars-notebook.exe"), or null. */
export function processImageName(pid) {
  const out = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  const m = (out.stdout || '').match(/^"([^"]+)"/m);
  return m ? m[1] : null;
}

/** Every PID currently running `image`. */
export function listProcessesByName(image) {
  const out = spawnSync('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  const pids = [];
  for (const line of (out.stdout || '').split(/\r?\n/)) {
    const m = line.match(/^"([^"]+)","(\d+)"/);
    if (m && m[1].toLowerCase() === String(image).toLowerCase()) pids.push(Number(m[2]));
  }
  return [...new Set(pids)];
}

/**
 * Terminate a PID and its whole descendant tree (`taskkill /PID … /T /F`).
 * This is TARGETED to the tree rooted at `pid`; it is never an image-name sweep,
 * so an unrelated user process can never be caught. When `expectedImage` is
 * given, a PID that has been recycled by a different image is refused rather
 * than killed.
 */
export async function killProcessTree(pid, { expectedImage = null, timeoutMs = 15000, reason = '' } = {}) {
  if (!isProcessAlive(pid)) return { ok: true, pid, alreadyGone: true };
  if (expectedImage) {
    const image = processImageName(pid);
    if (image && image.toLowerCase() !== String(expectedImage).toLowerCase()) {
      return { ok: false, pid, refused: true, detail: `pid ${pid} is "${image}", not "${expectedImage}" — refusing (recycled pid)` };
    }
  }
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  const gone = await waitFor(() => !isProcessAlive(pid), { timeoutMs, pollMs: 150 });
  return gone
    ? { ok: true, pid }
    : { ok: false, pid, detail: `pid ${pid} still alive after taskkill /T /F${reason ? ` (${reason})` : ''}` };
}

/**
 * Poll until none of `pids` is alive and none of `ports` is listening, or the
 * deadline passes. Returns `{ ok, detail }`; `detail` names what remained so a
 * failure is never silent.
 */
export async function waitForQuiescence({ pids = [], ports = [], timeoutMs = 30000, pollMs = 300 } = {}) {
  const flatPids = pids.map((p) => (typeof p === 'object' ? p.pid : p)).filter(Boolean);
  const deadline = Date.now() + timeoutMs;
  let detail = { livingPids: [], listeningPorts: [] };
  for (;;) {
    detail = { livingPids: [...new Set(flatPids.filter(isProcessAlive))], listeningPorts: [] };
    for (const port of ports) if (await isPortListening(port)) detail.listeningPorts.push(port);
    if (!detail.livingPids.length && !detail.listeningPorts.length) return { ok: true, detail };
    if (Date.now() >= deadline) return { ok: false, detail };
    await sleep(pollMs);
  }
}

/**
 * An exclusive, single-owner suite lock. One acceptance suite per machine at a
 * time, so two runs can never share the fixed WebView2 profile or collide on a
 * driver port. A lock whose owner PID is dead is stale and is reclaimed once.
 */
export function acquireSuiteLock(lockPath, { owner = 'acceptance' } = {}) {
  const write = () => {
    const fd = fs.openSync(lockPath, 'wx');
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, owner, startedAt: new Date().toISOString() }));
    fs.closeSync(fd);
  };
  const release = () => {
    try {
      const holder = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      if (holder && holder.pid === process.pid) fs.unlinkSync(lockPath);
    } catch { /* already gone — release is idempotent */ }
  };
  try {
    write();
    return { acquired: true, holder: { pid: process.pid, owner }, release };
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    let holder = null;
    try { holder = JSON.parse(fs.readFileSync(lockPath, 'utf8')); } catch { /* unreadable => stale */ }
    if (!holder || !isProcessAlive(holder.pid)) {
      try { fs.unlinkSync(lockPath); } catch { /* raced */ }
      try { write(); return { acquired: true, holder: { pid: process.pid, owner }, release }; }
      catch { return { acquired: false, holder: null, release() {} }; }
    }
    return { acquired: false, holder, release() {} };
  }
}

/**
 * The ledger of processes THIS run spawned or adopted, by role, so it can prove
 * afterwards what it owns and reap exactly that. Never a global sweep.
 */
export class ProcessLedger {
  constructor() { this.entries = []; }

  /** Track a spawned ChildProcess. */
  add(child, { role = 'child', image = null } = {}) {
    const entry = { pid: child && child.pid, role, image, startedAt: new Date().toISOString() };
    this.entries.push(entry);
    return entry;
  }

  /** Adopt an already-running PID this run discovered (port owner / known image). */
  note(pid, { role = 'discovered', image = null } = {}) {
    if (!Number.isInteger(pid) || pid <= 0) return null;
    if (this.entries.some((e) => e.pid === pid)) return this.entries.find((e) => e.pid === pid);
    const entry = { pid, role, image, startedAt: new Date().toISOString() };
    this.entries.push(entry);
    return entry;
  }

  pids() { return [...new Set(this.entries.map((e) => e.pid).filter((p) => Number.isInteger(p) && p > 0))]; }
  roles() { return [...new Set(this.entries.map((e) => e.role))]; }
  snapshot() { return this.entries.map(({ pid, role, image, startedAt }) => ({ pid, role, image, startedAt })); }

  /** Tear down every tracked PID (reverse spawn order). Idempotent. */
  async killAll({ timeoutMs = 15000 } = {}) {
    const results = [];
    for (const entry of [...this.entries].reverse()) {
      if (!isProcessAlive(entry.pid)) continue;
      results.push(await killProcessTree(entry.pid, { expectedImage: entry.image, timeoutMs, reason: entry.role }));
    }
    return results;
  }
}

/**
 * Wrap an async function so it runs AT MOST ONCE no matter how many times it is
 * called. Abort cleanup, the run `finally`, and the suite tail all funnel here,
 * so a single Ctrl+C cannot start a second teardown.
 */
export function makeIdempotent(fn) {
  let started = false;
  let result;
  return (...args) => {
    if (!started) { started = true; result = Promise.resolve().then(() => fn(...args)); }
    return result;
  };
}

/**
 * Run `count` attempts strictly one after another. Each index invokes `run`
 * EXACTLY ONCE — never retried, never replaced, never concurrent — which is the
 * "no retry-until-green, exact attempt accounting" contract. `onSettled` may
 * return `true` to stop the suite (e.g. a failed quiescence gate) before the
 * next attempt launches anything.
 */
export async function runSequentially(count, run, { onSettled } = {}) {
  const records = [];
  for (let index = 1; index <= count; index++) {
    const rec = { index, startedAt: new Date().toISOString() };
    const started = Date.now();
    try { rec.result = await run(index); rec.ok = !(rec.result && rec.result.ok === false); }
    catch (e) { rec.ok = false; rec.error = String((e && e.message) || e); }
    rec.ms = Date.now() - started;
    rec.finishedAt = new Date().toISOString();
    records.push(rec);
    if (onSettled) {
      const stop = await onSettled(rec, index);
      if (stop) { rec.aborted = true; break; }
    }
  }
  return records;
}

/**
 * Run the fixed attempt list and STOP at the first FAILED attempt.
 *
 * This is the certification contract, not retry behaviour: a product attempt is
 * never retried and never replaced, and once one fails the run is over — later
 * attempts must not begin. The previous release verification recorded a failure
 * and kept going through every remaining attempt, which turned "first result
 * counts" into "keep trying until something passes".
 *
 * `run` must resolve `{ ok: boolean, ... }` (a throw is also a failure). Returns
 * `{ started, completed, records }`: on the first failure `started === completed`
 * and no later index was ever invoked.
 */
export async function runAttemptsStopOnFailure(count, run, { onAttemptStarted } = {}) {
  let started = 0;
  const records = await runSequentially(
    count,
    async (index) => {
      started += 1;
      if (onAttemptStarted) await onAttemptStarted(index);
      return run(index);
    },
    // Stop before the NEXT attempt launches. A failed run is recorded exactly
    // once and is never retried.
    { onSettled: (rec) => rec.ok === false },
  );
  return { started, completed: records.length, records };
}

/**
 * The ONE place the suite decides its verdict, so it cannot print a PASS before
 * the final quiescence gate has passed. A non-quiet machine is a hard failure
 * whatever the product checks said.
 */
export function computeVerdict({ quiescence, failures = [] } = {}) {
  const quiet = !!(quiescence && quiescence.ok);
  const clean = failures.length === 0;
  const passed = quiet && clean;
  return {
    passed,
    exitCode: passed ? 0 : 1,
    quiescenceOk: quiet,
    failures,
    message: !quiet
      ? `FAILED — resources did not reach quiescence: ${JSON.stringify(quiescence && quiescence.detail)}`
      : clean
        ? 'PASSED'
        : `FAILED — ${failures.length} check failure(s)`,
  };
}

/**
 * Install one-shot abort handlers. Cleanup runs at most once (idempotent), so a
 * single Ctrl+C cannot start a second teardown, and it never re-enters itself.
 */
export function installAbortHandlers({ onAbort, exitCodes = {} } = {}) {
  let handling = false;
  const handle = async (signal) => {
    if (handling) return;
    handling = true;
    try { await onAbort(signal); }
    catch (e) { console.error(`[harness] cleanup during ${signal} failed: ${(e && e.message) || e}`); }
    process.exit(exitCodes[signal] ?? 130);
  };
  process.on('SIGINT', () => { void handle('SIGINT'); });
  process.on('SIGTERM', () => { void handle('SIGTERM'); });
  process.on('uncaughtException', (err) => { console.error('[harness] uncaught exception:', err); void handle('uncaughtException'); });
  process.on('unhandledRejection', (err) => { console.error('[harness] unhandled rejection:', err); void handle('unhandledRejection'); });
}
