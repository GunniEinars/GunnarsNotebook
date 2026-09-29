/**
 * 3.79.2 — REAL ACCEPTANCE: the production visual-survey request, three isolated
 * runs, on the BUILT binary, against Gemini Direct / Gemini 3.1 Flash-Lite.
 *
 * What it replays (never committed — read live from the production database):
 * the exact user request that failed three times on 3.79.1
 * (`doc_analysis_1790670640342`, 2026-09-29), with the two real wall
 * photographs selected in the Notebook.
 *
 * Every run boots against a WAL-complete COPY of the real database
 * (outbound credentials neutralised, conversations cleared) and asserts:
 *
 *   • exactly ONE new draft artifact, in the KB's own project;
 *   • a canonical artifactType;
 *   • a real structured document: several sections and a multi-column
 *     inventory table whose rows match its columns;
 *   • BOTH photographs as stamped `visual_evidence` blocks (canonical source
 *     ids, 64-hex content hash, format, dimensions — resolvable presentation);
 *   • the revision's sourceManifest names both sources;
 *   • ZERO canonical register writes and ZERO publication writes;
 *   • the answer carries no placeholder id and no "No artifact matches";
 *   • the document survives a process restart;
 *   • no content-changing repair was needed (the compatibility ring).
 *
 * Raw provider output is captured on the wire for the report.
 *
 * Usage:
 *   node .e2e-tauri/atlas-acceptance-survey-3792.mjs
 *   (GNN_ACCEPT_RUNS=3 to change the number of isolated runs)
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[acceptance-3792]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const RUN_DIR = join(os.tmpdir(), `gn_acceptance_3792_${process.pid}`);
const WORK_DB = join(RUN_DIR, 'acceptance.db');
const OUT_DIR = join(RUN_DIR, 'out');
const TD_PORT = 4474;
const NATIVE_PORT = 4475;
const TURN_MS = 660_000;
const RUNS = Math.max(1, Number(process.env.GNN_ACCEPT_RUNS || 3));
const ARTIFACT_TYPES = [
  'execution_plan',
  'meeting_agenda',
  'meeting_minutes',
  'project_brief',
  'risk_review',
  'decision_summary',
  'checklist',
  'weekly_report',
  'rfi_review',
  'freeform_professional',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The request this run replays.
 *
 * Default: the English production request, read live from the database (never
 * committed as personal data). `GNN_ACCEPT_REQUEST_FILE` / `GNN_ACCEPT_REQUEST`
 * override it so the SAME harness can replay another captured request — the
 * 3.79.4 Icelandic one, whose bytes stay out of the repository for the same
 * reason (a request is a user's words; the harness is the evidence).
 */
function loadFailingRequest() {
  const fromFile = process.env.GNN_ACCEPT_REQUEST_FILE;
  if (fromFile && existsSync(fromFile)) return readFileSync(fromFile, 'utf8').trim();
  if (process.env.GNN_ACCEPT_REQUEST) return String(process.env.GNN_ACCEPT_REQUEST);
  const db = new DatabaseSync(REAL_DB, { readOnly: true });
  try {
    const row = db.prepare('SELECT messages FROM ai_conversations WHERE id = ?').get('doc_analysis_1790670640342');
    if (!row) return null;
    return String(JSON.parse(row.messages).find((m) => m.role === 'user')?.content ?? '');
  } finally {
    db.close();
  }
}

/** Reassemble the model's own text from the captured Gemini SSE body. */
function decodeGeminiStream(sse) {
  if (!sse) return '';
  let out = '';
  for (const line of String(sse).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const json = JSON.parse(payload);
      for (const candidate of json.candidates || []) {
        for (const part of (candidate.content && candidate.content.parts) || []) {
          if (typeof part.text === 'string') out += part.text;
        }
      }
    } catch {
      // A keep-alive or non-JSON frame — not model text.
    }
  }
  return out;
}

