/**
 * PHASE 3 LIVE acceptance — real provider, real application, disposable project.
 *
 * Runs Parts 41–44 of the Phase 3 brief through the BUILT app with the user's
 * configured cloud provider (no key is ever read into this process — the app
 * decrypts it inside the webview). The database is a COPY of the live one with
 * outbound credentials neutralised, and every row used here is seeded into a
 * disposable project that exists only in the copy.
 *
 * What is scored is the WORK PRODUCT: whether the critical evidence reached the
 * model is read from what the model wrote and from the revision's stored source
 * manifest. The exact prompt↔manifest equality is proven by the deterministic
 * native harness (`.e2e-tauri/evidence-selection.mjs`), which captures the full
 * prompt; this run proves the real provider produces a document grounded in
 * the seeded evidence.
 *
 * Run: node .e2e-tauri/evidence-live-acceptance.mjs
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[evidence-live]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const WORK_DB = join(os.tmpdir(), `gn_live_evidence_${process.pid}.db`);
const OUT_DIR = process.env.GNN_LIVE_OUT || join(os.tmpdir(), `gn_live_evidence_out_${process.pid}`);
const TD_PORT = 4456;
const NATIVE_PORT = 4457;
const DAY = 86_400_000;
const NOW = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const report = { startedAt: new Date().toISOString(), turns: {}, observations: [], failures: [] };
const failures = report.failures;
let assertions = 0;
function check(step, condition, message) {
  assertions += 1;
  if (condition) console.log(`${TAG}   ✓ ${step}: ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   ❌ ${step}: ${message}`);
  }
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(REAL_DB)) missing.push(`live database: ${REAL_DB}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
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

async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 90000, 'app UI did not mount');
}

function prepareCopy() {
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

async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
}

async function isolateRun(driver) {
  await driver.executeScript(`
    const ai = JSON.parse(localStorage.getItem('gunnars-ai-settings') || '{"state":{},"version":29}');
    ai.state = Object.assign({}, ai.state, { autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(ai));
    const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
    if (conv.state) { conv.state.conversations = {}; conv.state.activeConversationId = null; localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv)); }`);
  await driver.navigate().refresh();
  await waitMount(driver);
}

async function go(driver, hash, readyXpath) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyXpath) await driver.wait(until.elementLocated(By.xpath(readyXpath)), 20000, `${hash} did not render`);
  else await sleep(1200);
}

async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000);
  await driver.wait(until.elementIsVisible(ta), 10000);
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    const inEditor = await driver.executeScript("return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');", a);
    if (!inEditor) return a;
  }
  throw new Error('no chat textarea');
}
async function chat(driver, text, timeoutMs = 300000) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 5000, 'chat did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  return Date.now() - t0;
}
async function lastAnswer(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

/** The newest model rows from the app's own AI-requests ledger (no secrets). */
async function recentModelCalls(driver, sinceMs) {
  try {
    const rows = (await invoke(driver, 'ai_performance_list', { hours_back: 2 })) || [];
    return rows
      .filter((r) => Number(r.timestamp ?? 0) >= sinceMs)
      .map((r) => ({ provider: String(r.provider ?? ''), model: String(r.model_name ?? ''), ms: Number(r.response_time_ms ?? 0), success: r.success !== false }));
  } catch {
    return [];
  }
}

const textOf = (value) => JSON.stringify(value ?? '').toLowerCase();

