/**
 * ONE ATLAS â€” native acceptance for RECORDED DECISIONS in the existing weekly
 * status report and the durable weekly-report artifact (2026-11-06, Part B).
 *
 * It seeds ONE synthetic project with a recorded decision note, an ordinary
 * note, a proposal-shaped note, an open risk, an open task, a completed task and
 * an RFI awaiting a response, plus a decoy project holding its own decision
 * note. It then drives the REAL built app:
 *
 *   1. fresh chat briefing (durable records, zero model calls)
 *   2. the REAL Status Update dialog -> Generate -> the app reads the decision
 *      note and the fixture model is shown it; the dialog's own Recorded
 *      Decisions section names it
 *   3. a process restart -> regenerate -> the same decision, same scope
 *   4. a weekly-report ARTIFACT created through chat -> its revision exists and
 *      its source manifest cites the decision note
 *   5. restart -> re-open the artifact and the decision is still retrievable
 *
 * The model is the deterministic fake server; every request is recorded and the
 * harness asserts no OTHER provider was contacted. Nothing touches production.
 *
 * Run: node .e2e-tauri/one-atlas-weekly-decision-report.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';
import { resolveConsentThroughUi, waitForConsentBar } from './lib/cloud-consent.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_weekly_report_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-06-unified-project-reporting');
const DAY = 86_400_000;
const NOW = Date.now();
const FAKE_PORT = 19500 + (process.pid % 400);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const PROJECT_NAME = 'Synthetic Weekly Project';
const DECOY_NAME = 'Synthetic Weekly Decoy';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedDb: DB_PATH,
  fakeModelBase: FAKE_BASE,
  checks: results,
  requests: [],
  seeded: null,
};

let session = null;
let fakeServer = null;

function check(step, condition, message) {
  results.push({ step, ok: !!condition, message: String(message ?? '') });
  if (condition) console.log(`[weekly-report]   PASS ${step}: ${message}`);
  else console.error(`[weekly-report]   FAIL ${step}: ${message}`);
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`[weekly-report] Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function waitFor(predicate, timeoutMs, label, pollMs = 300) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (await predicate()) return true;
    } catch {
      /* retry */
    }
    await sleep(pollMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms: ${label}`);
}

async function fakeReady() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`${FAKE_BASE}/__test__/requests`);
      if (res.ok) return;
    } catch {
      /* not ready */
    }
    await sleep(100);
  }
  throw new Error('fake model server did not start');
}

async function fakeRequests() {
  return (await (await fetch(`${FAKE_BASE}/__test__/requests`)).json()).requests ?? [];
}
async function fakeReset() {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeQueue(...responses) {
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}

const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

async function openSession(label) {
  const opened = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: ROOT,
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
      GNN_LLAMA_BASE_URL: FAKE_BASE,
    },
    label,
    mountTimeoutMs: 90000,
  });
  await waitFor(
    async () =>
      await opened.driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app UI did not mount'
  );
  return opened;
}

async function useLocalFake(driver) {
  const settings = {
    aiProvider: 'ollama',
    autonomousAgentEnabled: false,
    inboxWatchEnabled: false,
    calendarWatchEnabled: false,
  };
  await invoke(driver, 'settings_update', { data: settings });
  await driver.executeScript(`
    const key = 'gunnars-ai-settings';
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 35 };
    Object.assign(parsed.state, ${JSON.stringify(settings)});
    localStorage.setItem(key, JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app did not remount after switching to the isolated local model'
  );
}

/**
 * The artifact path is grounded by `buildArtifactContext` only on a cloud turn
 * (`wantsGrounding = useCloud`, deliberately: the local 4B is not an authoring
 * model). The weekly-status dialog is exercised on the LOCAL fixture above so
 * no consent prompt is involved; this stage switches the SAME isolated app to a
 * deterministic OpenAI-compatible fixture and answers the REAL consent prompt.
 */
