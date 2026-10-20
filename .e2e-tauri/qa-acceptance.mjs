/**
 * QA remediation native acceptance — built 3.79.27, isolated database.
 *
 * Runs the REAL release binary through tauri-driver → msedgedriver → WebView2,
 * on a temp `GUNNARS_DB_PATH`, and asserts the deterministic parts of the
 * remediation:
 *
 *   • authoritative task rows and status counts through live IPC;
 *   • the Tasks page renders the same rows;
 *   • meeting-minutes content round-trips through live IPC (canonical + legacy);
 *   • the Coordination page's Icelandic labels render as text/accessible names,
 *     with no double-encoded sequence anywhere;
 *   • `#/rfis` opens without a visible `ai_op_log_list` / `sessionId` error.
 *
 * It does NOT make a model call. The two P1 chat paths are proven deterministically
 * by `taskReadContract.test.ts` and `meetingMinutesRead.test.ts`; a live Gemini
 * turn is deliberately out of scope (paid provider call).
 *
 * Usage: node .e2e-tauri/qa-acceptance.mjs
 */

import { execSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';

const { By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_qa_acceptance_${process.pid}.db`);

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[qa] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' })
      .match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? [...readdirSync(wv2Dir)]
          .map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1])
          .filter(Boolean)
          .sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[qa] driver/runtime major mismatch: ${driverVer} vs ${runtimeVer}`);
      process.exit(2);
    }
  } catch {
    /* diagnostic only */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let checks = 0;
function check(cond, message) {
  checks += 1;
  if (!cond) throw new Error(`ASSERTION FAILED: ${message}`);
  console.log(`[qa]   ✓ ${message}`);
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

async function goto(driver, hash) {
  await driver.executeScript("location.hash = arguments[0];", hash);
  await sleep(1200);
}

async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText;');
}

async function accessibleText(driver) {
  return driver.executeScript(`
    const rows = [...document.querySelectorAll('button, a, [role=button], [role=tab], [title], [aria-label]')];
    return rows.map((e) => [
      e.innerText || '',
      e.getAttribute('title') || '',
      e.getAttribute('aria-label') || '',
    ].join(' ')).join('\\n');
  `);
}

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  let session;
  let failed = false;
  try {
    console.log('[qa] launching the release binary on an isolated database …');
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DB_PATH: TEMP_DB },
      label: 'qa-acceptance',
      mountTimeoutMs: 60000,
    });
    const driver = session.driver;

    await driver.wait(async () => {
      try {
        return await driver.executeScript(
          "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
        );
      } catch { return false; }
    }, 60000, 'app UI did not mount');

    // ── P1-1: authoritative task data ───────────────────────────────────────
    console.log('[qa] P1-1 — project-scoped task counts');
    const project = await invoke(driver, 'project_create', {
      data: { name: 'QA G9 - Ölgerðin', status: 'active' },
    });
    check(!!project?.id, 'project created');

    let n = 0;
    for (let i = 0; i < 14; i++) {
      await invoke(driver, 'task_create', { data: { projectId: project.id, title: `QA todo ${++n}`, status: 'todo', priority: 'medium' } });
    }
    let inProgress = 0;
    for (let i = 0; i < 12; i++) {
      inProgress++;
      await invoke(driver, 'task_create', { data: { projectId: project.id, title: `QA in-progress ${++n}`, status: 'in-progress', priority: 'medium' } });
    }
    for (let i = 0; i < 8; i++) {
      await invoke(driver, 'task_create', { data: { projectId: project.id, title: `QA done ${++n}`, status: 'done', priority: 'low' } });
    }
    const tasks = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    const byStatus = tasks.reduce((acc, t) => {
      acc[String(t.status)] = (acc[String(t.status)] || 0) + 1;
      return acc;
    }, {});
    check(tasks.length === 34, `task_list returns 34 rows (got ${tasks.length})`);
    check(byStatus.todo === 14, `14 todo (got ${byStatus.todo})`);
    check(byStatus['in-progress'] === 12, `12 in-progress (got ${byStatus['in-progress']})`);
    check(byStatus.done === 8, `8 done (got ${byStatus.done})`);

    await goto(driver, '#/tasks');
    await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'QA todo')]")), 20000, 'Tasks page did not render the seeded rows');
    const taskText = await bodyText(driver);
    check(taskText.includes('QA todo'), 'Tasks page renders the authoritative rows');

    // ── P1-2: meeting-minutes content round-trip ────────────────────────────
    console.log('[qa] P1-2 — meeting-minutes record type and content');
    const minutes003 = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'QA Hönnunarfundur 003',
        summary: '',
        data: {
          subtype: 'meeting_minutes',
          language: 'is',
          meetingTitle: 'QA Hönnunarfundur',
          meetingNo: '003',
          date: '2026-10-06',
          attendees: [{ id: 'a1', name: 'QA Anna', company: 'Verkís', present: true }],
          items: [
            { id: 'i1', itemNo: '1.1', topic: 'Burðarvirki', content: 'QA staðfesting á burðarvegg.', actionBy: 'BUR', dateRequired: '2026-10-20' },
          ],
        },
      },
    });
    check(!!minutes003?.id, 'canonical minutes record created');
    const minutes001 = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'QA Hönnunarfundur 001',
        summary: '',
        data: {
          subtype: 'meeting_minutes',
          language: 'is',
          meetingTitle: 'QA Hönnunarfundur',
          meetingNo: '001',
          date: '2026-09-01',
          items: [],
        },
      },
    });
    check(!!minutes001?.id, 'earlier minutes record created later in insertion order');

    const minutes = (await invoke(driver, 'meeting_minutes_list', { projectId: project.id })) || [];
    check(minutes.length === 2, `meeting_minutes_list returns both records (got ${minutes.length})`);
    const fetched = await invoke(driver, 'meeting_minutes_get', { id: minutes003.id });
    const fetchedData = typeof fetched?.data === 'string' ? JSON.parse(fetched.data) : fetched?.data;
    check(fetchedData?.items?.[0]?.content === 'QA staðfesting á burðarvegg.', 'minutes CONTENT round-trips through live IPC');
    check(fetched?.meetingDate === '2026-10-06', `meeting date is authoritative (got ${fetched?.meetingDate})`);

    // ── P2-1: Coordination Icelandic at the DOM level ───────────────────────
    console.log('[qa] P2-1 — Coordination labels');
    await invoke(driver, 'coordination_milestone_create', {
      data: { projectId: project.id, name: 'QA Verkhönnun', sequence: 3, status: 'active' },
    });
    await invoke(driver, 'coordination_interface_create', {
      data: {
        projectId: project.id,
        title: 'QA Burðarvirki',
        providerLabel: 'BUR',
        consumerLabel: 'ARK',
        status: 'not_started',
        criticality: 3,
      },
    });
    await goto(driver, '#/coordination');
    await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Samræming')]")), 20000, 'Coordination page did not render');

    const coordText = await bodyText(driver);
    const coordAccessible = await accessibleText(driver);
    const both = `${coordText}\n${coordAccessible}`;
    for (const label of ['Staðlað net', 'Nýtt hlið', 'Ný tenging', 'Öll staða']) {
      check(both.includes(label), `Coordination renders "${label}"`);
    }
    check(both.includes('Loka hliði') || both.includes('Loka hlið'), 'Coordination exposes the close-gate accessible name');
    check(both.includes('Eyða'), 'Coordination exposes the delete accessible name');
    check(!/[ÃÂ]|â€/.test(both), 'Coordination contains NO double-encoded sequence');

    // ── P3-1: RFI route ────────────────────────────────────────────────────
    console.log('[qa] P3-1 — RFI route opens cleanly');
    await goto(driver, '#/rfis');
    await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Upplýsingabeiðni') or contains(text(),'RFI')]")), 20000, 'RFI page did not render');
    const rfiText = await bodyText(driver);
    check(!rfiText.includes('missing required key sessionId'), 'RFI page shows no missing-sessionId error');
    check(!rfiText.includes('ai_op_log_list'), 'RFI page shows no ai_op_log_list error');
    let consoleText = '';
    try {
      const logs = await driver.manage().logs().get('browser');
      consoleText = logs.map((l) => l.message).join('\n');
    } catch {
      console.log('[qa]   (browser console log retrieval unsupported by this driver — not asserted)');
    }
    if (consoleText) {
      check(!/ai_op_log_list.*sessionId/i.test(consoleText), 'console carries no ai_op_log_list/sessionId error after the RFI mount');
    }

    console.log(`\n[qa] ✅ NATIVE QA ACCEPTANCE PASSED — ${checks} assertions`);
  } catch (err) {
    failed = true;
    console.error('\n[qa] ❌ NATIVE QA ACCEPTANCE FAILED:', err?.message || err);
  } finally {
    try {
      if (session) {
        const q = await session.stop();
        if (!q.ok) console.error('[qa] session did not reach quiescence:', JSON.stringify(q.detail));
      }
    } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
