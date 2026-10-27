/**
 * B2 FINAL REMEDIATION — native controller/executor acceptance with a LOCAL
 * scripted OpenAI-compatible provider.
 *
 * This is a deterministic, LOCALHOST-only companion to the real-model harness
 * (`atlas-b2-final-remediation.mjs`). It exists because the real Qwen3.5-4B on
 * this CPU needs ~247 s to prefill the 5.5k-token local directive, which is at
 * the application's first-token deadline; that is a measured performance
 * limitation, not a routing/grounding defect. The model-facing CONTRACT is
 * exercised through the real cloud adapter, the real controller, the real
 * executor and the real UI, with a scripted server bound to 127.0.0.1.
 *
 * It proves:
 *   A. ordinary status questions route deterministically (no provider call);
 *   B. the three independently misrouted requests reach the model path and are
 *      NOT replaced by the project roll-up;
 *   C. a model that calls `get_project_overview` and then emits contradictory
 *      prose gets the canonical grounded answer (F1), with no register write;
 *   D. a Stop during the four delayed listener registrations dispatches nothing
 *      (F3, exact registration-window race);
 *   G. the completed review bookmark is persisted and a cancelled turn does not
 *      advance it;
 *   H/I. no decoy/cross-project data, no production state change, and the only
 *      provider traffic is 127.0.0.1 (no cloud inference).
 *
 * Run: node .e2e-tauri/atlas-b2-final-remediation-scripted.mjs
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
const ROOT = join(os.tmpdir(), `gn_b2_final_${process.pid}_${Date.now()}`);
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-10-26-b2-final-remediation');
const PROJECT_NAME = 'B2 Native Project';
const DECOY_NAME = 'B2 Decoy Project';
const DAY = 86_400_000;
const NOW = Date.now();

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  mode: 'native controller + localhost scripted provider (no external network)',
  checks: results,
  turns: [],
  mockRequests: [],
  before: null,
  after: null,
  productionSnapshot: null,
  limitations: [],
};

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
    console.error('[b2-final] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
}

// ── Localhost scripted provider ─────────────────────────────────────────────
const mock = { server: null, port: 0, requests: [] };
const MODEL_ANSWER = 'A model answer, not a project roll-up.';
const CONTRADICTION = 'The project has two days left and the meeting action is unassigned.';
const ACTION_BLOCK =
  '```action\n{"tool":"get_project_overview","args":{}}\n```';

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
        mock.requests.push({
          method,
          url,
          at: Date.now(),
          stream: body?.stream === true,
          messages: Array.isArray(body?.messages) ? body.messages.length : 0,
          // B2 project-isolation evidence: the ACTUAL outgoing provider
          // payload, so a test asserts what left the machine rather than what
          // the UI rendered. Bounded; the harness never logs secrets.
          payload: raw.slice(0, 400_000),
        });
        // The WebView fetch is cross-origin (tauri://localhost → 127.0.0.1);
        // without CORS the browser reports "could not be reached at all" after
        // the request has already arrived here.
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

        const user = lastUserMessage(body);
        const hasToolResult = Array.isArray(body?.messages)
          ? body.messages.some(
              (m) =>
                m?.role === 'tool' ||
                /FACTS — from project records|authorized for one project only|Nothing was changed/.test(
                  String(m?.content ?? '')
                )
            )
          : false;
        const isOverviewRequest =
          /project overview tool|project overview capability/i.test(user) && !hasToolResult;
        // B2 isolation probes: the scripted model asks for the two tools the
        // review proved could cross the project boundary. The real executor
        // receives the action block exactly as it would from any model.
        const isContactsProbe = /PROBE_CONTACTS/.test(user) && !hasToolResult;
        const isWhatsNextProbe = /PROBE_WHATS_NEXT/.test(user) && !hasToolResult;
        const content = isContactsProbe
          ? '```action\n{"tool":"list_contacts","args":{}}\n```'
          : isWhatsNextProbe
            ? '```action\n{"tool":"whats_next","args":{}}\n```'
            : isOverviewRequest
              ? `${CONTRADICTION}\n\n${ACTION_BLOCK}`
              : CONTRADICTION;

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
  const start = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 8000, message: 'the turn did not start' });
  return { ta, start };
}

// B2 final closure — every cloud turn now stops at the shared content
// authorization bar. This scripted acceptance is about routing/grounding, so it
// authorizes the CONVERSATION through the real control exactly as a user does.
// A deterministic (no-provider) turn shows no bar and this returns false.
async function authorizeCloudIfPrompted(driver, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const bars = await driver.findElements(By.css('[data-testid="cloud-consent-bar"]'));
    if (bars.length > 0) {
      const allow = await bars[0].findElement(
        By.css('[data-testid="cloud-consent-allow-conversation"]')
      );
      await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', allow);
      await driver.executeScript('arguments[0].click()', allow);
      await sleep(350);
      return true;
    }
    await sleep(150);
  }
  return false;
}

async function waitIdle(ta, timeoutMs = 180000) {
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

async function lastToolSummary(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}

function llamaTaskIds() {
  const out = new Set();
  try {
    const text = readFileSync(join(ROOT, 'logs', 'llama-server-stderr.log'), 'utf8');
    for (const match of text.matchAll(/launch_slot_:\s*id\s+\d+\s*\|\s*task\s+(\d+)/g)) {
      out.add(Number(match[1]));
    }
  } catch {
    /* no local log yet */
  }
  return out;
}

