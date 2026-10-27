/**
 * B2 R1–R3 — DETERMINISTIC native timeout / cancellation acceptance.
 *
 * The earlier harness (`atlas-b2-timeout-reliability.mjs`) depends on the real
 * Qwen3.5-4B on llama.cpp being slower than the first-token deadline on THIS
 * machine. That is a hardware measurement, not a reproducible gate: it can pass
 * or fail with CPU load.
 *
 * This harness keeps the REAL application, the REAL renderer, the REAL Rust
 * `ai_stream_chat` / `ai_stream_cancel` path and the REAL timeout settlement,
 * and replaces only the local inference server with a CONTROLLED test backend
 * bound to 127.0.0.1:8080 (the same address the app uses). The backend:
 *
 *   request #1 (stream)  — accepts, never sends a first token. The product's
 *                          TTF deadline must fire, cancel the request, settle
 *                          with a non-empty truthful notice and persist it.
 *   request #2 (stream)  — answers immediately. The same process must recover.
 *   request #3 (stream)  — sends the first token immediately, then keeps
 *                          streaming for longer than the measured TTF deadline.
 *                          A TTF is not a total-stream deadline.
 *
 * Because the backend never answers #1, the timeout is guaranteed regardless of
 * machine speed. The backend records `launch`, client `cancel` (socket close)
 * and `release` for each task, so cancellation can be correlated to the exact
 * request. This is a controlled backend contract, not llama.cpp evidence; the
 * real-Qwen harness remains the hardware characterization.
 *
 * Run: node .e2e-tauri/atlas-b2-timeout-deterministic.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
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
const ROOT = join(os.tmpdir(), `gn_b2_timeout_det_${process.pid}_${Date.now()}`);
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-10-26-b2-final-remediation');
const MODEL = 'qwen3.5:4b';
const PROJECT_NAME = 'B2 Deterministic Timeout';
const BACKEND_LOG = join(ROOT, 'logs', 'test-backend-events.log');

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  mode: 'deterministic controlled local backend on 127.0.0.1:8080',
  checks: results,
  timeoutTurn: null,
  recoveryTurn: null,
  longStreamTurn: null,
  backendEvents: [],
  productionSnapshot: null,
  limitations: [
    'The controlled backend proves the PRODUCT timeout/cancel/recover contract, not llama.cpp internals. The real-Qwen harness characterizes hardware task cancel/release separately.',
  ],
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
    console.error('[b2-timeout-det] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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

async function waitFor(predicate, timeoutMs, label, pollMs = 500) {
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

// ── Controlled local backend ─────────────────────────────────────────────────
const backend = {
  server: null,
  streamingCount: 0,
  tasks: [],
  events: [],
  longStreamMs: 60_000,
};

function record(event) {
  const row = { at: new Date().toISOString(), ...event };
  backend.events.push(row);
  try {
    appendFileSync(BACKEND_LOG, JSON.stringify(row) + '\n');
  } catch {
    /* evidence best effort */
  }
}

function taskById(id) {
  return backend.tasks.find((t) => t.id === id) ?? null;
}

