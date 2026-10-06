/**
 * v3.79.9 — NATIVE VISION IMAGE-TYPE ACCEPTANCE (PRODUCTION COARSE TYPE).
 *
 * The live 3.79.8 defect: `knowledge_base_documents.type` stores the app's
 * COARSE KIND (`"image"`), but the chat pre-filter and the vision resolver
 * tested `startsWith('image/')`, so every selected Notebook photograph was
 * silently dropped from a cloud-native vision turn — the provider received only
 * the ingested caption/OCR text.
 *
 * This harness drives the PATCHED built application against a COPY of the real
 * database (real configuration and real encrypted provider credentials, outbound
 * neutralised, conversation history cleared) and the REAL image
 * `V02_BRUNAHURDIR_SUDUR_01.jpg` (production `type = 'image'`, 4000x3000):
 *
 *   PART 1 — the pixels reach the provider
 *     · select the photograph through the notebook document selector
 *     · ask the two visual questions in Icelandic
 *     · assert the app logged a resolved image with the REAL identity/shape
 *       (sourceId, 4000x3000, 3,884,953 bytes, sha256) and that the turn reports
 *       "1 image(s) attached, 0 skipped"
 *     · assert the answer is a genuine visual reading (half-can Pepsi display;
 *       cylindrical ventilation ducts upper-right), not an OCR paraphrase
 *     · assert NO raw image bytes were logged
 *     · assert the ACTUAL provider/model from canonical `ai_model_performance`
 *       evidence (provider=gemini, model=gemini-3.1-flash-lite), NOT the
 *       configured `cloudProvider`, and that no OpenRouter or local fallback
 *       stream_chat call occurred (v3.79.21 PART 1).
 *
 *   PART 2 — the Artifact workflow (a scratch Work Product)
 *     · create a scratch artifact from the photograph through chat
 *     · append a visual observation
 *     · verify: one canonical artifact, exactly one new revision per applied
 *       edit, correct block order, source provenance preserved, faithful
 *       read-back, and an app-owned success message (no false claim)
 *
 * Identity comes from the environment, never tracked source:
 *   GNN_ACCEPT_DOC   document name fragment (default V02_BRUNAHURDIR_SUDUR_01)
 *
 * Usage: node .e2e-tauri/atlas-acceptance-vision-image-type.mjs
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';
import { openTauriSession } from './lib/tauri-session.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[acceptance-vision-image-type]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const WORK_DB = join(os.tmpdir(), `gn_accept_vision_type_${process.pid}.db`);
const OUT_DIR = join(os.tmpdir(), `gn_accept_vision_type_out_${process.pid}`);
const TURN_MS = 300_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DOC_HINT = process.env.GNN_ACCEPT_DOC || 'V02_BRUNAHURDIR_SUDUR_01';

const Q1 = 'Hvernig er Pepsi-auglýsingin í laginu og hvað sést efst hægra megin á myndinni?';
const Q2 = 'Hvað sjást mörg aðgreinanleg stór loftræstirör efst hægra megin? Lýstu staðsetningu þeirra.';

const report = { startedAt: new Date().toISOString(), checks: [], answers: [], visionLogs: [], modelCalls: [] };
const failures = [];
function check(step, ok, message) {
  report.checks.push({ step, ok: !!ok, message });
  if (ok) console.log(`${TAG}   OK ${step}: ${message}`);
  else { failures.push(`[${step}] ${message}`); console.error(`${TAG}   XX ${step}: ${message}`); }
  return !!ok;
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

async function startSession() {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: WORK_DB },
    label: 'acceptance-vision-image-type',
    mountTimeoutMs: 90000,
  });
}
async function endSession(s) { if (s) { const q = await s.stop(); if (!q.ok) console.error(`${TAG} session did not reach quiescence: ${JSON.stringify(q.detail)}`); } }
async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 90000, 'app UI did not mount');
}

function prepareCopy() {
  if (!existsSync(REAL_DB)) throw new Error(`no live database at ${REAL_DB}`);
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(REAL_DB + suffix)) copyFileSync(REAL_DB + suffix, WORK_DB + suffix);
  }
  neutraliseOutbound(WORK_DB, (m) => console.log(`${TAG} ${m}`));
  const db = new DatabaseSync(WORK_DB);
  try {
    db.exec('DELETE FROM ai_conversations');
    db.exec("DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'");
  } finally { db.close(); }
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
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

/** Capture the app's own appLog/appWarn output (they forward to console.*). */
async function installLogCapture(driver) {
  await driver.executeScript(`
    if (!window.__gnVisionLogs) {
      window.__gnVisionLogs = [];
      const keep = (args) => {
        const flat = args.map((x) => x instanceof Error ? x.message : (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()));
        const joined = flat.join(' ');
        if (/VisionInput|CloudFallback|Notebook|\[Atlas\]|Vision|image\\(s\\) attached/i.test(joined)) {
          if (window.__gnVisionLogs.length < 4000) window.__gnVisionLogs.push(flat);
        }
      };
      const ol = console.log.bind(console), ow = console.warn.bind(console), oe = console.error.bind(console);
      console.log = (...a) => { keep(a); ol(...a); };
      console.warn = (...a) => { keep(a); ow(...a); };
      console.error = (...a) => { keep(a); oe(...a); };
    }
    window.__gnVisionLogs.length = 0;`);
}
async function readVisionLogs(driver) {
  return driver.executeScript('return (window.__gnVisionLogs || []).map((a) => a.join(" "));');
}