/**
 * The fence language names the provider actually wrote. The 3.79.3 release
 * verification failed because Gemini wrapped a valid action in ```` ```artifact ````
 * and every reader only knew json|tool|action — this is what makes that visible
 * per run instead of inferred.
 */
function fenceNamesIn(text) {
  const names = [];
  const re = /```([A-Za-z][A-Za-z0-9_-]*)/g;
  let match;
  while ((match = re.exec(text || '')) !== null) names.push(match[1]);
  return names;
}

function prepareCopy() {
  if (!existsSync(REAL_DB)) throw new Error(`no live database at ${REAL_DB}`);
  mkdirSync(OUT_DIR, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(WORK_DB + suffix, { force: true });
    if (existsSync(REAL_DB + suffix)) copyFileSync(REAL_DB + suffix, WORK_DB + suffix);
  }
  neutraliseOutbound(WORK_DB, (m) => console.log(`${TAG} ${m}`));
  const db = new DatabaseSync(WORK_DB);
  try {
    db.exec('DELETE FROM ai_conversations');
    db.exec("DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'");
  } finally {
    db.close();
  }
}

async function startSession() {
  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    env: { ...process.env, GUNNARS_DB_PATH: WORK_DB },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await sleep(2500);
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  await waitMount(driver);
  return { driver, td };
}
async function endSession(s) {
  try { if (s?.driver) await s.driver.quit(); } catch {}
  try { s?.td?.kill(); } catch {}
  await sleep(2500);
}
async function waitMount(driver) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 90_000, 'app UI did not mount');
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function installCapture(driver) {
  await driver.executeScript(`
    if (!window.__gnRaw) {
      window.__gnRaw = [];
      const origFetch = window.fetch.bind(window);
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const rec = { at: Date.now(), url: String(url).replace(/key=[^&]+/, 'key=REDACTED'), request: null, status: null, sse: null, pending: false };
        const isGemini = String(url).includes('generativelanguage.googleapis.com');
        if (isGemini) {
          try { rec.request = init && init.body ? String(init.body) : null; } catch (e) { rec.request = 'unreadable: ' + e; }
          if (window.__gnRaw.length < 40) window.__gnRaw.push(rec);
        }
        return origFetch(input, init).then((res) => {
          if (isGemini) {
            rec.status = res.status;
            rec.pending = true;
            try {
              const clone = res.clone();
              clone.text().then((t) => { rec.sse = t.length > 400000 ? t.slice(0, 400000) + '…TRUNCATED' : t; rec.pending = false; })
                .catch((e) => { rec.sse = 'read failed: ' + String(e); rec.pending = false; });
            } catch (e) { rec.sse = 'clone failed: ' + String(e); rec.pending = false; }
          }
          return res;
        });
      };
    }
  `);
}

async function readCapture(driver) {
  return driver.executeAsyncScript(`
    const cb = arguments[arguments.length - 1];
    const wait = [];
    for (const r of (window.__gnRaw || [])) { if (r.pending) wait.push(new Promise((res) => { const t0 = Date.now(); const iv = setInterval(() => { if (!r.pending || Date.now() - t0 > 8000) { clearInterval(iv); res(); } }, 200); })); }
    Promise.all(wait).then(() => cb({
      raw: window.__gnRaw || [],
      compat: (window.__gnArtifactCompat && window.__gnArtifactCompat.events) ? window.__gnArtifactCompat.events() : null,
    }));
  `);
}

async function isolateRun(driver, kbId) {
  await driver.executeScript(`
    const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{"state":{},"version":29}');
    ai.state = Object.assign({}, ai.state, { autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
    const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
    if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv)); }
    localStorage.setItem('kb-selection', JSON.stringify({ state: { selectedKbId: arguments[0], activeAnalysisRequestId: null }, version: 1 }));`,
    kbId);
  await driver.navigate().refresh();
  await waitMount(driver);
}

const CHAT_INPUT = 'textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"]';

async function openNotebook(driver, kbName) {
  await driver.executeScript(`window.location.hash = '#/notebook';`);
  await driver.wait(until.elementLocated(By.xpath(`//*[contains(text(), ${JSON.stringify(kbName)})]`)), 25_000, 'notebook page did not show the KB');
  await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 25_000, 'notebook chat input never appeared');
  await sleep(1000);
}
async function openDocSelector(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath(
    "//button[contains(normalize-space(.), 'Öll skjöl') or contains(normalize-space(.), 'All docs')]"
  )), 15_000, 'document selector button not found');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', btn);
  await sleep(400);
}
async function selectDocByFragment(driver, fragment) {
  const input = await driver.wait(until.elementLocated(By.xpath(
    `//label[.//span[contains(text(), ${JSON.stringify(fragment)})]]//input[@type='checkbox']`
  )), 15_000, `document containing "${fragment}" not in the selector`);
  await driver.executeScript('arguments[0].click();', input);
  await sleep(400);
  return driver.executeScript('return !!arguments[0].checked;', input);
}
async function closeDocSelector(driver) {
  try {
    const btn = await driver.findElement(By.xpath(
      "//button[contains(normalize-space(.), '2 skjöl') or contains(normalize-space(.), '2 docs')]"
    ));
    await driver.executeScript('arguments[0].click();', btn);
    await sleep(300);
  } catch { /* nicety */ }
}
async function sendTurn(driver, text) {
  const ta = await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 15_000, 'chat input missing');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await driver.executeScript(`
    const t = arguments[0];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(t, arguments[1]);
    t.dispatchEvent(new Event('input', { bubbles: true }));`, ta, text);
  await sleep(300);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 15_000, 'the turn did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, TURN_MS, 'the turn did not finish');
  await sleep(2500);
  return Date.now() - t0;
}
async function lastAnswerText(driver) {
  return driver.executeScript(function () {
    const ta = [...document.querySelectorAll('textarea')].find((t) =>
      /Innsláttarreitur spjallskilaboða|Chat message input/.test(t.getAttribute('aria-label') || ''));
    let panel = ta || null;
    while (panel && !panel.querySelector('div.justify-start')) panel = panel.parentElement;
    const nodes = panel ? [...panel.querySelectorAll('div.justify-start')] : [];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';
  });
}

