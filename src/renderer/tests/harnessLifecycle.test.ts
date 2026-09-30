/**
 * Harness lifecycle guards (3.79.6).
 *
 * These test the shared kernel that makes a native acceptance run single-owner,
 * bounded and self-cleaning — the rules the release-verification runaway broke.
 * They use fake/dummy children only: no tauri-driver, no msedgedriver, no app,
 * no provider. The point is the LIFECYCLE, and the lifecycle is pure process
 * bookkeeping.
 *
 * The kernel lives in `.e2e-tauri/lib/`, so this file also carries source-level
 * assertions for the parts that are ordering, not logic — a suite that prints a
 * PASS before it has proven quiet, or that retries an attempt, is exactly the
 * failure being guarded.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import {
  ProcessLedger,
  acquireSuiteLock,
  computeVerdict,
  findFreePorts,
  isPortListening,
  isProcessAlive,
  killProcessTree,
  makeIdempotent,
  makeRunId,
  runSequentially,
  waitFor,
  waitForQuiescence,
} from '../../../.e2e-tauri/lib/process-lifecycle.mjs';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A long-lived fake process (stands in for driver/app). */
function spawnFake(tag: string) {
  return spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)', tag], {
    stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true,
  });
}

/** A fake parent that itself spawns a fake grandchild, to prove /T reaping. */
function spawnFakeTree() {
  const code = `
    const { spawn } = require('node:child_process');
    const g = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: ['ignore','ignore','ignore'] });
    g.unref();
    process.stdout.write(String(g.pid) + '\\n');
    setInterval(()=>{},1000);
  `;
  return spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
}

const spawned: number[] = [];
afterEach(async () => {
  for (const pid of spawned.splice(0)) {
    if (isProcessAlive(pid)) await killProcessTree(pid, { timeoutMs: 5000 }).catch(() => {});
  }
});

async function holdPort(): Promise<{ port: number; close: () => Promise<void> }> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const port = (srv.address() as net.AddressInfo).port;
  return { port, close: () => new Promise<void>((r) => srv.close(() => r())) };
}

describe('exact attempt accounting (runSequentially)', () => {
  it('runs one requested attempt exactly once and never overlaps', async () => {
    let active = 0; let maxActive = 0; const order: number[] = [];
    const records = await runSequentially(3, async (i) => {
      active += 1; maxActive = Math.max(maxActive, active); order.push(i);
      await sleep(20);
      active -= 1;
      return { ok: true };
    });
    expect(order).toEqual([1, 2, 3]);
    expect(maxActive).toBe(1); // strictly sequential — no overlap
    expect(records).toHaveLength(3);
  });

  it('a failed product attempt is NOT retried and is recorded as one attempt', async () => {
    let calls = 0;
    const records = await runSequentially(3, async (i) => {
      calls += 1;
      if (i === 2) throw new Error('product refusal');
      return { ok: true };
    });
    expect(calls).toBe(3); // exactly the requested count — no replacement success
    expect(records.map((r) => r.ok)).toEqual([true, false, true]);
    expect(records[1].error).toContain('product refusal');
  });

  it('onSettled stops the suite before another attempt launches (quiescence abort)', async () => {
    let calls = 0;
    const records = await runSequentially(5, async () => { calls += 1; return { ok: true }; }, {
      onSettled: (_rec, index) => index === 1, // pretend the first run left the machine busy
    });
    expect(calls).toBe(1);
    expect(records).toHaveLength(1);
    expect(records[0].aborted).toBe(true);
  });
});

describe('ownership and tree reaping', () => {
  it('kills every tracked child, and the whole tree', async () => {
    const child = spawnFake('owned');
    spawned.push(child.pid!);
    const tree = spawnFakeTree();
    const grandchildPid = await new Promise<number>((resolve) => {
      tree.stdout!.once('data', (d) => resolve(Number(String(d).trim())));
    });
    spawned.push(tree.pid!);

    const ledger = new ProcessLedger();
    ledger.add(child, { role: 'driver', image: 'node.exe' });
    ledger.add(tree, { role: 'app-tree', image: 'node.exe' });
    ledger.note(grandchildPid, { role: 'grandchild', image: 'node.exe' });

    expect(isProcessAlive(child.pid!)).toBe(true);
    expect(isProcessAlive(grandchildPid)).toBe(true);

    await ledger.killAll({ timeoutMs: 8000 });
    const q = await waitForQuiescence({ pids: [child.pid!, tree.pid!, grandchildPid], timeoutMs: 8000 });
    expect(q.ok).toBe(true);
  });

  it('an UNRELATED process is never targeted by a ledger teardown', async () => {
    const unrelated = spawnFake('unrelated');
    spawned.push(unrelated.pid!);
    const owned = spawnFake('owned');
    spawned.push(owned.pid!);

    const ledger = new ProcessLedger();
    ledger.add(owned, { role: 'driver', image: 'node.exe' });
    await ledger.killAll({ timeoutMs: 8000 });

    expect(isProcessAlive(owned.pid!)).toBe(false);
    expect(isProcessAlive(unrelated.pid!)).toBe(true); // untouched
  });

  it('refuses to kill a PID whose image does not match (recycled-pid guard)', async () => {
    const child = spawnFake('recycled');
    spawned.push(child.pid!);
    const res = await killProcessTree(child.pid!, { expectedImage: 'definitely-not-node.exe', timeoutMs: 4000 });
    expect(res.ok).toBe(false);
    expect(res.refused).toBe(true);
    expect(isProcessAlive(child.pid!)).toBe(true);
  });
});