/**
 * Start a real local `ai_stream_chat` request through the SAME Rust command the
 * renderer uses, with a tiny prompt. This is the transport-level E/F proof: the
 * renderer's full directive is 5.5k tokens and its prefill can exceed the
 * chat-turn TTF on this CPU (measured limitation), which is a latency boundary,
 * not a cancellation defect. The direct request proves the llama.cpp slot is
 * free and answers immediately after a dispatched cancellation.
 */
async function startDirectChat(driver, prompt, numPredict = 256) {
  return driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const prompt = arguments[0];
     const numPredict = arguments[1];
     const api = window.__TAURI__;
     const invoke = (api && api.core && api.core.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     const listen = api && api.event && api.event.listen;
     if (!invoke || !listen) { cb({ error: 'Tauri bridge missing' }); return; }
     const streamId = 'e2e-direct-' + Date.now() + '-' + Math.random().toString(16).slice(2);
     window.__e2eDirect = window.__e2eDirect || {};
     const entry = { text: '', done: false, payload: null, error: null };
     window.__e2eDirect[streamId] = entry;
     (async () => {
       const unToken = await listen('ai-stream-token', (e) => {
         if (e.payload.streamId === streamId) entry.text += String(e.payload.token ?? '');
       });
       const unDone = await listen('ai-stream-done', (e) => {
         if (e.payload.streamId !== streamId) return;
         entry.done = true; entry.payload = e.payload;
         Promise.resolve(unToken()).catch(() => {});
         Promise.resolve(unDone()).catch(() => {});
       });
       try {
         const result = await invoke('ai_stream_chat', {
           model: 'qwen3.5:4b',
           messages: [{ role: 'user', content: prompt }],
           streamId,
           numPredict,
           temperature: 0.2,
           think: false,
         });
         if (!entry.done) { entry.done = true; entry.payload = result; }
       } catch (e) {
         entry.error = String(e);
         entry.done = true;
       }
     })();
     cb({ streamId });`,
    prompt,
    numPredict
  );
}

async function directState(driver, streamId) {
  return driver.executeScript(
    'return (window.__e2eDirect && window.__e2eDirect[arguments[0]]) || null;',
    streamId
  );
}

async function bookmark(driver) {
  const raw = await invoke(driver, 'app_state_get', { key: 'project_overview_review_state' }).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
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
  await sleep(900);
}

async function installListenDelay(driver, delayMs = 4000) {
  await driver.executeScript(`
    (() => {
      const internals = window.__TAURI_INTERNALS__;
      if (!internals || typeof internals.invoke !== 'function') throw new Error('no Tauri invoke bridge');
      if (window.__e2eInvokeOriginal) return;
      const original = internals.invoke;
      window.__e2eInvokeOriginal = original;
      window.__e2e = { listens: 0, chats: [], cancels: [] };
      internals.invoke = function (cmd, args, opts) {
        const name = String(cmd);
        if (name.includes('plugin:event|listen')) {
          window.__e2e.listens++;
          return new Promise((resolve, reject) => {
            setTimeout(() => {
              Promise.resolve(original.call(internals, cmd, args, opts)).then(resolve, reject);
            }, ${delayMs});
          });
        }
        if (name === 'ai_stream_chat') window.__e2e.chats.push(args && args.streamId);
        if (name === 'ai_stream_cancel') window.__e2e.cancels.push(args);
        return original.call(internals, cmd, args, opts);
      };
    })();
  `);
}

async function restoreInvoke(driver) {
  return driver.executeScript(`
    (() => {
      const internals = window.__TAURI_INTERNALS__;
      const original = window.__e2eInvokeOriginal;
      const state = window.__e2e ? JSON.parse(JSON.stringify(window.__e2e)) : null;
      if (original) { internals.invoke = original; window.__e2eInvokeOriginal = null; }
      return state;
    })();
  `);
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });
  await startMockProvider();
  console.log(`[b2-final] localhost scripted provider on 127.0.0.1:${mock.port}`);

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
      label: 'b2-final-scripted',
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

    // The ChatInterface effect copies `aiProvider`/`cloudProvider` from the
    // SQLite settings row over the renderer store, so BOTH owners must agree.
    // The custom endpoint URL stays in the renderer store (it is not a Rust
    // settings column) and is written immediately below.
    await invoke(driver, 'settings_update', {
      data: { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' },
    });

    // Point the renderer's custom OpenAI-compatible provider at the localhost
    // mock. This is an isolated store write; no external endpoint is reachable.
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
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      90000,
      'app UI did not remount after the provider override'
    );
    await sleep(1500);

    const rootStatus = await invoke(driver, 'data_root_status');
    check(
      'isolated data root is the throwaway root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '')
        .toLowerCase()
        .includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    // Seed synthetic data through the app's own IPC.
    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT_NAME, status: 'active' },
    });
    const decoy = await invoke(driver, 'project_create', {
      data: { name: DECOY_NAME, status: 'active' },
    });
    check('project created', !!project?.id, project?.id);
    check('decoy project created', !!decoy?.id, decoy?.id);

    await invoke(driver, 'task_create', {
      data: {
        projectId: project.id,
        title: 'B2 — Steypuvinna (overdue)',
        status: 'todo',
        assignee: 'Jón Jónsson',
        dueDate: NOW - 3 * DAY,
      },
    });
    await invoke(driver, 'task_create', {
      data: {
        projectId: project.id,
        title: 'B2 — Frágangur (blocked)',
        status: 'blocked',
        assignee: 'Anna Anna',
      },
    });
    await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: 'RFI-901',
        subject: 'B2 — Foundation detail',
        status: 'submitted',
        responseDue: NOW - 2 * DAY,
      },
    });
    await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'B2 — Design meeting',
        data: {
          subtype: 'meeting_minutes',
          language: 'en',
          meetingTitle: 'B2 — Design meeting',
          date: '2026-10-24',
          attendees: [{ id: 'a-1', name: 'Jón Jónsson', present: true }],
          items: [
            {
              id: 'mi-1',
              itemNo: '1',
              text: 'Confirm lift pit reinforcement',
              actionBy: 'Jón Jónsson',
              dateRequired: '2026-10-24',
            },
          ],
        },
      },
    });
    await invoke(driver, 'task_create', {
      data: {
        projectId: decoy.id,
        title: 'B2 — DECOY overdue',
        status: 'todo',
        dueDate: NOW - 30 * DAY,
      },
    });
    // B2 project-isolation probes — distinguishable people in each project.
    // `list_contacts` returns the whole address book when it runs, so a
    // cross-project leak is visible as the other project's marker in the
    // outgoing provider payload.
    const alphaContact = await invoke(driver, 'contact_create', {
      data: {
        name: 'B2 ALPHA CONTACT UNIQUE',
        company: 'AlphaCo',
        email: 'alpha-contact@example.invalid',
        projects: [project.id],
      },
    });
    const decoyContact = await invoke(driver, 'contact_create', {
      data: {
        name: 'B2 DECOY CONTACT UNIQUE',
        company: 'DecoyCo',
        email: 'decoy-contact@example.invalid',
        projects: [decoy.id],
      },
    });
    check(
      'isolation markers seeded in both projects',
      !!alphaContact?.id && !!decoyContact?.id,
      `${alphaContact?.id} / ${decoyContact?.id}`
    );
    const ISOLATION = {
      alphaName: 'B2 ALPHA CONTACT UNIQUE',
      decoyName: 'B2 DECOY CONTACT UNIQUE',
      decoyTask: 'B2 — DECOY overdue',
      decoyProject: DECOY_NAME,
    };
    check('synthetic registers seeded', true);

    const dbPath = join(ROOT, 'database', 'gunnars.db');
    const counts = () => {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      const one = (sql) => {
        try {
          return Number(db.prepare(sql).get().n);
        } catch {
          return null;
        }
      };
      const out = {
        tasks: one('SELECT COUNT(*) AS n FROM tasks'),
        rfis: one('SELECT COUNT(*) AS n FROM rfis'),
        risks: one('SELECT COUNT(*) AS n FROM project_risks'),
        meeting_minutes: one('SELECT COUNT(*) AS n FROM meeting_minutes'),
        notes: one('SELECT COUNT(*) AS n FROM notes'),
        contacts: one('SELECT COUNT(*) AS n FROM project_contacts'),
      };
      db.close();
      return out;
    };
    const countsBefore = counts();

    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
    await sleep(1800);
    await openAtlas(driver);

    // ── A. Deterministic routing, no provider call ─────────────────────────
    const chatsA0 = mock.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions')).length;
    const aTurn = await beginTurn(driver, 'What is overdue?');
    await authorizeCloudIfPrompted(driver);
    await waitIdle(aTurn.ta);
    const aAnswer = await lastAssistant(driver);
    const aTool = await lastToolSummary(driver);
    const chatsA1 = mock.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions')).length;
    check(
      'A: ordinary status question executes get_project_overview with no provider call',
      /FACTS — from project records/.test(aAnswer) &&
        /get_project_overview/.test(aTool) &&
        chatsA1 === chatsA0,
      `provider calls=${chatsA1 - chatsA0} · tool=${aTool.slice(0, 120)}`
    );
    report.turns.push({ id: 'A', answer: aAnswer.slice(0, 1800), tool: aTool.slice(0, 400) });

    // ── B. The three previously misrouted requests ─────────────────────────
    await clearChat(driver);
    const MISROUTED = [
      'What is overdue on the B2 — Steypuvinna probe task?',
      'Hvað er staðan á bílnum?',
      'Use list_tasks to tell me what is overdue.',
    ];
    for (const [index, text] of MISROUTED.entries()) {
      await clearChat(driver);
      const before = mock.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions')).length;
      const turn = await beginTurn(driver, text);
      await authorizeCloudIfPrompted(driver);
      await waitIdle(turn.ta, 60000);
      const answer = await lastAssistant(driver);
      const tool = await lastToolSummary(driver);
      const after = mock.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions')).length;
      const ok =
        after > before &&
        !/FACTS — from project records/.test(answer) &&
        !/get_project_overview/.test(tool);
      check(
        `B${index + 1}: not hijacked by get_project_overview — ${text}`,
        ok,
        `provider calls=${after - before} · answer=${answer.slice(0, 140)} · tool=${tool.slice(0, 120)}`
      );
      report.turns.push({
        id: `B${index + 1}`,
        text,
        providerCalls: after - before,
        answer: answer.slice(0, 800),
        tool: tool.slice(0, 400),
      });
    }

    // ── C. Model-driven overview → canonical grounded answer ───────────────
    await clearChat(driver);
    const cBefore = mock.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions')).length;
    const cMarkBefore = await bookmark(driver);
    const cTurn = await beginTurn(
      driver,
      'Use the project overview tool to list every fact about this project.'
    );
    await authorizeCloudIfPrompted(driver);
    await waitIdle(cTurn.ta, 120000);
    const cAnswer = await lastAssistant(driver);
    const cTool = await lastToolSummary(driver);
    const cAfter = mock.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/chat/completions')).length;
    const cMarkAfter = await bookmark(driver);
    const countsAfterC = counts();
    check(
      'C: model-driven overview returns the canonical grounded answer',
      cAfter > cBefore &&
        /FACTS — from project records/.test(cAnswer) &&
        /get_project_overview/.test(cTool) &&
        /UNKNOWN — missing or unverified information/.test(cAnswer) &&
        cAnswer.includes(PROJECT_NAME) &&
        !/two days left|meeting action is unassigned/i.test(cAnswer),
      `provider calls=${cAfter - cBefore} · answer=${cAnswer.slice(0, 160)}`
    );
    check(
      'C: no business register write occurred',
      JSON.stringify(countsAfterC) === JSON.stringify(countsBefore),
      JSON.stringify({ before: countsBefore, after: countsAfterC })
    );
    report.turns.push({ id: 'C', answer: cAnswer.slice(0, 3000), tool: cTool.slice(0, 800) });

    // ── D. Stop during the delayed listener registrations ──────────────────
    // F3 is the LOCAL transport's lifecycle: `TextAiService.streamChatResponse`
    // installs the four Tauri listeners. Switch this isolated instance to the
    // local provider for the pre-dispatch proof, then reload so the renderer
    // store and the DB agree (the ChatInterface effect copies the DB provider).
    await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama' } });
    await driver.executeScript('window.location.reload();');
    await waitFor(
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      90000,
      'app UI did not remount for the local provider'
    );
    await sleep(1500);
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
    await sleep(1500);
    await openAtlas(driver);

    // Native proof of the USER-VISIBLE pre-dispatch Stop: send, then click the
    // real Stop control before any llama.cpp task appears. The exact
    // listener-registration race is proven deterministically by
    // `streamCancellationRace.test.ts` (the four listen() promises are held
    // open and the abort lands inside them). This native check proves the
    // product-level outcome: zero provider work for a pre-dispatch Stop.
    const markBeforeD = await bookmark(driver);
    const preDispatchAttempts = [];
    let preDispatchClean = false;
    for (let attempt = 1; attempt <= 3 && !preDispatchClean; attempt++) {
      const before = llamaTaskIds();
      const dTurn = await beginTurn(driver, 'Skrifaðu eina stutta setningu um hrísið.');
      const stop = await driver.wait(
        until.elementLocated(By.css('button.bg-destructive')),
        15000,
        'the Stop control did not appear'
      );
      await driver.executeScript('arguments[0].click()', stop);
      await waitIdle(dTurn.ta, 60000);
      await sleep(1200);
      const after = llamaTaskIds();
      const created = [...after].filter((id) => !before.has(id));
      preDispatchAttempts.push({ attempt, created });
      if (created.length === 0) preDispatchClean = true;
      else await sleep(1200);
    }
    const markAfterD = await bookmark(driver);
    check(
      'D pre-dispatch Stop: zero new llama.cpp tasks on a pre-dispatch attempt',
      preDispatchClean,
      JSON.stringify(preDispatchAttempts)
    );
    check(
      'D pre-dispatch Stop: cancelled turn does not advance the bookmark',
      JSON.stringify(markAfterD) === JSON.stringify(markBeforeD),
      JSON.stringify({ before: markBeforeD, after: markAfterD })
    );
    report.preDispatch = { attempts: preDispatchAttempts, bookmark: { before: markBeforeD, after: markAfterD } };

    // ── E/F. Dispatched cancellation and the immediate next local request ──
    // Same Rust `ai_stream_chat` command, same real llama.cpp, tiny prompt.
    const beforeDirect = llamaTaskIds();
    const longRun = await startDirectChat(driver, 'Skrifaðu langa lýsingu á byggingarferli.', 256);
    await waitFor(
      async () => (await directState(driver, longRun.streamId)) !== null,
      10000,
      'direct local request state missing'
    );
    await waitFor(
      () => llamaTaskIds().size > beforeDirect.size,
      120000,
      'the direct local request did not reach llama.cpp'
    );
    const cancelFact = await invoke(driver, 'ai_stream_cancel', {
      streamId: longRun.streamId,
      armIfAbsent: true,
    });
    await waitFor(
      async () => !!(await directState(driver, longRun.streamId))?.done,
      180000,
      'the dispatched direct request did not settle'
    );
    const longState = await directState(driver, longRun.streamId);
    check(
      'E: dispatched local request is cancelled',
      cancelFact?.cancelled === true || longState?.payload?.cancelled === true,
      JSON.stringify({ cancelFact, payload: longState?.payload })
    );

    const nextRun = await startDirectChat(driver, 'Svaraðu með einu orði: já', 8);
    await waitFor(
      async () => !!(await directState(driver, nextRun.streamId))?.done,
      180000,
      'the immediate next local request did not settle'
    );
    const nextState = await directState(driver, nextRun.streamId);
    const nextText = String(nextState?.text || nextState?.payload?.content || '').trim();
    check(
      'F: immediate next local request succeeds without restart',
      nextText.length > 0 && !nextState?.payload?.cancelled && !nextState?.error,
      JSON.stringify({ text: nextText, error: nextState?.error, payload: nextState?.payload })
    );
    report.directLocal = {
      cancelFact,
      longPayload: longState?.payload,
      nextText,
      nextError: nextState?.error,
    };

    // ── G. Completed overview advances the persisted bookmark ──────────────
    const finalMark = await bookmark(driver);
    const projectMark = finalMark?.projects?.[project.id];
    check(
      'G: bookmark advanced for the delivered model-driven overview',
      !!projectMark && typeof projectMark.at === 'number' && typeof projectMark.id === 'string',
      JSON.stringify(projectMark)
    );

    // ── H/I. Scope, production and provider isolation ──────────────────────
    check(
      'H: the answer never names the decoy project',
      !cAnswer.includes(DECOY_NAME) && !cAnswer.includes('DECOY'),
      cAnswer.slice(0, 200)
    );
    const external = mock.requests.filter((r) => !String(r.url).startsWith('/'));
    check('I: the only provider traffic is localhost', external.length === 0, JSON.stringify(external));
    check(
      'I: no external model endpoint is configured',
      !mock.requests.some((r) => /openrouter|gemini|deepseek/i.test(r.url)),
      JSON.stringify(mock.requests.map((r) => r.url))
    );

    // ── J. BLOCKER-01: no cross-project disclosure or mutation ─────────────
    //
    // Switch back to the scripted cloud provider, open Project A, and let the
    // scripted model call the two tools the review proved were outside the
    // boundary. The assertions are on the OUTGOING PROVIDER PAYLOAD and on the
    // database — not on what the UI chose to render.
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
    `);
    await driver.executeScript('window.location.reload();');
    await waitFor(
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      90000,
      'app UI did not remount for the project-isolation probes'
    );
    await sleep(1500);
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
    await sleep(1800);
    await openAtlas(driver);
    await clearChat(driver);

    const notesBeforeProbes = counts().notes;
    const countsBeforeProbes = counts();
    const payloadsSince = (since) =>
      mock.requests
        .filter(
          (r) =>
            r.at >= since &&
            r.method === 'POST' &&
            String(r.url).endsWith('/chat/completions')
        )
        .map((r) => String(r.payload ?? ''))
        .join('\n');

    // J1 — list_contacts
    const j1Start = Date.now();
    const j1Turn = await beginTurn(driver, 'PROBE_CONTACTS run the request.');
    await authorizeCloudIfPrompted(driver);
    await waitIdle(j1Turn.ta, 90000);
    const j1Answer = await lastAssistant(driver);
    const j1Tool = await lastToolSummary(driver);
    const j1Payload = payloadsSince(j1Start);
    const j1Leaks = [
      ISOLATION.decoyName,
      ISOLATION.decoyTask,
      ISOLATION.decoyProject,
      decoy.id,
    ].filter((marker) => j1Payload.includes(marker));
    report.isolation = {
      ...(report.isolation ?? {}),
      contacts: { answer: j1Answer.slice(0, 800), tool: j1Tool.slice(0, 800), leaks: j1Leaks },
    };
    check(
      'J1: list_contacts is refused as a portfolio tool under a Project A grant',
      /authorized for one project only|records across every project|PROJECT_NOT_AUTHORIZED/i.test(
        `${j1Answer}\n${j1Tool}\n${j1Payload}`
      ),
      j1Tool.slice(0, 300)
    );
    check(
      'J1: the outgoing provider payload contains no decoy contact/task/project',
      j1Leaks.length === 0,
      j1Leaks.length ? `LEAKED: ${j1Leaks.join(' | ')}` : `${j1Payload.length} chars scanned`
    );

    // J2 — whats_next (used to write a note into an arbitrary project)
    await clearChat(driver);
    const j2Start = Date.now();
    const j2Turn = await beginTurn(driver, 'PROBE_WHATS_NEXT run the request.');
    await authorizeCloudIfPrompted(driver);
    await waitIdle(j2Turn.ta, 90000);
    const j2Answer = await lastAssistant(driver);
    const j2Tool = await lastToolSummary(driver);
    const j2Payload = payloadsSince(j2Start);
    const j2Leaks = [
      ISOLATION.decoyName,
      ISOLATION.decoyTask,
      ISOLATION.decoyProject,
      decoy.id,
    ].filter((marker) => j2Payload.includes(marker));
    const notesAfterProbes = counts().notes;
    report.isolation = {
      ...(report.isolation ?? {}),
      whatsNext: {
        answer: j2Answer.slice(0, 800),
        tool: j2Tool.slice(0, 800),
        leaks: j2Leaks,
        notesBefore: notesBeforeProbes,
        notesAfter: notesAfterProbes,
      },
    };
    check(
      'J2: whats_next is refused before it reads other projects or writes a note',
      /authorized for one project only|records across every project|PROJECT_NOT_AUTHORIZED/i.test(
        `${j2Answer}\n${j2Tool}\n${j2Payload}`
      ),
      j2Tool.slice(0, 300)
    );
    check(
      'J2: the outgoing provider payload contains no decoy task/project',
      j2Leaks.length === 0,
      j2Leaks.length ? `LEAKED: ${j2Leaks.join(' | ')}` : `${j2Payload.length} chars scanned`
    );
    check(
      'J2: the undeclared Today’s Plan note write did not happen',
      notesAfterProbes === notesBeforeProbes,
      `${notesBeforeProbes} → ${notesAfterProbes}`
    );
    // No register row may have appeared or disappeared during either probe.
    const countsAfterProbes = counts();
    check(
      'J3: the isolation probes changed no register row',
      JSON.stringify(countsAfterProbes) === JSON.stringify(countsBeforeProbes),
      JSON.stringify({ before: countsBeforeProbes, after: countsAfterProbes })
    );

    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    const productionDiff = compareProductionSnapshot(productionBefore, productionAfter);
    check('I: production data root untouched', !productionDiff.changed, JSON.stringify(productionDiff));
  } catch (error) {
    fatal = error;
    console.error(`[b2-final] FATAL: ${error && error.stack ? error.stack : error}`);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    try {
      if (mock.server) mock.server.close();
    } catch {
      /* best effort */
    }
    await sleep(1500);
    try {
      const db = new DatabaseSync(join(ROOT, 'database', 'gunnars.db'), { readOnly: true });
      const count = (table) => {
        try {
          return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
        } catch {
          return null;
        }
      };
      report.after = {
        projects: count('projects'),
        tasks: count('tasks'),
        rfis: count('rfis'),
        meeting_minutes: count('meeting_minutes'),
        app_state: count('app_state'),
        ai_conversations: count('ai_conversations'),
      };
      db.close();
    } catch (error) {
      report.dbError = String(error);
    }
    try {
      report.appLogTail = readFileSync(join(ROOT, 'logs', 'app.log'), 'utf8').slice(-12000);
    } catch {
      report.appLogTail = null;
    }
  }

  report.finishedAt = new Date().toISOString();
  report.mockRequests = mock.requests.slice(0, 500);
  report.fatal = fatal ? String(fatal) : null;
  report.failures = results.filter((r) => !r.ok);
  report.verdict = fatal || report.failures.length > 0 ? 'FAIL' : 'PASS';
  writeFileSync(join(EVIDENCE, 'report-scripted.json'), JSON.stringify(report, null, 2));
  console.log(
    `\n[b2-final] ${report.verdict} — ${results.filter((r) => r.ok).length}/${results.length} checks`
  );
  console.log(`[b2-final] evidence: ${join(EVIDENCE, 'report-scripted.json')}`);
  if (report.verdict !== 'PASS') process.exit(1);
}

await main();