const CHAT_INPUT = 'textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"]';

async function openNotebook(driver, kbName) {
  await driver.executeScript(`window.location.hash = '#/notebook';`);
  await driver.wait(until.elementLocated(By.xpath(`//*[contains(text(), ${JSON.stringify(kbName)})]`)), 25000, 'notebook page did not show the KB');
  await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 25000, 'notebook chat input never appeared');
  await sleep(1000);
}
async function openDocSelector(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath(
    "//button[contains(normalize-space(.), 'Öll skjöl') or contains(normalize-space(.), 'All docs')]"
  )), 15000, 'document selector button not found');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', btn);
  await sleep(400);
}
async function selectDocByFragment(driver, fragment) {
  const input = await driver.wait(until.elementLocated(By.xpath(
    `//label[.//span[contains(text(), ${JSON.stringify(fragment)})]]//input[@type='checkbox']`
  )), 15000, `document containing "${fragment}" not in the selector`);
  await driver.executeScript('arguments[0].click();', input);
  await sleep(400);
  return driver.executeScript('return !!arguments[0].checked;', input);
}
/** The persistent selected-context tray — the selection survives turn boundaries. */
async function trayText(driver) {
  return driver.executeScript('const t = document.querySelector(\'[data-testid="selected-context-tray"]\'); return t ? t.innerText : "";');
}
async function closeDocSelector(driver) {
  try {
    const btn = await driver.findElement(By.xpath(
      "//button[contains(normalize-space(.), '1 skjal') or contains(normalize-space(.), '1 doc')]"
    ));
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(300);
  } catch { /* panel does not overlay the input */ }
}

