/**
 * Atlas Master Capability — Phase 0 + Phase 1 native acceptance.
 *
 * Proves through the REAL built application (tauri-driver → msedgedriver → the
 * release exe → real Tauri IPC → real SQLite → real React DOM) what the unit
 * suite can only prove about functions:
 *
 *   PHASE 0  a high-impact call raises the ONE ApprovalCard; Reject writes
 *            nothing; Approve executes exactly the resolved target; a pending
 *            approval survives a restart WITHOUT running; the card shows the
 *            resolved target and cannot be edited.
 *   PHASE 1a `update_meeting_minutes` applies a ONE-field correction through a
 *            real chat turn and leaves every other field intact; an ambiguous
 *            record is refused with nothing written.
 *   PHASE 1b `upsert_coordination_readiness` records a self-report and an
 *            invalid status is refused with nothing written.
 *
 * Only the model's own "intelligence" is scripted (fake-model-server.mjs). Every
 * layer above the model boundary runs for real.
 *
 * Isolation: GUNNARS_DATA_DIR points at a throwaway root, so the database and the
 * WebView2 profile live there. The installed Personal Pilot is never touched.
 *
 * Run: node .e2e-tauri/atlas-master-acceptance.mjs
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_atlas_master_${process.pid}`);

const FAKE_MODEL_PORT = 18081;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = [];
let assertionCount = 0;
function check(scenario, condition, message) {
  assertionCount += 1;
  if (!condition) {
    failures.push(`[${scenario}] ${message}`);
    console.error(`[atlas-master]   FAIL ${scenario}: ${message}`);
  } else {
    console.log(`[atlas-master]   PASS ${scenario}: ${message}`);
  }
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build the release first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[atlas-master] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' })
      .match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[atlas-master] driver/runtime MAJOR mismatch: msedgedriver ${driverVer} vs WebView2 ${runtimeVer}`);
      process.exit(2);
    }
    console.log(`[atlas-master] driver ${driverVer} vs WebView2 ${runtimeVer} OK`);
  } catch (err) {
    console.warn(`[atlas-master] could not verify versions: ${err.message}`);
  }
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea not found');
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea not visible');
}

async function sendChatMessage(driver, text, { timeoutMs = 60000 } = {}) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, { timeoutMs: 8000, message: 'chat did not start' });
  // Turn END is a different signal from turn START: sample the live property
  // (not the attribute) in one script so no transient observed state can be
  // mistaken for either edge.
  await driver.wait(async () => {
    const state = await driver.executeScript(
      "const t = document.querySelector('textarea'); return t ? { disabled: t.disabled } : null;"
    );
    return !!state && !state.disabled;
  }, timeoutMs, 'chat turn did not finish');
}

async function lastAssistantTurnText(driver) {
  const turns = await driver.findElements(By.xpath(
    "//div[contains(concat(' ', normalize-space(@class), ' '), ' justify-start ') " +
    "and contains(concat(' ', normalize-space(@class), ' '), ' gap-3 ')]",
  ));
  if (turns.length === 0) return '';
  return await turns[turns.length - 1].getText();
}

async function waitForApprovalCard(driver, timeoutMs = 20000) {
  try {
    const approve = await driver.wait(
      until.elementLocated(By.css('[data-testid="approval-approve"]')), timeoutMs, 'approval card did not render',
    );
    await driver.wait(until.elementIsVisible(approve), timeoutMs, 'approval card is not visible');
    return approve;
  } catch (err) {
    // A card that does not render is the failure mode that matters most here:
    // show what the user would have seen and what is actually queued.
    let text = '';
    try { text = await lastAssistantTurnText(driver); } catch { /* noop */ }
    console.error('[atlas-master]   (diagnostic) last assistant turn:\n' + text);
    let queue = 'unreadable';
    try { queue = JSON.stringify(await invoke(driver, 'agent_approval_list')); } catch { /* noop */ }
    console.error('[atlas-master]   (diagnostic) approval queue: ' + queue);
    throw err;
  }
}

