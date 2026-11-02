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
  ACCEPTANCE_LOCK_PATH,
  ProcessLedger,
  acquireSuiteLock,
  computeVerdict,
  findFreePorts,
  isPortListening,
  isProcessAlive,
  killProcessTree,
  makeIdempotent,
  makeRunId,
  runAttemptsStopOnFailure,
  runSequentially,
  waitFor,
  waitForQuiescence,
} from '../../../.e2e-tauri/lib/process-lifecycle.mjs';
import { openTauriSession } from '../../../.e2e-tauri/lib/tauri-session.mjs';
import { waitForChatStart } from '../../../.e2e-tauri/lib/chat-readiness.mjs';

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

describe('certification stops at the first failed product attempt (3.79.6)', () => {
  it('a failed Attempt 1 ends the run — Attempt 2 is never invoked', async () => {
    const invoked: number[] = [];
    const suite = await runAttemptsStopOnFailure(7, async (i) => {
      invoked.push(i);
      return { ok: i !== 1 }; // Attempt 1 fails; a green Attempt 2 must never run.
    });
    expect(invoked).toEqual([1]);
    expect(suite.started).toBe(1);
    expect(suite.completed).toBe(1); // started === completed once stopped
    expect(suite.completed).toBeLessThan(7);
    expect(suite.records.map((r) => r.ok)).toEqual([false]);
  });

  it('a throw is a failure and also stops the run', async () => {
    const invoked: number[] = [];
    const suite = await runAttemptsStopOnFailure(5, async (i) => {
      invoked.push(i);
      if (i === 2) throw new Error('boom');
      return { ok: true };
    });
    expect(invoked).toEqual([1, 2]);
    expect(suite.started).toBe(2);
    expect(suite.completed).toBe(2);
  });

  it('an all-passing run invokes every attempt exactly once, in order', async () => {
    const invoked: number[] = [];
    const suite = await runAttemptsStopOnFailure(4, async (i) => {
      invoked.push(i);
      return { ok: true };
    });
    expect(invoked).toEqual([1, 2, 3, 4]);
    expect(suite.started).toBe(4);
    expect(suite.completed).toBe(4);
  });

  it('onAttemptStarted fires only for attempts that actually begin', async () => {
    const began: number[] = [];
    await runAttemptsStopOnFailure(6, async (i) => ({ ok: i !== 3 }), { onAttemptStarted: (i) => began.push(i) });
    expect(began).toEqual([1, 2, 3]); // never 4
  });
});

describe('release-verification 3.79.6 harness contract', () => {
  const src = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'release-verification-3796.mjs'), 'utf8');

  it('stops at the first failed product attempt (no for-loop over every attempt)', () => {
    expect(src).toContain('runAttemptsStopOnFailure(');
    expect(src).not.toMatch(/for\s*\(\s*const\s+att\s+of\s+attempts/);
  });

  it('opens the canonical document the PROVEN way for an open-document attempt', () => {
    // The previous version clicked a bare text node on the Notebook's default
    // tab, where the workspace is not mounted — so surfaceArtifactId stayed
    // unset and the open-document scenario ran with no document open.
    expect(src).toContain('nb-artifacts-tab');
    expect(src).toContain('artifact-list-item');
    expect(src).toContain('artifact-back');
  });
});

/**
 * 3.79.6 consolidation: ONE canonical test-process lifecycle.
 *
 * Every canonical release/acceptance harness must obtain its driver through
 * `openTauriSession` (or the lower-level `startTauriSession` in the artifact
 * acceptance) — never a bare `spawn(TAURI_DRIVER)`, a `td.kill()` teardown, or a
 * hard-coded :4444/:4445. The remaining spawners are an EXPLICIT baseline of
 * developer/one-off harnesses not on any release gate; the guard fails if a NEW
 * spawner appears, so the deviation cannot spread silently.
 */
