/**
 * ONE ATLAS — P3 durable conversation retention acceptance.
 *
 * Drives the REAL built release binary (unbundled, no installer) under a
 * disposable `GUNNARS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER`, against a
 * deterministic localhost fixture provider. No production database, profile,
 * credentials or mailbox is read.
 *
 * What this proves through REAL IPC + a REAL process restart:
 *   1. a conversation already over BOTH old limits (201 messages, >200,000
 *      characters) survives an ordinary turn unchanged;
 *   2. the new turn appends to it and does not truncate the oldest message;
 *   3. exact message ids and content come back after a full process restart;
 *   4. a foreign project's conversation is never touched;
 *   5. Clear Chat still removes the transcript durably.
 *
 * Run: node .e2e-tauri/one-atlas-durable-retention.mjs
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const TAG = '[durable-retention]';
const MSEDGEDRIVER = process.env.GNN_MSEDGEDRIVER || join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_durable_retention_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-02-one-atlas-durable-retention');
const FAKE_PORT = 16300 + (process.pid % 100);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const DAY = 86_400_000;
const NOW = Date.now();
const PROJECT = 'P3 Durable Retention';
const DECOY = 'P3 Decoy';
const SEED_COUNT = 201;
const SEED_EARLY_CHARS = 6_306;
const SEED_FILLER_CHARS = 1_050;

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedDb: DB_PATH,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fakeModelBase: FAKE_BASE,
  checks: results,
  numbers: {},
  hashes: {},
  limitations: [
    'Deterministic localhost fixture provider: this proves application plumbing, not real-model answer quality.',
    'Synthetic local data only; no production project, database, credentials, profile or mailbox was read.',
    'Prompt-context boundedness is structurally enforced at the prompt boundary and proven by the unit suite; this harness asserts the durable row, which is the P3 change.',
  ],
};
let fakeServer = null;
let session = null;
let MAIN = null;
let DECOY_ID = null;
let STORAGE_ID = null;
let DECOY_STORAGE_ID = null;

const sha256 = (text) => createHash('sha256').update(String(text), 'utf8').digest('hex');
const norm = (text) => String(text ?? '').replace(/\r\n/g, '\n').trim();

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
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

async function fakeReady() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`${FAKE_BASE}/__test__/requests`);
      if (res.ok) return;
    } catch {
      /* not ready */
    }
    await sleep(100);
  }
  throw new Error('fake model server did not start');
}

async function fakeRequests() {
  try {
    const res = await fetch(`${FAKE_BASE}/__test__/requests`);
    if (!res.ok) return [];
    return (await res.json()).requests || [];
  } catch {
    return [];
  }
}

function isStatusProbe(row) {
  const users = (row?.body?.messages || []).filter((m) => m?.role === 'user');
  return (
    users.length === 1 &&
    String(users[0]?.content ?? '').trim() === 'Say OK' &&
    typeof row?.body?.max_tokens === 'number' &&
    row.body.max_tokens <= 16
  );
}

async function startSession(label) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: ROOT,
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
      GNN_LLAMA_BASE_URL: FAKE_BASE,
    },
    label,
    mountTimeoutMs: 90000,
  });
}

async function mountReady(driver) {
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app UI did not mount'
  );
  await sleep(1200);
}

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(1200);
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    20000,
    'Atlas toggle not found'
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await driver.executeScript('arguments[0].click()', btn);
    await sleep(900);
  }
}

async function chatTextarea(driver) {
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 20000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  return ta;
}

async function beginTurn(driver, text) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(120);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const start = Date.now();
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });
  return { ta, start };
}

async function waitIdle(ta, timeoutMs = 180000) {
  await waitFor(
    async () => (await ta.getAttribute('disabled')) === null,
    timeoutMs,
    'the turn did not finish'
  );
  await sleep(1500);
}

async function runTurn(driver, text) {
  const before = (await fakeRequests()).length;
  const { ta, start } = await beginTurn(driver, text);
  await waitIdle(ta);
  const after = await fakeRequests();
  return {
    newRequests: after.slice(before).filter((row) => !isStatusProbe(row)),
    elapsedMs: Date.now() - start,
  };
}

async function disableBackground(driver) {
  await driver.executeScript(`
    const key = 'gunnars-ai-settings';
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem(key, JSON.stringify(parsed));`);
}

function seedMessages() {
  const list = [];
  list.push({
    role: 'assistant',
    kind: 'assistant',
    content: `EARLY-${'A'.repeat(SEED_EARLY_CHARS - 'EARLY-'.length)}`,
    messageId: 'seed_msg_0',
    conversationProjectId: MAIN,
    projectId: MAIN,
    timestamp: NOW - 300 * DAY,
  });
  for (let i = 1; i < SEED_COUNT; i += 1) {
    list.push({
      role: i % 2 === 1 ? 'user' : 'assistant',
      kind: i % 2 === 1 ? 'user' : 'assistant',
      content: `seed ${i}: ${'s'.repeat(SEED_FILLER_CHARS)}`,
      messageId: `seed_msg_${i}`,
      conversationProjectId: MAIN,
      projectId: MAIN,
      timestamp: NOW - (300 - i) * DAY,
    });
  }
  return list;
}