async function clickWhenReady(driver, testid) {
  const el = await driver.wait(until.elementLocated(By.css(`[data-testid="${testid}"]`)), 15000, `${testid} not found`);
  await driver.wait(until.elementIsVisible(el), 15000, `${testid} not visible`);
  await driver.executeScript('arguments[0].click();', el);
}

async function waitForCardGone(driver, timeoutMs = 20000) {
  await driver.wait(async () => {
    try {
      const nodes = await driver.findElements(By.css('[data-testid="approval-approve"]'));
      return nodes.length === 0;
    } catch { return true; }
  }, timeoutMs, 'approval card did not disappear');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    15000, `ProjectDetail did not render for "${projectName}"`,
  );
}

/**
 * Configure the app's own OpenAI-compatible custom endpoint, through the same
 * persisted state the Settings page writes, and prove the switch took.
 */
async function applyCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state = parsed.state || {};
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.aiTrustLevel = 'supervised';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
    } catch { return false; }
  }, 60000, 'app did not remount after the provider switch');
  const effective = await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, hasEndpoint: !!s.customEndpointUrl, trust: s.aiTrustLevel };
  `);
  if (effective.aiProvider !== 'openrouter' || !effective.hasEndpoint) {
    throw new Error(`provider switch did not take: ${JSON.stringify(effective)}`);
  }
  return effective;
}

function actionBlock(responseText, toolName, args) {
  return `${responseText}\n\`\`\`action\n${JSON.stringify({ name: toolName, args })}\n\`\`\``;
}