function startTestBackend() {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return;
      }
      if (req.method === 'GET' && req.url === '/slots') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ id: 0, state: '0', n_ctx: 8192 }]));
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: [{ id: MODEL, object: 'model', owned_by: 'controlled-test-backend' }],
          })
        );
        return;
      }
      if (req.method !== 'POST' || !String(req.url).endsWith('/v1/chat/completions')) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }

      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', () => {
        let body = {};
        try {
          body = JSON.parse(raw || '{}');
        } catch {
          /* classify below */
        }
        const streaming = body.stream === true;

        if (!streaming) {
          // Warm-up / health / non-streaming utility call. Answer immediately.
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `cmp-${Date.now()}`,
              object: 'chat.completion',
              created: Math.floor(Date.now() / 1000),
              model: MODEL,
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Tilbúið.' },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            })
          );
          return;
        }

        const taskId = backend.streamingCount + 1;
        backend.streamingCount += 1;
        const task = {
          id: taskId,
          launchedAt: Date.now(),
          kind: taskId === 1 ? 'timeout' : taskId === 2 ? 'recovery' : 'long-stream',
          cancelled: false,
          released: false,
        };
        backend.tasks.push(task);
        record({ type: 'launch', taskId, kind: task.kind, stream: true });

        // ── request #1: accept, never send a first token ──────────────────
        if (taskId === 1) {
          res.on('close', () => {
            if (task.cancelled) return;
            task.cancelled = true;
            task.cancelledAt = Date.now();
            record({
              type: 'cancel',
              taskId,
              kind: task.kind,
              dispatched: true,
              cause: 'client socket closed after first-token deadline',
            });
            // The controlled backend immediately frees its one slot, as
            // llama.cpp's release line does after `stop: cancel task`.
            if (!task.released) {
              task.released = true;
              task.releasedAt = Date.now();
              record({ type: 'release', taskId, kind: task.kind });
            }
          });
          // Do not write headers or any body. Keep the request open.
          return;
        }

        // ── request #2: immediate answer ──────────────────────────────────
        if (taskId === 2) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(
            `data: ${JSON.stringify({
              choices: [{ index: 0, delta: { content: 'Já. ' }, finish_reason: null }],
            })}\n\n`
          );
          res.write(
            `data: ${JSON.stringify({
              choices: [{ index: 0, delta: { content: 'Staðbundna líkanið svarar.' }, finish_reason: null }],
            })}\n\n`
          );
          res.write(
            `data: ${JSON.stringify({
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
          task.released = true;
          task.releasedAt = Date.now();
          record({ type: 'release', taskId, kind: task.kind });
          return;
        }

        // ── request #3: first token immediately, stream LONGER than the TTF ─
        // The duration is supplied by the harness once it has read the real
        // TTF deadline from the app log. It is streamed in 2 s steps so the
        // renderer's 30 s inter-token watchdog never fires.
        const streamMs = backend.longStreamMs;
        task.streamMs = streamMs;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(
          `data: ${JSON.stringify({
            choices: [
              { index: 0, delta: { content: 'LANGT_SVAR_BYRTIR ' }, finish_reason: null },
            ],
          })}\n\n`
        );
        const started = Date.now();
        const timer = setInterval(() => {
          if (Date.now() - started >= streamMs) {
            clearInterval(timer);
            res.write(
              `data: ${JSON.stringify({
                choices: [{ index: 0, delta: { content: ' LANGT_SVAR_LOKID' }, finish_reason: null }],
              })}\n\n`
            );
            res.write(
              `data: ${JSON.stringify({
                choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              })}\n\n`
            );
            res.write('data: [DONE]\n\n');
            res.end();
            task.released = true;
            task.releasedAt = Date.now();
            record({ type: 'release', taskId, kind: task.kind, streamMs });
            return;
          }
          res.write(
            `data: ${JSON.stringify({
              choices: [{ index: 0, delta: { content: '.' }, finish_reason: null }],
            })}\n\n`
          );
        }, 2000);
        res.on('close', () => {
          if (task.released || task.cancelled) return;
          task.cancelled = true;
          task.cancelledAt = Date.now();
          clearInterval(timer);
          record({ type: 'cancel', taskId, kind: task.kind, cause: 'unexpected client close' });
        });      });
    });
    server.requestTimeout = 0;
    server.headersTimeout = 0;
    server.keepAliveTimeout = 0;
    server.timeout = 0;
    server.on('error', (error) => {
      if (error && error.code === 'EADDRINUSE') {
        reject(
          new Error(
            '127.0.0.1:8080 is already in use. Stop the real llama-server/Ollama listener before running the deterministic harness; it will not terminate an unowned process.'
          )
        );
        return;
      }
      reject(error);
    });
    server.listen(8080, '127.0.0.1', () => {
      backend.server = server;
      resolve();
    });
  });
}

async function stopTestBackend() {
  if (!backend.server) return;
  await new Promise((resolve) => backend.server.close(resolve));
  backend.server = null;
}

// ── UI helpers ──────────────────────────────────────────────────────────────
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

async function sendTurn(driver, text) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(200);
  await driver.executeScript(
    `
    const ta = arguments[0], value = arguments[1];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, value);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
    ta.focus();
    `,
    ta,
    text
  );
  await sleep(600);
  const start = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'the turn did not start' });
  return { ta, start };
}

async function waitForSettledAnswer(driver, textMarker, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await driver
      .executeScript(
        `const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
         const ta = document.querySelector('textarea');
         return { text: nodes.length ? nodes[nodes.length - 1].innerText : '', loading: ta ? !!ta.disabled : false };`
      )
      .catch(() => null);
    if (state && !state.loading && typeof state.text === 'string' && state.text.trim()) {
      if (!textMarker || state.text.includes(textMarker)) {
        await sleep(800);
        return state.text;
      }
    }
    await sleep(500);
  }
  throw new Error('the turn did not settle with an answer');
}

function readAppLog() {
  try {
    return readFileSync(join(ROOT, 'logs', 'app.log'), 'utf8');
  } catch {
    return '';
  }
}

function ttfDeadlineFromLog(sinceMs) {
  const log = readAppLog();
  const matches = [...log.matchAll(/TTF timeout:.*>\s*(\d+)ms deadline.*tokens=(\d+)/g)];
  if (!matches.length) return null;
  const last = matches[matches.length - 1];
  return { ttfMs: Number(last[1]), estimatedTokens: Number(last[2]) };
}

async function performanceSince(driver, since) {
  const rows = (await invoke(driver, 'ai_performance_list', { hoursBack: 1 }).catch(() => [])) || [];
  return rows
    .map((r) => ({
      provider: String(r.provider ?? ''),
      model: String(r.model_name ?? ''),
      type: String(r.request_type ?? ''),
      success: !!r.success,
      error: String(r.error_message ?? ''),
      at: Number(r.timestamp ?? 0),
    }))
    .filter((r) => r.at >= since);
}

async function persistedTimeoutNotice() {
  const db = new DatabaseSync(join(ROOT, 'database', 'gunnars.db'), { readOnly: true });
  try {
    const rows = db
      .prepare('SELECT messages FROM ai_conversations ORDER BY updated_at DESC LIMIT 12')
      .all();
    for (const row of rows) {
      try {
        const messages = JSON.parse(String(row.messages ?? '[]'));
        const hit = messages.find(
          (m) => m?.role === 'assistant' && /did not respond in time/i.test(String(m?.content ?? ''))
        );
        if (hit) return String(hit.content);
      } catch {
        /* next */
      }
    }
    return null;
  } finally {
    db.close();
  }
}

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(join(ROOT, 'logs'), { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });
  await startTestBackend();
  console.log('[b2-timeout-det] controlled backend listening on 127.0.0.1:8080');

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
      label: 'b2-timeout-det',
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

    const rootStatus = await invoke(driver, 'data_root_status');
    check(
      'isolated data root is the throwaway root',
      String(rootStatus?.root ?? rootStatus?.dataDir ?? '')
        .toLowerCase()
        .includes(ROOT.toLowerCase()),
      JSON.stringify(rootStatus)
    );

    const project = await invoke(driver, 'project_create', {
      data: { name: PROJECT_NAME, status: 'active' },
    });
    check('project created', !!project?.id, project?.id);

    // Force the local branch deterministically: the timeout notice then names
    // the backend cancellation, and no cloud fallback can be configured.
    await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama' } });
    await driver.executeScript('window.location.reload();');
    await waitFor(
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
        ),
      90000,
      'app UI did not remount for local mode'
    );
    await sleep(1500);
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
    await sleep(2000);
    await openAtlas(driver);

    // ── 1. TTF timeout ─────────────────────────────────────────────────────
    const t1 = await sendTurn(driver, 'Skrifaðu eina stutta setningu um steypu og járnbentingu.');
    const timeoutAnswer = await waitForSettledAnswer(driver, null, 360_000);
    const ttfFromLog = ttfDeadlineFromLog(t1.start);
    const waited = /within (\d+)s/i.exec(timeoutAnswer);
    const ttf = ttfFromLog ?? (waited ? { ttfMs: Number(waited[1]) * 1000, estimatedTokens: null } : null);
    const timeoutTask = taskById(1);
    // Give the cancel fact a moment to be written after the UI settles.
    await waitFor(() => !!taskById(1)?.cancelled, 30_000, 'controlled backend did not observe the cancel');

    report.timeoutTurn = {
      answer: timeoutAnswer.slice(0, 3000),
      settledAfterMs: Date.now() - t1.start,
      ttf,
      task: timeoutTask,
    };
    check(
      'timeout produces a visible, non-empty final answer',
      timeoutAnswer.trim().length > 40,
      `${timeoutAnswer.trim().length} chars`
    );
    check(
      'the final answer is the truthful timeout notice',
      /did not respond in time/i.test(timeoutAnswer) &&
        /asked the local backend to cancel/i.test(timeoutAnswer),
      timeoutAnswer.slice(0, 220)
    );
    check(
      'the measured TTF deadline is recorded as the cause',
      !!ttf && ttf.ttfMs > 0,
      ttf ? `${ttf.ttfMs}ms / ${ttf.estimatedTokens} tokens` : 'no TTF log line'
    );
    check(
      'the timeout initiated backend cancellation',
      !!timeoutTask?.cancelled,
      timeoutTask ? `task ${timeoutTask.id} cancel at ${timeoutTask.cancelledAt}` : 'no task'
    );
    check(
      'the correct backend task was correlated with cancellation and release',
      timeoutTask?.kind === 'timeout' && timeoutTask?.cancelled && timeoutTask?.released,
      timeoutTask ? `task ${timeoutTask.id} ${timeoutTask.kind} cancel+release` : 'no task'
    );
    check(
      'no other backend task was cancelled by the timeout turn',
      backend.tasks.filter((t) => t.cancelled).length === 1,
      JSON.stringify(backend.tasks.map((t) => ({ id: t.id, cancelled: t.cancelled })))
    );

    // Metrics + persistence.
    let calls = await performanceSince(driver, t1.start);
    let local = calls.filter((c) => /ollama|llamacpp/i.test(c.provider));
    for (let i = 0; i < 20; i++) {
      if (local.some((c) => !c.success && /first token|timed out|cancel/i.test(c.error))) break;
      await sleep(500);
      calls = await performanceSince(driver, t1.start);
      local = calls.filter((c) => /ollama|llamacpp/i.test(c.provider));
    }
    const failure = local.find((c) => !c.success && /first token|timed out|cancel/i.test(c.error));
    report.timeoutTurn.performance = local;
    check(
      'metrics record the timeout as a failure with the correct cause',
      !!failure,
      failure ? `${failure.provider}: ${failure.error}` : JSON.stringify(local)
    );
    const persisted = await persistedTimeoutNotice();
    check(
      'the timeout notice survives persistence',
      !!persisted,
      persisted ? persisted.slice(0, 200) : 'no stored assistant message'
    );

    // ── 2. Subsequent request succeeds ─────────────────────────────────────
    const t2 = await sendTurn(driver, 'Svaraðu bara einu orði: já.');
    const recoveryAnswer = await waitForSettledAnswer(driver, 'Já', 180_000);
    const recoveryTask = taskById(2);
    report.recoveryTurn = { answer: recoveryAnswer.slice(0, 1200), task: recoveryTask };
    check(
      'a subsequent request succeeds in the same process',
      recoveryAnswer.includes('Já') && !/did not respond in time/i.test(recoveryAnswer),
      recoveryAnswer.slice(0, 220)
    );
    check(
      'the recovery request used a NEW released backend task',
      recoveryTask?.kind === 'recovery' && recoveryTask?.released && !recoveryTask?.cancelled,
      recoveryTask ? `task ${recoveryTask.id}` : 'no task'
    );

    // ── 3. A long stream is not a TTF timeout ──────────────────────────────
    const streamMs = Math.min(300_000, Math.max(60_000, (ttf?.ttfMs ?? 120_000) + 15_000));
    backend.longStreamMs = streamMs;
    const t3 = await sendTurn(driver, 'Skrifaðu langt svar en byrjaðu strax.');
    const longAnswer = await waitForSettledAnswer(driver, 'LANGT_SVAR_LOKID', 360_000);
    const longTask = taskById(3);
    report.longStreamTurn = {
      answer: longAnswer.slice(0, 2000),
      streamMs,
      measuredTtfMs: ttf?.ttfMs ?? null,
      task: longTask,
      settledAfterMs: Date.now() - t3.start,
    };
    check(
      'a normal long-running completion is not reported as timed out',
      longAnswer.includes('LANGT_SVAR_LOKID') && !/did not respond in time/i.test(longAnswer),
      `${Date.now() - t3.start}ms / TTF ${ttf?.ttfMs ?? '?'}ms`
    );
    check(
      'the long stream outlasted the measured TTF deadline',
      !!ttf && Date.now() - t3.start > ttf.ttfMs,
      ttf ? `${Date.now() - t3.start}ms > ${ttf.ttfMs}ms` : 'no TTF'
    );
    check(
      'the long stream was not cancelled or released early',
      longTask?.kind === 'long-stream' && longTask?.released && !longTask?.cancelled,
      longTask ? `task ${longTask.id}` : 'no task'
    );

    // ── Final state ────────────────────────────────────────────────────────
    report.backendEvents = backend.events;
    check(
      'the backend recorded exactly one timeout/launch/cancel/release sequence',
      backend.tasks[0]?.kind === 'timeout' &&
        backend.tasks[0]?.cancelled &&
        backend.tasks[0]?.released &&
        backend.tasks.filter((t) => t.kind === 'timeout').length === 1,
      JSON.stringify(backend.events.filter((e) => e.taskId === 1))
    );
    check(
      'no cloud provider was used',
      !calls.some((c) => /openrouter|gemini|deepseek/i.test(c.provider)),
      JSON.stringify(calls.filter((c) => /openrouter|gemini|deepseek/i.test(c.provider)))
    );

    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    const productionDiff = compareProductionSnapshot(productionBefore, productionAfter);
    check('production data root untouched', !productionDiff.changed, JSON.stringify(productionDiff));
  } catch (error) {
    fatal = error;
    console.error(`[b2-timeout-det] FATAL: ${error && error.stack ? error.stack : error}`);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    await stopTestBackend().catch(() => {});
    await sleep(800);
    try {
      report.appLogTail = readAppLog().slice(-16000);
    } catch {
      report.appLogTail = null;
    }
    report.backendEvents = backend.events;
  }

  report.finishedAt = new Date().toISOString();
  report.fatal = fatal ? String(fatal) : null;
  report.failures = results.filter((r) => !r.ok);
  report.verdict = fatal || report.failures.length > 0 ? 'FAIL' : 'PASS';
  writeFileSync(
    join(EVIDENCE, 'report-timeout-deterministic.json'),
    JSON.stringify(report, null, 2)
  );
  console.log(
    `\n[b2-timeout-det] ${report.verdict} — ${results.filter((r) => r.ok).length}/${results.length} checks`
  );
  console.log(
    `[b2-timeout-det] evidence: ${join(EVIDENCE, 'report-timeout-deterministic.json')}`
  );
  if (report.verdict !== 'PASS') process.exit(1);
}

main().catch(async (error) => {
  console.error(error);
  await stopTestBackend().catch(() => {});
  process.exit(1);
});
