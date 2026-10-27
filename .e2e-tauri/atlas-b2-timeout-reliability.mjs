/**
 * B2 R1–R4 — REAL-QWEN timeout CHARACTERIZATION (not the deterministic gate).
 *
 * Runs the REAL built application against the real Qwen3.5-4B on llama.cpp.
 * On this CPU the "huge prompt" sometimes exceeds the first-token deadline and
 * sometimes completes in 5–6 minutes, depending on load. Both are truthful
 * outcomes, so this harness asserts the PRODUCT'S CONTRACT for whichever
 * happened:
 *
 *   A. a timeout settles with a NON-EMPTY, PERSISTED notice, cancels the exact
 *      llama.cpp task and records a failure with a cause;
 *   B. a completion settles with a substantive answer, logs no cancellation,
 *      records a success, and may legitimately run past the OLD 300 s transport
 *      ceiling (the ceiling is now aligned with the renderer's 600 s budget);
 *   C. the same process can then run a LARGE local request successfully.
 *
 * The reproducible timeout/cancellation gate is
 * `.e2e-tauri/atlas-b2-timeout-deterministic.mjs`.
 *
 * It never installs, never writes production data, never uses a cloud provider.
 *
 * Run: node .e2e-tauri/atlas-b2-timeout-reliability.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const ROOT = join(os.tmpdir(), `gn_b2_timeout_${process.pid}_${Date.now()}`);
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-10-26-b2-final-remediation');
const MODEL = 'qwen3.5:4b';
const PROJECT_NAME = 'B2 Timeout Reliability';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  checks: results,
  timeoutTurn: null,
  directRequest: null,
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
    console.error('[b2-timeout] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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

function llamaLogPath() {
  return join(ROOT, 'logs', 'llama-server-stderr.log');
}

function readLlamaLog() {
  try {
    return readFileSync(llamaLogPath(), 'utf8');
  } catch {
    return '';
  }
}

function llamaTaskIds() {
  const ids = new Set();
  for (const match of readLlamaLog().matchAll(/\btask\s+(\d+)\s*\|/g)) ids.add(Number(match[1]));
  return ids;
}

/**
 * llama.cpp log lines look like `0.42.935.068 I slot release: …` — minutes,
 * seconds, milliseconds, microseconds (the last field is a sub-ms fraction).
 */
function parseLlamaLog() {
  const out = [];
  for (const line of readLlamaLog().split(/\r?\n/)) {
    const m = line.match(/^(\d+)\.(\d{2})\.(\d{3})\.(\d{3})\s+\w\s+(.*)$/);
    if (!m) continue;
    out.push({
      at: Number(m[1]) * 60_000 + Number(m[2]) * 1_000 + Number(m[3]) + Number(m[4]) / 1_000,
      text: m[5],
      raw: line,
    });
  }
  return out;
}

function findCancelAndRelease(taskId) {
  const entries = parseLlamaLog();
  const stop = entries.find((e) =>
    new RegExp(`stop: cancel task, id_task = ${taskId}\\b`).test(e.text)
  );
  if (!stop) return null;
  const release = entries.find(
    (e) => e.at >= stop.at && new RegExp(`release:.*task ${taskId}\\b`).test(e.text)
  );
  return {
    stop,
    release,
    releaseDelayMs: release ? Math.round(release.at - stop.at) : null,
  };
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

async function sendLongTurn(driver, text) {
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
  // A startup warm-up or a health probe can be the newest task id at the moment
  // the turn is sent. Wait for the server to be idle (every known task has a
  // release line) and the id set to stop moving, so the first NEW task after
  // ENTER is the turn under test rather than somebody else's warm-up.
  await waitForLlamaIdle(2500, 60000);
  const before = llamaTaskIds();
  const start = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'the turn did not start' });
  return { ta, start, before };
}