async function useCloudFake(driver) {
  const provider = {
    aiProvider: 'openrouter',
    cloudProvider: 'openai-compatible',
    autonomousAgentEnabled: false,
    inboxWatchEnabled: false,
    calendarWatchEnabled: false,
  };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 35 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app did not remount after switching to the cloud fixture'
  );
}

const CLOUD_EXPECTED = {
  provider: 'openai-compatible',
  model: 'fake-deterministic-model',
  endpoint: `${FAKE_BASE}/v1`,
  forbidFallbacks: true,
};

/** A cloud chat turn: answer the REAL consent prompt, then wait for the turn. */
async function runCloudTurn(driver, text) {
  const before = (await fakeRequests()).length;
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'the cloud turn did not start' });
  const bar = await waitForConsentBar(driver, 25000);
  let consent = null;
  if (bar) {
    consent = await resolveConsentThroughUi(driver, {
      expected: CLOUD_EXPECTED,
      decision: 'conversation',
      // The shared helper proves the dispatch count does not move while the
      // prompt is open: approval must precede the provider request.
      countDispatches: async () => (await fakeRequests()).length,
    });
  }
  await waitFor(
    async () => (await ta.getAttribute('disabled')) === null,
    180000,
    'the cloud turn did not finish'
  );
  await sleep(1200);
  const after = await fakeRequests();
  return {
    newRequests: after.slice(before),
    consentAnswered: !!bar,
    preApprovalDispatchCount: consent?.preApprovalDispatchCount ?? null,
    requestCountBeforeTurn: before,
  };
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const area of areas) {
    const inArtifact = await driver.executeScript(
      "return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');",
      area
    );
    if (!inArtifact) return area;
  }
  throw new Error('no chat textarea');
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click();', btn);
    await sleep(700);
  }
}

async function runTurn(driver, text) {
  const before = (await fakeRequests()).length;
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'the turn did not start' });
  await waitFor(
    async () => (await ta.getAttribute('disabled')) === null,
    180000,
    'the turn did not finish'
  );
  await sleep(1200);
  const after = await fakeRequests();
  return { newRequests: after.slice(before) };
}

async function gotoProject(driver, projectId) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await waitFor(
    async () =>
      await driver.executeScript(
        `return !!document.querySelector('h1') && document.querySelector('h1').innerText.includes(${JSON.stringify(
          PROJECT_NAME
        )});`
      ),
    30000,
    'the project page did not render'
  );
  await sleep(600);
}

