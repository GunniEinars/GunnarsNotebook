/**
 * PHASE 3 native acceptance — PROJECT EVIDENCE SELECTION against the BUILT app.
 *
 * The deterministic corpus (unit) proves the selector. This harness proves the
 * SELECTED EVIDENCE REACHES THE MODEL AND THE REVISION in the real application:
 * real SQLite, real IPC, real prompt construction, real toolExecutor, real
 * manifest — with only the model's own text replaced by the fake server, which
 * records the complete prompt it was asked.
 *
 *   1  Part 41 — "Búðu til ítarlega framkvæmdaáætlun fyrir breytingarnar á
 *      framleiðslugólfinu …": the demolition/services/floor/uncertainty evidence
 *      is in the captured prompt, the decoy project's evidence is not, the
 *      stored source manifest equals what the prompt showed, and no register
 *      row changed.
 *   2  Part 42 — "Farðu yfir RFI-031 og segðu mér hvað við vitum.": the named
 *      RFI and the lift-pit EMAIL (which never says "RFI-031") both reach the
 *      model, with the email's epistemic marker, and no register row changes.
 *   3  Phase 3B — "Búðu til framkvæmdaáætlun fyrir framleiðslugólfið.": the
 *      floor evidence whose ONLY connection is the four-character root GÓLF
 *      (`gólfþol`, `gólfplata`, `gólfið`) reaches the model and the revision
 *      manifest, a tentative sentence arrives verbatim and marked
 *      `[tentative]`, the known-bad `stöðuna` decoy is not selected, the decoy
 *      project stays out, and no register row changes.
 *
 * A fresh temporary database, so the seeded mailbox identities are synthetic
 * and there are no outbound credentials in it at all.
 *
 * Run: node .e2e-tauri/evidence-selection.mjs   (needs a release build)
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[evidence-selection]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_evidence_${process.pid}.db`);
const TD_PORT = 4454;
const NATIVE_PORT = 4455;
const FAKE_MODEL_PORT = 18085;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const DAY = 86_400_000;
const NOW = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
let assertions = 0;
function check(step, condition, message) {
  assertions += 1;
  if (condition) console.log(`${TAG}   ✓ ${step}: ${message}`);
  else {
    failures.push(`[${step}] ${message}`);
    console.error(`${TAG}   ❌ ${step}: ${message}`);
  }
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`${TAG} msedgedriver ${driverVer} vs WebView2 runtime ${runtimeVer} — major mismatch.`);
      process.exit(2);
    }
  } catch (err) {
    console.warn(`${TAG} could not verify driver/runtime versions: ${err.message}`);
  }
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

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
async function fakeReset() { await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' }); }
async function fakeRequests() { return (await (await fetch(`${FAKE_MODEL_BASE}/__test__/requests`)).json()).requests; }
const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

/** Everything the model was shown, concatenated — system prompt included. */
function promptText(request) {
  const messages = request?.body?.messages ?? [];
  return messages.map((m) => String(m.content ?? '')).join('\n');
}

async function startSession() {
  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB, GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(2500);
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  // The bridge appears only once the app's JS has booted; driving it earlier
  // is the flake this wait exists to end.
  await driver.wait(async () => {
    try {
      return await driver.executeScript('return !!(window.__TAURI__ || window.__TAURI_INTERNALS__);');
    } catch {
      return false;
    }
  }, 60000, 'the Tauri invoke bridge did not appear');
  return { driver, td };
}

async function useCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 60000, 'app did not remount after switching to cloud');
}

async function go(driver, hash, readyXpath) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyXpath) await driver.wait(until.elementLocated(By.xpath(readyXpath)), 20000, `${hash} did not render`);
  else await sleep(1200);
}

async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000);
  await driver.wait(until.elementIsVisible(ta), 10000);
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    const inEditor = await driver.executeScript("return !!arguments[0].closest('[data-testid=\"artifact-workspace\"]');", a);
    if (!inEditor) return a;
  }
  throw new Error('no chat textarea');
}

async function chat(driver, text, timeoutMs = 90000) {
  const ta = await chatTextarea(driver);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 5000, 'chat did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
}

