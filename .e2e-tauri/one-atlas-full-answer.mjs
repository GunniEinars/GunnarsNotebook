/**
 * ONE ATLAS — P2 full-answer preservation acceptance.
 *
 * Drives the REAL built release binary (unbundled, no installer) under a
 * disposable `GUNNARS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER`, against a
 * deterministic localhost fixture provider. No production database, profile,
 * credentials or mailbox is read.
 *
 * What this proves:
 *   1. a long deterministic project briefing appears in the chat IN FULL;
 *   2. the durable `ai_conversations` row stores EXACTLY that text (no 2,000-
 *      character slice, no collapsed whitespace);
 *   3. the same text and messageId come back after a FULL PROCESS RESTART;
 *   4. a later turn does not shorten the earlier answer or move its id;
 *   5. a decoy project's conversation is not written by the target project's
 *      turn;
 *   6. the whole sequence makes no provider request and writes no register row.
 *
 * Run: node .e2e-tauri/one-atlas-full-answer.mjs
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
const TAG = '[full-answer]';
const MSEDGEDRIVER = process.env.GNN_MSEDGEDRIVER || join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_full_answer_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-01-one-atlas-full-answer');
const FAKE_PORT = 16100 + (process.pid % 200);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const DAY = 86_400_000;
const NOW = Date.now();
const PROJECT = 'P2 Full Answer';
const DECOY = 'P2 Decoy';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedDb: DB_PATH,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fakeModelBase: FAKE_BASE,
  checks: results,
  lengths: {},
  hashes: {},
  limitations: [
    'Deterministic localhost fixture provider: this proves application plumbing and deterministic rendering, NOT real-model answer quality.',
    'Synthetic local data only; no production project, database, credentials, profile or mailbox was read.',
    'The long answer is produced by the deterministic briefing route (no provider call), which is the reported defect shape (6,313 displayed / 2,001 stored).',
    'The durable 200-message / 200,000-character cap is existing policy and is unchanged; the unit suite reproduces its whole-message eviction separately.',
  ],
};
let fakeServer = null;
let session = null;
let MAIN = null;
let DECOY_ID = null;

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

async function assistantTexts(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
    return nodes.map((n) => n.innerText);`);
}

async function runTurn(driver, text) {
  const before = (await fakeRequests()).length;
  const { ta, start } = await beginTurn(driver, text);
  await waitIdle(ta);
  const answers = await assistantTexts(driver);
  await sleep(400);
  const after = await fakeRequests();
  return {
    answer: answers.length ? answers[answers.length - 1] : '',
    answers,
    newRequests: after.slice(before).filter((row) => !isStatusProbe(row)),
    elapsedMs: Date.now() - start,
  };
}

/**
 * Turn background autonomy off in the UI preference store. This is a test
 * environment; the loop would otherwise poll and could add a provider request
 * that has nothing to do with this acceptance.
 */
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

function longLabel(prefix, i) {
  return (
    `${prefix} ${String(i + 1).padStart(2, '0')}: ` +
    'Tryggingar vegna burðarvirkis, brunahólfunar og steypuframkvæmda í kjallara '.repeat(3)
  );
}

async function seed(driver) {
  const project = await invoke(driver, 'project_create', { data: { name: PROJECT, status: 'active' } });
  if (!project?.id) throw new Error('target project was not created');
  const decoy = await invoke(driver, 'project_create', { data: { name: DECOY, status: 'active' } });
  if (!decoy?.id) throw new Error('decoy project was not created');
  MAIN = project.id;
  DECOY_ID = decoy.id;

  for (let i = 0; i < 10; i += 1) {
    await invoke(driver, 'task_create', {
      data: {
        projectId: MAIN,
        title: longLabel('Verkþáttur', i),
        status: 'todo',
        priority: 'critical',
        assignee: 'Anna Jónsdóttir',
        dueDate: NOW - (4 + i) * DAY,
      },
    });
  }
  for (let i = 0; i < 12; i += 1) {
    await invoke(driver, 'rfi_create', {
      data: {
        projectId: MAIN,
        rfiNo: `RFI-${String(i + 1).padStart(3, '0')}`,
        subject: longLabel('Upplýsingabeiðni', i),
        question: longLabel('Spurning', i),
        status: 'submitted',
        priority: 'high',
        assignedTo: 'Anna Jónsdóttir',
        dateRaised: NOW - 20 * DAY,
        responseDue: NOW - (2 + i) * DAY,
      },
    });
  }
  for (let i = 0; i < 12; i += 1) {
    await invoke(driver, 'co_create', {
      data: {
        projectId: MAIN,
        coNumber: `CO-${String(i + 1).padStart(3, '0')}`,
        title: longLabel('Breyting', i),
        description: longLabel('Lýsing', i),
        status: 'pending',
        dateRequired: NOW - (3 + i) * DAY,
        costImpact: 1_000_000 + i,
      },
    });
  }
  for (let i = 0; i < 8; i += 1) {
    await invoke(driver, 'risk_create', {
      data: {
        projectId: MAIN,
        title: longLabel('Áhætta', i),
        description: longLabel('Mat', i),
        status: 'open',
        likelihood: 4,
        impact: 5,
        owner: 'Björn Sveinsson',
        dueDate: NOW - (2 + i) * DAY,
      },
    });
  }
  for (let i = 0; i < 10; i += 1) {
    await invoke(driver, 'deliverable_create', {
      data: {
        projectId: MAIN,
        code: `D-${i + 1}`,
        title: longLabel('Afurð', i),
        status: 'in_progress',
        priority: 'high',
        plannedDue: NOW - (5 + i) * DAY,
        phase: 'Framkvæmdir',
      },
    });
  }
  await invoke(driver, 'task_create', {
    data: { projectId: DECOY_ID, title: 'DECOY — must not appear', status: 'todo' },
  });

  return { projectId: MAIN, decoyId: DECOY_ID };
}

