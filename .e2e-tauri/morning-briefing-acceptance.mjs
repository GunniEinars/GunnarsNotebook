/**
 * Unified JARVIS morning briefing — NATIVE acceptance, driven through the built app.
 *
 * What this certifies, and what only the built app can certify:
 *   • the Dashboard renders EXACTLY ONE primary briefing (the legacy Markdown
 *     banner is gone, and no raw `##` / `**` reaches the screen);
 *   • the greeting follows the local clock and the date is day-first;
 *   • a quiet day with no projects is short and honest, not a row of zeros;
 *   • a busy day prioritises overdue work, Atlas responsibilities, proposed
 *     updates, messages to classify, today's meetings and the portfolio snapshot;
 *   • a Frozen project's overdue task is set aside (proactive-surface rule);
 *   • the briefing's "open tasks" equals the Dashboard KPI's "Active Tasks"
 *     (same `isOpenTask` predicate) while "in progress" stays a separate,
 *     correctly-labelled status count;
 *   • monitoring is never claimed live when it is disabled;
 *   • dismiss is session-local (the legacy banner's behaviour), not persisted;
 *   • navigation from the attention rows and the calendar link works;
 *   • Icelandic renders Icelandic copy at the same widths;
 *   • the loading skeleton is shown before the counted data is ready;
 *   • rendering the Dashboard performs no writes and makes no model call.
 *
 * IPC is used ONLY to seed synthetic rows and read them back. Every UI claim is
 * asserted from the rendered DOM and from PNG screenshots of the real app.
 *
 * Isolation: a disposable root under the OS temp directory, an explicit
 * `GUNNARS_DATA_DIR` + `WEBVIEW2_USER_DATA_FOLDER`, and the fail-closed
 * `openTauriSession` guard. Nothing touches production data.
 *
 * Run:  node .e2e-tauri/morning-briefing-acceptance.mjs
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';

const { By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const FAKE_PORT = Number(process.env.GNN_E2E_FAKE_MODEL_PORT || 18093);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-11-03-unified-morning-briefing');

const TAG = '[morning-briefing]';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
const checks = [];
function check(step, condition, message, evidence) {
  checks.push({ step, ok: !!condition, message, evidence: evidence ?? null });
  if (condition) {
    console.log(`${TAG}   OK ${step}: ${message}`);
  } else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   FAIL ${step}: ${message}`);
  }
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

// ── IPC: seed / read back only ───────────────────────────────────────────────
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

// ── DOM helpers ──────────────────────────────────────────────────────────────
const CARD = '[data-testid="morning-briefing"]';

async function cardText(driver) {
  const els = await driver.findElements(By.css(CARD));
  if (!els.length) return '';
  return els[0].getText();
}

async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText;');
}

/** Wait until the Dashboard is past its own spinner AND the briefing is loaded. */
async function waitSettled(driver, timeoutMs = 25000) {
  await driver.wait(async () => {
    try {
      const state = await driver.executeScript(`
        const card = document.querySelector('[data-testid="morning-briefing"]');
        if (!card) return { ok: false, why: 'no card' };
        const busy = card.getAttribute('aria-busy') === 'true';
        const text = card.innerText || '';
        const loadingCopy = /Putting together your briefing|Set saman yfirlitið/.test(text);
        return { ok: !busy && !loadingCopy && text.trim().length > 40, why: busy ? 'busy' : 'loading copy' };
      `);
      return state.ok;
    } catch {
      return false;
    }
  }, timeoutMs, 'the briefing did not finish loading');
}

async function gotoDashboard(driver) {
  await driver.executeScript("window.location.hash = '#/projects';");
  await sleep(250);
  await driver.executeScript("window.location.hash = '#/';");
  await waitSettled(driver);
}

