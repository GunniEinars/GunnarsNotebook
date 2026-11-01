/**
 * M2-A native acceptance — calendar sync AUTHORITY through the real app.
 *
 * Proves, through tauri-driver -> msedgedriver -> the built exe -> real Tauri
 * IPC -> real SQLite -> the real React DOM, what the unit suite can only prove
 * about functions:
 *
 *   A. a confirmed sync for an ACTIVE project creates exactly its missing event,
 *      and the approval card names that ONE project and the eligible count;
 *   B. a confirmed sync for a FROZEN project is refused before any write, and NO
 *      approval card is raised for an act that could never be permitted;
 *   C. a confirmed sync that names NO project is refused — one approval never
 *      becomes blanket authority across every matched project;
 *   D. an unscoped PREVIEW reports the frozen project's meetings as excluded,
 *      with the reason, and writes nothing.
 *
 * M2-B1 additions (E–F) — occurrence identity and truthful exclusion causes:
 *
 *   E. three occurrences of ONE recurring series (which share a series EntryID)
 *      become three distinct Dagatal rows, each carrying its own verified
 *      `outlookOccurrenceKey` while keeping the RAW series EntryID in
 *      `outlookEntryId` as provenance; a repeat preview/confirmation creates
 *      nothing more, and a direct second insert of the same occurrence is
 *      refused by the partial UNIQUE index without touching the winner;
 *   F. a moved recurrence exception whose original start the provider did not
 *      prove is excluded as an OCCURRENCE-IDENTITY fact — never described as a
 *      project-write refusal — and no event or approval card is produced for it.
 *
 * Stood in for: the model's own words (the existing `fake-model-server.mjs`, as
 * every Atlas native harness does) and the OUTLOOK CALENDAR READER, through the
 * same test-only fixture seam the attachment reader uses
 * (`GNN_OUTLOOK_CALENDAR_FIXTURE`). Every layer above the reader — the calendar
 * sense, occurrence identity, association, project authority, the approval
 * preflight, `event_create` and SQLite — runs for real. No live Outlook calendar
 * is read or modified.
 *
 * Isolation: GUNNARS_DATA_DIR points at a throwaway root, so the database and
 * the WebView2 profile are disposable. The installed application is untouched.
 *
 * Run (after a build): node .e2e-tauri/calendar-sync-authority.mjs
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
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
const ROOT = join(os.tmpdir(), `gn_m2a_calendar_${process.pid}`);
const FIXTURE = join(ROOT, 'calendar-fixture.json');

const FAKE_MODEL_PORT = 18083;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;

// The WebView2 runtime auto-updates independently of the checked-in
// msedgedriver. Pin the runtime whose exact version the driver reports, via the
// documented `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` override, so the native
// session is reproducible. This changes nothing in the app or the installer.
const WEBVIEW2_ROOT = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
const PINNED_WEBVIEW2_DIR =
  process.env.M2A_WEBVIEW2_DIR || join(WEBVIEW2_ROOT, '155.0.4283.45');
const usePinnedWebView2 = existsSync(PINNED_WEBVIEW2_DIR);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = [];
let assertionCount = 0;
function check(scenario, condition, message) {
  assertionCount += 1;
  if (!condition) {
    failures.push(`[${scenario}] ${message}`);
    console.error(`[m2a-calendar]   FAIL ${scenario}: ${message}`);
  } else {
    console.log(`[m2a-calendar]   PASS ${scenario}: ${message}`);
  }
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build the release first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[m2a-calendar] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' })
      .match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const runtimeVer = usePinnedWebView2
      ? PINNED_WEBVIEW2_DIR.split(/[\\/]/).pop()?.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]
      : existsSync(WEBVIEW2_ROOT)
        ? readdirSync(WEBVIEW2_ROOT)
            .map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1])
            .filter(Boolean)
            .sort((a, b) => Number(b) - Number(a))[0]
        : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[m2a-calendar] driver/runtime MAJOR mismatch: msedgedriver ${driverVer} vs WebView2 ${runtimeVer}`);
      process.exit(2);
    }
    console.log(`[m2a-calendar] driver ${driverVer} vs WebView2 ${runtimeVer} OK`);
  } catch (err) {
    console.warn(`[m2a-calendar] could not verify versions: ${err.message}`);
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

function actionBlock(responseText, toolName, args) {
  return `${responseText}\n\`\`\`action\n${JSON.stringify({ name: toolName, args })}\n\`\`\``;
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea not found');
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea not visible');
}

async function maybeAllowCloudConsent(driver, timeoutMs = 8000) {
  try {
    const btn = await driver.wait(
      until.elementLocated(By.css('[data-testid="cloud-consent-allow-conversation"]')),
      timeoutMs,
      'no cloud consent prompt',
    );
    await driver.executeScript('arguments[0].click();', btn);
    await sleep(400);
    return true;
  } catch {
    return false;
  }
}

async function sendChatMessage(driver, text, { timeoutMs = 90000 } = {}) {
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
  // The custom endpoint is a CLOUD destination, so the ONE consent boundary asks
  // before the first request. This is a disposable conversation in a disposable
  // database; authorise it for this conversation only, as a person would.
  await maybeAllowCloudConsent(driver);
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

async function waitForApprovalCard(driver, timeoutMs = 25000) {
  const approve = await driver.wait(
    until.elementLocated(By.css('[data-testid="approval-approve"]')), timeoutMs, 'approval card did not render',
  );
  await driver.wait(until.elementIsVisible(approve), timeoutMs, 'approval card is not visible');
  return approve;
}

async function clickWhenReady(driver, testid) {
  const el = await driver.wait(until.elementLocated(By.css(`[data-testid="${testid}"]`)), 15000, `${testid} not found`);
  await driver.wait(until.elementIsVisible(el), 15000, `${testid} not visible`);
  await driver.executeScript('arguments[0].click();', el);
}

async function waitForCardGone(driver, timeoutMs = 25000) {
  await driver.wait(async () => {
    try {
      const nodes = await driver.findElements(By.css('[data-testid="approval-approve"]'));
      return nodes.length === 0;
    } catch { return true; }
  }, timeoutMs, 'approval card did not disappear');
}

/**
 * Configure the app's own OpenAI-compatible custom endpoint (the same persisted
 * state the Settings page writes), then prove the switch took.
 */
