/**
 * B2 FINAL CONSENT CLOSURE — native WebView2 acceptance.
 *
 * Proves, against the built application and a LOCALHOST OpenAI-compatible
 * provider (no external traffic), that:
 *
 *   A. a cloud turn dispatches NOTHING before the operator authorizes it;
 *   B. "Use cloud for this request" authorizes exactly that content, and the
 *      same grant cannot be reused for a different request after Clear;
 *   C. "Allow for this conversation (30 min)" lets the next distinct turn use
 *      cloud without asking again;
 *   D. a grant is bound to the project: on project B the prompt returns, and
 *      "Keep local" sends nothing and states so;
 *   E. Stop while the prompt is open dispatches nothing and clears the prompt;
 *   F. Settings discloses the cloud-egress condition.
 *
 * Every provider request is recorded by the localhost mock; writes to the real
 * production data root are impossible (GUNNARS_DATA_DIR is isolated) and the
 * production snapshot is compared before/after.
 *
 * Run: node .e2e-tauri/atlas-b2-consent-closure.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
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
const ROOT = join(os.tmpdir(), `gn_b2_consent_${process.pid}_${Date.now()}`);
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-10-26-b2-final-remediation');
const PROBE = '[B2-CONSENT]';
const ANSWER = 'CONSENT-ANSWER: the cloud path ran only after authorization.';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  mode: 'native WebView2 + localhost OpenAI-compatible provider',
  checks: results,
  mockRequests: [],
  turns: [],
  before: null,
  after: null,
};

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[b2-consent] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
}

// ── Localhost scripted provider ─────────────────────────────────────────────
const mock = { server: null, port: 0, requests: [] };

function lastUserMessage(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user') return String(messages[i].content ?? '');
  }
  return '';
}

function startMockProvider() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 2_000_000) req.destroy();
      });
      req.on('end', () => {
        let body = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }
        const url = String(req.url ?? '');
        const method = String(req.method ?? 'GET').toUpperCase();
        const user = lastUserMessage(body);
        const isProbe = user.includes(PROBE);
        if (url.endsWith('/chat/completions')) {
          mock.requests.push({ method, url, at: Date.now(), probe: isProbe, user: user.slice(0, 200) });
        }
        const cors = {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': '*',
        };
        if (method === 'OPTIONS') {
          res.writeHead(204, cors);
          res.end();
          return;
        }
        if (url.endsWith('/models')) {
          res.writeHead(200, { ...cors, 'content-type': 'application/json' });
          res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-atlas', object: 'model' }] }));
          return;
        }
        if (!url.endsWith('/chat/completions')) {
          res.writeHead(404, { ...cors, 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'not found' }));
          return;
        }
        const content = isProbe ? ANSWER : 'OK';
        if (body?.stream === true) {
          res.writeHead(200, {
            ...cors,
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
          });
          res.write(
            `data: ${JSON.stringify({
              id: 'mock-chat',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: { content }, finish_reason: null }],
            })}\n\n`
          );
          res.write(
            `data: ${JSON.stringify({
              id: 'mock-chat',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'mock-chat',
            object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 },
          })
        );
      });
    });
    server.listen(0, '127.0.0.1', () => {
      mock.server = server;
      mock.port = server.address().port;
      resolve();
    });
  });
}

// ── Page helpers ────────────────────────────────────────────────────────────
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

async function waitMount(driver) {
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app UI did not mount'
  );
}

async function openAtlas(driver) {
  const atlas = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await atlas.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', atlas);
    await sleep(700);
  }
}

async function clearChat(driver) {
  const clear = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//button[contains(@title,'Clear') or contains(@title,'Hreinsa') or contains(.,'Clear') or contains(.,'Hreinsa')]"
      )
    ),
    15000,
    'clear-chat control not found'
  );
  await driver.executeScript('arguments[0].click()', clear);
  await sleep(400);
  const confirm = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//*[@role='dialog' or @role='alertdialog']//button[normalize-space(.)='Clear' or normalize-space(.)='Hreinsa']"
      )
    ),
    15000,
    'clear-chat confirmation not found'
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await sleep(900);
}

async function chatTextarea(driver) {
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  return ta;
}

async function beginTurn(driver, text) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });
  return { ta };
}

async function waitIdle(ta, timeoutMs = 120000) {
  await waitFor(
    async () => (await ta.getAttribute('disabled')) === null,
    timeoutMs,
    'the turn did not finish'
  );
  await sleep(700);
}

async function lastAssistant(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

async function bar(driver) {
  const bars = await driver.findElements(By.css('[data-testid="cloud-consent-bar"]'));
  return bars.length ? bars[0] : null;
}

async function waitBar(driver, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const b = await bar(driver);
    if (b) return b;
    await sleep(150);
  }
  throw new Error('cloud-consent bar did not appear');
}

async function clickBar(driver, testId) {
  const b = await waitBar(driver);
  const button = await b.findElement(By.css(`[data-testid="${testId}"]`));
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', button);
  await driver.executeScript('arguments[0].click()', button);
  await sleep(350);
}

function probeRequests() {
  return mock.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions') && r.probe);
}

const elapsed = () => Date.now();

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });
  await startMockProvider();
  console.log(`[b2-consent] localhost provider on 127.0.0.1:${mock.port}`);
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
      label: 'b2-consent-closure',
      mountTimeoutMs: 90000,
    });
    const driver = session.driver;
    await waitMount(driver);

    await invoke(driver, 'settings_update', {
      data: { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' },
    });
    await driver.executeScript(`
      localStorage.setItem('gunnars-ai-settings', JSON.stringify({
        version: 34,
        state: {
          aiProvider: 'openrouter',
          cloudProvider: 'openai-compatible',
          customEndpointUrl: 'http://127.0.0.1:${mock.port}/v1',
          customEndpointApiKey: 'localhost-scripted',
          customEndpointModel: 'mock-atlas'
        }
      }));
      window.location.reload();`);
    await waitMount(driver);
    await sleep(1200);

    const projectA = await invoke(driver, 'project_create', {
      data: { name: 'B2 Consent Project A', status: 'active' },
    });
    const projectB = await invoke(driver, 'project_create', {
      data: { name: 'B2 Consent Project B', status: 'active' },
    });
    check('isolated projects created', !!projectA?.id && !!projectB?.id, `${projectA?.id} / ${projectB?.id}`);

    const goProject = async (id) => {
      await driver.executeScript(`window.location.hash = '#/projects/${id}?tab=brief';`);
      await sleep(1600);
      await openAtlas(driver);
    };

    // ── A. Nothing is sent before the authorization decision ────────────────
    await goProject(projectA.id);
    await clearChat(driver);
    const aBefore = probeRequests().length;
    const aTurn = await beginTurn(driver, `${PROBE} A1 explain the risers in one sentence`);
    const aBar = await waitBar(driver);
    const aProjectAttr = await aBar.getAttribute('data-cloud-consent-project');
    const aScopeAttr = await aBar.getAttribute('data-cloud-consent-scope');
    const aProjectNameAttr = await aBar.getAttribute('data-cloud-consent-project-name');
    const aProviderAttr = await aBar.getAttribute('data-cloud-consent-provider');
    const aBarText = await aBar.getText();
    const aButtons = await aBar.findElements(By.css('[data-testid^="cloud-consent-"]'));
    const aButtonIds = [];
    for (const element of aButtons) {
      aButtonIds.push(await element.getAttribute('data-testid'));
    }
    check(
      'A: the prompt appears and names the project before any provider request',
      aProjectAttr === projectA.id && probeRequests().length === aBefore,
      `project=${aProjectAttr} provider=${aProviderAttr} probeCalls=${probeRequests().length - aBefore}`
    );
    check(
      'A: the prompt states the ACTUAL authorized scope (project + name)',
      aScopeAttr === 'project' &&
        aProjectNameAttr === 'B2 Consent Project A' &&
        /B2 Consent Project A/.test(aBarText),
      `scope=${aScopeAttr} name=${aProjectNameAttr} text=${aBarText.slice(0, 200)}`
    );
    check(
      'A: the prompt explains that nothing has been sent and offers both scopes',
      /Nothing has been sent to the cloud yet|Ekkert hefur enn verið sent til skýsins/i.test(aBarText) &&
        aButtonIds.includes('cloud-consent-allow-request') &&
        aButtonIds.includes('cloud-consent-allow-conversation') &&
        aButtonIds.includes('cloud-consent-keep-local'),
      aBarText.slice(0, 260)
    );

    await clickBar(driver, 'cloud-consent-allow-request');
    await waitIdle(aTurn.ta);
    const aAnswer = await lastAssistant(driver);
    check(
      'A: "Use cloud for this request" dispatches exactly one request and answers',
      probeRequests().length === aBefore + 1 && aAnswer.includes('CONSENT-ANSWER'),
      `probeCalls=${probeRequests().length - aBefore} answer=${aAnswer.slice(0, 100)}`
    );
    report.turns.push({ id: 'A', answer: aAnswer.slice(0, 500), probeCalls: probeRequests().length - aBefore });

    // ── B. A one-request grant is not a conversation grant ──────────────────
    await clearChat(driver);
    const bBefore = probeRequests().length;
    const bTurn = await beginTurn(driver, `${PROBE} B1 a different question about the site`);
    await waitBar(driver);
    check('B: Clear withdraws the previous grant, so the next content asks again', probeRequests().length === bBefore);
    await clickBar(driver, 'cloud-consent-allow-conversation');
    await waitIdle(bTurn.ta);
    check(
      'B: the conversation scope dispatches the authorized content',
      probeRequests().length === bBefore + 1,
      `probeCalls=${probeRequests().length - bBefore}`
    );

    // ── C. The conversation grant covers the next distinct turn ─────────────
    const cBefore = probeRequests().length;
    const cTurn = await beginTurn(driver, `${PROBE} C1 a third, distinct question`);
    await sleep(1200);
    const cBar = await bar(driver);
    check('C: an active conversation grant needs no second prompt', !cBar);
    await waitIdle(cTurn.ta);
    check(
      'C: the next turn is dispatched under the conversation grant',
      probeRequests().length === cBefore + 1,
      `probeCalls=${probeRequests().length - cBefore}`
    );

    // ── D. Project binding + Keep local ────────────────────────────────────
    await clearChat(driver);
    await goProject(projectB.id);
    const dBefore = probeRequests().length;
    const dTurn = await beginTurn(driver, `${PROBE} D1 a project B question`);
    const dBar = await waitBar(driver);
    const dProjectAttr = await dBar.getAttribute('data-cloud-consent-project');
    check('D: the grant does not cross a project boundary', dProjectAttr === projectB.id, `project=${dProjectAttr}`);
    await clickBar(driver, 'cloud-consent-keep-local');
    await waitIdle(dTurn.ta);
    const dAnswer = await lastAssistant(driver);
    check(
      'D: Keep local sends nothing and says so',
      probeRequests().length === dBefore && /Nothing was sent to the cloud model/i.test(dAnswer),
      `probeCalls=${probeRequests().length - dBefore} answer=${dAnswer.slice(0, 140)}`
    );

    // ── E. Stop while the prompt is open ───────────────────────────────────
    await clearChat(driver);
    await goProject(projectA.id);
    const eBefore = probeRequests().length;
    const eTurn = await beginTurn(driver, `${PROBE} E1 stop before authorizing`);
    await waitBar(driver);
    const stop = await driver.wait(
      until.elementLocated(By.css('button.bg-destructive')),
      15000,
      'Stop control did not appear'
    );
    await driver.executeScript('arguments[0].click()', stop);
    await waitIdle(eTurn.ta, 60000);
    await sleep(600);
    const eBar = await bar(driver);
    check(
      'E: Stop while the prompt is open dispatches nothing and clears it',
      probeRequests().length === eBefore && !eBar,
      `probeCalls=${probeRequests().length - eBefore} bar=${!!eBar}`
    );

    // ── G. Global Atlas: the scope is stated as the WHOLE portfolio ─────────
    // The consent bar used to say "No project scope" for a null project id,
    // which reads as "nothing is in scope" while the payload is portfolio-wide.
    await clearChat(driver);
    await driver.executeScript("window.location.hash = '#/';");
    await sleep(1600);
    await openAtlas(driver);
    const gBefore = probeRequests().length;
    const gTurn = await beginTurn(driver, `${PROBE} G1 a global question`);
    const gBar = await waitBar(driver);
    const gScopeAttr = await gBar.getAttribute('data-cloud-consent-scope');
    const gProjectAttr = await gBar.getAttribute('data-cloud-consent-project');
    const gBarText = await gBar.getText();
    check(
      'G: global Atlas states the ACTUAL portfolio scope, not "no scope"',
      gScopeAttr === 'portfolio' &&
        !gProjectAttr &&
        /All projects \(portfolio scope\)|Öll verkefni \(safnsvið\)/i.test(gBarText),
      `scope=${gScopeAttr} project=${gProjectAttr} text=${gBarText.slice(0, 200)}`
    );
    await clickBar(driver, 'cloud-consent-keep-local');
    await waitIdle(gTurn.ta);
    const gAnswer = await lastAssistant(driver);
    check(
      'G: global Keep local sends nothing and says so',
      probeRequests().length === gBefore && /Nothing was sent to the cloud model/i.test(gAnswer),
      `probeCalls=${probeRequests().length - gBefore} answer=${gAnswer.slice(0, 140)}`
    );

    // ── F. Settings discloses the cloud-egress condition ───────────────────
    await driver.executeScript("window.location.hash = '#/settings';");
    await sleep(1800);
    const settingsText = await driver.executeScript('return document.body.innerText || "";');
    check(
      'F: provider settings disclose permissioned cloud egress',
      /Cloud use is permissioned per content, project, provider, model and endpoint|Skýjanotkun er leyfisskyld fyrir hvert innihald, verkefni, veitanda, líkan og endapunkt/i.test(
        settingsText
      ) &&
        /Atlas asks before any content leaves this machine|Atlas biður um leyfi áður en nokkuð fer út af tækinu|Atlas asks before the first request|Atlas biður um leyfi fyrir fyrstu beiðni/i.test(
          settingsText
        ),
      settingsText.slice(0, 260)
    );

    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    const diff = compareProductionSnapshot(productionBefore, productionAfter);
    check('production data root untouched', !diff.changed, JSON.stringify(diff));
  } catch (error) {
    fatal = error;
    console.error(`[b2-consent] FATAL: ${error && error.stack ? error.stack : error}`);
    check('harness completed without a fatal error', false, String(error?.message ?? error));
  } finally {
    report.finishedAt = new Date().toISOString();
    report.failures = results.filter((r) => !r.ok).length;
    report.mockRequests = mock.requests;
    writeFileSync(join(EVIDENCE, 'atlas-b2-consent-closure.json'), JSON.stringify(report, null, 2));
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    try {
      if (mock.server) await new Promise((resolve) => mock.server.close(resolve));
    } catch {
      /* best effort */
    }
    try {
      rmSync(ROOT, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }

  if (fatal || report.failures > 0) process.exitCode = 1;
}

main();
