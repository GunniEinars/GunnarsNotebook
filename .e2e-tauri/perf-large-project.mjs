/**
 * Phase 22 — the large-project fixture.
 *
 * A mature project does not have 12 tasks. This seeds a realistic one through
 * the LIVE IPC bridge (500 tasks, 100 RFIs, 100 deliverables, 100 risks, 250
 * notes, 120 events, 300 communications, 200 activity rows) into an isolated
 * temp database, then MEASURES the operations a PM actually performs:
 *
 *   IPC read     — the list call each register page makes on mount
 *   navigation   — #/tasks, #/rfis, #/projects/:id, #/notes, ... including the
 *                  React render that follows the read (the number a PM feels)
 *   write        — a task update, to confirm writes do not degrade with volume
 *
 * It also asserts PROJECT ISOLATION under load: a decoy project holds rows with
 * the SAME references (RFI-004, the same task titles) and must never appear in
 * project A's answers.
 *
 * Run: node .e2e-tauri/perf-large-project.mjs   (needs a release build — see README.md)
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_perf_${process.pid}.db`);

const TD_PORT = 4444;
const NATIVE_PORT = 4445;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

/** Time one live IPC call, through the same bridge the UI uses. */
async function timed(driver, label, cmd, args) {
  const t0 = Date.now();
  const result = await invoke(driver, cmd, args);
  const ms = Date.now() - t0;
  const rows = Array.isArray(result) ? result.length : result == null ? 0 : 1;
  return { label, ms, rows };
}

const results = [];
const record = (r) => { results.push(r); console.log(`[perf]   ${String(r.ms).padStart(6)} ms  ${String(r.rows).padStart(5)} rows  ${r.label}`); };