async function openWeeklyDialog(driver) {
  const trigger = await driver.wait(
    until.elementLocated(
      By.xpath("//button[normalize-space(.)='Status Update' or normalize-space(.)='Stöðuuppfærsla']")
    ),
    20000,
    'the Status Update button was not found'
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', trigger);
  await waitFor(
    async () =>
      await driver.executeScript(`
        const dialogs = [...document.querySelectorAll('[role="dialog"]')];
        return dialogs.some((d) => /Weekly Status Report|Vikuleg stöðuskýrsla/.test(d.innerText));
      `),
    15000,
    'the weekly status dialog did not open'
  );
}

const REPORT_MARKDOWN = [
  '## Summary',
  'A synthetic weekly status report.',
  '## Progress This Week',
  '- Work moved.',
  '## In Progress',
  '- Design under way.',
  '## Decisions Needed',
  'No decisions pending.',
  '## Coming Next',
  '- Publish the package.',
].join('\n');

async function generateWeekly(driver) {
  await fakeReset();
  await fakeQueue(REPORT_MARKDOWN);
  let generate;
  try {
    generate = await driver.wait(
      until.elementLocated(
        By.xpath(
          "//button[contains(normalize-space(.), 'Generate Status Report') or contains(normalize-space(.), 'Útbúa stöðuskýrslu')]"
        )
      ),
      20000,
      'the Generate Status Report button was not found'
    );
  } catch (error) {
    const diag = await driver.executeScript(`
      const dialogs = [...document.querySelectorAll('[role="dialog"]')];
      const buttons = [...document.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean);
      return JSON.stringify({ dialogs: dialogs.map((d) => d.innerText.slice(0, 500)), buttons: buttons.slice(-40) });
    `);
    throw new Error(`${error.message} :: ${diag}`);
  }
  await driver.executeScript('arguments[0].click();', generate);
  await waitFor(
    async () =>
      await driver.executeScript(`
        const d = document.querySelector('[role="dialog"]');
        if (!d) return false;
        return /Recorded Decisions|Skráðar ákvarðanir/.test(d.innerText);
      `),
    90000,
    'the report did not render its Recorded Decisions section'
  );
  await sleep(500);
  return driver.executeScript(`
    const d = document.querySelector('[role="dialog"]');
    return d ? d.innerText : '';`);
}

async function closeDialog(driver) {
  await driver.actions().sendKeys(Key.ESCAPE).perform();
  await sleep(500);
}

async function seedProject(driver, name) {
  const project = await invoke(driver, 'project_create', { data: { name, status: 'active' } });
  if (!project?.id) throw new Error(`project "${name}" was not created`);

  const openTask = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${name} — open structural design`,
      status: 'in-progress',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 3 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${name} — completed foundation`,
      status: 'done',
      assignee: 'Björn Sveinsson',
      dueDate: NOW - 2 * DAY,
    },
  });
  await invoke(driver, 'risk_create', {
    data: {
      projectId: project.id,
      title: `${name} — burðarvirki áhætta`,
      status: 'open',
      likelihood: 4,
      impact: 4,
      owner: 'Gunnar Einarsson',
      description: 'Burðarvirki þarf sannreyningu fyrir opnu gólfi.',
    },
  });
  await invoke(driver, 'rfi_create', {
    data: {
      projectId: project.id,
      rfiNo: 'RFI-031',
      subject: `${name} — staðfesting burðarvirkis`,
      status: 'submitted',
      priority: 'high',
      responseDue: NOW + 5 * DAY,
    },
  });

  const decision = await invoke(driver, 'note_create', {
    data: {
      projectId: project.id,
      title: `Ákvörðun: BREEAM Excellent — ${name}`,
      content: `Notast verður við BREEAM Excellent fyrir ${name}. Ákvarðanataka: Anna Jónsdóttir, 2026-11-01.`,
    },
  });
  const ordinary = await invoke(driver, 'note_create', {
    data: {
      projectId: project.id,
      title: `${name} — fundargerð 12. ágúst`,
      content: 'Almenn fundarnóta. Hún er ekki ákvörðun og á ekki að birtast sem slík.',
    },
  });
  const proposal = await invoke(driver, 'note_create', {
    data: {
      projectId: project.id,
      title: `Tillaga: ný gangbraut — ${name}`,
      content: 'Tillaga sem hefur ekki verið samþykkt.',
    },
  });
  if (!decision?.id || !ordinary?.id || !proposal?.id) {
    throw new Error(`notes for "${name}" were not created`);
  }
  return {
    project,
    openTaskId: openTask?.id ?? null,
    decisionNoteId: decision.id,
    ordinaryNoteId: ordinary.id,
    proposalNoteId: proposal.id,
  };
}

async function snapshotCounts(driver, projectId) {
  const count = async (cmd, args = {}) => {
    const rows = await invoke(driver, cmd, args).catch(() => null);
    return Array.isArray(rows) ? rows.length : null;
  };
  return {
    projects: await count('project_list'),
    tasks: await count('task_list', { projectId }),
    risks: await count('risk_list', { projectId }),
    rfis: await count('rfi_list', { projectId }),
    notes: await count('note_list', { projectId }),
    artifacts: await count('artifact_list', { projectId }),
  };
}

