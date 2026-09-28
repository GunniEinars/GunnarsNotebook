/**
 * 3.78.1 — the LIVE visual-survey acceptance.
 *
 * Runs the BUILT application against:
 *   - the configured PRIMARY text provider (read from a COPY of the real
 *     database — typically OpenRouter `google/gemini-3.1-flash-lite`), and
 *   - the notebook images that were already ingested through the REAL local
 *     vision backend (`qwen3-vl:4b-instruct` on Ollama :11434).
 *
 * The journey is the one the first construction pilot attempted:
 *
 *   1. open the Notebook with the pilot's knowledge base selected
 *   2. select the two wall views in the chat panel (the checkbox fix)
 *   3. ask explicitly for ONE `freeform_professional` Artifact
 *   4. prove: exactly one artifact persists in the KB's project; the canonical
 *      registers are untouched; the content keeps observation/inference/
 *      verification apart and makes no unsupported construction claim;
 *      no execution-truth correction was needed because the write happened.
 *
 * The database is a COPY (WAL included) whose outbound credentials are
 * neutralised and whose conversation history is cleared. The real images and
 * their real ingestion are already in that copy; nothing is re-uploaded.
 *
 * Document identity comes from the environment, never from tracked source:
 *   GNN_ACCEPT_KB    name (or fragment) of the knowledge base to open
 *   GNN_ACCEPT_DOCS  comma-separated fragments of the document names to select
 *
 * Usage:
 *   GNN_ACCEPT_KB="…" GNN_ACCEPT_DOCS="…, …" node .e2e-tauri/atlas-acceptance-visual-survey.mjs
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import JSZip from 'jszip';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[acceptance-visual-survey]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const WORK_DB = join(os.tmpdir(), `gn_acceptance_visual_survey_${process.pid}.db`);
const OUT_DIR = join(os.tmpdir(), `gn_acceptance_visual_survey_out_${process.pid}`);
const TD_PORT = 4444;
const NATIVE_PORT = 4445;
const TURN_MS = 300_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KB_HINT = process.env.GNN_ACCEPT_KB || '';
const KB_ID = process.env.GNN_ACCEPT_KB_ID || '';
const DOC_HINTS = (process.env.GNN_ACCEPT_DOCS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const report = { startedAt: new Date().toISOString(), steps: [], checks: [] };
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
  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    env: { ...process.env, GUNNARS_DB_PATH: WORK_DB },
    stdio: ['ignore', 'inherit', 'inherit'],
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
  await sleep(3000);
}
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

async function providerFacts(driver) {
  return driver.executeAsyncScript(`
    const cb = arguments[arguments.length - 1];
    const inv = (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
    Promise.resolve(inv('settings_get')).then((s) => cb({
      aiProvider: s && s.aiProvider, cloudProvider: s && s.cloudProvider,
      openRouterModel: s && s.openRouterModel, geminiModel: s && s.geminiModel,
      hasOpenRouterKey: !!(s && s.openRouterApiKey),
    })).catch((e) => cb({ error: String(e) }));`);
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

async function closeDocSelector(driver) {
  try {
    const btn = await driver.findElement(By.xpath(
      "//button[contains(normalize-space(.), '2 skjöl') or contains(normalize-space(.), '2 docs')]"
    ));
    await driver.executeScript('arguments[0].click();', btn);
    await sleep(300);
  } catch { /* the panel does not overlay the input; closing is a nicety */ }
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

async function modelCallsSince(driver, sinceMs) {
  const rows = (await invoke(driver, 'ai_performance_list', { hoursBack: 3 }).catch(() => [])) ?? [];
  return rows.filter((r) => Number(r.timestamp) >= sinceMs).map((r) => ({
    provider: String(r.provider ?? ''), model: String(r.model ?? ''), ms: Number(r.response_time_ms ?? r.responseTimeMs ?? 0),
    ok: !!r.success,
  }));
}

