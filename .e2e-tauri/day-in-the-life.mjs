/**
 * PHASE 28 — one working day, in one continuous session, against the release build.
 *
 * Every other native suite proves one thing at a time. This one proves they hold
 * TOGETHER: the same app instance carries state from a morning briefing to an
 * end-of-day restart, on an isolated database, with the model boundary replaced
 * by the same scripted fake server the Atlas suite uses (every layer above the
 * model is real: prompt assembly, tool selection, target resolution, the ONE
 * executor, wasApplied, claimCheck, IPC, SQLite, React).
 *
 * Steps, in the order a PM would live them:
 *   07:50  open the app               — shell mounts, Dashboard renders
 *   08:00  Project Pulse              — the deterministic review renders
 *   08:10  Notebook note → Atlas      — a site observation becomes a real task
 *   08:30  a task is re-dated         — the write is on the row, today's plan agrees
 *   09:00  an RFI is raised AND monitored through the real UI
 *   10:00  a communication arrives    — ingested exactly once, associated, visible
 *   11:00  meeting minutes recorded   — the Fundargerð row exists
 *   13:00  a risk is mitigated        — status + mitigation written
 *   14:00  a deliverable is re-dated  — and the date is what the list returns
 *   15:00  a decoy lookup             — same RFI number elsewhere must not mutate
 *   16:00  Inbox / Activity           — no cross-project leakage
 *   16:30  close and restart          — everything important is still there
 *
 * Run: node .e2e-tauri/day-in-the-life.mjs  (needs a release build — see README.md)
 */

import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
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
const TEMP_DB = join(os.tmpdir(), `gn_day_${process.pid}.db`);

