/**
 * Live-cloud sanity for Live Communications Intelligence (v3.63.0).
 *
 * WHAT THIS PROVES, and why it needs the real app:
 *
 * The whole pipeline — ingest → deterministic association → ONE bounded cloud
 * call → adversarial validation → a durable proposal — runs against the REAL
 * provider with the app's OWN credentials, on a COPY of the real database, with
 * real register rows. Unit tests prove the rules; this proves that production
 * Flash-Lite, given the production prompt and a construction email, actually
 * returns usable structured output and that the app turns it into a proposal
 * without inventing anything.
 *
 * The key is never read, printed or passed here: the app loads it from its own
 * settings. Nothing external is touched — the mailbox is never opened by this
 * script, and no row leaves the app.
 *
 * HOW the analysis is triggered, deterministically:
 *   1. the DB copy is booted (GUNNARS_DB_PATH),
 *   2. a synthetic communication is written through the real IPC
 *      (`communication_upsert`) with the project's number and a real RFI
 *      reference in its subject,
 *   3. the window is RELOADED, which gives the autonomous loop a fresh
 *      15-second startup tick — the tick runs the communications pipeline before
 *      the rate-limit gate, so the pending row is analysed,
 *   4. the harness polls `atlas_proposal_list` for the proposal and reads the
 *      app's own performance ledger for tokens, latency and cost.
 *
 * Run:  node .e2e-tauri/communications-live-sanity.mjs
 * Needs: a release build (`build.ps1`), tauri-driver, msedgedriver, and a cloud
 * provider configured in the app. NOT part of CI (it needs real network).
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { Builder, Capabilities, By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(os.homedir(), 'AppData', 'Roaming', 'com.gunnar.notebook', 'database', 'gunnars.db');

const TD_PORT = 4455;
const NATIVE_PORT = 4456;
const WORK = join(os.tmpdir(), `gn-comm-live-${Date.now()}`);
const TEMP_DB = join(WORK, 'lci-copy.db');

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
       .catch((e) => cb({ __e2e_error: String((e && e.message) || e) }));`,
    cmd,
    args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

/** The provider the app is actually configured to use (never the key). */
async function configuredProvider(driver) {
  // The settings store rehydrates during boot, so poll rather than read once —
  // an early read reports "unknown" and would look like a missing configuration.
  const deadline = Date.now() + 20000;
  let last = 'unknown';
  while (Date.now() < deadline) {
    last = await driver.executeScript(
      "const raw = localStorage.getItem('gunnars-ai-settings'); if (!raw) return 'unknown'; const s = (JSON.parse(raw).state) || {}; return s.aiProvider || 'unknown';"
    );
    if (last !== 'unknown') return last;
    await sleep(1000);
  }
  return last;
}

async function waitForProposals(driver, deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const rows = (await invoke(driver, 'atlas_proposal_list', { sourceKind: 'communication' })) || [];
    if (Array.isArray(rows) && rows.length > 0) return rows;
    await sleep(3000);
  }
  return [];
}