function minutesData(title, overrides = {}) {
  return {
    subtype: 'meeting_minutes',
    language: 'is',
    projectNo: 'E2E-9',
    projectName: 'E2E Atlas Master',
    meetingTitle: title,
    meetingNo: '01',
    date: '2026-10-15',
    package: 'Almennt',
    nr: '01',
    location: 'Fundarherbergi 1',
    timeStart: '13:00',
    timeEnd: '14:30',
    attendees: [
      { id: 'a-0', name: 'Jón Jónsson', company: 'Verkís', email: '', phone: '', present: true },
      { id: 'a-1', name: 'Guðrún Guðmundsdóttir', company: 'Verkís', email: '', phone: '', present: true },
    ],
    copiesTo: 'Boðaðir',
    items: [
      { id: 'itm_1', itemNo: '2.1', topic: 'Burðarveggur', content: 'Samþykkt að halda áfram með burðarvegg.', actionBy: 'Jón', dateRequired: '2026-10-20', isNew: true },
      { id: 'itm_2', itemNo: '2.2', topic: 'Lagnir', content: 'Engar athugasemdir við lagnir.', actionBy: '', dateRequired: '', isNew: false },
    ],
    attachments: '',
    meetingEnded: '14:30',
    nextMeeting: '2026-10-29',
    minutedBy: 'Jón Jónsson',
    ...overrides,
  };
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });

  console.log('[atlas-master] starting fake model server …');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session;
  try {
    console.log('[atlas-master] launching isolated app …');
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT },
      label: 'atlas-master-1',
      mountTimeoutMs: 120000,
    });
    let driver = session.driver;
    await applyCloudFake(driver);

    // ── Fixtures: real rows through the live IPC bridge ────────────────────
    const project = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas Master (disposable)', status: 'active' } });
    const other = await invoke(driver, 'project_create', { data: { name: 'E2E Atlas Master OTHER', status: 'active' } });
    check('setup', !!project?.id && !!other?.id, 'two isolated projects created');

    const task = await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'E2E-APPROVAL — Steypa á plötu', status: 'todo', priority: 'high' },
    });
    const keepTask = await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'E2E-KEEP — Má ekki hverfa', status: 'todo' },
    });
    check('setup', !!task?.id && !!keepTask?.id, 'target task + control task created');

    const gate = await invoke(driver, 'coordination_milestone_create', {
      data: { projectId: project.id, name: 'Verkhönnun', sequence: 1, status: 'active' },
    });
    check('setup', !!gate?.id, 'coordination gate created');

    const minutes = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'Fundur um brunahólfun',
        summary: 'Farið yfir brunahólfun í kjallara.',
        data: minutesData('Fundur um brunahólfun'),
      },
    });
    check('setup', !!minutes?.id, 'meeting-minutes record created');


    await navigateToProject(driver, project.id, project.name);
    await openAtlasPanel(driver);

    // ══════════════════════════════════════════════════════════════════════
    // PHASE 0 — reject a delete
    // ══════════════════════════════════════════════════════════════════════
    {
      const S = 'P0-delete-reject';
      await fakeReset();
      await fakeQueue(
        actionBlock('Deleting that task.', 'delete_task', { id: task.id }),
        'The delete needs your approval.',
      );
      await sendChatMessage(driver, 'Delete the task E2E-APPROVAL — Steypa á plötu.');

      const approve = await waitForApprovalCard(driver);
      check(S, true, 'the ApprovalCard rendered in the chat for a delete');
      const card = await driver.findElements(By.css('[data-testid="approval-target"]'));
      const cardText = card.length ? await card[0].getText() : '';
      check(S, cardText.includes('E2E-APPROVAL'), `the card names the RESOLVED target (${JSON.stringify(cardText.slice(0, 80))})`);
      const editBtn = await driver.findElements(By.css('[data-testid="approval-edit"]'));
      const editDisabled = editBtn.length === 1
        ? await driver.executeScript('return !!arguments[0].disabled;', editBtn[0])
        : false;
      // v3.79.36 RETIRED edit-before-approve for a bound, one-shot request: the
      // current card exposes NO edit control at all. An older build exposed one
      // DISABLED control. Either is non-editable; an enabled one is a failure.
      check(S, editBtn.length === 0 || (editBtn.length === 1 && editDisabled === true),
        `a high-impact approval is NOT editable (edit controls=${editBtn.length}, disabled=${editDisabled})`);

      const turn = await lastAssistantTurnText(driver);
      check(S, /Nothing was changed/i.test(turn), 'the chat says nothing was changed before approval');

      const stillThere = await invoke(driver, 'task_get', { id: task.id });
      check(S, !!stillThere, 'REJECT precondition: the target is untouched while approval is pending');
      const pending = await invoke(driver, 'agent_approval_list');
      check(S, Array.isArray(pending) && pending.some((r) => r?.id), 'the request is durably queued');

      await clickWhenReady(driver, 'approval-reject');
      await waitForCardGone(driver);

      const afterReject = await invoke(driver, 'task_get', { id: task.id });
      const keep = await invoke(driver, 'task_get', { id: keepTask.id });
      const queue = await invoke(driver, 'agent_approval_list');
      check(S, !!afterReject, 'REJECTING the delete PRESERVED the target');
      check(S, !!keep, 'and the unrelated control task');
      check(S, !Array.isArray(queue) || queue.length === 0, 'the rejected request is removed from the queue');
      check(S, (await driver.findElements(By.css('[data-testid="approval-approve"]'))).length === 0, 'no card remains');
    }

    // ══════════════════════════════════════════════════════════════════════
    // PHASE 0 — approve a delete
    // ══════════════════════════════════════════════════════════════════════
    {
      const S = 'P0-delete-approve';
      await fakeReset();
      await fakeQueue(
        actionBlock('Deleting that task.', 'delete_task', { id: task.id }),
        'Approved.',
      );
      await sendChatMessage(driver, 'Delete the task E2E-APPROVAL — Steypa á plötu.');
      await waitForApprovalCard(driver);
      await clickWhenReady(driver, 'approval-approve');
      await waitForCardGone(driver);
      await sleep(500);

      const gone = await invoke(driver, 'task_get', { id: task.id });
      const keep = await invoke(driver, 'task_get', { id: keepTask.id });
      const queue = await invoke(driver, 'agent_approval_list');
      check(S, gone === null || gone === undefined, 'APPROVING the delete removed the intended target');
      check(S, !!keep, 'and ONLY that target — the control task remains');
      check(S, !Array.isArray(queue) || queue.length === 0, 'the executed approval is no longer pending');
    }

    // ══════════════════════════════════════════════════════════════════════
    // PHASE 0 — a pending approval survives a restart WITHOUT running
    // ══════════════════════════════════════════════════════════════════════
    {
      const S = 'P0-restart-pending';
      await fakeReset();
      await fakeQueue(
        actionBlock('Deleting that task.', 'delete_task', { id: keepTask.id }),
        'Needs approval.',
      );
      await sendChatMessage(driver, 'Delete the task E2E-KEEP — Má ekki hverfa.');
      await waitForApprovalCard(driver);
      const pendingBefore = await invoke(driver, 'agent_approval_list');
      check(S, pendingBefore.some((r) => r.toolName === 'delete_task'), 'a request is pending before the restart');

      console.log('[atlas-master] restarting the app with a PENDING approval …');
      await session.stop().catch(() => {});
      session = await openTauriSession({
        appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
        env: { GUNNARS_DATA_DIR: ROOT }, label: 'atlas-master-2', mountTimeoutMs: 120000,
      });
      driver = session.driver;
      await sleep(1500);

      // Re-apply the provider configuration after the restart so the rest of
      // the run exercises the SAME routing as before it (the test is about the
      // pending approval surviving, not about a lost setting).
      await applyCloudFake(driver);
      const pendingAfter = await invoke(driver, 'agent_approval_list');
      check(S, pendingAfter.some((r) => r.toolName === 'delete_task'), 'the request is still queued after the restart');
      const survivor = await invoke(driver, 'task_get', { id: keepTask.id });
      check(S, !!survivor, 'RESTART DID NOT EXECUTE the pending delete');
      if (pendingAfter.length) {
        await invoke(driver, 'agent_approval_delete', { id: pendingAfter[0].id });
      }
    }

    // ══════════════════════════════════════════════════════════════════════
    // PHASE 1a — meeting-minutes one-field correction through chat
    // ══════════════════════════════════════════════════════════════════════
    {
      const S = 'P1a-minutes-correction';
      await navigateToProject(driver, project.id, project.name);
      await openAtlasPanel(driver);
      const before = await invoke(driver, 'meeting_minutes_get', { id: minutes.id });
      await fakeReset();
      await fakeQueue(
        actionBlock('Correcting the location.', 'update_meeting_minutes', {
          targetName: 'Fundur um brunahólfun',
          location: 'Fundarherbergi 2',
        }),
        'Corrected.',
      );
      await sendChatMessage(driver, 'Breyttu fundargerðinni Fundur um brunahólfun: staðsetning á að vera Fundarherbergi 2.');


      const after = await invoke(driver, 'meeting_minutes_get', { id: minutes.id });
      check(S, after?.data?.location === 'Fundarherbergi 2', 'the requested field changed in the DATABASE');
      check(S, JSON.stringify(after?.data?.items) === JSON.stringify(before?.data?.items),
        'every ITEM is byte-identical (no whole-document replacement)');
      check(S, JSON.stringify(after?.data?.attendees) === JSON.stringify(before?.data?.attendees),
        'every ATTENDEE is byte-identical');
      check(S, after?.data?.minutedBy === before?.data?.minutedBy && after?.data?.nextMeeting === before?.data?.nextMeeting,
        'unrequested header fields are unchanged');
      check(S, Number(after?.updatedAt) > Number(before?.updatedAt), 'the record was actually written');
      check(S, after?.projectId === project.id, 'the record did not move project');
    }

    // ══════════════════════════════════════════════════════════════════════
    // PHASE 1a — ambiguous minutes are refused, nothing written
    // ══════════════════════════════════════════════════════════════════════
    {
      const S = 'P1a-minutes-ambiguous';
      const dupA = await invoke(driver, 'meeting_minutes_create', {
        data: { projectId: project.id, title: 'Hönnunarfundur', summary: '', data: minutesData('Hönnunarfundur', { meetingNo: '02', nr: '02' }) },
      });
      const dupB = await invoke(driver, 'meeting_minutes_create', {
        data: { projectId: project.id, title: 'Hönnunarfundur', summary: '', data: minutesData('Hönnunarfundur', { meetingNo: '03', nr: '03' }) },
      });
      await fakeReset();
      await fakeQueue(
        actionBlock('Changing it.', 'update_meeting_minutes', { targetName: 'Hönnunarfundur', location: 'X' }),
        'Refused.',
      );
      await sendChatMessage(driver, 'Breyttu fundargerðinni Hönnunarfundur: staðsetning á að vera X.');
      const a = await invoke(driver, 'meeting_minutes_get', { id: dupA.id });
      const b = await invoke(driver, 'meeting_minutes_get', { id: dupB.id });
      check(S, a?.data?.location === 'Fundarherbergi 1' && b?.data?.location === 'Fundarherbergi 1',
        'an ambiguous minutes match wrote NOTHING');
      const turn = await lastAssistantTurnText(driver);
      check(S, /Nothing was changed/i.test(turn), 'and the refusal says nothing was changed');
    }

    // ══════════════════════════════════════════════════════════════════════
    // PHASE 1b — coordination readiness through chat
    // ══════════════════════════════════════════════════════════════════════
    {
      const S = 'P1b-readiness-upsert';
      await fakeReset();
      await fakeQueue(
        actionBlock('Recording readiness.', 'upsert_coordination_readiness', {
          disciplineLabel: 'Burður',
          milestoneId: gate.id,
          percent: 70,
          status: 'on_track',
          blockers: '',
        }),
        'Recorded.',
      );
      await sendChatMessage(driver, 'Skráðu viðbúnað Burðar 70% á áætlun fyrir Verkhönnun.');


      const rows = await invoke(driver, 'coordination_readiness_list', { projectId: project.id });
      const row = (rows || []).find((r) => r.disciplineLabel === 'Burður' && r.milestoneId === gate.id);
      check(S, !!row, 'a readiness row exists in the DATABASE');
      check(S, !!row && Number(row.percent) === 70, 'the percent persisted');
      check(S, !!row && row.status === 'on_track', 'the status persisted');
      check(S, !!row && row.recordedDate && /^\d{4}-\d{2}-\d{2}$/.test(row.recordedDate), 'a real recorded date was used');
    }

    // ══════════════════════════════════════════════════════════════════════
    // PHASE 1b — an unsupported readiness status is refused
    // ══════════════════════════════════════════════════════════════════════
    {
      const S = 'P1b-readiness-invalid';
      const before = await invoke(driver, 'coordination_readiness_list', { projectId: project.id });
      await fakeReset();
      await fakeQueue(
        actionBlock('Recording readiness.', 'upsert_coordination_readiness', {
          disciplineLabel: 'Lagnir',
          milestoneId: gate.id,
          percent: 90,
          status: 'excellent',
          blockers: '',
        }),
        'Refused.',
      );
      await sendChatMessage(driver, 'Uppfærðu viðbúnað Lagna í 90% fyrir Verkhönnun.');
      const after = await invoke(driver, 'coordination_readiness_list', { projectId: project.id });
      const invented = (after || []).find((r) => r.disciplineLabel === 'Lagnir');
      check(S, !invented, 'an invented status wrote NO row');
      check(S, (after || []).length === (before || []).length, 'the readiness list is unchanged');
      const turn = await lastAssistantTurnText(driver);
      check(S, /on_track, at_risk, behind/.test(turn), 'the refusal names the valid statuses');
    }

    // ── Production isolation sanity: the fixtures are all in the throwaway DB ──
    const projects = await invoke(driver, 'project_list');
    check('isolation', (projects || []).every((p) => String(p.name).startsWith('E2E Atlas Master')),
      'the isolated database contains ONLY the disposable fixtures');
  } finally {
    if (session) await session.stop().catch(() => {});
    try { fakeServer.kill(); } catch { /* noop */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log(`\n[atlas-master] assertions: ${assertionCount}, failures: ${failures.length}`);
  if (failures.length) {
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('[atlas-master] ALL PASS');
}

main().catch((err) => {
  console.error('[atlas-master] FATAL', err);
  process.exit(1);
});