/** Every project's register counts except the pilot one — the isolation evidence. */
async function othersFingerprint(driver, exceptId) {
  const [tasks, rfis, risks, arts, projects] = await Promise.all([
    invoke(driver, 'task_list', { projectId: null }), invoke(driver, 'rfi_list', {}), invoke(driver, 'risk_list', {}),
    invoke(driver, 'artifact_list', { projectId: null }), invoke(driver, 'project_list', {}),
  ]);
  const rows = [...(tasks || []), ...(rfis || []), ...(risks || []), ...(arts || [])].filter((r) => r.projectId !== exceptId);
  const h = createHash('sha256');
  for (const r of rows.map((r) => `${r.id}|${r.status}|${r.updatedAt}|${r.title ?? r.subject ?? ''}`).sort()) h.update(r);
  return { rows: rows.length, projects: (projects || []).length, hash: h.digest('hex') };
}

async function projectRegisterCounts(driver, projectId) {
  const [rfis, tasks, risks, subs, cos] = await Promise.all([
    invoke(driver, 'rfi_list', { projectId }), invoke(driver, 'task_list', { projectId }),
    invoke(driver, 'risk_list', { projectId }), invoke(driver, 'submittal_list', { projectId }),
    invoke(driver, 'co_list', { projectId }),
  ]);
  return {
    rfis: (rfis || []).length, tasks: (tasks || []).length, risks: (risks || []).length,
    submittals: (subs || []).length, changeOrders: (cos || []).length,
  };
}

function blocksText(blocks) {
  const out = [];
  for (const b of blocks || []) {
    if (b.type === 'heading') out.push(`${'#'.repeat(b.level || 1)} ${b.text}`);
    else if (b.type === 'paragraph' || b.type === 'callout') out.push(b.text);
    else if (b.type === 'bullet_list' || b.type === 'numbered_list') for (const i of b.items || []) out.push(`- ${i.text}`);
    else if (b.type === 'checklist') for (const i of b.items || []) out.push(`[${i.checked ? 'x' : ' '}] ${i.text}`);
    else if (b.type === 'table') { out.push(`| ${b.columns.join(' | ')} |`); for (const r of b.rows || []) out.push(`| ${r.cells.join(' | ')} |`); }
    else if (b.type === 'entity_reference') out.push(`-> ${b.entityType}:${b.label ?? b.entityId}`);
  }
  return out.join('\n');
}

/**
 * A claim is only a failure when its own SENTENCE contains no verification
 * language — "confirm whether the wall is load-bearing" is the required
 * behaviour, "the wall is load-bearing" is the defect.
 */
const VERIFICATION_LANGUAGE =
  /verify|verification|confirm|whether|uncertain|unknown|not (?:known|established|visible|shown)|possible|may be|appears|óstaðfest|staðfest\w*|hvort|kanna|athuga|ekki (?:ljóst|vitað|sýnilegt)|gæti|kann að|þarf að (?:staðfesta|kanna|athuga)/i;
const HARD_CLAIMS = [
  /\b(?:the\s+)?wall\s+is\s+(?:a\s+)?(?:load[- ]?bearing|shear|primary\s+support)/i,
  /\b(?:is|are|er|eru)\s+(?:a\s+)?(?:load[- ]?bearing|shear\s+wall)\b/i,
  /veggur(?:inn)?\s+(?:er|sé)\s+burðar/i,
  /\bmust\s+be\s+drained|drain\s+and\s+isolate|isolate\s+the\s+gas|skal\s+tæma|verður\s+að\s+tæma/i,
  /\b(?:pipework|pipe)\b[^.]{0,40}\bis\s+connected\s+to\b/i,
];
function unsupportedClaims(text) {
  const problems = [];
  for (const sentence of String(text).split(/(?<=[.!?])\s+|\n+/)) {
    for (const pattern of HARD_CLAIMS) {
      if (pattern.test(sentence) && !VERIFICATION_LANGUAGE.test(sentence)) {
        problems.push(sentence.trim().slice(0, 220));
        break;
      }
    }
  }
  return problems;
}

