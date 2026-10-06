/**
 * v3.79.21 — NATIVE acceptance for the two new vision capabilities, on the REAL
 * built binary, against an isolated temp database:
 *
 *   BLOCKER 1 — the adaptive drawing pipeline
 *     · seed a synthetic 2600×2000 construction drawing (PNG, lossless)
 *     · call `knowledgebase_resolve_visual_source` through the live IPC bridge
 *     · assert the resolver classified it `drawing`, returned an OVERVIEW plus
 *       high-resolution REGIONS, and that every tile carries its coordinates
 *       back into the original source (and the union covers the source)
 *
 *   BLOCKER 2 — durable analysis history
 *     · seed two `asset_vision_revisions` for the asset with a current pointer
 *     · call `vision_analysis_history` through the live IPC bridge
 *     · assert BOTH analyses are returned, the current one is flagged, and the
 *       prior one is preserved
 *
 * The image bytes are generated here (hand-rolled PNG, node:zlib) so nothing
 * sensitive is committed and no provider is needed — this is a PIPELINE test.
 *
 * Run: node .e2e-tauri/vision-pipeline-native.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_vision_pipeline_${process.pid}.db`);
const TEMP_PNG = join(os.tmpdir(), `gn_vision_pipeline_${process.pid}.png`);

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// ── Minimal hand-rolled PNG encoder ──────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
/** A construction-drawing-like RGB PNG with a 1px checkerboard detail patch. */
function makeDrawingPng(w, h) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0; // filter: none
    const row = y * stride + 1;
    for (let x = 0; x < w; x++) {
      let v = 250;
      const border = x < 6 || y < 6 || x + 6 >= w || y + 6 >= h;
      const grid = x % 200 === 0 || y % 200 === 0;
      if (border || grid) v = 20;
      // 1px checkerboard patch (survives only at native resolution).
      if (x >= 300 && x < 360 && y >= 900 && y < 960) v = (x + y) % 2 === 0 ? 0 : 255;
      const o = row + x * 3;
      raw[o] = v;
      raw[o + 1] = v;
      raw[o + 2] = v;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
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

async function mount(driver) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
      );
    } catch { return false; }
  }, 60000, 'app UI did not mount within 60s');
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[vision-native] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const dv = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\./)?.[1];
    const wv2 = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const rv = existsSync(wv2)
      ? readdirSync(wv2).map((d) => d.match(/^(\d+)\./)?.[1]).filter(Boolean).sort((a, b) => b - a)[0]
      : null;
    if (dv && rv && dv !== rv) {
      console.error(`[vision-native] driver ${dv} vs WebView2 ${rv} mismatch — fix .e2e-tauri/driver/`);
      process.exit(2);
    }
  } catch { /* diagnostic only */ }
}

async function openSession(label) {
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: TEMP_DB },
    label,
    mountTimeoutMs: 60000,
  });
  await mount(session.driver);
  return session;
}

function removeDb() {
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) {
    try { rmSync(f); } catch { /* absent */ }
  }
}

