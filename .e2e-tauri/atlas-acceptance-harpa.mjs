/**
 * ATLAS 3.67.0 — the REAL Harpa acceptance (release Part X / AV).
 *
 * Drives the FINAL BUILT application, on this machine's REAL Outlook mailbox
 * (through the app's own read-only COM reader) and the REAL configured cloud
 * provider (the copied settings row holds the encrypted key; the PBKDF2 salt
 * lives in %APPDATA%, so a DB COPY decrypts it — the same machine, the same
 * configuration, and the live database is never touched).
 *
 * The exact request, with NO date given:
 *
 *   "Harpa Steinunn sendi mér email varðandi m-húsið og brunahólfun í kjallara.
 *    Hvað þarf ég að vita?"
 *
 * …then the follow-ups the release asks for, in order.
 *
 * WHAT IS ASSERTED, AND WHY IT IS THE RIGHT ASSERTION
 *
 *   • The reply NAMES Harpa and the topic/project (loose on wording, strict on
 *     substance — a model may phrase "brunahólfun í kjallara" as it likes, but
 *     it must have found HER and the SUBJECT MATTER).
 *   • The message is INGESTED, exactly once, with the provider identity of the
 *     real mail (asserted by count plus a stable externalId).
 *   • The follow-ups re-USE the communication: no second row, no duplicate.
 *   • NO register was mutated by any of it: rfis/tasks/risks counts are
 *     identical before and after. The acceptance is READ-ONLY on project data.
 *
 * Privacy: nothing here prints a message body or a full subject. Diagnostics are
 * counts, booleans and ids. Full reply texts are written to a TEMP report file
 * for local inspection only and are never committed.
 *
 * Run:  node .e2e-tauri/atlas-acceptance-harpa.mjs
 *       node .e2e-tauri/atlas-acceptance-harpa.mjs --db <copied.db>   (skip the copy)
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, copyFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const REAL_DB = join(os.homedir(), 'AppData', 'Roaming', 'com.gunnar.notebook', 'database', 'gunnars.db');
const argDb = process.argv.indexOf('--db');
const WORK_DB = argDb > -1 ? process.argv[argDb + 1] : join(os.tmpdir(), `gn_acceptance_harpa_${process.pid}.db`);
const REPORT_PATH = join(os.tmpdir(), `gn_acceptance_harpa_report_${process.pid}.json`);

const TD_PORT = 4444;
const NATIVE_PORT = 4445;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The real request, exactly as the release specifies it.
const TURNS = [
  {
    id: 'harpa',
    text: 'Harpa Steinunn sendi mér email varðandi m-húsið og brunahólfun í kjallara. Hvað þarf ég að vita?',
  },
  { id: 'answer-her', text: 'Þarf ég að svara henni?' },
  { id: 'deadline', text: 'Var einhver deadline?' },
  { id: 'open-matter', text: 'Tengist þetta einhverju opnu máli hjá okkur?' },
  { id: 'what-changed', text: 'Hvað hefur breyst síðan við töluðum síðast?' },
];

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(REAL_DB) && argDb === -1) missing.push(`real database: ${REAL_DB}`);
  if (missing.length) {
    console.error('[acceptance] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
}

/**
 * Copy the REAL database — and its WAL — so the acceptance runs against the
 * real configuration (encrypted keys included) while the live file is never
 * opened for writing by the test instance.
 */
function copyRealDatabase() {
  if (argDb > -1) return WORK_DB;
  for (const suffix of ['', '-wal', '-shm']) {
    const from = REAL_DB + suffix;
    if (existsSync(from)) copyFileSync(from, WORK_DB + suffix);
  }
  // TRUE COLD START. The copied database still holds the earlier conversation —
  // the one where the date WAS eventually supplied — and a model that can read
  // it would "find" the mail through history rather than through the search.
  // Clearing it is what makes the no-date claim mean something.
  try {
    // A script FILE, not `python -c`: the command has to survive a cmd.exe /
    // PowerShell hop, and nested quoting through two shells is how a "clearing"
    // step silently does nothing (measured: the model then answered from the
    // old transcript, without searching at all).
    const clearer = join(os.tmpdir(), `gn_acceptance_clear_${process.pid}.py`);
    writeFileSync(
      clearer,
      [
        'import sqlite3, sys',
        'c = sqlite3.connect(sys.argv[1])',
        "c.execute('DELETE FROM ai_conversations')",
        "c.execute(\"DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'\")",
        'c.commit()',
        'c.close()',
        "print('cleared')",
      ].join('\n'),
      'utf8',
    );
    const out = execSync(`python "${clearer}" "${WORK_DB}"`, { encoding: 'utf8' });
    console.log(`[acceptance] cleared the copied database's chat history (cold start): ${out.trim()}`);
  } catch (err) {
    console.warn(`[acceptance] could not clear chat history (running with it): ${err.message}`);
  }
  console.log(`[acceptance] using a COPY of the real database: ${WORK_DB}`);
  return WORK_DB;
}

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

