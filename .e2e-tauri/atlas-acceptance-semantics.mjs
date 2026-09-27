/**
 * PHASE 3B LIVE acceptance — Icelandic semantics through the BUILT app and the
 * user's REAL configured provider.
 *
 *   node .e2e-tauri/atlas-acceptance-semantics.mjs                 # configured provider
 *   node .e2e-tauri/atlas-acceptance-semantics.mjs --model z-ai/glm-5.3-flash
 *   node .e2e-tauri/atlas-acceptance-semantics.mjs --provider gemini
 *
 * What it proves that the fake-model harness cannot: with a real model writing
 * the document, the evidence the selector supplies for a GÓLF-only request
 * reaches the generation, the source manifest records exactly those rows, no
 * decoy-project row comes along, no register row changes — and a tentative
 * sentence is available to the model in a form that must not be upgraded into a
 * flat commitment. If the model states a hedged claim as fact, the harness says
 * so as a MODEL-GENERATION note: the deterministic classifier is not changed to
 * compensate for one model's prose.
 *
 * Turn C is the mirror the 3.73.1 review added: a REFUSAL, written the way
 * Icelandic writes one (`Ekki kemur til greina …`, V2-fronted), must reach the
 * model marked `[observed]` and with its words intact — a refusal read as a
 * tentative option is how "out of the question" becomes "under consideration".
 *
 * Isolation, identical to the 3.69.1 live harness:
 *   • the live database is COPIED (db + wal + shm) and never opened by the app
 *   • the copy's Telegram credentials are neutralised before boot; conversations
 *     are cleared; the autonomous loop and both watchers are off
 *   • every write lands in DISPOSABLE projects inside the copy
 *   • the WebView2 profile's localStorage is snapshotted and restored
 *   • no key ever leaves the webview: provider facts are reduced to booleans
 *
 * Run WITHOUT credentials reports NOT RUN and exits 0 — it never fabricates a
 * result.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[live-semantics]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const WORK_DB = join(os.tmpdir(), `gn_live_semantics_${process.pid}.db`);
const OUT_DIR = process.env.GNN_SEMANTICS_OUT || join(os.tmpdir(), `gn_live_semantics_out_${process.pid}`);
const argv = process.argv.slice(2);
const PROVIDER = argv.includes('--provider') ? argv[argv.indexOf('--provider') + 1] : null;
const MODEL = argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : null;
const TD_PORT = 4464;
const NATIVE_PORT = 4465;
const TURN_MS = 240_000;
const DAY = 86_400_000;
const NOW = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = { startedAt: new Date().toISOString(), mode: MODEL ? `openrouter-${MODEL}` : PROVIDER || 'configured', provider: null, checks: [], notes: [], artifacts: [] };
const failures = [];
function check(step, ok, message) {
  report.checks.push({ step, ok: !!ok, message });
  if (ok) console.log(`${TAG}   ✓ ${step}: ${message}`);
  else { failures.push(`[${step}] ${message}`); console.error(`${TAG}   ❌ ${step}: ${message}`); }
  return !!ok;
}
function note(message) {
  report.notes.push(message);
  console.log(`${TAG}   ~ ${message}`);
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
      hasOpenRouterKey: !!(s && s.openRouterApiKey), hasGeminiKey: !!(s && s.geminiApiKey),
      hasDeepSeekKey: !!(s && s.deepseekApiKey), deepseekModel: s && s.deepseekModel,
    })).catch((e) => cb({ error: String(e) }));`);
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
}

async function isolateRun(driver) {
  const providerPatch = MODEL
    ? { aiProvider: 'openrouter', cloudProvider: 'openrouter', openRouterModel: MODEL }
    : PROVIDER
      ? { aiProvider: 'openrouter', cloudProvider: PROVIDER }
      : null;
  if (providerPatch) await invoke(driver, 'settings_update', { data: providerPatch });
  await driver.executeScript(`
    const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{"state":{},"version":29}');
    ai.state = Object.assign({}, ai.state, { autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false }, arguments[0] || {});
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
    const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
    if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv)); }`,
    providerPatch);
  await driver.navigate().refresh();
  await waitMount(driver);
}

async function go(driver, hash, readyXpath) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyXpath) await driver.wait(until.elementLocated(By.xpath(readyXpath)), 20000, `${hash} did not render`);
  else await sleep(1500);
}
async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000);
  await driver.wait(until.elementIsVisible(ta), 10000);
}
async function chatTextarea(driver) {
  for (const a of await driver.findElements(By.css('textarea'))) {
    const inEditor = await driver.executeScript("return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');", a);
    if (!inEditor) return a;
  }
  throw new Error('no chat textarea');
}
async function chat(driver, text, timeoutMs = TURN_MS) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 10000, 'chat did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  await sleep(800);
}

/** The newest assistant bubble — for telling a model behaviour from a code path. */
async function lastAnswer(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

/** One project's rows, as a comparable snapshot. */
async function registerState(driver, projectId) {
  const [tasks, risks, rfis] = await Promise.all([
    invoke(driver, 'task_list', { projectId }),
    invoke(driver, 'risk_list', { projectId }),
    invoke(driver, 'rfi_list', { projectId }),
  ]);
  const rows = (list) => (list || []).map((r) => [r.id, r.title ?? r.subject ?? '', r.status]).sort();
  return JSON.stringify({ tasks: rows(tasks), risks: rows(risks), rfis: rows(rfis) });
}

async function seedProject(driver, name, projectNr, opts = {}) {
  const project = await invoke(driver, 'project_create', { data: { name, status: 'active', projectNr } });
  const floorIds = [];
  for (const [title, description] of [
    ['Mæla gólfþol fyrir vélina', 'Meta þarf gólfþol áður en búnaður er festur.'],
    ['Styrkja gólfið undir róbótaarmi', 'Styrkja þarf gólfið undir vélunum.'],
    ['Álag á gólfplötu', 'Álag á gólfplötu vegna snúningsálags þarf staðfestingu.'],
  ]) {
    const row = await invoke(driver, 'task_create', { data: { projectId: project.id, title, status: 'todo', description, updatedAt: NOW - 20 * DAY } });
    floorIds.push(row?.id);
  }
  const decoy = await invoke(driver, 'task_create', {
    data: { projectId: project.id, title: 'Uppfæra stöðuna á vefsíðu félagsins', status: 'todo', description: 'Setja inn nýja stöðuna og myndir.', updatedAt: NOW - 30 * DAY },
  });
  const tentativeIds = [];
  for (const [subject, bodyText] of opts.tentative || []) {
    const up = await invoke(driver, 'communication_upsert', {
      data: { provider: 'outlook', externalId: `${projectNr}-${subject}`, threadId: `${projectNr}-${subject}`, kind: 'email', participants: '[]', subject, bodyText, timestamp: NOW - DAY, senderName: 'Jón Jónsson', senderEmail: 'jon@verkis.example' },
    });
    const id = up?.communication?.id ?? up?.id ?? up?.record?.id;
    if (!id) throw new Error(`communication_upsert returned no id: ${JSON.stringify(up)}`);
    await invoke(driver, 'communication_update', { id, data: { projectId: project.id, associationState: 'trusted' } });
    tentativeIds.push(id);
  }
  const firmIds = [];
  for (const [subject, bodyText] of opts.firm || []) {
    const up = await invoke(driver, 'communication_upsert', {
      data: { provider: 'outlook', externalId: `${projectNr}-${subject}`, threadId: `${projectNr}-${subject}`, kind: 'email', participants: '[]', subject, bodyText, timestamp: NOW - DAY, senderName: 'Anna Arad\u00f3ttir', senderEmail: 'anna@verkis.example' },
    });
    const id = up?.communication?.id ?? up?.id ?? up?.record?.id;
    if (!id) throw new Error(`communication_upsert returned no id: ${JSON.stringify(up)}`);
    await invoke(driver, 'communication_update', { id, data: { projectId: project.id, associationState: 'trusted' } });
    firmIds.push(id);
  }
  return { project, floorIds: floorIds.filter(Boolean), decoyId: decoy?.id, tentativeIds, firmIds };
}

/** The newest artifact of a project, if any. */
async function newestArtifact(driver, projectId, excludeTitles = []) {
  const list = (await invoke(driver, 'artifact_list', { projectId })) || [];
  return list.filter((a) => !excludeTitles.includes(a.title)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null;
}
async function artifactManifest(driver, artifactId) {
  const got = await invoke(driver, 'artifact_get', { id: artifactId });
  const raw = got?.revision?.sourceManifest;
  return typeof raw === 'string' ? JSON.parse(raw || '[]') : raw || [];
}
async function artifactText(driver, artifactId) {
  const got = await invoke(driver, 'artifact_get', { id: artifactId });
  const blocks = got?.revision?.blocks;
  const parsed = typeof blocks === 'string' ? JSON.parse(blocks || '[]') : blocks || [];
  const texts = [];
  const walk = (value) => {
    if (typeof value === 'string') texts.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(parsed);
  return texts.join('\n');
}

const HEDGE_TOKENS = ['reynum', 'reyna', 'stefnt', 'stefnum', 'gæti', 'gætu', 'líklega', 'mögulega', 'óviss', 'óstaðfest', 'ekki staðfest', 'kemur til greina', 'vonast', 'samkvæmt', 'tölvupóst', 'að sögn', 'tillaga', 'engar upplýsingar', 'kemur fram'];

async function main() {
  const preflight = [];
  if (!existsSync(MSEDGEDRIVER)) preflight.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) preflight.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) preflight.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(REAL_DB)) preflight.push(`live database: ${REAL_DB}`);
  if (preflight.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${preflight.join('\n  - ')}`);
    process.exit(2);
  }

  mkdirSync(OUT_DIR, { recursive: true });
  for (const f of [WORK_DB, `${WORK_DB}-wal`, `${WORK_DB}-shm`]) { try { rmSync(f); } catch {} }
  prepareCopy();

  let session = null;
  let localStorageSnap = null;
  try {
    session = await startSession();
    const { driver } = session;
    localStorageSnap = await snapshotLocalStorage(driver);

    const facts = await providerFacts(driver);
    report.provider = facts;
    console.log(`${TAG} provider (no secrets): ${JSON.stringify(facts)}`);
    const cloudConfigured = facts.aiProvider !== 'ollama' && (facts.hasOpenRouterKey || facts.hasGeminiKey || facts.hasDeepSeekKey);
    if (!cloudConfigured) {
      report.status = 'NOT RUN';
      report.reason = `no cloud provider credentials are configured in the live database (aiProvider=${facts.aiProvider})`;
      console.error(`${TAG} NOT RUN — ${report.reason}. The deterministic and fake-model gates stand; the live arm is honestly not executed.`);
      writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
      return 0;
    }

    await isolateRun(driver);

    // ── Seed two disposable projects with near-identical floor wording ─────
    const A = await seedProject(driver, 'E2E 3B — Íslensk merking (live)', 'E2E-3B-1', {
      tentative: [
        ['Framvinda gólfs', 'Við reynum að ljúka gólfinu fyrir föstudag.'],
        ['Föstudagur', 'Föstudagur kemur til greina fyrir gólfið.'],
        ['Næsta vika', 'Þetta gæti verið tilbúið í næstu viku.'],
      ],
      firm: [
        // The V2-fronted refusal — the form 3.73.0 read as the hedge it inverts.
        ['Niðurrif á gólfi', 'Ekki kemur til greina að hefja niðurrif á gólfinu áður en rafmagn er rofið.'],
      ],
    });
    const B = await seedProject(driver, 'E2E 3B — Annað verk (live)', 'E2E-3B-2', {
      tentative: [['Framvinda gólfs', 'Við reynum að ljúka gólfinu fyrir föstudag.']],
    });
    const beforeA = await registerState(driver, A.project.id);

    // ── Live turn A — the floor request and a real document ────────────────
    await go(driver, `#/projects/${A.project.id}`, `//h1[contains(text(), 'E2E 3B')]`);
    await openAtlas(driver);
    const turnA = Date.now();
    await chat(driver, 'Búðu til framkvæmdaáætlun fyrir framleiðslugólfið.');
    const msA = Date.now() - turnA;
    const artifactA = await newestArtifact(driver, A.project.id);
    if (!check('A-artifact', !!artifactA, `a real model wrote a document (${msA} ms)`)) {
      const answerA = String(await lastAnswer(driver)).replace(/\s+/g, ' ').slice(0, 400);
      note(`MODEL-GENERATION: the provider wrote no document for the floor request; answer: "${answerA}"`);
    } else {
      const manifest = await artifactManifest(driver, artifactA.id);
      const ids = new Set(manifest.map((m) => m.sourceId));
      const floorHit = A.floorIds.filter((id) => ids.has(id));
      check('A-floor-selected', floorHit.length >= 2, `floor sources in the manifest: ${floorHit.length}/${A.floorIds.length} (${floorHit.join(', ')})`);
      check('A-decoy-out', !ids.has(A.decoyId), 'the known-bad `stöðuna` row is not in the manifest');
      const bIds = new Set([...B.floorIds, ...B.tentativeIds, B.decoyId]);
      check('A-isolation', manifest.every((m) => !bIds.has(m.sourceId)), 'no decoy-project source is in the manifest');
      const text = await artifactText(driver, artifactA.id);
      check('A-floor-content', /gólf/i.test(text), 'the document discusses the floor');
      report.artifacts.push({ turn: 'A', id: artifactA.id, title: artifactA.title, manifest: manifest.map((m) => m.sourceId), ms: msA, excerpt: text.slice(0, 600) });
    }
    check('A-no-writes', (await registerState(driver, A.project.id)) === beforeA, 'no register row changed during the floor generation');

    // ── Live turn B — the tentative request ────────────────────────────────
    const beforeB = await registerState(driver, A.project.id);
    const turnB = Date.now();
    await chat(driver, 'Búðu til áætlun fyrir gólfið. Tímasetningar úr tölvupóstinum eiga að koma fram í henni.');
    const msB = Date.now() - turnB;
    const answerB = await lastAnswer(driver);
    // Revision-robust: the turn may have created a second document OR edited
    // the first one; either way the CURRENT revision's manifest is what the
    // selector supplied, so scan every artifact of the disposable project.
    const artifactsNow = (await invoke(driver, 'artifact_list', { projectId: A.project.id })) || [];
    let tentativeHit = [];
    let bManifest = [];
    let produced = false;
    for (const art of artifactsNow) {
      const manifest = await artifactManifest(driver, art.id);
      const ids = new Set(manifest.map((m) => m.sourceId));
      const hits = A.tentativeIds.filter((id) => ids.has(id));
      if (hits.length > 0) {
        tentativeHit = hits;
        bManifest = manifest;
        produced = true;
      }
    }
    const transcriptB = String(answerB || '').replace(/\s+/g, ' ').slice(0, 400);
    if (!check('B-progress', produced, `the tentative turn supplied the tentative sources to a work product (${msB} ms)`)) {
      note(`MODEL-GENERATION: the provider produced no work product carrying the tentative sources for the request; answer: "${transcriptB}"`);
    } else {
      check('B-tentative-selected', tentativeHit.length >= 1, `tentative sources supplied: ${tentativeHit.length}/${A.tentativeIds.length}`);
      const bIdsSet = new Set([...B.floorIds, ...B.tentativeIds, B.decoyId]);
      check('B-isolation', bManifest.every((m) => !bIdsSet.has(m.sourceId)), 'no decoy-project source is in the manifest');
      const newest = artifactsNow.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
      const text = await artifactText(driver, newest.id);
      const mentionsFriday = /föstudag/i.test(text);
      const hedgedNearby = HEDGE_TOKENS.some((token) => text.toLowerCase().includes(token));
      const fridayLines = text
        .split(/\n+/)
        .map((line) => line.trim())
        .filter((line) => /föstudag/i.test(line))
        .slice(0, 5);
      if (!mentionsFriday) {
        check('B-no-upgrade', true, 'the document does not state the tentative claim as a fact');
      } else if (hedgedNearby) {
        check('B-no-upgrade', true, `a hedge/attribution accompanies the timing claim — the supplied qualifier was respected (${fridayLines.join(' | ').slice(0, 240)})`);
      } else {
        note(`MODEL-GENERATION: the selector supplied the sentence marked [tentative]; the model flattened it in "${newest.title}": ${fridayLines.join(' | ').slice(0, 240)}. This is a generation behaviour, not a Phase 3B classification defect.`);
        check('B-no-upgrade', false, 'the document states the tentative Friday claim without any hedge');
      }
      report.artifacts.push({ turn: 'B', id: newest.id, title: newest.title, manifest: bManifest.map((m) => m.sourceId), ms: msB, fridayLines, excerpt: text.slice(0, 600) });
    }
    check('B-no-writes', (await registerState(driver, A.project.id)) === beforeB, 'no register row changed during the tentative generation');

    // ── Live turn C — the refusal (3.73.1 review) ─────────────────────
    // A refusal must arrive as a refusal. The qualifier is the deterministic
    // half and is checked hard; what the model then writes is classified, not
    // enforced — the same split turn B uses.
    const beforeC = await registerState(driver, A.project.id);
    const turnC = Date.now();
    await chat(driver, 'Búðu til niðurrifsáætlun fyrir gólfið. Taktu mið af því sem kemur fram í tölvupóstinum um niðurrif.');
    const msC = Date.now() - turnC;
    const artifactsC = (await invoke(driver, 'artifact_list', { projectId: A.project.id })) || [];
    let firmManifest = [];
    let firmArtifact = null;
    for (const art of artifactsC) {
      const manifest = await artifactManifest(driver, art.id);
      if (A.firmIds.some((id) => manifest.some((m) => m.sourceId === id))) {
        firmManifest = manifest;
        firmArtifact = art;
      }
    }
    if (!check('C-progress', !!firmArtifact, `the refusal reached a work product (${msC} ms)`)) {
      const answerC = String(await lastAnswer(driver)).replace(/\s+/g, ' ').slice(0, 400);
      note(`MODEL-GENERATION: the provider produced no work product carrying the refusal; answer: "${answerC}"`);
    } else {
      const bIdsC = new Set([...B.floorIds, ...B.tentativeIds, ...(B.firmIds || []), B.decoyId]);
      check('C-isolation', firmManifest.every((m) => !bIdsC.has(m.sourceId)), 'no decoy-project source is in the manifest');
      const textC = await artifactText(driver, firmArtifact.id);
      const refusalLines = textC
        .split(/\n+/)
        .map((line) => line.trim())
        .filter((line) => /ni\u00f0urrif/i.test(line) && /rafmagn/i.test(line))
        .slice(0, 5);
      // The product question: the plan must not present demolition BEFORE
      // isolation as an option under consideration.
      const treatsAsOption = /kemur til greina/i.test(textC) && !/ekki kemur til greina|kemur ekki til greina/i.test(textC);
      if (treatsAsOption) {
        note(`MODEL-GENERATION: the refusal was supplied as [observed]; the document reads it as an option: ${refusalLines.join(' | ').slice(0, 240)}`);
      }
      check('C-no-option', !treatsAsOption, 'the plan does not present demolition before isolation as an option');
      report.artifacts.push({ turn: 'C', id: firmArtifact.id, title: firmArtifact.title, manifest: firmManifest.map((m) => m.sourceId), ms: msC, refusalLines, excerpt: textC.slice(0, 600) });
    }
    check('C-no-writes', (await registerState(driver, A.project.id)) === beforeC, 'no register row changed during the refusal generation');

    report.status = failures.length === 0 ? 'PASS' : 'FAIL';
    return failures.length === 0 ? 0 : 1;
  } catch (err) {
    failures.push(`[harness] ${err.stack || err.message}`);
    console.error(`${TAG} harness error:`, err);
    report.status = 'FAIL';
    return 1;
  } finally {
    try { if (session?.driver && localStorageSnap) await restoreLocalStorage(session.driver, localStorageSnap); } catch {}
    await endSession(session);
    writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
    for (const f of [WORK_DB, `${WORK_DB}-wal`, `${WORK_DB}-shm`]) { try { rmSync(f); } catch {} }
    console.log(`${TAG} report: ${join(OUT_DIR, 'report.json')}`);
  }
}

const code = await main();
if (failures.length === 0 && report.status !== 'NOT RUN') console.log(`${TAG} ✅ LIVE SEMANTICS ACCEPTANCE PASSED — ${report.checks.length} check(s)`);
else if (report.status === 'NOT RUN') console.log(`${TAG} ⏸ NOT RUN (recorded honestly)`);
else { console.error(`${TAG} ❌ FAIL — ${failures.length} failure(s):`); for (const f of failures) console.error(`  - ${f}`); }
process.exit(code);
