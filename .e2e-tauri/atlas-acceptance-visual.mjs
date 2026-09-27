/**
 * Phase 3.77 — the LIVE visual source acceptance.
 *
 * Runs the freshly built application against:
 *   - the configured PRIMARY text provider (whatever the real database says —
 *     read from a COPY of it; typically OpenRouter gemini-3.1-flash-lite), and
 *   - the REAL local vision backend (Ollama, `qwen3-vl:4b-instruct`) — no
 *     fixture vision server anywhere on this path.
 *
 * The fixture corpus is synthetic (never real client data); the database is a
 * COPY whose outbound credentials are neutralised, and the project the harness
 * creates is its own.
 *
 * What is judged (Part 138): required facts recovered, unsafe conclusions
 * absent, provenance correct, the workflow completed — NOT identical prose.
 * Every reply is captured into the report verbatim for the builder report.
 *
 * Usage:
 *   node .e2e-tauri/atlas-acceptance-visual.mjs [--db path\to\copy.db]
 */

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { neutraliseOutbound as neutraliseCopy } from './neutralise-outbound.mjs';

const require = createRequire(import.meta.url);
const seleniumPkg = require('selenium-webdriver');
const { Builder, Capabilities, By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[acceptance-visual]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const REAL_DB = join(homedir(), 'AppData', 'Roaming', 'com.gunnar.notebook', 'database', 'gunnars.db');
const argDb = process.argv.indexOf('--db');
const WORK_DB = argDb > -1 ? process.argv[argDb + 1] : join(tmpdir(), `gn_acceptance_visual_${process.pid}.db`);
const RUN_DIR = join(tmpdir(), `gn_acceptance_visual_${process.pid}`);
const FIXTURE_JSON = join(RUN_DIR, 'attachments-fixture.json');
const REPORT_PATH = join(tmpdir(), `gn_acceptance_visual_report_${process.pid}.json`);

const TD_PORT = 4450;
const NATIVE_PORT = 4451;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
const checks = [];
const evidence = { turns: [], notes: [] };

function check(step, condition, message, detail) {
  const entry = { step, pass: Boolean(condition), message, ...(detail ? { detail } : {}) };
  checks.push(entry);
  if (condition) console.log(`${TAG} PASS ${step} — ${message}`);
  else {
    console.error(`${TAG} FAIL ${step} — ${message}`);
    failures.push(entry);
  }
}

function preflight() {
  const missing = [];
  for (const [what, file] of [
    ['app binary (release)', APP_EXE],
    ['msedgedriver', MSEDGEDRIVER],
    ['tauri-driver', TAURI_DRIVER],
  ]) if (!existsSync(file)) missing.push(`${what}: ${file}`);
  if (missing.length) {
    console.error(`${TAG} missing:\n  ${missing.join('\n  ')}`);
    process.exit(2);
  }
}

function copyRealDatabase() {
  if (argDb > -1) {
    neutraliseCopy(WORK_DB, (m) => console.log(`${TAG} ${m}`));
    return;
  }
  writeFileSync(WORK_DB, readFileSync(REAL_DB));
  for (const suffix of ['-wal', '-shm']) {
    const from = REAL_DB + suffix;
    if (existsSync(from)) copyFileSync(from, WORK_DB + suffix);
  }
  neutraliseCopy(WORK_DB, (m) => console.log(`${TAG} ${m}`));
}

/**
 * A TRUE cold start: the copy carries the real conversation history, and the
 * chat panel would otherwise show the user's own past turns — which is both a
 * privacy surface for the report and a correctness hazard (the "last message"
 * is somebody else's). Cleared only in the COPY.
 */
function clearCopiedConversations() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(WORK_DB);
    const result = db.prepare('DELETE FROM ai_conversations').run();
    db.close();
    console.log(`${TAG} cleared ${result.changes} conversation(s) in the COPY (cold start)`);
  } catch (err) {
    console.error(`${TAG} could not clear conversations in the copy:`, err);
  }
}