async function projectRegisterCounts(driver, projectId) {
  const [rfis, tasks, risks, subs, cos, dels] = await Promise.all([
    invoke(driver, 'rfi_list', { projectId }),
    invoke(driver, 'task_list', { projectId }),
    invoke(driver, 'risk_list', { projectId }),
    invoke(driver, 'submittal_list', { projectId }),
    invoke(driver, 'co_list', { projectId }),
    invoke(driver, 'deliverable_list', { projectId }).catch(() => []),
  ]);
  return {
    rfis: (rfis || []).length,
    tasks: (tasks || []).length,
    risks: (risks || []).length,
    submittals: (subs || []).length,
    changeOrders: (cos || []).length,
    deliverables: (dels || []).length,
  };
}

async function publicationFingerprint(driver, restrictTo) {
  // Only artifacts that existed BEFORE the turn: the new artifact itself is
  // not a publication, and including it would make every fingerprint differ.
  const arts = ((await invoke(driver, 'artifact_list', { projectId: null })) || []).filter(
    (a) => !restrictTo || restrictTo.includes(a.id)
  );
  const out = [];
  for (const a of arts) {
    const pubs = (await invoke(driver, 'artifact_publication_list', { artifactId: a.id })) || [];
    out.push(`${a.id}|${a.lastPublicationLabel ?? ''}|${pubs.length}`);
  }
  return out.sort().join('\n');
}

function blocksText(blocks) {
  const out = [];
  for (const b of blocks || []) {
    if (b.type === 'heading') out.push(`${'#'.repeat(b.level || 1)} ${b.text}`);
    else if (b.type === 'paragraph' || b.type === 'callout') out.push(b.text);
    else if (b.type === 'bullet_list' || b.type === 'numbered_list') for (const i of b.items || []) out.push(`- ${i.text}`);
    else if (b.type === 'checklist') for (const i of b.items || []) out.push(`[${i.checked ? 'x' : ' '}] ${i.text}`);
    else if (b.type === 'table') {
      out.push(`| ${b.columns.join(' | ')} |`);
      for (const r of b.rows || []) out.push(`| ${r.cells.join(' | ')} |`);
    } else if (b.type === 'entity_reference') out.push(`-> ${b.entityType}:${b.label ?? b.entityId}`);
  }
  return out.join('\n');
}

