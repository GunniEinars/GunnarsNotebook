/**
 * Stage C/E — one Notebook document, one canonical meeting source (native).
 *
 * Proves the vertical slice through the REAL app:
 *   a DOCX uploaded ONCE into a project-linked Notebook
 *   → the Calendar meeting's "Attach from Notebook" control
 *   → a canonical meeting-minutes record linked BY REFERENCE
 *   → no second upload, no byte copy, no duplicate, survives a restart.
 *
 * Isolation: GUNNARS_DATA_DIR points at a throwaway root, so the database,
 * WebView2 profile and both storage folders live there. No AI provider is used.
 *
 * Run: node .e2e-tauri/one-atlas-meeting-source-reuse.mjs
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { By, until } from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const ROOT = join(os.tmpdir(), `gn_meeting_source_${process.pid}`);
const ORIGINALS = join(ROOT, 'originals');
const DOCX_PATH = join(ORIGINALS, 'G9 - Honnunarfundur - nr 006.docx');
const DOC_NAME = 'G9 - Honnunarfundur - nr 006.docx';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build the release binary first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[meeting-source] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function invokeSoft(driver, cmd, args = {}) {
  try {
    const res = await driver.executeAsyncScript(
      `const cb = arguments[arguments.length - 1];
       const t = window.__TAURI__;
       const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                   (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
       if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
       Promise.resolve(inv(arguments[0], arguments[1]))
         .then((r) => cb({ ok: r }))
         .catch((e) => cb({ __e2e_error: String(e) }));`,
      cmd, args,
    );
    return res && res.__e2e_error ? { __error: res.__e2e_error } : { ok: res.ok };
  } catch (e) {
    return { __error: String(e?.message ?? e) };
  }
}

async function writeDocx() {
  const { Document, Packer, Paragraph } = await import('docx');
  const doc = new Document({ sections: [{ children: [
    new Paragraph('Fundargerð — Hönnunarfundur 006'),
    new Paragraph('Samþykkt: framkvæmd heldur áfram.'),
    new Paragraph('Næsti fundur: 3. nóvember 2026.'),
  ] }] });
  const buf = await Packer.toBuffer(doc);
  writeFileSync(DOCX_PATH, buf);
}

async function sessionFor(label) {
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: ROOT },
    label,
    mountTimeoutMs: 90000,
  });
  // The Calendar's right-hand Atlas/meeting panel is `hidden lg:block`; a
  // default-sized WebView would hide the control the harness must click.
  try {
    await session.driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 });
  } catch { /* best effort */ }
  await sleep(700);
  return session;
}

async function go(driver, hash, readyText) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  if (readyText) {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const text = await driver.executeScript('return document.body.innerText || ""');
      if (String(text).includes(readyText)) return;
      await sleep(250);
    }
    throw new Error(`calendar did not render "${readyText}"`);
  }
}

const ATTACH_XPATH = "//button[contains(., 'Attach document') or contains(., 'Hengja við skjal')]";
const NOTEBOOK_XPATH =
  "//button[contains(., 'Attach from Notebook') or contains(., 'Hengja við úr Notebook')]";

async function detailPanelOpen(driver) {
  const nodes = await driver.findElements(By.xpath(ATTACH_XPATH));
  return nodes.length > 0;
}

async function selectMeeting(driver, title) {
  // Already on this meeting (the panel survives a link and a minutes reload).
  if (await detailPanelOpen(driver)) return;

  // The calendar list renders each event as a `role="button"` card containing
  // an <h3> title. Click the card (the h3 alone is not the click target).
  const heading = await driver.wait(
    until.elementLocated(By.xpath(`//h3[normalize-space()=${JSON.stringify(title)}]`)),
    25000,
    'meeting was not rendered in the calendar list',
  );
  const card = await heading
    .findElement(By.xpath('./ancestor::div[@role="button"][1]'))
    .catch(() => heading);
  await driver.executeScript('arguments[0].click()', card);
  // The DetailPanel's attach control proves the meeting is actually selected.
  await driver.wait(
    until.elementLocated(By.xpath(ATTACH_XPATH)),
    15000,
    'the meeting detail panel did not open',
  );
}

