/**
 * Native (WebView2) end-to-end smoke test for Gunnars Notebook.
 *
 * Drives the REAL built app through a W3C WebDriver session:
 *   tauri-driver (:4444)  ->  msedgedriver (:4445)  ->  gunnars-notebook.exe (WebView2)
 *
 * It exercises the full vertical slice — native boot -> WebView -> React (HashRouter) ->
 * the live Tauri IPC bridge -> Rust commands -> SQLite -> back to a rendered DOM — against
 * an ISOLATED temp database (GUNNARS_DB_PATH), so it never touches real data.
 *
 * Flow: boot -> create project + coordination gate + interface via IPC -> navigate to
 * #/coordination -> assert the created handoff renders in the table -> write a row in
 * each register at a status that used to be unreachable or unrenderable and assert the
 * label appears -> add a second
 * project and assert register isolation -> write a generated document into the notebook
 * library and read it back off disk.
 *
 * Prereqs (see README.md): `cargo install tauri-driver --locked` and a matching
 * `msedgedriver.exe` under .e2e-tauri/driver/ (must match the WebView2 runtime major version).
 *
 * Run: npm run test:e2e:tauri
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, rmSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

// ── Resolve the pieces ────────────────────────────────────────────────────────
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH
  || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_smoke_${process.pid}.db`);

const TD_PORT = 4444;
const NATIVE_PORT = 4445;

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER} (see README)`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER} (cargo install tauri-driver --locked)`);
  if (missing.length) {
    console.error('[e2e] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }

  // msedgedriver must match the installed WebView2 runtime MAJOR version. WebView2 auto-updates
  // in the background, so a harness that passed last month can start failing with an opaque
  // session error — which reads like an app bug and gets ignored. Diagnose it up front.
  // (This is exactly how the harness silently rotted: driver 149 vs runtime 151.)
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' })
      .match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir)
          .map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1])
          .filter(Boolean)
          .sort((a, b) => Number(b) - Number(a))[0]
      : null;

    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(
        `[e2e] Driver/runtime MAJOR version mismatch: msedgedriver ${driverVer} vs WebView2 runtime ${runtimeVer}.\n` +
        `      The WebDriver session will fail for this reason, not because the app is broken.\n` +
        `      Fix: download the matching driver into .e2e-tauri/driver/\n` +
        `        curl -L -o edgedriver.zip "https://msedgedriver.microsoft.com/<FULL_RUNTIME_VERSION>/edgedriver_win64.zip"\n` +
        `      Full runtime versions available: ${readdirSync(wv2Dir).filter((d) => /^\d+\./.test(d)).join(', ')}`
      );
      process.exit(2);
    }
    console.log(`[e2e] driver ${driverVer} vs WebView2 runtime ${runtimeVer} ✓`);
  } catch (err) {
    // Never fail the run on the version probe itself — it is a diagnostic, not a gate.
    console.warn(`[e2e] could not verify driver/runtime versions: ${err.message}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Call a Rust command through the live global Tauri bridge (withGlobalTauri=true).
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

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  console.log('[e2e] starting tauri-driver …');
  const td = spawn(TAURI_DRIVER, [
    '--port', String(TD_PORT),
    '--native-port', String(NATIVE_PORT),
    '--native-driver', MSEDGEDRIVER,
  ], {
    // The app is a grandchild (tauri-driver -> msedgedriver -> app) and inherits this env,
    // so the isolated DB path reaches the app process.
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  td.on('exit', (code) => { if (code) console.error(`[e2e] tauri-driver exited early: ${code}`); });
  await sleep(2500); // let tauri-driver + native driver come up

  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');

  let driver;
  let failed = false;
  try {
    console.log('[e2e] launching app + WebDriver session …');
    driver = await new Builder()
      .withCapabilities(caps)
      .usingServer(`http://127.0.0.1:${TD_PORT}`)
      .build();

    // Wait for React to actually render into #root.
    console.log('[e2e] waiting for the UI to mount …');
    await driver.wait(async () => {
      try {
        return await driver.executeScript(
          "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
        );
      } catch { return false; }
    }, 60000, 'app UI did not mount within 60s');
    console.log('[e2e] UI mounted ✓');

    // ── Write path through the live IPC bridge ──
    console.log('[e2e] creating project + coordination gate + interface via IPC …');
    const project = await invoke(driver, 'project_create', { data: { name: 'E2E Smoke Project', status: 'active' } });
    if (!project?.id) throw new Error('project_create returned no id');
    const gate = await invoke(driver, 'coordination_milestone_create', {
      data: { projectId: project.id, name: 'Verkhönnun', sequence: 3, status: 'active' },
    });
    const iface = await invoke(driver, 'coordination_interface_create', {
      data: {
        projectId: project.id, milestoneId: gate.id,
        providerLabel: 'Burður', consumerLabel: 'Lagnir',
        title: 'E2E Handoff — göt í plötum', status: 'blocked', criticality: 5,
      },
    });
    console.log(`[e2e] created project=${project.id.slice(0, 8)} gate=${gate.id.slice(0, 8)} iface=${iface.id.slice(0, 8)} ✓`);

    // ── Read + render path through the real UI ──
    console.log('[e2e] navigating to #/coordination and asserting the handoff renders …');
    await driver.executeScript("window.location.hash = '#/coordination';");
    // The register re-reads on mount; assert the created handoff title appears in the DOM.
    await driver.wait(
      until.elementLocated(By.xpath("//*[contains(normalize-space(.), 'E2E Handoff')]")),
      20000,
      'coordination interface did not render in the UI',
    );
    // And the RAG for a blocked handoff should read as "Stopp".
    const stopp = await driver.findElements(By.xpath("//*[contains(text(), 'Stopp')]"));
    console.log(`[e2e] handoff rendered ✓ (blocked/Stopp badge present: ${stopp.length > 0})`);

    // ── Register status vocabularies, through the real render path ──
    //
    // Five registers advertised statuses they could not render. Nothing caught
    // it because both sides are `string` at the IPC boundary — tsc sees
    // nothing, and the register just shows a grey chip with a raw value in it,
    // or a filter tab counts zero. A static test can assert the vocabularies
    // match; only this can assert the LABEL actually appears on screen.
    console.log('[e2e] writing a row in each register at a real status and asserting the label renders …');

    const REGISTERS = [
      {
        name: 'RFI',
        cmd: 'rfi_create',
        // `under_review` is one of the three the schema used to hide.
        data: { subject: 'E2E — Loftræsing í varðveisluhúsi', rfiNo: 'RFI-E2E', status: 'under_review' },
        route: '#/rfis',
        expectLabel: 'Under Review',
      },
      {
        name: 'Change order',
        cmd: 'co_create',
        // `withdrawn` was unreachable: the schema offered `cancelled` instead.
        data: { coNumber: 'CO-E2E', title: 'E2E — Aukaverk í kjallara', status: 'withdrawn' },
        route: '#/change-orders',
        expectLabel: 'E2E — Aukaverk',
      },
      {
        name: 'Transmittal',
        cmd: 'transmittal_create',
        // `superseded` was not offered at all.
        data: { refNo: 'TR-E2E', title: 'E2E — Lagnateikningar', status: 'superseded' },
        route: '#/transmittals',
        expectLabel: 'E2E — Lagnateikningar',
      },
      {
        name: 'Risk',
        cmd: 'risk_create',
        // `mitigating` is the status riskStatus.ts exists for — a live one on
        // the real Menningarhúsið register scored 25 and counted nowhere.
        data: { title: 'E2E — Mikil vexti á fjárfærslum', status: 'mitigating', likelihood: 5, impact: 5 },
        route: '#/risks',
        expectLabel: 'E2E — Mikil vexti',
      },
      {
        name: 'Submittal',
        cmd: 'submittal_create',
        // The schema said `resubmit`; the register renders `revise_resubmit`.
        data: { title: 'E2E — Steypublanda', status: 'revise_resubmit' },
        route: '#/submittals',
        expectLabel: 'E2E — Steypublanda',
      },
    ];

    for (const reg of REGISTERS) {
      const row = await invoke(driver, reg.cmd, { data: { ...reg.data, projectId: project.id } });
      if (!row?.id) throw new Error(`${reg.name}: create returned no row`);

      // Read it back and assert the status survived VERBATIM. Normalising it on
      // the way through is how a register comes to read "0 open".
      if (row.status !== reg.data.status) {
        throw new Error(
          `${reg.name}: status was rewritten on write — sent "${reg.data.status}", stored "${row.status}"`,
        );
      }

      await driver.executeScript(`window.location.hash = '${reg.route}';`);
      await driver.wait(
        until.elementLocated(
          By.xpath(`//*[contains(normalize-space(.), ${JSON.stringify(reg.expectLabel)})]`),
        ),
        20000,
        `${reg.name} row did not render at status "${reg.data.status}" — the register cannot display what the schema advertises`,
      );
      console.log(`[e2e]   ${reg.name.padEnd(14)} ${reg.data.status.padEnd(16)} rendered ✓`);
    }

    // ── Multi-project isolation ──
    // Everything above passes with exactly one project, which is the state that hid a whole
    // class of bugs: code that quietly assumed projects[0]. Add a SECOND project and assert
    // its register data does not bleed into the first.
    console.log('[e2e] creating a second project and checking register isolation …');
    const projectB = await invoke(driver, 'project_create', { data: { name: 'E2E Second Project', status: 'active' } });
    if (!projectB?.id || projectB.id === project.id) throw new Error('second project_create failed');
    const gateB = await invoke(driver, 'coordination_milestone_create', {
      data: { projectId: projectB.id, name: 'Verkhönnun', sequence: 3, status: 'active' },
    });
    await invoke(driver, 'coordination_interface_create', {
      data: {
        projectId: projectB.id, milestoneId: gateB.id,
        providerLabel: 'Burður', consumerLabel: 'Raf',
        title: 'E2E Handoff — SECOND PROJECT ONLY', status: 'blocked', criticality: 4,
      },
    });

    const ifacesA = await invoke(driver, 'coordination_interface_list', { projectId: project.id });
    const ifacesB = await invoke(driver, 'coordination_interface_list', { projectId: projectB.id });
    const titlesA = (ifacesA || []).map((i) => i.title);
    const titlesB = (ifacesB || []).map((i) => i.title);

    if (titlesA.some((t) => t.includes('SECOND PROJECT ONLY'))) {
      throw new Error(`project A leaked project B's handoff: ${JSON.stringify(titlesA)}`);
    }
    if (!titlesB.some((t) => t.includes('SECOND PROJECT ONLY'))) {
      throw new Error(`project B is missing its own handoff: ${JSON.stringify(titlesB)}`);
    }
    if (titlesB.some((t) => t.includes('göt í plötum'))) {
      throw new Error(`project B leaked project A's handoff: ${JSON.stringify(titlesB)}`);
    }
    console.log(`[e2e] isolation ✓ (A has ${titlesA.length}, B has ${titlesB.length}, no cross-talk)`);

    // ── Generated-document library ──
    // The real PDF/DOCX generator sat unreachable for a long time because
    // doc.save() and <a download> silently no-op in WebView2. This asserts the
    // whole path works in the packaged binary: bytes over IPC → file on disk →
    // a searchable source row → listed back out.
    console.log('[e2e] writing a generated document into the notebook library …');
    const kb = await invoke(driver, 'knowledgebase_create', {
      data: { name: 'E2E Notebook', description: 'created by the smoke test' },
    });

    // "%PDF-1.4\n" — enough to prove bytes survive base64 → disk unmangled.
    const pdfMagic = '%PDF-1.4\n';
    const base64Content = Buffer.from(pdfMagic, 'binary').toString('base64');
    const written = await invoke(driver, 'knowledgebase_write_library_file', {
      knowledgeBaseId: kb.id,
      fileName: 'E2E Skýrsla — Áfangaskýrsla.pdf',
      base64Content,
    });
    if (!written?.success) throw new Error(`library write failed: ${JSON.stringify(written)}`);
    if (written.bytes !== pdfMagic.length) {
      throw new Error(`byte count mismatch: wrote ${written.bytes}, expected ${pdfMagic.length}`);
    }
    if (!existsSync(written.path)) throw new Error(`library file not on disk: ${written.path}`);
    const onDisk = readFileSync(written.path, 'binary');
    if (onDisk !== pdfMagic) throw new Error(`library file content mangled: ${JSON.stringify(onDisk)}`);
    // Icelandic characters must survive the filename sanitiser.
    if (!written.fileName.includes('Áfangaskýrsla')) {
      throw new Error(`sanitiser stripped Icelandic letters: ${written.fileName}`);
    }

    const listed = await invoke(driver, 'knowledgebase_list_library_files', {
      knowledgeBaseId: kb.id,
    });
    if (!(listed || []).some((f) => f.path === written.path)) {
      throw new Error(`written file missing from the library listing: ${JSON.stringify(listed)}`);
    }
    console.log(`[e2e] document library ✓ (${written.fileName}, ${written.bytes} bytes, listed back)`);

    // ── Search contracts: the field names and number types the tools depend on ──
    //
    // `global_search` rendered `r.title` and `r.projectId` for every result.
    // `search_global` has never returned either — it emits `{ id, name, type }`
    // for all four row kinds — so Atlas's only advertised general search answered
    // with a list of `undefined`. Nothing caught it: `invoke` returns `any`, so
    // tsc sees two valid sides, and the dev mock in `mockElectron.ts` returned
    // `title`, which certified the bug in the browser. Only a real call to the
    // real command can pin this, so pin it here.
    console.log('[e2e] asserting the search IPC contracts …');
    const hits = await invoke(driver, 'search_global', { query: 'E2E Smoke Project' });
    if (!Array.isArray(hits) || hits.length === 0) {
      throw new Error(`search_global returned nothing for a project that exists: ${JSON.stringify(hits)}`);
    }
    for (const hit of hits) {
      if (typeof hit.name !== 'string' || hit.name.length === 0) {
        throw new Error(
          `search_global row has no usable "name" — the global_search tool renders it, ` +
          `and would print "undefined": ${JSON.stringify(hit)}`,
        );
      }
      if (typeof hit.id !== 'string' || hit.id.length === 0) {
        throw new Error(`search_global row has no "id", so a hit cannot be acted on: ${JSON.stringify(hit)}`);
      }
      if (typeof hit.type !== 'string') {
        throw new Error(`search_global row has no "type": ${JSON.stringify(hit)}`);
      }
    }
    if (!hits.some((h) => h.name.includes('E2E Smoke Project'))) {
      throw new Error(`search_global did not find the project by name: ${JSON.stringify(hits.map((h) => h.name))}`);
    }
    console.log(`[e2e]   search_global ✓ (${hits.length} hits, all with name+id+type)`);

    // `knowledgebase_query` is what `search_knowledge_base` calls — the tool that
    // was implemented, gated, and advertised to nobody, so Atlas was never told it
    // could read a document. Its `score` was emitted as `result.score as i64`,
    // truncating a cosine similarity to 0 and killing the relevance sort on both
    // sides of the IPC boundary.
    //
    // NOTE: this exercises the LEGACY keyword branch, because the semantic branch
    // needs chunk embeddings (an Ollama round-trip) that this harness deliberately
    // does not depend on. The f64 semantic path is pinned by the Rust unit tests
    // in `commands::knowledge::tests`. What this proves is the envelope and that
    // `score` arrives as a number the renderer can sort and format.
    await invoke(driver, 'knowledgebase_add_document', {
      data: {
        knowledgeBaseId: kb.id,
        name: 'E2E Útboðsskjal.md',
        content: 'Steypa skal vera í styrkleikaflokki C30/37 samkvæmt ÍST EN 206.',
        type: 'text',
      },
    });
    const q = await invoke(driver, 'knowledgebase_query', { id: kb.id, query: 'styrkleikaflokki' });
    if (!q || !Array.isArray(q.results)) {
      throw new Error(`knowledgebase_query returned no results envelope: ${JSON.stringify(q)}`);
    }
    if (q.results.length === 0) {
      throw new Error('knowledgebase_query found nothing for a keyword that is in the document');
    }
    for (const r of q.results) {
      if (typeof r.name !== 'string') {
        throw new Error(`query result has no "name" — the tool renders it: ${JSON.stringify(r)}`);
      }
      if (typeof r.preview !== 'string' || r.preview.length === 0) {
        throw new Error(
          `query result has no "preview" — without the passage text the tool ` +
          `answers a document question with only a filename: ${JSON.stringify(r)}`,
        );
      }
      if (typeof r.score !== 'number') {
        throw new Error(
          `query result "score" is ${typeof r.score}, not a number — both relevance ` +
          `sorts read it: ${JSON.stringify(r)}`,
        );
      }
    }
    // Icelandic content must survive ingest → SQLite → query → preview intact.
    if (!q.results.some((r) => r.preview.includes('styrkleikaflokki'))) {
      throw new Error(
        `the matched passage did not survive to the preview: ${JSON.stringify(q.results.map((r) => r.preview))}`,
      );
    }
    console.log(`[e2e]   knowledgebase_query ✓ (${q.results.length} result(s), name+preview+numeric score, Icelandic intact)`);

    // ── Entity preflight: the reference columns it reads must actually exist ──
    //
    // `atlasRuntime/entityPreflight.ts` resolves "lokaðu RFI-004" to a row id
    // BEFORE the model runs, collapsing list → read → pick → update into one
    // step. It does that by reading a reference column per register:
    //
    //     rfi          r.rfiNo
    //     changeOrder  r.coNumber
    //     transmittal  r.refNo
    //     procurement  r.packageNo
    //
    // Four field-name assumptions against four real Rust commands, and `invoke`
    // returns `any`, so tsc validates none of them. If one drifts, preflight
    // silently resolves nothing: no crash, no message, just a 4B model doing the
    // four-step chain again and occasionally inventing an id. That is exactly
    // how `global_search` came to render "undefined" for every row for as long
    // as it existed — a mock agreed with the handler and the command did not.
    console.log('[e2e] asserting the entity-preflight reference columns …');
    const PREFLIGHT = [
      { register: 'rfi', cmd: 'rfi_create', channel: 'rfi_list', field: 'rfiNo',
        data: { rfiNo: 'RFI-904', subject: 'E2E — Preflight fyrirspurn', status: 'submitted' } },
      { register: 'changeOrder', cmd: 'co_create', channel: 'co_list', field: 'coNumber',
        data: { coNumber: 'CO-904', title: 'E2E — Preflight breyting', status: 'submitted' } },
      { register: 'transmittal', cmd: 'transmittal_create', channel: 'transmittal_list', field: 'refNo',
        data: { refNo: 'TR-904', title: 'E2E — Preflight fylgibréf', status: 'sent' } },
    ];

    for (const reg of PREFLIGHT) {
      const created = await invoke(driver, reg.cmd, { data: { ...reg.data, projectId: project.id } });
      if (!created?.id) throw new Error(`${reg.register}: preflight fixture create returned no row`);

      const rows = await invoke(driver, reg.channel, { projectId: project.id });
      const found = (rows || []).find((r) => r.id === created.id);
      if (!found) throw new Error(`${reg.register}: created row missing from ${reg.channel}`);

      const value = found[reg.field];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error(
          `${reg.register}: entityPreflight reads "${reg.field}" but ${reg.channel} returns ` +
          `${JSON.stringify(value)} — preflight would silently resolve nothing. Row keys: ` +
          `${Object.keys(found).join(', ')}`
        );
      }
      if (value !== reg.data[reg.field]) {
        throw new Error(
          `${reg.register}: "${reg.field}" round-tripped as ${JSON.stringify(value)}, ` +
          `sent ${JSON.stringify(reg.data[reg.field])}`
        );
      }
      console.log(`[e2e]   ${reg.register.padEnd(12)} ${reg.field.padEnd(10)} = "${value}" ✓`);
    }
    console.log('[e2e] entity preflight reference columns ✓');

    // ── Atlas Commitments UI (ATLAS_EVOLUTION_PLAN.md Delivery 1B) ──
    //
    // Read-only visibility over `scheduled_intents`. The point is not
    // styling — it is proving the real vertical slice: a row seeded through
    // the SAME canonical `scheduled_intent_create` command `intentRunner.ts`
    // itself calls, read back through the live IPC bridge, rendered in the
    // real AutonomousAgentPanel, and — the specific thing worth pinning —
    // associated with the CORRECT project by name, never a raw id and never
    // silently reattached to a different one.
    console.log('[e2e] seeding a scheduled intent and asserting it renders under the correct project …');
    const intent = await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: project.id,
        title: 'E2E — Fylgjast með steypuprófunum',
        detail: 'Created by the smoke test to verify Atlas Commitments renders it.',
        fireAt: Date.now(),
      },
    });
    if (!intent?.id) throw new Error('scheduled_intent_create returned no id');
    if (intent.status !== 'pending') {
      throw new Error(`a freshly created intent must be pending, got "${intent.status}"`);
    }

    await driver.executeScript("window.location.hash = '#/';");
    const header = await driver.wait(
      until.elementLocated(By.xpath("//h3[contains(text(),'Autonomous Agent')]/ancestor::div[@role='button'][1]")),
      20000,
      'Autonomous Agent panel header not found on the dashboard',
    );
    // The Commitments section lives inside the panel's collapsible body —
    // collapsed by default, so it is not merely absent from the DOM until
    // opened; assert that explicitly before clicking, or a future default
    // change (isExpanded starting true) would silently defeat this check.
    const collapsedRows = await driver.findElements(By.css('[data-testid="atlas-commitment-row"]'));
    if (collapsedRows.length !== 0) {
      throw new Error('commitment rows are present before the panel is expanded — isExpanded default changed?');
    }
    await header.click();

    // Locating the element is not enough — the panel's body animates in via
    // Framer Motion (height 0 -> auto, 0.2s), and `getText()` on an element
    // mid-transition can return "" even though the element already exists
    // in the DOM with the right attributes. Poll for non-empty text rather
    // than a fixed sleep tied to one hardcoded animation duration.
    const rowSelector = By.css(`[data-testid="atlas-commitment-row"][data-intent-id="${intent.id}"]`);
    let rowText = '';
    await driver.wait(async () => {
      const els = await driver.findElements(rowSelector);
      if (els.length === 0) return false;
      rowText = await els[0].getText();
      return rowText.length > 0;
    }, 20000, 'the seeded scheduled intent did not render (with text) in Atlas Commitments');
    if (!rowText.includes('E2E — Fylgjast með steypuprófunum')) {
      throw new Error(`commitment row rendered without its title: ${JSON.stringify(rowText)}`);
    }
    if (!rowText.includes('E2E Smoke Project')) {
      throw new Error(
        `commitment row did not show the correct project name — got: ${JSON.stringify(rowText)}. ` +
        `Showing the wrong project (or a raw id) here is exactly the failure this scenario exists to catch.`,
      );
    }
    if (rowText.includes(project.id) || rowText.includes(intent.id)) {
      throw new Error(`a raw UUID leaked into the rendered row: ${JSON.stringify(rowText)}`);
    }
    console.log('[e2e]   Atlas Commitments ✓ (seeded intent rendered, correct project name, no raw ids)');

    // ── Atlas Routines (ATLAS_EVOLUTION_PLAN.md Delivery 2) ──
    //
    // Deliberately does NOT try to trigger a real evaluation cycle here —
    // that needs a controlled clock, which `intentRunner.test.ts` already
    // proves thoroughly and deterministically (recurrence advancement,
    // silent-vs-notifying reschedule, project-deletion expiry, the
    // claim-guard non-vacuous proof — see routine_tests in operator.rs for
    // the real-SQLite version of that last one). What ONLY a native run can
    // prove is the UI-specific vertical slice: a Routine created through the
    // canonical command renders correctly under "Routines" with its
    // recurrence and next check, and Pause/Resume/Cancel — real button
    // clicks — actually change the real row in SQLite, read back through
    // the same IPC bridge, not just the in-memory React state.
    console.log('[e2e] seeding a Routine and driving Pause/Resume/Cancel through the real UI …');
    const dailyRule = JSON.stringify({ type: 'daily', hour: 8, minute: 0 });
    const routineIntent = await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: project.id,
        title: 'E2E — Daglegt yfirlit yfir tilkynningar',
        detail: 'Created by the smoke test to verify the Routines section.',
        fireAt: Date.now() + 60_000,
        commitmentKind: 'routine',
        recurrenceRule: dailyRule,
      },
    });
    if (!routineIntent?.id) throw new Error('scheduled_intent_create (routine) returned no id');
    if (routineIntent.commitmentKind !== 'routine') {
      throw new Error(`expected commitmentKind "routine", got ${JSON.stringify(routineIntent.commitmentKind)}`);
    }

    // AtlasCommitmentsSection only re-polls every 30s (REFRESH_MS) — this
    // intent was created after that component's last load(), so waiting on
    // the row directly would either time out or make the test slow and
    // flaky depending on interval phase. Collapsing and re-expanding the
    // panel unmounts/remounts the section (isExpanded is a plain conditional
    // render, not a display:none toggle), forcing a fresh load() rather than
    // waiting on the timer.
    await header.click(); // collapse
    await driver.wait(
      async () => (await driver.findElements(By.css('[data-testid="atlas-commitments-section"]'))).length === 0,
      10000,
      'panel did not collapse (Atlas Commitments section still mounted)',
    );
    await header.click(); // re-expand — remounts with a fresh load()

    const routineRowSelector = By.css(`[data-testid="atlas-commitment-row"][data-intent-id="${routineIntent.id}"]`);
      let routineRowText = '';
      await driver.wait(async () => {
        const els = await driver.findElements(routineRowSelector);
        if (els.length === 0) return false;
        routineRowText = await els[0].getText();
        // Wait for the COMPLETE row, not merely a non-empty one: `length > 0`
        // returned true as soon as the title painted, so the recurrence assertion
        // below could read a half-rendered row and go red at random. A guard that
        // is intermittently red is one people learn to ignore.
        return routineRowText.length > 0 && routineRowText.toLowerCase().includes('every day at 08:00');
      }, 20000, 'the seeded Routine did not render in Atlas Commitments');
    if (!routineRowText.includes('E2E — Daglegt yfirlit')) {
      throw new Error(`Routine row rendered without its title: ${JSON.stringify(routineRowText)}`);
    }
    if (!routineRowText.toLowerCase().includes('every day at 08:00')) {
      throw new Error(`Routine row did not show its humanised recurrence: ${JSON.stringify(routineRowText)}`);
    }
    // It must render under the ROUTINES group, not DEFERRED.
    const routinesGroup = await driver.findElements(
      By.css(`[data-testid="atlas-commitments-routines"] [data-intent-id="${routineIntent.id}"]`),
    );
    if (routinesGroup.length === 0) {
      throw new Error('the Routine rendered somewhere, but not inside the Routines group');
    }
    console.log('[e2e]   Routine renders ✓ (correct title, recurrence, grouped under Routines)');

    // Pause — a real button click, verified against the REAL row via IPC
    // read-back, not just the React state that rendered the click's effect.
    const pauseButton = await driver.findElement(
      By.xpath(`//li[@data-intent-id="${routineIntent.id}"]//button[contains(., 'Pause')]`),
    );
    await pauseButton.click();
    await driver.wait(async () => {
      const rows = await invoke(driver, 'scheduled_intent_list', {});
      const row = (rows || []).find((r) => r.id === routineIntent.id);
      return row?.status === 'paused';
    }, 15000, 'Pause did not persist to the real scheduled_intents row');
    console.log('[e2e]   Pause ✓ (real IPC write, verified by reading the row back)');

    // Resume.
    const resumeButton = await driver.findElement(
      By.xpath(`//li[@data-intent-id="${routineIntent.id}"]//button[contains(., 'Resume')]`),
    );
    await resumeButton.click();
    await driver.wait(async () => {
      const rows = await invoke(driver, 'scheduled_intent_list', {});
      const row = (rows || []).find((r) => r.id === routineIntent.id);
      return row?.status === 'pending';
    }, 15000, 'Resume did not persist to the real scheduled_intents row');
    console.log('[e2e]   Resume ✓ (back to pending in the real row)');

    // Cancel — terminal; the row must leave the active Routines group entirely.
    const cancelButton = await driver.findElement(
      By.xpath(`//li[@data-intent-id="${routineIntent.id}"]//button[contains(., 'Cancel')]`),
    );
    await cancelButton.click();
    await driver.wait(async () => {
      const rows = await invoke(driver, 'scheduled_intent_list', {});
      const row = (rows || []).find((r) => r.id === routineIntent.id);
      return row?.status === 'cancelled';
    }, 15000, 'Cancel did not persist to the real scheduled_intents row');
    const stillInRoutines = await driver.findElements(
      By.css(`[data-testid="atlas-commitments-routines"] [data-intent-id="${routineIntent.id}"]`),
    );
    if (stillInRoutines.length !== 0) {
      throw new Error('a CANCELLED routine is still rendered in the active Routines group');
    }
    console.log('[e2e]   Cancel ✓ (real IPC write; removed from the active Routines group)');

    console.log('\n[e2e] ✅ SMOKE TEST PASSED — native boot → IPC write → SQLite → UI render, five register status vocabularies, multi-project isolation, the generated-document library, both search IPC contracts, the entity-preflight reference columns, the Atlas Commitments UI and Routine creation + Pause/Resume/Cancel verified end-to-end.');
  } catch (err) {
    failed = true;
    console.error('\n[e2e] ❌ SMOKE TEST FAILED:', err?.message || err);
  } finally {
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
    // best-effort: msedgedriver / app may linger; kill stragglers by image name is avoided
    // (could hit the user's real app) — tauri-driver.kill() + driver.quit() handle the tree.
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
