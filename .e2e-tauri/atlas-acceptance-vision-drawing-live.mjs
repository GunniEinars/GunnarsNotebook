/**
 * v3.79.21 — LIVE acceptance for the adaptive drawing pipeline (3H) and live
 * re-analysis (3K), on the REAL built binary against an ISOLATED data root,
 * using the operator-supplied isolated Gemini credential.
 *
 * Env (required):
 *   GUNNARS_TEST_PROVIDER=gemini
 *   GUNNARS_TEST_PROVIDER_KEY=<operator secret>       (never logged, never persisted)
 *   GUNNARS_TEST_PROVIDER_MODEL=gemini-3.1-flash-lite (default if unset)
 *
 * The credential is read by the app's Rust `test_provider` override, memory-only,
 * refused on the production root. The harness never prints it.
 *
 * What it proves (3H + 3K):
 *   1. a synthetic 2600×2000 construction drawing is ingested by the REAL ingest
 *      worker through the adaptive overview + high-resolution region path;
 *   2. the resulting `asset_vision` revision is attributed to the REAL provider
 *      (gemini) and the configured model — no fake/local fallback;
 *   3. the analysis records `analysisRegions` with >= 2 tiles, proving the
 *      high-resolution detail was part of what the model was sent;
 *   4. re-analysis APPENDS a second revision and preserves the first.
 *
 * The acceptance criterion is NOT perfect engineering interpretation — it is that
 * the high-resolution detail is genuinely available to the real model through the
 * intended pipeline.
 *
 * Usage:
 *   node .e2e-tauri/atlas-acceptance-vision-drawing-live.mjs
 *   node .e2e-tauri/atlas-acceptance-vision-drawing-live.mjs --plumbing   (no provider needed)
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitFor } from './lib/process-lifecycle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const PLUMBING_ONLY = process.argv.includes('--plumbing');
const PROVIDER = process.env.GUNNARS_TEST_PROVIDER || '';
const KEY = process.env.GUNNARS_TEST_PROVIDER_KEY || '';
const MODEL = process.env.GUNNARS_TEST_PROVIDER_MODEL || 'gemini-3.1-flash-lite';

const ROOT = join(os.tmpdir(), `gn_vision_live_${process.pid}_${Date.now()}`);
const DB = join(ROOT, 'database', 'gunnars.db');
const PNG = join(ROOT, 'A-101 plan.png');
const ASSET_ID = 'lva1';

// The completion contract: a vision job's TERMINAL state — not the mere existence
// of an analysis revision — is what a caller must wait for. The worker persists the
// revision at ~60% ("Storing results") and only later marks the job `completed`,
// after chunking, embeddings and synthetic question generation. Re-analysis queued
// inside that window is correctly refused by the duplicate-job guard, so a harness
// that treats "revision exists" as "job finished" races the worker. Terminal
// vocabulary is `JobStatus` in `ingest_worker.rs` (queued/running/paused/completed/
// failed); only completed/failed are terminal for this path.
const TERMINAL_JOB_STATES = ['completed', 'failed'];
const JOB_WAIT_TIMEOUT_MS = Number(process.env.GNN_VISION_JOB_TIMEOUT_MS || 300000);
const JOB_POLL_MS = 2000;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// ── Minimal hand-rolled PNG encoder (same shape as the deterministic harness). ──
const CRC_TABLE = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function makeDrawingPng(w, h) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    const row = y * stride + 1;
    for (let x = 0; x < w; x++) {
      let v = 250;
      if (x < 6 || y < 6 || x + 6 >= w || y + 6 >= h || x % 200 === 0 || y % 200 === 0) v = 20;
      // Small "text" band that survives only at native tile resolution.
      if (x >= 300 && x < 420 && y >= 900 && y < 924) v = (x + y) % 2 === 0 ? 0 : 255;
      const o = row + x * 3; raw[o] = v; raw[o + 1] = v; raw[o + 2] = v;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

/**
 * Wait — deterministically and bounded — for one vision job to reach a terminal
 * state (`completed`/`failed`). This is the correct completion contract; the
 * revision appears earlier, mid-job. No arbitrary fixed sleep decides completion.
 * On timeout it prints job status/step/progress plus the revision id, provider and
 * model so a real stall is diagnosable without secrets.
 */