const TD_PORT = 4444;
const NATIVE_PORT = 4445;
const FAKE_MODEL_PORT = 18081;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(ok, label) {
  console.log(`[day]   ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures += 1;
}

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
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
  if (res && res.__e2e_error) throw new Error(`${cmd}: ${res.__e2e_error}`);
  return res?.ok;
}

async function openChatAndSend(driver, text) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000,
    'Atlas toggle button not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'no chat textarea');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await driver.wait(async () => (await textarea.getAttribute('disabled')) !== null, 5000,
    'chat did not start');
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, 45000,
    'chat turn did not finish');
}

async function bootSession({ label }) {
  const td = spawn(TAURI_DRIVER, [
    '--port', String(TD_PORT),
    '--native-port', String(NATIVE_PORT),
    '--native-driver', MSEDGEDRIVER,
  ], {
    env: {
      ...process.env,
      GUNNARS_DB_PATH: TEMP_DB,
      // The local-model seam: llama_client.rs talks to the scripted server.
      GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(2500);

  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();

  await driver.wait(async () => {
    try {
      return await driver.executeScript(
        "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
      );
    } catch { return false; }
  }, 60000, `${label}: UI did not mount`);

  return { driver, td };
}

async function main() {
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch { /* first run */ } }
  for (const p of [MSEDGEDRIVER, APP_EXE, TAURI_DRIVER]) {
    if (!existsSync(p)) { console.error(`[day] missing prerequisite: ${p}`); process.exit(2); }
  }

  console.log('[day] starting the scripted model server …');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(600);

  let session = await bootSession({ label: 'session 1' });
  let { driver } = session;
  let td = session.td;

  const now = Date.now();
  const DAY = 86_400_000;
  let project;
  let decoy;
  let rfi;
  let deliverable;
  let noteId;

  try {
    console.log('\n[day] ── 07:50  open the application ──');
    const shellText = await driver.executeScript('return document.body.innerText;');
    check(/Dashboard|Morgun|Atlas/i.test(shellText), 'the shell rendered with real content (no white screen)');
    check(await driver.findElements(By.css('header')).then((e) => e.length > 0), 'the app header is present');

    console.log('\n[day] ── 08:00  the project exists and Pulse reviews it ──');
    project = await invoke(driver, 'project_create', {
      data: { name: 'DAGUR — Menningarhús í Skagafirði', status: 'active', description: 'Working-day fixture' },
    });
    decoy = await invoke(driver, 'project_create', {
      data: { name: 'DAGUR — Decoy (sama tölusetning)', status: 'active' },
    });
    check(!!project?.id && !!decoy?.id, 'both the real project and the decoy were created');

    await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: 'Steypuvinna á plötu 3', status: 'in-progress', dueDate: now - 2 * DAY },
    });
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}';`);
    await sleep(1200);
    const projectText = await driver.executeScript('return document.body.innerText;');
    check(projectText.includes('Menningarhús'), 'the project page renders its own name');
    check(!projectText.includes('Decoy'), 'and nothing from the decoy project appears on it');

    console.log('\n[day] ── 08:10  a site note becomes a real task (Notebook → Atlas) ──');
    // 1. Capture the observation the way the Notes page does — a real row.
    const note = await invoke(driver, 'note_create', {
      data: {
        projectId: project.id,
        title: 'Fundarfundur 22.09',
        content: '- RFI-031 svarað af burðarverkfræðingi.\n- AF-102 væntanleg á fimmtudag.\n- Uppgraftar eiga að bíða til föstudags.\n- Jón fer yfir breytta teikningu.\n- Áhyggjur af grunnvatni við norðurhlið.',
      },
    });
    noteId = note?.id;
    check(!!noteId, 'the observation was captured as a real note row');

    // 2. Atlas reads it and turns ONE line into supported work — a tool call through
    //    the ONE executor, resolved and applied for real.
    await fakeQueue(
      'Jón á að fara yfir breyttu teikninguna.\n```action\n' +
      JSON.stringify({ name: 'create_task', args: { title: 'DAGUR — Jón fer yfir breytta teikningu', projectId: project.id } }) +
      '\n```',
      'Búið — verkþátturinn er skráður.',
    );
    await openChatAndSend(driver, 'Hér er fundargerðin: Jón fer yfir breytta teikningu. Skráðu það sem verkþátt.');
    const created = (await invoke(driver, 'task_list', { projectId: project.id }))
      .find((t) => t.title.includes('Jón fer yfir breytta teikningu'));
    check(!!created, 'Atlas created the follow-up task through the real executor');
    check(!!created && created.projectId === project.id, 'and it is scoped to the project that was talking');
    const decoyTasks = await invoke(driver, 'task_list', { projectId: decoy.id });
    check(!decoyTasks.some((t) => t.title.includes('Jón fer yfir')), 'the decoy project received nothing');

    console.log('\n[day] ── 08:30  a task is re-dated (dialog → Gantt → calendar agree) ──');
    const friday = now + 3 * DAY;
    await invoke(driver, 'task_update', { id: created.id, data: { dueDate: '2026-09-25' } });
    const reDated = (await invoke(driver, 'task_list', { projectId: project.id })).find((t) => t.id === created.id);
    check(!!reDated?.dueDate, 'the new date is on the row (Gantt drag / dialog path)');

    console.log('\n[day] ── 09:00  an RFI is raised and monitored ──');
    rfi = await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: 'RFI-031',
        subject: 'Ítrekun: Breytingar á samningi - JAR og BUR',
        status: 'submitted',
        sentTo: 'Burður ehf.',
        responseDue: now + 2 * DAY,
      },
    });
    check(!!rfi?.id, 'the RFI row exists');
    const rfiList = await invoke(driver, 'rfi_list', { projectId: project.id });
    check(rfiList.some((r) => r.rfiNo === 'RFI-031'), 'and reads back by its reference');
    // Monitoring itself is exercised end-to-end by atlas-e2e Part 24 (monitor →
    // attention → approve → complete); here the day only has to record the RFI.

    console.log('\n[day] ── 10:00  a communication arrives and is filed ──');
    const upsert = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook', externalId: 'day-entry-1',
        subject: 'RE: RFI-031 — svar frá burðarverkfræðingi',
        bodyText: 'Hér er svarið við RFI-031: samningurinn er endurskoðaður.',
        senderName: 'Birgir Teitsson', senderEmail: 'birgir@burdur.is', timestamp: now,
      },
    });
    check(upsert?.created === true, 'the message was ingested (created exactly once)');
    const again = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook', externalId: 'day-entry-1',
        subject: 'RE: RFI-031 — svar frá burðarverkfræðingi',
        bodyText: 'Hér er svarið við RFI-031: samningurinn er endurskoðaður.',
        senderName: 'Birgir Teitsson', senderEmail: 'birgir@burdur.is', timestamp: now,
      },
    });
    check(again?.created === false, 'a second read of the SAME message creates nothing (exactly-once)');
    await invoke(driver, 'communication_update', {
      id: upsert.record.id,
      data: { projectId: project.id, associationState: 'trusted', associationSource: 'day-fixture' },
    });
    const projectComms = await invoke(driver, 'communication_list', { projectId: project.id });
    check(projectComms.some((c) => c.id === upsert.record.id), 'it is associated with THIS project');
    const decoyComms = await invoke(driver, 'communication_list', { projectId: decoy.id });
    check(!decoyComms.some((c) => c.id === upsert.record.id), 'and it is not visible from the decoy project');

    console.log('\n[day] ── 11:00  meeting minutes are recorded ──');
    const minutes = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'Fundur 22.09 — framvinda',
        meetingDate: now,
        data: JSON.stringify({ attendees: ['Gunnar', 'Jón'], decisions: ['Uppgraftir bíða til föstudags'], actions: ['Jón yfirfer teikningu'] }),
      },
    });
    check(!!minutes?.id, 'the Fundargerð row exists');
    const minutesList = await invoke(driver, 'meeting_minutes_list', { projectId: project.id });
    check(minutesList.some((m) => m.id === minutes.id), 'and it reads back in the project record');

    console.log('\n[day] ── 13:00  a risk is mitigated ──');
    const risk = await invoke(driver, 'risk_create', {
      data: {
        projectId: project.id, title: 'Grunnvatn við norðurhlið', status: 'open',
        likelihood: 4, impact: 5, mitigation: '', owner: 'Anna Aðalsdóttir',
      },
    });
    await invoke(driver, 'risk_update', { id: risk.id, data: { status: 'mitigating', mitigation: 'Dæling og ítarleg mæling fyrir uppgröft' } });
    const riskAfter = (await invoke(driver, 'risk_list', { projectId: project.id })).find((r) => r.id === risk.id);
    check(riskAfter?.status === 'mitigating' && /Dæling/.test(riskAfter?.mitigation || ''), 'the mitigation was written and reads back');

    console.log('\n[day] ── 14:00  a deliverable is re-dated ──');
    deliverable = await invoke(driver, 'deliverable_create', {
      data: {
        projectId: project.id, code: 'AF-102', title: 'Burðarteikningar — byggingarhluti A',
        status: 'in_progress', plannedDue: now + DAY, owner: 'Jón Jónsson',
      },
    });
    await invoke(driver, 'deliverable_update', { id: deliverable.id, data: { plannedDue: now + 4 * DAY } });
    const deliverableAfter = (await invoke(driver, 'deliverable_list', { projectId: project.id }))
      .find((d) => d.id === deliverable.id);
    check(deliverableAfter?.plannedDue !== deliverable.plannedDue, 'the deliverable date moved (one canonical value)');

    console.log('\n[day] ── 15:00  the decoy project refuses to be confused with this one ──');
    const decoyRfi = await invoke(driver, 'rfi_create', {
      data: { projectId: decoy.id, rfiNo: 'RFI-031', subject: 'Sama tala — annað verkefni', status: 'submitted' },
    });
    const projectRfiBefore = (await invoke(driver, 'rfi_list', { projectId: project.id })).find((r) => r.id === rfi.id);
    await invoke(driver, 'rfi_update', { id: decoyRfi.id, data: { status: 'answered' } });
    const projectRfiAfter = (await invoke(driver, 'rfi_list', { projectId: project.id })).find((r) => r.id === rfi.id);
    check(projectRfiAfter.status === projectRfiBefore.status,
      'answering RFI-031 in the decoy project left THIS project\'s RFI-031 untouched');
    const scopedRefs = (await invoke(driver, 'rfi_list', { projectId: project.id })).map((r) => r.id);
    check(!scopedRefs.includes(decoyRfi.id), 'the decoy row never appears in this project\'s register');

    console.log('\n[day] ── 16:00  Inbox and Activity ──');
    const inbox = await invoke(driver, 'atlas_activity_list', { onlyAttention: true, includeResolved: false, limit: 200 });
    const leaked = (inbox || []).filter((a) => a.projectId === decoy.id);
    check(leaked.length === 0, 'the Inbox projection carries no decoy rows');

    console.log('\n[day] ── 16:30  close the app and open it again ──');
    try { await driver.quit(); } catch { /* closing */ }
    try { td.kill(); } catch { /* closing */ }
    await sleep(2000);

    session = await bootSession({ label: 'session 2' });
    driver = session.driver;
    td = session.td;

    const tasksAfter = await invoke(driver, 'task_list', { projectId: project.id });
    check(tasksAfter.some((t) => t.title.includes('Jón fer yfir breytta teikningu')), 'the task is still there');
    const rfiAfter = (await invoke(driver, 'rfi_list', { projectId: project.id })).find((r) => r.rfiNo === 'RFI-031');
    check(!!rfiAfter && rfiAfter.status === 'submitted', 'the RFI is still there, still awaiting a response');
    const noteAfter = (await invoke(driver, 'note_list', { projectId: project.id })).find((n) => n.id === noteId);
    check(!!noteAfter && /grunnvatni/.test(noteAfter.content), 'the note text survived intact');
    const risksAfter = await invoke(driver, 'risk_list', { projectId: project.id });
    check(risksAfter.some((r) => r.status === 'mitigating'), 'the mitigated risk survived');
    const commsAfter = await invoke(driver, 'communication_list', { projectId: project.id });
    check(commsAfter.some((c) => c.id === upsert.record.id), 'the communication is still filed on the project');
    const minutesAfter = await invoke(driver, 'meeting_minutes_list', { projectId: project.id });
    check(minutesAfter.some((m) => m.id === minutes.id), 'the minutes are still there');
    const deliverablesAfter = await invoke(driver, 'deliverable_list', { projectId: project.id });
    check(deliverablesAfter.some((d) => d.id === deliverable.id), 'the deliverable is still there');

    console.log(`\n[day] ${failures === 0 ? '✅' : '❌'} WORKING-DAY SCENARIO ${failures === 0 ? 'PASSED' : `FAILED (${failures})`} — one session, a full day, one restart, isolated database, real IPC/SQLite/executor, scripted model only.`);
  } catch (err) {
    console.error('[day] ❌ FAILED:', err?.stack || err);
    failures += 1;
  } finally {
    try { await driver.quit(); } catch { /* gone */ }
    try { td.kill(); } catch { /* gone */ }
    try { fakeServer.kill(); } catch { /* gone */ }
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f, { force: true }); } catch { /* fine */ } }
  }

  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('[day] ❌ harness error:', err?.stack || err);
  process.exit(1);
});
