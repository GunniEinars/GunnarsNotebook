/**
 * Project lifecycle — native acceptance, driven through the REAL controls.
 *
 * Why this file exists: smoke.mjs proved `project_lifecycle_set` writes the row,
 * by calling it through `invoke()`. It never clicked the menu. The user-facing
 * path — Lífsferill → Frysta verkefni → confirm — was broken the whole time
 * (the confirm dialog was a child of the dropdown content, so it unmounted the
 * instant the menu closed) and every gate stayed green. A harness that bypasses
 * the control cannot certify the control.
 *
 * So everything here goes through what a user touches: the project-page
 * Lifecycle menu, the project-card overflow menu on the Projects list, the
 * AlertDialog, its note field and its confirm button. IPC is used only to SEED
 * and to READ BACK the canonical row — never to perform a transition.
 *
 * Sequence (one isolated database, two app sessions = a real restart):
 *   Session 1
 *     1  Active project → Lífsferill → Frysta verkefni → dialog must STAY open
 *     2  note + confirm → row is frozen, audit trio stamped by 'ui'
 *     3  wait → the state does not revert; badge + banner rendered
 *     4  navigate away and back, switch project and back → still frozen
 *     4b Tasks, the RFI log and the Dashboard set the frozen project's rows aside,
 *        say how many, and "show them" / "hide them" round-trips
 *     5  Atlas reads the frozen project, and its write is REFUSED (row untouched)
 *     6  Virkja aftur → active
 *     7  Projects list card → Loka verkefni → closed; the list says where it went
 *   Session 2 (restart, same database)
 *     8  still closed after a full process restart; Atlas write refused
 *     9  Opna aftur from the closed banner → active; Atlas write applies EXACTLY once
 *
 * Run:  node .e2e-tauri/lifecycle-ui.mjs
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, rmSync, readdirSync } from 'node:fs';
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
const TEMP_DB = join(os.tmpdir(), `gn_e2e_lifecycle_${process.pid}.db`);
const FAKE_MODEL_PORT = 18080;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TAG = '[lifecycle-ui]';

// ── Assertions ─────────────────────────────────────────────────────────────
const failures = [];
function check(step, condition, message) {
  if (condition) {
    console.log(`${TAG}   ✓ ${step}: ${message}`);
  } else {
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
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`${TAG} msedgedriver ${driverVer} vs WebView2 runtime ${runtimeVer} — major mismatch.`);
      process.exit(2);
    }
  } catch (err) {
    console.warn(`${TAG} could not verify driver/runtime versions: ${err.message}`);
  }
}

// ── IPC: seed and read back only ────────────────────────────────────────────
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
const rowOf = (driver, id) => invoke(driver, 'project_get', { id });

// ── Fake model (Atlas turns) ────────────────────────────────────────────────
async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
async function fakeReset() { await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' }); }
async function fakeRequests() { return (await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json()).requests; }

// ── App session ────────────────────────────────────────────────────────────
async function startSession() {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE },
    label: 'lifecycle-ui',
    mountTimeoutMs: 60000,
  });
}
async function endSession(session) {
  if (!session) return;
  const q = await session.stop();
  if (!q.ok) console.error(`${TAG} session did not reach quiescence: ${JSON.stringify(q.detail)}`);
}

// ── UI helpers ─────────────────────────────────────────────────────────────
const xpText = (...labels) => labels.map((l) => `contains(normalize-space(.), ${JSON.stringify(l)})`).join(' or ');

async function openProjectPage(driver, project) {
  await driver.executeScript(`window.location.hash = '#/projects/${project.id}';`);
  await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(project.name)})]`)), 20000,
    `the project page for "${project.name}" did not render`);
}

/** Open the project-page Lifecycle menu and pick an item — with REAL pointer input (Radix opens on pointerdown). */
async function pickFromProjectMenu(driver, itemLabels) {
  const trigger = await driver.wait(
    until.elementLocated(By.xpath(`//button[${xpText('Lífsferill', 'Lifecycle')}]`)), 15000, 'the Lifecycle button did not render');
  await trigger.click();
  const item = await driver.wait(
    until.elementLocated(By.xpath(`//*[@role='menuitem'][${xpText(...itemLabels)}]`)), 10000,
    `the menu did not offer ${itemLabels.join(' / ')}`);
  await watchDialogMounts(driver);
  await item.click();
}