/** Seed the production-shaped evidence for one project. Returns the ids. */
async function seed(driver, projectId, suffix, opts = {}) {
  const rfis = [];
  rfis.push(
    await invoke(driver, 'rfi_create', {
      data: {
        projectId,
        rfiNo: opts.rfiNo ?? 'RFI-031',
        subject: 'Styrking við lyftugryfju',
        question: 'Staðfestið járnbendingu við lyftugryfju í kjallara.',
        status: 'under_review',
        responseDue: NOW - 4 * DAY,
      },
    })
  );
  await invoke(driver, 'task_create', {
    data: {
      projectId,
      title: 'Rífa burðarvegg við framleiðslugólf',
      status: 'todo',
      description: 'Veggurinn ber loftræstirör og rafmagnsstiga; rífa eftir að þeir eru færðir.',
      dueDate: NOW + 5 * DAY,
      assignee: 'Jón Jónsson',
    },
  });
  await invoke(driver, 'task_create', {
    data: { projectId, title: 'Færa rafmagnsstiga af vegg', status: 'in-progress', dueDate: NOW + 2 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId, title: 'Loka loftræstirörum í vegg', status: 'todo', dueDate: NOW + 4 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId, title: 'Undirbúa undirstöður fyrir Krones vél', status: 'todo', dueDate: NOW + 20 * DAY },
  });
  await invoke(driver, 'task_create', {
    data: { projectId, title: 'Mála skrifstofu í annarri hæð', status: 'todo', description: 'Innréttingar og litaval á efri hæð.' },
  });
  // Phase 3B — floor evidence whose ONLY connection to a floor request is the
  // short root GÓLF (plus the known-bad `stöðuna` decoy, which must not relate).
  const floorThol = await invoke(driver, 'task_create', {
    data: { projectId, title: 'Mæla gólfþol fyrir vélina', status: 'todo', description: 'Meta þarf gólfþol áður en búnaður er festur.' },
  });
  const floorGolfid = await invoke(driver, 'task_create', {
    data: { projectId, title: 'Styrkja gólfið undir róbótaarmi', status: 'todo', description: 'Styrkja þarf gólfið undir vélunum.' },
  });
  const floorPlata = await invoke(driver, 'task_create', {
    data: { projectId, title: 'Álag á gólfplötu', status: 'todo', description: 'Álag á gólfplötu vegna snúningsálags þarf staðfestingu.' },
  });
  await invoke(driver, 'task_create', {
    data: { projectId, title: 'Uppfæra stöðuna á vefsíðu félagsins', status: 'todo', description: 'Setja inn nýja stöðuna og myndir.' },
  });
  await invoke(driver, 'risk_create', {
    data: {
      projectId,
      title: 'Gólfþol undir Krones',
      status: 'mitigating',
      description: 'Gólfið getur sigið undir snúningsálagi og þyngd Krones vélarinnar.',
      riskScore: 20,
      owner: 'Jón Jónsson',
      dueDate: NOW + 3 * DAY,
    },
  });
  await invoke(driver, 'risk_create', {
    data: { projectId, title: 'Gamalt eldhús – raki', status: 'closed', riskScore: 25 },
  });
  await invoke(driver, 'deliverable_create', {
    data: { projectId, code: 'AF-102', title: 'Burðarþolsteikningar', status: 'in_progress', plannedDue: NOW + 10 * DAY },
  });
  await invoke(driver, 'event_create', {
    data: { projectId, title: 'Verkfundur framleiðslugólf', type: 'meeting', startDate: NOW + 2 * DAY },
  });
  await invoke(driver, 'meeting_minutes_create', {
    data: {
      projectId,
      title: 'Fundargerð 12.08.2026',
      meetingDate: '2026-08-12',
      summary: 'Niðurrif og gólfþol rætt.',
      data: {
        decisions: [{ text: 'Samþykkt að rífa burðarvegginn við framleiðslugólfið.' }, { text: 'Opin verður 1200 mm.' }],
      },
    },
  });

  // Communications: the lift-pit answer that never says "RFI-031", the hedged
  // schedule note, the contradictory opening width, and noise.
  const seedComm = async (externalId, data, patch) => {
    const upserted = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook',
        externalId,
        kind: 'email',
        participants: '[]',
        ...data,
      },
    });
    const id = upserted?.communication?.id ?? upserted?.id ?? upserted?.record?.id;
    if (!id) throw new Error(`communication_upsert returned no id for ${externalId}: ${JSON.stringify(upserted)}`);
    await invoke(driver, 'communication_update', {
      id,
      data: { projectId, associationState: 'trusted', ...patch },
    });
    return id;
  };
  const liftId = await seedComm('E2E-LIFT-' + suffix, {
    threadId: 'THREAD-LIFT-' + suffix,
    subject: 'RE: M-hús, brunahólfun í kjallara',
    bodyText: 'Samkvæmt A-402 þarf ekki viðbótarjárnbendingu við gryfjuna.',
    timestamp: NOW - 12 * DAY,
    senderName: 'Hekla Birna',
    senderEmail: 'hekla@arkis.example',
  }, {});
  const hedgeId = await seedComm('E2E-HEDGE-' + suffix, {
    threadId: 'THREAD-HEDGE-' + suffix,
    subject: 'Tímaáætlun niðurrifs',
    bodyText: 'Við stefnum á að ljúka niðurrifi á föstudag ef allt gengur eftir.',
    timestamp: NOW - 3 * DAY,
    senderName: 'Jón Jónsson',
    senderEmail: 'jon@verkis.example',
  }, {
    analysisState: 'analyzed',
    analysisJson: JSON.stringify({
      summary: 'Framkvæmdaraðili stefnir á að ljúka niðurrifi á föstudag.',
      findings: [{ kind: 'schedule_impact', evidence: 'Við stefnum á að ljúka niðurrifi á föstudag ef allt gengur eftir.', certainty: 'likely' }],
      analyzedAt: NOW - 2 * DAY,
      version: 'lci-2',
    }),
  });
  const contradictionId = await seedComm('E2E-OPIN-' + suffix, {
    threadId: 'THREAD-OPIN-' + suffix,
    subject: 'Opin í burðarvegg',
    bodyText: 'Opin hefur verið breytt í 1400 mm, bíður samþykkis hönnuðar.',
    timestamp: NOW - 2 * DAY,
    senderName: 'Hekla Birna',
    senderEmail: 'hekla@arkis.example',
  }, {
    analysisState: 'analyzed',
    analysisJson: JSON.stringify({
      summary: 'Opin hefur verið breytt í 1400 mm og bíður samþykkis.',
      findings: [{ kind: 'information_only', evidence: 'Opin hefur verið breytt í 1400 mm, bíður samþykkis hönnuðar.', certainty: 'likely', relation: 'contradicts' }],
      analyzedAt: NOW - 2 * DAY,
      version: 'lci-2',
    }),
  });
  const noiseId = await seedComm('E2E-NOISE-' + suffix, {
    threadId: 'THREAD-NOISE-' + suffix,
    subject: 'Hádegisverður á föstudag',
    bodyText: 'Borðum saman á föstudag kl 12.',
    timestamp: NOW - 1 * DAY,
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna@verkis.example',
  }, {});
  // Phase 3B — a tentative sentence with a post-L1 marker (`reynum að`), whose
  // only request connection is GÓLF, so it must be selected on the root and
  // arrive verbatim, marked `[tentative]`.
  const tentativeId = await seedComm('E2E-TENTATIVE-' + suffix, {
    threadId: 'THREAD-TENTATIVE-' + suffix,
    subject: 'Framvinda gólfs',
    bodyText: 'Við reynum að ljúka gólfinu fyrir föstudag.',
    timestamp: NOW - 1 * DAY,
    senderName: 'Jón Jónsson',
    senderEmail: 'jon@verkis.example',
  }, {});

  // Thread memory: the lift-pit thread was grounded to the RFI by analysis.
  await invoke(driver, 'entity_link_create', {
    data: {
      projectId,
      fromType: 'communication_thread',
      fromId: 'outlook:THREAD-LIFT-' + suffix,
      toType: 'rfi',
      toId: rfis[0].id,
      relation: 'thread_about',
      note: 'e2e seed',
    },
  });
  // An open loop anchored on the same RFI.
  const loop = await invoke(driver, 'assistant_open_loop_upsert', {
    data: {
      projectId,
      kind: 'waiting_on',
      state: 'waiting',
      summary: 'Bíð eftir svari frá Arkís um járnbendingu við gryfju.',
      ownerKind: 'them',
      canonicalEntityType: 'rfi',
      canonicalEntityId: rfis[0].id,
      sourceKind: 'communication',
      sourceId: liftId,
      dedupeKey: 'e2e-lift-' + suffix,
    },
  });

  return {
    rfi: rfis[0],
    liftId,
    hedgeId,
    contradictionId,
    noiseId,
    loopId: loop?.id,
    floorIds: [floorThol?.id, floorGolfid?.id, floorPlata?.id].filter(Boolean),
    tentativeId,
  };
}

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], { stdio: ['ignore', 'inherit', 'inherit'] });
  await sleep(500);

  let session = null;
  const started = Date.now();
  try {
    session = await startSession();
    const { driver } = session;
    await useCloudFake(driver);

    // ── Seed ────────────────────────────────────────────────────────────────
    const P = await invoke(driver, 'project_create', { data: { name: 'E2E Evidence — Framleiðslugólf', status: 'active', projectNr: 'E2E-1' } });
    const P2 = await invoke(driver, 'project_create', { data: { name: 'E2E Evidence — Annað', status: 'active', projectNr: 'E2E-2' } });
    const p1 = await seed(driver, P.id, 'p1');
    // The decoy project carries the same titles and the same lift-pit email.
    // Its RFI number differs ON PURPOSE: per-project register numbering means a
    // shared `RFI-031` would make the reference itself ambiguous and preflight
    // would (correctly) refuse to resolve it — that isolation is proven by the
    // deterministic corpus, and this run needs a resolvable named row.
    const p2 = await seed(driver, P2.id, 'p2', { rfiNo: 'RFI-077' });

    const p1State = async () => {
      const [tasks, risks, rfis] = await Promise.all([
        invoke(driver, 'task_list', { projectId: P.id }),
        invoke(driver, 'risk_list', { projectId: P.id }),
        invoke(driver, 'rfi_list', { projectId: P.id }),
      ]);
      return JSON.stringify({
        tasks: (tasks || []).map((t) => [t.id, t.title, t.status]).sort(),
        risks: (risks || []).map((r) => [r.id, r.title, r.status]).sort(),
        rfis: (rfis || []).map((r) => [r.id, r.rfiNo, r.status]).sort(),
      });
    };
    const before = await p1State();

    // ── Part 41 — the demolition/floor execution plan ───────────────────────
    await go(driver, `#/projects/${P.id}`, `//h1[contains(text(), 'E2E Evidence')]`);
    await openAtlas(driver);
    // The status-dot health probe is answered by the fake server without
    // consuming the queue (see fake-model-server.mjs), so the queue holds
    // exactly the turn's response.
    await fakeReset();
    await fakeQueue(
      'Bý til áætlunina.\n' +
        action('create_artifact', {
          title: 'E2E — Framkvæmdaáætlun framleiðslugólfs',
          artifactType: 'execution_plan',
          blocks: [
            { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
            { id: 'p1', type: 'paragraph', text: 'Undirbúningur samkvæmt skráðum atriðum.' },
            { id: 'h2', type: 'heading', level: 1, text: 'Niðurrif' },
            { id: 'p2', type: 'paragraph', text: 'Niðurrif veggs og færsla lagna.' },
            { id: 'h3', type: 'heading', level: 1, text: 'Framkvæmdir' },
            { id: 'p3', type: 'paragraph', text: 'Framkvæmdir eftir að gólfþol liggur fyrir.' },
          ],
        }),
      'Áætlunin er tilbúin sem drög.'
    );
    const t41 = Date.now();
    await chat(
      driver,
      'Búðu til ítarlega framkvæmdaáætlun fyrir breytingarnar á framleiðslugólfinu og skiptu henni í undirbúning, niðurrif og framkvæmdir.'
    );
    const turn41 = Date.now() - t41;
    const requests41 = await fakeRequests();
    const prompt41 = requests41.map(promptText).join('\n');
    check('41-grounding', prompt41.includes('# Project knowledge for this document'), 'the project evidence block was supplied before inference');
    check('41-demolition', prompt41.includes('Rífa burðarvegg við framleiðslugólf'), 'the wall-removal task reached the model');
    check('41-services', prompt41.includes('Loka loftræstirörum í vegg'), 'the AC/services task reached the model');
    check('41-floor', prompt41.includes('Gólfþol undir Krones'), 'the floor-load risk reached the model');
    check('41-hedge', prompt41.includes('Við stefnum á að ljúka niðurrifi'), 'the hedged schedule wording reached the model verbatim');
    check('41-tentative', prompt41.includes('[tentative]'), 'the hedge was marked tentative, not flattened');
    check('41-contradiction', prompt41.includes('1400 mm') && prompt41.includes('1200 mm'),
      'both the email and the minutes opening widths are present — the app resolved nothing');
    check('41-epistemic', /\[(observed|confirmed|tentative)\]/.test(prompt41), 'evidence carries an epistemic qualifier');

    // The decoy project is nowhere near this turn.
    const leak41 = [p2.rfi.id, p2.liftId, p2.hedgeId, p2.contradictionId, p2.noiseId];
    check('41-isolation', !leak41.some((id) => prompt41.includes(id)), 'no decoy-project evidence appears in the prompt');
    check('41-isolation', !prompt41.includes('RFI-077'), 'the decoy RFI reference never appears');

    // ── Part 46 — the stored manifest equals what was shown ─────────────────
    const artifacts = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
    const allArtifacts = (await invoke(driver, 'artifact_list', { projectId: null })) || [];
    const created = artifacts.find((a) => a.title === 'E2E — Framkvæmdaáætlun framleiðslugólfs');
    const createdAnywhere = allArtifacts.find((a) => a.title === 'E2E — Framkvæmdaáætlun framleiðslugólfs');
    check('46-created', !!created,
      created
        ? `the document was created in the project (${artifacts.length} artifact(s))`
        : `the document was created (${artifacts.length} in project, ${allArtifacts.length} overall, elsewhere=${JSON.stringify(createdAnywhere?.projectId ?? null)}; answer: ${JSON.stringify((await driver.executeScript("const n=[...document.querySelectorAll('div.justify-start')];return n.length?n[n.length-1].innerText:'';")).slice(0, 300))})`);
    if (created) {
      const got = await invoke(driver, 'artifact_get', { id: created.id });
      const raw = got?.revision?.sourceManifest;
      const manifest = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw || [];
      check('46-manifest', Array.isArray(manifest) && manifest.length > 0, `the revision records ${manifest.length} source(s)`);
      const phantom = manifest.filter((m) => !prompt41.includes(`[id:${m.sourceId}]`));
      check('46-no-phantom', phantom.length === 0,
        phantom.length ? `manifest lists rows the model never saw: ${phantom.map((m) => m.sourceId).join(', ')}` : 'every manifest source was in the prompt');
      check('46-no-leak', manifest.every((m) => !leak41.includes(m.sourceId)), 'no decoy-project source is in the manifest');
      // The manifest contract is about the EVIDENCE BUNDLE — the block the
      // selector supplied. The wider prompt also carries assistant-context
      // pointers (recent-correspondence ids) and the instruction text's own
      // `[id:…]` example, which are not this document's evidence.
      const groundingBlock = (prompt41.split('# Project knowledge for this document')[1] ?? '').split(/\n# /)[0];
      const blockIds = [...new Set([...groundingBlock.matchAll(/\[id:([^\]]+)\]/g)].map((m) => m[1]))].filter(
        (id) => id !== '…' && !id.startsWith('loop_')
      );
      const missing = blockIds.filter((id) => !manifest.some((m) => m.sourceId === id));
      check('46-complete', missing.length === 0,
        missing.length
          ? `rendered evidence missing from the manifest: ${missing.join(', ')}`
          : `every rendered record is in the manifest (${blockIds.length} id(s) checked)`);
      // The loop was supplied as context and is deliberately NOT provenance.
      const loopInBlock = !!p1.loopId && groundingBlock.includes(`[id:${p1.loopId}]`);
      check('46-loops-not-sources', loopInBlock && manifest.every((m) => m.sourceId !== p1.loopId),
        loopInBlock
          ? 'an open loop is supplied as context and never claimed as a source'
          : `the open loop (${p1.loopId ?? 'no id returned'}) was not in the supplied block (ids: ${blockIds.join(', ')})`);
    }

    // ── Zero canonical writes ───────────────────────────────────────────────
    const after = await p1State();
    check('41-no-writes', before === after, 'no register row changed during an artifact generation');

    // ── Part 42 — the named RFI and the email that never names it ───────────
    await fakeReset();
    await fakeQueue('Samantekt: RFI-031 er í vinnslu og tölvupóstur liggur fyrir.');
    const t42 = Date.now();
    await chat(driver, 'Farðu yfir RFI-031 og segðu mér hvað við vitum.');
    const turn42 = Date.now() - t42;
    const requests42 = await fakeRequests();
    const prompt42 = requests42.map(promptText).join('\n');
    check('42-focus', prompt42.includes('# Project evidence for this request'), 'a focused evidence bundle was supplied for the named row');
    check('42-target', prompt42.includes('RFI-031') && prompt42.includes(p1.rfi.id), 'the named RFI reached the model with its canonical id');
    check('42-semantic', prompt42.includes('Samkvæmt A-402 þarf ekki viðbótarjárnbendingu við gryfjuna.'),
      'the lift-pit email — which never says "RFI-031" — was retrieved as related evidence');
    check('42-email-id', prompt42.includes(p1.liftId), 'the related email reached the model with its ledger id');
    check('42-epistemic', prompt42.includes('[observed]'), 'the email is marked as a source, not as a conclusion');
    check('42-no-leak', !prompt42.includes(p2.liftId) && !prompt42.includes(p2.rfi.id), 'no decoy-project evidence in the focused bundle');
    check('42-no-writes', (await p1State()) === before, 'no register row changed during the RFI answer');
    check('42-answer-visible', (await driver.executeScript(`
      const nodes = [...document.querySelectorAll('div.justify-start')];
      return nodes.length ? nodes[nodes.length - 1].innerText : '';`)).includes('Samantekt'),
      'the answer reached the user');

    // ── Phase 3B — floor roots and tentative wording, end to end ───────────
    // The request connects to the floor evidence ONLY through the four-character
    // root GÓLF; at 3.72.1 those rows had no admissible signal (proved by the
    // unit corpus against the frozen matcher copy).
    await go(driver, `#/projects/${P.id}`, `//h1[contains(text(), 'E2E Evidence')]`);
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue(
      'Drögin eru tilbúin.\n' +
        action('create_artifact', {
          title: 'E2E — Framkvæmdaáætlun gólfs (3B)',
          artifactType: 'execution_plan',
          blocks: [
            { id: 'b1', type: 'heading', level: 1, text: 'Undirbúningur' },
            { id: 'b2', type: 'paragraph', text: 'Gólfþol verður mælt fyrir uppsetningu.' },
            { id: 'b3', type: 'heading', level: 1, text: 'Framkvæmdir' },
            { id: 'b4', type: 'paragraph', text: 'Framkvæmdir hefjast þegar gólfið þolir álagið.' },
          ],
        }),
      'Drögin eru tilbúin.'
    );
    const t3b = Date.now();
    await chat(driver, 'Búðu til framkvæmdaáætlun fyrir framleiðslugólfið.');
    const turn3b = Date.now() - t3b;
    const requests3b = await fakeRequests();
    const prompt3b = requests3b.map(promptText).join('\n');
    // The EVIDENCE BLOCK, not the whole prompt: the prompt also carries the
    // live workspace snapshot (every open task with its id, all projects) and
    // the chat history, which are not this selector's output. Isolation,
    // noise-boundedness and the qualifier contract are about what the selector
    // supplied — the same scope Part 46's manifest check uses.
    const block3b = (prompt3b.split('# Project knowledge for this document')[1] ?? '').split(/\n# /)[0];
    check('3b-block', block3b.length > 0, 'the 3B turn supplied an evidence block');
    check('3b-floor-thol', block3b.includes('gólfþol'), 'the gólfþol row reached the model through the short root');
    check('3b-floor-plata', block3b.includes('gólfplötu'), 'the gólfplata row reached the model');
    check('3b-floor-golfid', block3b.includes('gólfið'), 'the gólfið row reached the model');
    check(
      '3b-tentative',
      /\[tentative\]/.test(block3b) && block3b.includes('reynum að ljúka gólfinu'),
      'the tentative sentence reached the model verbatim and marked tentative'
    );
    check('3b-noise', !block3b.includes('Uppfæra stöðuna') && !block3b.includes('nýja stöðuna'),
      'the known-bad `stöðuna` decoy was not selected into the evidence');
    const leak3b = [p2.rfi.id, p2.liftId, p2.hedgeId, p2.contradictionId, p2.noiseId, p2.tentativeId, ...(p2.floorIds ?? [])];
    check('3b-isolation', !prompt3b.includes('RFI-077') && !leak3b.some((id) => block3b.includes(id)),
      'no decoy-project evidence appears in the 3B evidence block');
    check('3b-no-writes', (await p1State()) === before, 'no register row changed during the 3B generation');

    // The floor evidence is real provenance: it is in the stored manifest.
    const artifacts3b = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
    const created3b = artifacts3b.find((a) => a.title === 'E2E — Framkvæmdaáætlun gólfs (3B)');
    if (check('3b-created', !!created3b, 'the 3B document was created in the project')) {
      const got3b = await invoke(driver, 'artifact_get', { id: created3b.id });
      const raw3b = got3b?.revision?.sourceManifest;
      const manifest3b = typeof raw3b === 'string' ? JSON.parse(raw3b || '[]') : raw3b || [];
      const manifestIds3b = new Set(manifest3b.map((m) => m.sourceId));
      const floorInManifest = p1.floorIds.filter((id) => manifestIds3b.has(id));
      check('3b-manifest-floor', floorInManifest.length >= 2,
        `floor sources in the manifest: ${floorInManifest.length}/${p1.floorIds.length}`);
      const phantom3b = manifest3b.filter((m) => !prompt3b.includes(`[id:${m.sourceId}]`));
      check('3b-no-phantom', phantom3b.length === 0,
        phantom3b.length ? `manifest lists rows the model never saw: ${phantom3b.map((m) => m.sourceId).join(', ')}` : 'every 3B manifest source was in the prompt');
      check('3b-manifest-no-leak', manifest3b.every((m) => !leak3b.includes(m.sourceId)),
        'no decoy-project source in the 3B manifest');
    }

    console.log(`${TAG} timings: part41 ${(turn41 / 1000).toFixed(1)}s, part42 ${(turn42 / 1000).toFixed(1)}s, part3b ${(turn3b / 1000).toFixed(1)}s, total ${((Date.now() - started) / 1000).toFixed(1)}s`);
    console.log(`${TAG} prompt sizes: part41 ${prompt41.length} chars, part42 ${prompt42.length} chars, part3b ${prompt3b.length} chars`);
  } catch (err) {
    failures.push(`[harness] ${err.stack || err.message}`);
    console.error(`${TAG} harness error:`, err);
  } finally {
    try { if (session?.driver) await session.driver.quit(); } catch {}
    try { if (session?.td) session.td.kill(); } catch {}
    try { fake.kill(); } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  }

  console.log('');
  if (failures.length === 0) {
    console.log(`${TAG} PASS — ${assertions} assertion(s), 0 failure(s)`);
    process.exit(0);
  }
  console.error(`${TAG} FAIL — ${assertions} assertion(s), ${failures.length} failure(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

main();
