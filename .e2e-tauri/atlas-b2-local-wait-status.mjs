/**
 * B2 R4 — NATIVE local-wait status acceptance.
 *
 * Drives the real built application with the real local Qwen3.5-4B and checks,
 * while the first token is pending, that the chat says what is actually
 * happening ("Local model is processing this message — waiting for its first
 * token") rather than rotating invented activities or a percentage, and that
 * Stop remains available and works.
 *
 * Deliberately short: it does not wait for a timeout. R1–R3's native evidence
 * is in `atlas-b2-timeout-reliability.mjs`.
 *
 * Run: node .e2e-tauri/atlas-b2-local-wait-status.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_b2_wait_${process.pid}_${Date.now()}`);
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-10-26-b2-final-remediation');

const results = [];
const report = { startedAt: new Date().toISOString(), appExe: APP_EXE, isolatedRoot: ROOT, checks: results };

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[b2-wait] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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

async function waitFor(predicate, timeoutMs, label, pollMs = 250) {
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

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });
  const productionBefore = collectProductionSnapshot();
  report.productionSnapshot = { before: productionBefore };

  let session;
  let fatal = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT, WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2') },
      label: 'b2-local-wait',
      mountTimeoutMs: 90000,
    });
    const driver = session.driver;
    await waitFor(
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      60000,
      'app UI did not mount'
    );
    const project = await invoke(driver, 'project_create', {
      data: { name: 'B2 Local Wait', status: 'active' },
    });
    check('project created', !!project?.id, project?.id);
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
    await sleep(1500);

    const atlas = await driver.wait(
      until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
      20000,
      'Atlas toggle not found'
    );
    if ((await atlas.getAttribute('aria-expanded')) !== 'true') {
      await driver.executeScript('arguments[0].click()', atlas);
      await sleep(700);
    }
    // The managed local server must be listening before the first turn, or the
    // request fails in milliseconds and there is no preparation state to observe.
    await waitFor(
      () => {
        try {
          return /listening on http:\/\/127\.0\.0\.1:8080/.test(
            readFileSync(join(ROOT, 'logs', 'llama-server-stderr.log'), 'utf8')
          );
        } catch {
          return false;
        }
      },
      180000,
      'llama-server did not start listening'
    );
    await sleep(1500);
    const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
    await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
    await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
    await ta.sendKeys(
      'Útskýrðu í nokkrum setningum hvernig steypa og járnbenting vinna saman á byggingarstað.'
    );
    await ta.sendKeys(Key.ENTER);
    await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'the turn did not start' });

    let label = '';
    let stopTitle = '';
    let stopEnabled = false;
    let whimsy = false;
    let percent = false;
    let bodySnippet = '';
    // Truthful intermediate states, in the order the app may legitimately show
    // them. The harness must not require ONE exact label at one arbitrary
    // instant: a cold model can be "Loading model...", a warm one "processing /
    // waiting for its first token", and a consent-gated turn "waiting for you
    // to authorize". Any of those is truthful; an invented activity or a
    // percentage is not.
    const TRUTHFUL_WAIT_RE =
      /Loading model|Hleð líkani|Local model is processing|Staðbundið líkan vinnur|Waiting for you to authorize|Bíð eftir leyfi|Cancelling|Hætti við/i;
    const LOCAL_PROCESSING_RE =
      /Local model is processing|Staðbundið líkan vinnur/i;
    const observedStatuses = [];
    let waitSeen = false;
    const started = Date.now();
    while (Date.now() - started < 30000) {
      const state = await driver.executeScript(`
        const body = document.body.innerText || '';
        const buttons = [...document.querySelectorAll('button')];
        const stop = buttons.find((b) => /Stop generation|Stöðva myndun/.test(b.getAttribute('title') || ''));
        const status = [...document.querySelectorAll('span, p')]
          .map((s) => (s.textContent || '').trim())
          .find((t) => t.length > 0 && t.length < 300 &&
            /Local model|Staðbundið líkan|Loading model|Hleð líkani|Waiting for you to authorize|Bíð eftir leyfi|Cancelling|Hætti við|Baking|Honking|Vibing/i.test(t)) || '';
        return {
          body,
          status,
          stopTitle: stop ? stop.getAttribute('title') : '',
          stopEnabled: stop ? !stop.disabled : false,
        };`);
      if (state.status && observedStatuses[observedStatuses.length - 1] !== state.status) {
        observedStatuses.push(state.status);
      }
      if (state.status) label = state.status;
      stopTitle = state.stopTitle;
      stopEnabled = state.stopEnabled;
      bodySnippet = String(state.body || '').slice(-1600);
      if (TRUTHFUL_WAIT_RE.test(state.status)) waitSeen = true;
      if (state.status && /Baking|Honking|Vibing/i.test(state.status)) whimsy = true;
      if (state.status && /\d+\s*%/.test(state.status)) percent = true;
      if (LOCAL_PROCESSING_RE.test(state.status)) break;
      // The turn may finish before a wait state is observable. Stop polling then;
      // the check below reports honestly that no waiting state was seen.
      if (!state.stopEnabled && !state.status) break;
      await sleep(300);
    }
    report.waitStatus = {
      label,
      observedStatuses,
      waitSeen,
      stopTitle,
      stopEnabled,
      whimsy,
      percent,
      elapsedMs: Date.now() - started,
      bodySnippet,
    };

    check(
      'a truthful local wait state was shown (loading / processing / consent / cancelling)',
      waitSeen,
      observedStatuses.join(' | ') || '(none observed)'
    );
    check('the local wait reports no invented percentage', !percent, label);
    check('the local wait is not a rotating invented activity', !whimsy, label);
    check(
      'Stop remains available while waiting',
      stopEnabled && /Stop generation|Stöðva myndun/.test(stopTitle),
      `${stopTitle} · enabled=${stopEnabled}`
    );

    if (stopEnabled) {
      await driver.executeScript(`
        const stop = [...document.querySelectorAll('button')]
          .find((b) => /Stop generation|Stöðva myndun/.test(b.getAttribute('title') || ''));
        stop.click();`);
      await waitFor(
        async () => (await ta.getAttribute('disabled')) === null,
        60000,
        'Stop did not settle the turn'
      );
      check('Stop still works from the local wait state', true, 'composer re-enabled');
    }

    // ── Notebook Atlas: the SAME truthful local wait ────────────────────────
    // B2 R4 was fixed in Global Atlas first; the notebook panel still rotated
    // invented activities. This section drives the real Notebook chat, with a
    // synthetic document in an isolated KB, and asserts the same label.
    const kb = await invoke(driver, 'knowledgebase_create', {
      data: { name: 'B2 Local Wait Notebook', description: 'isolated acceptance' },
    });
    check('notebook KB created', !!kb?.id, kb?.id);
    await invoke(driver, 'knowledgebase_add_document', {
      data: {
        knowledgeBaseId: kb.id,
        name: 'B2 Local Wait Source.md',
        content: 'Steypa skal vera í styrkleikaflokki C30/37 samkvæmt ÍST EN 206.',
        type: 'text',
      },
    });
    await driver.executeScript(`
      localStorage.setItem('kb-selection', JSON.stringify({
        state: { selectedKbId: ${JSON.stringify(kb.id)}, activeAnalysisRequestId: null },
        version: 1
      }));
      window.location.hash = '#/notebook';
      window.location.reload();`);
    await waitFor(
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      90000,
      'app UI did not remount for the notebook'
    );
    await sleep(2500);

    let nta = null;
    const chatInputSelector =
      'textarea[aria-label="Chat message input"], textarea[aria-label="Innsláttarreitur spjallskilaboða"]';
    try {
      nta = await driver.wait(until.elementLocated(By.css(chatInputSelector)), 10000, 'notebook chat input missing');
    } catch {
      const chatToggle = await driver.wait(
        until.elementLocated(By.xpath("//button[contains(., 'Chat') or contains(., 'Spjall')]")),
        10000,
        'notebook chat toggle not found'
      );
      await driver.executeScript('arguments[0].click()', chatToggle);
      await sleep(900);
      nta = await driver.wait(until.elementLocated(By.css(chatInputSelector)), 10000, 'notebook chat input missing');
    }
    await driver.wait(until.elementIsVisible(nta), 10000, 'notebook chat input not visible');
    await driver.executeScript('arguments[0].focus(); arguments[0].click();', nta);
    await nta.sendKeys(
      'Útskýrðu í nokkrum setningum hvernig steypa og járnbenting vinna saman á byggingarstað.'
    );
    await nta.sendKeys(Key.ENTER);
    await waitForChatStart(driver, nta, { timeoutMs: 10000, message: 'the notebook turn did not start' });

    let notebookLabel = '';
    let notebookWhimsy = false;
    let notebookPercent = false;
    let notebookStopTitle = '';
    let notebookStopEnabled = false;
    const notebookTruthfulRe =
      /Loading model|Hleð líkani|Local model is processing|Staðbundið líkan vinnur|Waiting for you to authorize|Bíð eftir leyfi|Cancelling|Hætti við/i;
    const notebookObserved = [];
    let notebookWaitSeen = false;
    const notebookStarted = Date.now();
    while (Date.now() - notebookStarted < 30000) {
      const state = await driver.executeScript(`
        const asides = [...document.querySelectorAll('aside')];
        const aside = asides.find((a) => a.querySelector(
          'textarea[aria-label="Chat message input"], textarea[aria-label="Innsláttarreitur spjallskilaboða"]'
        )) || asides[asides.length - 1];
        const lines = aside
          ? (aside.innerText || '').split('\\n').map((s) => s.trim()).filter(Boolean)
          : [];
        const buttons = aside ? [...aside.querySelectorAll('button')] : [];
        const stop = buttons.find((b) => /Stop generation|Stöðva myndun/.test(b.getAttribute('title') || ''));
        const status = lines.find((t) => t.length > 0 && t.length < 300 &&
            /Local model|Staðbundið líkan|Loading model|Hleð líkani|Waiting for you to authorize|Bíð eftir leyfi|Cancelling|Hætti við|Baking|Honking|Vibing/i.test(t)) || '';
        return {
          status,
          stopTitle: stop ? stop.getAttribute('title') : '',
          stopEnabled: stop ? !stop.disabled : false,
        };`);
      if (state.status && notebookObserved[notebookObserved.length - 1] !== state.status) {
        notebookObserved.push(state.status);
      }
      if (state.status) notebookLabel = state.status;
      if (notebookTruthfulRe.test(state.status)) notebookWaitSeen = true;
      if (state.status && /Baking|Honking|Vibing/i.test(state.status)) notebookWhimsy = true;
      if (state.status && /\d+\s*%/.test(state.status)) notebookPercent = true;
      notebookStopTitle = state.stopTitle;
      notebookStopEnabled = state.stopEnabled;
      if (/Local model is processing|Staðbundið líkan vinnur/i.test(state.status)) break;
      if (!state.stopEnabled && !state.status) break;
      await sleep(300);
    }
    report.notebookWaitStatus = {
      label: notebookLabel,
      observedStatuses: notebookObserved,
      waitSeen: notebookWaitSeen,
      stopTitle: notebookStopTitle,
      stopEnabled: notebookStopEnabled,
      whimsy: notebookWhimsy,
      percent: notebookPercent,
      elapsedMs: Date.now() - notebookStarted,
    };
    check(
      'Notebook Atlas shows a truthful local wait state (loading / processing / consent / cancelling)',
      notebookWaitSeen,
      notebookObserved.join(' | ') || '(none observed)'
    );
    check('Notebook Atlas reports no invented percentage', !notebookPercent, notebookLabel);
    check('Notebook Atlas does not rotate invented activity', !notebookWhimsy, notebookLabel);
    check(
      'Notebook Atlas keeps Stop available while waiting',
      notebookStopEnabled && /Stop generation|Stöðva myndun/.test(notebookStopTitle),
      `${notebookStopTitle} · enabled=${notebookStopEnabled}`
    );
    if (notebookStopEnabled) {
      await driver.executeScript(`
        const asides = [...document.querySelectorAll('aside')];
        const aside = asides.find((a) => a.querySelector(
          'textarea[aria-label="Chat message input"], textarea[aria-label="Innsláttarreitur spjallskilaboða"]'
        )) || asides[asides.length - 1];
        const stop = aside
          ? [...aside.querySelectorAll('button')].find((b) =>
              /Stop generation|Stöðva myndun/.test(b.getAttribute('title') || ''))
          : null;
        if (stop) stop.click();`);
      await waitFor(
        async () => (await nta.getAttribute('disabled')) === null,
        60000,
        'Notebook Stop did not settle the turn'
      );
      check('Notebook Stop still works from the local wait state', true, 'composer re-enabled');
    }

    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    const diff = compareProductionSnapshot(productionBefore, productionAfter);
    check('production data root untouched', !diff.changed, JSON.stringify(diff));
  } catch (error) {
    fatal = error;
    console.error(`[b2-wait] FATAL: ${error && error.stack ? error.stack : error}`);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    await sleep(1000);
    try {
      report.appLogTail = readFileSync(join(ROOT, 'logs', 'app.log'), 'utf8').slice(-8000);
    } catch {
      report.appLogTail = null;
    }
  }

  report.finishedAt = new Date().toISOString();
  report.fatal = fatal ? String(fatal) : null;
  report.failures = results.filter((r) => !r.ok);
  report.verdict = fatal || report.failures.length > 0 ? 'FAIL' : 'PASS';
  writeFileSync(join(EVIDENCE, 'report-local-wait-native.json'), JSON.stringify(report, null, 2));
  console.log(`\n[b2-wait] ${report.verdict} — ${results.filter((r) => r.ok).length}/${results.length} checks`);
  console.log(`[b2-wait] evidence: ${join(EVIDENCE, 'report-local-wait-native.json')}`);
  if (report.verdict !== 'PASS') process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