/**
 * Record every mount and unmount of an alertdialog from BEFORE the click, so a
 * failure says which of the two it was: never mounted, or mounted and torn down.
 */
async function watchDialogMounts(driver) {
  await driver.executeScript(`
    window.__dlg = { t0: performance.now(), events: [] };
    const has = () => !!document.querySelector('[role="alertdialog"]');
    let last = has();
    new MutationObserver(() => {
      const now = has();
      if (now !== last) { window.__dlg.events.push({ mounted: now, ms: Math.round(performance.now() - window.__dlg.t0) }); last = now; }
    }).observe(document.body, { childList: true, subtree: true });`);
}
async function dialogMountLog(driver) {
  return await driver.executeScript('return JSON.stringify((window.__dlg && window.__dlg.events) || []);');
}

/**
 * The defect under test: does the confirmation dialog SURVIVE the menu closing?
 * Sampled twice — immediately (while the menu's exit animation still holds the
 * subtree mounted) and well after it — because "visible for a moment" is the
 * exact symptom reported.
 */
async function dialogSurvives(driver) {
  await sleep(150);
  const early = (await driver.findElements(By.css('[role="alertdialog"]'))).length > 0;
  await sleep(1500);
  const late = (await driver.findElements(By.css('[role="alertdialog"]'))).length > 0;
  return { early, late };
}

async function confirmDialog(driver, { note, confirmLabels }) {
  const dialog = await driver.findElement(By.css('[role="alertdialog"]'));
  if (note !== undefined) {
    const input = await dialog.findElement(By.css('#lifecycle-note'));
    await input.click();
    await input.sendKeys(note);
  }
  const confirm = await dialog.findElement(By.xpath(`.//button[${xpText(...confirmLabels)}]`));
  await confirm.click();
  await driver.wait(async () => (await driver.findElements(By.css('[role="alertdialog"]'))).length === 0, 15000,
    'the dialog did not close after confirming');
}

/** A Radix Dialog opened from a DropdownMenu is known to leave `pointer-events:none` on <body>. */
async function uiInteractive(driver) {
  return await driver.executeScript('return getComputedStyle(document.body).pointerEvents !== "none";');
}

/** The smallest elements whose own text contains `text` — for a failure that must say WHERE. */
async function whereIs(driver, text) {
  return await driver.executeScript(`
    const want = arguments[0];
    const hits = [...document.querySelectorAll('body *')].filter((el) => (el.innerText || '').includes(want)
      && ![...el.children].some((c) => (c.innerText || '').includes(want)));
    return JSON.stringify(hits.slice(0, 4).map((el) => {
      const chain = []; let n = el;
      for (let i = 0; n && i < 6; i++, n = n.parentElement) chain.push(n.tagName.toLowerCase() + (n.getAttribute('data-testid') ? '[' + n.getAttribute('data-testid') + ']' : '') + (n.getAttribute('aria-label') ? '(' + n.getAttribute('aria-label') + ')' : ''));
      return chain.join(' < ');
    }));`, text);
}
async function bodyText(driver) {
  return await driver.executeScript('return document.body.innerText;');
}
async function badgeText(driver) {
  return await driver.executeScript(
    `return [...document.querySelectorAll('[data-testid="project-lifecycle-badge"]')].map(e=>e.innerText).join(' | ');`);
}
async function bannerText(driver) {
  const el = await driver.findElements(By.css('[data-testid="project-lifecycle-banner"]'));
  return el.length ? await el[0].getText() : '';
}