async function main() {
  if (!existsSync(APP_EXE)) {
    console.error(`[lci-live] no built app at ${APP_EXE} — run build.ps1 first`);
    process.exit(2);
  }
  if (!existsSync(MSEDGEDRIVER)) {
    console.error(`[lci-live] no msedgedriver at ${MSEDGEDRIVER}`);
    process.exit(2);
  }
  if (!existsSync(TAURI_DRIVER)) {
    console.error(`[lci-live] no tauri-driver at ${TAURI_DRIVER}`);
    process.exit(2);
  }
  if (!existsSync(REAL_DB)) {
    console.error(`[lci-live] no database at ${REAL_DB} — nothing to work against`);
    process.exit(2);
  }

  mkdirSync(WORK, { recursive: true });
  // ALWAYS a copy. The app opens read-write; the original is never touched.
  await copyFile(REAL_DB, TEMP_DB);
  neutraliseOutbound(TEMP_DB, (m) => console.log(`[lci-live] ${m}`));

  let td = null;
  let driver = null;
  let exitCode = 0;
  try {
    console.log('[lci-live] starting tauri-driver (real network — the app uses its own configured provider) …');
    td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
      env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB },
      stdio: 'ignore',
    });

    const caps = new Capabilities();
    // tauri-driver needs to be told WHICH binary to launch; `wry` is the WebView2
    // browser name it registers.
    caps.set('tauri:options', { application: APP_EXE });
    caps.setBrowserName('wry');
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
    await driver.wait(async () => {
      try {
        return await driver.executeScript("const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;");
      } catch {
        return false;
      }
    }, 60000, 'the app UI did not mount within 60s');

    const provider = await configuredProvider(driver);
    console.log(`[lci-live] app provider: ${provider}`);
    if (provider === 'ollama' || provider === 'unknown') {
      console.log('[lci-live] NOTE: the analysis is cloud-only by design (a 4B is never asked to reason about a mailbox).');
      console.log('[lci-live] Configure OpenRouter or Gemini in Settings and re-run.');
      process.exitCode = 1;
      return;
    }

    // ── Fixtures, through the REAL IPC ──────────────────────────────────────
    const projects = (await invoke(driver, 'project_list', {})) || [];
    const project = projects.find((p) => p.projectNr) || projects[0];
    if (!project) {
      console.error('[lci-live] no projects in the database copy');
      process.exitCode = 1;
      return;
    }
    console.log(`[lci-live] project: ${project.name} (${project.projectNr ?? 'no number'})`);

    // The message must name rows that REALLY exist, or the bounded contract
    // correctly refuses to propose anything: a candidate list built from real rows
    // is why the model cannot invent an id, and it also means an email about
    // nothing in particular produces information rather than an update. So the
    // fixture is built from the project's own rows.
    let rfis = (await invoke(driver, 'rfi_list', { projectId: project.id })) || [];
    let rfi = rfis.find((r) => ['submitted', 'under_review'].includes(String(r.status)) && String(r.rfiNo ?? '').trim());
    if (!rfi) {
      rfi = await invoke(driver, 'rfi_create', {
        data: {
          projectId: project.id,
          rfiNo: 'RFI-901',
          subject: 'Stoðnun á steypusteypu — útfærsla',
          status: 'under_review',
          dateRaised: Date.now(),
          responseDue: Date.now() + 3 * 86_400_000,
        },
      });
    }
    console.log(`[lci-live] RFI: ${rfi.rfiNo} — ${rfi.subject} (${rfi.status})`);

    let tasks = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    const TASK_TITLE = 'Uppgröftur við suðurhlið';
    let task = tasks.find((t) => t.title === TASK_TITLE);
    if (!task) {
      task = await invoke(driver, 'task_create', {
        data: {
          projectId: project.id,
          title: TASK_TITLE,
          status: 'todo',
          priority: 'medium',
          dueDate: Date.now() + 2 * 86_400_000,
        },
      });
    }
    console.log(`[lci-live] task: ${task.title} (${task.status}, due ${new Date(task.dueDate || 0).toDateString()})`);

    // A real construction email: it names the project number, the RFI and a live
    // task by their own values, and it contains a fact, a scheduled consequence,
    // an explicit date move and an outright question.
    const now = Date.now();
    const subject = `RE: ${project.projectNr ?? ''} ${project.name} — ${rfi.rfiNo} uppfærsla`.trim();
    const body = [
      'Sæl,',
      '',
      `Varðandi ${rfi.rfiNo}, þá liggur svarið fyrir: við förum með steypuna í vinnslu samkvæmt teikningu K-204.`,
      `${TASK_TITLE} þarf að færast á fimmtudag vegna þessa.`,
      'Við munum skila endurskoðuðu burðarvirkisskírteini á fimmtudag.',
      'Er einhver frekari spurning?',
      '',
      'Kveðja, Jón',
    ].join('\n');

    const upsert = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook',
        externalId: `lci-sanity-${now}`,
        threadId: `lci-thread-${now}`,
        kind: 'email',
        subject,
        bodyText: body,
        timestamp: now,
        senderName: 'Jón Jónsson',
        senderEmail: 'jon@verkis.is',
        participants: [
          { name: 'Jón Jónsson', email: 'jon@verkis.is' },
          { name: 'Gunnar', email: 'gunnar@verkis.is' },
        ],
        rawMetadata: JSON.stringify({ source: 'communications-live-sanity' }),
      },
    });
    const communicationId = upsert?.record?.id;
    console.log(`[lci-live] seeded communication ${communicationId} (association is NOT pre-set — the app must resolve it)`);

    // ── Reload: the loop's startup tick is 15s, and the pipeline runs before the
    // rate-limit gate, so one reload is one deterministic analysis opportunity.
    const startedAt = Date.now();
    await driver.navigate().refresh();
    await driver.wait(async () => {
      try {
        return await driver.executeScript("const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;");
      } catch {
        return false;
      }
    }, 60000, 'the app did not remount after the reload');

    const proposals = await waitForProposals(driver, 180000);
    const resolved = await invoke(driver, 'communication_get', { id: communicationId });

    console.log(`\n[lci-live] association: ${resolved?.associationState} → ${resolved?.projectId ?? '(none)'}`);
    console.log(`[lci-live] association evidence: ${resolved?.associationEvidence}`);
    console.log(`[lci-live] analysis state: ${resolved?.analysisState}${resolved?.analysisError ? ` (${resolved.analysisError})` : ''}`);
    console.log(`[lci-live] counts: ${JSON.stringify(await invoke(driver, 'communication_list', { limit: 5 })).slice(0, 220)}`);

    let analysis = null;
    try {
      analysis = JSON.parse(resolved?.analysisJson || 'null');
    } catch {
      /* reported below */
    }
    if (analysis) {
      console.log(`\n[lci-live] summary: ${analysis.summary}`);
      for (const f of analysis.findings || []) {
        console.log(
          `[lci-live]   finding ${f.kind}${f.entityLabel ? ` → ${f.entityLabel}` : ''}${f.status ? ` · ${f.status}` : ''}` +
            `${f.resolvedDateIso ? ` · ${f.resolvedDateIso}` : ''} · ${f.certainty} · proposed=${!!f.proposed}` +
            `${f.infoReason ? ` (${f.infoReason})` : ''}`
        );
      }
    }

    for (const p of proposals) {
      console.log(
        `\n[lci-live] proposal ${p.actionType} (${p.toolName}) status=${p.status} project=${p.projectId}\n` +
          `[lci-live]   args: ${p.toolArgs}\n[lci-live]   evidence: ${String(p.evidenceText).slice(0, 160)}`
      );
    }

    // ── The app's own ledger: tokens, latency, cost ─────────────────────────
    let rows = [];
    try {
      rows = (await invoke(driver, 'ai_performance_list', {})) || [];
    } catch (e) {
      console.log(`[lci-live] could not read the performance ledger: ${String(e)}`);
    }
    const list = Array.isArray(rows) ? rows : rows?.items || [];
    const mine = list.find((r) => typeof r.timestamp === 'number' && r.timestamp >= startedAt - 5000) || list[0];
    if (mine) {
      const input = mine.prompt_tokens ?? null;
      const total = mine.tokens_used ?? null;
      const output = input !== null && total !== null ? total - input : null;
      console.log(`\n[lci-live] provider: ${mine.provider} | model: ${mine.model_name} | request: ${mine.request_type}`);
      console.log(`[lci-live] input tokens: ${input ?? '?'} | output tokens: ${output ?? '?'} | total: ${total ?? '?'}`);
      console.log(`[lci-live] latency: ${mine.response_time_ms} ms | cost: $${mine.cost_usd}`);
      if (!mine.success) console.log(`[lci-live] ledger recorded a FAILURE: ${mine.error_message}`);
    } else {
      console.log('[lci-live] the performance ledger returned no rows');
    }

    // ── The UI, on the real Dashboard ───────────────────────────────────────
    await driver.executeScript("window.location.hash = '#/';");
    await sleep(2500);
    const panel = await driver.findElements(By.css('[data-testid="project-intelligence"]'));
    const cards = await driver.findElements(By.css('[data-testid="communication-proposal"]'));
    console.log(`\n[lci-live] UI: panel rendered=${panel.length > 0}, proposal cards=${cards.length}`);

    const analysed = resolved?.analysisState === 'analyzed' && Array.isArray(analysis?.findings);
    const associated = resolved?.associationState === 'trusted' && resolved?.projectId === project.id;
    if (associated && analysed && proposals.length > 0) {
      console.log('\n[lci-live] ✅ live cloud: association + structured analysis + a durable proposal');
    } else {
      console.log(
        `\n[lci-live] ⚠️ incomplete: associated=${associated} analysed=${analysed} proposals=${proposals.length}. ` +
          'That is a truthful outcome to report, not a test failure — but it means no usable measurement is available.'
      );
      exitCode = 1;
    }
  } catch (err) {
    console.error(`\n[lci-live] ❌ ${err?.message || err}`);
    exitCode = 1;
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { if (td) td.kill(); } catch {}
    for (const suffix of ['', '-wal', '-shm']) {
      try { rmSync(`${TEMP_DB}${suffix}`); } catch {}
    }
    try { rmSync(WORK, { recursive: true, force: true }); } catch {}
  }
  process.exit(exitCode);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