async function openChat(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    30000, 'Atlas toggle button not found',
  );
  const expanded = await btn.getAttribute('aria-expanded');
  if (expanded !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat textarea did not appear');
  await driver.wait(until.elementIsVisible(textarea), 15000, 'chat textarea not visible');
}

async function sendChatMessage(driver, text, { timeoutMs = 360000 } = {}) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea is not visible before send');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await driver.wait(async () => (await textarea.getAttribute('disabled')) !== null, 8000,
    'chat did not appear to start (textarea never disabled)');
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, timeoutMs,
    `chat turn did not finish within ${Math.round(timeoutMs / 1000)}s`);
  await sleep(1500); // let the last streamed paint settle
}

async function lastAssistantMessageText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  if (nodes.length === 0) return '';
  return await nodes[nodes.length - 1].getText();
}

/** The real mailbox data the acceptance asserts against, read through the app. */
async function ledgerState(driver) {
  const communications = await invoke(driver, 'communication_list', {});
  const loops = await invoke(driver, 'assistant_open_loop_list', { includeTerminal: false, limit: 200 });
  // The chat panel's own conversation id (`MAIN_CHAT_CONVERSATION_ID`), so the
  // working-memory assertion reads the SAME scope the turn wrote.
  const focusRaw = await invoke(driver, 'app_state_get', { key: 'assistant_focus_v1:default-main-chat' }).catch(() => null);
  let focus = null;
  try { focus = focusRaw ? JSON.parse(focusRaw) : null; } catch { focus = null; }
  return { communications: communications ?? [], loops: loops ?? [], focus };
}

async function registerCounts(driver) {
  const [rfis, tasks, risks] = await Promise.all([
    invoke(driver, 'rfi_list', {}).catch(() => []),
    invoke(driver, 'task_list', {}).catch(() => []),
    invoke(driver, 'risk_list', {}).catch(() => []),
  ]);
  return { rfis: (rfis ?? []).length, tasks: (tasks ?? []).length, risks: (risks ?? []).length };
}

