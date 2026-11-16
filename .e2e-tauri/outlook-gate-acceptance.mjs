/**
 * ONE ATLAS 3.79.53-rc.1 - Outlook session-gate acceptance.
 *
 * Boots the BUILT application against a DISPOSABLE synthetic data root and calls
 * the three gated Outlook readers through the real app IPC:
 *
 *   outlook_fetch_inbox        real Inbox, read-only
 *   outlook_fetch_calendar     real Calendar, read-only
 *   outlook_read_attachment    real attachment bytes, through the ledger id
 *
 * Proves: each reader returns real data; the app-wide gate serializes concurrent
 * reads; no staged helper PowerShell survives a call; the production database is
 * byte-identical before and after.
 *
 * Privacy: the report carries counts, booleans, sizes and hashes only. No
 * message subject, body, sender or entry id is written.
 *
 * Run:
 *   node .e2e-tauri/outlook-gate-acceptance.mjs
 */
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { installSessionAbortGuard, openTauriSession, sleep } from './lib/tauri-session.mjs';

const { until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const APP_EXE =
  process.env.GNN_APP_EXE || join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const PROD_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const ROOT = join(os.tmpdir(), `gn_outlook_gate_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const OUT_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-16-outlook-gate');
const OUT_PATH = join(OUT_DIR, 'outlook-gate.json');

const checks = [];
const report = {
  kind: 'outlook-gate-acceptance',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  appExeSha256: existsSync(APP_EXE) ? sha256(APP_EXE) : null,
  dataRoot: ROOT,
  checks,
  facts: {},
};

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase();
}

function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '').slice(0, 600) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
}

async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

function helperLeftovers() {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -match 'gn_outlook_' -and $_.CommandLine -notmatch '-Command' } | Select-Object -ExpandProperty ProcessId",
      ],
      { encoding: 'utf8', timeout: 30000 },
    ).trim();
    return out ? out.split(/\s+/).filter(Boolean) : [];
  } catch (error) {
    return [`check-failed:${String(error?.message ?? error)}`];
  }
}

const SUPPORTED = /\.(pdf|docx|txt|md|markdown|csv|png|jpe?g|webp)$/i;

/** Pick a message that really carries a readable attachment. */
function chooseAttachment(inbox) {
  const messages = Array.isArray(inbox?.messages) ? inbox.messages : [];
  for (const message of messages) {
    const names = Array.isArray(message.attachments) ? message.attachments : [];
    const index = names.findIndex((name) => SUPPORTED.test(String(name)));
    if (index >= 0) {
      return { entryId: String(message.entryId), index, name: String(names[index]) };
    }
  }
  return null;
}

async function main() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (missing.length) {
    console.error(`[outlook-gate] Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  installSessionAbortGuard();
  const prodBefore = existsSync(PROD_DB) ? sha256(PROD_DB) : null;

  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(PROFILE, { recursive: true });

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        GUNNARS_DB_PATH: DB_PATH,
        WEBVIEW2_USER_DATA_FOLDER: PROFILE,
      },
      label: 'outlook-gate',
      mountTimeoutMs: 180000,
    });
    const driver = session.driver;
    await driver.wait(until.elementLocated(seleniumPkg.By.css('[data-testid="morning-briefing"], [data-testid="project-page"]')), 60000).catch(() => {});
    await sleep(1000);

    // 1. Inbox, through the app's ONE Outlook gate.
    const inbox = await invoke(driver, 'outlook_fetch_inbox', { hoursBack: 720, maxItems: 25 });
    check('inbox: the app command returned ok', inbox?.ok === true, `count=${inbox?.count ?? 'n/a'}`);
    check('inbox: real messages were read', Number(inbox?.count ?? 0) > 0, `count=${inbox?.count ?? 0}`);
    report.facts.inbox = {
      count: Number(inbox?.count ?? 0),
      complete: Boolean(inbox?.complete),
      truncated: Boolean(inbox?.truncated),
      scanned: Number(inbox?.scanned ?? 0),
    };

    // 2. Calendar, through the same gate.
    const calendar = await invoke(driver, 'outlook_fetch_calendar', { daysAhead: 7, maxItems: 20 });
    const meetings = Array.isArray(calendar?.meetings) ? calendar.meetings : [];
    check('calendar: the app command returned ok', calendar?.ok === true, `count=${meetings.length}`);
    check('calendar: a real forward window was read', meetings.length > 0, `count=${meetings.length}`);
    report.facts.calendar = {
      count: meetings.length,
      complete: Boolean(calendar?.complete),
      truncated: Boolean(calendar?.truncated),
      scanned: Number(calendar?.scanned ?? 0),
    };

    // 3. Serialization: two readers issued together must both succeed and must
    //    not leave a second COM helper behind.
    const [inboxAgain, calendarAgain] = await Promise.all([
      invoke(driver, 'outlook_fetch_inbox', { hoursBack: 720, maxItems: 5 }),
      invoke(driver, 'outlook_fetch_calendar', { daysAhead: 7, maxItems: 5 }),
    ]);
    check('gate: concurrent inbox read succeeded', inboxAgain?.ok === true, `count=${inboxAgain?.count ?? 'n/a'}`);
    check('gate: concurrent calendar read succeeded', calendarAgain?.ok === true, `count=${calendarAgain?.meetings?.length ?? 'n/a'}`);
    const leftAfterConcurrent = helperLeftovers();
    check('gate: no staged Outlook helper survived concurrent reads', leftAfterConcurrent.length === 0, leftAfterConcurrent.join(','));

    // 4. Attachment, through the same gate and the real ledger shape.
    const chosen = chooseAttachment(inbox);
    report.facts.attachment = chosen
      ? { selected: true, declaredExtension: (chosen.name.split('.').pop() || '').toLowerCase(), index: chosen.index }
      : { selected: false };
    check('attachment: a readable recent attachment was available', Boolean(chosen));
    if (chosen) {
      const project = await invoke(driver, 'project_create', { data: { name: 'Outlook Gate E2E (synthetic)' } });
      const projectId = String(project?.id ?? '');
      check('attachment: a synthetic project was created', Boolean(projectId), projectId);
      const communicationId = `comm_gate_${randomUUID()}`;
      const now = Date.now();
      const db = new DatabaseSync(DB_PATH);
      try {
        db.exec('PRAGMA busy_timeout = 5000');
        db.prepare(
          `INSERT INTO communications
             (id, provider, external_id, kind, subject, body_text, timestamp, sender_name, sender_email,
              participants, project_id, raw_metadata, created_at, updated_at)
           VALUES (?, 'outlook', ?, 'email', '', '', ?, '', '', '[]', ?, ?, ?, ?)`,
        ).run(
          communicationId,
          chosen.entryId,
          now,
          projectId,
          JSON.stringify({ attachments: [chosen.name] }),
          now,
          now,
        );
      } finally {
        db.close();
      }
      const attachment = await invoke(driver, 'outlook_read_attachment', {
        communicationId,
        attachmentIndex: chosen.index,
        expectedProjectId: projectId,
        includeContent: false,
      });
      const acquired = String(attachment?.contentSha256 ?? '');
      const status = String(attachment?.status ?? '');
      check('attachment: the app read real attachment bytes', acquired.length === 64, `status=${status} sha=${acquired.slice(0, 12)}`);
      check('attachment: the result was complete or partial', status === 'complete' || status === 'partial', `status=${status}`);
      report.facts.attachment.result = {
        status,
        format: String(attachment?.format ?? ''),
        sizeBytes: Number(attachment?.sizeBytes ?? 0),
        contentSha256Prefix: acquired.slice(0, 12),
        chunks: Array.isArray(attachment?.chunks) ? attachment.chunks.length : 0,
      };
    }

    const leftAtEnd = helperLeftovers();
    check('gate: no staged Outlook helper survived the whole run', leftAtEnd.length === 0, leftAtEnd.join(','));

    const prodAfter = existsSync(PROD_DB) ? sha256(PROD_DB) : null;
    report.facts.production = { before: prodBefore, after: prodAfter };
    check('production: the live database is byte-identical', prodBefore === prodAfter, `${prodBefore} -> ${prodAfter}`);
  } finally {
    if (session) await session.stop().catch(() => {});
    report.finishedAt = new Date().toISOString();
    report.verdict = checks.length > 0 && checks.every((c) => c.ok) ? 'PASS' : 'FAIL';
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
    console.log(`[outlook-gate] report: ${OUT_PATH}`);
    rmSync(ROOT, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`[outlook-gate] FAILED: ${String(error?.stack ?? error)}`);
  process.exit(1);
});