function bodyText(request) {
  try {
    return JSON.stringify(request?.body ?? {});
  } catch {
    return '';
  }
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  report.productionBefore = productionBefore;

  fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  await fakeReady();

  let fatal = null;
  try {
    session = await openSession('weekly-decision-1');
    let driver = session.driver;
    await useLocalFake(driver);
    await openAtlas(driver);

    const main = await seedProject(driver, PROJECT_NAME);
    const decoy = await seedProject(driver, DECOY_NAME);
    report.seeded = {
      project: main.project.id,
      decoy: decoy.project.id,
      decisionNoteId: main.decisionNoteId,
      ordinaryNoteId: main.ordinaryNoteId,
      proposalNoteId: main.proposalNoteId,
    };
    check('two synthetic projects seeded', !!main.project.id && !!decoy.project.id);
    const countsBefore = await snapshotCounts(driver, main.project.id);

    // ── 1. Fresh chat briefing from durable records ───────────────────────
    const briefText =
      'Give me a complete briefing on Synthetic Weekly Project: key decisions, unresolved items, risks and next actions.';
    const brief = await runTurn(driver, briefText);
    report.requests.push({ stage: 'briefing', requests: brief.newRequests });
    const briefAnswer = await driver.executeScript(
      "const n=[...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')]; return n.length?n[n.length-1].innerText:'';"
    );
    check(
      'fresh briefing: decision note and its id',
      briefAnswer.includes('RECORDED DECISIONS — PROJECT NOTES') &&
        briefAnswer.includes('Ákvörðun: BREEAM Excellent — Synthetic Weekly Project') &&
        briefAnswer.includes(`[id:${main.decisionNoteId}]`),
      briefAnswer.slice(0, 240)
    );
    check(
      'fresh briefing: ordinary/proposal notes are not presented as decisions',
      !briefAnswer.includes('Almenn fundarnóta') && !briefAnswer.includes('Tillaga: ný gangbraut'),
      briefAnswer.slice(0, 240)
    );
    check(
      'fresh briefing: zero provider/model requests',
      brief.newRequests.length === 0,
      JSON.stringify(brief.newRequests.map((r) => r.path))
    );

    // ── 2. The REAL weekly status dialog ──────────────────────────────────
    await gotoProject(driver, main.project.id);
    await openWeeklyDialog(driver);
    const weeklyText = await generateWeekly(driver);
    const weeklyRequests = await fakeRequests();
    report.requests.push({ stage: 'weekly-status', requests: weeklyRequests });
    const weeklyPrompt = weeklyRequests
      .map((r) => bodyText(r))
      .find((text) => text.includes('RECORDED DECISIONS')) ?? '';

    check(
      'weekly report: the model was shown the recorded decision (id + text)',
      weeklyPrompt.includes('RECORDED DECISIONS') &&
        weeklyPrompt.includes('Ákvörðun: BREEAM Excellent — Synthetic Weekly Project') &&
        weeklyPrompt.includes('Anna Jónsdóttir') &&
        weeklyPrompt.includes('NOT formal approvals'),
      weeklyPrompt.slice(0, 300)
    );
    check(
      'weekly report: the model was shown open work and risks',
      weeklyPrompt.includes('open structural design') &&
        weeklyPrompt.includes('burðarvirki áhætta') &&
        weeklyPrompt.includes('staðfesting burðarvirkis'),
      weeklyPrompt.slice(0, 300)
    );
    check(
      'weekly report: another project and ordinary/proposal notes never reached the model',
      !weeklyPrompt.includes(DECOY_NAME) &&
        !weeklyPrompt.includes('Almenn fundarnóta') &&
        !weeklyPrompt.includes('Tillaga: ný gangbraut')
    );
    check(
      'weekly report: the dialog renders the app-owned Recorded Decisions section',
      /Recorded Decisions/.test(weeklyText) &&
        weeklyText.includes('Ákvörðun: BREEAM Excellent — Synthetic Weekly Project') &&
        weeklyText.includes('not formal approvals'),
      weeklyText.slice(0, 300)
    );
    check(
      'weekly report: ordinary and proposal notes are absent from the rendered decisions',
      !weeklyText.includes('Almenn fundarnóta') && !weeklyText.includes('Tillaga: ný gangbraut')
    );
    check(
      'weekly report: the model report itself rendered (a real report, not only a read)',
      /Summary/.test(weeklyText) && /Coming Next/.test(weeklyText)
    );
    await closeDialog(driver);
    const countsAfterWeekly = await snapshotCounts(driver, main.project.id);
    check(
      'weekly report: no register or note write',
      JSON.stringify(countsBefore) === JSON.stringify(countsAfterWeekly),
      JSON.stringify({ before: countsBefore, after: countsAfterWeekly })
    );

    // ── 3. Restart, re-open, regenerate ───────────────────────────────────
    await session.stop();
    session = null;
    await sleep(1500);
    session = await openSession('weekly-decision-2');
    driver = session.driver;
    await gotoProject(driver, main.project.id);
    await openWeeklyDialog(driver);
    const weeklyText2 = await generateWeekly(driver);
    check(
      'after restart: the same recorded decision is still the report evidence',
      weeklyText2.includes('Ákvörðun: BREEAM Excellent — Synthetic Weekly Project') &&
        /Recorded Decisions/.test(weeklyText2),
      weeklyText2.slice(0, 240)
    );
    await closeDialog(driver);

    // ── 4. A durable weekly-report ARTIFACT through chat ──────────────────
    // The artifact is grounded only on a cloud turn, so this stage switches the
    // same isolated app to the deterministic cloud fixture and answers the REAL
    // consent prompt through the REAL button.
    await useCloudFake(driver);
    await gotoProject(driver, main.project.id);
    await openAtlas(driver);
    const weeklyBlocks = [
      { id: 'h1', type: 'heading', level: 1, text: 'Vikuskýrsla' },
      {
        id: 'p1',
        type: 'paragraph',
        text: 'Ákvörðun: BREEAM Excellent — Synthetic Weekly Project. Notast verður við BREEAM Excellent.',
      },
      { id: 'p2', type: 'paragraph', text: 'Opin áhætta: burðarvirki áhætta.' },
    ];
    await fakeReset();
    await fakeQueue(
      action('create_artifact', {
        projectId: main.project.id,
        title: 'Vikuskýrsla — Synthetic Weekly Project',
        artifactType: 'weekly_report',
        blocks: weeklyBlocks,
      }),
      'Búið.'
    );
    const createTurn = await runCloudTurn(driver, `Búðu til vikuskýrslu fyrir ${PROJECT_NAME}`);
    const createRequests = await fakeRequests();
    report.requests.push({ stage: 'artifact-create', requests: createRequests });
    check(
      'artifact: the cloud turn answered the real consent prompt before dispatch',
      createTurn.consentAnswered === true &&
        createTurn.preApprovalDispatchCount === createTurn.requestCountBeforeTurn,
      `consentAnswered=${createTurn.consentAnswered} promptCount=${createTurn.preApprovalDispatchCount} before=${createTurn.requestCountBeforeTurn}`
    );
    const createPrompt =
      createRequests.map((r) => bodyText(r)).find((text) => text.includes(main.decisionNoteId)) ?? '';
    check(
      'artifact: the model was shown the decision note as evidence',
      createPrompt.includes(main.decisionNoteId) && createPrompt.includes('BREEAM Excellent'),
      createPrompt.slice(0, 240)
    );

    const artifacts = (await invoke(driver, 'artifact_list', { projectId: main.project.id })) ?? [];
    const weekly = artifacts.find((a) => a.artifactType === 'weekly_report');
    check('artifact: exactly one weekly_report artifact exists', !!weekly, JSON.stringify(artifacts.map((a) => a.artifactType)));
    check('artifact: no duplicate artifact was created for the turn', artifacts.length === 1, `count=${artifacts.length}`);

    let detail = null;
    if (weekly) {
      detail = await invoke(driver, 'artifact_get', { id: weekly.id });
      const manifest = detail?.revision?.sourceManifest ?? [];
      check(
        'artifact: its revision cites the decision note with the note id',
        Array.isArray(manifest) &&
          manifest.some((m) => m.sourceType === 'note' && m.sourceId === main.decisionNoteId),
        JSON.stringify(manifest.filter((m) => m.sourceType === 'note'))
      );
      const blocksJson = JSON.stringify(detail?.revision?.blocks ?? []);
      check(
        'artifact: the report body carries the recorded decision',
        blocksJson.includes('BREEAM Excellent'),
        blocksJson.slice(0, 240)
      );
    }

    // ── 5. Restart -> re-open the report and the decision ─────────────────
    await session.stop();
    session = null;
    await sleep(1500);
    session = await openSession('weekly-decision-3');
    driver = session.driver;
    if (weekly) {
      const reopened = await invoke(driver, 'artifact_get', { id: weekly.id });
      const manifest = reopened?.revision?.sourceManifest ?? [];
      check(
        'after restart: the artifact and its decision provenance persist',
        JSON.stringify(reopened?.revision?.blocks ?? []).includes('BREEAM Excellent') &&
          manifest.some((m) => m.sourceType === 'note' && m.sourceId === main.decisionNoteId),
        JSON.stringify(manifest.filter((m) => m.sourceType === 'note'))
      );
      const notes = await invoke(driver, 'note_list', { projectId: main.project.id });
      check(
        'after restart: the source decision note is still retrievable by id',
        Array.isArray(notes) && notes.some((n) => n.id === main.decisionNoteId),
        `${Array.isArray(notes) ? notes.length : 'null'} note(s)`
      );
    }

    const countsFinal = await snapshotCounts(driver, main.project.id);
    check(
      'final: no task/risk/RFI/note write beyond seeding',
      countsFinal.tasks === countsBefore.tasks &&
        countsFinal.risks === countsBefore.risks &&
        countsFinal.rfis === countsBefore.rfis &&
        countsFinal.notes === countsBefore.notes,
      JSON.stringify({ before: countsBefore, after: countsFinal })
    );

    const productionAfter = collectProductionSnapshot();
    report.productionAfter = productionAfter;
    check(
      'production data root and profile untouched',
      !compareProductionSnapshot(productionBefore, productionAfter).changed,
      JSON.stringify(compareProductionSnapshot(productionBefore, productionAfter))
    );
  } catch (error) {
    fatal = error;
    console.error(`[weekly-report] FATAL: ${error?.stack ?? error}`);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    try {
      if (fakeServer) fakeServer.kill();
    } catch {
      /* best effort */
    }
    await sleep(1200);
    try {
      const db = new DatabaseSync(DB_PATH, { readOnly: true });
      const count = (table) => {
        try {
          return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
        } catch {
          return null;
        }
      };
      report.db = {
        projects: count('projects'),
        tasks: count('tasks'),
        risks: count('project_risks'),
        rfis: count('rfis'),
        notes: count('notes'),
        artifacts: count('artifacts'),
        revisions: count('artifact_revisions'),
        publications: count('artifact_publications'),
      };
      db.close();
    } catch (error) {
      report.dbError = String(error);
    }
  }

  report.finishedAt = new Date().toISOString();
  report.fatal = fatal ? String(fatal) : null;
  report.failures = results.filter((r) => !r.ok);
  report.verdict = fatal || report.failures.length > 0 ? 'FAIL' : 'PASS';
  writeFileSync(join(EVIDENCE_DIR, 'weekly-report-report.json'), JSON.stringify(report, null, 2));
  console.log(
    `\n[weekly-report] ${report.verdict} — ${results.filter((r) => r.ok).length}/${results.length} checks`
  );
  if (report.verdict !== 'PASS') process.exit(1);
}

await main();