function readDb() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const all = (sql, ...args) => db.prepare(sql).all(...args);
    const counts = {
      projects: all('SELECT COUNT(*) AS n FROM projects')[0]?.n ?? 0,
      tasks: all('SELECT COUNT(*) AS n FROM tasks')[0]?.n ?? 0,
      rfis: all('SELECT COUNT(*) AS n FROM rfis')[0]?.n ?? 0,
      changeOrders: all('SELECT COUNT(*) AS n FROM change_orders')[0]?.n ?? 0,
      risks: all('SELECT COUNT(*) AS n FROM project_risks')[0]?.n ?? 0,
      deliverables: all('SELECT COUNT(*) AS n FROM project_deliverables')[0]?.n ?? 0,
      conversations: all('SELECT COUNT(*) AS n FROM ai_conversations')[0]?.n ?? 0,
    };
    const conversations = all('SELECT id, project_id, messages FROM ai_conversations ORDER BY id').map(
      (row) => {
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
            conversationProjectId: m?.conversationProjectId ?? null,
            content: String(m?.content ?? ''),
          })),
        };
      }
    );
    const registerTotal = counts.tasks + counts.rfis + counts.changeOrders + counts.risks + counts.deliverables;
    return { counts, conversations, registerTotal };
  } finally {
    db.close();
  }
}

function answerRow(db, hash) {
  const expected = hash;
  for (const conversation of db.conversations) {
    for (const message of conversation.messages) {
      if (message.role === 'assistant' && sha256(norm(message.content)) === expected) {
        return { conversationId: conversation.id, message };
      }
    }
  }
  return null;
}

function conversationsFor(db, projectId) {
  return db.conversations.filter((c) => c.projectId === projectId);
}

