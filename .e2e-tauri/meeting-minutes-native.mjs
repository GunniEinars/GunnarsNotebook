/**
 * Meeting-minutes native journey — the PDF attachment through the REAL app.
 *
 * The unit suites prove the association logic and the executor in isolation.
 * Only this harness proves the vertical slice the task asks for: a synthetic
 * meeting and a synthetic PDF → the app's own attachment store
 * (`task_store_attachments`, the SAME command the task dialogs use and the dir
 * `BACKUP_FILE_DIRS` carries) → the minutes record's `data.files[].storedPath`
 * → the bytes on the native filesystem → a RESTART, then reopen.
 *
 * Isolation: `GUNNARS_DATA_DIR` points at a throwaway root, so the database,
 * WebView2 profile and the attachment folder all live there and production is
 * never touched. No AI provider is used — this is deterministic IPC + SQLite.
 *
 * Run: node .e2e-tauri/meeting-minutes-native.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { openTauriSession } from './lib/tauri-session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const ROOT = join(os.tmpdir(), `gn_meeting_minutes_${process.pid}`);
const PDF_SRC = join(ROOT, 'fundargerd.pdf');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[meeting-minutes] Missing prerequisites:\n  - ' + missing.join('\n  - '));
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

/** A real, minimal, text-bearing PDF (no external libraries needed). */
function buildPdf(lines) {
  const esc = (s) => String(s).replace(/([\\()])/g, '\\$1');
  const text = lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 18} Td (${esc(l)}) Tj ET`).join('\n');
  const objs = [
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
    `4 0 obj<</Length ${text.length}>>stream\n${text}\nendstream endobj`,
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (const o of objs) { offsets.push(out.length); out += o + '\n'; }
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += String(o).padStart(10, '0') + ' 00000 n \n';
  out += `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return out;
}

async function sessionFor(label, mountTimeoutMs = 90000) {
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: ROOT },
    label,
    mountTimeoutMs,
  });
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(PDF_SRC, buildPdf(['Fundargerd - Honnunarfundur', 'Samthykt: framkvaemd heldur afram.', 'Nafn: J. Jonsson']));

  let session;
  try {
    // ── First run: attach, persist, read back ────────────────────────────────
    console.log('[meeting-minutes] launching isolated app …');
    session = await sessionFor('meeting-minutes-1');
    const driver = session.driver;

    const project = await invoke(driver, 'project_create', { data: { name: 'E2E Menningarhús (disposable)', status: 'active' } });
    check('project created', !!project?.id, project?.id);

    const event = await invoke(driver, 'event_create', {
      data: {
        projectId: project.id,
        title: 'Hönnunarfundur',
        type: 'meeting',
        startDate: Date.UTC(2026, 9, 15, 9, 0, 0),
        endDate: Date.UTC(2026, 9, 15, 10, 0, 0),
      },
    });
    check('meeting (calendar event) created', !!event?.id, event?.id);

    // The SAME store the task dialogs and the meeting-minutes service use.
    const stored = await invoke(driver, 'task_store_attachments', {
      taskId: `meeting_${event.id}`,
      filePaths: [PDF_SRC],
    });
    const attachment = Array.isArray(stored) ? stored[0] : null;
    check('attachment copied into the app store', !!attachment?.storedPath, attachment?.storedPath);
    check(
      'stored under the task_attachments directory BACKUP_FILE_DIRS carries',
      String(attachment?.storedPath ?? '').replace(/\\/g, '/').includes('/task_attachments/'),
      attachment?.storedPath,
    );
    check('the copied bytes exist on the native filesystem', existsSync(attachment?.storedPath ?? ''));
    check(
      'the copied bytes equal the source PDF',
      readFileSync(attachment.storedPath, 'utf8') === readFileSync(PDF_SRC, 'utf8'),
    );

    const minutes = await invoke(driver, 'meeting_minutes_create', {
      data: {
        projectId: project.id,
        title: 'Hönnunarfundur (fundargerð)',
        summary: 'Farið yfir burðarvegg.',
        data: {
          subtype: 'meeting_minutes',
          language: 'is',
          meetingTitle: 'Hönnunarfundur',
          date: '2026-10-15',
          sourceEventId: event.id,
          attendees: [{ id: 'a-0', name: 'Jón Jónsson', company: '', email: '', phone: '', present: true }],
          items: [],
          files: [
            {
              id: 'f-native-1',
              name: attachment.name,
              storedPath: attachment.storedPath,
              size: attachment.size,
              type: attachment.type,
              addedAt: Date.now(),
              addedBy: 'user',
            },
          ],
        },
      },
    });
    check('minutes record created', !!minutes?.id, minutes?.id);

    const readBack = await invoke(driver, 'meeting_minutes_get', { id: minutes.id });
    const file = readBack?.data?.files?.[0];
    check('the association persisted with the exact stored path', file?.storedPath === attachment.storedPath);
    check('the flattened meeting_date column is populated', readBack?.meetingDate === '2026-10-15', readBack?.meetingDate);
    check('the flattened meeting_title column is populated', readBack?.meetingTitle === 'Hönnunarfundur', readBack?.meetingTitle);
    check('the referenced bytes still resolve', !!file && existsSync(file.storedPath));

    await session.stop();
    session = null;

    // ── Restart: reopen the same isolated root, prove persistence ────────────
    console.log('[meeting-minutes] restarting the app against the same isolated root …');
    session = await sessionFor('meeting-minutes-2');
    const driver2 = session.driver;

    const afterRestart = await invoke(driver2, 'meeting_minutes_get', { id: minutes.id });
    const file2 = afterRestart?.data?.files?.[0];
    check('minutes record survives a restart', !!afterRestart?.id, afterRestart?.id);
    check('the attachment association survives a restart', file2?.storedPath === attachment.storedPath);
    check('the attachment bytes survive a restart', !!file2 && existsSync(file2.storedPath));
    check('the association is ready for a later backup', String(file2?.storedPath ?? '').replace(/\\/g, '/').includes('/task_attachments/'));
  } catch (err) {
    check('harness completed without error', false, String(err?.message ?? err));
    console.error(err);
  } finally {
    if (session) { try { await session.stop(); } catch (e) { console.warn('stop failed', String(e)); } }
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n[meeting-minutes] ${results.length - failed}/${results.length} checks passed`);
    // Keep ROOT on failure so the attachment can be inspected.
    if (failed === 0) rmSync(ROOT, { recursive: true, force: true });
    process.exit(failed === 0 ? 0 : 1);
  }
}

main();