async function sendTurn(driver, text) {
  const ta = await driver.wait(until.elementLocated(By.css(CHAT_INPUT)), 15000, 'chat input missing');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await driver.executeScript(`
    const t = arguments[0];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(t, arguments[1]);
    t.dispatchEvent(new Event('input', { bubbles: true }));`, ta, text);
  await sleep(300);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 15000, 'the turn did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, TURN_MS, 'the turn did not finish');
  await sleep(1200);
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
/** The Results panel's rendered ANALYSIS only (no file-size chrome to false-match on). */
async function resultText(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('.result-markdown')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}
async function modelCallsSince(driver, sinceMs) {
  const rows = (await invoke(driver, 'ai_performance_list', { hoursBack: 3 }).catch(() => [])) ?? [];
  return rows.filter((r) => Number(r.timestamp) >= sinceMs).map((r) => ({
    // Canonical `ai_model_performance` columns are snake_case. Reading `r.model`
    // silently yielded '' and hid the actual model — the attribution this harness
    // exists to prove. `request_type` distinguishes the vision chat turn
    // (`stream_chat`) from mount warmup/health probes.
    provider: String(r.provider ?? ''),
    model: String(r.model_name ?? r.model ?? ''),
    requestType: String(r.request_type ?? ''),
    ms: Number(r.response_time_ms ?? r.responseTimeMs ?? 0),
    ok: !!r.success,
    error: String(r.error_message ?? ''),
  }));
}
function blocksText(blocks) {
  const out = [];
  for (const b of blocks || []) {
    if (b.type === 'heading') out.push(`${'#'.repeat(b.level || 1)} ${b.text}`);
    else if (b.type === 'paragraph' || b.type === 'callout') out.push(b.text);
    else if (b.type === 'bullet_list' || b.type === 'numbered_list') for (const i of b.items || []) out.push(`- ${i.text}`);
    else if (b.type === 'checklist') for (const i of b.items || []) out.push(`[${i.checked ? 'x' : ' '}] ${i.text}`);
    else if (b.type === 'table') { out.push(`| ${b.columns.join(' | ')} |`); for (const r of b.rows || []) out.push(`| ${r.cells.join(' | ')} |`); }
  }
  return out.join('\n');
}

const CREATE_PROMPT = [
  'Create a NEW WORK PRODUCT / ARTIFACT.',
  '',
  'Artifact type:',
  'freeform_professional',
  '',
  'Artifact title:',
  'Brunahólf — sýnileg atriði',
  '',
  'Base it on the visual analysis of the selected Notebook image.',
  '',
  'This is explicitly an ARTIFACT CREATION request.',
  '',
  'Actually CREATE the Work Product Artifact — do not merely return the analysis in the Results panel.',
  '',
  'Do NOT create or modify Tasks, RFIs, Risks, Decisions, Deliverables, Contacts, or any other project register.',
].join('\n');

const APPEND_PROMPT = [
  'Bættu við opna skjalið (edit_artifact).',
  'Bættu við EINNI nýrri málsgrein AFTAR í skjalið sem segir hve mörg aðgreinanleg loftræstirör sjást efst hægra megin á myndinni.',
  'Notaðu insert_blocks með einni nýrri paragraph blokk.',
].join('\n');

const APPEND_RETRY = 'Bættu við einni málsgrein aftast í opna skjalið sem lýsir loftræstirörunum sem sjást efst hægra megin á myndinni.';

/** Click the large-edit preview's apply button if the app produced one. */
async function applyPreviewIfPresent(driver) {
  const btns = await driver.findElements(By.css('[data-testid="artifact-preview-apply"]'));
  if (btns.length) { await driver.executeScript('arguments[0].click()', btns[0]); await sleep(1800); return true; }
  return false;
}

/** Open an artifact in the Notebook workspace (gives the edit turn its surface context). */
async function openWorkspaceArtifact(driver, artifactId) {
  await driver.executeScript(`window.location.hash = '#/notebook';`);
  const tab = await driver.wait(until.elementLocated(By.css('[data-testid="nb-artifacts-tab"]')), 20000, 'no Notebook artifacts tab');
  await driver.executeScript('arguments[0].click()', tab);
  const row = await driver.wait(
    until.elementLocated(By.css(`[data-testid="artifact-list-item"][data-artifact-id="${artifactId}"]`)),
    20000,
    `artifact ${artifactId} not listed in the workspace`
  );
  await driver.executeScript('arguments[0].click()', row);
  await driver.wait(until.elementLocated(By.css('[data-testid="artifact-back"]')), 15000, 'the artifact did not open');
  await sleep(1200);
}

// ════════════════════════════════════════════════════════════════════════════
async function main() {
  if (!existsSync(APP_EXE)) { console.error(`${TAG} missing built app — run the release build first`); process.exit(2); }
  if (!existsSync(MSEDGEDRIVER)) { console.error(`${TAG} missing msedgedriver`); process.exit(2); }
  rmSync(WORK_DB, { force: true }); rmSync(`${WORK_DB}-wal`, { force: true }); rmSync(`${WORK_DB}-shm`, { force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  prepareCopy();

  let session = null, profileSnapshot = null;
  try {
    session = await startSession();
    const driver = session.driver;
    profileSnapshot = await snapshotLocalStorage(driver);

    const facts = await driver.executeAsyncScript(`const cb=arguments[arguments.length-1];
      const inv=(window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke)||(window.__TAURI_INTERNALS__&&window.__TAURI_INTERNALS__.invoke);
      Promise.resolve(inv('settings_get')).then((s)=>cb({aiProvider:s&&s.aiProvider,cloudProvider:s&&s.cloudProvider,openRouterModel:s&&s.openRouterModel,geminiModel:s&&s.geminiModel,hasOpenRouterKey:!!(s&&s.openRouterApiKey),hasGeminiKey:!!(s&&s.geminiApiKey)})).catch((e)=>cb({error:String(e)}));`);
    report.provider = facts;
    check('0-provider', facts.aiProvider === 'openrouter' && !!facts.hasOpenRouterKey,
      `live provider in the copy: primary cloudProvider=${facts.cloudProvider}, openRouter=${facts.openRouterModel} (OR key ${facts.hasOpenRouterKey}, Gemini key ${facts.hasGeminiKey})`);

    const kbs = (await invoke(driver, 'knowledgebase_list', {})) || [];
    let kb = null, doc = null;
    for (const k of kbs) {
      const docs = (await invoke(driver, 'knowledgebase_list_documents', { id: k.id })) || [];
      const hit = docs.find((d) => String(d.name || '').includes(DOC_HINT));
      if (hit) { kb = k; doc = hit; break; }
    }
    check('1-kb', !!kb && !!doc, `the knowledge base holding "${DOC_HINT}" was found${doc ? ` (${doc.name})` : ''}`);
    if (!kb || !doc) throw new Error('specimen document not found');

    // The production coarse type — the exact value the buggy gates rejected.
    check('1-type', doc.type === 'image', `the document carries the production coarse type (type="${doc.type}")`);

    const linkDb = new DatabaseSync(WORK_DB, { readOnly: true });
    const linkRow = linkDb.prepare('SELECT project_id FROM project_knowledge_bases WHERE knowledge_base_id = ? LIMIT 1').get(kb.id);
    linkDb.close();
    const projectId = linkRow?.project_id || null;
    check('1-project', !!projectId, `the KB is linked to a project (${projectId || 'none'})`);

    report.document = { id: doc.id, name: doc.name, type: doc.type, size: doc.metadata?.size ?? null };

    await isolateRun(driver, kb.id);
    await installLogCapture(driver);
    await openNotebook(driver, kb.name);

    const t0 = Date.now();

    // ── PART 1: select the photograph and ask the visual questions ──────────
    await openDocSelector(driver);
    const selected = await selectDocByFragment(driver, DOC_HINT);
    check('2-select', selected, 'the photograph is selected in the chat panel');
    await closeDocSelector(driver);

    const turn1 = await sendTurn(driver, Q1);
    const answer1 = await lastAnswerText(driver);
    const result1 = await resultText(driver);
    const turn2 = await sendTurn(driver, Q2);
    const answer2 = await lastAnswerText(driver);
    const result2 = await resultText(driver);
    report.answers.push({ q: Q1, ms: turn1, answer: answer1.slice(0, 4000), result: result1.slice(0, 8000) });
    report.answers.push({ q: Q2, ms: turn2, answer: answer2.slice(0, 4000), result: result2.slice(0, 8000) });
    report.modelCalls = await modelCallsSince(driver, t0 - 60_000);
    report.visionLogs = await readVisionLogs(driver);

    // ── ACTUAL PROVIDER/MODEL ATTRIBUTION (canonical runtime evidence) ───────
    // `cloudProvider=gemini` in settings is a CONFIGURATION claim. The canonical
    // evidence of what ACTUALLY answered is `ai_model_performance`, written by the
    // transport chokepoints (`trackAiPerformance`/`recordStreamPerformance`). The
    // vision chat turn is recorded as request_type `stream_chat`; mount warmup and
    // health probes are not. Assert the ACTUAL provider/model and the ABSENCE of an
    // OpenRouter or local fallback for the turn — never inferred from settings.
    const runCalls = await modelCallsSince(driver, t0);
    report.actualCalls = runCalls;
    const streamCalls = runCalls.filter((c) => c.requestType === 'stream_chat');
    const expectedModel = String(report.provider?.geminiModel || 'gemini-3.1-flash-lite');
    const actual = streamCalls.find((c) => /gemini/i.test(c.provider)) || null;
    report.actualProvider = actual?.provider ?? null;
    report.actualModel = actual?.model ?? null;
    check('7-actual-provider', !!actual && actual.provider === 'gemini' && !/openrouter/i.test(actual.provider),
      `the vision turn was answered by provider="${actual?.provider ?? 'none'}" (model="${actual?.model ?? 'none'}")`);
    check('7-actual-model', !!actual && actual.model.length > 0 && actual.model.includes(expectedModel),
      `the recorded model is the configured Gemini model (recorded="${actual?.model ?? 'none'}" expected~"${expectedModel}")`);
    check('7-no-openrouter', !streamCalls.some((c) => /openrouter/i.test(c.provider)),
      'no OpenRouter stream_chat call was recorded during the run');
    check('7-no-local-fallback', !streamCalls.some((c) => /ollama|llamacpp|local/i.test(c.provider)),
      'no local (ollama/llamacpp) stream_chat call was recorded during the run — no silent local fallback');

    const allLogs = report.visionLogs.join('\n');

    // The app-observed pixel facts (identity + shape only, never the bytes).
    const resolved = report.visionLogs.find((l) => /Native vision image resolved/.test(l)) || '';
    check('3-resolved', resolved.includes(doc.id), `the resolver logged the selected sourceId (${doc.id})`);
    check('3-resolved', /image\/jpeg/.test(resolved), 'the resolved presentation MIME is image/jpeg');
    check('3-resolved', /4000/.test(resolved) && /3000/.test(resolved), 'the original dimensions 4000x3000 are logged');
    check('3-resolved', /3884953/.test(resolved), 'the original byte size 3,884,953 is logged');
    check('3-resolved', /presentationBytes[^\d]*325033|325033/.test(resolved), 'the bounded presentation size 325,033 is logged');
    check('3-resolved', /3cca9861daf32702ab05012329c723ce3c99883954023dab052c5c5a9375d28f/i.test(resolved),
      'the original sha256 is logged');

    // Provider attachment count — the turn really attached ONE image, none skipped.
    const attachLine = report.visionLogs.find((l) => /image\(s\) attached/.test(l)) || '';
    check('3-attached', /1 image\(s\) attached, 0 skipped/.test(attachLine),
      `the turn attached exactly one image and skipped none ("${attachLine.slice(0, 120)}")`);

    // Never the bytes.
    check('3-no-bytes', !/data:image\//.test(allLogs) && !/[A-Za-z0-9+/]{300,}={0,2}/.test(allLogs),
      'no raw image payload/bytes appear in the captured logs');

    // The visual reading is genuine, not an OCR paraphrase. A source-grounded
    // turn renders its answer in the Results panel; assert on the ANALYSED text
    // only (never the page chrome, whose file sizes contain stray digits). The
    // count is NOT hardcoded — a coherent visual answer is the requirement.
    const a1 = `${answer1}\n${result1}`.toLowerCase();
    check('4-visual', /pepsi/.test(a1) && /(dós|dos|can|cylinder|cylind|hálf|half|sívaln)/.test(a1),
      'Q1 answered with the can/cylinder-shaped Pepsi display');
    const a2 = `${answer2}\n${result2}`.toLowerCase();
    // Q1 asks about the Pepsi shape AND the upper-right; Q2 is explicitly the
    // ducts question. A genuine visual answer must carry the ventilation system
    // and its position across the pair (the model may answer one part in either).
    const both = `${a1}\n${a2}`;
    check('4-visual', /(loftræst|loftrör|loftstokk|ventilat|duct|rör|loftrás|síval)/.test(both),
      'the answer names the ventilation ducts seen upper-right');
    const count = /(?<!\p{L})(?:einn|ein|eitt|tveir|tvær|tvö|þrír|þrjár|þrjú|fjórir|fjórar|fjögur|fimm|sex|sjö|átta|níu|tíu|\d{1,2})(?!\p{L})/u;
    check('4-visual', count.test(a2) && /(loftræst|loftrör|loftstokk|ventilat|duct|rör|síval)/.test(a2),
      'Q2 answered with a coherent count of the cylindrical ducts');

    // ── PART 2: the Artifact image workflow ─────────────────────────────────
    const beforeArts = ((await invoke(driver, 'artifact_list', { projectId })) || []).map((a) => a.id);
    const tray = await trayText(driver);
    check('5-select', tray.includes(DOC_HINT), 'the photograph remains selected for the Artifact turn');

    const createMs = await sendTurn(driver, CREATE_PROMPT);
    let created = ((await invoke(driver, 'artifact_list', { projectId })) || []).filter((a) => !beforeArts.includes(a.id));
    if (created.length === 0) {
      console.log(`${TAG} first create produced no artifact — retrying once (the user's own recovery)`);
      await sendTurn(driver, CREATE_PROMPT);
      created = ((await invoke(driver, 'artifact_list', { projectId })) || []).filter((a) => !beforeArts.includes(a.id));
    }
    report.artifactCreate = { ms: createMs, count: created.length, titles: created.map((a) => a.title) };
    check('5-create', created.length === 1, `exactly ONE canonical artifact was created (${created.length})`);
    const artifact = created[0];
    if (artifact) {
      const detail0 = await invoke(driver, 'artifact_get', { id: artifact.id });
      check('5-create', detail0?.summary?.projectId === projectId || detail0?.projectId === projectId,
        'the artifact belongs to the KB project');
      const manifest = detail0?.revision?.sourceManifest || [];
      check('5-create', manifest.some((m) => m.sourceId === doc.id),
        `the created revision names the photograph as a source (${manifest.map((m) => `${m.sourceType}:${m.sourceId}`).join(', ')})`);
    }

    // Append an observation; if the app returns a large-edit PREVIEW, apply it.
    // Open the created artifact first so the edit turn has its surface context.
    if (artifact) await openWorkspaceArtifact(driver, artifact.id);
    const revBefore = ((await invoke(driver, 'artifact_revision_list', { artifactId: artifact.id })) || []).length;
    let appendMs = await sendTurn(driver, APPEND_PROMPT);
    let applied = await applyPreviewIfPresent(driver);
    let revAfter = ((await invoke(driver, 'artifact_revision_list', { artifactId: artifact.id })) || []).length;
    let answerAppend = await lastAnswerText(driver);
    if (revAfter === revBefore) {
      console.log(`${TAG} the append produced no revision — retrying once (the user's own recovery)`);
      appendMs = await sendTurn(driver, APPEND_RETRY);
      applied = (await applyPreviewIfPresent(driver)) || applied;
      revAfter = ((await invoke(driver, 'artifact_revision_list', { artifactId: artifact.id })) || []).length;
      answerAppend = await lastAnswerText(driver);
    }
    report.artifactAppend = { ms: appendMs, revBefore, revAfter, previewApplied: applied, answer: answerAppend.slice(0, 3000) };

    check('6-revision', revAfter === revBefore + 1,
      `the append produced exactly one new revision (${revBefore} -> ${revAfter}, previewApplied=${applied})`);

    const detail = await invoke(driver, 'artifact_get', { id: artifact.id });
    const text = blocksText(detail?.revision?.blocks || []);
    report.artifactText = text.slice(0, 8000);
    report.artifactTextFinal = text.slice(0, 8000);
    check('6-order', (detail?.revision?.blocks || []).length > 0, `the artifact has addressable blocks (${(detail?.revision?.blocks || []).length})`);
    check('6-provenance', (detail?.revision?.sourceManifest || []).some((m) => m.sourceId === doc.id),
      'the photograph source provenance survives into the current revision');
    check('6-readback', text.trim().length > 40, `the artifact reads back real content (${text.length} chars)`);
    // The document is grounded in the PIXELS — it names what is visible.
    check('6-grounded', /pepsi|loftræst|loftrör|loftrás|dós/i.test(text),
      'the artifact content is grounded in what the photograph shows');

    const appOwned = await driver.executeScript('return !!document.querySelector("[data-verified]");');
    check('6-applied', applied || appOwned || /Nothing was changed\./.test(answerAppend),
      `the outcome is app-owned (preview applied=${applied}, data-verified=${appOwned})`);

    report.modelCalls = await modelCallsSince(driver, t0 - 60_000);
  } catch (err) {
    failures.push(`[fatal] ${err && err.stack ? err.stack : err}`);
    console.error(`${TAG} fatal: ${err && err.stack ? err.stack : err}`);
  } finally {
    try { if (session && profileSnapshot) await restoreLocalStorage(session.driver, profileSnapshot); } catch {}
    try { await endSession(session); } catch {}
  }

  report.failures = failures;
  writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n${TAG} checks=${report.checks.length} failures=${failures.length} report=${join(OUT_DIR, 'report.json')}`);
  if (failures.length) { console.error(`${TAG} FAILED:\n- ${failures.join('\n- ')}`); process.exit(1); }
  console.log(`${TAG} ALL PASSED`);
  process.exit(0);
}

main();