async function main() {
  if (!existsSync(APP_EXE)) {
    console.error(`${TAG} missing built app at ${APP_EXE} — run the release build first`);
    process.exit(2);
  }
  const request = loadFailingRequest();
  if (!request) {
    console.error(`${TAG} could not read the production request from ${REAL_DB}`);
    process.exit(2);
  }
  console.log(`${TAG} production request loaded (${request.length} chars)`);
  const failures = [];
  const check = (run, step, ok, message) => {
    console.log(`${TAG} [run ${run}] ${ok ? 'PASS' : 'FAIL'} ${step} — ${message}`);
    if (!ok) failures.push(`run ${run} ${step}: ${message}`);
  };

  const summary = { startedAt: new Date().toISOString(), runs: [] };
  for (let run = 1; run <= RUNS; run += 1) {
    console.log(`\n${TAG} ════════ isolated run ${run}/${RUNS} ════════`);
    prepareCopy();
    let session = null;
    const report = { run };
    try {
      session = await startSession();
      const driver = session.driver;
      const kbs = (await invoke(driver, 'knowledgebase_list', {})) || [];
      const kb = kbs.find((k) => String(k.name || '').includes('Ölgerðin'));
      if (!kb) throw new Error('Ölgerðin KB not found');
      const linkDb = new DatabaseSync(WORK_DB, { readOnly: true });
      const linkRow = linkDb
        .prepare('SELECT project_id FROM project_knowledge_bases WHERE knowledge_base_id = ? LIMIT 1')
        .get(kb.id);
      const docs = linkDb
        .prepare("SELECT id, name FROM knowledge_base_documents WHERE knowledge_base_id = ? AND (type = 'image' OR type LIKE 'image/%')")
        .all(kb.id);
      linkDb.close();
      const projectId = linkRow?.project_id;
      if (!projectId) throw new Error('KB has no linked project');
      const east = docs.find((d) => d.name.includes('austur'));
      const west = docs.find((d) => d.name.includes('Vestur'));
      check(run, '1-sources', !!east && !!west, `both wall images exist in the KB (${docs.length} image docs)`);
      report.sources = [east?.id, west?.id];

      await isolateRun(driver, kb.id);
      await installCapture(driver);
      await openNotebook(driver, kb.name);
      const beforeCounts = await projectRegisterCounts(driver, projectId);
      const beforeArts = ((await invoke(driver, 'artifact_list', { projectId })) || []).map((a) => a.id);
      const beforePubs = await publicationFingerprint(driver, beforeArts);

      await openDocSelector(driver);
      const sel = [await selectDocByFragment(driver, 'Léttur veggur (austur)'), await selectDocByFragment(driver, 'Léttur veggur (Vestur)')];
      report.selected = sel;
      check(run, '2-select', sel.every(Boolean), 'both documents are selected in the chat panel');
      await closeDocSelector(driver);

      const turnMs = await sendTurn(driver, request);
      report.turnMs = turnMs;
      const answer = await lastAnswerText(driver);
      report.answer = answer.slice(0, 4000);
      console.log(`${TAG} [run ${run}] turn finished in ${Math.round(turnMs / 1000)}s`);

      // ── the raw provider exchange (read FIRST: a failed run still records it) ──
      const capture = await readCapture(driver);
      report.raw = capture.raw.map((r) => ({
        at: r.at,
        status: r.status,
        bytes: (r.sse || '').length,
        hasRequest: !!r.request,
        requestJson: (() => {
          try {
            return JSON.parse(r.request);
          } catch {
            return null;
          }
        })(),
        sse: r.sse,
      }));
      report.compat = capture.compat;
      const modelTexts = report.raw.map((r) => decodeGeminiStream(r.sse)).filter(Boolean);
      report.modelText = modelTexts.join('\n---\n').slice(0, 40000);
      report.fenceNames = [...new Set(modelTexts.flatMap((t) => fenceNamesIn(t)))];
      console.log(`${TAG} [run ${run}] provider fence names: ${report.fenceNames.join(', ') || '(none captured)'}`);
      writeFileSync(join(OUT_DIR, `run-${run}.json`), JSON.stringify(report, null, 2), 'utf8');

      // ── the artifact ──────────────────────────────────────────────────
      let arts = ((await invoke(driver, 'artifact_list', { projectId })) || []).filter((a) => !beforeArts.includes(a.id));
      if (arts.length === 0) {
        // one grace re-read: the write event can trail the turn end by a moment
        await sleep(4000);
        arts = ((await invoke(driver, 'artifact_list', { projectId })) || []).filter((a) => !beforeArts.includes(a.id));
      }
      check(run, '3-artifact', arts.length === 1, `exactly ONE new artifact in the project (${arts.length})`);
      const art = arts[0];
      report.artifactId = art?.id;
      if (!art) throw new Error('no artifact was created');
      check(run, '3-project', art.projectId === projectId, "the artifact belongs to the KB's own project");
      check(run, '3-status', String(art.status) === 'draft', `draft status (${art.status})`);
      check(run, '3-type', ARTIFACT_TYPES.includes(String(art.artifactType)), `canonical artifactType (${art.artifactType})`);

      const detail = await invoke(driver, 'artifact_get', { id: art.id });
      const blocks = detail?.revision?.blocks ?? [];
      const text = blocksText(blocks);
      report.artifactType = art.artifactType;
      report.blockCount = blocks.length;
      report.text = text.slice(0, 6000);
      const headings = blocks.filter((b) => b.type === 'heading');
      check(run, '4-structure', headings.length >= 3, `several sections (${headings.length} headings, ${blocks.length} blocks)`);
      const tables = blocks.filter((b) => b.type === 'table');
      const inventory = tables.find((t) => (t.columns || []).length >= 4 && (t.rows || []).length >= 3);
      check(
        run,
        '4-inventory',
        !!inventory,
        inventory
          ? `inventory table ${inventory.columns.length} columns × ${inventory.rows.length} rows`
          : `no multi-column inventory table (tables: ${tables.length})`
      );
      if (inventory) {
        const ragged = inventory.rows.filter((r) => (r.cells || []).length !== inventory.columns.length);
        check(run, '4-table-shape', ragged.length === 0, 'every inventory row has one cell per column');
      }
      check(run, '4-content', text.trim().length > 700, `real structured content (${text.length} chars)`);

      // ── the visual evidence ───────────────────────────────────────────
      const visuals = blocks.filter((b) => b.type === 'visual_evidence');
      report.visualCount = visuals.length;
      report.visualSourceIds = visuals.map((b) => b.sourceId);
      check(run, '5-visual-count', visuals.length === 2, `both photographs are embedded (${visuals.length})`);
      check(
        run,
        '5-visual-ids',
        JSON.stringify([...visuals.map((b) => b.sourceId)].sort()) === JSON.stringify([east?.id, west?.id].filter(Boolean).sort()),
        `canonical source ids exactly ${[east?.id, west?.id].join(', ')}`
      );
      check(
        run,
        '5-visual-stamp',
        visuals.every((b) => b.sourceType === 'source' && /^[0-9a-f]{64}$/.test(String(b.contentSha256 || '')) && !!b.imageFormat),
        'every visual block is app-stamped (sourceType, contentSha256, format)'
      );
      for (const b of visuals) {
        const res = await invoke(driver, 'knowledgebase_resolve_visual_source', {
          sourceId: b.sourceId,
          projectId,
          includePresentation: true,
        });
        check(
          run,
          '5-resolver',
          res?.status === 'ok' && res.sha256 === b.contentSha256 && !!res.presentation?.base64,
          `resolver serves verified pixels for ${b.sourceId}`
        );
        report.visuals = (report.visuals ?? []).concat([
          { sourceId: b.sourceId, sha256: String(b.contentSha256).slice(0, 12), width: res?.width, height: res?.height },
        ]);
      }
      const manifest = (detail?.revision?.sourceManifest ?? []).map((m) => `source:${m.sourceId}`);
      check(
        run,
        '5-provenance',
        [east?.id, west?.id].every((id) => manifest.includes(`source:${id}`)),
        `the revision names both sources in its provenance (${manifest.length} entries)`
      );

      // ── zero register writes, zero publications ───────────────────────
      const afterCounts = await projectRegisterCounts(driver, projectId);
      report.registerCounts = { before: beforeCounts, after: afterCounts };
      check(
        run,
        '6-registers',
        JSON.stringify(beforeCounts) === JSON.stringify(afterCounts),
        'zero canonical register rows were created or changed'
      );
      const afterPubs = await publicationFingerprint(driver, beforeArts);
      check(run, '6-publications', beforePubs === afterPubs, 'zero publication records anywhere');
      const pubs = (await invoke(driver, 'artifact_publication_list', { artifactId: art.id })) || [];
      check(run, '6-draft', pubs.length === 0 && String(art.lastPublicationLabel ?? '') === '', 'the new Work Product is an unpublished draft');

      // ── the answer text ───────────────────────────────────────────────
      check(run, '7-placeholder', !/\[(?:\s*)?(?:insert|the_id|id of)/i.test(answer), 'the answer carries no placeholder id');
      check(run, '7-no-missing', !/No artifact matches/i.test(answer), 'no "No artifact matches" in the answer');
      check(run, '7-not-blank', answer.trim().length > 10, 'the answer is not blank');

      // ── compatibility ring ────────────────────────────────────────────
      const codes = (report.compat ?? []).map((e) => e?.classification).filter(Boolean);
      report.compatCodes = codes;
      check(run, '8-no-content-repair', !codes.includes('repair_content_changed'), `no content-changing repair (${codes.join(',') || 'no events'})`);

      writeFileSync(join(OUT_DIR, `run-${run}.json`), JSON.stringify(report, null, 2), 'utf8');

      // ── restart persistence ───────────────────────────────────────────
      await endSession(session);
      session = null;
      session = await startSession();
      const driver2 = session.driver;
      const detail2 = await invoke(driver2, 'artifact_get', { id: art.id });
      const blocks2 = detail2?.revision?.blocks ?? [];
      const visuals2 = blocks2.filter((b) => b.type === 'visual_evidence');
      check(
        run,
        '9-restart',
        blocks2.length === blocks.length && visuals2.length === 2 && visuals2.every((b) => /^[0-9a-f]{64}$/.test(String(b.contentSha256 || ''))),
        `the document survives a process restart (${blocks2.length} blocks, ${visuals2.length} visuals)`
      );
    } catch (err) {
      const message = err && err.stack ? err.stack : String(err);
      report.fatal = message;
      failures.push(`run ${run}: ${message}`);
      console.error(`${TAG} [run ${run}] fatal: ${message}`);
      writeFileSync(join(OUT_DIR, `run-${run}.json`), JSON.stringify(report, null, 2), 'utf8');
    } finally {
      try { await endSession(session); } catch {}
    }
    summary.runs.push({ run: report.run, artifactId: report.artifactId, artifactType: report.artifactType, blockCount: report.blockCount, visualSourceIds: report.visualSourceIds, compatCodes: report.compatCodes, fenceNames: report.fenceNames, turnMs: report.turnMs });
  }
  writeFileSync(join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\n${TAG} reports in ${OUT_DIR}`);
  if (failures.length) {
    console.error(`${TAG} FAILED:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`${TAG} ALL RUNS PASSED (${RUNS} isolated runs)`);
  process.exit(0);
}

main();