async function reloadAndWait(driver) {
  await driver.navigate().refresh();
  await driver.wait(until.elementLocated(By.id('root')), 30000);
  await driver.wait(async () => {
    try {
      return (await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"));
    } catch {
      return false;
    }
  }, 60000, 'the app did not remount');
  await waitSettled(driver, 30000);
}

async function setWidth(driver, width, height) {
  try {
    await driver.manage().window().setRect({ width, height, x: 40, y: 40 });
  } catch (e) {
    console.log(`${TAG}   setRect ${width}x${height} unsupported: ${e.message}`);
    return false;
  }
  await sleep(400);
  return true;
}

async function shot(driver, name) {
  const png = await driver.takeScreenshot();
  const path = join(EVIDENCE, name);
  writeFileSync(path, png, 'base64');
  console.log(`${TAG}   screenshot: ${path}`);
  return path;
}

async function cardMetrics(driver) {
  return driver.executeScript(`
    const card = document.querySelector('[data-testid="morning-briefing"]');
    if (!card) return null;
    const r = card.getBoundingClientRect();
    return {
      height: Math.round(r.height),
      width: Math.round(r.width),
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      overflowsX: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  `);
}

function numberFrom(text, pattern) {
  const m = String(text).match(pattern);
  return m ? Number(m[1]) : null;
}

// ── Fake model (so the app never starts a real llama-server) ─────────────────
async function fakeRequests() {
  const res = await fetch(`${FAKE_BASE}/__test__/requests`);
  return (await res.json()).requests;
}

/**
 * The llama.cpp manager warms a freshly launched server with a single `warmup`
 * message and no system prompt. That is an engine probe, not the Dashboard
 * asking a model something — the claim under test is that RENDERING makes no
 * model request, so warmups are excluded by their exact shape (and recorded).
 */
function isEngineWarmup(request) {
  const messages = request?.body?.messages ?? [];
  return (
    messages.length === 1 &&
    messages[0]?.role === 'user' &&
    String(messages[0]?.content ?? '').trim() === 'warmup'
  );
}
async function fakeReset() {
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
}

async function main() {
  preflight();
  mkdirSync(EVIDENCE, { recursive: true });

  const root = mkdtempSync(join(os.tmpdir(), 'gn_morning_brief_'));
  const profile = join(root, 'webview2');
  const db = join(root, 'database', 'gunnars.db');
  mkdirSync(profile, { recursive: true });
  mkdirSync(dirname(db), { recursive: true });

  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'ignore', 'ignore'],
    windowsHide: true,
  });

  let session = null;
  const startedAt = new Date().toISOString();
  const exeSha256 = createHash('sha256').update(readFileSync(APP_EXE)).digest('hex');

  try {
    // Wait for the fake model's health shape to answer.
    for (let i = 0; i < 50; i += 1) {
      try {
        const r = await fetch(`${FAKE_BASE}/health`);
        if (r.ok) break;
      } catch { /* not up yet */ }
      await sleep(100);
    }

    console.log(`${TAG} launching the built app on an isolated root: ${root}`);
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: root,
        WEBVIEW2_USER_DATA_FOLDER: profile,
        GNN_LLAMA_BASE_URL: FAKE_BASE,
      },
      label: 'morning-briefing',
      mountTimeoutMs: 90000,
    });
    const { driver } = session;

    // ═══════════════════ 1. QUIET DAY (no projects) ═══════════════════════
    await waitSettled(driver, 40000);
    await fakeReset();

    const oneCard = (await driver.findElements(By.css(CARD))).length;
    const quietText = await cardText(driver);
    const quietBody = await bodyText(driver);
    check('1-one-briefing', oneCard === 1, `exactly one briefing card (found ${oneCard})`);
    check('1-no-banner-markdown', !/##\s*Morning Brief/.test(quietBody) && !/\*\*Active Projects:/.test(quietBody),
      'the legacy Markdown banner is gone from the page');
    check('1-no-raw-markdown', !/(^|\n)\s*#{1,6}\s|\*\*[A-Za-zÁÍÓÚÝÞÆÖ]/.test(quietBody),
      'no unintended raw Markdown syntax is rendered');
    check('1-quiet-copy', /Nothing needs your attention right now/.test(quietText),
      'a quiet day says nothing needs attention', quietText.slice(0, 160));
    check('1-no-zero-row', /No open projects or tasks/.test(quietText) && !/0 active projects/.test(quietText),
      'an empty portfolio shows one honest line, not zero-count statistics');
    check('1-monitoring-off', /Proactive monitoring is off/.test(quietText),
      'monitoring is not claimed live when it is disabled');
    check('1-greeting', /Good (morning|afternoon|evening)/.test(quietText), 'the greeting follows the local clock');
    check('1-date', /\d{2}\.\d{2}\.\d{4}/.test(quietText), 'the date is rendered day-first');
    check('1-no-model-call', (await fakeRequests()).filter((r) => !isEngineWarmup(r)).length === 0,
      'rendering the quiet dashboard made no model request');

    const quietShots = [];
    const quietMetrics = [];
    for (const [w, h] of [[960, 820], [1280, 900], [1600, 1000]]) {
      await setWidth(driver, w, h);
      const m = await cardMetrics(driver);
      quietMetrics.push({ outerWidth: w, ...m });
      check(`1-layout-${w}`, m && !m.overflowsX, `no horizontal overflow at ${w}px (scrollWidth ${m?.scrollWidth} / viewport ${m?.viewport})`, m);
      quietShots.push(await shot(driver, `01-quiet-en-${w}.png`));
    }

    // The quiet day must be a brief, not a dashboard panel: one compact status
    // line and one collapsed secondary line, with no empty section box. This is
    // measured from the rendered card, never asserted from the component source.
    const quietShape = await driver.executeScript(`
      const card = document.querySelector('[data-testid="morning-briefing"]');
      return {
        quiet: card?.getAttribute('data-quiet') ?? null,
        hasStatus: !!document.querySelector('[data-testid="briefing-quiet-status"]'),
        hasHeading: !!document.querySelector('[data-testid="briefing-attention"] h3'),
        hasSummary: !!document.querySelector('[data-testid="briefing-quiet-summary"]'),
      };
    `);
    check('1-quiet-compact-shape',
      quietShape.quiet === 'true' && quietShape.hasStatus && !quietShape.hasHeading && quietShape.hasSummary,
      'the quiet card is one compact status line plus one collapsed secondary line (no empty section heading/box)',
      quietShape);
    const quietAt1280 = quietMetrics.find((m) => m.outerWidth === 1280);
    check('1-quiet-meaningfully-compact',
      !!quietAt1280 && quietAt1280.height <= 320,
      `the quiet card is meaningfully compact at 1280px (${quietAt1280?.height}px, previously 344px)`,
      quietAt1280);

    // Icelandic quiet.
    await setWidth(driver, 1280, 900);
    await driver.executeScript(`localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: 'is' }, version: 1 }));`);
    await reloadAndWait(driver);
    const isQuiet = await cardText(driver);
    check('1-is-greeting', /G(óðan morgun|óðan dag|ott kvöld)/.test(isQuiet), 'Icelandic greeting');
    check('1-is-empty', /Engin opin verkefni/.test(isQuiet), 'Icelandic empty-portfolio line');
    check('1-is-no-english', !/active projects|open tasks|Nothing needs/.test(isQuiet), 'no English fragment in the Icelandic quiet card');
    const isQuietShot = await shot(driver, '02-quiet-is-1280.png');

    await driver.executeScript(`localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: 'en' }, version: 1 }));`);
    await reloadAndWait(driver);

    // ═══════════════════ 2. BUSY DAY ══════════════════════════════════════
    const now = Date.now();
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    const at = (h, m = 0) => day.getTime() + h * 3_600_000 + m * 60_000;

    const projectA = await invoke(driver, 'project_create', { data: { name: 'E2E-BRIEFING — Menningarhús', status: 'active' } });
    const projectB = await invoke(driver, 'project_create', { data: { name: 'E2E-BRIEFING — Ölgerðin', status: 'active' } });
    const projectC = await invoke(driver, 'project_create', { data: { name: 'E2E-BRIEFING — Frosið verk', status: 'active', lifecycle: 'frozen' } });

    const rfiA = await invoke(driver, 'rfi_create', {
      data: { projectId: projectA.id, rfiNo: 'RFI-101', subject: 'E2E-BRIEFING — Steypa í kjallara', status: 'submitted' },
    });
    const rfiB = await invoke(driver, 'rfi_create', {
      data: { projectId: projectB.id, rfiNo: 'RFI-201', subject: 'E2E-BRIEFING — Lagnaleið', status: 'under_review' },
    });

    const mkTask = (data) => invoke(driver, 'task_create', { data });
    await mkTask({ projectId: projectA.id, title: 'E2E-BRIEFING — Steypa', status: 'in-progress', dueDate: now - 86_400_000 });
    await mkTask({ projectId: projectA.id, title: 'E2E-BRIEFING — Frágangur', status: 'todo', dueDate: now + 86_400_000 });
    await mkTask({ projectId: projectA.id, title: 'E2E-BRIEFING — Lokið', status: 'done', dueDate: now - 5 * 86_400_000 });
    await mkTask({ projectId: projectA.id, title: 'E2E-BRIEFING — Geymt', status: 'archived', dueDate: now - 5 * 86_400_000 });
    await mkTask({ projectId: projectB.id, title: 'E2E-BRIEFING — Málun', status: 'todo', dueDate: now - 2 * 86_400_000 });
    await mkTask({ projectId: projectB.id, title: 'E2E-BRIEFING — Lagnir', status: 'in-progress', dueDate: now + 2 * 86_400_000 });
    // Frozen project: overdue, and it must NOT appear in a proactive briefing.
    await mkTask({ projectId: projectC.id, title: 'E2E-BRIEFING — Frosið verk', status: 'todo', dueDate: now - 86_400_000 });

    await invoke(driver, 'event_create', {
      data: { projectId: projectA.id, title: 'Hönnunarfundur', startDate: at(10), endDate: at(11), type: 'meeting' },
    });
    await invoke(driver, 'event_create', {
      data: { projectId: projectB.id, title: 'Samráðsfundur', startDate: at(14), endDate: at(15), type: 'meeting' },
    });

    // One trusted message with a pending proposal, and one ambiguous message
    // that needs the PM to name a project.
    const upsert1 = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook', externalId: 'e2e-briefing-comm-1', kind: 'email',
        subject: 'Svar vegna RFI-101', bodyText: 'Steypan verður steypt á fimmtudag.',
        timestamp: now, senderName: 'E2E Verkfræðingur', senderEmail: 'e2e@example.invalid',
      },
    });
    const comm1 = upsert1.record;
    await invoke(driver, 'communication_update', {
      id: comm1.id, data: { projectId: projectA.id, associationState: 'trusted' },
    });
    await invoke(driver, 'atlas_proposal_create', {
      data: {
        projectId: projectA.id, sourceKind: 'communication', sourceCommunicationId: comm1.id,
        actionType: 'update_rfi', toolName: 'update_rfi', targetType: 'rfi', targetId: rfiA.id,
        reason: 'RFI-101 → svar berst', evidenceText: 'Steypan verður steypt á fimmtudag.',
        toolArgs: { id: rfiA.id, status: 'answered' },
      },
    });
    const upsert2 = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook', externalId: 'e2e-briefing-comm-2', kind: 'email',
        subject: 'Erindi sem vantar verkefni', bodyText: 'Hvaða verkefni á þetta heima í?',
        timestamp: now, senderName: 'E2E Óþekktur', senderEmail: 'unknown@example.invalid',
      },
    });
    await invoke(driver, 'communication_update', { id: upsert2.record.id, data: { associationState: 'ambiguous' } });

    await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: projectA.id, commitmentKind: 'mission', triggerKind: 'mission',
        missionKind: 'rfi_resolution', missionStatus: 'needs_attention',
        missionObjective: 'Fá svar við RFI-101', missionTargetType: 'rfi', missionTargetId: rfiA.id,
        title: 'RFI-101', detail: 'Fylgjast með svari', action: 'notify',
      },
    });
    await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: projectB.id, commitmentKind: 'mission', triggerKind: 'mission',
        missionKind: 'rfi_resolution', missionStatus: 'active',
        missionObjective: 'Fylgjast með RFI-201', missionTargetType: 'rfi', missionTargetId: rfiB.id,
        title: 'RFI-201', detail: 'Í eftirliti', action: 'notify',
      },
    });

    const tasksBefore = (await invoke(driver, 'task_list', {})).length;
    const projectsBefore = (await invoke(driver, 'project_list', undefined)).length;

    await fakeReset();
    await gotoDashboard(driver);
    await driver.wait(async () => {
      const t = await cardText(driver);
      return /Overdue tasks/.test(t) && /Hönnunarfundur/.test(t);
    }, 25000, 'the busy briefing did not render its attention rows');

    const busyText = await cardText(driver);
    const busyBody = await bodyText(driver);
    const busyShape = await driver.executeScript(`
      const card = document.querySelector('[data-testid="morning-briefing"]');
      const attention = document.querySelector('[data-testid="briefing-attention"]');
      return {
        quiet: card?.getAttribute('data-quiet') ?? null,
        hasStatus: !!document.querySelector('[data-testid="briefing-quiet-status"]'),
        heading: attention?.querySelector('h3')?.textContent?.trim() ?? null,
      };
    `);
    check('2-busy-full-hierarchy',
      busyShape.quiet === 'false' && !busyShape.hasStatus && !!busyShape.heading,
      'a busy day keeps the full attention hierarchy (quiet compaction does not hide it)',
      busyShape);
    const overdueItem = await driver.findElement(By.css('[data-testid="briefing-item-overdue-tasks"]')).getText();
    const respItem = await driver.findElement(By.css('[data-testid="briefing-item-responsibilities"]')).getText();
    const propItem = await driver.findElement(By.css('[data-testid="briefing-item-proposed-updates"]')).getText();
    const classItem = await driver.findElement(By.css('[data-testid="briefing-item-needs-classification"]')).getText();

    check('2-overdue', /E2E-BRIEFING — Steypa/.test(overdueItem) && /E2E-BRIEFING — Málun/.test(overdueItem),
      'both active overdue tasks are named', overdueItem);
    check('2-overdue-count', numberFrom(overdueItem, /(\d+)\s*$/) === 2 || /\b2\b/.test(overdueItem),
      'the overdue count is 2 (one row per task, not one per project)', overdueItem);
    check('2-frozen-excluded', !/Frosið verk/.test(busyText),
      'the Frozen project’s overdue task is set aside from the proactive briefing');
    check('2-responsibilities', /Atlas responsibilities/.test(respItem) && /1 ongoing/.test(respItem),
      'the Mission needing attention is surfaced, and the ongoing one is context', respItem);
    check('2-proposed', /Proposed updates/.test(propItem) && /RFI-101/.test(propItem),
      'the pending communication proposal is surfaced', propItem);
    check('2-classification', /Messages to classify/.test(classItem) && /Erindi sem vantar verkefni/.test(classItem),
      'the ambiguous message is surfaced as the PM’s queue', classItem);
    check('2-meetings', /Hönnunarfundur/.test(busyText) && /Samráðsfundur/.test(busyText),
      'both of today’s meetings are shown');
    check('2-stats', /2 active projects/.test(busyText) && /4 open tasks/.test(busyText) && /2 in progress/.test(busyText),
      'portfolio snapshot: 2 active projects, 4 open tasks, 2 in progress', busyText.slice(0, 260));
    check('2-no-markdown', !/##\s|\*\*[A-Za-zÁÍÓÚÝÞÆÖ]/.test(busyBody), 'no raw Markdown in the busy card');

    // Metric definition: the KPI uses isOpenTask; so must the briefing's "open".
    const kpiLabel = await driver.executeScript(
      `const el = document.querySelector('[aria-label$="active tasks"]'); return el ? el.getAttribute('aria-label') : '';`,
    );
    const kpiActiveTasks = numberFrom(kpiLabel, /(\d+)/);
    const briefingOpen = numberFrom(busyText, /(\d+) open tasks/);
    check('2-metric-consistency', kpiActiveTasks !== null && briefingOpen !== null && kpiActiveTasks === briefingOpen,
      `Dashboard "Active Tasks" (${kpiActiveTasks}) equals briefing "open tasks" (${briefingOpen}); "in progress" is a separate status count`);

    const busyShots = [];
    const busyMetrics = [];
    for (const [w, h] of [[960, 900], [1280, 950], [1600, 1050]]) {
      await setWidth(driver, w, h);
      const m = await cardMetrics(driver);
      busyMetrics.push({ outerWidth: w, ...m });
      check(`2-layout-${w}`, m && !m.overflowsX, `no horizontal overflow at ${w}px (scrollWidth ${m?.scrollWidth} / viewport ${m?.viewport})`, m);
      busyShots.push(await shot(driver, `03-busy-en-${w}.png`));
    }

    // Interactions.
    await setWidth(driver, 1280, 950);
    await driver.findElement(By.css('[data-testid="briefing-item-overdue-tasks"]')).click();
    await driver.wait(async () => (await driver.executeScript('return location.hash')).startsWith('#/tasks'), 10000,
      'the overdue row did not navigate to Tasks');
    check('2-nav-tasks', true, 'the overdue row navigates to the Tasks page');
    await gotoDashboard(driver);

    const calBtn = await driver.findElement(By.xpath("//button[contains(normalize-space(.), 'Open calendar')]"));
    await calBtn.click();
    await driver.wait(async () => (await driver.executeScript('return location.hash')).startsWith('#/calendar'), 10000,
      'Open calendar did not navigate');
    check('2-nav-calendar', true, 'the calendar link opens the Calendar page');
    await gotoDashboard(driver);

    const projectsChip = await driver.findElement(By.css('[data-testid="briefing-stat-active-projects"]'));
    await projectsChip.click();
    await driver.wait(async () => (await driver.executeScript('return location.hash')).startsWith('#/projects'), 10000,
      'the active-projects chip did not navigate');
    check('2-nav-projects', true, 'the active-projects chip opens Projects');
    await gotoDashboard(driver);

    // Dismiss is session-local: the legacy banner's behaviour.
    await driver.findElement(By.css('button[aria-label="Dismiss briefing"]')).click();
    await sleep(250);
    check('2-dismiss', (await driver.findElements(By.css(CARD))).length === 0,
      'dismiss removes the briefing for this mount');
    await reloadAndWait(driver);
    check('2-dismiss-not-persisted', (await driver.findElements(By.css(CARD))).length === 1,
      'reopening the Dashboard restores the briefing (session-local, like the legacy banner)');

    // Icelandic busy.
    await setWidth(driver, 1280, 950);
    await driver.executeScript(`localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: 'is' }, version: 1 }));`);
    await reloadAndWait(driver);
    const isBusy = await cardText(driver);
    check('2-is-labels', /Verkefni á eftir tíma/.test(isBusy) && /Ábyrgð Atlas/.test(isBusy) && /Tillögur að uppfærslum/.test(isBusy),
      'Icelandic busy labels render', isBusy.slice(0, 240));
    check('2-is-no-english', !/Overdue tasks|Atlas responsibilities|Proposed updates/.test(isBusy),
      'no English fragments in the Icelandic busy card');
    const isBusyShot = await shot(driver, '04-busy-is-1280.png');
    await driver.executeScript(`localStorage.setItem('gunnars-ui-locale', JSON.stringify({ state: { uiLanguage: 'en' }, version: 1 }));`);
    await reloadAndWait(driver);

    // No writes / no model call from rendering.
    const tasksAfter = (await invoke(driver, 'task_list', {})).length;
    const projectsAfter = (await invoke(driver, 'project_list', undefined)).length;
    check('2-no-writes', tasksAfter === tasksBefore && projectsAfter === projectsBefore,
      `rendering the Dashboard wrote no rows (tasks ${tasksBefore}->${tasksAfter}, projects ${projectsBefore}->${projectsAfter})`);
    const allBusyRequests = await fakeRequests();
    const busyModelRequests = allBusyRequests.filter((r) => !isEngineWarmup(r));
    const requestDigest = busyModelRequests.map((r) => ({
      path: r.path,
      model: r.body?.model,
      system: String(r.body?.messages?.find((m) => m.role === 'system')?.content ?? '').slice(0, 160),
      user: String(r.body?.messages?.filter((m) => m.role === 'user').pop()?.content ?? '').slice(0, 160),
    }));
    check('2-no-model-call', busyModelRequests.length === 0,
      `rendering the busy Dashboard made no model request (${busyModelRequests.length} chat requests, ${allBusyRequests.length - busyModelRequests.length} engine warmups excluded)`, requestDigest);

    // ═══════════════════ 3. LOADING SKELETON ══════════════════════════════
    // More projects lengthen the counted read (one risk query per project), so
    // the first-paint skeleton is observable instead of a single frame.
    for (let i = 0; i < 120; i += 1) {
      await invoke(driver, 'project_create', { data: { name: `E2E-BRIEFING — Bulk ${i + 1}`, status: 'active' } });
    }
    await setWidth(driver, 1280, 950);
    await driver.executeScript("window.location.hash = '#/projects';");
    await sleep(300);
    const sawSkeleton = await driver.executeAsyncScript(
      `const cb = arguments[arguments.length - 1];
       window.location.hash = '#/';
       const t0 = Date.now();
       const tick = () => {
         const card = document.querySelector('[data-testid="morning-briefing"]');
         if (card && card.getAttribute('aria-busy') === 'true') { cb({ seen: true, ms: Date.now() - t0 }); return; }
         if (Date.now() - t0 > 8000) { cb({ seen: false, ms: Date.now() - t0 }); return; }
         setTimeout(tick, 8);
       };
       tick();`,
    );
    let loadingShot = null;
    if (sawSkeleton && sawSkeleton.seen) {
      loadingShot = await shot(driver, '05-loading-1280.png');
    }
    check('3-loading-state', !!(sawSkeleton && sawSkeleton.seen),
      `the loading skeleton is shown before the counted data is ready (observed after ${sawSkeleton?.ms ?? '?'}ms)`, sawSkeleton);
    if (sawSkeleton && sawSkeleton.seen) {
      const loadingText = await cardText(driver);
      check('3-loading-not-all-clear', !/Nothing needs your attention right now/.test(loadingText),
        'the loading state never reads as an all-clear', loadingText.slice(0, 140));
    }
    await waitSettled(driver, 40000);

    const summary = {
      startedAt,
      finishedAt: new Date().toISOString(),
      appExe: APP_EXE,
      exeSha256,
      database: db,
      profile,
      fakeModelBase: FAKE_BASE,
      screenshots: {
        quiet: quietShots,
        quietIcelandic: isQuietShot,
        busy: busyShots,
        busyIcelandic: isBusyShot,
        loading: loadingShot,
      },
      quietMetrics,
      busyMetrics,
      // Kept for the 2026-11-03 pre-polish report shape: this key has always
      // carried the BUSY measurements, never the quiet ones.
      cardMetrics: busyMetrics,
      busyModelRequests: requestDigest,
      checks,
      failures,
    };
    writeFileSync(join(EVIDENCE, 'native-morning-briefing.json'), JSON.stringify(summary, null, 2), 'utf8');
    console.log(`${TAG} evidence: ${join(EVIDENCE, 'native-morning-briefing.json')}`);
  } finally {
    if (session) {
      const q = await session.stop();
      if (!q.ok) console.error(`${TAG} session did not reach quiescence: ${JSON.stringify(q.detail)}`);
    }
    try { fake.kill(); } catch { /* already gone */ }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  console.log(`\n${TAG} ${checks.length - failures.length}/${checks.length} checks passed`);
  if (failures.length) {
    console.error(`${TAG} FAILURES:\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(`${TAG} PASS`);
}

main().catch((e) => {
  console.error(`${TAG} harness error:`, e);
  process.exit(1);
});