async function main() {
  preflight();
  removeDb();
  try { rmSync(TEMP_PNG); } catch { /* absent */ }

  let failed = false;
  let session;
  try {
    // ── Boot #1: create the schema, a project, a linked notebook. ──────────
    console.log('[vision-native] boot #1 — schema + project + notebook …');
    session = await openSession('vision-native-1');
    const project = await invoke(session.driver, 'project_create', {
      data: { name: 'Vision Pipeline E2E', status: 'active' },
    });
    const kb = await invoke(session.driver, 'knowledgebase_create', {
      data: { name: 'Teikningar', description: 'created by the vision pipeline harness' },
    });
    if (!project?.id || !kb?.id) throw new Error('project/knowledgebase create returned no id');
    await invoke(session.driver, 'project_link_knowledge_base', {
      projectId: project.id, knowledgeBaseId: kb.id,
    });
    console.log(`[vision-native] project=${project.id.slice(0, 8)} kb=${kb.id.slice(0, 8)}`);
    await invoke(session.driver, 'quit_application', {});
    await session.stop();
    session = null;
    await sleep(1500);

    // ── Seed the drawing asset + analysis history directly in the isolated DB.
    const png = makeDrawingPng(2600, 2000);
    writeFileSync(TEMP_PNG, png);
    const sha = createHash('sha256').update(png).digest('hex');
    const now = Date.now();

    const db = new DatabaseSync(TEMP_DB);
    db.prepare(
      `INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
       VALUES ('vpa1', ?, 'image', 'A-101 plan.png', ?, 'image/png', ?, ?, 'upload', 'searchable', ?, ?)`,
    ).run(project.id, TEMP_PNG, sha, png.length, now, now);
    db.prepare(
      `INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at)
       VALUES ('vpd1', ?, 'A-101 plan.png', '', 'image', '{"assetId":"vpa1"}', ?, ?)`,
    ).run(kb.id, now, now);
    db.prepare(
      `INSERT INTO asset_vision (asset_id, caption, observations, safety_risks, visible_text, suggested_tasks, confidence, details_json, vision_model, created_at, updated_at, latest_revision_id)
       VALUES ('vpa1', 'nuna', '[]', '[]', '', '[]', 0.7, '{"visionAttribution":"recorded","visionProvider":"gemini"}', 'gemini-3.1-flash-lite', ?, ?, 'vpr2')`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO asset_vision_revisions (id, asset_id, revision_seq, caption, vision_model, vision_provider, created_at)
       VALUES ('vpr1', 'vpa1', 1, 'fyrsta', 'qwen3-vl:4b-instruct', 'local', ?)`,
    ).run(now - 1000);
    db.prepare(
      `INSERT INTO asset_vision_revisions (id, asset_id, revision_seq, caption, vision_model, vision_provider, created_at)
       VALUES ('vpr2', 'vpa1', 2, 'onnur', 'gemini-3.1-flash-lite', 'gemini', ?)`,
    ).run(now);
    db.close();
    console.log('[vision-native] seeded drawing + 2 analysis revisions');

    // ── Boot #2: prove the pipeline and the history through the REAL IPC. ──
    console.log('[vision-native] boot #2 — resolve + history …');
    session = await openSession('vision-native-2');
    const driver = session.driver;

    const resolved = await invoke(driver, 'knowledgebase_resolve_visual_source', {
      sourceId: 'vpd1', projectId: project.id, includePresentation: true,
    });
    check('resolver classifies a synthetic drawing as drawing', resolved?.visualClass === 'drawing', `visualClass=${resolved?.visualClass}`);
    const tiles = Array.isArray(resolved?.tiles) ? resolved.tiles : [];
    check('resolver returns an overview', !!resolved?.presentation?.base64, `overview ${resolved?.presentation?.width}×${resolved?.presentation?.height}`);
    check('resolver returns high-resolution regions', tiles.length >= 2, `tiles=${tiles.length}`);
    check('tileCount matches the tiles array', resolved?.tileCount === tiles.length);
    check('overview is bounded (never the full source)', resolved?.presentation?.width <= 1600, `w=${resolved?.presentation?.width}`);
    check('source dimensions preserved', resolved?.width === 2600 && resolved?.height === 2000, `${resolved?.width}×${resolved?.height}`);

    // Every tile carries coordinates into the original; the union covers it.
    let coordsOk = tiles.length > 0;
    for (const t of tiles) {
      if (
        !Number.isInteger(t.x) || !Number.isInteger(t.y) ||
        !(t.width > 0) || !(t.height > 0) ||
        t.sourceWidth !== 2600 || t.sourceHeight !== 2000 ||
        t.x < 0 || t.y < 0 || t.x + t.width > 2600 || t.y + t.height > 2000 ||
        !t.base64
      ) coordsOk = false;
    }
    check('every region carries valid source coordinates', coordsOk, tiles.map((t) => `${t.index}:${t.x},${t.y},${t.width}x${t.height}`).join(' '));

    const covered = new Uint8Array(2600 * 2000);
    for (const t of tiles) {
      for (let y = t.y; y < t.y + t.height; y++) {
        for (let x = t.x; x < t.x + t.width; x++) covered[y * 2600 + x] = 1;
      }
    }
    let coverOk = tiles.length > 0;
    for (let i = 0; i < covered.length; i++) if (!covered[i]) { coverOk = false; break; }
    check('the region union covers the whole source', coverOk);

    const history = await invoke(driver, 'vision_analysis_history', {
      assetId: 'vpa1', projectId: project.id,
    });
    check('history returns both analyses', Array.isArray(history?.revisions) && history.revisions.length === 2, `count=${history?.revisionCount}`);
    check('history identifies the current revision', history?.currentRevisionId === 'vpr2', `current=${history?.currentRevisionId}`);
    const current = history?.revisions?.find((r) => r.isCurrent);
    const prior = history?.revisions?.find((r) => r.id === 'vpr1');
    check('the current revision is flagged exactly once', !!current && current.id === 'vpr2' && history.revisions.filter((r) => r.isCurrent).length === 1);
    check('the PRIOR analysis is preserved unchanged', prior?.caption === 'fyrsta' && prior?.visionModel === 'qwen3-vl:4b-instruct');
    check('history records the provider per revision', prior?.visionProvider === 'local' && current?.visionProvider === 'gemini');

    // ── Re-analysis: queues a job on the ORIGINAL asset, names what it supersedes. ──
    const reanalysis = await invoke(driver, 'vision_reanalyze', {
      assetId: 'vpa1', projectId: project.id,
    });
    check('re-analysis queues a job on the original asset', reanalysis?.status === 'queued' && !!reanalysis?.jobId, `job=${String(reanalysis?.jobId).slice(0, 8)}`);
    check('re-analysis names the revision it supersedes (never deletes it)', reanalysis?.previousRevisionId === 'vpr2', `previous=${reanalysis?.previousRevisionId}`);
    check('the prior analysis still exists after queueing re-analysis', (await invoke(driver, 'vision_analysis_history', { assetId: 'vpa1', projectId: project.id }))?.revisions?.length === 2);

    if (results.some((r) => !r.ok)) failed = true;
  } catch (err) {
    console.error('[vision-native] ERROR', err);
    failed = true;
  } finally {
    try { if (session) await session.stop(); } catch { /* best effort */ }
    removeDb();
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`[vision-native] ${passed}/${results.length} checks passed`);
  if (failed || results.some((r) => !r.ok)) {
    console.error('[vision-native] FAILED');
    process.exit(1);
  }
  console.log('[vision-native] PASSED');
}

main();