function readDb() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const conversations = db
      .prepare('SELECT id, project_id, messages FROM ai_conversations ORDER BY id')
      .all()
      .map((row) => {
        let messages = [];
        try {
          messages = JSON.parse(String(row.messages ?? '[]'));
        } catch {
          messages = [];
        }
        return {
          id: String(row.id),
          projectId: row.project_id,
          messages: messages.map((m) => ({
            messageId: m?.messageId ?? null,
            role: m?.role ?? null,
            content: String(m?.content ?? ''),
          })),
        };
      });
    const counts = {
      projects: db.prepare('SELECT COUNT(*) AS n FROM projects').get()?.n ?? 0,
      tasks: db.prepare('SELECT COUNT(*) AS n FROM tasks').get()?.n ?? 0,
      conversations: conversations.length,
    };
    return { counts, conversations };
  } finally {
    db.close();
  }
}

const conversation = (db, id) => db.conversations.find((c) => c.id === id) ?? null;

async function main() {
  preflight();
  const appStat = statSync(APP_EXE);
  report.appBytes = appStat.size;
  report.appBuiltAt = appStat.mtime.toISOString();
  report.appSha256 = createHash('sha256').update(readFileSync(APP_EXE)).digest('hex');
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  const productionBefore = collectProductionSnapshot();

  fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  fakeServer.stdout.on('data', (d) => process.stdout.write(`[fake] ${d}`));
  fakeServer.stderr.on('data', (d) => process.stderr.write(`[fake] ${d}`));
  await fakeReady();

  let fatal = null;
  try {
    session = await startSession('durable-retention-1');
    let driver = session.driver;
    await mountReady(driver);
    check(
      'isolated data root is the throwaway root',
      String((await invoke(driver, 'data_root_status'))?.root ?? '')
        .toLowerCase()
        .includes(ROOT.toLowerCase())
    );
    await disableBackground(driver);

    const project = await invoke(driver, 'project_create', { data: { name: PROJECT, status: 'active' } });
    const decoy = await invoke(driver, 'project_create', { data: { name: DECOY, status: 'active' } });
    if (!project?.id || !decoy?.id) throw new Error('projects were not created');
    MAIN = project.id;
    DECOY_ID = decoy.id;
    STORAGE_ID = `default-main-chat::${MAIN}`;
    DECOY_STORAGE_ID = `default-main-chat::${DECOY_ID}`;

    await invoke(driver, 'task_create', {
      data: { projectId: MAIN, title: 'P3 seeded task', status: 'todo', dueDate: NOW - DAY },
    });

    const seeded = seedMessages();
    const seededChars = seeded.reduce((n, m) => n + m.content.length, 0);
    // Raw Tauri command name + the `{ data }` wrapper the adapter applies.
    await invoke(driver, 'conversation_save', {
      data: {
        id: STORAGE_ID,
        projectId: MAIN,
        title: 'P3 seeded',
        messages: seeded,
      },
    });
    await invoke(driver, 'conversation_save', {
      data: {
        id: DECOY_STORAGE_ID,
        projectId: DECOY_ID,
        title: 'P3 decoy',
        messages: [
          { role: 'user', content: 'decoy question', messageId: 'decoy_1', conversationProjectId: DECOY_ID },
          { role: 'assistant', content: 'decoy answer', messageId: 'decoy_2', conversationProjectId: DECOY_ID },
        ],
      },
    });

    let db = readDb();
    const before = conversation(db, STORAGE_ID);
    report.numbers.seededMessages = before?.messages.length ?? 0;
    report.numbers.seededChars = seededChars;
    report.hashes.early = sha256(seeded[0].content);
    check(
      'the conversation is seeded over BOTH old limits (201 messages, >200,000 chars)',
      before?.messages.length === SEED_COUNT && seededChars > 200_000,
      `${before?.messages.length} messages, ${seededChars} chars`
    );

    // ── An ordinary turn in the seeded conversation ─────────────────────────
    await go(driver, `#/projects/${MAIN}`);
    await openAtlas(driver);
    const turn = await runTurn(driver, `Hvað er staðan á verkefninu ${PROJECT}?`);
    check(
      'the deterministic status turn made no provider request',
      turn.newRequests.length === 0,
      `${turn.newRequests.length} request(s)`
    );

    db = readDb();
    const afterTurn = conversation(db, STORAGE_ID);
    const afterChars = (afterTurn?.messages ?? []).reduce((n, m) => n + m.content.length, 0);
    report.numbers.afterTurnMessages = afterTurn?.messages.length ?? 0;
    report.numbers.afterTurnChars = afterChars;
    report.hashes.afterTurnEarly = sha256(afterTurn?.messages?.[0]?.content ?? '');
    check(
      'the turn appended to the transcript instead of replacing it',
      (afterTurn?.messages.length ?? 0) > SEED_COUNT,
      `${SEED_COUNT} → ${afterTurn?.messages.length ?? 0}`
    );
    check(
      'the oldest completed answer is still first, full and id-stable',
      afterTurn?.messages?.[0]?.messageId === 'seed_msg_0' &&
        afterTurn?.messages?.[0]?.content === seeded[0].content &&
        report.hashes.afterTurnEarly === report.hashes.early,
      `${afterTurn?.messages?.[0]?.content.length ?? 0} chars`
    );
    check(
      'the transcript still exceeds 200,000 characters after the turn',
      afterChars > 200_000,
      `${afterChars} chars`
    );
    check(
      'every seeded message id is still present exactly once',
      seeded.every(
        (m) => (afterTurn?.messages ?? []).filter((x) => x.messageId === m.messageId).length === 1
      )
    );
    const decoyAfterTurn = conversation(db, DECOY_STORAGE_ID);
    check(
      'the foreign project conversation is untouched',
      decoyAfterTurn?.messages.length === 2 &&
        decoyAfterTurn.messages[0].messageId === 'decoy_1' &&
        decoyAfterTurn.messages[1].messageId === 'decoy_2'
    );

    // ── Full process restart ────────────────────────────────────────────────
    await session.stop();
    session = null;
    await sleep(1500);
    session = await startSession('durable-retention-2');
    driver = session.driver;
    await mountReady(driver);
    await disableBackground(driver);

    const restartDb = readDb();
    const restarted = conversation(restartDb, STORAGE_ID);
    report.numbers.restartMessages = restarted?.messages.length ?? 0;
    report.hashes.restartEarly = sha256(restarted?.messages?.[0]?.content ?? '');
    check(
      'after a process restart the transcript keeps every message',
      restarted?.messages.length === afterTurn?.messages.length,
      `${restarted?.messages.length ?? 0} vs ${afterTurn?.messages.length ?? 0}`
    );
    check(
      'after a process restart ids and the oldest answer are byte-identical',
      restarted?.messages?.[0]?.messageId === 'seed_msg_0' &&
        report.hashes.restartEarly === report.hashes.early &&
        seeded.every(
          (m) => (restarted?.messages ?? []).filter((x) => x.messageId === m.messageId).length === 1
        )
    );

    // ── Clear Chat through the REAL control ─────────────────────────────────
    await go(driver, `#/projects/${MAIN}`);
    await openAtlas(driver);
    const clearBtn = await driver.wait(
      until.elementLocated(By.css('[data-testid="atlas-clear"]')),
      20000,
      'Clear control not found'
    );
    await driver.executeScript('arguments[0].click()', clearBtn);
    await sleep(600);
    const confirm = await driver.wait(
      until.elementLocated(
        By.xpath("//*[@role='alertdialog']//button[not(@disabled)][last()]")
      ),
      10000,
      'Clear confirmation not found'
    );
    await driver.executeScript('arguments[0].click()', confirm);
    await sleep(2500);

    const clearedDb = readDb();
    const cleared = conversation(clearedDb, STORAGE_ID);
    check(
      'Clear Chat removes the transcript durably',
      cleared === null || cleared.messages.length === 0,
      cleared ? `${cleared.messages.length} message(s) remain` : 'row removed'
    );
    const decoyAfterClear = conversation(clearedDb, DECOY_STORAGE_ID);
    check(
      'Clear Chat leaves the foreign project conversation intact',
      decoyAfterClear?.messages.length === 2
    );

    const productionAfter = collectProductionSnapshot();
    const prod = compareProductionSnapshot(productionBefore, productionAfter);
    check(
      'production data and profile are untouched',
      prod.dataChanged === false && prod.localChanged === false,
      JSON.stringify(prod)
    );
  } catch (error) {
    fatal = error;
    console.error(`${TAG} FATAL:`, error);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* ignore */
    }
    try {
      if (fakeServer) fakeServer.kill();
    } catch {
      /* ignore */
    }
  }

  report.finishedAt = new Date().toISOString();
  report.failures = results.filter((r) => !r.ok).length;
  report.result = fatal ? 'ERROR' : report.failures === 0 ? 'PASS' : 'FAIL';
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  writeFileSync(join(EVIDENCE_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(
    `\n${TAG} ${report.result}: ${results.length - report.failures}/${results.length} checks passed`
  );
  if (fatal) console.error(fatal.stack || String(fatal));
  process.exit(report.result === 'PASS' ? 0 : 1);
}

main();