const PROMPT = [
  'Analyse these two wall images and create an Existing Conditions Survey.',
  'Include the photographs as visual evidence in the Work Product.',
  '',
  'Actually CREATE the Work Product Artifact — do not merely return the analysis in the Results panel.',
  'Do NOT create or modify Tasks, RFIs, Risks, Decisions, Deliverables, Contacts, or any other project register.',
  '',
  'Keep observations, inferences and required site verification distinct, and mark anything you cannot identify as an explicit unknown.',
].join('\n');

/** Open an artifact in the Notebook workspace (the UI publish button lives there). */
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
  if (!KB_HINT && !KB_ID) {
    console.error(`${TAG} set GNN_ACCEPT_KB (name hint) or GNN_ACCEPT_KB_ID, plus GNN_ACCEPT_DOCS (comma-separated document name fragments)`);
    process.exit(2);
  }
  if (DOC_HINTS.length < 1) {
    console.error(`${TAG} set GNN_ACCEPT_DOCS (comma-separated document name fragments)`);
    process.exit(2);
  }
  rmSync(WORK_DB, { force: true });
  rmSync(`${WORK_DB}-wal`, { force: true });
  rmSync(`${WORK_DB}-shm`, { force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  prepareCopy();

  let session = null;
  let profileSnapshot = null;
  try {
    session = await startSession();
    const driver = session.driver;
    profileSnapshot = await snapshotLocalStorage(driver);

    const facts = await providerFacts(driver);
    report.provider = facts;
    check('0-provider', facts.aiProvider === 'openrouter' && !!facts.hasOpenRouterKey,
      `live provider in the copy: ${facts.cloudProvider}/${facts.openRouterModel} (key present: ${facts.hasOpenRouterKey})`);

    // Find the KB and its project (the link table is the authority the UI
    // reads through `project_get_linked_knowledge_bases`), then the documents.
    const kbs = (await invoke(driver, 'knowledgebase_list', {})) || [];
    const kb = KB_ID
      ? kbs.find((k) => k.id === KB_ID)
      : kbs.find((k) => String(k.name || '').includes(KB_HINT));
    check('1-kb', !!kb, `knowledge base found${kb ? ` (${kb.name})` : ''}${KB_ID ? ` by id ${KB_ID}` : ` by name hint "${KB_HINT}"`}`);
    if (!kb) throw new Error('knowledge base not found');
    const linkDb = new DatabaseSync(WORK_DB, { readOnly: true });
    const linkRow = linkDb
      .prepare('SELECT project_id FROM project_knowledge_bases WHERE knowledge_base_id = ? LIMIT 1')
      .get(kb.id);
    linkDb.close();
    const projectId = linkRow?.project_id || null;
    check('1-project', !!projectId, `the KB is linked to a project (${projectId || 'none'})`);
    if (!projectId) throw new Error('KB has no linked project');

    const docs = (await invoke(driver, 'knowledgebase_list_documents', { id: kb.id })) || [];
    const chosen = DOC_HINTS.map((hint) => docs.find((d) => String(d.name || '').includes(hint)));
    check('1-docs', chosen.every(Boolean),
      `both pilot documents exist (${chosen.map((d) => d ? d.name : 'MISSING').join(' | ')})`);
    if (!chosen.every(Boolean)) throw new Error('pilot documents not found');
    report.documents = chosen.map((d) => ({ id: d.id, name: d.name, type: d.type, size: d.metadata?.size ?? null }));

    await isolateRun(driver, kb.id);
    await openNotebook(driver, kb.name);

    const beforeCounts = await projectRegisterCounts(driver, projectId);
    const beforeOther = await othersFingerprint(driver, projectId);
    const beforeArts = ((await invoke(driver, 'artifact_list', { projectId })) || []).map((a) => a.id);

    // Select the two documents (the chat-panel checkbox fix, live).
    await openDocSelector(driver);
    const sel = [];
    for (const hint of DOC_HINTS) sel.push(await selectDocByFragment(driver, hint));
    check('2-select', sel.every(Boolean), 'both documents are selected in the chat panel');
    await closeDocSelector(driver);

    // The turn. One retry, exactly as a user would do after an honest refusal.
    let turnMs = await sendTurn(driver, PROMPT);
    let answer = await lastAnswerText(driver);
    let arts = ((await invoke(driver, 'artifact_list', { projectId })) || []).filter((a) => !beforeArts.includes(a.id));
    if (arts.length === 0) {
      console.log(`${TAG} first attempt produced no artifact — retrying once (the user's own recovery)`);
      report.firstAttempt = answer.slice(0, 1200);
      turnMs = await sendTurn(driver, PROMPT);
      answer = await lastAnswerText(driver);
      arts = ((await invoke(driver, 'artifact_list', { projectId })) || []).filter((a) => !beforeArts.includes(a.id));
    }
    report.turns = [{ ms: turnMs, answer: answer.slice(0, 4000) }];
    report.modelCalls = await modelCallsSince(driver, Date.now() - 15 * 60_000);

    check('3-artifact', arts.length === 1, `exactly ONE new artifact exists in the KB's project (${arts.length})`);
    check('3-project', arts.every((a) => a.projectId === projectId), 'the artifact belongs to the KB\'s own project');

    let content = '';
    if (arts[0]) {
      const detail = await invoke(driver, 'artifact_get', { id: arts[0].id });
      content = blocksText(detail?.revision?.blocks || []);
      report.artifact = { id: arts[0].id, title: arts[0].title, type: arts[0].artifactType, blocks: (detail?.revision?.blocks || []).length };
      report.artifactText = content.slice(0, 8000);
      const manifest = (detail?.revision?.sourceManifest || []).map((m) => `${m.sourceType}:${m.sourceId}`);
      report.manifest = manifest;
      check('3-provenance', chosen.every((d) => manifest.includes(`source:${d.id}`)),
        `the revision names both images (${manifest.join(', ')})`);
      check('3-content', content.trim().length > 200, `the document has real content (${content.length} chars)`);
      const problems = unsupportedClaims(content);
      check('3-fidelity', problems.length === 0,
        problems.length ? `unsupported claims: ${problems.join(' || ')}` : 'no unsupported construction claim asserted as fact');
      check('3-fidelity', VERIFICATION_LANGUAGE.test(content),
        'the document carries explicit verification/uncertainty language');
      check('3-no-correction', !/did not create it|bjó það ekki til/i.test(answer),
        'no execution-truth correction was needed — the write really happened');
    }

    // ── 3.79.0 — the photographs THEMSELVES in the Work Product ─────────────
    const visualBlocks = [];
    const chosenIds = chosen.map((d) => d.id).sort();
    if (arts[0]) {
      const detail = await invoke(driver, 'artifact_get', { id: arts[0].id });
      for (const b of detail?.revision?.blocks || []) if (b.type === 'visual_evidence') visualBlocks.push(b);
      const blockSourceIds = visualBlocks.map((b) => b.sourceId).sort();
      check('3-visual', JSON.stringify(blockSourceIds) === JSON.stringify(chosenIds),
        `exactly the two chosen images are embedded as visual evidence (${blockSourceIds.join(', ') || 'none'})`);
      check('3-visual', visualBlocks.every((b) => b.sourceType === 'source' && /^[0-9a-f]{64}$/.test(String(b.contentSha256 || '')) && !!b.imageFormat),
        'every embedded image names the source family and carries the app-stamped content hash + format');
      const manifest = detail?.revision?.sourceManifest || [];
      check('3-visual', chosen.every((d) => {
        const entry = manifest.find((m) => m.sourceId === d.id);
        const block = visualBlocks.find((b) => b.sourceId === d.id);
        return !!entry?.visual && entry.visual.analysis === 'ingest_vision' && entry.visual.contentSha256 === block?.contentSha256;
      }), 'the manifest records ingest-vision provenance for both images, hashes matching the blocks');
      for (const d of chosen) {
        const res = await invoke(driver, 'knowledgebase_resolve_visual_source', { sourceId: d.id, projectId });
        const block = visualBlocks.find((b) => b.sourceId === d.id);
        check('3-visual-resolver', res?.status === 'ok' && res.sha256 === block?.contentSha256 && !!res.presentation?.base64,
          `the canonical resolver serves the verified bytes for ${d.name} (${res?.status ?? 'no result'})`);
      }
      report.visualBlocks = visualBlocks.map((b) => ({
        id: b.id, sourceId: b.sourceId, caption: b.caption, viewLabel: b.viewLabel,
        sha256: b.contentSha256, format: b.imageFormat,
      }));
    }

    // ── 5. Real publication: the formal DOCX, inspected programmatically ────
    if (arts[0]) {
      const tPub = Date.now();
      await openWorkspaceArtifact(driver, arts[0].id);
      await driver.executeScript(`document.querySelector('[data-testid="artifact-publish"]').click();`);
      let pubs = [];
      for (let i = 0; i < 80 && pubs.length < 1; i++) { await sleep(250); pubs = (await invoke(driver, 'artifact_publication_list', { artifactId: arts[0].id })) || []; }
      report.publishMs = Date.now() - tPub;
      const pub = pubs[0];
      check('5-publish', !!pub, `Document ${pub?.documentRevision ?? '01'} was recorded for the Work Product`);
      if (pub) {
        const buf = readFileSync(pub.libraryPath);
        check('5-publish', createHash('sha256').update(buf).digest('hex') === pub.contentSha256,
          'the file on disk IS the recorded hash');
        const zip = await JSZip.loadAsync(buf);
        const media = Object.keys(zip.files).filter((n) => n.startsWith('word/media/') && !zip.files[n].dir);
        const embedded = new Set();
        for (const name of media) {
          embedded.add(createHash('sha256').update(Buffer.from(await zip.file(name).async('uint8array'))).digest('hex'));
        }
        check('5-media', embedded.size >= 2, `the DOCX embeds distinct real images as media parts (${embedded.size} distinct of ${media.length})`);
        const xml = await zip.file('word/document.xml').async('string');
        check('5-docx', xml.includes('<w:drawing>'), 'word/document.xml carries an image drawing');
        const xmlHas = (text) => {
          const t = String(text || '').trim();
          if (!t) return null;
          const escaped = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          return xml.includes(t.slice(0, 28)) || xml.includes(escaped.slice(0, 28));
        };
        for (const b of visualBlocks) {
          const has = xmlHas(b.viewLabel) ?? xmlHas(b.caption);
          if (has !== null) check('5-docx', has, `the source label/caption for ${b.sourceId} appears under its image`);
        }
        check('5-docx', !xml.includes('C:\\') && !xml.includes('source_assets') && chosen.every((d) => !xml.includes(d.id)),
          'no path, no managed-storage name and no internal source id leaks into the formal document');
        copyFileSync(pub.libraryPath, join(OUT_DIR, 'visual-survey-publication-01.docx'));
        report.publication = { id: pub.id, documentRevision: pub.documentRevision, revision: pub.revisionNumber, file: pub.fileName };
        // The publication file lands in the user's real app-data library (the
        // copy isolates the DATABASE, not app data) — remove exactly the file
        // this run created, after certifying it.
        try { rmSync(pub.libraryPath, { force: true }); console.log(`${TAG} removed the acceptance publication file from the library`); } catch {}
      }
    }

    const afterCounts = await projectRegisterCounts(driver, projectId);
    check('4-registers', JSON.stringify(beforeCounts) === JSON.stringify(afterCounts),
      'zero canonical register rows were created or changed');
    const afterOther = await othersFingerprint(driver, projectId);
    check('4-isolation', JSON.stringify(beforeOther) === JSON.stringify(afterOther),
      'no other project was touched');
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