async function applyCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 33 };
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
    return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, hasEndpoint: !!s.customEndpointUrl };
  `);
  if (effective.aiProvider !== 'openrouter' || !effective.hasEndpoint) {
    throw new Error(`provider switch did not take: ${JSON.stringify(effective)}`);
  }
}

function meeting(entryId, subject, startMs, overrides = {}) {
  return {
    entryId,
    globalId: `SERIES-${entryId}`,
    subject,
    startAt: startMs,
    endAt: startMs + 3_600_000,
    startText: '',
    location: 'Verkis',
    organizerName: 'M2A Harness',
    requiredAttendees: 'Jón',
    body: '',
    isRecurring: false,
    ...overrides,
  };
}

/**
 * Write the reader fixture the app's `outlook_fetch_calendar` seam returns.
 * ONE complete page: the fixture is the whole window, and `complete: true` is
 * what the real pager proves at the end of a walk.
 */
function writeCalendarFixture(meetings) {
  writeFileSync(FIXTURE, JSON.stringify({
    ok: true,
    meetings,
    scanned: meetings.length,
    truncated: false,
    incomplete: false,
    complete: true,
    cursorStartMs: 0,
    cursorEntryId: '',
  }), 'utf8');
}

/** Today's local noon, computed in the page so it matches the app's clock. */
async function todayNoon(driver) {
  return driver.executeScript(
    'const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime();',
  );
}

async function installConsoleCapture(driver) {
  await driver.executeScript(`
    (() => {
      if (window.__m2aLogs) return;
      window.__m2aLogs = [];
      const orig = console.log;
      console.log = function (...args) {
        try {
          window.__m2aLogs.push(args.map((a) => {
            if (typeof a === 'string') return a;
            try { return JSON.stringify(a); } catch { return String(a); }
          }).join(' '));
          if (window.__m2aLogs.length > 800) window.__m2aLogs.shift();
        } catch { /* ignore */ }
        return orig.apply(console, args);
      };
    })();
  `);
}

async function dumpDiagnostics(driver, tag) {
  try {
    const state = await driver.executeScript(`
      return {
        textareaDisabled: document.querySelector('textarea') ? document.querySelector('textarea').disabled : null,
        hasCard: !!document.querySelector('[data-testid="approval-approve"]'),
      };
    `);
    console.log(`[m2a-calendar] DIAG ${tag}`, JSON.stringify(state));
  } catch { /* noop */ }
  try {
    console.log(`[m2a-calendar] DIAG ${tag} approvals`, JSON.stringify(await invoke(driver, 'agent_approval_list')));
  } catch { /* noop */ }
  try {
    console.log(`[m2a-calendar] DIAG ${tag} turn`, JSON.stringify((await lastAssistantTurnText(driver)).slice(0, 800)));
  } catch { /* noop */ }
  try {
    console.log(`[m2a-calendar] DIAG ${tag} logs`, JSON.stringify(await driver.executeScript(`
      return (window.__m2aLogs || []).filter((l) =>
        /grant|authority|BLOCKED|sync_calendar|envelope/i.test(l)).slice(-40);
    `)));
  } catch { /* noop */ }
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  writeCalendarFixture([]);

  console.log('[m2a-calendar] starting fake model server ...');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session;
  try {
    console.log('[m2a-calendar] launching isolated app ...');
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        GNN_OUTLOOK_CALENDAR_FIXTURE: FIXTURE,
        ...(usePinnedWebView2 ? { WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: PINNED_WEBVIEW2_DIR } : {}),
      },
      label: 'm2a-calendar',
      mountTimeoutMs: 120000,
    });
    const driver = session.driver;
    await applyCloudFake(driver);
    await installConsoleCapture(driver);

    // ── Fixtures: real rows through the live IPC bridge ────────────────────
    const active = await invoke(driver, 'project_create', {
      data: { name: 'M2A Active Project', status: 'active' },
    });
    const frozen = await invoke(driver, 'project_create', {
      data: { name: 'M2A Frozen Project', status: 'active' },
    });
    await invoke(driver, 'project_lifecycle_set', {
      id: frozen.id, lifecycle: 'frozen', changedBy: 'ui', note: 'M2A acceptance fixture',
    });
    const frozenRow = await invoke(driver, 'project_get', { id: frozen.id });
    check('setup', !!active?.id && !!frozen?.id, 'two isolated projects created');
    check('setup', frozenRow?.lifecycle === 'frozen', 'the second project IS frozen in SQLite');

    const noon = await todayNoon(driver);
    const activeMeeting = meeting('M2A-E1', 'M2A Active Project hönnunarfundur', noon);
    const activeMeeting3 = meeting('M2A-E3', 'M2A Active Project hönnunarfundur', noon + 3_600_000);
    const activeMeeting4 = meeting('M2A-E4', 'M2A Active Project hönnunarfundur', noon + 5_400_000);
    const frozenMeeting = meeting('M2A-E2', 'M2A Frozen Project fundur', noon + 7_200_000);

    await openAtlasPanel(driver);

    // ── A. Active project: the reviewed write happens ─────────────────────
    {
      const S = 'A-active';
      await fakeReset();
      writeCalendarFixture([activeMeeting]);
      await fakeQueue(
        actionBlock('Syncing the meetings now.', 'sync_calendar', {
          range: 'today', preview: false, projectId: active.id,
        }),
        'Done.',
      );
      try {
        await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal fyrir M2A Active Project.', { timeoutMs: 45000 });
      } catch (e) {
        await dumpDiagnostics(driver, 'A-turn');
        throw e;
      }
      try {
        await waitForApprovalCard(driver);
      } catch (e) {
        await dumpDiagnostics(driver, 'A-card');
        throw e;
      }

      const target = await driver.findElements(By.css('[data-testid="approval-target"]'));
      const cardText = target.length ? await target[0].getText() : '';
      const turnBefore = await lastAssistantTurnText(driver);
      check(S, cardText.includes('M2A Active Project'), `the card names the resolved project (${JSON.stringify(cardText)})`);
      check(S, /1 calendar entr/i.test(turnBefore) || /1 calendar entr/i.test(cardText),
        'the card action states the eligible count computed by the app');
      check(S, /1 eligible meeting/i.test(cardText),
        `the visible card states the eligible count (${JSON.stringify(cardText)})`);

      const pending = await invoke(driver, 'agent_approval_list');
      const stored = (pending || []).find((r) => r.toolName === 'sync_calendar');
      check(S, !!stored, 'a real approval request is queued');
      check(S, stored?.projectId === active.id, 'the request is bound to the ACTIVE project id');
      check(S, stored?.plan?.steps?.[0]?.args?._reviewedSyncScope?.projectId === active.id,
        'the request is bound to the reviewed project');
      check(S, JSON.stringify(stored?.plan?.steps?.[0]?.args?._reviewedSyncScope?.outlookEntryIds) === '["M2A-E1"]',
        'the request is bound to exactly the reviewed occurrence');
      check(S, stored?.plan?.steps?.[0]?.args?._reviewedSyncScope?.outlookEntryIds?.length > 0,
        'the approval can never execute without a non-empty reviewed scope');

      // D3 — a NEW Outlook occurrence appears AFTER the card was reviewed. It
      // must not be folded into the approved set.
      writeCalendarFixture([activeMeeting, activeMeeting3]);

      await clickWhenReady(driver, 'approval-approve');
      await waitForCardGone(driver);
      await sleep(1000);

      const events = await invoke(driver, 'event_list', { projectId: active.id });
      const created = (events || []).filter((e) => e.outlookEntryId === 'M2A-E1');
      check(S, created.length === 1, 'exactly ONE Dagatal event was written for the active project');
      check(S, created[0]?.outlookEntryId === 'M2A-E1', 'the event carries its Outlook identity');

      const newOccurrence = (events || []).filter((e) => e.outlookEntryId === 'M2A-E3');
      check(S, newOccurrence.length === 0, 'a NEW occurrence outside the review was NOT created');
      const afterApproval = await lastAssistantTurnText(driver);
      check(S, /NOT part of this approval/i.test(afterApproval),
        `the receipt says the new occurrence was not part of the approval (${JSON.stringify(afterApproval.slice(0, 240))})`);

      const frozenEvents = await invoke(driver, 'event_list', { projectId: frozen.id });
      check(S, (frozenEvents || []).length === 0, 'nothing was written to the frozen project');
    }

    // ── B. Frozen project: refused before any write ───────────────────────
    {
      const S = 'B-frozen';
      await fakeReset();
      writeCalendarFixture([frozenMeeting]);
      const before = await invoke(driver, 'agent_approval_list');
      await fakeQueue(
        actionBlock('Syncing the meetings now.', 'sync_calendar', {
          range: 'today', preview: false, projectId: frozen.id,
        }),
        'That project cannot be managed.',
      );
      await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal fyrir M2A Frozen Project.');
      await sleep(1200);

      const turn = await lastAssistantTurnText(driver);
      check(S, /frozen/i.test(turn), 'the refusal names the frozen state');
      check(S, /Nothing was changed/i.test(turn), 'the refusal states nothing was changed');

      const after = await invoke(driver, 'agent_approval_list');
      const newCards = (after || []).filter(
        (r) => r.toolName === 'sync_calendar' && !(before || []).some((b) => b.id === r.id),
      );
      check(S, newCards.length === 0, 'NO approval card was raised for an act that could never be permitted');

      const frozenEvents = await invoke(driver, 'event_list', { projectId: frozen.id });
      check(S, (frozenEvents || []).length === 0, 'no event was written to the frozen project');
    }

    // ── C. No project named: one approval is never blanket authority ──────
    {
      const S = 'C-unscoped';
      await fakeReset();
      writeCalendarFixture([activeMeeting3, frozenMeeting]);
      const beforeCards = await invoke(driver, 'agent_approval_list');
      await fakeQueue(
        actionBlock('Syncing everything I found.', 'sync_calendar', { range: 'today', preview: false }),
        'I need a project first.',
      );
      await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal.');
      await sleep(1200);

      const turn = await lastAssistantTurnText(driver);
      check(S, /ONE project/i.test(turn), 'the refusal says a confirmed sync must name ONE project');
      check(S, /Nothing was changed/i.test(turn), 'the refusal states nothing was changed');

      const afterCards = await invoke(driver, 'agent_approval_list');
      const newCards = (afterCards || []).filter(
        (r) => r.toolName === 'sync_calendar' && !(beforeCards || []).some((b) => b.id === r.id),
      );
      check(S, newCards.length === 0, 'no blanket approval card was raised');
      const activeEvents = await invoke(driver, 'event_list', { projectId: active.id });
      check(S, activeEvents.every((e) => e.outlookEntryId !== 'M2A-E3'),
        'nothing was written for the matched active project either');
    }

    // ── D. Unscoped PREVIEW: blocked meetings are reported, not written ───
    {
      const S = 'D-preview';
      await fakeReset();
      writeCalendarFixture([activeMeeting4, frozenMeeting]);
      await fakeQueue(
        actionBlock('Checking what is missing.', 'sync_calendar', { range: 'today', preview: true }),
        'Preview complete.',
      );
      await sendChatMessage(driver, 'Bættu þeim fundum sem vantar í Dagatal og sýndu mér fyrst hvað vantar.');
      await sleep(1200);

      const turn = await lastAssistantTurnText(driver);
      check(S, /excluded/i.test(turn), 'the preview reports excluded meetings');
      check(S, /frozen/i.test(turn), 'the preview states the exclusion reason');
      check(S, /Would create/i.test(turn), 'the preview reports what it would create');

      const activeEvents = await invoke(driver, 'event_list', { projectId: active.id });
      const frozenEvents = await invoke(driver, 'event_list', { projectId: frozen.id });
      check(S, activeEvents.every((e) => e.outlookEntryId !== 'M2A-E4'),
        'a preview wrote nothing to the active project');
      check(S, (frozenEvents || []).length === 0, 'a preview wrote nothing to the frozen project');
    }

    // ── E. M2-B1 — recurring OCCURRENCE identity ─────────────────────────────
    //
    // One recurring series, three occurrences. Outlook returns the SERIES
    // EntryID for every sibling, so the raw id cannot identify an occurrence.
    // The sync must keep three distinct rows, each carrying its own occurrence
    // key, and a repeat preview/sync must create nothing more.
    {
      const S = 'E-occurrence';
      await fakeReset();
      const RECURRING_ENTRY = 'M2B-S1';
      const RECURRING_GLOBAL = 'M2B-G1';
      const siblings = [
        meeting(RECURRING_ENTRY, 'M2A Active Project samræming', noon, {
          globalId: RECURRING_GLOBAL,
          isRecurring: true,
          recurrenceState: 2,
        }),
        meeting(RECURRING_ENTRY, 'M2A Active Project samræming', noon + 86_400_000, {
          globalId: RECURRING_GLOBAL,
          isRecurring: true,
          recurrenceState: 2,
        }),
        meeting(RECURRING_ENTRY, 'M2A Active Project samræming', noon + 2 * 86_400_000, {
          globalId: RECURRING_GLOBAL,
          isRecurring: true,
          recurrenceState: 2,
        }),
      ];
      writeCalendarFixture(siblings);

      await fakeQueue(
        actionBlock('Checking what is missing.', 'sync_calendar', {
          range: 'today', preview: true, projectId: active.id,
        }),
        'Preview complete.',
      );
      await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal fyrir M2A Active Project.');
      await sleep(1200);
      const previewTurn = await lastAssistantTurnText(driver);
      check(S, /Would create 3 event/i.test(previewTurn),
        `the preview reports three missing occurrences (${JSON.stringify(previewTurn.slice(0, 240))})`);

      await fakeReset();
      await fakeQueue(
        actionBlock('Syncing the meetings now.', 'sync_calendar', {
          range: 'today', preview: false, projectId: active.id,
        }),
        'Done.',
      );
      await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal fyrir M2A Active Project.');
      await waitForApprovalCard(driver);
      await clickWhenReady(driver, 'approval-approve');
      await waitForCardGone(driver);
      await sleep(1200);

      const events = (await invoke(driver, 'event_list', { projectId: active.id })) || [];
      const siblingRows = events.filter((e) =>
        String(e.outlookOccurrenceKey || '').startsWith('occ:v1:'));
      check(S, siblingRows.length === 3, 'the confirmed sync created exactly three Dagatal rows');
      const identities = siblingRows.map((e) => String(e.outlookOccurrenceKey));
      check(S, new Set(identities).size === 3, 'the three rows carry three DISTINCT occurrence identities');
      check(S, identities.every((id) => id.startsWith('occ:v1:')),
        'every recurring row carries a composite occurrence key, not a raw EntryID');
      check(S, siblingRows.every((e) => String(e.outlookEntryId) === RECURRING_ENTRY),
        'every recurring row keeps the RAW series EntryID as provenance');
      check(S, identities.every((id) => id !== RECURRING_ENTRY),
        'no row uses the raw series EntryID as its occurrence identity');

      // M2-B2 — the partial UNIQUE index is the final authority. A second insert
      // of an already-synced occurrence must fail in the REAL database, and the
      // winning row must be untouched.
      const winner = siblingRows[0];
      const beforeDuplicateCount = events.length;
      let duplicateRejected = false;
      let duplicateError = '';
      try {
        await invoke(driver, 'event_create', {
          data: {
            projectId: active.id,
            title: 'M2B duplicate attempt',
            startDate: noon,
            endDate: noon + 3_600_000,
            outlookEntryId: RECURRING_ENTRY,
            outlookOccurrenceKey: String(winner.outlookOccurrenceKey),
          },
        });
      } catch (e) {
        duplicateRejected = true;
        duplicateError = String(e);
      }
      const afterDuplicate = (await invoke(driver, 'event_list', { projectId: active.id })) || [];
      const duplicateRows = afterDuplicate.filter(
        (e) => String(e.outlookOccurrenceKey) === String(winner.outlookOccurrenceKey),
      );
      check(S, duplicateRejected && /unique constraint/i.test(duplicateError),
        `the database refused a duplicate verified occurrence (${duplicateError.slice(0, 120)})`);
      check(S, afterDuplicate.length === beforeDuplicateCount,
        'a refused duplicate did not add a Dagatal row');
      check(S, duplicateRows.length === 1 && duplicateRows[0].id === winner.id,
        'the winning occurrence row was not overwritten');
      check(S, duplicateRows[0].title !== 'M2B duplicate attempt',
        'the losing write did not change the winner title');

      await fakeReset();
      await fakeQueue(
        actionBlock('Checking again.', 'sync_calendar', {
          range: 'today', preview: true, projectId: active.id,
        }),
        'Nothing missing.',
      );
      await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal fyrir M2A Active Project.');
      await sleep(1200);
      const repeatTurn = await lastAssistantTurnText(driver);
      check(S, /Nothing is missing/i.test(repeatTurn),
        `a repeat preview reports nothing missing (${JSON.stringify(repeatTurn.slice(0, 240))})`);

      const beforeCount = ((await invoke(driver, 'event_list', { projectId: active.id })) || []).length;
      await fakeReset();
      await fakeQueue(
        actionBlock('Syncing again.', 'sync_calendar', {
          range: 'today', preview: false, projectId: active.id,
        }),
        'Finished.',
      );
      await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal fyrir M2A Active Project.');
      await sleep(1500);
      const afterCount = ((await invoke(driver, 'event_list', { projectId: active.id })) || []).length;
      check(S, afterCount === beforeCount,
        'a repeat confirmed sync creates nothing more (no duplicate siblings)');
    }

    // ── F. M2-B1 — an UNVERIFIED occurrence is excluded, never written ───────
    //
    // A moved recurrence exception with no provider-proven original start cannot
    // be identified. It must be reported as an OCCURRENCE-IDENTITY exclusion —
    // not as a project-write refusal — and nothing may be written for it.
    {
      const S = 'F-unverified';
      await fakeReset();
      const EXCEPTION_SUBJECT = 'M2A Active Project færður fundur';
      const unverified = meeting('M2B-EXC', EXCEPTION_SUBJECT, noon + 3 * 86_400_000, {
        globalId: 'M2B-G2',
        isRecurring: true,
        recurrenceState: 3,
        // No originalStartAt: the provider has not proven which occurrence moved.
      });
      writeCalendarFixture([unverified]);

      const beforeCards = await invoke(driver, 'agent_approval_list');
      await fakeQueue(
        actionBlock('Checking what is missing.', 'sync_calendar', {
          range: 'today', preview: true, projectId: active.id,
        }),
        'Preview complete.',
      );
      await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal fyrir M2A Active Project.');
      await sleep(1200);
      const turn = await lastAssistantTurnText(driver);
      check(S, /excluded/i.test(turn), 'the preview reports the exception as excluded');
      check(S, /occurrence identity/i.test(turn) && !/by project write authority/i.test(turn),
        `the exclusion is reported as an occurrence-identity fact, not a project refusal (${JSON.stringify(turn.slice(0, 320))})`);

      const events = (await invoke(driver, 'event_list', { projectId: active.id })) || [];
      check(S, events.every((e) => e.title !== EXCEPTION_SUBJECT),
        'no Dagatal event was written for the unverified occurrence');

      await fakeReset();
      await fakeQueue(
        actionBlock('Syncing the meetings now.', 'sync_calendar', {
          range: 'today', preview: false, projectId: active.id,
        }),
        'Done.',
      );
      await sendChatMessage(driver, 'Bættu fundunum sem vantar í Dagatal fyrir M2A Active Project.');
      await sleep(1500);
      const afterCards = await invoke(driver, 'agent_approval_list');
      const newCards = (afterCards || []).filter(
        (r) => r.toolName === 'sync_calendar' && !(beforeCards || []).some((b) => b.id === r.id),
      );
      const confirmTurn = await lastAssistantTurnText(driver);
      check(S, newCards.length === 0
        && /occurrence identity/i.test(confirmTurn)
        && /Nothing was changed/i.test(confirmTurn),
        `a confirmed sync for ONLY an unverified occurrence raises no card and refuses truthfully (${JSON.stringify(confirmTurn.slice(0, 320))})`);
    }

    // ── Isolation sanity: only the disposable fixtures exist ──────────────
    const projects = await invoke(driver, 'project_list');
    check('isolation', (projects || []).every((p) => String(p.name).startsWith('M2A ')),
      'the isolated database contains ONLY the disposable fixtures');
  } finally {
    if (session) await session.stop().catch(() => {});
    try { fakeServer.kill(); } catch { /* noop */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log(`\n[m2a-calendar] assertions: ${assertionCount}, failures: ${failures.length}`);
  if (failures.length) {
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('[m2a-calendar] ALL PASS');
}

main().catch((err) => {
  console.error('[m2a-calendar] FATAL', err);
  process.exit(1);
});