describe('ports', () => {
  it('allocates distinct free ports', async () => {
    const [a, b] = await findFreePorts(2);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
    expect(a).not.toBe(b);
    expect(await isPortListening(a)).toBe(false);
    expect(await isPortListening(b)).toBe(false);
  });

  it('detects a LISTENing port and reports it as a bounded quiescence failure', async () => {
    const held = await holdPort();
    try {
      expect(await isPortListening(held.port)).toBe(true);
      const q = await waitForQuiescence({ ports: [held.port], timeoutMs: 900 });
      expect(q.ok).toBe(false);
      expect(q.detail.listeningPorts).toContain(held.port);
    } finally {
      await held.close();
    }
    // And a free port is quiet.
    expect((await waitForQuiescence({ ports: [held.port], timeoutMs: 900 })).ok).toBe(true);
  });
});

describe('single-owner suite lock', () => {
  it('refuses to start when a live owner holds the lock, reclaims a stale one', async () => {
    const lockPath = join(os.tmpdir(), `gn_test_lock_${process.pid}.lock`);
    try { fs.rmSync(lockPath, { force: true }); } catch { /* fresh */ }
    const first = acquireSuiteLock(lockPath, { owner: 'test' });
    expect(first.acquired).toBe(true);

    const second = acquireSuiteLock(lockPath, { owner: 'test' });
    expect(second.acquired).toBe(false); // same live pid => held

    first.release();
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 999_999_999, owner: 'dead' }));
    const third = acquireSuiteLock(lockPath, { owner: 'test' });
    expect(third.acquired).toBe(true); // stale (dead pid) => reclaimed
    third.release();
    expect(fs.existsSync(lockPath)).toBe(false);
  });
});

describe('abort + verdict', () => {
  it('makeIdempotent runs its work at most once', async () => {
    let calls = 0;
    const cleanup = makeIdempotent(async () => { calls += 1; await sleep(5); });
    await Promise.all([cleanup(), cleanup(), cleanup()]);
    expect(calls).toBe(1);
  });

  it('the verdict never passes while resources are not quiet', () => {
    const bad = computeVerdict({ quiescence: { ok: false, detail: { listeningPorts: [4444] } }, failures: [] });
    expect(bad.passed).toBe(false);
    expect(bad.exitCode).toBe(1);
    expect(bad.message).toContain('quiescence');

    const dirty = computeVerdict({ quiescence: { ok: true }, failures: ['one check failed'] });
    expect(dirty.passed).toBe(false);

    const good = computeVerdict({ quiescence: { ok: true }, failures: [] });
    expect(good.passed).toBe(true);
    expect(good.exitCode).toBe(0);
  });

  it('makeRunId is unique per run', () => {
    const ids = [1, 2, 3].map((i) => makeRunId('artifact', i));
    expect(new Set(ids).size).toBe(3);
    expect(ids[0].startsWith('gn_acceptance_artifact_1_')).toBe(true);
  });

  it('waitFor is bounded and never throws', async () => {
    expect(await waitFor(() => true, { timeoutMs: 100 })).toBe(true);
    expect(await waitFor(() => false, { timeoutMs: 200, pollMs: 50 })).toBe(false);
    expect(await waitFor(() => { throw new Error('boom'); }, { timeoutMs: 150 })).toBe(false);
  });
});

describe('harness source contract (3.79.6 hardening)', () => {
  const harness = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'atlas-acceptance-artifacts.mjs'), 'utf8');

  it('owns the driver chain through the shared helper — no bare spawn/td.kill', () => {
    expect(harness).toContain("from './lib/tauri-session.mjs'");
    expect(harness).toContain("from './lib/process-lifecycle.mjs'");
    expect(harness).toContain('startTauriSession(');
    expect(harness).toContain('stopTauriSession(');
    // The unsafe pattern: spawning tauri-driver directly and killing only it.
    expect(harness).not.toMatch(/spawn\s*\(\s*TAURI_DRIVER/);
    expect(harness).not.toMatch(/\.td\s*\.\s*kill\s*\(/);
  });

  it('runs attempts strictly sequentially and never in a retry loop', () => {
    expect(harness).toContain('runSequentially(');
    expect(harness).toContain('requestedRuns');
    expect(harness).toContain('startedRuns');
    expect(harness).toContain('completedRuns');
    // No retry-until-green loop around attempts.
    expect(harness).not.toMatch(/while\s*\(\s*attempt/);
    expect(harness).not.toMatch(/for\s*\(\s*(?:let\s+)?attempt/);
  });

  it('verdict is gated on a final quiescence proof', () => {
    expect(harness).toContain('computeVerdict(');
    expect(harness.indexOf('computeVerdict(')).toBeGreaterThan(harness.indexOf('finalQuiescence'));
  });

  it('never sweeps processes by image name', () => {
    expect(harness).not.toMatch(/taskkill['"]?\s*,\s*\[['"]\/IM/);
    expect(harness).not.toContain('/IM');
  });
});