async function main() {
  preflight();
  copyRealDatabase();

  const report = {
    startedAt: new Date().toISOString(),
    workDb: WORK_DB,
    turns: [],
    assertions: [],
    failures: [],
    replyTexts: [],
  };
  const assert = (name, ok, detail = '') => {
    report.assertions.push({ name, ok, detail });
    if (!ok) report.failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`[acceptance] ${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
  };

  const td = spawn(TAURI_DRIVER, [
    '--port', String(TD_PORT),
    '--native-port', String(NATIVE_PORT),
    '--native-driver', MSEDGEDRIVER,
  ], {
    // The app is a grandchild (tauri-driver -> msedgedriver -> app) and inherits
    // this env, so the COPIED database path reaches the app process. Spawning a
    // second app instance by hand would leave the driver's own instance on the
    // REAL database, which is exactly what this harness must never do.
    env: { ...process.env, GUNNARS_DB_PATH: WORK_DB },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  td.on('exit', (code) => { if (code) console.error(`[acceptance] tauri-driver exited early: ${code}`); });
  let driver;

  try {
    await sleep(2500);
    const caps = new Capabilities();
    caps.set('tauri:options', { application: APP_EXE });
    caps.setBrowserName('wry');
    driver = await new Builder()
      .withCapabilities(caps)
      .usingServer(`http://127.0.0.1:${TD_PORT}`)
      .build();

    await driver.wait(async () => {
      try {
        return await driver.executeScript(
          "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
        );
      } catch { return false; }
    }, 90000, 'app UI did not come up');
    await sleep(4000);

    const projects = await invoke(driver, 'project_list', {});
    const menningarhus = (projects ?? []).find((p) => String(p.name ?? '').includes('Menningarhús'));
    assert('the canonical project exists in the copied database', !!menningarhus,
      menningarhus ? String(menningarhus.projectNr) : 'not found');

    const before = await ledgerState(driver);
    const regsBefore = await registerCounts(driver);
    const idsBefore = new Set(before.communications.map((c) => String(c.id)));

    await openChat(driver);

    for (const turn of TURNS) {
      console.log(`[acceptance] turn "${turn.id}": ${turn.text}`);
      const started = Date.now();
      await sendChatMessage(driver, turn.text);
      const reply = await lastAssistantMessageText(driver);
      const elapsed = Date.now() - started;
      report.turns.push({ id: turn.id, text: turn.text, elapsedMs: elapsed, replyLength: reply.length });
      report.replyTexts.push({ id: turn.id, reply });

      const lower = reply.toLowerCase();
      if (turn.id === 'harpa') {
        assert('turn 1 names Harpa', lower.includes('harpa'));
        assert(
          'turn 1 identifies the subject matter or the project',
          lower.includes('brunahólf') || lower.includes('kjallara') || lower.includes('m-hús') ||
            lower.includes('m hús') || lower.includes('menningarhús'),
        );
        assert('turn 1 is not an empty answer', reply.trim().length > 40, `${reply.length} chars`);
      } else {
        assert(`turn "${turn.id}" answers with something`, reply.trim().length > 10, `${reply.length} chars`);
      }

      const after = await ledgerState(driver);
      const newRows = after.communications.filter((c) => !idsBefore.has(String(c.id)));
      report.turns[report.turns.length - 1].newCommunications = newRows.length;
      report.turns[report.turns.length - 1].loopsLive = after.loops.length;

      if (turn.id === 'harpa') {
        assert('turn 1 ingested the message into the ledger', newRows.length >= 1, `${newRows.length} new row(s)`);
        // The found row must be from the real person the request named.
        const harpaRow = newRows.find((r) => String(r.senderName ?? '').toLowerCase().includes('harpa'));
        assert('the ingested message is from Harpa', !!harpaRow);
        if (harpaRow) {
          report.foundExternalIdPrefix = String(harpaRow.externalId ?? '').slice(0, 12);
        }
        // Working memory: the turn's focus names her and points at the message,
        // which is what makes the follow-ups answerable without re-searching.
        assert('the conversation focus was written', !!after.focus && !!after.focus.updatedAt);
        assert('the focus names the person', String(after.focus?.personName ?? '').toLowerCase().includes('harpa'));
        assert('the focus points at the message under discussion', !!after.focus?.communicationId);
      } else if (turn.id === 'answer-her' || turn.id === 'deadline') {
        // DUPLICATION is the failure — the same provider identity stored twice.
        // A follow-up that legitimately finds another message in the thread is
        // not a defect, and forbidding it would forbid gaining context.
        const externalIds = after.communications.map((c) => String(c.externalId ?? ''));
        assert(`turn "${turn.id}" duplicated nothing`, new Set(externalIds).size === externalIds.length,
          `${externalIds.length} rows, ${new Set(externalIds).size} distinct ids`);
      }
    }

    // The whole acceptance is READ-ONLY on project data.
    const regsAfter = await registerCounts(driver);
    assert('no register was mutated by the acceptance',
      regsAfter.rfis === regsBefore.rfis && regsAfter.tasks === regsBefore.tasks && regsAfter.risks === regsBefore.risks,
      `rfis ${regsBefore.rfis}→${regsAfter.rfis}, tasks ${regsBefore.tasks}→${regsAfter.tasks}, risks ${regsBefore.risks}→${regsAfter.risks}`);

    const final = await ledgerState(driver);
    const harpaRows = final.communications.filter((c) => String(c.senderName ?? '').toLowerCase().includes('harpa'));
    assert('each Harpa message exists EXACTLY ONCE after the whole sequence', (() => {
      const seen = new Set();
      for (const row of harpaRows) {
        const key = String(row.externalId ?? row.id);
        if (seen.has(key)) return false;
        seen.add(key);
      }
      return true;
    })(), `${harpaRows.length} row(s)`);
    report.finalHarpaRows = harpaRows.length;
    report.finalCommunications = final.communications.length;
    report.finalLoops = final.loops.length;

    report.finishedAt = new Date().toISOString();
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[acceptance] report written: ${REPORT_PATH}`);
  } catch (err) {
    report.error = String(err && err.message ? err.message : err);
    try { writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8'); } catch { /* best effort */ }
    console.error('[acceptance] ERROR:', report.error);
    process.exitCode = 1;
  } finally {
    try { if (driver) await driver.quit(); } catch { /* session already closed */ }
    try { td.kill(); } catch { /* already gone */ }
  }

  if (report.error) {
    console.error('[acceptance] the run did not complete:', report.error);
    process.exitCode = 1;
  } else if (report.failures.length > 0) {
    console.error(`[acceptance] ${report.failures.length} FAILED assertion(s):`);
    for (const f of report.failures) console.error(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log('[acceptance] ALL ASSERTIONS PASSED');
  }
  // Deliberately NOT deleting WORK_DB: it is the evidence for "ingested once",
  // and it is a copy. Remove it by hand after reviewing the report.
}

main();