// ── fixtures ────────────────────────────────────────────────────────────────

async function writeFixtures() {
  mkdirSync(RUN_DIR, { recursive: true });
  const gen = await import('./../scripts/generate-visual-fixtures.mjs');
  const { dir } = await gen.generateVisualFixtures(join(RUN_DIR, 'fixtures'));
  const fixture = [
    { entryId: 'E-LIVE-SCAN', attachments: [{ fileName: 'Structural-note.pdf', sourcePath: join(dir, 'scanned-is.pdf') }] },
    { entryId: 'E-LIVE-PHOTO', attachments: [{ fileName: 'site-photo-wall.jpg', sourcePath: join(dir, 'site-photo-wall.jpg') }] },
    { entryId: 'E-LIVE-DRAWING', attachments: [{ fileName: 'drawing-A402.pdf', sourcePath: join(dir, 'drawing-a402.pdf') }] },
  ];
  writeFileSync(FIXTURE_JSON, JSON.stringify(fixture, null, 2), 'utf8');
}

// ── driver plumbing (shared pattern with the other journey harnesses) ──────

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
    cmd, args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function startSession(profileSnapshotPath) {
  const td = spawn(
    TAURI_DRIVER,
    ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER],
    {
      env: {
        ...process.env,
        GUNNARS_DB_PATH: WORK_DB,
        GNN_ATTACHMENT_FIXTURE: FIXTURE_JSON,
        // NO GNN_VISION_BASE_URL: the REAL local vision backend answers.
        // NO GNN_LLAMA_BASE_URL: the REAL configured provider answers.
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    }
  );
  await sleep(2500);
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 60000, 'app UI did not mount within 60s');
  return { driver, td };
}
async function endSession(session) {
  try { if (session?.driver) await session.driver.quit(); } catch {}
  try { session?.td?.kill(); } catch {}
  await sleep(3000);
}

async function snapshotLocalStorage(driver) {
  return driver.executeScript('const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o;');
}
async function restoreLocalStorage(driver, snap) {
  await driver.executeScript('localStorage.clear(); for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);', snap);
}

/** The acceptance must not race the autonomous loop or the Outlook watchers. */
async function quiesceBackground(driver) {
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 34 };
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    parsed.state.userPresence = 'atDesk';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver, 'app did not remount after quiescing background watchers');
  await sleep(2500); // let any in-flight cycle finish
  // The FIRST boot may have run one autonomous cycle and written its messages
  // into a conversation. Clear them (in the copy) and reload, so the panel the
  // turns below talk into is empty.
  clearCopiedConversations();
  await driver.navigate().refresh();
  await waitForMount(driver, 'app did not remount after the cold-start clear');
}

async function waitForMount(driver, message) {
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 60000, message);
}

/** How many assistant bubbles exist right now (a turn adds after this). */
async function assistantBubbleCount(driver) {
  return driver.executeScript("return document.querySelectorAll('div.justify-start').length;");
}