function taskLaunchEntry(taskId) {
  return parseLlamaLog().find((e) =>
    new RegExp(`launch_slot_: id\\s+0 \\| task ${taskId} \\|`).test(e.text)
  );
}

function taskHasCancelLine(taskId) {
  return parseLlamaLog().some((e) => new RegExp(`stop: cancel task ${taskId}\\b`).test(e.text));
}

function llamaIdle() {
  const ids = [...llamaTaskIds()];
  if (ids.length === 0) return true;
  const log = parseLlamaLog();
  return ids.every((id) =>
    log.some((e) => new RegExp(`release:.*task ${id}\\b`).test(e.text))
  );
}

async function waitForLlamaIdle(stableMs = 2500, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastKey = '';
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    const ids = [...llamaTaskIds()].sort((a, b) => a - b);
    const key = `${ids.join(',')}|${llamaIdle() ? 'idle' : 'busy'}`;
    if (key !== lastKey) {
      lastKey = key;
      stableSince = Date.now();
    } else if (llamaIdle() && Date.now() - stableSince >= stableMs) {
      return true;
    }
    await sleep(250);
  }
  // Bounded: proceed after the timeout rather than hanging the harness. The
  // launch-time correlation below still excludes a warm-up started before send.
  return false;
}

/** One loop so a single WebDriver session never has two in-flight commands. */
async function waitForSettleAndRelease(driver, taskIdsBefore, sendEpoch, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let settledAt = null;
  let answer = '';
  let releaseSeenAt = null;
  let taskId = null;
  let targetReason = 'none';
  let cancelInfo = null;
  let observedLoading = false;

  while (Date.now() < deadline) {
    const state = await driver.executeScript(`
      const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
      const ta = document.querySelector('textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"], textarea');
      return {
        text: nodes.length ? nodes[nodes.length - 1].innerText : '',
        loading: ta ? !!ta.disabled : false,
      };`).catch(() => null);

    if (state?.loading) observedLoading = true;

    const fresh = [...llamaTaskIds()].filter((id) => !taskIdsBefore.has(id));
    const cancelledNow = fresh.find((id) => taskHasCancelLine(id));
    if (cancelledNow && cancelledNow !== taskId) {
      // The strongest correlation there is: llama.cpp names the task it was
      // asked to cancel. Whatever we guessed earlier, THIS is the turn.
      taskId = cancelledNow;
      targetReason = 'cancel-line';
      cancelInfo = null;
    } else if (!taskId && fresh.length) {
      // Llama log timestamps are SERVER-relative, not wall-clock, so they
      // cannot be compared with `sendEpoch`. Correlation is by ORDER instead:
      // the idle wait before ENTER means the first NEW task is this turn's. If
      // a health probe sneaks in first, the cancel-line correction below
      // replaces it with the task llama.cpp actually cancelled.
      const launched = fresh
        .map((id) => ({ id, at: taskLaunchEntry(id)?.at ?? Number.POSITIVE_INFINITY }))
        .sort((a, b) => a.at - b.at);
      taskId = launched[0].id;
      targetReason = 'first-new-task';
    }
    if (taskId && !cancelInfo) {
      const info = findCancelAndRelease(taskId);
      if (info?.stop) cancelInfo = info;
    }

    if (!settledAt && state && !state.loading && typeof state.text === 'string' && state.text.trim()) {
      settledAt = Date.now();
      answer = state.text;
    }
    if (cancelInfo?.release && !releaseSeenAt) releaseSeenAt = Date.now();

    // UI settlement does NOT end this wait: the backend may still be unwinding,
    // and llama.cpp's stderr is block-buffered, so the cancel/release lines can
    // land on disk after the UI has already settled. Keep polling (bounded) for
    // the release fact — that is the whole point of backend evidence.
    if (settledAt && releaseSeenAt) break;
    if (settledAt && Date.now() - settledAt > 180_000) break;
    if (settledAt && !cancelInfo?.stop && Date.now() - settledAt > 60_000) break;
    await sleep(500);
  }

  // A buffered log can flush the cancel line after the last UI poll. Adopt the
  // task llama.cpp actually cancelled rather than whatever id happened to be
  // newest first.
  if (!cancelInfo?.stop) {
    const fresh = [...llamaTaskIds()].filter((id) => !taskIdsBefore.has(id));
    const cancelled = fresh.find((id) => taskHasCancelLine(id));
    if (cancelled) {
      taskId = cancelled;
      targetReason = 'cancel-line-final';
      cancelInfo = findCancelAndRelease(cancelled);
    }
  }

  // One final read: stderr buffering can flush the release line just after the
  // last poll. Recomputing from the completed log is not "retrying until
  // green" — it only accepts the line if llama.cpp actually wrote it.
  if (taskId && !cancelInfo?.release) {
    const finalInfo = findCancelAndRelease(taskId);
    if (finalInfo?.release) {
      cancelInfo = finalInfo;
      releaseSeenAt = Date.now();
    }
  }

  // The log timestamps are authoritative for WHEN the backend acted. The
  // harness's wall-clock observation can be later only because stderr was
  // buffered; it must never be presented as the release time.
  let taskLaunch = null;
  let releaseAfterSettleMs = null;
  let stopAfterSettleMs = null;
  if (taskId && settledAt) {
    const entries = parseLlamaLog();
    taskLaunch = entries.find((e) =>
      new RegExp(`launch_slot_: id\\s+0 \\| task ${taskId} \\|`).test(e.text)
    );
    if (taskLaunch && cancelInfo?.stop) {
      const settleAfterLaunchMs = settledAt - sendEpoch;
      stopAfterSettleMs = Math.round(cancelInfo.stop.at - taskLaunch.at - settleAfterLaunchMs);
      if (cancelInfo.release) {
        releaseAfterSettleMs = Math.round(
          cancelInfo.release.at - taskLaunch.at - settleAfterLaunchMs
        );
      }
    }
  }

  // Give the controller a moment to flush the persisted message and metrics.
  await sleep(1200);
  return {
    settledAt,
    answer,
    releaseSeenAt,
    taskId,
    targetReason,
    cancelInfo,
    observedLoading,
    taskLaunch,
    releaseAfterSettleMs,
    stopAfterSettleMs,
  };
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

async function startDirectLocal(driver, prompt, numPredict) {
  const streamId = `b2-direct-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const args = {
    model: MODEL,
    messages: [{ role: 'user', content: prompt }],
    streamId,
    numPredict,
    temperature: 0.2,
  };
  await driver.executeScript(
    `
    window.__b2Direct = { done: false, startedAt: Date.now(), streamId: arguments[1] };
    const t = window.__TAURI__;
    const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
    Promise.resolve(inv('ai_stream_chat', arguments[0]))
      .then((r) => { window.__b2Direct.done = true; window.__b2Direct.result = r; })
      .catch((e) => { window.__b2Direct.done = true; window.__b2Direct.error = String(e); });
    `,
    args,
    streamId
  );
  return { streamId, startedAt: Date.now() };
}

async function pollDirect(driver, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await driver.executeScript('return window.__b2Direct || null;').catch(() => null);
    if (state?.done) return state;
    await sleep(500);
  }
  return null;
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
      label: 'b2-timeout',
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

    // The project page is what initialises the controller's operational
    // dependencies (provider health + foreground model warm-up) in NORMAL boot.
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=brief';`);
    await sleep(2000);
    await openAtlas(driver);
    // Wait for the managed llama-server to be listening. Do NOT depend on a
    // startup health probe: it is best-effort and was observed not to run on a
    // fresh isolated profile. The chat turn itself warms/initialises the model.
    await waitFor(
      () => /listening on http:\/\/127\.0\.0\.1:8080/.test(readLlamaLog()),
      180000,
      'llama-server did not start listening'
    );
    await sleep(1500);
    const taskIdsAtSend = llamaTaskIds();

    // A prompt large enough to fill the local context budget. The model's
    // measured prefill (~21–23 tok/s at depth) is slower than the TTF estimator
    // (~30 tok/s), so this turn genuinely exceeds the first-token deadline.
    const longPrompt =
      'Skrifaðu langa greiningu á byggingarferlinu. ' +
      'Steypa, járnbentingu, burðarvirki og öryggi á byggingarstað. '.repeat(700);
    const turn = await sendLongTurn(driver, longPrompt);
    check('long local turn was accepted', true, `${longPrompt.length} chars`);

    const settled = await waitForSettleAndRelease(driver, taskIdsAtSend, turn.start, 720_000);
    const elapsedMs = settled.settledAt ? settled.settledAt - turn.start : null;
    const timedOut =
      /did not respond in time|did not produce a first token|response was cut short/i.test(
        settled.answer
      );
    report.timeoutTurn = {
      outcome: timedOut ? 'timeout' : 'completed',
      elapsedMs,
      taskId: settled.taskId,
      taskTargetReason: settled.targetReason,
      answer: settled.answer.slice(0, 4000),
      observedLoading: settled.observedLoading,
      cancelStop: settled.cancelInfo?.stop?.raw ?? null,
      release: settled.cancelInfo?.release?.raw ?? null,
      releaseDelayMs: settled.cancelInfo?.releaseDelayMs ?? null,
      stopAfterSettleMs: settled.stopAfterSettleMs,
      releaseAfterSettleMs: settled.releaseAfterSettleMs,
      settledAtEpoch: settled.settledAt,
      releaseSeenAtEpoch: settled.releaseSeenAt,
    };

    check(
      'the timeout turn settled with a visible answer',
      !!settled.settledAt && settled.answer.trim().length > 0,
      `${elapsedMs}ms · ${settled.answer.trim().length} chars`
    );
    if (timedOut) {
      check(
        'the final answer is the actionable timeout notice',
        /did not respond in time|did not produce a first token|response was cut short/i.test(
          settled.answer
        ) &&
          /asked the local backend to cancel|The local backend stopped streaming|I sent a cancellation|I could not confirm/i.test(
            settled.answer
          ),
        settled.answer.slice(0, 300)
      );
      check(
        'the answer is not an empty timeout bubble',
        settled.answer.trim().length > 40,
        `${settled.answer.trim().length} chars`
      );
      check(
        'a >300 s turn is a truthful timeout, not a 300 s transport read error',
        elapsedMs != null &&
          elapsedMs > 300_000 &&
          !/Stream read error|error decoding response body/i.test(settled.answer),
        `${elapsedMs}ms`
      );
      check(
        'llama.cpp received a task for the timeout turn',
        !!settled.taskId,
        settled.taskId == null ? 'no new task id' : `task ${settled.taskId}`
      );
      check(
        'the target task was correlated to THIS turn (launch after send or its own cancel line)',
        !!settled.taskId && settled.targetReason !== 'none',
        `task ${settled.taskId} via ${settled.targetReason}`
      );
      check(
        'llama.cpp logged the actual cancel for that task',
        !!settled.cancelInfo?.stop,
        settled.cancelInfo?.stop?.raw ?? 'no stop: cancel task line'
      );
      check(
        'llama.cpp released that task from the backend',
        !!settled.cancelInfo?.release,
        settled.cancelInfo?.release?.raw ?? 'no release line'
      );
      if (settled.cancelInfo?.releaseDelayMs != null) {
        report.limitations.push(
          `Backend release after cancel took ${settled.cancelInfo.releaseDelayMs} ms; UI settlement is not proof of release.`
        );
      }
      check(
        'UI settlement and backend release are recorded separately',
        settled.releaseAfterSettleMs != null,
        settled.releaseAfterSettleMs == null
          ? 'no log-aligned release'
          : `stop ${settled.stopAfterSettleMs}ms and release ${settled.releaseAfterSettleMs}ms after UI settlement (log timestamps)`
      );
      check(
        'the timeout answer does not claim the model was already released',
        /may still be finishing|I could not confirm|did not confirm it stopped|next request may wait/i.test(
          settled.answer
        ),
        settled.answer.slice(0, 200)
      );
      if (settled.releaseAfterSettleMs != null && settled.releaseAfterSettleMs > 0) {
        report.limitations.push(
          `UI settled ${settled.releaseAfterSettleMs} ms before llama.cpp released task ${settled.taskId}; the answer says the server may still be finishing, and the next request is not blocked in the UI.`
        );
      }
    } else {
      // CHARACTERIZATION — on this machine and under this load the model
      // actually produced a first token and answered. That is a truthful
      // outcome, not a defect: the product must not manufacture a timeout for a
      // slow turn that is making progress. The DETERMINISTIC harness
      // (`atlas-b2-timeout-deterministic.mjs`) is the gate for the timeout path.
      check(
        'the long turn COMPLETED without a false timeout notice',
        !/did not respond in time|did not produce a first token|response was cut short/i.test(
          settled.answer
        ),
        `${elapsedMs}ms · ${settled.answer.trim().length} chars`
      );
      check(
        'the completed long turn is substantive, not an empty bubble',
        settled.answer.trim().length > 80,
        `${settled.answer.trim().length} chars`
      );
      check(
        'the completed turn was not cancelled',
        !settled.cancelInfo?.stop,
        settled.cancelInfo?.stop?.raw ?? 'no cancel line for a completed turn'
      );
      check(
        'the long completion ran past the old 300 s transport ceiling without a transport error',
        elapsedMs != null && elapsedMs > 300_000 && !/stream error|failed|timed out/i.test(settled.answer),
        `${elapsedMs}ms (old Rust cap: 300000ms; new cap: 600000ms)`
      );
      report.limitations.push(
        `Real-Qwen characterization: the huge prompt COMPLETED in ${elapsedMs} ms instead of timing out; the deterministic controlled-backend harness is the timeout gate.`
      );
    }

    // The AI-requests row must describe what actually happened.
    let calls = await performanceSince(driver, turn.start);
    let localCalls = calls.filter((c) => /ollama|llamacpp/i.test(c.provider));
    for (let i = 0; i < 20; i++) {
      if (
        timedOut
          ? localCalls.some((c) => !c.success && /first token|timed out|cancel/i.test(c.error))
          : localCalls.some((c) => c.success)
      ) {
        break;
      }
      await sleep(500);
      calls = await performanceSince(driver, turn.start);
      localCalls = calls.filter((c) => /ollama|llamacpp/i.test(c.provider));
    }
    const cloudCalls = calls.filter((c) => /openrouter|gemini|deepseek/i.test(c.provider));
    report.timeoutTurn.performance = localCalls;
    if (timedOut) {
      const timedOutRow = localCalls.find(
        (c) => !c.success && /first token|timed out|cancel/i.test(c.error)
      );
      check(
        'the timed-out request is recorded as a failure with a cause',
        !!timedOutRow,
        timedOutRow ? `${timedOutRow.provider}: ${timedOutRow.error}` : JSON.stringify(localCalls)
      );
    } else {
      check(
        'the completed long turn is recorded as a success',
        localCalls.some((c) => c.success),
        JSON.stringify(localCalls)
      );
    }
    check('no cloud provider was used', cloudCalls.length === 0, JSON.stringify(cloudCalls));

    // The same process must still be able to run a LARGE local request after
    // the cancelled task was released.
    const directPrompt =
      'Útskýrðu í stuttu máli hvernig steypa og járnbenting vinna saman. ' +
      'Notaðu skýra og einfalda íslensku. '.repeat(220);
    const directStart = await startDirectLocal(driver, directPrompt, 64);
    await waitFor(
      () => [...llamaTaskIds()].some((id) => !taskIdsAtSend.has(id) && id !== settled.taskId),
      180000,
      'the follow-up local request did not reach llama.cpp'
    );
    const directState = await pollDirect(driver, 420_000);
    const directElapsed = Date.now() - directStart.startedAt;
    const directResult = directState?.result;
    report.directRequest = {
      elapsedMs: directElapsed,
      done: !!directState?.done,
      error: directState?.error ?? null,
      content: String(directResult?.content ?? '').slice(0, 2000),
      cancelled: directResult?.cancelled ?? null,
      promptChars: directPrompt.length,
    };
    check(
      'the follow-up LARGE local request completed in the same process',
      !!directState?.done && !directState?.error,
      directState?.error ?? `${directElapsed}ms`
    );
    check(
      'the follow-up local request produced a non-empty answer',
      String(directResult?.content ?? '').trim().length > 0 && directResult?.cancelled !== true,
      String(directResult?.content ?? '').slice(0, 200)
    );
    check(
      'the follow-up request used a NEW llama task',
      [...llamaTaskIds()].some((id) => id > (settled.taskId ?? -1)),
      `timeout task ${settled.taskId}`
    );

    // Persisted history: the settled outcome must be in the stored assistant
    // message, not only in the DOM. `ai_conversations.messages` is a JSON array.
    try {
      const db = new DatabaseSync(join(ROOT, 'database', 'gunnars.db'), { readOnly: true });
      const rows = db
        .prepare('SELECT messages FROM ai_conversations ORDER BY updated_at DESC LIMIT 12')
        .all();
      db.close();
      const needle = settled.answer.trim().slice(0, 40);
      let persisted = null;
      for (const row of rows) {
        try {
          const messages = JSON.parse(String(row.messages ?? '[]'));
          const hit = messages.find(
            (m) =>
              m?.role === 'assistant' &&
              (timedOut
                ? /did not respond in time/i.test(String(m?.content ?? ''))
                : needle.length > 20 && String(m?.content ?? '').includes(needle))
          );
          if (hit) {
            persisted = String(hit.content);
            break;
          }
        } catch {
          /* try the next conversation */
        }
      }
      check(
        timedOut
          ? 'the timeout notice is persisted in conversation history'
          : 'the completed answer is persisted in conversation history',
        !!persisted,
        persisted ? persisted.slice(0, 200) : 'no matching assistant message'
      );
    } catch (error) {
      check('the settled answer is persisted in conversation history', false, String(error));
    }

    const productionAfter = collectProductionSnapshot();
    report.productionSnapshot.after = productionAfter;
    const productionDiff = compareProductionSnapshot(productionBefore, productionAfter);
    check('production data root untouched', !productionDiff.changed, JSON.stringify(productionDiff));
  } catch (error) {
    fatal = error;
    console.error(`[b2-timeout] FATAL: ${error && error.stack ? error.stack : error}`);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    await sleep(1200);
    try {
      report.llamaLogTail = readLlamaLog().slice(-16000);
    } catch {
      report.llamaLogTail = null;
    }
    try {
      report.appLogTail = readFileSync(join(ROOT, 'logs', 'app.log'), 'utf8').slice(-12000);
    } catch {
      report.appLogTail = null;
    }
  }

  report.finishedAt = new Date().toISOString();
  report.fatal = fatal ? String(fatal) : null;
  report.failures = results.filter((r) => !r.ok);
  report.verdict = fatal || report.failures.length > 0 ? 'FAIL' : 'PASS';
  writeFileSync(join(EVIDENCE, 'report-timeout-native.json'), JSON.stringify(report, null, 2));
  console.log(`\n[b2-timeout] ${report.verdict} — ${results.filter((r) => r.ok).length}/${results.length} checks`);
  console.log(`[b2-timeout] evidence: ${join(EVIDENCE, 'report-timeout-native.json')}`);
  if (report.verdict !== 'PASS') process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