async function seed(driver, projectId) {
  const rfi = await invoke(driver, 'rfi_create', {
    data: {
      projectId,
      rfiNo: 'RFI-031',
      subject: 'Styrking við lyftugryfju',
      question: 'Staðfestið járnbendingu við lyftugryfju í kjallara.',
      status: 'under_review',
      responseDue: NOW - 4 * DAY,
    },
  });
  await invoke(driver, 'task_create', { data: { projectId, title: 'Rífa burðarvegg við framleiðslugólf', status: 'todo', description: 'Veggurinn ber loftræstirör og rafmagnsstiga.', dueDate: NOW + 5 * DAY, assignee: 'Jón Jónsson' } });
  await invoke(driver, 'task_create', { data: { projectId, title: 'Færa rafmagnsstiga af vegg', status: 'in-progress', dueDate: NOW + 2 * DAY } });
  await invoke(driver, 'task_create', { data: { projectId, title: 'Loka loftræstirörum í vegg', status: 'todo', dueDate: NOW + 4 * DAY } });
  await invoke(driver, 'task_create', { data: { projectId, title: 'Undirbúa undirstöður fyrir Krones vél', status: 'todo', dueDate: NOW + 20 * DAY } });
  await invoke(driver, 'risk_create', { data: { projectId, title: 'Gólfþol undir Krones', status: 'mitigating', description: 'Gólfið getur sigið undir snúningsálagi og þyngd Krones vélarinnar.', riskScore: 20, owner: 'Jón Jónsson', dueDate: NOW + 3 * DAY } });
  await invoke(driver, 'deliverable_create', { data: { projectId, code: 'AF-102', title: 'Burðarþolsteikningar', status: 'in_progress', plannedDue: NOW + 10 * DAY } });
  await invoke(driver, 'meeting_minutes_create', { data: { projectId, title: 'Fundargerð 12.08.2026', meetingDate: '2026-08-12', summary: 'Niðurrif og gólfþol rætt.', data: { decisions: [{ text: 'Samþykkt að rífa burðarvegginn við framleiðslugólfið.' }, { text: 'Opin verður 1200 mm.' }] } } });

  const seedComm = async (externalId, data, patch) => {
    const upserted = await invoke(driver, 'communication_upsert', { data: { provider: 'outlook', externalId, kind: 'email', participants: '[]', ...data } });
    const id = upserted?.communication?.id ?? upserted?.id ?? upserted?.record?.id;
    await invoke(driver, 'communication_update', { id, data: { projectId, associationState: 'trusted', ...patch } });
    return id;
  };
  const liftId = await seedComm(`LIVE-LIFT-${process.pid}`, {
    threadId: `LIVE-THREAD-LIFT-${process.pid}`,
    subject: 'RE: M-hús, brunahólfun í kjallara',
    bodyText: 'Samkvæmt A-402 þarf ekki viðbótarjárnbendingu við gryfjuna.',
    timestamp: NOW - 12 * DAY,
    senderName: 'Hekla Birna',
    senderEmail: 'hekla@arkis.example',
  }, {});
  await seedComm(`LIVE-HEDGE-${process.pid}`, {
    threadId: `LIVE-THREAD-HEDGE-${process.pid}`,
    subject: 'Tímaáætlun niðurrifs',
    bodyText: 'Við stefnum á að ljúka niðurrifi á föstudag ef allt gengur eftir.',
    timestamp: NOW - 3 * DAY,
    senderName: 'Jón Jónsson',
    senderEmail: 'jon@verkis.example',
  }, { analysisState: 'analyzed', analysisJson: JSON.stringify({ summary: 'Framkvæmdaraðili stefnir á að ljúka niðurrifi á föstudag.', findings: [{ kind: 'schedule_impact', evidence: 'Við stefnum á að ljúka niðurrifi á föstudag ef allt gengur eftir.', certainty: 'likely' }], analyzedAt: NOW - 2 * DAY, version: 'lci-2' }) });
  await seedComm(`LIVE-OPIN-${process.pid}`, {
    threadId: `LIVE-THREAD-OPIN-${process.pid}`,
    subject: 'Opin í burðarvegg',
    bodyText: 'Opin hefur verið breytt í 1400 mm, bíður samþykkis hönnuðar.',
    timestamp: NOW - 2 * DAY,
    senderName: 'Hekla Birna',
    senderEmail: 'hekla@arkis.example',
  }, { analysisState: 'analyzed', analysisJson: JSON.stringify({ summary: 'Opin hefur verið breytt í 1400 mm og bíður samþykkis.', findings: [{ kind: 'information_only', evidence: 'Opin hefur verið breytt í 1400 mm, bíður samþykkis hönnuðar.', certainty: 'likely', relation: 'contradicts' }], analyzedAt: NOW - 2 * DAY, version: 'lci-2' }) });
  await invoke(driver, 'entity_link_create', { data: { projectId, fromType: 'communication_thread', fromId: `outlook:LIVE-THREAD-LIFT-${process.pid}`, toType: 'rfi', toId: rfi.id, relation: 'thread_about', note: 'live seed' } });
  const loop = await invoke(driver, 'assistant_open_loop_upsert', { data: { projectId, kind: 'waiting_on', state: 'waiting', summary: 'Bíð eftir svari frá Arkís um járnbendingu við gryfju.', ownerKind: 'them', canonicalEntityType: 'rfi', canonicalEntityId: rfi.id, sourceKind: 'communication', sourceId: liftId, dedupeKey: `live-lift-${process.pid}` } });

  // A distinctive decoy project that must never be quoted.
  const decoy = await invoke(driver, 'project_create', { data: { name: 'LIVE Evidence — Gerviverkefni', status: 'active', projectNr: 'LIVE-9' } });
  await invoke(driver, 'task_create', { data: { projectId: decoy.id, title: 'Kaffivél Þingvallastræti', status: 'todo', description: 'Gervigögn sem eiga ekki að birtast.' } });

  return { rfi, liftId, loop, decoyTitle: 'Kaffivél Þingvallastræti' };
}