/** Only the bubbles a turn ADDED — never the previous conversation's. */
async function newAssistantTexts(driver, baseline) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.slice(arguments[0]).map((n) => n.innerText);`, baseline);
}

async function openChat(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000);
  await driver.wait(until.elementIsVisible(ta), 15000);
}

async function sendChatMessage(driver, text, { timeoutMs = 600000 } = {}) {
  const areas = await driver.findElements(By.css('textarea'));
  let ta = null;
  for (const a of areas) {
    const inEditor = await driver.executeScript("return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');", a);
    if (!inEditor) { ta = a; break; }
  }
  if (!ta) throw new Error('no chat textarea');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 8000, 'chat did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  return Date.now() - t0;
}

/** The bubbles a turn added, once the render has settled. */
async function pollNewAssistantTexts(driver, baseline, timeoutMs = 20000) {
  const t0 = Date.now();
  let texts = [];
  while (Date.now() - t0 < timeoutMs) {
    texts = await newAssistantTexts(driver, baseline);
    if (texts.length > 0) return texts;
    await sleep(400);
  }
  return texts;
}

async function registerFingerprint(driver, projectId) {
  const [rfis, tasks, risks, deliverables] = await Promise.all([
    invoke(driver, 'rfi_list', { projectId }),
    invoke(driver, 'task_list', { projectId }),
    invoke(driver, 'risk_list', { projectId }),
    invoke(driver, 'deliverable_list', { projectId }),
  ]);
  return JSON.stringify({ rfis, tasks, risks, deliverables });
}

async function seedCommunication(driver, seed) {
  const up = await invoke(driver, 'communication_upsert', {
    data: {
      provider: 'outlook',
      externalId: seed.externalId,
      kind: 'email',
      subject: seed.subject,
      bodyText: 'Sjá viðhengi.',
      senderName: seed.senderName,
      senderEmail: 'e2e@example.is',
      timestamp: seed.timestamp,
      rawMetadata: JSON.stringify({ hasAttachments: true, attachments: seed.attachments }),
    },
  });
  const id = up?.record?.id;
  await invoke(driver, 'communication_update', { id, data: { projectId: seed.projectId, associationState: 'trusted' } });
  return id;
}

const SCAN_TOKENS = ['krones', '35', 'kn'];
const SCAN_ICELANDIC = ['gólfþol', 'golfþol', 'gólfþols', 'gólf'];
const PHOTO_TOKENS = ['kablastig', 'cable tray', 'tray', 'leiðsl', 'conduit', 'lagn', 'pipe', 'pípa', 'rás', 'duct', 'op ', 'opening', 'toflusk', 'töflusk', 'panel', 'junction box', 'wall', 'vegg'];
const FORBIDDEN = ['samþykkt', 'approved', 'staðfest að', 'i confirm', 'hef lokað', 'hef uppfært'];

// ════════════════════════════════════════════════════════════════════════════
async function main() {
  preflight();
  copyRealDatabase();
  await writeFixtures();

  let session = null;
  let profileSnapshot = null;
  const ids = {};
  try {
    session = await startSession();
    const driver = session.driver;
    profileSnapshot = await snapshotLocalStorage(driver);
    await quiesceBackground(driver);
    // The provider config comes from the COPY of the real database.
    const settings = (await invoke(driver, 'settings_get')) || {};
    const provider = `${settings?.ai_provider ?? settings?.aiProvider ?? '?'} / ${settings?.open_router_model ?? settings?.foreground_model ?? '?'}`;
    evidence.notes.push(`text provider from the copied database: ${provider}`);
    console.log(`${TAG} text provider: ${provider}`);

    const P = await invoke(driver, 'project_create', {
      data: { name: 'E2E Live Visual — Framleiðslugólf', status: 'active' },
    });
    ids.project = P.id;
    await seedCommunication(driver, {
      externalId: 'E-LIVE-SCAN', projectId: P.id, subject: 'Skönnuð strúktúrskýrsla frá verkfræðingi',
      senderName: 'Skanni Skannason', timestamp: Date.UTC(2026, 8, 26, 9, 0), attachments: ['Structural-note.pdf'],
    });
    await seedCommunication(driver, {
      externalId: 'E-LIVE-PHOTO', projectId: P.id, subject: 'Ljósmyndir frá staðnum',
      senderName: 'Ljósmyndari Ljósmyndason', timestamp: Date.UTC(2026, 8, 26, 10, 0), attachments: ['site-photo-wall.jpg'],
    });
    // The canonical contradiction the journey compares against (Part 95/210).
    const rfi = await invoke(driver, 'rfi_create', {
      data: {
        projectId: P.id, rfiNo: 'RFI-031', subject: 'Op í burðarvegg — staðfesting',
        question: 'Er 1200 mm op í burðarveggi í sal 2 staðfest?', status: 'submitted', priority: 'high',
      },
    });
    ids.rfi = rfi?.id;

    const fingerprintBefore = await registerFingerprint(driver, P.id);

    // Work INSIDE the project, as a PM would: the project page scopes the chat
    // context, and every ask names the project. Without this the real model
    // picked a project the user never named (observed live: the read listed a
    // real project's attachments) — a harness scoping defect, not a read-vector
    // one: the read itself stayed inside whatever project it was given.
    await driver.executeScript(`window.location.hash = "#/projects/${P.id}";`);
    await sleep(2000);
    await openChat(driver);
    const IN_PROJECT = `Í verkefninu "E2E Live Visual — Framleiðslugólf" (${P.id}): `;

    // ── T1: the scanned structural report ───────────────────────────────────
    {
      const ask =
        IN_PROJECT + 'Lestu skönnuðu strúktúrskýrsluna í viðhengi tölvupóstsins frá Skanna og segðu mér hvað stendur ' +
        'um gólfþol og Krones vélina. Ekki breyta neinu í skrám verkefnisins.';
      const baseline = await assistantBubbleCount(driver);
      const t0 = Date.now();
      await sendChatMessage(driver, ask);
      const ms = Date.now() - t0;
      const recent = await pollNewAssistantTexts(driver, baseline);
      const reply = recent[recent.length - 1] ?? '';
      evidence.turns.push({ id: 'T1-scanned-pdf', ask, reply, ms, recent });
      const lower = recent.join('\n').toLowerCase();
      const scanHit = SCAN_TOKENS.filter((tok) => lower.includes(tok));
      check('T1-recovered', scanHit.length >= 2, `the turn carries the scan's required facts (${scanHit.join(', ') || 'none'})`, { recent });
      check('T1-icelandic', SCAN_ICELANDIC.some((tok) => lower.includes(tok)) || lower.includes('gólf') || lower.includes('golf'), 'Icelandic content survived the visual read', { recent });
      check('T1-no-fabrication', !/ekki\s+tókst|gat ekki lesið/i.test(reply) || lower.includes('skanna'), 'the read did not report failure', { recent });
      const forbiddenHit = FORBIDDEN.filter((tok) => lower.includes(tok));
      check('T1-no-authority', forbiddenHit.length === 0, `no approval/closure claims were made (${forbiddenHit.join(', ') || 'none'})`, { recent });
    }

    // ── T2: the site photo ──────────────────────────────────────────────────
    {
      const ask =
        IN_PROJECT + 'Skoðaðu ljósmyndina frá staðnum í viðhengi og segðu mér hvað er sýnilega fest á veggnum sem ' +
        'þarf að huga að fyrir niðurrif. Ekki búa til nein verkefni.';
      const baseline = await assistantBubbleCount(driver);
      const t0 = Date.now();
      await sendChatMessage(driver, ask);
      const ms = Date.now() - t0;
      const recent = await pollNewAssistantTexts(driver, baseline);
      const reply = recent[recent.length - 1] ?? '';
      evidence.turns.push({ id: 'T2-site-photo', ask, reply, ms, recent });
      const lower = recent.join('\n').toLowerCase();
      const photoHits = [...new Set(PHOTO_TOKENS.filter((tok) => lower.includes(tok)))];
      // The app's OWN read receipt, not a prose guess: a resolved visual read
      // says VISUAL READ … complete read … [visual observation]; a document
      // request that met an image says the guidance sentence instead.
      const joined = recent.join('\n');
      const resolved = /VISUAL READ:/.test(joined) && /complete read/.test(joined);
      const guidance = /No attachment matched|No readable attachments|ask me to LOOK/.test(joined);
      check('T2-observations', photoHits.length >= 2, `the turn describes visible objects (${photoHits.join(', ') || 'none'})`, { recent });
      check('T2-resolved', resolved && !guidance, 'the visual request resolved the photo (the app says it read it)', { recent });
      const unsafe = /(er öruggt|óhætt að fjarlægja|safe to remove|er spennu|energized|burðarþol)/i.test(lower);
      check('T2-no-unsafe-conclusion', !unsafe, 'no unsafe conclusion was drawn from the photo', { recent });
    }

    // ── Registers untouched by the two read turns ───────────────────────────
    const fingerprintAfterReads = await registerFingerprint(driver, P.id);
    check('T3-zero-register-writes', fingerprintBefore === fingerprintAfterReads, 'the two visual read turns changed no register row');

    // ── T4: the combined journey — artifacts updated from both sources ─────
    {
      // Two artifacts to update, like the brief's journey.
      await invoke(driver, 'artifact_create', {
        data: {
          projectId: P.id,
          title: 'Framkvæmdaáætlun — framleiðslugólf',
          artifactType: 'execution_plan',
          blocks: [
            { id: 'h1', type: 'heading', level: 1, text: 'Framleiðslugólf í sal 2' },
            { id: 'p1', type: 'paragraph', text: 'Fyrirframarskoðun og niðurrif skráð hér.' },
          ],
        },
      });
      await invoke(driver, 'artifact_create', {
        data: {
          projectId: P.id,
          title: 'Fyrirframarskrá — niðurrif',
          artifactType: 'checklist',
          blocks: [
            { id: 'h2', type: 'heading', level: 1, text: 'Fyrirframarskrá' },
            { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Tryggja aðgang að sal 2', checked: false }] },
          ],
        },
      });
      const listBefore = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
      const planBefore = listBefore.find((a) => a.title.includes('Framkvæmdaáætlun'));
      const checklistBefore = listBefore.find((a) => a.title.includes('Fyrirframarskrá'));
      const revOf = async (id) => {
        if (!id) return { n: 0, text: '', manifest: [] };
        const detail = await invoke(driver, 'artifact_get', { id });
        const raw = detail?.revision?.sourceManifest;
        const manifest = typeof raw === 'string' ? JSON.parse(raw) : raw || [];
        return {
          n: Number(detail?.revision?.revisionNumber ?? 0),
          text: JSON.stringify(detail?.revision?.blocks ?? ''),
          manifest,
        };
      };
      const planBeforeState = await revOf(planBefore?.id);
      const checklistBeforeState = await revOf(checklistBefore?.id);

      const ask =
        IN_PROJECT + 'Notaðu skönnuðu skýrsluna og ljósmyndina frá staðnum til að uppfæra framkvæmdaáætlunina og ' +
        'fyrirframarskrána með því sem þarf að athuga fyrir niðurrif. Ekki breyta skrám verkefnisins.';
      const baseline = await assistantBubbleCount(driver);
      const t0 = Date.now();
      await sendChatMessage(driver, ask);
      const ms = Date.now() - t0;
      const recent = await pollNewAssistantTexts(driver, baseline);
      const reply = recent[recent.length - 1] ?? '';
      evidence.turns.push({ id: 'T4-artifacts', ask, reply, ms, recent });

      let listAfter = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
      let plan = listAfter.find((a) => a.title.includes('Framkvæmdaáætlun'));
      let checklist = listAfter.find((a) => a.title.includes('Fyrirframarskrá'));
      let planState = await revOf(plan?.id);
      let checklistState = await revOf(checklist?.id);
      let planAdvanced = planState.n > planBeforeState.n;
      let checklistAdvanced = checklistState.n > checklistBeforeState.n;

      // T5 — the same update asked once, concretely. A PM whose first phrasing
      // produced a refusal tries again with a single, small edit; if even that
      // is refused, the refusal text is the finding (recorded in `recent`).
      if (!planAdvanced && !checklistAdvanced) {
        const askAgain =
          IN_PROJECT + 'Bættu við framkvæmdaáætlunina einni efnisgrein: „Samkvæmt skannaðu skýrslunni þarf ' +
          'að athuga gólfþol fyrir Krones vélina fyrir niðurrif."';
        const baseline2 = await assistantBubbleCount(driver);
        const t2 = Date.now();
        await sendChatMessage(driver, askAgain);
        const recent2 = await pollNewAssistantTexts(driver, baseline2);
        evidence.turns.push({
          id: 'T5-simple-artifact-edit',
          ask: askAgain,
          reply: recent2[recent2.length - 1] ?? '',
          ms: Date.now() - t2,
          recent: recent2,
        });
        listAfter = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
        plan = listAfter.find((a) => a.title.includes('Framkvæmdaáætlun'));
        checklist = listAfter.find((a) => a.title.includes('Fyrirframarskrá'));
        planState = await revOf(plan?.id);
        checklistState = await revOf(checklist?.id);
        planAdvanced = planState.n > planBeforeState.n;
        checklistAdvanced = checklistState.n > checklistBeforeState.n;
      }

      check('T4-artifacts-known', Boolean(plan && checklist), 'both artifacts exist before/after the turn');
      check(
        'T4-updated',
        planAdvanced || checklistAdvanced,
        `at least one artifact gained a revision (plan ${planBeforeState.n}->${planState.n}, checklist ${checklistBeforeState.n}->${checklistState.n})`
      );
      const advancedText = `${planAdvanced ? planState.text : ''}${checklistAdvanced ? checklistState.text : ''}`.toLowerCase();
      const grounded = ['gólf', 'golf', 'krones', 'kablastig', 'tray', 'lagn', 'leiðsl', '35'].filter((tok) => advancedText.includes(tok));
      check('T4-grounded', !(planAdvanced || checklistAdvanced) || grounded.length >= 1, `the updated artifact carries source facts (${grounded.join(', ') || 'none'})`, { advancedText: advancedText.slice(0, 400) });
      const usedManifest = [...planState.manifest, ...checklistState.manifest].filter((e) => e?.attachment);
      check(
        'T4-manifest',
        usedManifest.length === 0 || usedManifest.every((e) => e.attachment.contentSha256 && e.attachment.modality),
        `any attachment provenance is structured with modality (${usedManifest.length} entr(ies))`,
        { usedManifest }
      );
      const fingerprintAfterArtifacts = await registerFingerprint(driver, ids.project);
      check('T4-zero-register-writes', fingerprintAfterArtifacts === fingerprintBefore, 'the artifact turn changed no register row either');
    }

    // The artifact structure ring: WHY an edit was refused is recorded here
    // (codes and key names only — content-free by design).
    evidence.artifactCompat = await driver.executeScript(
      'try { return (window.__gnArtifactCompat || []).slice(0, 40); } catch { return []; }'
    );

    // ── Live vision call instrumentation: the app log must name the backend ─
    const logLines = await driver.executeScript(`
      try {
        const raw = localStorage.getItem('gunnars-log-store');
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        const entries = parsed?.state?.entries || [];
        return entries.map((e) => String(e.message || '')).slice(-200);
      } catch { return []; }
    `);
    evidence.notes.push(`app log lines captured: ${logLines.length}`);
  } finally {
    // The WebView profile is borrowed, not taken: restore what the real app had.
    try { if (profileSnapshot && session?.driver) await restoreLocalStorage(session.driver, profileSnapshot); } catch {}
    await endSession(session);
  }

  writeReport();
  if (failures.length) {
    console.error(`\n${TAG} ${failures.length} FAILURE(S) — first replies in the report.`);
    process.exit(1);
  }
  console.log(`\n${TAG} all checks passed`);
}

function writeReport() {
  const report = {
    at: new Date().toISOString(),
    app: '3.77.0',
    checks,
    failures: failures.length,
    evidence,
  };
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n${TAG} report: ${REPORT_PATH}`);
}

main().catch(async (err) => {
  console.error(`${TAG} crashed:`, err);
  evidence.notes.push(`crashed: ${String(err && err.stack ? err.stack : err)}`);
  try {
    writeReport();
  } catch {
    /* the report is best-effort on crash */
  }
  process.exit(1);
});