async function main() {
  preflight();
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
    // ── 0. First launch, isolated data root, seed synthetic rows ────────────
    session = await startSession('full-answer-1');
    let driver = session.driver;
    await mountReady(driver);
    check(
      'isolated data root is the throwaway root',
      String((await invoke(driver, 'data_root_status'))?.root ?? '')
        .toLowerCase()
        .includes(ROOT.toLowerCase())
    );
    await disableBackground(driver);
    const seeded = await seed(driver);
    const seededDb = readDb();
    report.snapshots = { seeded: seededDb.counts };
    check(
      'synthetic target and decoy projects seeded',
      seededDb.counts.projects === 2 &&
        seededDb.counts.tasks === 11 &&
        seededDb.counts.rfis === 12 &&
        seededDb.counts.changeOrders === 12 &&
        seededDb.counts.risks === 8 &&
        seededDb.counts.deliverables === 10,
      JSON.stringify(seededDb.counts)
    );

    // ── 1. A LONG deterministic briefing through the real UI ────────────────
    await go(driver, `#/projects/${seeded.projectId}`);
    await openAtlas(driver);
    const briefing = await runTurn(
      driver,
      `Give me a complete briefing on ${PROJECT}. What has happened recently, what is still open, what requires attention, and what should I do next?`
    );
    const visible = norm(briefing.answer);
    report.lengths.visible = visible.length;
    report.hashes.visible = sha256(visible);
    check(
      'the deterministic answer is displayed and exceeds 6,000 characters',
      visible.length > 6000,
      `${visible.length} chars`
    );
    check(
      'the deterministic briefing made no provider request',
      briefing.newRequests.length === 0,
      `${briefing.newRequests.length} request(s)`
    );

    let db = readDb();
    const targetConversations = conversationsFor(db, seeded.projectId);
    report.snapshots.afterTurn = db.counts;
    check(
      'the target project owns exactly one conversation row',
      targetConversations.length === 1,
      `${targetConversations.length} row(s): ${targetConversations.map((c) => c.id).join(', ')}`
    );
    const assistant = targetConversations[0].messages.filter((m) => m.role === 'assistant').at(-1);
    if (!assistant) throw new Error('no assistant row was stored');
    report.lengths.persisted = assistant.content.length;
    report.hashes.persisted = sha256(norm(assistant.content));
    check(
      'the persisted answer is EXACTLY the displayed answer',
      norm(assistant.content) === visible,
      `${assistant.content.length} vs ${visible.length} chars; stored hash ${report.hashes.persisted}`
    );
    check(
      'the persisted answer is not a 2,000-character slice',
      assistant.content.length > 6000 && !assistant.content.endsWith('…'),
      `${assistant.content.length} chars`
    );
    const messageId = assistant.messageId;
    check('the persisted answer carries a stable message id', Boolean(messageId), String(messageId));

    // A later turn in the SAME project conversation must not shorten it. It is a
    // deterministic status request, so it also makes no provider request.
    const second = await runTurn(driver, `Hvað er staðan á verkefninu ${PROJECT}?`);
    check(
      'the later deterministic status turn made no provider request',
      second.newRequests.length === 0,
      `${second.newRequests.length} request(s)`
    );
    db = readDb();
    const afterSecond = conversationsFor(db, seeded.projectId)[0];
    const stillThere = afterSecond.messages.find((m) => m.messageId === messageId);
    check(
      'a later turn keeps the earlier answer whole and its id unchanged',
      Boolean(stillThere) && norm(stillThere.content) === visible && stillThere.messageId === messageId,
      `${stillThere ? stillThere.content.length : 0} chars`
    );
    check(
      'the later turn appended without duplicating the earlier turn',
      afterSecond.messages.filter((m) => m.messageId === messageId).length === 1
    );
    check(
      'no register row was written by either turn',
      db.registerTotal === seededDb.registerTotal,
      `${seededDb.registerTotal} → ${db.registerTotal}`
    );
    check(
      'the decoy project has no conversation row',
      conversationsFor(db, seeded.decoyId).length === 0
    );
    report.lengths.secondAnswer = norm(second.answer).length;

    // ── 2. A FULL PROCESS RESTART — stop the app, start it again ────────────
    await session.stop();
    session = null;
    await sleep(1500);
    session = await startSession('full-answer-2');
    driver = session.driver;
    await mountReady(driver);
    await disableBackground(driver);
    await go(driver, `#/projects/${seeded.projectId}`);
    await openAtlas(driver);
    await waitFor(
      async () => (await assistantTexts(driver)).some((t) => norm(t).length > 6000),
      45000,
      'the restored long answer did not render after the restart'
    );
    const restored = (await assistantTexts(driver)).map(norm).find((t) => t === visible) ?? '';
    report.lengths.restored = restored.length;
    report.hashes.restored = sha256(restored);
    check(
      'after a process restart the chat shows the SAME full answer',
      restored === visible && restored.length > 6000,
      `${restored.length} chars`
    );

    const restartDb = readDb();
    const restartAssistant = restartDb.conversations
      .flatMap((c) => c.messages)
      .find((m) => m.messageId === messageId);
    check(
      'the restored answer kept its message id and content across the restart',
      Boolean(restartAssistant) &&
        norm(restartAssistant.content) === visible &&
        restartAssistant.messageId === messageId,
      String(messageId)
    );
    check(
      'the restart changed no register row',
      restartDb.registerTotal === seededDb.registerTotal,
      `${restartDb.registerTotal}`
    );
    report.snapshots.restart = restartDb.counts;

    // ── 3. The durable record is found by identity, not by re-asking ────────
    const byHash = answerRow(restartDb, report.hashes.visible);
    check(
      'the exact visible text is addressable in the durable record by content hash',
      Boolean(byHash) && byHash.message.messageId === messageId,
      byHash ? `${byHash.conversationId} / ${byHash.message.messageId}` : 'not found'
    );

    // ── 4. Production untouched ─────────────────────────────────────────────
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