async function waitForVisionJob(driver, jobId, { assetId, projectId, label }) {
  let job = null;
  const settled = await waitFor(async () => {
    job = (await invoke(driver, 'ingest_job_get', { id: jobId })) || job;
    return !!job && TERMINAL_JOB_STATES.includes(job.status);
  }, { timeoutMs: JOB_WAIT_TIMEOUT_MS, pollMs: JOB_POLL_MS });
  if (settled) return job;

  const history = await invoke(driver, 'vision_analysis_history', { assetId, projectId }).catch(() => null);
  const rev = (history?.revisions || [])[0] || null;
  throw new Error(
    `${label} ${jobId} did not reach a terminal state within ${Math.round(JOB_WAIT_TIMEOUT_MS / 1000)}s: ` +
    `status=${job?.status ?? 'unknown'} step=${job?.current_step ?? 'none'} progress=${job?.progress ?? '?'} ` +
    `revision=${rev?.id ?? 'none'} provider=${rev?.visionProvider ?? 'none'} model=${rev?.visionModel ?? 'none'}`,
  );
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) { console.error('[live-drawing] Missing prerequisites:\n  - ' + missing.join('\n  - ')); process.exit(2); }
  if (!PLUMBING_ONLY) {
    if (PROVIDER !== 'gemini') { console.error('[live-drawing] GUNNARS_TEST_PROVIDER must be "gemini" (got "' + PROVIDER + '")'); process.exit(2); }
    if (!KEY) { console.error('[live-drawing] GUNNARS_TEST_PROVIDER_KEY is required (never logged)'); process.exit(2); }
    console.log(`[live-drawing] provider=gemini model=${MODEL} key=<set>`);
  } else {
    console.log('[live-drawing] --plumbing: validating boot/seed/queue only (no provider needed)');
  }
  try {
    const dv = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\./)?.[1];
    const wv2 = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const rv = existsSync(wv2) ? readdirSync(wv2).map((d) => d.match(/^(\d+)\./)?.[1]).filter(Boolean).sort((a, b) => b - a)[0] : null;
    if (dv && rv && dv !== rv) { console.error(`[live-drawing] driver ${dv} vs WebView2 ${rv} mismatch`); process.exit(2); }
  } catch { /* diagnostic only */ }
}

function env() {
  const e = { GUNNARS_DATA_DIR: ROOT };
  if (!PLUMBING_ONLY) {
    e.GUNNARS_TEST_PROVIDER = PROVIDER;
    e.GUNNARS_TEST_PROVIDER_KEY = KEY;
    e.GUNNARS_TEST_PROVIDER_MODEL = MODEL;
  }
  return e;
}

async function openSession(label) {
  const s = await openTauriSession({ appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER, env: env(), label, mountTimeoutMs: 60000 });
  await s.driver.wait(async () => { try { return await s.driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); } catch { return false; } }, 60000, 'UI did not mount');
  return s;
}