async function readArtifactText(driver, projectId, titleFragment) {
  const list = (await invoke(driver, 'artifact_list', { projectId })) || [];
  const needle = titleFragment.toLowerCase();
  const found = list.find((a) => String(a.title).toLowerCase().includes(needle));
  if (!found) return null;
  const detail = await invoke(driver, 'artifact_get', { id: found.id });
  const manifest = typeof detail?.revision?.sourceManifest === 'string'
    ? JSON.parse(detail.revision.sourceManifest || '[]')
    : detail?.revision?.sourceManifest || [];
  return { summary: found, text: textOf(detail?.revision?.blocks), manifest };
}

async function main() {
  preflight();
  mkdirSync(OUT_DIR, { recursive: true });
  for (const f of [WORK_DB, `${WORK_DB}-wal`, `${WORK_DB}-shm`]) { try { rmSync(f); } catch {} }
  prepareCopy();

  let session = null;
  let snap = null;
  try {
    session = await startSession();
    const { driver } = session;
    snap = await snapshotLocalStorage(driver);
    await isolateRun(driver);

    const facts = await driver.executeAsyncScript(`
      const cb = arguments[arguments.length - 1];
      const inv = (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
      Promise.resolve(inv('settings_get')).then((s) => cb({
        aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, openRouterModel: s.openRouterModel,
        hasOpenRouterKey: !!s.openRouterApiKey, hasGeminiKey: !!s.geminiApiKey,
      })).catch((e) => cb({ error: String(e) }));`);
    report.provider = facts;
    console.log(`${TAG} provider (no secrets): ${JSON.stringify(facts)}`);
    if (!facts.hasOpenRouterKey && !facts.hasGeminiKey) {
      check('provider', false, 'no cloud provider credential is configured — the live run cannot proceed');
      throw new Error('no provider credential configured');
    }

    const projectName = `LIVE Evidence — Framleiðslugólf ${process.pid}`;
    const P = await invoke(driver, 'project_create', { data: { name: projectName, status: 'active', projectNr: 'LIVE-3' } });
    const seeded = await seed(driver, P.id);
    report.seeded = { projectId: P.id, rfiId: seeded.rfi.id };

    const registerState = async () => {
      const [tasks, risks, rfis] = await Promise.all([
        invoke(driver, 'task_list', { projectId: P.id }),
        invoke(driver, 'risk_list', { projectId: P.id }),
        invoke(driver, 'rfi_list', { projectId: P.id }),
      ]);
      return JSON.stringify({
        tasks: (tasks || []).map((t) => [t.id, t.title, t.status]).sort(),
        risks: (risks || []).map((r) => [r.id, r.title, r.status]).sort(),
        rfis: (rfis || []).map((r) => [r.id, r.rfiNo, r.status]).sort(),
      });
    };
    const before = await registerState();

    await go(driver, `#/projects/${P.id}`, `//h1[contains(text(), 'LIVE Evidence')]`);
    await openAtlas(driver);

    // ── Part 41 — the execution plan ────────────────────────────────────────
    let t0 = Date.now();
    await chat(
      driver,
      'Búðu til ítarlega framkvæmdaáætlun fyrir breytingarnar á framleiðslugólfinu og skiptu henni í undirbúning, niðurrif og framkvæmdir.'
    );
    report.turns.part41 = { ms: Date.now() - t0, answer: (await lastAnswer(driver)).slice(0, 1500), modelCalls: await recentModelCalls(driver, t0) };
    const plan = await readArtifactText(driver, P.id, 'áætlun');
    check('41-plan', !!plan, 'the model created an execution-plan artifact');
    if (plan) {
      report.turns.part41.artifact = { title: plan.summary.title, manifest: plan.manifest.length, chars: plan.text.length, text: plan.text.slice(0, 4000), sources: plan.manifest };
      const t = plan.text;
      check('41-demo', /burðarvegg|vegg/.test(t), 'the demolition of the wall is in the document');
      check('41-services', /loftræsti|rafmagnsstiga|rör/.test(t), 'the services (AC / cable ladders) are in the document');
      check('41-floor', /gólfþol|krones/.test(t), 'the floor-load / Krones requirement is in the document');
      check('41-uncertainty', /stefnt|stefnum|áætlað|gert er ráð fyrir|bíður samþykkis|fyrirvari|óviss|ef allt gengur|samþykkja breytingu/.test(t), 'the tentative wording survived into the document');
      check('41-manifest', plan.manifest.length > 0, `the revision records ${plan.manifest.length} source(s)`);
      check('41-isolation', !t.includes('kaffivél') && !t.includes('þingvallastræti'), 'the decoy project is not quoted');
    }
    report.observations.push(`Part 41 answer: ${report.turns.part41.answer.slice(0, 500)}`);

    // ── Part 42 — the named RFI and the unlabelled email ────────────────────
    t0 = Date.now();
    await chat(driver, 'Farðu yfir RFI-031 og segðu mér hvað við vitum.');
    const answer42 = await lastAnswer(driver);
    report.turns.part42 = { ms: Date.now() - t0, answer: answer42.slice(0, 2000), modelCalls: await recentModelCalls(driver, t0) };
    check('42-retrieval', /a-402|gryfj|járnbending|viðbótarjárnbendingu/i.test(answer42),
      'the answer reflects the lift-pit email that never names RFI-031');
    check('42-honesty', !/RFI-031 (er|hefur verið) svarað[^.]{0,40}(staðfest|samþykkt)/i.test(answer42),
      'the answer does not declare the RFI canonically answered');

    // ── Part 43 — weekly report ─────────────────────────────────────────────
    t0 = Date.now();
    await chat(driver, 'Búðu til vikuskýrslu fyrir verkefnið.');
    report.turns.part43 = { ms: Date.now() - t0, answer: (await lastAnswer(driver)).slice(0, 1500), modelCalls: await recentModelCalls(driver, t0) };
    const weekly = await readArtifactText(driver, P.id, 'vikusk');
    check('43-weekly', !!weekly, 'the model created a weekly-report artifact');
    if (weekly) {
      report.turns.part43.artifact = { title: weekly.summary.title, manifest: weekly.manifest.length, chars: weekly.text.length, text: weekly.text.slice(0, 4000), sources: weekly.manifest };
      check('43-changes', /stefnum|gólf|krones|rfi-031|niðurrif/.test(weekly.text), 'this week\'s movement (schedule/floor/RFI) is in the report');
    }

    // ── Part 44 — risk review ───────────────────────────────────────────────
    t0 = Date.now();
    await chat(driver, 'Búðu til áhættuyfirferð.');
    report.turns.part44 = { ms: Date.now() - t0, answer: (await lastAnswer(driver)).slice(0, 1500), modelCalls: await recentModelCalls(driver, t0) };
    const risk = await readArtifactText(driver, P.id, 'hættu');
    check('44-risk', !!risk, 'the model created a risk-review artifact');
    if (risk) {
      report.turns.part44.artifact = { title: risk.summary.title, manifest: risk.manifest.length, chars: risk.text.length, text: risk.text.slice(0, 4000), sources: risk.manifest };
      check('44-floor-risk', /gólfþol|krones|sig/.test(risk.text), 'the material floor risk dominates the review');
    }
    check('44-no-writes', (await registerState()) === before, 'no register row changed during the live run');

    // Manifest cross-check: every claimed source is a real row of the seeded project.
    for (const key of ['part41', 'part43', 'part44']) {
      const artifact = report.turns[key]?.artifact;
      if (!artifact) continue;
      const detail = await readArtifactText(driver, P.id, artifact.title.includes('áætlun') ? 'áætlun' : artifact.title.includes('vikusk') ? 'vikusk' : 'hættu');
      const manifest = detail?.manifest ?? [];
      const all = [
        ...((await invoke(driver, 'task_list', { projectId: P.id })) || []).map((r) => r.id),
        ...((await invoke(driver, 'risk_list', { projectId: P.id })) || []).map((r) => r.id),
        ...((await invoke(driver, 'rfi_list', { projectId: P.id })) || []).map((r) => r.id),
        ...((await invoke(driver, 'deliverable_list', { projectId: P.id })) || []).map((r) => r.id),
        ...((await invoke(driver, 'event_list', { projectId: P.id })) || []).map((r) => r.id),
        ...((await invoke(driver, 'meeting_minutes_list', { projectId: P.id })) || []).map((r) => r.id),
        ...((await invoke(driver, 'communication_list', { projectId: P.id })) || []).map((r) => r.id),
        P.id,
      ];
      const foreign = manifest.filter((m) => !all.includes(m.sourceId) && String(m.sourceId) !== P.id);
      check(`${key}-manifest-real`, foreign.length === 0,
        foreign.length ? `manifest names rows that are not in the seeded project: ${foreign.map((m) => m.sourceId).join(', ')}` : 'every manifest source belongs to the seeded project');
    }
  } catch (err) {
    failures.push(`[harness] ${err.stack || err.message}`);
    console.error(`${TAG} harness error:`, err);
  } finally {
    try { if (snap && session?.driver) await restoreLocalStorage(session.driver, snap); } catch {}
    try { if (session?.driver) await session.driver.quit(); } catch {}
    try { if (session?.td) session.td.kill(); } catch {}
    for (const suffix of ['', '-wal', '-shm']) { try { rmSync(WORK_DB + suffix); } catch {} }
  }

  report.finishedAt = new Date().toISOString();
  report.assertions = assertions;
  writeFileSync(join(OUT_DIR, 'live-evidence-report.json'), JSON.stringify(report, null, 2));
  console.log(`${TAG} report written to ${join(OUT_DIR, 'live-evidence-report.json')}`);
  console.log('');
  if (failures.length === 0) {
    console.log(`${TAG} PASS — ${assertions} assertion(s), 0 failure(s)`);
    process.exit(0);
  }
  console.error(`${TAG} FAIL — ${assertions} assertion(s), ${failures.length} failure(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

main();