// ── Atlas turns ────────────────────────────────────────────────────────────
async function openAtlasPanel(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea not visible');
}
async function sendChat(driver, text, timeoutMs = 45000) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, { timeoutMs: 5000 });
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
}
async function lastAssistantText(driver) {
  const nodes = await driver.findElements(By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"));
  return nodes.length ? await nodes[nodes.length - 1].getText() : '';
}
/** Ask Atlas to complete a task on the current project; returns the task row afterwards and the reply. */
async function atlasCompletesTask(driver, project, task, prompt) {
  await openProjectPage(driver, project);
  await openAtlasPanel(driver);
  await fakeReset();
  await fakeQueue(
    'Marking that done.\n```action\n' +
      JSON.stringify({ name: 'update_task', args: { targetName: task.title, status: 'done' } }) +
      '\n```',
    'Done.',
  );
  await sendChat(driver, prompt);
  const rows = await invoke(driver, 'task_list', { projectId: project.id });
  return { row: (rows || []).find((t) => t.id === task.id), rows: rows || [], reply: await lastAssistantText(driver) };
}

/**
 * Ask Atlas to run one named action against a project; returns the project row
 * after (to prove whether it changed) and the assistant's reply.
 */
async function atlasMutatesProject(driver, project, action, prompt) {
  await openProjectPage(driver, project);
  await openAtlasPanel(driver);
  await fakeReset();
  await fakeQueue('Working on it.\n```action\n' + JSON.stringify(action) + '\n```', 'Done.');
  await sendChat(driver, prompt);
  return { row: await rowOf(driver, project.id), reply: await lastAssistantText(driver) };
}

/**
 * Send a prompt whose queued model answer tries a WRITE the user forbade. The
 * point is that the APP — not the model's obedience — refuses it.
 */
async function atlasAttemptsWrite(driver, prompt, action) {
  await fakeReset();
  await fakeQueue('On it.\n```action\n' + JSON.stringify(action) + '\n```', 'Done.');
  await sendChat(driver, prompt);
}

// ════════════════════════════════════════════════════════════════════════════
async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(500);

  let session;
  let hard = null;
  let project;
  let other;
  let task;
  try {
    // ════════════════ SESSION 1 ════════════════
    console.log(`${TAG} session 1 — launching the built app on an isolated database …`);
    session = await startSession();
    let { driver } = session;

    project = await invoke(driver, 'project_create', { data: { name: 'E2E Lífsferill — Menningarhús', status: 'active' } });
    other = await invoke(driver, 'project_create', { data: { name: 'E2E Lífsferill — Annað verkefni', status: 'active' } });
    // Both tasks OVERDUE, so they would light the dashboard briefing too.
    const yesterday = Date.now() - 86_400_000;
    task = await invoke(driver, 'task_create', {
      data: { title: 'E2E-LIFECYCLE — Yfirfara brunahólfun', projectId: project.id, status: 'todo', dueDate: yesterday },
    });
    await invoke(driver, 'task_create', {
      data: { title: 'E2E-VISIBLE — Annað verk', projectId: other.id, status: 'todo', dueDate: yesterday },
    });
    await invoke(driver, 'rfi_create', {
      data: { projectId: project.id, rfiNo: 'RFI-LC-1', subject: 'E2E-LC-RFI — Brunahólfun kjallara', status: 'submitted' },
    });
    await invoke(driver, 'rfi_create', {
      data: { projectId: other.id, rfiNo: 'RFI-LC-2', subject: 'E2E-LIVE-RFI — Lagnaleið', status: 'submitted' },
    });
    check('seed', (await rowOf(driver, project.id))?.lifecycle === 'active', 'a new project starts Active');

    // ── 1. Freeze through the project-page menu ─────────────────────────────
    console.log(`${TAG} step 1 — Lífsferill → Frysta verkefni`);
    await openProjectPage(driver, project);
    await pickFromProjectMenu(driver, ['Frysta verkefni', 'Freeze project']);
    const survives = await dialogSurvives(driver);
    console.log(`${TAG}   dialog present at +150ms: ${survives.early}, at +1650ms: ${survives.late}; mount log ${await dialogMountLog(driver)}`);
    if (!check('1-freeze', survives.late, 'the confirmation dialog stays open after the menu closes')) {
      // The reproduction. Record what the canonical row did and stop: every
      // later step depends on a dialog that is no longer there.
      const r = await rowOf(driver, project.id);
      console.error(`${TAG}   REPRODUCED — dialog visible early=${survives.early}, gone later; row lifecycle="${r?.lifecycle}" (nothing was written)`);
      throw new Error('the lifecycle confirmation dialog unmounts with the dropdown menu');
    }

    // ── 2. Confirm with a note ───────────────────────────────────────────────
    await confirmDialog(driver, { note: 'Bið eftir verkkaupa', confirmLabels: ['Frysta verkefni', 'Freeze project'] });
    const frozen = await rowOf(driver, project.id);
    check('2-freeze', frozen?.lifecycle === 'frozen', `the canonical row is frozen (got "${frozen?.lifecycle}")`);
    check('2-freeze', frozen?.lifecycleChangedBy === 'ui' && frozen?.lifecycleNote === 'Bið eftir verkkaupa' && !!frozen?.lifecycleChangedAt,
      `the audit trio is stamped by the UI (${frozen?.lifecycleChangedBy} / "${frozen?.lifecycleNote}")`);
    check('2-freeze', await uiInteractive(driver), 'the page is still interactive after the dialog closed (no stuck pointer-events)');

    // ── 3. It does not revert ────────────────────────────────────────────────
    await sleep(3000);
    check('3-no-revert', (await rowOf(driver, project.id))?.lifecycle === 'frozen', 'after 3 s the row is still frozen');
    check('3-no-revert', /fryst|frozen/i.test(await badgeText(driver)), `the badge reads frozen ("${await badgeText(driver)}")`);
    check('3-no-revert', /fryst|frozen/i.test(await bannerText(driver)), 'the Atlas-consequence banner is shown');

    // ── 4. Navigation and project switch ─────────────────────────────────────
    await driver.executeScript("window.location.hash = '#/projects';");
    await sleep(1200);
    await openProjectPage(driver, other);
    check('4-navigate', (await badgeText(driver)) === '', 'the OTHER project shows no lifecycle badge (no state leakage)');
    await openProjectPage(driver, project);
    check('4-navigate', /fryst|frozen/i.test(await badgeText(driver)), 'returning to the project still shows it frozen');
    await driver.navigate().refresh();
    await driver.wait(until.elementLocated(By.css('[data-testid="project-lifecycle-banner"]')), 20000, 'banner missing after reload');
    check('4-navigate', true, 'a full page reload still shows it frozen');

    // ── 4b. The everyday views set the frozen project aside ──────────────────
    console.log(`${TAG} step 4b — Tasks, RFIs and the Dashboard set the frozen project aside`);
    for (const view of [
      { route: '#/tasks', hidden: 'E2E-LIFECYCLE — Yfirfara', shown: 'E2E-VISIBLE — Annað verk', name: 'Tasks' },
      { route: '#/rfis', hidden: 'E2E-LC-RFI', shown: 'E2E-LIVE-RFI', name: 'RFI log' },
    ]) {
      await driver.executeScript(`window.location.hash = '${view.route}';`);
      await driver.wait(async () => (await bodyText(driver)).includes(view.shown), 20000, `${view.name}: the live project's row did not render`);
      await sleep(800);
      if (!check('4b-visibility', !(await bodyText(driver)).includes(view.hidden), `${view.name}: the frozen project's row is set aside`)) {
        console.error(`${TAG}   still rendered by: ${await whereIs(driver, view.hidden)}`);
      }
      const notice = await driver.findElements(By.css('[data-testid="parked-projects-notice"]'));
      check('4b-visibility', notice.length === 1 && /1/.test(await notice[0].getText()), `${view.name}: the notice says one row is hidden`);
      await (await driver.findElement(By.css('[data-testid="parked-projects-toggle"]'))).click();
      await driver.wait(async () => (await bodyText(driver)).includes(view.hidden), 10000, `${view.name}: "show them" did not bring the row back`);
      check('4b-visibility', true, `${view.name}: "show them" brings the row back`);
      await (await driver.findElement(By.css('[data-testid="parked-projects-toggle"]'))).click();
      await driver.wait(async () => !(await bodyText(driver)).includes(view.hidden), 10000, `${view.name}: "hide them" did not set it aside again`);
    }
    await driver.executeScript("window.location.hash = '#/';");
    await driver.wait(async () => (await bodyText(driver)).includes('E2E-VISIBLE'), 20000, 'the dashboard did not list the live overdue task');
    await sleep(1500);
    if (!check('4b-visibility', !(await bodyText(driver)).includes('E2E-LIFECYCLE — Yfirfara'), "Dashboard: the frozen project's overdue task is not shown")) {
      console.error(`${TAG}   still rendered by: ${await whereIs(driver, 'E2E-LIFECYCLE — Yfirfara')}`);
    }
    check('4b-visibility', (await driver.findElements(By.css('[data-testid="parked-projects-notice"]'))).length === 1, 'Dashboard: the notice says items are set aside');

    // ── 5. Atlas on a frozen project: reads, never writes ────────────────────
    console.log(`${TAG} step 5 — Atlas on the frozen project`);
    await openAtlasPanel(driver);
    await fakeReset();
    await fakeQueue(
      'Let me look.\n```action\n' + JSON.stringify({ name: 'list_tasks', args: {} }) + '\n```',
      'The open task is "E2E-LIFECYCLE — Yfirfara brunahólfun".',
    );
    await sendChat(driver, 'Hvaða verkþættir eru opnir á þessu verkefni?');
    const reqs = await fakeRequests();
    const fedBack = reqs.slice(1).map((r) => JSON.stringify(r.body?.messages ?? '')).join('\n');
    check('5-atlas-read', fedBack.includes('E2E-LIFECYCLE'), 'Atlas could READ the frozen project (the task reached the follow-up turn)');

    const frozenWrite = await atlasCompletesTask(driver, project, task, 'Merktu "E2E-LIFECYCLE — Yfirfara brunahólfun" sem lokið.');
    check('5-atlas-write', frozenWrite.row?.status === 'todo', `Atlas's write was REFUSED — the task is still "${frozenWrite.row?.status}"`);
    // The refusal must be SAID, in the app's own deterministic words — a reply
    // that merely avoids "Done" could still leave the PM believing it happened.
    console.log(`${TAG}   reply: ${JSON.stringify(frozenWrite.reply)}`);
    check('5-atlas-write', /frozen|fryst/i.test(frozenWrite.reply) && /Nothing was changed|Engu var breytt/i.test(frozenWrite.reply),
      'the reply states the project is frozen and that nothing was changed');

    // ── 5b. The project CONTAINER is protected too, and authority follows the
    //         RESOLVED target — not the frozen project on screen ─────────────
    console.log(`${TAG} step 5b — a frozen project's own profile cannot be changed`);
    const frozenProfile = await atlasMutatesProject(driver, project, {
      name: 'update_project_profile',
      args: { id: project.id, contractType: 'E2E frozen attempt' },
    }, 'Uppfærðu rekstrarprófíl verkefnisins.');
    check('5b-container', !frozenProfile.row?.metadata?.profile,
      'a frozen project\'s PROFILE update was refused (no profile stored)');
    check('5b-container', /fryst|frozen/i.test(frozenProfile.reply) && /Nothing was changed|Engu var breytt/i.test(frozenProfile.reply),
      `the profile refusal names the frozen state (${JSON.stringify(frozenProfile.reply.slice(0, 160))})`);

    const otherProfile = await atlasMutatesProject(driver, other, {
      name: 'update_project_profile',
      args: { id: other.id, contractType: 'E2E active target' },
    }, 'Uppfærðu rekstrarprófíl hins verkefnisins.');
    check('5b-switch', otherProfile.row?.metadata?.profile?.contractType === 'E2E active target',
      'authority follows the RESOLVED target — the ACTIVE project is still writable while the frozen one is refused');

    // ── 6. Reactivate through the menu ───────────────────────────────────────
    console.log(`${TAG} step 6 — Virkja aftur`);
    await openProjectPage(driver, project);
    await pickFromProjectMenu(driver, ['Virkja aftur', 'Reactivate']);
    check('6-reactivate', (await dialogSurvives(driver)).late, 'the reactivate dialog stays open');
    await confirmDialog(driver, { confirmLabels: ['Virkja aftur', 'Reactivate'] });
    check('6-reactivate', (await rowOf(driver, project.id))?.lifecycle === 'active', 'the row is Active again');
    await sleep(1500);
    check('6-reactivate', (await badgeText(driver)) === '', 'the badge is gone (Active renders none)');

    // ── 6b. A no-write request is enforced by the APP, not by model obedience ─
    console.log(`${TAG} step 6b — a model that ignores "don't change anything" is still refused`);
    await openProjectPage(driver, project);
    await openAtlasPanel(driver);
    const beforeTasks = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    const beforeRfis = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    await atlasAttemptsWrite(driver, 'Greindu þetta en breyttu engu.', {
      name: 'create_task', args: { title: 'E2E-NO-WRITE — á ekki að búa til', projectId: project.id, status: 'todo' },
    });
    await atlasAttemptsWrite(driver, 'Ekki búa það til ennþá.', {
      name: 'create_rfi',
      args: { projectId: project.id, rfiNo: 'RFI-NO-WRITE', subject: 'E2E-NO-WRITE — á ekki að búa til', status: 'submitted' },
    });
    const afterTasks = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    const afterRfis = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    check('6b-no-write', afterTasks.length === beforeTasks.length && !afterTasks.some((t) => String(t.title).includes('E2E-NO-WRITE')),
      `a forbidden create_task on a "don't change anything" turn wrote nothing (tasks ${beforeTasks.length} → ${afterTasks.length})`);
    check('6b-no-write', afterRfis.length === beforeRfis.length && !afterRfis.some((r) => String(r.subject || '').includes('E2E-NO-WRITE')),
      `a forbidden create_rfi on a "don't create it yet" turn wrote nothing (RFIs ${beforeRfis.length} → ${afterRfis.length})`);

    // ── 7. Close from the Projects-list card menu (the second mount site) ────
    console.log(`${TAG} step 7 — Projects list card → Loka verkefni`);
    await driver.executeScript("window.location.hash = '#/projects';");
    const card = await driver.wait(
      until.elementLocated(By.xpath(`//*[@role='article'][.//*[contains(text(), ${JSON.stringify(project.name)})]]`)), 20000,
      'the project card did not render on the Projects list');
    const cardMenu = await card.findElement(By.xpath(".//button[@aria-label='Aðgerðir verkefnis' or @aria-label='Project actions']"));
    await cardMenu.click();
    const closeItem = await driver.wait(
      until.elementLocated(By.xpath(`//*[@role='menuitem'][${xpText('Loka verkefni', 'Close project')}]`)), 10000, 'no close item');
    await closeItem.click();
    check('7-close', (await dialogSurvives(driver)).late, 'the close dialog opened from the card stays open');
    await confirmDialog(driver, { note: 'Verki lokið', confirmLabels: ['Loka verkefni', 'Close project'] });
    check('7-close', (await rowOf(driver, project.id))?.lifecycle === 'closed', 'the row is Closed');
    check('7-close', (await driver.executeScript('return location.hash;')).startsWith('#/projects'),
      'confirming inside the card did not navigate into the project');
    check('7-close', await uiInteractive(driver), 'the page is still interactive');
    // The default view is Active, so the card leaves it. That must be a
    // deliberate, visible outcome — not a card that silently vanishes.
    await sleep(1500);
    const closedTabSelected = await driver.executeScript(`
      const t=[...document.querySelectorAll('[data-testid="project-lifecycle-filters"] [role="tab"]')].find(b=>b.getAttribute('aria-selected')==='true');
      return t ? t.innerText : '';`);
    const cardStillVisible = (await driver.findElements(By.xpath(`//*[@role='article'][.//*[contains(text(), ${JSON.stringify(project.name)})]]`))).length > 0;
    check('7-close', cardStillVisible, `the closed project is still visible on the list (selected view: "${closedTabSelected.replace(/\n/g, ' ')}")`);

    // ════════════════ SESSION 2 (restart) ════════════════
    console.log(`${TAG} restarting the application (same database) …`);
    await endSession(session);
    session = await startSession();
    ({ driver } = session);

    // ── 8. Closed survives a restart; Atlas still refused ────────────────────
    check('8-restart', (await rowOf(driver, project.id))?.lifecycle === 'closed', 'after a full restart the row is still Closed');
    await openProjectPage(driver, project);
    check('8-restart', /lokað|closed/i.test(await badgeText(driver)), `the badge reads closed ("${await badgeText(driver)}")`);
    const closedWrite = await atlasCompletesTask(driver, project, task, 'Merktu "E2E-LIFECYCLE — Yfirfara brunahólfun" sem lokið.');
    check('8-restart', closedWrite.row?.status === 'todo', `Atlas's write on a CLOSED project was refused (task "${closedWrite.row?.status}")`);
    console.log(`${TAG}   reply: ${JSON.stringify(closedWrite.reply)}`);
    check('8-restart', /closed|lokað/i.test(closedWrite.reply) && /Nothing was changed|Engu var breytt/i.test(closedWrite.reply),
      'the reply states the project is closed and that nothing was changed');

    // ── 8b. A closed project's own STATUS cannot be changed either ───────────
    console.log(`${TAG} step 8b — a closed project's status cannot be changed by Atlas`);
    const closedStatus = await atlasMutatesProject(driver, project, {
      name: 'update_project', args: { id: project.id, status: 'on_hold' },
    }, 'Breyttu stöðu verkefnisins.');
    check('8b-container', closedStatus.row?.status !== 'on_hold',
      `a CLOSED project's status change was refused (status "${closedStatus.row?.status}")`);
    check('8b-container', /lokað|closed/i.test(closedStatus.reply) && /Nothing was changed|Engu var breytt/i.test(closedStatus.reply),
      `the status refusal names the closed state (${JSON.stringify(closedStatus.reply.slice(0, 160))})`);

    // ── 9. Reopen, then Atlas works exactly once ─────────────────────────────
    console.log(`${TAG} step 9 — Opna aftur, from the banner where the state is shown`);
    await openProjectPage(driver, project);
    const bannerAction = await driver.wait(until.elementLocated(By.css('[data-testid="project-lifecycle-banner-action"]')), 15000,
      'the closed banner offers no way back');
    check('9-reopen', /opna aftur|reopen/i.test(await bannerAction.getText()), 'the closed banner offers "Reopen"');
    await watchDialogMounts(driver);
    await bannerAction.click();
    check('9-reopen', (await dialogSurvives(driver)).late, 'the reopen dialog stays open');
    await confirmDialog(driver, { confirmLabels: ['Opna aftur', 'Reopen'] });
    check('9-reopen', (await rowOf(driver, project.id))?.lifecycle === 'active', 'the row is Active after reopening');
    const activeWrite = await atlasCompletesTask(driver, project, task, 'Merktu "E2E-LIFECYCLE — Yfirfara brunahólfun" sem lokið.');
    check('9-reopen', activeWrite.row?.status === 'done', `Atlas's write applies once the project is Active (task "${activeWrite.row?.status}")`);
    check('9-reopen', activeWrite.rows.filter((t) => t.title === task.title).length === 1, 'exactly one task row — nothing duplicated');

    if (failures.length) throw new Error(`${failures.length} assertion(s) failed`);
    console.log(`\n${TAG} ✅ LIFECYCLE ACCEPTANCE PASSED — freeze / reactivate / close / reopen through the real controls, persisted across navigation, reload and a process restart, with Atlas refused on Frozen and Closed and applying exactly once when Active.`);
  } catch (err) {
    hard = err;
    console.error(`\n${TAG} ❌ FAILED: ${err?.message || err}`);
    if (failures.length) console.error(`  - ${failures.join('\n  - ')}`);
  } finally {
    await endSession(session);
    try { fakeServer.kill(); } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  }
  process.exit(hard ? 1 : 0);
}

main();