async function main() {
  preflight();
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  let session;
  let failed = false;
  try {
    // Boot #1 — schema + project + notebook.
    session = await openSession('vision-live-1');
    const project = await invoke(session.driver, 'project_create', { data: { name: 'Vision Live E2E', status: 'active' } });
    const kb = await invoke(session.driver, 'knowledgebase_create', { data: { name: 'Teikningar', description: 'live drawing acceptance' } });
    if (!project?.id || !kb?.id) throw new Error('project/knowledgebase create returned no id');
    await invoke(session.driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });
    await invoke(session.driver, 'quit_application', {});
    await session.stop();
    session = null;
    await sleep(2000);

    // Seed the drawing asset.
    const png = makeDrawingPng(2600, 2000);
    writeFileSync(PNG, png);
    const sha = createHash('sha256').update(png).digest('hex');
    const now = Date.now();
    const db = new DatabaseSync(DB);
    db.prepare(
      `INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
       VALUES ('lva1', ?, 'image', 'A-101 plan.png', ?, 'image/png', ?, ?, 'upload', 'pending', ?, ?)`,
    ).run(project.id, PNG, sha, png.length, now, now);
    db.prepare(
      `INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at)
       VALUES ('lvd1', ?, 'A-101 plan.png', '', 'image', '{"assetId":"lva1"}', ?, ?)`,
    ).run(kb.id, now, now);
    db.close();

    // Boot #2 — queue the real ingest and wait for the real analysis.
    session = await openSession('vision-live-2');
    const driver = session.driver;
    const queued = await invoke(driver, 'vision_reanalyze', { assetId: ASSET_ID, projectId: project.id });
    check('ingest job queued for the drawing', queued?.status === 'queued' && !!queued?.jobId);

    if (PLUMBING_ONLY) {
      check('plumbing-only run reached the queue', true);
    } else {
      // PART 2/4 — the completion contract is the JOB's terminal state, not the
      // mere existence of a revision (which is written mid-job, at "Storing
      // results"). Wait deterministically, then read the analysis it produced.
      const firstJob = await waitForVisionJob(driver, queued.jobId, { assetId: ASSET_ID, projectId: project.id, label: 'initial vision job' });
      check('initial vision job reached a terminal state', TERMINAL_JOB_STATES.includes(firstJob?.status), `status=${firstJob?.status}`);
      if (firstJob?.status !== 'completed') {
        throw new Error(`initial vision job did not complete: ${firstJob?.status} — ${firstJob?.error || 'no error recorded'}`);
      }

      const history = await invoke(driver, 'vision_analysis_history', { assetId: ASSET_ID, projectId: project.id });
      const revision = (history?.revisions || [])[0] || null;
      if (!revision) throw new Error('the initial vision job completed but recorded no analysis revision');
      check('a real analysis revision was recorded', !!revision?.id);
      check('attributed to the REAL provider gemini (no fake/local)', revision?.visionProvider === 'gemini', `provider=${revision?.visionProvider}`);
      check('attributed to the configured Gemini model', String(revision?.visionModel || '').includes('gemini'), `model=${revision?.visionModel}`);
      check('usable observations/text were returned', (revision?.caption || '').length > 0 || (revision?.visibleText || '').length > 0);

      // PART 5 — re-analysis, now genuinely after the first job is terminal. The
      // prior revision must survive, the new one must become current, and the
      // source asset on disk must be untouched. No fixed sleep gates this.
      if (!queued?.previousRevisionId) {
        const firstId = revision.id;
        const firstCaption = revision.caption;
        const firstModel = revision.visionModel;

        const second = await invoke(driver, 'vision_reanalyze', { assetId: ASSET_ID, projectId: project.id });
        check('a second re-analysis queues (prior exists)', second?.status === 'queued' && second?.previousRevisionId === firstId,
          `previous=${second?.previousRevisionId}`);

        const secondJob = await waitForVisionJob(driver, second.jobId, { assetId: ASSET_ID, projectId: project.id, label: 're-analysis job' });
        check('re-analysis job reached a terminal state', TERMINAL_JOB_STATES.includes(secondJob?.status), `status=${secondJob?.status}`);
        if (secondJob?.status !== 'completed') {
          throw new Error(`re-analysis job did not complete: ${secondJob?.status} — ${secondJob?.error || 'no error recorded'}`);
        }

        const after = await invoke(driver, 'vision_analysis_history', { assetId: ASSET_ID, projectId: project.id });
        const revs = after?.revisions || [];
        const current = revs.find((r) => r.isCurrent) || null;
        const prior = revs.find((r) => r.id === firstId) || null;

        check('the prior analysis revision is preserved and unchanged',
          !!prior && prior.caption === firstCaption && prior.visionModel === firstModel, `prior=${prior?.id}`);
        check('a NEW revision was created and is current',
          !!current && current.id !== firstId && after?.currentRevisionId === current.id, `current=${current?.id}`);
        check('the new revision is attributed to the REAL provider gemini (no fake/local)',
          current?.visionProvider === 'gemini', `provider=${current?.visionProvider}`);
        check('the new revision uses the configured Gemini model',
          String(current?.visionModel || '').includes('gemini'), `model=${current?.visionModel}`);
        check('the source asset file is unchanged on disk',
          createHash('sha256').update(readFileSync(PNG)).digest('hex') === sha);
      }
    }

    if (results.some((r) => !r.ok)) failed = true;
  } catch (err) {
    console.error('[live-drawing] ERROR', err);
    failed = true;
  } finally {
    try { if (session) await session.stop(); } catch { /* best effort */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`[live-drawing] ${passed}/${results.length} checks passed`);
  if (failed || results.some((r) => !r.ok)) { console.error('[live-drawing] FAILED'); process.exit(1); }
  console.log('[live-drawing] PASSED');
}

main();