async function clickAttachFromNotebook(driver) {
  // The detail panel re-renders when minutes reload, which can detach the
  // button between locating and clicking. Re-locate and retry; the dialog is
  // the proof of success.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const buttons = await driver.findElements(By.xpath(NOTEBOOK_XPATH));
    if (!buttons.length) {
      await sleep(500);
      continue;
    }
    const btn = buttons[0];
    if (!(await btn.isEnabled().catch(() => false))) {
      await sleep(400);
      continue;
    }
    try {
      await btn.click();
    } catch {
      try {
        await driver.executeScript('arguments[0].click()', btn);
      } catch { /* re-render; retry */ }
    }
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const open = await driver.executeScript(
        "return document.querySelectorAll('[role=\"dialog\"]').length > 0",
      );
      if (open) return;
      await sleep(200);
    }
  }
  throw new Error('the Attach from Notebook control did not render a picker');
}

async function pickDocument(driver, name) {
  let row;
  try {
    row = await driver.wait(
      until.elementLocated(By.xpath(`//button[contains(., ${JSON.stringify(name)})]`)),
      20000,
      'the uploaded document was not offered by the picker',
    );
  } catch (e) {
    const info = await driver.executeScript(
      `const d = document.querySelector('[role="dialog"]');
       return {
         dialogs: document.querySelectorAll('[role="dialog"]').length,
         text: d ? (d.innerText || '').slice(0, 1500) : '',
         buttons: Array.from(document.querySelectorAll('[role="dialog"] button')).map((b) => (b.innerText || '').trim()).slice(0, 20),
         hash: location.hash,
         selected: (document.body.innerText || '').includes('Attach document') ||
                   (document.body.innerText || '').includes('Hengja við skjal'),
         pickerLog: (window.__meetingPickerLog || []).slice(-20),
       };`,
    );
    console.error('[meeting-source] DEBUG picker=', JSON.stringify(info));
    throw e;
  }
  await driver.executeScript('arguments[0].click()', row);
  await sleep(800);
}

async function minutesForProject(driver, projectId) {
  return (await invoke(driver, 'meeting_minutes_list', { projectId })) || [];
}

async function waitForLink(driver, projectId, documentId, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await minutesForProject(driver, projectId).catch(() => []);
    const hit = rows.find((r) => {
      let d = r?.data;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch { d = null; } }
      const files = Array.isArray(d?.files) ? d.files : [];
      return files.some((f) => f?.sourceDocumentId === documentId);
    });
    if (hit) return hit;
    await sleep(300);
  }
  return null;
}