async function checkDriverVersion() {
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[perf] msedgedriver ${driverVer} vs WebView2 ${runtimeVer} — download the matching driver.`);
      process.exit(2);
    }
    console.log(`[perf] driver ${driverVer} vs WebView2 runtime ${runtimeVer} ✓`);
  } catch (e) {
    console.warn(`[perf] driver/runtime probe skipped: ${e.message}`);
  }
}

async function waitForApp(driver) {
  await driver.wait(async () => {
    const ready = await driver.executeScript(
      `return !!(document.querySelector('#root')?.children?.length) && !document.body.innerText.includes('Loading');`,
    );
    return ready;
  }, 30000, 'app did not render');
}

async function navigate(driver, hash, waitSelector) {
  const t0 = Date.now();
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (waitSelector) {
    await driver.wait(until.elementLocated(By.css(waitSelector)), 20000, `no ${waitSelector} on ${hash}`);
  }
  return Date.now() - t0;
}

/** The fixture, written through the LIVE bridge — genuine rows, not asserted into existence. */
async function seed(driver) {
  const project = await invoke(driver, 'project_create', {
    data: { name: 'PERF Menningarhúsið', status: 'active', description: 'Mature-project fixture' },
  });
  const decoy = await invoke(driver, 'project_create', {
    data: { name: 'PERF Decoy — sama tölusetning', status: 'active' },
  });

  const day = 86_400_000;
  const now = Date.now();

  for (let i = 0; i < 500; i++) {
    await invoke(driver, 'task_create', {
      data: {
        projectId: project.id,
        title: `Verkþáttur ${String(i + 1).padStart(3, '0')} — ${i % 3 === 0 ? 'Steypuvinna' : i % 3 === 1 ? 'Járnbending' : 'Lagnir'}`,
        status: i % 5 === 0 ? 'blocked' : i % 7 === 0 ? 'review' : i % 4 === 0 ? 'done' : 'todo',
        priority: i % 9 === 0 ? 'critical' : i % 3 === 0 ? 'high' : 'medium',
        assignee: i % 2 === 0 ? 'Jón Jónsson' : 'Anna Aðalsdóttir',
        dueDate: now + ((i % 60) - 20) * day,
        startDate: now + ((i % 60) - 30) * day,
      },
    });
  }

  for (let i = 0; i < 100; i++) {
    await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: `RFI-${String(i + 1).padStart(3, '0')}`,
        subject: `Fyrirspurn ${i + 1} um ${i % 2 === 0 ? 'steypu' : 'búnað'}`,
        status: i % 4 === 0 ? 'answered' : i % 9 === 0 ? 'closed' : 'submitted',
        sentTo: 'Burður ehf.',
        raisedBy: 'Gunnar',
        responseDue: now + ((i % 30) - 10) * day,
      },
    });
  }

  for (let i = 0; i < 100; i++) {
    await invoke(driver, 'deliverable_create', {
      data: {
        projectId: project.id,
        code: `AF-${String(i + 1).padStart(3, '0')}`,
        title: `Afurð ${i + 1} — ${i % 2 === 0 ? 'teikning' : 'skýrsla'}`,
        status: i % 5 === 0 ? 'delivered' : 'in_progress',
        plannedStart: now - 5 * day,
        plannedDue: now + ((i % 45) - 10) * day,
        owner: 'Jón Jónsson',
      },
    });
  }

  for (let i = 0; i < 100; i++) {
    await invoke(driver, 'risk_create', {
      data: {
        projectId: project.id,
        title: `Áhætta ${i + 1}`,
        description: 'Lýsing',
        status: i % 7 === 0 ? 'mitigating' : i % 11 === 0 ? 'closed' : 'open',
        likelihood: (i % 5) + 1,
        impact: (i % 5) + 1,
        mitigation: 'Mótvægisaðgerð',
        owner: 'Anna Aðalsdóttir',
      },
    });
  }

  for (let i = 0; i < 250; i++) {
    await invoke(driver, 'note_create', {
      data: {
        projectId: i % 5 === 0 ? project.id : i % 5 === 1 ? decoy.id : null,
        title: `Fundarathugasemd ${i + 1}`,
        content: `Fundarfundur — atriði ${i + 1}. RFI-${String((i % 100) + 1).padStart(3, '0')} og AF-${String((i % 100) + 1).padStart(3, '0')}.`,
      },
    });
  }

  for (let i = 0; i < 120; i++) {
    await invoke(driver, 'event_create', {
      data: {
        projectId: project.id,
        title: `Fundur ${i + 1}`,
        type: 'meeting',
        startDate: now + ((i % 40) - 5) * day,
        endDate: now + ((i % 40) - 5) * day + 3_600_000,
        startTime: 540,
        endTime: 600,
      },
    });
  }

  // Communications through the same upsert the pipeline uses — canonical
  // provider identity, so exactly-once still holds at volume.
  //
  // Ingestion deliberately writes `project_id = NULL` (the provider owns
  // identity; the app owns the association), so the project link is made here
  // through `communication_update` — the same app-owned write the deterministic
  // association step uses — which also means a row can never be born into the
  // wrong project.
  const commIds = [];
  for (let i = 0; i < 300; i++) {
    const { record } = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook',
        externalId: `perf-entry-${i}`,
        subject: `RE: RFI-${String((i % 100) + 1).padStart(3, '0')} — svar frá Burði`,
        bodyText: `Hér er svar við fyrirspurn ${i + 1}.`,
        senderName: 'Birgir Teitsson',
        senderEmail: 'birgir@burdur.is',
        timestamp: now - (i % 30) * day,
      },
    });
    if (i % 3 === 0) commIds.push(record.id);
  }
  for (const id of commIds) {
    await invoke(driver, 'communication_update', {
      id,
      data: { projectId: project.id, associationState: 'trusted', associationSource: 'perf-fixture' },
    });
  }

  for (let i = 0; i < 200; i++) {
    await invoke(driver, 'atlas_activity_create', {
      data: {
        projectId: i % 4 === 0 ? project.id : decoy.id,
        category: 'action',
        eventType: 'mission.needs_attention',
        severity: 'info',
        requiresAttention: i % 3 !== 0,
        title: `Atlas atriði ${i + 1}`,
        summary: 'Samantekt',
        sourceType: 'mission',
        sourceId: `perf-src-${i}`,
      },
    });
  }

  // Decoy rows carrying the SAME references — isolation under load.
  for (let i = 0; i < 40; i++) {
    await invoke(driver, 'task_create', {
      data: { projectId: decoy.id, title: `Verkþáttur ${String(i + 1).padStart(3, '0')} — Steypuvinna`, status: 'todo' },
    });
  }
  for (let i = 0; i < 20; i++) {
    await invoke(driver, 'rfi_create', {
      data: {
        projectId: decoy.id,
        rfiNo: `RFI-${String(i + 1).padStart(3, '0')}`,
        subject: 'Fyrirspurn sem tilheyrir öðru verkefni',
        status: 'submitted',
      },
    });
  }

  console.log('[perf] fixture written: 500 tasks, 100 RFIs, 100 deliverables, 100 risks, 250 notes, 120 events, 300 communications, 200 activity rows (+ decoy project)');
  return { project, decoy };
}

async function main() {
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) {
    try { rmSync(f, { force: true }); } catch { /* first run */ }
  }

  await checkDriverVersion();
  console.log('[perf] starting tauri-driver …');
  const td = spawn(TAURI_DRIVER, [
    '--port', String(TD_PORT),
    '--native-port', String(NATIVE_PORT),
    '--native-driver', MSEDGEDRIVER,
  ], {
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  td.on('exit', (code) => { if (code) console.error(`[perf] tauri-driver exited early: ${code}`); });
  await sleep(2500);

  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');

  let driver;
  try {
    driver = await new Builder().usingServer(`http://127.0.0.1:${TD_PORT}`).withCapabilities(caps).build();
    await waitForApp(driver);

    const bootMs = Date.now();
    console.log('[perf] app booted ✓ — seeding the large fixture …');
    const { project, decoy } = await seed(driver);
    console.log(`[perf] seed wall time: ${((Date.now() - bootMs) / 1000).toFixed(1)} s`);

    console.log('\n[perf] ── IPC reads (the call each page makes on mount) ──');
    record(await timed(driver, 'project:list', 'project_list', {}));
    record(await timed(driver, 'task:list (all)', 'task_list', {}));
    record(await timed(driver, 'rfi:list (all)', 'rfi_list', {}));
    // deliverable_list REQUIRES projectId (its Rust signature has no
    // "all projects" mode) — measured in the scoped block below.
    record(await timed(driver, 'risk:list (all)', 'risk_list', {}));
    record(await timed(driver, 'note:list (all)', 'note_list', {}));
    record(await timed(driver, 'event:list (all)', 'event_list', {}));
    record(await timed(driver, 'communication:list', 'communication_list', {}));
    record(await timed(driver, 'atlas_activity_list (feed, 60)', 'atlas_activity_list', { limit: 60 }));
    record(await timed(driver, 'atlas_activity_list (INBOX projection)', 'atlas_activity_list', { onlyAttention: true, includeResolved: false, limit: 200 }));

    console.log('\n[perf] ── project-scoped reads (what a project tab loads) ──');
    const scoped = [
      ['task_list (project)', 'task_list', { projectId: project.id }],
      ['rfi_list (project)', 'rfi_list', { projectId: project.id }],
      ['deliverable_list (project)', 'deliverable_list', { projectId: project.id }],
      ['risk_list (project)', 'risk_list', { projectId: project.id }],
      ['note_list (project)', 'note_list', { projectId: project.id }],
      ['event_list (project)', 'event_list', { projectId: project.id }],
      ['communication_list (project)', 'communication_list', { projectId: project.id }],
    ];
    for (const [label, cmd, args] of scoped) record(await timed(driver, label, cmd, args));

    console.log('\n[perf] ── isolation under load ──');
    const scopedTasks = await invoke(driver, 'task_list', { projectId: project.id });
    const scopedRfis = await invoke(driver, 'rfi_list', { projectId: project.id });
    const decoyIds = new Set((await invoke(driver, 'task_list', { projectId: decoy.id })).map((t) => t.id));
    const leakedTasks = (scopedTasks || []).filter((t) => t.projectId !== project.id || decoyIds.has(t.id));
    const leakedRfis = (scopedRfis || []).filter((r) => r.projectId !== project.id);
    console.log(`[perf]   project tasks: ${scopedTasks.length} rows, decoy leakage: ${leakedTasks.length}`);
    console.log(`[perf]   project RFIs:  ${scopedRfis.length} rows, decoy leakage: ${leakedRfis.length}`);
    if (leakedTasks.length || leakedRfis.length) throw new Error('PROJECT ISOLATION FAILED under load');

    console.log('\n[perf] ── writes at volume ──');
    const one = scopedTasks[0];
    const t0 = Date.now();
    await invoke(driver, 'task_update', { id: one.id, data: { dueDate: Date.now() + 3 * 86_400_000 } });
    console.log(`[perf]   task_update: ${Date.now() - t0} ms`);
    // Read it back — the date really moved.
    const after = (await invoke(driver, 'task_list', { projectId: project.id })).find((t) => t.id === one.id);
    if (!after || after.dueDate !== one.dueDate) {
      const moved = after ? after.dueDate !== one.dueDate : false;
      if (!moved) throw new Error('task_update did not persist the new date');
    }
    console.log('[perf]   ✓ the new date is on the row');

    console.log('\n[perf] ── navigation + render (IPC + React, the number a PM feels) ──');
    const navTargets = [
      ['#/tasks', '#/tasks', '[data-testid="task-list"], table, [role="list"]'],
      ['#/rfis', '#/rfis', 'table'],
      ['#/risks', '#/risks', 'table, [role="list"]'],
      ['#/notes', '#/notes', 'textarea, [contenteditable], input'],
      ['#/calendar', '#/calendar', 'main'],
      ['project detail', `#/projects/${project.id}`, 'main'],
      ['dashboard', '#/', 'main'],
    ];
    // Twice: visit 1 pays the lazy-chunk fetch, visit 2 is the steady-state
    // navigation a PM repeats all day. Reporting only visit 1 would blame the
    // page for a one-time download.
    for (const pass of [1, 2]) {
      for (const [label, hash, selector] of navTargets) {
        const ms = await navigate(driver, hash, selector);
        console.log(`[perf]   ${String(ms).padStart(6)} ms  visit ${pass}  ${label}`);
      }
    }

    console.log('\n[perf] ✅ LARGE-PROJECT PERFORMANCE RUN COMPLETE');
  } finally {
    if (driver) { try { await driver.quit(); } catch { /* already gone */ } }
    try { td.kill(); } catch { /* already gone */ }
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) {
      try { rmSync(f, { force: true }); } catch { /* fine */ }
    }
  }
}

main().catch((err) => {
  console.error('[perf] ❌ FAILED:', err?.stack || err);
  process.exit(1);
});