describe('canonical harness lifecycle contract (3.79.6 consolidation)', () => {
  const dir = join(process.cwd(), '.e2e-tauri');
  const readHarness = (name: string) => fs.readFileSync(join(dir, name), 'utf8');
  const isSpawner = (src: string) => /spawn\s*\(\s*TAURI_DRIVER/s.test(src);

  // Documented release/acceptance gates + the frozen acceptance family. These
  // MUST use the canonical helper.
  const CANONICAL = [
    'smoke.mjs',
    'artifact-journey.mjs',
    'atlas-e2e.mjs',
    'atlas-e2e-routine-skill.mjs',
    'lifecycle-ui.mjs',
    'settings-model-picker.mjs',
    'perf-large-project.mjs',
    'day-in-the-life.mjs',
    'cloud-seam-regression.mjs',
    'atlas-acceptance-artifacts.mjs',
    'atlas-acceptance-attachment.mjs',
    'atlas-acceptance-mailbox.mjs',
    'atlas-acceptance-semantics.mjs',
    'atlas-acceptance-visual.mjs',
    'atlas-acceptance-visual-survey.mjs',
    'atlas-acceptance-survey-3792.mjs',
    'atlas-acceptance-boundary-live.mjs',
    'atlas-repro-visual-survey.mjs',
    // 3.79.7 — the project-scoped library native acceptance (canonical lifecycle).
    'project-library-journey.mjs',
    // 3.79.28 — Work Product deletion acceptance (isolated root, canonical lifecycle).
    'work-product-delete.mjs',
    // 3.79.33 corrective — proactive auto-pause acceptance (isolated root, canonical lifecycle).
    'atlas-auto-pause.mjs',
    // 3.79.36 — Playbook durable-approval acceptance (isolated root, canonical lifecycle).
    'atlas-playbook-approval.mjs',
  ];

  // Known developer/one-off harnesses still on the old lifecycle — recorded so
  // the set cannot grow unnoticed. Migrating these is the documented follow-up.
  const NON_CANONICAL_BASELINE = [
    'attachment-journey.mjs',
    'visual-journey.mjs',
    'visual-survey-defect.mjs',
    'evidence-selection.mjs',
    'evidence-boundary.mjs',
    'evidence-boundary-siblings.mjs',
    'evidence-live-acceptance.mjs',
    'claim-boundary.mjs',
    'gate-b-local-qwen.mjs',
    'gate-b2-bounded-skill.mjs',
    'atlas-cloud-certify.mjs',
    'atlas-e2e-failures.mjs',
    'atlas-fallback-hybrid.mjs',
    'atlas-final-certify.mjs',
    'capability-verification.mjs',
    'communications-live-sanity.mjs',
    'pulse-live-sanity.mjs',
  ];

  it('every canonical harness uses the one owned lifecycle', () => {
    for (const name of CANONICAL) {
      const src = readHarness(name);
      expect(src, `${name} must import the shared session helper`).toContain("from './lib/tauri-session.mjs'");
      expect(
        src.includes('openTauriSession(') || src.includes('startTauriSession('),
        `${name} must obtain the driver through the helper`,
      ).toBe(true);
      expect(isSpawner(src), `${name} must not spawn tauri-driver directly`).toBe(false);
      expect(src, `${name} must not teardown with td.kill()`).not.toMatch(/\.td\s*\.\s*kill|\.td\.kill/);
      expect(src, `${name} must not hard-code the release driver ports`).not.toMatch(/\b4444\b|\b4445\b/);
    }
  });

  it('the set of legacy spawners is exactly the recorded baseline (no silent growth)', () => {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs'));
    const spawners = files.filter((f) => isSpawner(readHarness(f))).sort();
    expect(spawners).toEqual([...NON_CANONICAL_BASELINE].sort());
    for (const name of CANONICAL) expect(spawners).not.toContain(name);
  });

  it('the artifact acceptance has no whole-suite provider retry-until-green (only the bounded per-case C-site policy)', () => {
    const src = readHarness('atlas-acceptance-artifacts.mjs');
    expect(src).not.toMatch(/while\s*\(\s*attempt/);
    expect(src).not.toMatch(/attempt\s*<\s*3/);
    expect(src).toContain('runSequentially(');
    // 3.79.19 K-3: the ONE bounded retry policy is the C-site compose-heavy edit.
    // It is explicit, capped at three tries, records model variance when a try
    // applies after a safe refusal, and stops immediately on a data hazard.
    expect(src).toContain('MAX_C_SITE_TRIES = 3');
    expect(src).toMatch(/for\s*\(\s*let\s+cSiteTry\s*=\s*1;\s*cSiteTry\s*<=\s*MAX_C_SITE_TRIES/);
    expect(src).toContain('MODEL VARIANCE — APPLICATION SAFETY PASS');
    expect(src).toContain('if (!safeRefusal) break; // a data hazard');
  });

  it('the attachment acceptance runs ONE product turn (no retry loop, one attempt record)', () => {
    const src = readHarness('atlas-acceptance-attachment.mjs');
    expect(src).not.toMatch(/while\s*\(\s*attempt/);
    expect(src).not.toMatch(/attempt\s*<\s*3/);
    // The single attempt is recorded explicitly; there is no retry timer.
    expect(src).toContain('turnAttempts = [{ attempt: 1');
  });

  it('no canonical harness sweeps by image name', () => {
    for (const name of CANONICAL) {
      const src = readHarness(name);
      expect(src, `${name} must not use a global image kill`).not.toContain('/IM');
    }
  });

  // The intermittent "chat did not start" (artifact-journey) was a harness
  // observing the TRANSIENT `disabled` attribute to prove a turn had STARTED: a
  // fast turn sets and clears it between two polls. The GLOBAL chat
  // (ChatInterface) clears its input and sets `loading` in the SAME React
  // commit, so an emptied input is a durable acceptance signal — every
  // global-chat canonical harness now uses lib/chat-readiness.mjs.
  //
  // NOT migrated, deliberately: the NOTEBOOK chat input (EnhancedChatPanel)
  // derives `loading` from the STORE (`isStreaming`), which turns true AFTER the
  // synchronous `setInput('')` — so the input-clear signal is unsafe there. The
  // four acceptance harnesses that drive it keep their original observation
  // wait, as does artifact-journey's Notebook panel. They are recorded here so
  // the set cannot grow silently.
  const TRANSIENT_START_WAIT_BASELINE = [
    // Notebook-input harnesses (store-driven loading; input-clear is not safe).
    'artifact-journey.mjs', // its global chat() uses the helper; this is the nbInput line
    'atlas-acceptance-artifacts.mjs',
    'atlas-acceptance-survey-3792.mjs',
    'atlas-acceptance-visual-survey.mjs',
    'atlas-repro-visual-survey.mjs',
    // 3.79.9 — the native vision image-type acceptance drives the NOTEBOOK chat
    // (it navigates to #/notebook and selects a document there), so the
    // store-driven `loading` makes the input-clear signal unsafe for it exactly
    // as for the harnesses above. Recorded here instead of migrated.
    'atlas-acceptance-vision-image-type.mjs',
    // 3.79.7 — project-library-journey drives the NOTEBOOK chat only.
    'project-library-journey.mjs',
    // Developer / one-off harnesses still on the old lifecycle.
    'atlas-cloud-certify.mjs',
    'atlas-fallback-hybrid.mjs',
    'atlas-final-certify.mjs',
    // The JARVIS cloud benchmark is a one-off measurement harness; it drives the
    // global chat through the older readiness wait and is not a product gate.
    'atlas-jarvis-benchmark.mjs',
    'attachment-journey.mjs',
    'claim-boundary.mjs',
    'evidence-boundary-siblings.mjs',
    'evidence-boundary.mjs',
    'evidence-live-acceptance.mjs',
    'evidence-selection.mjs',
    'gate-b-local-qwen.mjs',
    'visual-journey.mjs',
    'visual-survey-defect.mjs',
  ];
  const transientStartWait = (src: string) => /getAttribute\('disabled'\)\)\s*!==\s*null/.test(src);

  // The canonical harnesses that drive the GLOBAL chat and therefore must use the
  // durable readiness wait. (smoke / settings-model-picker / perf-large-project /
  // cloud-seam-regression / routine-skill never send chat; the Notebook-input
  // harnesses are listed in the baseline above.)
  const GLOBAL_CHAT_CANONICAL = [
    'artifact-journey.mjs',
    'atlas-e2e.mjs',
    'atlas-acceptance-attachment.mjs',
    'atlas-acceptance-boundary-live.mjs',
    'atlas-acceptance-mailbox.mjs',
    'atlas-acceptance-semantics.mjs',
    'atlas-acceptance-visual.mjs',
    // 3.79.21 — the live chat-image and controlled cloud→local fallback
    // acceptances drive the GLOBAL chat (the paperclip/file-input path), so they
    // use the durable readiness wait too.
    'atlas-acceptance-chat-image-live.mjs',
    'atlas-acceptance-chat-image-fallback.mjs',
    'day-in-the-life.mjs',
    'lifecycle-ui.mjs',
    // 3.79.33 corrective — drives the GLOBAL chat to prove turn-start auto-pause.
    'atlas-auto-pause.mjs',
    // B2 reliability closeout — drives the GLOBAL chat for the deterministic
    // project-overview route, Stop/recovery and the review bookmark.
    'atlas-b2-reliability-closeout.mjs',
  ];

  it('every global-chat canonical harness uses the durable readiness wait', () => {
    for (const name of GLOBAL_CHAT_CANONICAL) {
      const src = readHarness(name);
      expect(src, `${name} must import the readiness helper`).toContain("from './lib/chat-readiness.mjs'");
      expect(src, `${name} must use waitForChatStart`).toContain('waitForChatStart(');
    }
  });

  it('the set of files still using a transient chat-start wait is exactly the recorded baseline', () => {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs'));
    const users = files.filter((f) => transientStartWait(readHarness(f))).sort();
    expect(users).toEqual([...TRANSIENT_START_WAIT_BASELINE].sort());
  });

  it('openTauriSession refuses to start while another harness holds the shared profile lock', async () => {
    fs.rmSync(ACCEPTANCE_LOCK_PATH, { force: true });
    const held = acquireSuiteLock(ACCEPTANCE_LOCK_PATH, { owner: 'test' });
    expect(held.acquired).toBe(true);
    try {
      await expect(
        openTauriSession({
          appExe: 'gunnars-notebook.exe',
          tauriDriverPath: 'x',
          msedgedriverPath: 'y',
          // The fail-closed launch guard runs BEFORE the profile lock: without
          // an explicit disposable root it refuses first. Pass one so this test
          // still reaches — and proves — the shared-profile refusal it is about.
          env: { GUNNARS_DB_PATH: join(os.tmpdir(), `gn_lifecycle_${process.pid}.db`) },
        }),
      ).rejects.toMatchObject({ code: 'PROFILE_BUSY' });
    } finally {
      held.release();
      fs.rmSync(ACCEPTANCE_LOCK_PATH, { force: true });
    }
  });
});

describe('deterministic chat-start readiness (lib/chat-readiness.mjs)', () => {
  // A driver whose textarea state changes per poll, exactly the shape the real
  // WebView2 exposes: `value` and `disabled` sampled together.
  const makeDriver = (states: Array<{ value: string; disabled: boolean }>) => {
    let i = 0;
    return {
      calls: () => i,
      executeScript: async () => states[Math.min(i++, states.length - 1)],
    };
  };

  it('resolves when the input clears even though `disabled` is NEVER observed — the trace the old wait timed out on', async () => {
    // The exact intermittent failure: the turn starts AND finishes between two
    // polls, so `disabled` is never seen true. The old predicate (disabled-only)
    // cannot resolve this trace; the durable input-clear does.
    const driver = makeDriver([
      { value: 'Mark it done', disabled: false },
      { value: '', disabled: false },
    ]);
    await expect(waitForChatStart(driver, {}, { timeoutMs: 500, pollMs: 5 })).resolves.toBeUndefined();
  });

  it('still resolves when `loading` IS observed (the old signal is kept, not replaced)', async () => {
    const driver = makeDriver([
      { value: 'text', disabled: false },
      { value: 'text', disabled: true },
    ]);
    await expect(waitForChatStart(driver, {}, { timeoutMs: 500, pollMs: 5 })).resolves.toBeUndefined();
  });

  it('still fails loudly when a turn never starts (non-empty box, loading never set)', async () => {
    const driver = makeDriver([{ value: 'text', disabled: false }]);
    await expect(
      waitForChatStart(driver, {}, { timeoutMs: 60, pollMs: 5, message: 'chat did not start' }),
    ).rejects.toThrow('chat did not start');
  });
});

/**
 * 3.79.21 — the vision drawing live acceptance failed during re-analysis
 * sequencing: it treated the mere EXISTENCE of an analysis revision as "the job
 * finished". The worker persists the revision at ~60% ("Storing results") and
 * only later marks the job `completed`, so a re-analysis queued in that window is
 * correctly refused by the duplicate-job guard. The harness now waits for the
 * JOB's terminal state (bounded poll) before re-analysing.
 */
describe('vision drawing live acceptance waits for the job terminal state (3.79.21)', () => {
  const src = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'atlas-acceptance-vision-drawing-live.mjs'), 'utf8');

  it('polls the ingest job to a terminal state — a revision alone is not completion', () => {
    expect(src).toContain('ingest_job_get');
    expect(src).toContain('waitForVisionJob(');
    // The actual JobStatus vocabulary (ingest_worker.rs), never an invented name.
    expect(src).toContain("const TERMINAL_JOB_STATES = ['completed', 'failed']");
    // The re-analysis (`const second =`) must be gated behind the wait; the FIRST
    // vision_reanalyze is the initial queue, so ordering is proven against `second`.
    const firstWait = src.indexOf('waitForVisionJob(');
    expect(firstWait).toBeGreaterThan(-1);
    expect(firstWait).toBeLessThan(src.indexOf('const second ='));
  });

  it('never gates completion on an arbitrary fixed sleep', () => {
    // The old harness slept 1500ms then re-queued, racing the still-running job…
    expect(src).not.toContain('await sleep(1500)');
    // …and polled only for a revision's existence for up to 90 ticks.
    expect(src).not.toMatch(/for\s*\(\s*let\s+i\s*=\s*0;\s*i\s*<\s*90/);
    // The bounded poller is the shared, tested one — not a local loop.
    expect(src).toContain("from './lib/process-lifecycle.mjs'");
    expect(src).toContain('waitFor(');
  });

  it('a timeout names job status, revision, provider and model — without key metadata', () => {
    expect(src).toContain('status=');
    expect(src).toContain('revision=');
    expect(src).toContain('provider=');
    expect(src).toContain('model=');
    // PART 6: no secret metadata is printed — the key length is gone.
    expect(src).not.toMatch(/KEY\.length/);
    expect(src).toContain('key=<set>');
  });

  it('proves the re-analysis contract: prior preserved, new current, source untouched', () => {
    expect(src).toContain('the prior analysis revision is preserved and unchanged');
    expect(src).toContain('a NEW revision was created and is current');
    expect(src).toContain('the source asset file is unchanged on disk');
  });
});

/**
 * 3.79.21 — the chat-image LIVE acceptance must run the WHOLE turn on a
 * cloud-configured isolated instance.
 *
 * The prior version let an image turn on a fresh local-only root make TWO calls:
 * gemini for the image PRE-PASS (the test-provider override forces it) and the
 * LOCAL CPU model for the ordinary chat ANSWER (`routeTurn`: "provider is
 * local-only"). The acceptance then depended on local model latency, and after a
 * local timeout the product presented a recovery choice (Dismiss / Use Cloud)
 * that the operator had to resolve by hand — nothing progressed automatically.
 * That is not the acceptance contract for GEMINI image capability.
 *
 * The harness now CLOUD-configures the instance first (the same proven mechanism
 * as `atlas-acceptance-ordinary-chat-live.mjs`), proves the app routed the turn
 * CLOUD, and fails on ANY local call during the turn — with no special allowance
 * for a local text answer, and no dependency on the timeout/recovery dialog.
 */
describe('live chat-image acceptance runs the whole turn CLOUD-configured (3.79.21)', () => {
  const image = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'atlas-acceptance-chat-image-live.mjs'), 'utf8');
  const ordinary = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'atlas-acceptance-ordinary-chat-live.mjs'), 'utf8');

  it('cloud-configures the isolated instance BEFORE the image is submitted', () => {
    // The same two owners the Settings UI writes: the SQLite settings row and the
    // renderer store, then a remount.
    expect(image).toContain("aiProvider: 'openrouter'");
    expect(image).toContain("cloudProvider: 'gemini'");
    expect(image).toContain("settings_update");
    expect(image).toContain("localStorage.getItem('gunnars-ai-settings')");
    expect(image).toContain('navigate().refresh()');
    // The configuration must precede the submit, or the turn boots local again.
    expect(image.indexOf('settings_update')).toBeGreaterThan(-1);
    expect(image.indexOf('settings_update')).toBeLessThan(image.indexOf('sendKeys(Key.ENTER)'));
  });

  it('verifies routed-cloud and forbids ANY local model call during the turn', () => {
    // The app's own cloud-routing decision is asserted, not inferred.
    expect(image).toContain('Turn routed to CLOUD');
    // The blanket "no local provider anywhere" predicate is REQUIRED now — the
    // instance is intentionally cloud-configured, so a local call is a failure.
    expect(image).toContain('/ollama|llamacpp/i.test(c.provider)');
    // The old vision-scoped special allowance for a local text answer is GONE.
    expect(image).not.toContain('localVisionCalls');
    expect(image).not.toContain('configured local text');
  });

  it('correlates the vision pre-pass and the final answer to the submit window', () => {
    // Both logical cloud operations are proven from telemetry, so one Gemini row
    // cannot falsely stand for the whole turn: `chat` is the vision pre-pass,
    // `stream_chat` is the final streamed answer.
    expect(image).toContain('ai_performance_list');
    expect(image).toContain('report.submitAt');
    expect(image).toContain('visionCalls');
    expect(image).toContain('answerCalls');
    expect(image).toContain("=== 'stream_chat'");
  });

  it('resolves the cloud-content authorization bar through the REAL control', () => {
    // B2 final closure: the bar is an EXPECTED step before cloud egress, not a
    // local-timeout failure. Both live harnesses must drive the same shared
    // control the user drives, and neither may depend on the retired marker.
    for (const harness of [image, ordinary]) {
      expect(harness).toContain('cloud-consent-bar');
      expect(harness).toContain('cloud-consent-allow-conversation');
      expect(harness).not.toContain('__CLOUD_CONSENT_REQUIRED__');
      expect(harness).not.toMatch(/\bcloudConsentQuery\b/);
    }
    expect(image).toMatch(/Local model timed out|Staðbundið líkan svaraði ekki í tæka tíð/);
  });

  it('keeps the test provider key memory-only', () => {
    expect(image).toContain('GUNNARS_TEST_PROVIDER_KEY');
    expect(image).toContain('key=<set>');
    // Never print the key or its length.
    expect(image).not.toMatch(/KEY\.length/);
  });

  it('the ordinary-chat harness configures CLOUD chat and sends with real keystrokes', () => {
    // A fresh isolated root is local-only, so ordinary cloud chat needs a
    // cloud-configured instance (the same two owners the Settings UI writes).
    expect(ordinary).toContain("aiProvider: 'openrouter'");
    expect(ordinary).toContain("cloudProvider: 'gemini'");
    expect(ordinary).toContain("settings_update");
    // Real keystrokes, never a synthetic value-set (which desyncs React's
    // controlled input and silently drops the send).
    expect(ordinary).toContain("await ta.sendKeys(Key.chord(Key.CONTROL, 'a'))");
    expect(ordinary).toContain('await ta.sendKeys(ASK)');
    expect(ordinary).not.toContain('Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement');
    // The ACTUAL provider is proven from telemetry, never inferred from settings.
    expect(ordinary).toContain('ai_performance_list');
  });
});