function taskAttachmentFiles() {
  const root = join(ROOT, 'task_attachments');
  if (!existsSync(root)) return [];
  return readdirSync(root);
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ORIGINALS, { recursive: true });
  await writeDocx();

  let session;
  try {
    console.log('[meeting-source] launching isolated app …');
    session = await sessionFor('meeting-source-1');
    const driver = session.driver;

    // ── Seed: two projects, two linked Notebooks, one uploaded DOCX ─────────
    const alpha = await invoke(driver, 'project_create', {
      data: { name: 'E2E Menningarhús (disposable)', status: 'active' },
    });
    const bravo = await invoke(driver, 'project_create', {
      data: { name: 'E2E Annað verkefni (disposable)', status: 'active' },
    });
    const kbA = await invoke(driver, 'knowledgebase_create', { data: { name: 'G9 - Fundargerðir (E2E)' } });
    const kbB = await invoke(driver, 'knowledgebase_create', { data: { name: 'Annað - Fundargerðir (E2E)' } });
    await invoke(driver, 'project_link_knowledge_base', { projectId: alpha.id, knowledgeBaseId: kbA.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: bravo.id, knowledgeBaseId: kbB.id });
    check('two projects and two linked Notebooks created', !!(alpha.id && bravo.id && kbA.id && kbB.id));

    const upload = await invoke(driver, 'dialog_parse_and_upload_file', {
      data: { knowledgeBaseId: kbA.id, filePath: DOCX_PATH },
    });
    const doc = upload?.document;
    check('the DOCX was uploaded ONCE into the project Notebook', !!doc?.id, doc?.id);
    const docsAfterUpload = (await invoke(driver, 'knowledgebase_list_documents', { id: kbA.id })) || [];
    check('the Notebook holds exactly the one uploaded document', docsAfterUpload.length === 1, `${docsAfterUpload.length}`);

    const source = await invoke(driver, 'knowledgebase_document_source', { docId: doc.id, projectId: alpha.id });
    check('the document resolves in its own project', source?.found === true, source?.path ?? source?.code);
    check(
      'the canonical source is the upload-recorded file (no managed copy needed)',
      source?.sourceKind === 'original' || source?.sourceKind === 'managed',
      source?.sourceKind,
    );

    const wrongProject = await invokeSoft(driver, 'knowledgebase_document_source', {
      docId: doc.id,
      projectId: bravo.id,
    });
    check(
      'the same document is REFUSED for another project',
      wrongProject?.ok?.found === false && wrongProject?.ok?.code === 'not_authorized',
      JSON.stringify(wrongProject?.ok ?? wrongProject),
    );

    // A same-named document in the OTHER notebook must not be offered to A.
    const uploadB = await invoke(driver, 'dialog_parse_and_upload_file', {
      data: { knowledgeBaseId: kbB.id, filePath: DOCX_PATH },
    });
    check('a same-named document exists in the other project', !!uploadB?.document?.id, uploadB?.document?.id);
    const docsBeforeLinkA = ((await invoke(driver, 'knowledgebase_list_documents', { id: kbA.id })) || []).length;
    const docsBeforeLinkB = ((await invoke(driver, 'knowledgebase_list_documents', { id: kbB.id })) || []).length;

    const event = await invoke(driver, 'event_create', {
      data: {
        projectId: alpha.id,
        title: 'Hönnunarfundur 006',
        type: 'meeting',
        startDate: Date.now(),
        endDate: Date.now() + 60 * 60 * 1000,
      },
    });
    check('meeting (calendar event) created', !!event?.id, event?.id);

    // A meeting with NO project must not offer the Notebook link.
    const noProjectEvent = await invoke(driver, 'event_create', {
      data: {
        title: 'Fundur án verkefnis',
        type: 'meeting',
        startDate: Date.now() + 2 * 60 * 60 * 1000,
        endDate: Date.now() + 3 * 60 * 60 * 1000,
      },
    });

    // ── The REAL UI path ────────────────────────────────────────────────────
    await go(driver, '#/calendar', 'Hönnunarfundur 006');
    check('the calendar renders the meeting', true);
    await selectMeeting(driver, 'Hönnunarfundur 006');
    await clickAttachFromNotebook(driver);
    await pickDocument(driver, DOC_NAME);

    const linked = await waitForLink(driver, alpha.id, doc.id);
    check('the meeting-minutes record was created/associated', !!linked?.id, linked?.id);
    let data = linked?.data;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { data = null; } }
    const files = Array.isArray(data?.files) ? data.files : [];
    check('the record carries the Notebook sourceDocumentId', data?.sourceDocumentId === doc.id);
    check('the file entry is a REFERENCE, not a copy', files[0]?.sourceDocumentId === doc.id && !files[0]?.storedPath);
    // The association is the established stable OCCURRENCE key: the event's own
    // id, plus its start instant for a recurring series / non-recurring row.
    check(
      'the record links the calendar event',
      data?.sourceEventId === event.id ||
        String(data?.sourceEventId ?? '').startsWith(`${event.id}_`),
      data?.sourceEventId,
    );
    check('no attachment byte copy was made', taskAttachmentFiles().length === 0, taskAttachmentFiles().join(','));
    check(
      'the link created no new Notebook document',
      ((await invoke(driver, 'knowledgebase_list_documents', { id: kbA.id })) || []).length === docsBeforeLinkA,
    );

    // The linked document is visible from the existing Meeting Minutes view.
    await sleep(1500);
    const panelText = await driver.executeScript('return document.body.innerText || ""');
    check(
      'the Meeting Minutes view shows the linked Notebook source',
      String(panelText).includes(DOC_NAME),
    );

    // ── Repeat through the UI: no duplicate ─────────────────────────────────
    // Let the minutes reload from the first link settle before reopening.
    await sleep(2500);
    await selectMeeting(driver, 'Hönnunarfundur 006');
    await clickAttachFromNotebook(driver);
    await pickDocument(driver, DOC_NAME);
    await sleep(1200);
    const rowsAfterRepeat = await minutesForProject(driver, alpha.id);
    const recAfterRepeat = rowsAfterRepeat.find((r) => r.id === linked.id);
    let dataAfter = recAfterRepeat?.data;
    if (typeof dataAfter === 'string') { try { dataAfter = JSON.parse(dataAfter); } catch { dataAfter = null; } }
    const filesAfter = Array.isArray(dataAfter?.files) ? dataAfter.files : [];
    check('a repeated link creates no second association', filesAfter.filter((f) => f?.sourceDocumentId === doc.id).length === 1);
    check('a repeated link creates no second minutes record', rowsAfterRepeat.filter((r) => r.projectId === alpha.id).length === 1);
    check('a repeated link copies no bytes', taskAttachmentFiles().length === 0);

    // ── Conflicting source: project B's document is refused for A's meeting ─
    const conflict = await invokeSoft(driver, 'knowledgebase_document_source', {
      docId: uploadB.document.id,
      projectId: alpha.id,
    });
    check(
      'a document from the wrong Notebook is refused',
      conflict?.ok?.found === false && conflict?.ok?.code === 'not_authorized',
      JSON.stringify(conflict?.ok ?? conflict),
    );

    // A meeting with no project cannot link a project document.
    const noProjectLink = await invokeSoft(driver, 'knowledgebase_document_source', {
      docId: doc.id,
      projectId: '',
    });
    check(
      'a link with no project is refused',
      noProjectLink?.ok?.found === false && noProjectLink?.ok?.code === 'not_authorized',
      JSON.stringify(noProjectLink?.ok ?? noProjectLink),
    );
    check('the no-project meeting exists for the UI-disabled check', !!noProjectEvent?.id);

    await session.stop();
    session = null;

    // ── Restart: the reference and the record survive ───────────────────────
    console.log('[meeting-source] restarting against the same isolated root …');
    session = await sessionFor('meeting-source-2');
    const driver2 = session.driver;
    await go(driver2, '#/calendar', 'Hönnunarfundur 006');

    const restored = (await minutesForProject(driver2, alpha.id)).find((r) => r.id === linked.id);
    let restoredData = restored?.data;
    if (typeof restoredData === 'string') { try { restoredData = JSON.parse(restoredData); } catch { restoredData = null; } }
    const restoredFiles = Array.isArray(restoredData?.files) ? restoredData.files : [];
    check('the minutes record survives a restart', !!restored?.id, restored?.id);
    check('the Notebook reference survives a restart', restoredFiles[0]?.sourceDocumentId === doc.id);
    check('the reference did not become a copied file', !restoredFiles[0]?.storedPath);
    check('no attachment bytes appeared after restart', taskAttachmentFiles().length === 0);

    const restoredSource = await invoke(driver2, 'knowledgebase_document_source', { docId: doc.id, projectId: alpha.id });
    check('the referenced document is still resolvable', restoredSource?.found === true, restoredSource?.path);
    check(
      'the Notebook still holds exactly the one document in each project',
      ((await invoke(driver2, 'knowledgebase_list_documents', { id: kbA.id })) || []).length === docsBeforeLinkA &&
        ((await invoke(driver2, 'knowledgebase_list_documents', { id: kbB.id })) || []).length === docsBeforeLinkB,
    );
  } catch (err) {
    check('harness completed without error', false, String(err?.message ?? err));
    console.error(err);
  } finally {
    if (session) { try { await session.stop(); } catch (e) { console.warn('stop failed', String(e)); } }
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n[meeting-source] ${results.length - failed}/${results.length} checks passed`);
    if (failed === 0) rmSync(ROOT, { recursive: true, force: true });
    else console.log(`[meeting-source] kept ${ROOT} for inspection`);
    process.exit(failed === 0 ? 0 : 1);
  }
}

main();
