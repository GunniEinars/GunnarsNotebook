/**
 * B2 RESIDUAL-01 - standalone-page conversation identity, native acceptance.
 *
 * Reproduces the independent finding on the BUILT application: a standalone
 * `/tasks`, `/rfis` or `/risks` page publishes its open project as
 * `surfaceProjectId`, while the chat panel used to load/clear history with the
 * absent route id. This drives the real WebView2 app, the real controller and
 * the real SQLite conversation store, with a localhost OpenAI-compatible mock
 * (no external inference).
 *
 * Proves:
 *   A. selecting a Project A row on /tasks loads Project A's transcript;
 *   B. the same on /rfis and /risks;
 *   C. a turn is sent under the resolved project and persisted under A, with a
 *      project-scoped consent prompt and an outgoing payload that contains A
 *      history and no B/portfolio marker;
 *   D. reload + restored selection shows the A turn again;
 *   E. switching to B shows only B;
 *   F. clearing A leaves B and the portfolio transcript intact (and A is
 *      durably empty, not deleted);
 *   G. the production data/profile roots are byte-identical before/after.
 *
 * Run: node .e2e-tauri/atlas-b2-standalone-history.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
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
const ROOT = join(os.tmpdir(), `gn_b2_standalone_${process.pid}_${Date.now()}`);
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-10-26-b2-standalone-history');
const CONV = 'default-main-chat';
const ALPHA_NAME = 'B2 Standalone Alpha';
const BRAVO_NAME = 'B2 Standalone Bravo';
const ALPHA_TASK = 'B2 ALPHA TASK UNIQUE';
const BRAVO_TASK = 'B2 BRAVO TASK UNIQUE';
const ALPHA_RFI = 'RFI-991';
const ALPHA_RFI_SUBJECT = 'B2 ALPHA RFI SUBJECT';
const ALPHA_RISK = 'B2 ALPHA RISK UNIQUE';
const ALPHA_MARK = 'ALPHA-HISTORY-MARKER';
const BRAVO_MARK = 'BRAVO-HISTORY-MARKER';
const PORTFOLIO_MARK = 'PORTFOLIO-HISTORY-MARKER';
const TURN_TEXT = 'STANDALONE-ALPHA-TURN: name one primary colour.';
const TURN_ANSWER = 'STANDALONE-ALPHA-ACK';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  mode: 'native WebView2 + real controller/SQLite + localhost provider',
  checks: results,
  providerRequests: [],
  turns: [],
  productionSnapshot: null,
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
    console.error('[b2-standalone] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
}

// ---- localhost scripted provider ------------------------------------------------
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
        mock.requests.push({
          method,
          url,
          at: Date.now(),
          host: req.headers.host,
          stream: body?.stream === true,
          messages: Array.isArray(body?.messages) ? body.messages.length : 0,
          lastUser: lastUserMessage(body).slice(0, 200),
          payload: raw.slice(0, 500_000),
        });
        const content = TURN_ANSWER;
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

// ---- page helpers ---------------------------------------------------------------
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

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(700);
  }
}

async function panelText(driver) {
  return driver.executeScript(
    `const p = document.querySelector('[role="complementary"]'); return p ? p.innerText : '';`
  );
}

async function chatTextarea(driver) {
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  return ta;
}

async function navigate(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(900);
}

async function clickTextCard(driver, text) {
  const clicked = await driver.executeScript(
    `const text = arguments[0];
     const nodes = [...document.querySelectorAll('.cursor-pointer')];
     const hit = nodes.find((n) => (n.innerText || '').includes(text));
     if (!hit) return false;
     hit.scrollIntoView({ block: 'center' });
     hit.click();
     return true;`,
    text
  );
  if (!clicked) throw new Error(`card containing "${text}" not found`);
  await sleep(900);
}

async function clickRfiRow(driver, reference) {
  const clicked = await driver.executeScript(
    `const ref = arguments[0];
     const rows = [...document.querySelectorAll('tr')];
     const hit = rows.find((r) => (r.innerText || '').includes(ref));
     if (!hit) return false;
     hit.scrollIntoView({ block: 'center' });
     hit.click();
     return true;`,
    reference
  );
  if (!clicked) throw new Error(`RFI row ${reference} not found`);
  await sleep(900);
}

async function beginTurn(driver, text) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const start = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 12000, message: 'the turn did not start' });
  return { ta, start };
}

async function waitIdle(ta, timeoutMs = 180000) {
  await waitFor(
    async () => (await ta.getAttribute('disabled')) === null,
    timeoutMs,
    'the turn did not finish'
  );
  await sleep(900);
}

async function readConsentBar(driver) {
  const bar = await driver.wait(
    until.elementLocated(By.css('[data-testid="cloud-consent-bar"]')),
    20000,
    'cloud-consent bar did not appear'
  );
  return driver.executeScript(
    `const b = arguments[0];
     return {
       scope: b.getAttribute('data-cloud-consent-scope'),
       project: b.getAttribute('data-cloud-consent-project'),
       projectName: b.getAttribute('data-cloud-consent-project-name'),
       trigger: b.getAttribute('data-cloud-consent-trigger')
     };`,
    bar
  );
}

async function clickAllowRequest(driver) {
  const allow = await driver.wait(
    until.elementLocated(By.css('[data-testid="cloud-consent-allow-request"]')),
    10000,
    'allow-request control missing'
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', allow);
  await driver.executeScript('arguments[0].click()', allow);
  await sleep(500);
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
  await sleep(500);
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
  await sleep(1200);
}

// ---- SQLite helper --------------------------------------------------------------
function readConversation(id) {
  const db = new DatabaseSync(join(ROOT, 'database', 'gunnars.db'), { readOnly: true });
  try {
    const row = db
      .prepare('SELECT id, project_id, messages FROM ai_conversations WHERE id = ?1')
      .get(id);
    if (!row) return null;
    let messages = [];
    try {
      messages = JSON.parse(String(row.messages ?? '[]'));
    } catch {
      messages = [];
    }
    return { id: row.id, projectId: row.project_id, messages: Array.isArray(messages) ? messages : [] };
  } finally {
    db.close();
  }
}

function messagesText(row) {
  return (row?.messages ?? []).map((m) => String(m?.content ?? '')).join('\n');
}

// ---- main -----------------------------------------------------------------------
async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });
  await startMockProvider();
  console.log(`[b2-standalone] localhost provider on 127.0.0.1:${mock.port}`);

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
      label: 'b2-standalone-history',
      mountTimeoutMs: 90000,
    });
    const driver = session.driver;
    await waitFor(
      async () => await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
      60000,
      'app UI did not mount'
    );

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
      window.location.reload();
    `);
    await waitFor(
      async () => await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
      90000,
      'app UI did not remount after provider override'
    );
    await sleep(1500);

    // Synthetic projects and rows, seeded through the app's own IPC.
    const alpha = await invoke(driver, 'project_create', {
      data: { name: ALPHA_NAME, status: 'active' },
    });
    const bravo = await invoke(driver, 'project_create', {
      data: { name: BRAVO_NAME, status: 'active' },
    });
    check('Project A and Project B created', !!alpha?.id && !!bravo?.id, `${alpha?.id} / ${bravo?.id}`);

    await invoke(driver, 'task_create', {
      data: { projectId: alpha.id, title: ALPHA_TASK, status: 'todo' },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: bravo.id, title: BRAVO_TASK, status: 'todo' },
    });
    await invoke(driver, 'rfi_create', {
      data: { projectId: alpha.id, rfiNo: ALPHA_RFI, subject: ALPHA_RFI_SUBJECT, status: 'submitted' },
    });
    await invoke(driver, 'risk_create', {
      data: { projectId: alpha.id, title: ALPHA_RISK, status: 'open', likelihood: 3, impact: 3, riskScore: 9 },
    });
    check('synthetic task/RFI/risk rows created', true);

    // Durable transcripts: one per project identity, plus the explicit portfolio.
    const seedConversation = async (id, projectId, marker) => {
      await invoke(driver, 'conversation_save', {
        data: {
          id,
          projectId,
          messages: [
            { role: 'user', kind: 'user', content: `${marker} user`, projectId },
            { role: 'assistant', kind: 'assistant', content: `${marker} assistant`, projectId },
          ],
        },
      });
    };
    await seedConversation(`${CONV}::${alpha.id}`, alpha.id, ALPHA_MARK);
    await seedConversation(`${CONV}::${bravo.id}`, bravo.id, BRAVO_MARK);
    await invoke(driver, 'conversation_save', {
      data: {
        id: CONV,
        projectId: null,
        messages: [{ role: 'user', kind: 'user', content: PORTFOLIO_MARK }],
      },
    });
    check('per-project and portfolio conversations seeded', true);

    // A. Standalone /tasks, select the Project A row, open Atlas.
    await navigate(driver, '#/tasks');
    await waitFor(
      async () => (await driver.getPageSource()).includes(ALPHA_TASK),
      30000,
      'A task row did not render'
    );
    await clickTextCard(driver, ALPHA_TASK);
    await openAtlas(driver);
    await waitFor(
      async () => (await panelText(driver)).includes(ALPHA_MARK),
      20000,
      'Project A history did not load on /tasks'
    );
    let panel = await panelText(driver);
    check('/tasks A row loads Project A history', panel.includes(ALPHA_MARK), '');
    check('/tasks A view excludes B history', !panel.includes(BRAVO_MARK));
    check('/tasks A view excludes portfolio history', !panel.includes(PORTFOLIO_MARK));

    // B. A real turn: pin project A, project-scoped consent, real controller + SQLite.
    const { ta } = await beginTurn(driver, TURN_TEXT);
    const consent = await readConsentBar(driver);
    report.turns.push({ consent, turn: TURN_TEXT });
    check(
      'consent is project-scoped and names Project A',
      consent.scope === 'project' && consent.project === alpha.id && consent.projectName === ALPHA_NAME,
      JSON.stringify(consent)
    );
    await clickAllowRequest(driver);
    await waitIdle(ta);
    await waitFor(
      async () => (await panelText(driver)).includes(TURN_ANSWER),
      60000,
      'the model answer did not render'
    );
    panel = await panelText(driver);
    check('the turn renders after authorization', panel.includes(TURN_ANSWER));

    const providerTurn = mock.requests.filter((r) => r.url.endsWith('/chat/completions')).at(-1);
    report.providerRequests.push(providerTurn);
    const payload = String(providerTurn?.payload ?? '');
    check('provider request is the localhost mock', providerTurn?.host?.startsWith('127.0.0.1:'), providerTurn?.host ?? 'none');
    check('outgoing payload carries Project A history', payload.includes(ALPHA_MARK));
    check('outgoing payload carries no Project B history', !payload.includes(BRAVO_MARK));
    check('outgoing payload carries no portfolio history', !payload.includes(PORTFOLIO_MARK));

    let alphaRow = readConversation(`${CONV}::${alpha.id}`);
    check(
      'the turn is persisted under Project A with the answer',
      messagesText(alphaRow).includes(TURN_TEXT) && messagesText(alphaRow).includes(TURN_ANSWER),
      `${alphaRow?.messages?.length ?? 0} messages`
    );
    check('Project B transcript was not written by the A turn', messagesText(readConversation(`${CONV}::${bravo.id}`)) === `${BRAVO_MARK} user\n${BRAVO_MARK} assistant`);
    check('portfolio transcript was not written by the A turn', messagesText(readConversation(CONV)) === PORTFOLIO_MARK);

    // C. Reload, restore the A selection, and verify the durable turn returns.
    await driver.executeScript('window.location.reload()');
    await waitFor(
      async () => await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
      90000,
      'app UI did not remount after reload'
    );
    await sleep(1200);
    await navigate(driver, '#/tasks');
    await waitFor(
      async () => (await driver.getPageSource()).includes(ALPHA_TASK),
      30000,
      'A task row did not render after reload'
    );
    await clickTextCard(driver, ALPHA_TASK);
    await openAtlas(driver);
    await waitFor(
      async () => (await panelText(driver)).includes(TURN_ANSWER),
      30000,
      'the persisted A turn did not reappear after reload'
    );
    check('reload + restored A selection restores the A turn', (await panelText(driver)).includes(TURN_ANSWER));

    // D. Switch to Project B through the same standalone page.
    await clickTextCard(driver, ALPHA_TASK); // deselect A
    await clickTextCard(driver, BRAVO_TASK);
    await waitFor(
      async () => (await panelText(driver)).includes(BRAVO_MARK),
      20000,
      'Project B history did not load'
    );
    panel = await panelText(driver);
    check('switching to Project B shows only B', panel.includes(BRAVO_MARK) && !panel.includes(ALPHA_MARK) && !panel.includes(TURN_ANSWER));

    // E. Return to A.
    await clickTextCard(driver, BRAVO_TASK); // deselect B
    await clickTextCard(driver, ALPHA_TASK);
    await waitFor(
      async () => (await panelText(driver)).includes(TURN_ANSWER),
      20000,
      'Project A history did not return'
    );
    check('returning to A restores A and its turn', (await panelText(driver)).includes(ALPHA_MARK) && (await panelText(driver)).includes(TURN_ANSWER));

    // F. Focused coverage for the other standalone page types.
    await navigate(driver, '#/rfis');
    await waitFor(
      async () => (await driver.getPageSource()).includes(ALPHA_RFI),
      30000,
      'A RFI row did not render'
    );
    await clickRfiRow(driver, ALPHA_RFI);
    await waitFor(
      async () => (await panelText(driver)).includes(ALPHA_MARK),
      20000,
      'Project A history did not load on /rfis'
    );
    check('/rfis A row loads Project A history', (await panelText(driver)).includes(ALPHA_MARK));

    await navigate(driver, '#/risks');
    await waitFor(
      async () => (await driver.getPageSource()).includes(ALPHA_RISK),
      30000,
      'A risk row did not render'
    );
    await clickTextCard(driver, ALPHA_RISK);
    await waitFor(
      async () => (await panelText(driver)).includes(ALPHA_MARK),
      20000,
      'Project A history did not load on /risks'
    );
    check('/risks A row loads Project A history', (await panelText(driver)).includes(ALPHA_MARK));

    // G. Clear only Project A.
    await navigate(driver, '#/tasks');
    await waitFor(
      async () => (await driver.getPageSource()).includes(ALPHA_TASK),
      30000,
      'A task row did not render for clear'
    );
    await clickTextCard(driver, ALPHA_TASK);
    await waitFor(
      async () => (await panelText(driver)).includes(ALPHA_MARK),
      20000,
      'Project A history did not load for clear'
    );
    await clearChat(driver);
    await sleep(1000);
    panel = await panelText(driver);
    check('clear removes A from the UI', !panel.includes(ALPHA_MARK) && !panel.includes(TURN_ANSWER));
    check('clear does not reveal B or portfolio in the UI', !panel.includes(BRAVO_MARK) && !panel.includes(PORTFOLIO_MARK));

    alphaRow = readConversation(`${CONV}::${alpha.id}`);
    check('Project A transcript is durably EMPTY after clear', !!alphaRow && alphaRow.messages.length === 0, `${alphaRow?.messages?.length ?? 'missing'} messages`);
    check('Project B transcript survives the A clear', messagesText(readConversation(`${CONV}::${bravo.id}`)) === `${BRAVO_MARK} user\n${BRAVO_MARK} assistant`);
    check('portfolio transcript survives the A clear', messagesText(readConversation(CONV)) === PORTFOLIO_MARK);

    await clickTextCard(driver, ALPHA_TASK); // deselect A
    await clickTextCard(driver, BRAVO_TASK);
    await waitFor(
      async () => (await panelText(driver)).includes(BRAVO_MARK),
      20000,
      'Project B history did not survive the A clear'
    );
    check('Project B is still visible after clearing A', (await panelText(driver)).includes(BRAVO_MARK));

    await navigate(driver, '#/dashboard');
    await openAtlas(driver);
    await waitFor(
      async () => (await panelText(driver)).includes(PORTFOLIO_MARK),
      20000,
      'portfolio history did not return on a non-project page'
    );
    check('portfolio conversation is intact after clearing A', (await panelText(driver)).includes(PORTFOLIO_MARK));

    const productionAfter = collectProductionSnapshot();
    const comparison = compareProductionSnapshot(productionBefore, productionAfter);
    report.productionSnapshot.after = productionAfter;
    report.productionSnapshot.comparison = comparison;
    check('production data root unchanged', !comparison.dataChanged);
    check('production profile root unchanged', !comparison.localChanged);

    const failures = results.filter((r) => !r.ok);
    report.summary = { total: results.length, passed: results.length - failures.length, failed: failures.length };
    console.log(`\n[b2-standalone] ${report.summary.passed}/${report.summary.total} passed`);
    if (failures.length) {
      console.error('Failures:');
      for (const f of failures) console.error(`  - ${f.name}${f.detail ? `: ${f.detail}` : ''}`);
      process.exitCode = 1;
    }
  } catch (error) {
    fatal = error instanceof Error ? error.stack || error.message : String(error);
    console.error('[b2-standalone] FATAL:', fatal);
    process.exitCode = 1;
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best-effort */
    }
    try {
      await new Promise((resolve) => (mock.server ? mock.server.close(resolve) : resolve()));
    } catch {
      /* best-effort */
    }
    report.finishedAt = new Date().toISOString();
    report.fatal = fatal;
    writeFileSync(join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`[b2-standalone] report: ${join(EVIDENCE, 'report.json')}`);
    if (!process.env.KEEP_B2_STANDALONE) {
      try {
        rmSync(ROOT, { recursive: true, force: true });
      } catch {
        /* best-effort */
      }
    }
    // The WebDriver/mock-server handles can outlive the scenario even after a
    // clean quit; the report is already on disk, so exit explicitly.
    process.exit(process.exitCode ?? 0);
  }
}

main();
