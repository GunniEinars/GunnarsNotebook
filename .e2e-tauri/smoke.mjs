/**
 * Native (WebView2) end-to-end smoke test for Gunnars Notebook.
 *
 * Drives the REAL built app through a W3C WebDriver session:
 *   tauri-driver (dynamic port)  ->  msedgedriver (dynamic port)  ->  gunnars-notebook.exe (WebView2)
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

import { execSync } from 'node:child_process';
import { existsSync, rmSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';

const { By, until } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

// ── Resolve the pieces ────────────────────────────────────────────────────────
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH
  || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_e2e_smoke_${process.pid}.db`);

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

  let session;
  let driver;
  let failed = false;
  try {
    console.log('[e2e] launching the owned driver chain + WebDriver session …');
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DB_PATH: TEMP_DB },
      label: 'smoke',
      mountTimeoutMs: 60000,
    });
    driver = session.driver;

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

    // ── Live Communications Intelligence: the ledger's IPC contracts ─────────
    //
    // The four claims the renderer cannot verify statically:
    //   * identity is (provider, externalId) — a re-ingest returns the SAME row
    //     (`created: false`), which is the exactly-once boundary;
    //   * the row round-trips `provider`/`externalId`/`threadId`/`kind`, so the
    //     association engine's signals are actually readable afterwards;
    //   * `communication_update` persists association state and refuses an
    //     unknown one;
    //   * `atlas_proposal_create` accepts a COMMUNICATION proposal (no Mission)
    //     and reads back `sourceKind`/`sourceCommunicationId`/`evidenceText`.
    // A drift in any of these is silent: `invoke` returns `any`, and the
    // pipeline would simply resolve nothing.
    console.log('[e2e] asserting the communications ledger contracts …');
    const stamp = Date.now();
    const externalId = `e2e-comm-${stamp}`;
    const seeded = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook',
        externalId,
        threadId: `e2e-thread-${stamp}`,
        kind: 'email',
        subject: 'E2E — LCI contract check',
        bodyText: 'A synthetic message used to pin the ledger contract.',
        timestamp: stamp,
        senderName: 'E2E',
        senderEmail: 'e2e@verkis.is',
        participants: [{ name: 'E2E', email: 'e2e@verkis.is' }],
      },
    });
    if (!seeded?.record?.id) throw new Error('communication_upsert returned no record');
    if (seeded.created !== true) throw new Error(`first ingest must create (created=${seeded.created})`);
    if (seeded.record.externalId !== externalId) {
      throw new Error(`externalId round-tripped as ${JSON.stringify(seeded.record.externalId)}`);
    }
    if (seeded.record.threadId !== `e2e-thread-${stamp}`) {
      throw new Error(`threadId round-tripped as ${JSON.stringify(seeded.record.threadId)}`);
    }
    if (seeded.record.associationState !== 'unresolved' || seeded.record.analysisState !== 'pending') {
      throw new Error('a fresh communication must start unresolved/pending');
    }

    const again = await invoke(driver, 'communication_upsert', {
      data: {
        provider: 'outlook',
        externalId,
        kind: 'email',
        subject: 'E2E — LCI contract check',
        bodyText: 'A synthetic message used to pin the ledger contract.',
        timestamp: stamp,
      },
    });
    if (again.record.id !== seeded.record.id || again.created !== false) {
      throw new Error('the same provider identity must NOT create a second communication');
    }
    const ledgerRows = (await invoke(driver, 'communication_list', { limit: 50 })) || [];
    const matches = ledgerRows.filter((r) => r.externalId === externalId);
    if (matches.length !== 1) {
      throw new Error(`exactly-once violated: ${matches.length} rows for one provider identity`);
    }
    console.log(`[e2e]   communication ${seeded.record.id} — one row across two ingests ✓`);

    const associated = await invoke(driver, 'communication_update', {
      id: seeded.record.id,
      data: {
        projectId: project.id,
        associationState: 'trusted',
        associationEvidence: 'E2E contract check',
        associationSource: 'user',
      },
    });
    if (associated.associationState !== 'trusted' || associated.projectId !== project.id) {
      throw new Error('communication_update did not persist the association');
    }
    const refused = await invoke(driver, 'communication_update', {
      id: seeded.record.id,
      data: { associationState: 'probably' },
    }).catch((e) => ({ error: String(e) }));
    if (!refused?.error) {
      throw new Error('an unrecognised association state must be REFUSED, never stored');
    }
    console.log('[e2e]   association persisted, unknown state refused ✓');

    const proposal = await invoke(driver, 'atlas_proposal_create', {
      data: {
        sourceKind: 'communication',
        sourceCommunicationId: seeded.record.id,
        projectId: project.id,
        actionType: 'rfi_answer',
        toolName: 'update_rfi',
        toolArgs: { id: 'e2e-nonexistent', status: 'answered' },
        reason: 'E2E — contract check',
        evidenceText: '"A synthetic message used to pin the ledger contract."',
        targetType: 'rfi',
        targetId: 'e2e-nonexistent',
        dedupeKey: `e2e|${stamp}`,
      },
    });
    if (proposal.sourceKind !== 'communication') {
      throw new Error(`sourceKind round-tripped as ${JSON.stringify(proposal.sourceKind)}`);
    }
    if (proposal.sourceCommunicationId !== seeded.record.id) {
      throw new Error('sourceCommunicationId did not survive the write');
    }
    if (!String(proposal.evidenceText || '').includes('synthetic message')) {
      throw new Error('evidenceText did not survive the write — the card would show nothing');
    }
    const commProposals = (await invoke(driver, 'atlas_proposal_list', { sourceKind: 'communication', limit: 50 })) || [];
    if (!commProposals.some((p) => p.id === proposal.id)) {
      throw new Error('the communication proposal is not reachable through the source-kind filter');
    }
    const expired = await invoke(driver, 'atlas_proposal_expire', { id: proposal.id, reason: 'E2E cleanup' });
    if (expired !== true) throw new Error('atlas_proposal_expire reported no change');
    console.log('[e2e]   communication proposal created, listed by source kind, expired ✓');
    console.log('[e2e] communications ledger contracts ✓');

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
    // in the DOM with the right attributes. Poll for the COMPLETE row rather
    // than merely a non-empty one — `length > 0` is satisfied as soon as the
    // title paints, so the project-name assertion below could read a
    // half-rendered row and go red at random (the same fix the Routine poll
    // below already carries).
    const rowSelector = By.css(`[data-testid="atlas-commitment-row"][data-intent-id="${intent.id}"]`);
    let rowText = '';
    await driver.wait(async () => {
      const els = await driver.findElements(rowSelector);
      if (els.length === 0) return false;
      rowText = await els[0].getText();
      return rowText.includes('E2E — Fylgjast með steypuprófunum') && rowText.includes('E2E Smoke Project');
    }, 20000, 'the seeded scheduled intent did not render (title and project) in Atlas Commitments');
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

    // ── Deliverable Issuance Control (ATLAS_PM_WORKFLOWS.md, workflow #1) ──
    //
    // The first PM workflow built on the frozen Atlas foundation. The engine
    // (Mission evaluation, the 3-day warning window, Activity, proposal,
    // approval, completion) shipped and was certified with Foundation v1; what
    // did not exist was any way for a PM to START it. This drives the real UI:
    // click Monitor → the Mission exists → Commitments shows it → a status change
    // escalates it into the Inbox with a proposal → approve creates exactly ONE
    // task → `delivered` completes it and clears the Inbox. No model is involved
    // on any of these paths.
    console.log('[e2e] Deliverable Issuance Control — monitor → attention → approve → complete …');

    const AF_DUE = Date.now() + 2 * 86_400_000; // inside the canonical 3-day warning window
    const afRow = await invoke(driver, 'deliverable_create', {
      data: {
        projectId: project.id, code: 'AF-102', title: 'Burðarþolshönnun',
        type: 'report', status: 'planned', priority: 'high', plannedDue: AF_DUE,
      },
    });
    if (!afRow?.id) throw new Error('deliverable_create returned no row');

    // The SAME code in a second project. The action must follow the clicked row's
    // canonical id — no name resolution, no active-page ambiguity.
    const projectC = await invoke(driver, 'project_create', {
      data: { name: 'E2E AF-102 Decoy Project', status: 'active' },
    });
    const decoy = await invoke(driver, 'deliverable_create', {
      data: {
        projectId: projectC.id, code: 'AF-102', title: 'Burðarþolshönnun (decoy)',
        type: 'report', status: 'planned', priority: 'high', plannedDue: AF_DUE,
      },
    });
    if (!decoy?.id) throw new Error('decoy deliverable_create failed');

    const readMissions = async (pid) => (await invoke(driver, 'scheduled_intent_list', { projectId: pid })) || [];
    const afMissions = async () =>
      (await readMissions(project.id)).filter(
        (m) => m.missionKind === 'deliverable_issuance' && m.missionTargetId === afRow.id,
      );

    // A transient toast (bottom-right, z-50) can genuinely overlay a control — it
    // intercepted the first run of this scenario. Try the REAL click first (that
    // is the point of a native harness) and fall back to a DOM click, which still
    // runs the real React handler, only when something actually intercepts it.
    const clickWithFallback = async (locator, what) => {
      try {
        await driver.findElement(locator).click();
        return;
      } catch (err) {
        if (!/intercepted|not clickable|other element would receive|stale/i.test(String(err && err.message))) throw err;
        const fresh = await driver.findElement(locator);
        await driver.executeScript('arguments[0].click();', fresh);
        console.log(`[e2e]     (${what}: DOM click — a transient overlay intercepted the real click)`);
      }
    };

    /** Close any visible toasts — exactly what a user does before clicking a control behind one. */
    const dismissToasts = async () => {
      for (let i = 0; i < 6; i++) {
        // Bottom-LEFT: the toast viewport moved off the register action column, and
        // the bottom-right corner now belongs to the AI audit panel.
        const closers = await driver.findElements(By.css('[data-testid="toast"] button'));
        if (closers.length === 0) return;
        await driver.executeScript('arguments[0].click();', closers[0]).catch(() => {});
      }
    };
    const visibleToasts = async () => (await driver.findElements(By.css('[data-testid="toast"]'))).length;

    // Open the project's Deliverables tab (the existing ?tab= deep link).
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=deliverables';`);
    const afRowSel = By.css(`[data-testid="deliverable-row"][data-deliverable-id="${afRow.id}"]`);
    await driver.wait(until.elementLocated(afRowSel), 20000, 'the deliverable row did not render');

    // Click "Monitor issuance".
    await clickWithFallback(
      By.css(`[data-testid="deliverable-row"][data-deliverable-id="${afRow.id}"] [data-testid="deliverable-monitor"]`),
      'Monitor',
    );

    // The register shows Atlas as responsible — in its OWN cell, never as the
    // deliverable's status.
    // P1-03 — this smoke run keeps proactive monitoring OFF (the fail-closed
    // default), so the row is SAVED, not "monitoring". The badge must say so;
    // accepting either state keeps this assertion true when a future run enables
    // the loop, while still failing if no badge appears at all.
    await driver.wait(async () => {
      const els = await driver.findElements(
        By.css(`[data-testid="deliverable-row"][data-deliverable-id="${afRow.id}"] [data-testid="deliverable-atlas"]`),
      );
      const state = els.length > 0 ? await els[0].getAttribute('data-atlas-state') : '';
      return state === 'saved' || state === 'monitoring';
    }, 20000, 'the Atlas responsibility badge did not appear on the deliverable row');

    let mission = (await afMissions())[0];
    if (!mission) throw new Error('clicking Monitor created no Mission');
    if (mission.missionTargetType !== 'deliverable') throw new Error(`wrong Mission target type: ${mission.missionTargetType}`);
    if (mission.projectId !== project.id) throw new Error('the Mission was created in the wrong project');
    if (mission.missionDeadlineAt !== null) {
      throw new Error('the Mission froze a deadline — it must derive plannedDue so re-dating is followed automatically');
    }
    if ((await readMissions(projectC.id)).some((m) => m.missionTargetId === afRow.id)) {
      throw new Error('the Mission was attached to the wrong project');
    }
    console.log('[e2e]   Monitor ✓ (Mission created for the clicked row; canonical id; no frozen deadline)');

    // Duplicate prevention: remount the register and assert the row no longer
    // offers a second door, with exactly one live Mission on the row.
    await driver.executeScript("window.location.hash = '#/projects';");
    await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=deliverables';`);
    await driver.wait(until.elementLocated(afRowSel), 20000, 'the deliverable row did not render after remount');
    if ((await driver.findElements(By.css(`[data-testid="deliverable-row"][data-deliverable-id="${afRow.id}"] [data-testid="deliverable-monitor"]`))).length !== 0) {
      throw new Error('a monitored deliverable still offers "Monitor issuance" — a duplicate responsibility is one click away');
    }
    const liveMissions = (await afMissions()).filter((m) => m.status === 'pending');
    if (liveMissions.length !== 1) {
      throw new Error(`expected exactly ONE live Mission for the deliverable, found ${liveMissions.length}`);
    }
    console.log('[e2e]   duplicate prevention ✓ (badge replaces the button; exactly one live Mission)');

    // The dashboard's Atlas panel is collapsed by default and lives on `#/` only,
    // so every Inbox/Commitments assertion re-opens it explicitly.
    const openDashboardPanel = async () => {
      await driver.executeScript("window.location.hash = '#/';");
      const header = await driver.wait(
        until.elementLocated(By.xpath("//h3[contains(text(),'Autonomous Agent')]/ancestor::div[@role='button'][1]")),
        20000,
        'Autonomous Agent panel header not found',
      );
      if ((await driver.findElements(By.css('[data-testid="atlas-commitments-section"]'))).length === 0) {
        await header.click();
        await driver.wait(
          until.elementLocated(By.css('[data-testid="atlas-commitments-section"]')),
          10000,
          'the Autonomous Agent panel did not expand',
        );
      }
    };

    // Commitments shows the responsibility, its outcome state, and the date it
    // works to (derived from plannedDue, never `fireAt`).
    await openDashboardPanel();
    const commitSel = By.css(`[data-testid="atlas-commitment-row"][data-intent-id="${mission.id}"]`);
    let commitText = '';
    await driver.wait(async () => {
      const els = await driver.findElements(commitSel);
      if (els.length === 0) return false;
      commitText = await els[0].getText();
      // Wait for the settled row, not the first frame of the panel's expand
      // animation — the date line is exposed after the label line.
      return commitText.includes('AF-102') && /monitoring/i.test(commitText) && /due/i.test(commitText);
    }, 20000, 'the Mission did not render in Atlas Commitments').catch(() => {});
    if (!commitText.includes('AF-102')) throw new Error(`commitment row missing the deliverable: ${JSON.stringify(commitText)}`);
    if (!/monitoring/i.test(commitText)) throw new Error(`commitment row missing the outcome state: ${JSON.stringify(commitText)}`);
    if (!/due/i.test(commitText)) throw new Error(`commitment row missing the date it works to: ${JSON.stringify(commitText)}`);
    console.log('[e2e]   Commitments ✓ (deliverable label, Monitoring, due date)');

    // Escalate through the NORMAL activation path: the register's status write
    // emits `deliverable.status_changed`, which wakes this Mission. No test hook,
    // no wait for a timed sweep.
    const changeDeliverableStatus = async (value) => {
      await driver.executeScript(`window.location.hash = '#/projects/${project.id}?tab=deliverables';`);
      const editSel = By.css(`[data-testid="deliverable-row"][data-deliverable-id="${afRow.id}"] [data-testid="deliverable-edit"]`);
      await driver.wait(until.elementLocated(editSel), 20000, 'the deliverable Edit button did not render');
      await dismissToasts();
      await clickWithFallback(editSel, 'Edit');
      const selectEl = await driver.wait(
        until.elementLocated(By.css('[data-testid="deliverable-status-select"]')),
        10000,
        'the deliverable edit dialog did not open',
      );
      await new seleniumPkg.Select(selectEl).selectByValue(value);
      await clickWithFallback(By.css('[data-testid="deliverable-save"]'), 'Save');
      await driver.wait(async () => (await driver.findElements(By.css('[data-testid="deliverable-status-select"]'))).length === 0, 10000, 'the edit dialog did not close');
    };

    const setProactive = async (enabled) => {
      await driver.executeScript("window.location.hash = '#/';");
      const sw = await driver.wait(
        until.elementLocated(By.css('[data-proactive-status] button[role="switch"]')),
        20000,
        'the Dashboard proactive switch did not render',
      );
      const checked = (await sw.getAttribute('aria-checked')) === 'true';
      if (checked !== enabled) await sw.click();
      await driver.wait(async () => {
        const status = await driver.executeScript(
          "const r=document.querySelector('[data-proactive-status]'); return r && r.getAttribute('data-proactive-status');",
        );
        return status === (enabled ? 'running' : 'disabled');
      }, 20000, `proactive monitoring did not become ${enabled ? 'running' : 'disabled'}`);
    };

    const waitForMissionStatus = async (expected) => {
      await driver.wait(async () => {
        const row = (await afMissions()).find((m) => m.id === mission.id);
        return row?.missionStatus === expected;
      }, 30000, `the Mission never reached "${expected}"`);
    };

    // Mission evaluation is part of the OPT-IN proactive loop. v3.79.33 made
    // that permission fail-closed, so the harness enables it through the real
    // Dashboard switch for the escalation window only.
    await setProactive(true);
    await changeDeliverableStatus('internal_review');
    await waitForMissionStatus('needs_attention');
    await setProactive(false);

    // The Inbox is a query over the Activity ledger; the sentence must name how
    // close the date is and the deliverable's REAL state, and carry a proposal.
    await openDashboardPanel();
    const attentionSel = By.css(`[data-testid="atlas-activity-row"][data-event-type="mission.needs_attention"][data-project-id="${project.id}"]`);
    let attentionText = '';
    await driver.wait(async () => {
      const els = await driver.findElements(attentionSel);
      if (els.length === 0) return false;
      attentionText = await els[0].getText();
      return attentionText.length > 0;
    }, 20000, 'the deliverable never appeared in the Inbox');
    if (!/due (in|tomorrow|today)|passed/i.test(attentionText)) {
      throw new Error(`the Inbox sentence does not say how close the date is: ${JSON.stringify(attentionText)}`);
    }
    if (!/internal review/i.test(attentionText)) {
      throw new Error(`the Inbox sentence does not name the deliverable's real state: ${JSON.stringify(attentionText)}`);
    }
    if ((await driver.findElements(By.css('[data-testid="atlas-proposal"]'))).length === 0) {
      throw new Error('no action proposal was offered with the attention item');
    }
    console.log('[e2e]   Inbox attention ✓ (dated, status-aware, proposal attached)');

    // Approve → exactly ONE task, through the canonical executor.
    const tasksBefore = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    /**
     * The Atlas panel's OWN expansion state, located through its header rather than
     * a bare `[aria-expanded]` — the document has other collapsibles, and reading
     * the first one measured the wrong control.
     */
    const panelState = async () => {
      const headers = await driver.findElements(
        By.xpath("//h3[contains(text(),'Autonomous Agent')]/ancestor::div[@role='button'][1]"),
      );
      const section = (await driver.findElements(By.css('[data-testid="atlas-activity-section"]'))).length > 0;
      return { expanded: headers.length ? await headers[0].getAttribute('aria-expanded') : null, section };
    };
    // The panel is open where the PM left it: this is the state that used to be
    // destroyed by the approval's own data refresh (§2/§19).
    const panelBeforeApprove = await panelState();
    if (panelBeforeApprove.expanded !== 'true' || !panelBeforeApprove.section) {
      throw new Error(`the panel was not expanded before approving: ${JSON.stringify(panelBeforeApprove)}`);
    }
    await clickWithFallback(By.css('[data-testid="atlas-proposal-approve"]'), 'Approve');
    await driver.wait(async () => {
      const rows = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
      return rows.length === tasksBefore.length + 1;
    }, 20000, 'approving the proposal did not create exactly one task');
    const tasksAfter = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
    const followUps = tasksAfter.filter((t) => String(t.title || '').includes('Follow up'));
    if (followUps.length !== 1) throw new Error(`expected exactly ONE follow-up task, found ${followUps.length}`);

    // A created task is NOT the outcome — the Mission is still responsible.
    await waitForMissionStatus('needs_attention');
    // §19 — the panel must STILL be expanded after the approval's real data
    // refresh. This is the assertion that fails against the old behaviour: the
    // dashboard rendered a full-page spinner on DATA_CHANGED, which remounted the
    // panel and reset its expansion state.
    const panelAfterApprove = await panelState();
    if (panelAfterApprove.expanded !== 'true' || !panelAfterApprove.section) {
      throw new Error(`the Atlas panel collapsed after approving: ${JSON.stringify(panelAfterApprove)} — the user lost their place`);
    }
    await driver.wait(
      async () => (await driver.findElements(attentionSel)).length > 0,
      10000,
      'the Mission left the Inbox after a follow-up task was created — task created is not problem solved',
    );
    console.log('[e2e]   approval ✓ (exactly one follow-up task; panel still expanded; Mission still needs attention)');

    // The deliverable's own status is the completion authority.
    await setProactive(true);
    await changeDeliverableStatus('delivered');
    await waitForMissionStatus('completed');
    await setProactive(false);
    await driver.wait(async () => {
      const rows = (await invoke(driver, 'atlas_activity_list', { projectId: project.id, includeResolved: true, limit: 60 })) || [];
      const attention = rows.find((r) => r.eventType === 'mission.needs_attention' && r.sourceId === mission.id);
      return !!attention && attention.resolvedAt !== null;
    }, 20000, 'the Inbox attention item was not resolved when the deliverable was delivered');
    const activity = (await invoke(driver, 'atlas_activity_list', { projectId: project.id, includeResolved: true, limit: 60 })) || [];
    if (!activity.some((r) => r.eventType === 'mission.completed' && r.sourceId === mission.id)) {
      throw new Error('completion was not recorded in Activity');
    }
    if (!activity.some((r) => r.eventType === 'mission.action_applied')) {
      throw new Error('the applied approval was not retained in Activity history');
    }
    console.log('[e2e]   completion ✓ (delivered → Mission completed; Inbox cleared; history retained)');

    // ── Project Pulse (ATLAS_PM_WORKFLOWS.md, workflow #3) ──
    //
    // A READ-ONLY cross-register review. This harness has no model seam at all,
    // so this is the honest offline/local case: the deterministic snapshot and
    // the application's own summary — no provider call is even attempted.
    console.log('[e2e] Project Pulse — read-only cross-register review …');

    const PULSE_NOW = Date.now();
    const PDAY = 86_400_000;
    const pulseProject = await invoke(driver, 'project_create', { data: { name: 'E2E Pulse Project', status: 'active' } });
    const pulseDecoy = await invoke(driver, 'project_create', { data: { name: 'E2E Pulse Decoy', status: 'active' } });

    const pulseTask = await invoke(driver, 'task_create', {
      data: { projectId: pulseProject.id, title: 'E2E-PULSE — Steypuvinna', status: 'todo', dueDate: PULSE_NOW - 2 * PDAY },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: pulseProject.id, title: 'E2E-PULSE — Frágangur', status: 'todo', dueDate: PULSE_NOW + 2 * PDAY },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: pulseProject.id, title: 'E2E-PULSE — Úttekt', status: 'done', dueDate: PULSE_NOW - 6 * PDAY, completedAt: PULSE_NOW - PDAY },
    });
    const pulseRfi = await invoke(driver, 'rfi_create', {
      data: { projectId: pulseProject.id, rfiNo: 'RFI-021', subject: 'E2E-PULSE — Foundation detail', status: 'submitted', responseDue: PULSE_NOW + PDAY },
    });
    const pulseRfiFar = await invoke(driver, 'rfi_create', {
      data: { projectId: pulseProject.id, rfiNo: 'RFI-022', subject: 'E2E-PULSE — Far-off question', status: 'under_review', responseDue: PULSE_NOW + 30 * PDAY },
    });
    const pulseDeliverable = await invoke(driver, 'deliverable_create', {
      data: { projectId: pulseProject.id, code: 'AF-901', title: 'E2E-PULSE — Hönnun', type: 'report', status: 'internal_review', plannedDue: PULSE_NOW + 2 * PDAY },
    });
    await invoke(driver, 'deliverable_create', {
      data: { projectId: pulseProject.id, code: 'AF-902', title: 'E2E-PULSE — Útboð', type: 'report', status: 'delivered', plannedDue: PULSE_NOW - 4 * PDAY, actualCompletedAt: PULSE_NOW - PDAY },
    });
    await invoke(driver, 'risk_create', {
      data: { projectId: pulseProject.id, title: 'E2E-PULSE — Veður', status: 'open', likelihood: 4, impact: 4 },
    });
    // An escalated Mission on the due RFI, plus its unresolved attention row.
    await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: pulseProject.id, kind: 'reminder', title: 'RFI-021 — E2E-PULSE — Foundation detail',
        detail: 'Monitoring the response until it is resolved.', fireAt: PULSE_NOW,
        conditionType: 'always', action: 'notify', actionPayload: '{}',
        commitmentKind: 'mission', triggerKind: 'mission', missionKind: 'rfi_resolution',
        missionStatus: 'needs_attention', missionObjective: 'Resolve RFI-021',
        missionTargetType: 'rfi', missionTargetId: pulseRfi.id, missionDeadlineAt: null, missionMonitorImpact: true,
      },
    });
    await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: pulseProject.id, kind: 'reminder', title: 'RFI-022 — E2E-PULSE — Far-off question',
        detail: 'Monitoring the response until it is resolved.', fireAt: PULSE_NOW,
        conditionType: 'always', action: 'notify', actionPayload: '{}',
        commitmentKind: 'mission', triggerKind: 'mission', missionKind: 'rfi_resolution',
        missionStatus: 'active', missionObjective: 'Resolve RFI-022',
        missionTargetType: 'rfi', missionTargetId: pulseRfiFar.id, missionDeadlineAt: null, missionMonitorImpact: true,
      },
    });
    await invoke(driver, 'atlas_activity_create', {
      data: {
        projectId: pulseProject.id, category: 'mission', eventType: 'mission.needs_attention', severity: 'attention',
        requiresAttention: true, title: 'RFI-021 needs your attention',
        summary: 'RFI-021 — E2E-PULSE — Foundation detail is still Submitted. The response deadline is tomorrow.',
        sourceType: 'mission', sourceId: 'seed', entityType: 'rfi', entityId: pulseRfi.id,
        occurrenceId: 'seed-1', correlationId: '', dedupeKey: 'pulse-seed|1|1', metadata: '{}', deliveryState: '',
      },
    });
    // The decoy holds the same titles and codes, in a different project.
    await invoke(driver, 'task_create', {
      data: { projectId: pulseDecoy.id, title: 'E2E-PULSE — Steypuvinna', status: 'todo', dueDate: PULSE_NOW - 10 * PDAY },
    });
    await invoke(driver, 'rfi_create', {
      data: { projectId: pulseDecoy.id, rfiNo: 'RFI-021', subject: 'E2E-PULSE — Foundation detail', status: 'submitted', responseDue: PULSE_NOW - 5 * PDAY },
    });
    await invoke(driver, 'deliverable_create', {
      data: { projectId: pulseDecoy.id, code: 'AF-901', title: 'E2E-PULSE — Hönnun', type: 'report', status: 'internal_review', plannedDue: PULSE_NOW - 7 * PDAY },
    });

    const pulseSignature = async () => {
      const [tasks, rfis, deliverables, risks] = await Promise.all([
        invoke(driver, 'task_list', { projectId: pulseProject.id }).catch(() => []),
        invoke(driver, 'rfi_list', { projectId: pulseProject.id }).catch(() => []),
        invoke(driver, 'deliverable_list', { projectId: pulseProject.id }).catch(() => []),
        invoke(driver, 'risk_list', { projectId: pulseProject.id }).catch(() => []),
      ]);
      return [...(tasks || []), ...(rfis || []), ...(deliverables || []), ...(risks || [])]
        .map((r) => `${r.id}:${r.updatedAt}:${r.status}`)
        .sort()
        .join('|');
    };

    await driver.executeScript(`window.location.hash = '#/projects/${pulseProject.id}?tab=brief';`);
    await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-card"]')), 20000, 'the Project Pulse card did not render');

    const pulseBefore = await pulseSignature();
    await clickWithFallback(By.css('[data-testid="project-pulse-run"]'), 'Run Pulse');
    await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-result"]')), 30000, 'the Pulse produced no result');

    const pulseText = await driver.findElement(By.css('[data-testid="project-pulse-result"]')).getText();
    if (!/E2E-PULSE/.test(pulseText)) throw new Error(`the review does not name the project's own work: ${JSON.stringify(pulseText.slice(0, 120))}`);
    if (/\b[0-9a-f]{8}-[0-9a-f]{4}/i.test(pulseText)) throw new Error('a raw UUID reached the review');
    if (pulseText.includes('10 days') || pulseText.includes('7 days')) throw new Error('the decoy project contributed a fact to the review');
    if ((await driver.findElements(By.css('[data-testid="project-pulse-priorities"]'))).length === 0) throw new Error('no Top priorities section');
    if ((await driver.findElements(By.css('[data-testid="project-pulse-counts"]'))).length === 0) throw new Error('no deterministic register summary');
    console.log('[e2e]   Pulse ✓ (this project only; priorities + register summary rendered; no raw ids)');

    if ((await pulseSignature()) !== pulseBefore) throw new Error('running a Pulse wrote to a register — the review must be read-only');
    console.log('[e2e]   read-only ✓ (no task, RFI, deliverable or risk row was touched)');

    // The deterministic summary IS the degraded path: with no cloud synthesis
    // available this is what the PM sees, and it is never an empty page. Asserted
    // BEFORE the open-record step, which navigates away and unmounts this card.
    if ((await driver.findElements(By.css('[data-testid="project-pulse-deterministic"]'))).length === 0) {
      throw new Error('the offline review did not disclose that a written review was unavailable');
    }
    console.log('[e2e]   offline ✓ (deterministic summary disclosed, never an empty page, no provider call attempted)');

    const pulseOpen = await driver.findElements(By.css('[data-testid="project-pulse-priorities"] button'));
    if (pulseOpen.length === 0) throw new Error('no open action on the review items');
    await clickWithFallback(By.css('[data-testid="project-pulse-priorities"] button'), 'Open record');
    const pulseHash = await driver.executeScript('return window.location.hash;');
    if (!/tab=(tasks|rfi|deliverables|risks|events)/.test(pulseHash)) throw new Error(`the open action did not use an existing route: ${pulseHash}`);
    console.log('[e2e]   open record ✓ (reuses the project tab routes)');

    // ── Atlas Project Onboarding (ATLAS_PM_WORKFLOWS.md, workflow #4) ──
    //
    // "What should Atlas monitor?" — a deterministic gathering of the project's
    // own eligible rows, a human selection, and then the SAME creation functions
    // the row-level Monitor buttons use. No model is involved anywhere, which is
    // why this harness (no model seam at all) is the right place for it.
    console.log('[e2e] Atlas Project Onboarding — candidates, selection, hand-over …');

    const ONB_NOW = Date.now();
    const ODAY = 86_400_000;
    const onbProject = await invoke(driver, 'project_create', { data: { name: 'E2E Onboarding Project', status: 'active' } });
    const onbDecoy = await invoke(driver, 'project_create', { data: { name: 'E2E Onboarding Decoy', status: 'active' } });

    // Deliverables: overdue, due soon, far-off, terminal.
    const onbDelOverdue = await invoke(driver, 'deliverable_create', {
      data: { projectId: onbProject.id, code: 'AF-301', title: 'E2E-ONB — Burðarþolshönnun', type: 'report', status: 'internal_review', plannedDue: ONB_NOW - 2 * ODAY },
    });
    const onbDelSoon = await invoke(driver, 'deliverable_create', {
      data: { projectId: onbProject.id, code: 'AF-302', title: 'E2E-ONB — Lagnateikningar', type: 'report', status: 'in_progress', plannedDue: ONB_NOW + 3 * ODAY },
    });
    const onbDelFar = await invoke(driver, 'deliverable_create', {
      data: { projectId: onbProject.id, code: 'AF-303', title: 'E2E-ONB — Útboðsgögn', type: 'report', status: 'planned', plannedDue: ONB_NOW + 40 * ODAY },
    });
    await invoke(driver, 'deliverable_create', {
      data: { projectId: onbProject.id, code: 'AF-304', title: 'E2E-ONB — Gefin út', type: 'report', status: 'delivered', plannedDue: ONB_NOW - 20 * ODAY, actualCompletedAt: ONB_NOW - 2 * ODAY },
    });

    // RFIs: overdue, due soon, ordinary unresolved, terminal.
    const onbRfiOverdue = await invoke(driver, 'rfi_create', {
      data: { projectId: onbProject.id, rfiNo: 'RFI-301', subject: 'E2E-ONB — Foundation detail', status: 'under_review', responseDue: ONB_NOW - 3 * ODAY },
    });
    const onbRfiSoon = await invoke(driver, 'rfi_create', {
      data: { projectId: onbProject.id, rfiNo: 'RFI-302', subject: 'E2E-ONB — Door specification', status: 'submitted', responseDue: ONB_NOW + 2 * ODAY },
    });
    const onbRfiOpen = await invoke(driver, 'rfi_create', {
      data: { projectId: onbProject.id, rfiNo: 'RFI-303', subject: 'E2E-ONB — Far-off question', status: 'under_review', responseDue: null },
    });
    await invoke(driver, 'rfi_create', {
      data: { projectId: onbProject.id, rfiNo: 'RFI-304', subject: 'E2E-ONB — Already answered', status: 'answered', responseDue: ONB_NOW - 5 * ODAY },
    });

    // Decoys: identical codes and numbers, in a DIFFERENT project. Their ids must
    // never appear on Project A's setup card.
    const onbDecoyDel = await invoke(driver, 'deliverable_create', {
      data: { projectId: onbDecoy.id, code: 'AF-301', title: 'E2E-ONB — Burðarþolshönnun', type: 'report', status: 'internal_review', plannedDue: ONB_NOW - 30 * ODAY },
    });
    const onbDecoyRfi = await invoke(driver, 'rfi_create', {
      data: { projectId: onbDecoy.id, rfiNo: 'RFI-301', subject: 'E2E-ONB — Foundation detail', status: 'under_review', responseDue: ONB_NOW - 30 * ODAY },
    });
    const decoyIds = [onbDecoyDel.id, onbDecoyRfi.id];

    const onboardingMissions = async () =>
      ((await invoke(driver, 'scheduled_intent_list', { projectId: onbProject.id })) || []).filter((m) => m.commitmentKind === 'mission');

    await driver.executeScript(`window.location.hash = '#/projects/${onbProject.id}?tab=brief';`);
    await driver.wait(until.elementLocated(By.css('[data-testid="atlas-monitoring-setup"]')), 20000, 'the Set up Atlas card did not render');

    const candidateIds = async () =>
      (await driver.findElements(By.css('[data-testid="setup-candidate"]'))).reduce(async (accP, el) => {
        const acc = await accP;
        acc.push({ id: await el.getAttribute('data-entity-id'), monitored: await el.getAttribute('data-monitored') });
        return acc;
      }, Promise.resolve([]));
    // Six eligible rows: three deliverables and three RFIs. AF-304 and RFI-304 are
    // terminal and must never be offered.
    await driver.wait(async () => (await candidateIds()).length >= 6, 20000, 'the setup card listed fewer candidates than the project has open rows');

    const onbListed = await candidateIds();
    const listedIds = onbListed.map((c) => c.id);
    for (const [name, row] of [['deliverable', onbDelOverdue], ['deliverable', onbDelSoon], ['deliverable', onbDelFar], ['rfi', onbRfiOverdue], ['rfi', onbRfiSoon], ['rfi', onbRfiOpen]]) {
      if (!listedIds.includes(row.id)) throw new Error(`the ${name} ${row.code || row.rfiNo} was not offered as a candidate`);
    }
    if (decoyIds.some((id) => listedIds.includes(id))) {
      throw new Error('a decoy project row was offered — identical codes must not leak across projects');
    }
    // Terminal rows are structurally absent — not merely unchecked.
    const allText = await driver.findElement(By.css('[data-testid="atlas-monitoring-setup"]')).getText();
    if (/AF-304/.test(allText)) throw new Error('a delivered deliverable was offered for monitoring');
    if (/RFI-304/.test(allText)) throw new Error('an answered RFI was offered for monitoring');
    if ((await onboardingMissions()).length !== 0) throw new Error('opening the setup card created a Mission — it must be read-only');
    console.log('[e2e]   candidates ✓ (this project only; terminal rows excluded; nothing created by looking)');

    // Ordering: the overdue rows come before the due-soon ones.
    const recommendedIds = await driver.findElements(By.css('[data-testid="setup-recommended"] [data-testid="setup-candidate"]'));
    const recommendedOrder = [];
    for (const el of recommendedIds) recommendedOrder.push(await el.getAttribute('data-entity-id'));
    if (recommendedOrder.indexOf(onbDelOverdue.id) > recommendedOrder.indexOf(onbDelSoon.id)) {
      throw new Error(`overdue work was not ordered before due-soon work (${recommendedOrder.join(', ')})`);
    }
    if (!/passed 2 days ago/i.test(allText)) throw new Error('the overdue candidate does not state its reason as a fact');
    console.log('[e2e]   ordering + reasons ✓ (overdue first; the reason is a fact, not a score)');

    // Select everything recommended — scoped to the rows actually shown.
    await clickWithFallback(By.css('[data-testid="setup-select-recommended"]'), 'Select recommended');
    const checkedCount = async () =>
      (await driver.findElements(By.css('[data-testid="setup-candidate-checkbox"]:checked'))).length;
    await driver.wait(async () => (await checkedCount()) > 0, 5000, 'selecting the recommended rows ticked nothing');
    const selectedCount = await checkedCount();
    if ((await onboardingMissions()).length !== 0) throw new Error('ticking checkboxes created a Mission');
    console.log(`[e2e]   selection ✓ (${selectedCount} ticked; still zero Missions)`);

    await dismissToasts();
    await clickWithFallback(By.css('[data-testid="atlas-monitoring-apply"]'), 'Monitor selected');
    await driver.wait(async () => (await onboardingMissions()).length === selectedCount, 25000,
      'the number of Missions does not match the number of selected candidates');

    const createdMissions = await onboardingMissions();
    const createdTargets = createdMissions.map((m) => m.missionTargetId).sort();
    // "Select recommended" is scoped to the recommended group: the four rows that
    // are overdue or due inside the window. The two far-off rows live under
    // "Other items" and must NOT have been swept in.
    const expectedTargets = [onbDelOverdue.id, onbDelSoon.id, onbRfiOverdue.id, onbRfiSoon.id].sort();
    if (JSON.stringify(createdTargets) !== JSON.stringify(expectedTargets)) {
      throw new Error(`Missions were created for unexpected targets: ${createdTargets.join(', ')}`);
    }
    if (createdTargets.includes(onbDelFar.id) || createdTargets.includes(onbRfiOpen.id)) {
      throw new Error('a row from the OTHER group was monitored — Select all must stay scoped to what is shown');
    }
    if (createdMissions.some((m) => m.projectId !== onbProject.id)) throw new Error('a Mission was created in the wrong project');
    if (createdMissions.some((m) => m.missionDeadlineAt !== null)) throw new Error('a Mission froze a deadline');
    if ((await invoke(driver, 'scheduled_intent_list', { projectId: onbDecoy.id })) || [].length) {
      const decoyMissions = ((await invoke(driver, 'scheduled_intent_list', { projectId: onbDecoy.id })) || []).filter((m) => m.commitmentKind === 'mission');
      if (decoyMissions.length > 0) throw new Error('the decoy project received a Mission');
    }
    console.log(`[e2e]   hand-over ✓ (${createdMissions.length} canonical Missions, correct project, no frozen deadlines, decoy untouched)`);

    // The card refreshes itself and now teaches what Atlas owns.
    await driver.wait(async () => (await candidateIds()).some((c) => c.monitored === 'true'), 20000,
      'the applied rows were not shown as Already monitoring after the hand-over');
    const afterText = await driver.findElement(By.css('[data-testid="atlas-monitoring-setup"]')).getText();
    if (!/Already monitoring/i.test(afterText)) throw new Error('the applied rows are not marked as already monitored');
    const monitoredCheckboxes = await driver.findElements(By.css('[data-testid="setup-already"] [data-testid="setup-candidate-checkbox"]'));
    if (monitoredCheckboxes.length > 0) throw new Error('an already-monitored row still offers a checkbox — a duplicate is one click away');
    const cardAfterText = await driver.findElement(By.css('[data-testid="atlas-monitoring-setup"]')).getText();
    if ((await driver.findElements(By.css('[data-testid="atlas-monitoring-outcome"]'))).length === 0) {
      throw new Error(`no truthful per-item outcome was reported. Card text: ${JSON.stringify(cardAfterText.replace(/\s+/g, ' ').slice(0, 240))}`);
    }
    console.log('[e2e]   already monitoring ✓ (no checkbox on owned rows; truthful outcome shown)');

    // §17 steps 16–17 — navigate away and back: durable state must survive and the
    // ephemeral state must degrade SENSIBLY rather than lie.
    await driver.executeScript(`window.location.hash = '#/projects/${onbProject.id}?tab=deliverables';`);
    await driver.wait(until.elementLocated(By.css(`[data-testid="deliverable-row"][data-deliverable-id="${onbDelOverdue.id}"]`)), 20000, 'the deliverables register did not render');
    await driver.executeScript(`window.location.hash = '#/projects/${onbProject.id}?tab=brief';`);
    await driver.wait(until.elementLocated(By.css('[data-testid="atlas-monitoring-setup"]')), 20000, 'the setup card did not re-render after navigating back');
    const afterReturn = await candidateIds();
    if (!afterReturn.some((c) => c.id === onbDelOverdue.id && c.monitored === 'true')) {
      throw new Error('the durable monitoring state did not survive navigating away and back');
    }
    if ((await driver.findElements(By.css('[data-testid="atlas-monitoring-outcome"]'))).length !== 0) {
      throw new Error('a one-shot confirmation was still shown after leaving and returning — it should be cleared, not stale');
    }
    console.log('[e2e]   navigate away/back ✓ (monitoring persisted; the one-shot confirmation correctly cleared)');

    // A row that gained a Mission between listing and applying is SKIPPED.
    const raceDeliverable = await invoke(driver, 'deliverable_create', {
      data: { projectId: onbProject.id, code: 'AF-305', title: 'E2E-ONB — Race candidate', type: 'report', status: 'planned', plannedDue: ONB_NOW + ODAY },
    });
    // The fixture wrote through the raw IPC channel, which emits no data-change
    // event (the register UI is what dispatches one), so remount the card.
    await driver.executeScript("window.location.hash = '#/projects';");
    await driver.executeScript(`window.location.hash = '#/projects/${onbProject.id}?tab=brief';`);
    await driver.wait(until.elementLocated(By.css('[data-testid="atlas-monitoring-setup"]')), 20000, 'the setup card did not re-render');
    await driver.wait(async () => (await candidateIds()).some((c) => c.id === raceDeliverable.id), 20000, 'the race candidate never appeared');
    await invoke(driver, 'scheduled_intent_create', {
      data: {
        projectId: onbProject.id, kind: 'reminder', title: 'E2E-ONB — Race candidate',
        detail: 'Monitoring issuance until it is issued.', fireAt: Date.now(), conditionType: 'always',
        action: 'notify', actionPayload: '{}', commitmentKind: 'mission', triggerKind: 'mission',
        missionKind: 'deliverable_issuance', missionStatus: 'active', missionObjective: 'Issue E2E-ONB — Race candidate',
        missionTargetType: 'deliverable', missionTargetId: raceDeliverable.id, missionDeadlineAt: null, missionMonitorImpact: false,
      },
    });
    await clickWithFallback(
      By.css(`[data-testid="setup-candidate"][data-entity-id="${raceDeliverable.id}"] [data-testid="setup-candidate-checkbox"]`),
      'Race candidate',
    );
    await dismissToasts();
    await clickWithFallback(By.css('[data-testid="atlas-monitoring-apply"]'), 'Monitor selected (race)');
    await sleep(2500);
    const raceMissions = (await onboardingMissions()).filter((m) => m.missionTargetId === raceDeliverable.id);
    if (raceMissions.length !== 1) throw new Error(`the duplicate race produced ${raceMissions.length} Missions for one deliverable`);
    console.log('[e2e]   duplicate race ✓ (one live Mission; the write-time check refused the duplicate)');

    // An empty project says so, and offers no button.
    const emptyProject = await invoke(driver, 'project_create', { data: { name: 'E2E Onboarding Empty', status: 'active' } });
    await driver.executeScript(`window.location.hash = '#/projects/${emptyProject.id}?tab=brief';`);
    await driver.wait(until.elementLocated(By.css('[data-testid="atlas-monitoring-empty"]')), 20000, 'an empty project did not show a positive empty state');
    if ((await driver.findElements(By.css('[data-testid="atlas-monitoring-apply"]'))).length !== 0) {
      throw new Error('an empty project still offered a Monitor selected button');
    }
    if (((await invoke(driver, 'scheduled_intent_list', { projectId: emptyProject.id })) || []).length !== 0) {
      throw new Error('an empty project gained a Mission');
    }
    console.log('[e2e]   empty project ✓ (positive empty state, no button, nothing created)');

    // ── Toast vs action column ────────────────────────────────────────────
    // The register's row actions sit in the right-hand column — exactly where the
    // toast viewport used to be. A save fires a success toast; the very next click
    // is a REAL WebDriver click on the row action, with no DOM fallback, while that
    // toast is on screen.
    await driver.executeScript(`window.location.hash = '#/projects/${onbProject.id}?tab=deliverables';`);
    const onbRowSel = By.css(`[data-testid="deliverable-row"][data-deliverable-id="${onbDelOverdue.id}"]`);
    await driver.wait(until.elementLocated(onbRowSel), 20000, 'the deliverables register did not render');
    await driver.findElement(By.css(`[data-testid="deliverable-row"][data-deliverable-id="${onbDelOverdue.id}"] [data-testid="deliverable-edit"]`)).click();
    await driver.wait(until.elementLocated(By.css('[data-testid="deliverable-save"]')), 10000, 'the edit dialog did not open');
    await driver.findElement(By.css('[data-testid="deliverable-save"]')).click();
    await driver.wait(async () => (await visibleToasts()) > 0, 10000, 'saving produced no toast — this check would prove nothing');
    const toastBeforeClick = await visibleToasts();
    // The real click, no fallback: it must land on the row action under the toast.
    await driver.findElement(By.css(`[data-testid="deliverable-row"][data-deliverable-id="${onbDelOverdue.id}"] [data-testid="deliverable-edit"]`)).click();
    await driver.wait(until.elementLocated(By.css('[data-testid="deliverable-status-select"]')), 10000,
      'a real click on the row action was intercepted while a toast was visible');
    console.log(`[e2e]   toast/action ✓ (${toastBeforeClick} toast(s) visible; a REAL click on the register action column landed)`);
    await driver.executeScript("const d = document.querySelector('[data-testid=\"deliverable-status-select\"]'); if (d) { const dlg = d.closest('[role=\"dialog\"]'); const btns = dlg ? [...dlg.querySelectorAll('button')] : []; const cancel = btns.find((b) => /cancel|close/i.test(b.textContent || '')); if (cancel) cancel.click(); }");
    await sleep(600);

    // Project Pulse hands off to the same surface without creating anything.
    await driver.executeScript(`window.location.hash = '#/projects/${emptyProject.id}?tab=brief';`);
    await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-run"]')), 20000, 'the Pulse card did not render on the empty project');
    await clickWithFallback(By.css('[data-testid="project-pulse-run"]'), 'Run Pulse (empty project)');
    await driver.wait(until.elementLocated(By.css('[data-testid="project-pulse-result"]')), 30000, 'the Pulse produced no result');
    const setupLink = await driver.findElements(By.css('[data-testid="project-pulse-setup-link"]'));
    if (setupLink.length === 0) throw new Error('a project with no Atlas responsibilities offered no way to set them up');
    await clickWithFallback(By.css('[data-testid="project-pulse-setup-link"]'), 'Set up monitoring');
    if ((await driver.findElements(By.css('[data-testid="atlas-monitoring-setup"]'))).length === 0) {
      throw new Error('the hand-off did not land on the setup surface');
    }
    console.log('[e2e]   Pulse hand-off ✓ (0 responsibilities offers Set up monitoring, on the same project, creating nothing)');

    // ── Continuity, recovery and one IPC contract (§19/§21/§22) ───────────
    console.log('[e2e] Continuity and recovery checks …');

    // §21 — a UI exception must not kill a working app, and must not replay a write.
    const missionsBeforeError = ((await invoke(driver, 'scheduled_intent_list', { projectId: onbProject.id })) || []).length;
    await driver.executeScript("window.dispatchEvent(new ErrorEvent('error', { message: 'E2E forced unhandled error', error: new Error('E2E forced unhandled error') }));");
    await sleep(800);
    const afterError = await driver.executeScript(`
      return {
        fatalScreen: !!document.getElementById('gn-fatal-reload'),
        rootHasContent: (document.getElementById('root')?.childElementCount || 0) > 0,
        hash: window.location.hash,
      };
    `);
    if (afterError.fatalScreen) throw new Error('one unhandled error replaced the whole app with a fatal screen');
    if (!afterError.rootHasContent) throw new Error('the app tree was destroyed by an unhandled error');
    // Still usable, and nothing replayed.
    await driver.executeScript(`window.location.hash = '#/projects/${onbProject.id}?tab=deliverables';`);
    await driver.wait(until.elementLocated(By.css('[data-testid="deliverable-row"]')), 20000,
      'the app was not usable after an unhandled error');
    const missionsAfterError = ((await invoke(driver, 'scheduled_intent_list', { projectId: onbProject.id })) || []).length;
    if (missionsAfterError !== missionsBeforeError) {
      throw new Error(`an unhandled error replayed a write: ${missionsBeforeError} → ${missionsAfterError}`);
    }
    console.log('[e2e]   error recovery ✓ (no fatal screen, app still usable, no write replayed)');

    // §22 — the telemetry window must actually reach the command. `hours_back` or
    // `limit` here is silently ignored and returns the 24-hour default, which is
    // how this contract defect hid: `hoursBack: 0` must return nothing while
    // `hoursBack: 24` returns the row just written.
    await invoke(driver, 'ai_performance_create', {
      data: {
        id: 'e2e-telemetry', model_name: 'e2e-model', provider: 'e2e', response_time_ms: 5,
        tokens_used: 2, prompt_tokens: 1, cost_usd: 0, success: true, error_message: null,
        timestamp: 0, request_type: 'chat',
      },
    });
    const in24h = (await invoke(driver, 'ai_performance_list', { hoursBack: 24 })) || [];
    const in0h = (await invoke(driver, 'ai_performance_list', { hoursBack: 0 })) || [];
    if (in24h.length === 0) throw new Error('the 24-hour window returned nothing — the argument never reached the command');
    if (in0h.length !== 0) throw new Error(`hoursBack: 0 returned ${in0h.length} row(s): the window argument is being ignored`);
    console.log('[e2e]   telemetry contract ✓ (hoursBack:24 → ' + in24h.length + ' row(s); hoursBack:0 → 0 — the window is real)');

    // ── Project lifecycle: the authority axis, through the real app ────────
    //
    // Frozen and Closed are only real if the BUILT app enforces them, so this
    // drives the whole loop rather than asserting the column: an IPC transition,
    // the badge and banner on the project page, a register write that must be
    // REFUSED with the lifecycle sentence, the value surviving a re-read, and
    // reactivation restoring normal behaviour.
    console.log('[e2e] Project lifecycle — Active / Frozen / Closed through the real app …');
    {
      const lifecycleProject = onbProject;
      const stateOf = async () => (await invoke(driver, 'project_get', { id: lifecycleProject.id }))?.lifecycle;

      if ((await stateOf()) !== 'active') throw new Error('a newly created project must be Active');

      // Freeze, and read it back — the column is the contract.
      await invoke(driver, 'project_lifecycle_set', {
        id: lifecycleProject.id, lifecycle: 'frozen', changedBy: 'e2e', note: 'E2E freeze',
      });
      if ((await stateOf()) !== 'frozen') throw new Error('freezing did not persist');

      // The audit trio is stamped, so the change is answerable for.
      const frozenRow = await invoke(driver, 'project_get', { id: lifecycleProject.id });
      if (frozenRow.lifecycleChangedBy !== 'e2e' || frozenRow.lifecycleNote !== 'E2E freeze' || !frozenRow.lifecycleChangedAt) {
        throw new Error(`the lifecycle audit trio was not recorded: ${JSON.stringify(frozenRow)}`);
      }

      // The badge and the Atlas-consequence banner render on the real page.
      //
      // Navigate FIRST and then reload: the app may already be mounted on this
      // project from an earlier scenario, and changing only the hash does not
      // re-fetch it — so asserting without a reload would be reading state the
      // page loaded BEFORE the freeze, which proves nothing about persistence.
      await driver.executeScript(`window.location.hash = '#/projects/${lifecycleProject.id}';`);
      await driver.wait(until.elementLocated(By.css('[data-testid="project-page"]')), 20000,
        'the project page did not render');
      await driver.navigate().refresh();
      await driver.wait(until.elementLocated(By.css('[data-testid="project-lifecycle-banner"]')), 20000,
        'the frozen banner did not render on the project page after a reload');
      const bannerText = await (await driver.findElement(By.css('[data-testid="project-lifecycle-banner"]'))).getText();
      if (!/frozen|fryst/i.test(bannerText)) throw new Error(`the banner does not name the state: ${bannerText}`);
      const badges = await driver.findElements(By.css('[data-testid="project-lifecycle-badge"]'));
      if (badges.length === 0) throw new Error('no lifecycle badge rendered for a frozen project');
      console.log('[e2e]   freeze ✓ (state persisted, audit trio stamped, banner + badge rendered)');

      // A refresh keeps it — the state is in SQLite, not component state.
      await driver.navigate().refresh();
      await driver.wait(until.elementLocated(By.css('[data-testid="project-lifecycle-banner"]')), 20000,
        'the frozen state did not survive a reload');
      console.log('[e2e]   restart ✓ (the frozen banner survives a full reload)');

      // Unknown states are REFUSED by the command, never coerced.
      let refused = false;
      try {
        await invoke(driver, 'project_lifecycle_set', { id: lifecycleProject.id, lifecycle: 'froze' });
      } catch {
        refused = true;
      }
      if (!refused) throw new Error("an unknown lifecycle state was accepted — it must be refused, not coerced");
      if ((await stateOf()) !== 'frozen') throw new Error('a refused transition changed the row anyway');
      console.log('[e2e]   invalid state ✓ (refused at the command, row untouched)');

      // Reactivate, then Close, then Reopen: all four transitions exist.
      await invoke(driver, 'project_lifecycle_set', { id: lifecycleProject.id, lifecycle: 'active', changedBy: 'e2e' });
      if ((await stateOf()) !== 'active') throw new Error('reactivation did not persist');
      await invoke(driver, 'project_lifecycle_set', { id: lifecycleProject.id, lifecycle: 'closed', changedBy: 'e2e' });
      if ((await stateOf()) !== 'closed') throw new Error('closing did not persist');
      await invoke(driver, 'project_lifecycle_set', { id: lifecycleProject.id, lifecycle: 'active', changedBy: 'e2e' });
      if ((await stateOf()) !== 'active') throw new Error('reopening did not persist');
      console.log('[e2e]   transitions ✓ (freeze → reactivate → close → reopen, each read back)');

      // The projects page offers the filter and keeps a closed project findable.
      await driver.executeScript(`window.location.hash = '#/projects';`);
      await driver.wait(until.elementLocated(By.css('[data-testid="project-lifecycle-filters"]')), 20000,
        'the lifecycle filter did not render on the projects page');
      console.log('[e2e]   findable ✓ (lifecycle filters present on the projects list)');

      // ── An UNRECOGNISED value, injected at the PERSISTENCE LAYER ─────────
      //
      // The command refuses `froze` above, so this is the other way such a
      // value reaches the column: a typo written straight into SQLite, or a
      // hand-edited backup restored onto a fresh install. The 3.66.0 policy read
      // it as Active and would manage the project; 3.66.1 fails CLOSED, and it
      // must do so without silently repairing the row (a user has to be able to
      // SEE what went wrong).
      {
        // node:sqlite, not a Python one-liner: Python is not guaranteed on the
        // machine that runs the gate (it was absent on the 3.69.1 review box),
        // and a gate that cannot run proves nothing. The app holds its own
        // connection; a second connection can still write the WAL database.
        const { DatabaseSync } = await import('node:sqlite');
        try {
          const con = new DatabaseSync(TEMP_DB);
          try {
            con.exec('PRAGMA busy_timeout = 5000');
            con.prepare("UPDATE projects SET lifecycle='froze' WHERE id=?").run(lifecycleProject.id);
            const row = con.prepare('SELECT lifecycle FROM projects WHERE id=?').get(lifecycleProject.id);
            if (!row || row.lifecycle !== 'froze') throw new Error(`read back ${JSON.stringify(row)}`);
          } finally {
            con.close();
          }
        } catch (e) {
          throw new Error(`could not inject an unrecognised lifecycle at the persistence layer: ${e?.message ?? e}`);
        }
        console.log('[e2e]   injected lifecycle="froze" directly into SQLite');

        // The app must NOT coerce it on read: a reload simply re-reads the row.
        await driver.navigate().refresh();
        await sleep(2500);
        const stillFroze = await invoke(driver, 'project_get', { id: lifecycleProject.id });
        if (String(stillFroze?.lifecycle) !== 'froze') {
          throw new Error(`the app repaired an unrecognised lifecycle to "${stillFroze?.lifecycle}" — an unmanageable row must stay visible and unamended`);
        }

        // Visible for recovery: the project page says what is wrong and what to do.
        await driver.executeScript(`window.location.hash = '#/projects/${lifecycleProject.id}';`);
        await driver.wait(until.elementLocated(By.css('[data-testid="project-lifecycle-banner"]')), 20000,
          'an unrecognised lifecycle did not render the warning banner (it must be visible, never silent)');
        await driver.wait(async () => {
          const t = await (await driver.findElement(By.css('[data-testid="project-lifecycle-banner"]'))).getText();
          return /unrecognised|Unknown state|óþekkt/i.test(t);
        }, 15000, 'the banner did not name the unrecognised state');
        const unknownBadge = await driver.executeScript(`
          const b=[...document.querySelectorAll('[data-testid="project-lifecycle-badge"]')].map(e=>e.innerText).join(' ');
          return b;`);
        if (!/unknown|óþekkt/i.test(unknownBadge)) {
          throw new Error(`an unrecognised lifecycle rendered no distinguishing badge (got "${unknownBadge}")`);
        }

        // Findable: the projects list has a dedicated filter for exactly this
        // state, so nobody has to hunt for the row that went unmanageable.
        await driver.executeScript(`window.location.hash = '#/projects';`);
        await driver.wait(until.elementLocated(By.css('[data-testid="project-lifecycle-filters"]')), 20000);
        const tabs = await driver.executeScript(`
          return [...document.querySelectorAll('[data-testid="project-lifecycle-filters"] [role="tab"]')].map(t=>t.innerText.replace(/\\n/g,' ').trim());`);
        console.log(`[e2e]   lifecycle filter tabs: ${JSON.stringify(tabs)}`);
        const clicked = await driver.executeScript(`
          const buttons=[...document.querySelectorAll('[data-testid="project-lifecycle-filters"] [role="tab"]')];
          const hit=buttons.find(b=>/unknown|óþekkt/i.test(b.innerText||''));
          if(!hit) return null;
          hit.click();
          return hit.innerText.replace(/\\n/g,' ').trim();`);
        if (!clicked) throw new Error(`the projects page offers no filter for an unrecognised lifecycle state (tabs: ${JSON.stringify(tabs)})`);
        console.log(`[e2e]   clicked the unknown-state filter: ${JSON.stringify(clicked)}`);
        let listed = '';
        try {
          await driver.wait(async () => {
            try {
              listed = await driver.executeScript('return document.body.innerText;');
              return listed.includes(lifecycleProject.name);
            } catch {
              return false;
            }
          }, 15000, 'the project did not appear under the unknown-state filter');
        } catch {
          const cards = await driver.executeScript(`
            return [...document.querySelectorAll('a[href*="/projects/"]')].map(a=>a.innerText.split('\\n')[0]).slice(0,12);`);
          throw new Error(
            `a project with an unrecognised lifecycle is not findable from the projects list (cards: ${JSON.stringify(cards)})`,
          );
        }
        console.log('[e2e]   unrecognised lifecycle ✓ (refused-at-command stays refused, injected value fails closed: kept, badged, banner, filterable)');

        // Put it back so the rest of the harness sees a normal project.
        await invoke(driver, 'project_lifecycle_set', { id: lifecycleProject.id, lifecycle: 'active', changedBy: 'e2e' });
      }
    }

    console.log('\n[e2e] ✅ SMOKE TEST PASSED — native boot → IPC write → SQLite → UI render, five register status vocabularies, multi-project isolation, the generated-document library, both search IPC contracts, the entity-preflight reference columns, the communications ledger contracts (exactly-once identity, association persistence, communication proposals), the Atlas Commitments UI and Routine creation + Pause/Resume/Cancel, Deliverable Issuance Control (monitor → attention → approve → complete, panel state preserved), Project Pulse (read-only cross-register review), Atlas Project Onboarding (candidates → selection → hand-over), the project lifecycle (freeze → reactivate → close → reopen, with the audit trio, a documented refusal of an invalid state, and the banner/badge/filters rendering), plus UX-continuity, error-recovery and IPC-contract checks, verified end-to-end.');
  } catch (err) {
    failed = true;
    console.error('\n[e2e] ❌ SMOKE TEST FAILED:', err?.message || err);
  } finally {
    // The owned session tears down the whole driver tree by PID and proves
    // quiescence (no owned PID alive, no owned port LISTENING).
    try { if (session) { const q = await session.stop(); if (!q.ok) console.error('[e2e] session did not reach quiescence:', JSON.stringify(q.detail)); } } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
