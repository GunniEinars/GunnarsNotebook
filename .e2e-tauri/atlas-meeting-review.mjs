/**
 * P-11 native acceptance — the Meetings-to-proposal review through the REAL app.
 *
 * The unit suites drive injected seams. Only this harness proves the vertical
 * slice: a saved linked meeting → the real Meetings tab → the real P-11 review
 * dialog → cloud consent → the fake provider (localhost) → P-10 extraction →
 * P-8a persisted proposals → P-12 reconciliation → P-9 approval through the ONE
 * executor and the real SQLite `task:create` → an authoritative receipt → a
 * process restart with the same review state.
 *
 * Isolation: `GUNNARS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER` point inside one
 * throwaway root. No production database, settings or WebView2 profile is used.
 * The only provider is a deterministic localhost stand-in.
 *
 * Run: node .e2e-tauri/atlas-meeting-review.mjs
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';

const { By, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[meeting-review]';
const MSEDGEDRIVER =
  process.env.GNN_MSEDGEDRIVER || join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const RUN_ROOT = join(os.tmpdir(), `gn_meeting_review_${process.pid}`);
const WEBVIEW2_PROFILE = join(RUN_ROOT, 'webview2');
const DB_ROOT = join(RUN_ROOT, 'data');
const EVIDENCE_PATH =
  process.env.GNN_P11_EVIDENCE || join(os.tmpdir(), 'kilo', 'p11-native-evidence.json');
const FAKE_MODEL_PORT = 18087;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(
      /(\d+)\.\d+\.\d+\.\d+/,
    )?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir)
          .map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1])
          .filter(Boolean)
          .sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`${TAG} msedgedriver ${driverVer} vs WebView2 runtime ${runtimeVer} — major mismatch.`);
      process.exit(2);
    }
  } catch (err) {
    console.warn(`${TAG} could not verify driver/runtime versions: ${err.message}`);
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
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeQueue(...responses) {
  const r = await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
  if (!r.ok) throw new Error(`could not queue a fake response (${r.status})`);
}
async function fakeRequests() {
  const r = await fetch(`${FAKE_MODEL_BASE}/__test__/requests`);
  if (!r.ok) return [];
  return (await r.json()).requests || [];
}
function extractionRequests(requests) {
  return requests.filter((row) => {
    const messages = row?.body?.messages;
    if (!Array.isArray(messages)) return false;
    return messages.some((m) => typeof m?.content === 'string' && m.content.includes('CANDIDATES'));
  });
}

function minutesData(title, date, items) {
  return {
    subtype: 'meeting_minutes',
    language: 'en',
    meetingTitle: title,
    date,
    meetingNo: '003',
    attendees: [
      { id: 'a-0', name: 'Jón Jónsson', company: '', email: '', phone: '', present: true },
    ],
    items,
    files: [],
  };
}

function item(id, itemNo, topic, content, actionBy = '', dateRequired = '') {
  return { id, itemNo, topic, content, actionBy, dateRequired, isNew: true };
}

const MAIN_ITEMS = [
  item('i-1', '1.1', 'Steypa', 'Jón Jónsson á að steypa í kjallara.', 'Jón Jónsson', '30.10.2026'),
  item('i-2', '1.2', 'Málning', 'Mála veggi fyrir næsta fund.'),
];
const STALE_ITEMS = [item('i-1', '1.1', 'Málning', 'Anna á að mála vegginn.', 'Anna')];
const DENY_ITEMS = [item('i-1', '1.1', 'Hurðir', 'Skipta þarf um hurðir.')];

function extractionReply(items) {
  return JSON.stringify({ proposals: items });
}

const MAIN_REPLY = extractionReply([
  {
    candidate: 1,
    quote: 'Jón Jónsson á að steypa í kjallara',
    title: 'Steypa kjallara',
    description: 'Jón Jónsson steypir í kjallara.',
    assignee: 'Jón Jónsson',
    datePhrase: '30.10.2026',
    certainty: 'confirmed',
  },
  {
    candidate: 2,
    quote: 'Mála veggi',
    title: 'Mála veggi',
    description: 'Mála þarf veggina fyrir næsta fund.',
    certainty: 'confirmed',
  },
]);

const STALE_REPLY = extractionReply([
  {
    candidate: 1,
    quote: 'Anna á að mála vegginn',
    title: 'Mála vegginn',
    description: 'Anna málar vegginn.',
    assignee: 'Anna',
    certainty: 'confirmed',
  },
]);

async function startSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: DB_ROOT,
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW2_PROFILE,
    },
    label,
    mountTimeoutMs: 90000,
  });
}

async function stopSession(session) {
  if (!session) return;
  const q = await session.stop();
  if (!q.ok) console.warn(`${TAG} session did not reach quiescence`, q.detail);
}

async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText;');
}

async function waitForText(driver, text, timeoutMs = 25000) {
  await driver.wait(async () => (await bodyText(driver)).includes(text), timeoutMs, `text "${text}" did not render`);
}

async function go(driver, hash, readyText) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyText) await waitForText(driver, readyText);
  await sleep(400);
}

async function setCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 31 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));`);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 60000, 'app did not remount after switching to the fake provider');
  const state = await driver.executeScript(
    "return (JSON.parse(localStorage.getItem('gunnars-ai-settings')||'{}').state)||{};",
  );
  if (state.aiProvider !== 'openrouter' || !state.customEndpointUrl) {
    throw new Error(`cloud switch did not take: ${JSON.stringify(state)}`);
  }
}

function meetingRowXpath(title) {
  return `//div[contains(@class,'group')][.//span[contains(., ${JSON.stringify(title)})]]`;
}

async function findMeetingRow(driver, title) {
  return driver.wait(until.elementLocated(By.xpath(meetingRowXpath(title))), 25000, `meeting row "${title}" did not render`);
}

async function clickMeetingFindTasks(driver, title) {
  const row = await findMeetingRow(driver, title);
  const btn = await row.findElement(By.xpath(".//button[contains(., 'Find tasks')]"));
  const shown = (await btn.getText()).trim();
  await driver.executeScript('arguments[0].click();', btn);
  return shown;
}

async function openReview(driver, title) {
  const shown = await clickMeetingFindTasks(driver, title);
  await driver.wait(until.elementLocated(By.css('[data-testid="meeting-task-review"]')), 20000, 'the review dialog did not open');
  return shown;
}

async function reviewState(driver) {
  const el = await driver.findElements(By.css('[data-testid="meeting-task-extraction-state"]'));
  return el.length ? await el[0].getAttribute('data-state') : null;
}

async function cards(driver) {
  return driver.findElements(By.css('[data-testid="meeting-proposal-card"]'));
}

async function cardByTitle(driver, title) {
  const all = await cards(driver);
  for (const card of all) {
    const t = await card.findElement(By.css('[data-testid="meeting-proposal-title"]')).catch(() => null);
    if (t && (await t.getText()).includes(title)) return card;
  }
  return null;
}

async function waitCardStatus(driver, title, status, timeoutMs = 45000) {
  await driver.wait(async () => {
    const card = await cardByTitle(driver, title);
    if (!card) return false;
    return (await card.getAttribute('data-status')) === status;
  }, timeoutMs, `proposal "${title}" did not reach ${status}`);
}

async function clickCardTestId(driver, title, testId) {
  const card = await cardByTitle(driver, title);
  if (!card) throw new Error(`proposal card "${title}" not found`);
  const btn = await card.findElement(By.css(`[data-testid="${testId}"]`));
  await driver.executeScript('arguments[0].click();', btn);
}

async function proposalPage(driver, meetingId) {
  return invoke(driver, 'atlas_meeting_proposal_list', {
    meetingId,
    status: null,
    limit: 100,
    offset: 0,
  });
}

async function tasks(driver, projectId) {
  return (await invoke(driver, 'task_list', { projectId })) || [];
}

async function openConsentAndAllow(driver) {
  await driver.wait(until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')), 30000, 'the cloud consent bar did not render');
  const trigger = await (await driver.findElement(By.css('[data-testid="cloud-consent-bar"]'))).getAttribute('data-cloud-consent-trigger');
  const allow = await driver.findElement(By.css('[data-testid="cloud-consent-allow-request"]'));
  await allow.click();
  return trigger;
}

async function main() {
  preflight();
  rmSync(RUN_ROOT, { recursive: true, force: true });
  mkdirSync(DB_ROOT, { recursive: true });
  mkdirSync(WEBVIEW2_PROFILE, { recursive: true });

  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  fake.stdout.on('data', (d) => process.stdout.write(`[fake] ${d}`));
  fake.stderr.on('data', (d) => process.stderr.write(`[fake] ${d}`));
  for (let i = 0; i < 50; i += 1) {
    try {
      const r = await fetch(`${FAKE_MODEL_BASE}/__test__/pending`);
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    await sleep(100);
  }

  let session = null;
  try {
    console.log(`${TAG} launching isolated app...`);
    session = await startSession('meeting-review-1');
    let driver = session.driver;
    await setCloudFake(driver);

    const project = await invoke(driver, 'project_create', {
      data: { name: 'E2E P-11 Project', status: 'active' },
    });
    check('project created', !!project?.id, project?.id);

    const mainMeeting = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'E2E P-11 Review',
        summary: 'P-11 native review',
        data: minutesData('E2E P-11 Review', '2026-10-20', MAIN_ITEMS),
      },
    });
    check('linked meeting saved', !!mainMeeting?.id && mainMeeting.projectId === project.id, mainMeeting?.id);

    const unlinked = await invoke(driver, 'meeting_minutes_create', {
      data: {
        title: 'E2E P-11 Unlinked',
        summary: 'standalone',
        data: minutesData('E2E P-11 Unlinked', '2026-10-21', [item('i-1', '1.1', 'Verk', 'Ekkert verk.')]),
      },
    });
    check('unlinked meeting saved', !!unlinked?.id && !unlinked.projectId, unlinked?.id);

    const denyProject = await invoke(driver, 'project_create', {
      data: { name: 'E2E P-11 Denied', status: 'active' },
    });
    const denyMeeting = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: denyProject.id,
        title: 'E2E P-11 Consent',
        summary: 'consent refusal',
        data: minutesData('E2E P-11 Consent', '2026-10-22', DENY_ITEMS),
      },
    });
    check('consent-refusal meeting saved', !!denyMeeting?.id, denyMeeting?.id);

    const staleProject = await invoke(driver, 'project_create', {
      data: { name: 'E2E P-11 Stale', status: 'active' },
    });
    const staleMeeting = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: staleProject.id,
        title: 'E2E P-11 Stale',
        summary: 'stale source',
        data: minutesData('E2E P-11 Stale', '2026-10-23', STALE_ITEMS),
      },
    });
    check('stale-source meeting saved', !!staleMeeting?.id, staleMeeting?.id);

    // ── 1. The linked meeting shows the control; the unlinked one cannot use it ──
    await go(driver, `#/projects/${project.id}`, 'E2E P-11 Project');
    const tab = await driver.wait(
      until.elementLocated(By.xpath("//button[@role='tab'][contains(., 'Meetings')]")),
      15000,
      'the Meetings tab did not render',
    );
    await tab.click();
    await waitForText(driver, 'E2E P-11 Review');
    const linkedRow = await findMeetingRow(driver, 'E2E P-11 Review');
    // Row actions are hover-revealed (the existing register/list pattern). Hover
    // the real row before asking whether the control is visible.
    await driver.actions().move({ origin: linkedRow }).perform();
    await sleep(350);
    const findTasks = await linkedRow.findElement(By.xpath(".//button[contains(., 'Find tasks')]"));
    const findTasksText = (await findTasks.getText()).trim();
    const findTasksEnabled = await findTasks.isEnabled();
    check(
      'linked meeting shows Find tasks',
      findTasksText === 'Find tasks' && findTasksEnabled,
      `text=${JSON.stringify(findTasksText)} enabled=${findTasksEnabled}`,
    );
    const unlinkedRow = await findMeetingRow(driver, 'E2E P-11 Unlinked');
    const unlinkedButton = await unlinkedRow.findElement(By.xpath(".//button[contains(., 'Find tasks')]"));
    check('unlinked meeting cannot start extraction', !(await unlinkedButton.isEnabled()));

    // ── 2. First extraction: consent first, then one provider request ─────────
    await fakeReset();
    await fakeQueue(MAIN_REPLY, MAIN_REPLY);
    const beforeConsent = extractionRequests(await fakeRequests()).length;
    check('no extraction provider request before consent', beforeConsent === 0, `requests=${beforeConsent}`);

    await openReview(driver, 'E2E P-11 Review');
    const trigger = await openConsentAndAllow(driver);
    check('consent request is the meeting-extraction trigger', trigger === 'meeting_extraction', trigger);

    await driver.wait(async () => (await cards(driver)).length >= 2, 60000, 'the two proposals did not render');
    await driver.wait(async () => ['candidates', 'partial'].includes(await reviewState(driver)), 20000, 'the review did not reach a completed state');

    const requests = await fakeRequests();
    const extraction = extractionRequests(requests);
    check('exactly one extraction provider request after consent', extraction.length === 1, `requests=${extraction.length}`);
    const userText = String(
      (extraction[0]?.body?.messages || []).filter((m) => m.role === 'user').map((m) => m.content).join('\n'),
    );
    check('P-10 received the saved meeting identity', userText.includes('Meeting: E2E P-11 Review'));
    check('P-10 received the saved project identity', userText.includes('Project: E2E P-11 Project'));
    check(
      'P-10 received the saved meeting item',
      /steypa/i.test(userText) && /kjallara/i.test(userText),
      userText.split('\n').filter((line) => /steypa|kjallara/i.test(line)).join(' | '),
    );

    const stored = await proposalPage(driver, mainMeeting.id);
    check('P-8a persisted exactly two proposals', stored.items.length === 2, `n=${stored.items.length}`);
    const mainProposals = stored.items;
    check(
      'the stored proposals carry the canonical source quote',
      mainProposals.some((p) => p.sourceQuote.includes('steypa í kjallara')) &&
        mainProposals.some((p) => p.sourceQuote.includes('mála veggi')),
      mainProposals.map((p) => p.sourceQuote).join(' | '),
    );
    const canonicalMainQuote = mainProposals.find((p) => p.sourceQuote.includes('steypa í kjallara'))?.sourceQuote || '';
    check(
      'the review shows the canonical quote and frozen fields',
      Boolean(canonicalMainQuote) &&
        (await bodyText(driver)).toLowerCase().includes(canonicalMainQuote) &&
        (await bodyText(driver)).includes('Jón Jónsson') &&
        (await bodyText(driver)).includes('30.10.2026'),
    );
    check('assumptions are distinguished from supported fields', (await bodyText(driver)).includes('What is not confirmed'));

    const tasksBefore = await tasks(driver, project.id);
    check('extraction created no task', tasksBefore.length === 0, `tasks=${tasksBefore.length}`);

    // ── 3. Approve ONE proposal through the real P-9 path ─────────────────────
    await clickCardTestId(driver, 'Steypa kjallara', 'meeting-proposal-approve');
    await waitCardStatus(driver, 'Steypa kjallara', 'applied');
    const tasksAfter = await tasks(driver, project.id);
    check('exactly one task was created', tasksAfter.length === 1, `tasks=${tasksAfter.length}`);
    const created = tasksAfter[0];
    const approvedProposal = (await proposalPage(driver, mainMeeting.id)).items.find((p) => p.resultId === created?.id);
    check('the task and the authoritative receipt agree', !!approvedProposal && approvedProposal.status === 'applied');
    check('the receipt names the created task', (await bodyText(driver)).includes('Task created'));
    check('the task belongs to the meeting project', created?.projectId === project.id);

    // ── 4. Reject the other proposal: no second task ──────────────────────────
    await clickCardTestId(driver, 'Mála veggi', 'meeting-proposal-reject');
    await waitCardStatus(driver, 'Mála veggi', 'denied');
    const tasksAfterReject = await tasks(driver, project.id);
    check('rejection creates no task', tasksAfterReject.length === 1, `tasks=${tasksAfterReject.length}`);

    // ── 5. Consent denial: no provider dispatch, truthful refusal ─────────────
    await go(driver, `#/projects/${denyProject.id}`, 'E2E P-11 Denied');
    await (await driver.wait(until.elementLocated(By.xpath("//button[@role='tab'][contains(., 'Meetings')]")), 15000)).click();
    await waitForText(driver, 'E2E P-11 Consent');
    await fakeReset();
    const requestsBeforeDeny = extractionRequests(await fakeRequests()).length;
    await openReview(driver, 'E2E P-11 Consent');
    await driver.wait(until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')), 30000, 'the consent bar did not render for refusal');
    await (await driver.findElement(By.css('[data-testid="cloud-consent-keep-local"]'))).click();
    await driver.wait(async () => (await reviewState(driver)) === 'refused', 20000, 'the refusal was not shown');
    check('denial dispatched no provider request', extractionRequests(await fakeRequests()).length === requestsBeforeDeny);
    check('denial created no task', (await tasks(driver, denyProject.id)).length === 0);
    check('denial is shown truthfully', (await bodyText(driver)).toLowerCase().includes('nothing was sent'));

    // ── 6. A source changed during an open review cannot be applied ───────────
    await go(driver, `#/projects/${staleProject.id}`, 'E2E P-11 Stale');
    await (await driver.wait(until.elementLocated(By.xpath("//button[@role='tab'][contains(., 'Meetings')]")), 15000)).click();
    await waitForText(driver, 'E2E P-11 Stale');
    await fakeReset();
    await fakeQueue(STALE_REPLY, STALE_REPLY);
    await openReview(driver, 'E2E P-11 Stale');
    await openConsentAndAllow(driver);
    await driver.wait(async () => (await cards(driver)).length >= 1, 60000, 'the stale proposal did not render');
    await waitCardStatus(driver, 'Mála vegginn', 'pending');
    // Edit the saved meeting AFTER the card was rendered. The card still shows
    // the old quote; the approval must re-read the source and refuse.
    await invoke(driver, 'meeting_minutes_update', {
      id: staleMeeting.id,
      data: {
        data: minutesData('E2E P-11 Stale', '2026-10-23', [
          item('i-1', '1.1', 'Málning', 'Anna á að mála hurðina.', 'Anna'),
        ]),
      },
    });
    const requestsBeforeStale = extractionRequests(await fakeRequests()).length;
    await clickCardTestId(driver, 'Mála vegginn', 'meeting-proposal-approve');
    await driver.wait(async () => {
      const card = await cardByTitle(driver, 'Mála vegginn');
      return card && (await card.getAttribute('data-status')) === 'expired';
    }, 30000, 'the stale proposal was not expired at apply time');
    check('a source changed after review cannot create a task', (await tasks(driver, staleProject.id)).length === 0);
    check(
      'the stale refusal names the changed source',
      /changed after extraction|re-extraction is required/i.test(await bodyText(driver)),
    );
    check('the stale refusal sent no provider request', extractionRequests(await fakeRequests()).length === requestsBeforeStale);

    // ── 7. Restart: persisted review state, no automatic provider re-run ──────
    console.log(`${TAG} restarting the app against the same isolated root...`);
    await stopSession(session);
    session = null;
    session = await startSession('meeting-review-2');
    driver = session.driver;
    await go(driver, `#/projects/${project.id}`, 'E2E P-11 Project');
    await (await driver.wait(until.elementLocated(By.xpath("//button[@role='tab'][contains(., 'Meetings')]")), 15000)).click();
    await waitForText(driver, 'E2E P-11 Review');
    await fakeReset();
    await openReview(driver, 'E2E P-11 Review');
    await driver.wait(async () => (await cards(driver)).length >= 2, 30000, 'the persisted proposals did not restore');
    await waitCardStatus(driver, 'Steypa kjallara', 'applied');
    await waitCardStatus(driver, 'Mála veggi', 'denied');
    check('restart restores the applied/denied states', true);
    check('restart did not re-run extraction', extractionRequests(await fakeRequests()).length === 0);
    check('restart did not duplicate the task', (await tasks(driver, project.id)).length === 1);
    check('no task appears without approval', (await tasks(driver, denyProject.id)).length === 0);

    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${TAG} ${results.length - failed}/${results.length} checks passed`);
    if (failed > 0) process.exitCode = 1;
  } catch (err) {
    check('harness completed without error', false, String(err?.message ?? err));
    console.error(err);
    process.exitCode = 1;
  } finally {
    await stopSession(session);
    try {
      fake.kill();
    } catch {
      /* already gone */
    }
    try {
      mkdirSync(dirname(EVIDENCE_PATH), { recursive: true });
      writeFileSync(
        EVIDENCE_PATH,
        JSON.stringify({ binary: APP_EXE, generatedAt: new Date().toISOString(), results }, null, 2),
        'utf8',
      );
      console.log(`${TAG} evidence written: ${EVIDENCE_PATH}`);
    } catch {
      /* best effort */
    }
    if (!process.exitCode) {
      rmSync(RUN_ROOT, { recursive: true, force: true });
    } else {
      console.log(`${TAG} kept the isolated root for inspection: ${RUN_ROOT}`);
    }
  }
}

main();