/**
 * v3.79.21 — the chat-image LIVE readback race.
 *
 * The image turn runs a NON-STREAMING vision pre-pass and only then appends an
 * EMPTY assistant placeholder and starts a LOCAL CPU answer (minutes). A
 * completion wait on `textarea.disabled === null` plus a SINGLE-SHOT DOM read
 * can therefore land on the empty placeholder and report "0 chars" for a turn
 * the product completes — the "real visual response returned = 0 chars" failure
 * that failed the live run while a user-visible answer existed. The readback is
 * a bounded, state-driven wait: assistant body non-empty AND input not loading,
 * with the DOM re-queried on every poll.
 */
describe('live chat-image readback waits for a visible terminal answer (3.79.21)', () => {
  const image = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'atlas-acceptance-chat-image-live.mjs'), 'utf8');
  const readiness = fs.readFileSync(join(process.cwd(), '.e2e-tauri', 'lib', 'chat-readiness.mjs'), 'utf8');

  it('exports a bounded answer wait that requires text + a terminal turn', () => {
    expect(readiness).toContain('export async function waitForAssistantAnswer');
    // Terminal AND visible: it does not return on `loading` alone.
    expect(readiness).toMatch(/text\.trim\(\)\.length > 0 && !state\.loading/);
    // Bounded — never an unbounded loop.
    expect(readiness).toMatch(/Date\.now\(\) >= deadline/);
  });

  it('re-queries the DOM inside the poll (no reused element handle)', () => {
    // The assistant selector and the input lookup both live INSIDE the
    // executeScript, so a re-render cannot leave a stale reference.
    expect(readiness).toContain("querySelectorAll(${JSON.stringify(ASSISTANT_BODY)})");
    expect(readiness).toContain("document.querySelector(${JSON.stringify(CHAT_INPUT)})");
    // It takes a driver, never a caller-held element.
    expect(readiness).toMatch(/waitForAssistantAnswer\(driver,/);
  });

  it('the live harness uses the wait and no longer does a bare single-shot read', () => {
    expect(image).toContain('waitForAssistantAnswer(driver');
    // The single-shot selector read that raced the empty placeholder is GONE.
    expect(image).not.toContain("document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')");
    // And the completion proxy it depended on is gone from the readback path.
    expect(image).not.toMatch(/getAttribute\('disabled'\)\) === null, 300_000/);
  });

  it('records the model response for canonical attribution (evidence, not masking)', () => {
    // The next run must be attributable from the model's own line, so a future
    // 0-char result is decidable rather than inferred.
    expect(image).toContain('Full response from model');
    expect(image).toContain('report.modelResponse');
  });

  it('still fails a genuinely empty answer — the assertion is unchanged', () => {
    // The wait returns the OBSERVED text (`text`), never a constant or a padded
    // value, so a turn that truly produces nothing still fails `> 20`.
    expect(image).toMatch(/check\('11-real-response', report\.answer\.trim\(\)\.length > 20/);
    expect(readiness).toMatch(/if \(Date\.now\(\) >= deadline\) return text;/);
  });

  it('bounds the cloud turn and never restores an arbitrary answer sleep', () => {
    // A cloud image turn is a Gemini vision pre-pass plus a streamed answer; the
    // bound is explicit and is NOT the old 300s local-CPU allowance.
    expect(image).toContain('CLOUD_TURN_TIMEOUT_MS');
    expect(image).not.toContain('300_000');
    expect(image).not.toContain('await sleep(1500)');
    // The answer is gated by the polled wait, never by a fixed sleep.
    expect(image).toContain('waitForAssistantAnswer(driver');
  });
});

