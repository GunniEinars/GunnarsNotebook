/**
 * 3.79.6 RELEASE VERIFICATION — 7 live product attempts
 *
 * Exactly 7 attempts, no retry, first attempt counts.
 * Provider: Gemini Direct / gemini-3.1-flash-lite
 * Each attempt uses a fresh DB copy from the real database.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { neutraliseOutbound } from './neutralise-outbound.mjs';
import { openTauriSession, stopTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import {
  ProcessLedger, findFreePorts, installAbortHandlers,
  killProcessTree, listProcessesByName, makeIdempotent, waitForQuiescence,
  runAttemptsStopOnFailure,
} from './lib/process-lifecycle.mjs';
import {
  AI_SETTINGS_LS_KEY,
  PREFLIGHT_FAILURE_MARKER,
  QUIET_MODE_TOGGLE_KEYS,
  REQUIRED_GEMINI_MODEL,
  evaluateGeminiDirectPreflight,
  evaluateQuietMode,
  prepareGeminiDirectSession,
  readProviderState,
  restoreAndVerifyProviderPreferences,
  runPreflightGatedAttempt,
  snapshotProviderPreferences,
} from './lib/provider-preflight.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[verify-3796]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const OUT_DIR = join(os.tmpdir(), `gn_verify_3796_${process.pid}`);
const APP_IMAGE = basename(APP_EXE);

/** The commit this run is verifying — read from the worktree, never hand-written. */
function headCommit() {
  try { return execSync('git rev-parse HEAD', { cwd: REPO, encoding: 'utf8' }).trim(); }
  catch { return 'unknown'; }
}

const ARTIFACT_V01 = 'art_be1f1c23-f323-4978-a57f-23ae94fa21d3';
const ARTIFACT_DUPLICATE = 'art_27145930-f856-4c0f-a419-a2d5015752e7';
const V01_TITLE = 'V01 — Úttekt á núverandi aðstæðum og undirbúningur niðurrifs';

/**
 * The ONE live Gemini Direct diagnostic edit (3.79.6 follow-up). `--diagnostic-only`
 * runs EXACTLY this single open-document attempt and nothing else: first result
 * counts, no retry, no other attempt.
 */
const DIAGNOSTIC_PROMPT = `Í þessu opna skjali skaltu halda öllu núverandi efni og öllum myndum.

Bættu aftast við fyrirsögninni:

"SANNPRÓFUN EDIT-PATH — DIAGNOSTIC"

og málsgreininni:

"Prófun á uppfærslu opinnar verkvöru."`;

/**
 * The exact certification Attempt 1 SHAPE (global chat, the work product named by
 * its FULL TITLE, "keep everything, append a section"), with a
 * `SANNPRÓFUN EDIT-CONTRACT` heading. `--attempt1-diagnostic` runs EXACTLY this
 * one attempt and nothing else: first result counts, no retry.
 */
const ATTEMPT1_DIAGNOSTIC_PROMPT = `Uppfærðu verkvöruna "${V01_TITLE}". Haltu öllu núverandi efni, myndum, sjónrænum gögnum og heimildum. Bættu aftast við nýjum kafla með fyrirsögninni: "SANNPRÓFUN EDIT-CONTRACT — DIAGNOSTIC" og einni stuttri málsgrein: "Prófun á uppfærslu sömu verkvöru." Uppfærðu þessa sömu verkvöru.`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── helpers ────────────────────────────────────────────────────────────────
async function invoke(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

/**
 * DB baseline verification — the V01 artifact the release attempts operate on.
 * Runs INSIDE the preflight phase, BEFORE the product attempt is marked
 * started, so a missing/mutated baseline withholds the prompt rather than
 * consuming an attempt. Returns `{ ok, reason }`.
 */
async function verifyDbBaseline(driver) {
  const arts = await invoke(driver, 'artifact_list', { projectId: null }).catch(() => null);
  const before = (arts || []).find((a) => a.id === ARTIFACT_V01);
  if (!before) return { ok: false, reason: `V01 artifact ${ARTIFACT_V01} not found in the copy` };
  if (before.title !== V01_TITLE) return { ok: false, reason: `V01 title mismatch: ${JSON.stringify(before.title)}` };
  return { ok: true };
}

/**
 * The preflight phase for ONE product attempt, in the mandated order:
 *   provider preparation → hydration/reload → provider verification → DB baseline verification.
 * A resolution means the attempt may be marked started; a throw or a failed
 * verdict withholds the prompt and never counts as a product attempt.
 */
async function preflightProviderAndBaseline(driver) {
  const prepared = await prepareGeminiDirectSession(driver, { waitForMount: (d) => waitMount(d) });
  const baseline = await verifyDbBaseline(driver);
  if (!baseline.ok) return { ...prepared, baselineFailure: baseline.reason };
  return prepared;
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  await sleep(500);
}

async function globalChatInput(driver) {
  for (const a of await driver.findElements(By.css('textarea'))) {
    const ok = await driver.executeScript("return !arguments[0].closest('[data-testid=\"artifact-workspace\"]') && !arguments[0].getAttribute('aria-label');", a);
    if (ok) return a;
  }
  throw new Error('no global chat input');
}

async function notebookChatInput(driver) {
  return driver.wait(until.elementLocated(By.css('textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"]')), 15000, 'no Notebook chat input');
}

async function sendChat(driver, textarea, text, timeoutMs = 300_000) {
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await driver.executeScript(`
    const t = arguments[0]; const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(t, arguments[1]); t.dispatchEvent(new Event('input', { bubbles: true }));`, textarea, text);
  const t0 = Date.now();
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, { timeoutMs: 10000, message: 'chat did not start' });
  await driver.wait(async () => (await textarea.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  await sleep(800);
  return Date.now() - t0;
}

async function lastAnswerGlobal(driver) {
  return driver.executeScript(`
    const bubbles = [...document.querySelectorAll('div.justify-start')];
    const n = bubbles[bubbles.length - 1];
    return n ? { text: n.innerText, verified: !!n.querySelector('[data-verified]'), preview: !!n.querySelector('[data-testid="artifact-edit-preview"]') } : { text: '', verified: false, preview: false };
  `);
}

async function lastAnswerNotebook(driver) {
  // The Notebook chat is the RIGHT sidebar; the open artifact workspace is the
  // centre pane. Scoping to `[data-testid="artifact-workspace"]` (the previous
  // version) read the WORKSPACE, which holds no chat bubbles — so with a
  // document actually open the answer came back empty. Read the last assistant
  // bubble in the document, exactly as the global chat does.
  return driver.executeScript(`
    const bubbles = [...document.querySelectorAll('div.justify-start')];
    const n = bubbles[bubbles.length - 1];
    return n ? { text: n.innerText, verified: !!n.querySelector('[data-verified]'), preview: !!n.querySelector('[data-testid="artifact-edit-preview"]') } : { text: '', verified: false, preview: false };
  `);
}

async function go(driver, hash, ms = 1500) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(ms);
}

async function artifactState(driver, id) {
  const arts = await invoke(driver, 'artifact_list', { projectId: null });
  const art = (arts || []).find((a) => a.id === id);
  if (!art) return null;
  const revs = await invoke(driver, 'artifact_revision_list', { artifactId: id }).catch(() => []);
  const currentRev = (revs || []).find((r) => r.id === art.currentRevisionId);
  // `artifact_revision_list` returns `blocks` (an already-parsed JSON value),
  // NOT `blocksJson` — reading the wrong name made every block/visual check here
  // compare 0 to 0. Read the real field and tolerate a raw string.
  const raw = currentRev ? (currentRev.blocks ?? []) : [];
  let blocks = [];
  try { blocks = Array.isArray(raw) ? raw : JSON.parse(raw || '[]'); } catch { blocks = []; }
  const visuals = blocks.filter((b) => b.type === 'visual_evidence').length;
  return { art, revs, currentRev, blocks, visuals, revCount: (revs || []).length };
}

async function allArtifacts(driver) {
  return invoke(driver, 'artifact_list', { projectId: null });
}

async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 90000, 'app UI did not mount');
}

// ── DB copy ──────────────────────────────────────────────────────────────
function prepareDbCopy(workDb) {
  if (!existsSync(REAL_DB)) throw new Error(`no live database at ${REAL_DB}`);
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(REAL_DB + suffix)) copyFileSync(REAL_DB + suffix, workDb + suffix);
  }
  neutraliseOutbound(workDb, (m) => console.log(`${TAG} ${m}`));
  const db = new DatabaseSync(workDb);
  try {
    db.exec('DELETE FROM ai_conversations');
    db.exec("DELETE FROM app_state WHERE key LIKE 'assistant_focus_v1:%'");
  } finally { db.close(); }
}

// ── attempt runners ──────────────────────────────────────────────────────
const results = [];
/** Absolute paths of the artifact-edit traces written this run (one per attempt). */
const artifactTracePaths = [];

/**
 * Turn on the opt-in artifact-edit diagnostic capture for the next turn. The app
 * records nothing unless this flag is set, so production behaviour is unchanged;
 * the capture is in-memory and is read back by `captureArtifactEditTrace`.
 */
async function enableArtifactDiag(driver) {
  try {
    await driver.executeScript('try { window.__GN_ARTIFACT_DIAG__ = true; } catch (e) {}');
  } catch {
    // Diagnostics are best-effort: never fail an attempt because capture is unavailable.
  }
}

/**
 * Read the bounded artifact-edit traces out of the page and persist them to the
 * acceptance temp directory BEFORE the session is torn down (the ring is
 * in-memory, so this is the only moment it can be read). Returns the path or null.
 */
async function captureArtifactEditTrace(driver, n) {
  let traces = null;
  try {
    traces = await driver.executeScript(
      'try { return (window.__gnArtifactEditDiag && window.__gnArtifactEditDiag.traces) ? window.__gnArtifactEditDiag.traces() : null; } catch (e) { return null; }'
    );
  } catch {
    traces = null;
  }
  if (!Array.isArray(traces) || traces.length === 0) {
    console.log(`${TAG} Attempt ${n}: no artifact-edit trace captured (no edit turn, or capture unavailable)`);
    return null;
  }
  const path = join(OUT_DIR, `artifact-edit-trace-attempt-${n}.json`);
  try {
    writeFileSync(path, JSON.stringify({ version: '3.79.6', attempt: n, head: headCommit(), traces }, null, 2));
    artifactTracePaths.push(path);
    console.log(`${TAG} Attempt ${n}: artifact-edit-trace written → ${path} (${traces.length} trace(s))`);
    return path;
  } catch (e) {
    console.error(`${TAG} Attempt ${n}: could not write artifact-edit-trace: ${e.message}`);
    return null;
  }
}
function record(n, ok, msg, detail = {}) {
  const r = { attempt: n, ok: !!ok, msg, ...detail };
  results.push(r);
  if (ok) console.log(`${TAG} ✅ Attempt ${n}: ${msg}`);
  else console.error(`${TAG} ❌ Attempt ${n}: ${msg}`);
  return r;
}

/**
 * A withheld turn is NOT a product attempt. Nothing is pushed onto `results`
 * (the product-attempt ledger), the attempt counter is never touched, and no
 * prompt is sent — so a preflight failure can never masquerade as a product
 * failure, nor consume one of the fixed release attempts.
 */
function recordPreflightFailure(n, failures) {
  console.error(`\n${TAG} ⛔ ${PREFLIGHT_FAILURE_MARKER} — attempt ${n} was NOT started; ZERO product prompts sent`);
  for (const f of failures) console.error(`${TAG}    ${f}`);
}

async function runAttempt(session, n, { prompt, useNotebook = false, openArtifact = false, expectZeroWrite = false, expectCreate = false, expectType = null, timeoutMs = 300_000 }, evidence) {
  const driver = session.driver;
  const workDb = session.workDb;

  // The product turn is only reached through the preflight gate; `evidence`
  // proves it and is printed with the result so the run names its provider and
  // its quiet-mode state.
  console.log(`${TAG} Attempt ${n} on ${evidence.effectiveProvider} (aiProvider=${evidence.aiProvider}, cloudProvider=${evidence.cloudProvider}, model=${evidence.geminiModel})`);
  if (evidence.quietMode) {
    console.log(`${TAG} Attempt ${n} quiet mode: ${QUIET_MODE_TOGGLE_KEYS.map((k) => `${k}=${evidence.quietMode[k]}`).join(', ')}`);
  }

  // Baseline: verify V01 state before the turn (re-asserted defensively; the
  // authoritative baseline check ran in the preflight phase).
  const before = await artifactState(driver, ARTIFACT_V01);
  const beforeAll = await allArtifacts(driver);
  const beforeDup = await artifactState(driver, ARTIFACT_DUPLICATE);

  if (!before) { record(n, false, 'V01 artifact not found before turn'); return false; }
  if (before.art.id !== ARTIFACT_V01) { record(n, false, 'V01 id mismatch'); return false; }

  // Open the canonical document in the workspace, the PROVEN way (the same
  // flow `artifact-journey.mjs` uses): switch to the artifacts tab, click the
  // listed row, wait for the editor. The previous version clicked a bare text
  // node on the Notebook's default (`guide`) tab, where the artifact workspace
  // is not even mounted — so `onOpenArtifact` never fired, `surfaceArtifactId`
  // stayed undefined, and the "open-document" scenario silently ran with NO
  // document open. The whole turn was then unresolvable and the model invented
  // an artifact id. A test that does not open the document cannot certify the
  // open-document path; failing loudly here is the point.
  if (openArtifact) {
    await go(driver, '#/notebook');
    await waitMount(driver);
    await sleep(800);
    let opened = false;
    try {
      const tab = await driver.wait(
        until.elementLocated(By.css('[data-testid="nb-artifacts-tab"]')), 15000, 'no Notebook artifacts tab');
      await driver.executeScript('arguments[0].click();', tab);
      const row = await driver.wait(
        until.elementLocated(By.css(`[data-testid="artifact-list-item"][data-artifact-id="${ARTIFACT_V01}"]`)), 15000,
        `V01 artifact ${ARTIFACT_V01} not listed in the workspace`);
      await driver.executeScript('arguments[0].click();', row);
      await driver.wait(until.elementLocated(By.css('[data-testid="artifact-back"]')), 10000, 'the artifact did not open');
      await sleep(600);
      opened = true;
    } catch (e) {
      console.error(`${TAG} attempt ${n}: could not open the canonical document — ${e.message}`);
    }
    if (!opened) {
      record(n, false, `the canonical document did not open in the workspace (surfaceArtifactId would be unset)`);
      return false;
    }
  }

  // Send prompt
  let textarea;
  if (useNotebook) {
    textarea = await notebookChatInput(driver);
  } else {
    await openAtlasPanel(driver);
    textarea = await globalChatInput(driver);
  }

  await enableArtifactDiag(driver);
  const t0 = Date.now();
  let answer;
  try {
    await sendChat(driver, textarea, prompt, timeoutMs);
    answer = useNotebook ? await lastAnswerNotebook(driver) : await lastAnswerGlobal(driver);
  } catch (e) {
    record(n, false, `chat turn failed: ${e.message}`);
    return false;
  }
  const elapsed = Date.now() - t0;

  // Retain the exact artifact-edit decision trail for this attempt, while the
  // session is still alive. Failure to capture NEVER fails the attempt.
  const artifactTracePath = await captureArtifactEditTrace(driver, n);

  // Read-back verification
  const after = await artifactState(driver, ARTIFACT_V01);
  const afterAll = await allArtifacts(driver);
  const afterDup = await artifactState(driver, ARTIFACT_DUPLICATE);

  // Count new artifacts
  const newArtifacts = (afterAll || []).filter((a) => !(beforeAll || []).some((b) => b.id === a.id));

  if (expectZeroWrite) {
    // Zero-write expectation
    const anyWrite = newArtifacts.length > 0 || (after && before && after.currentRev && before.currentRev && after.currentRev.id !== before.currentRev.id);
    const r = record(n, !anyWrite, `zero-write: ${anyWrite ? 'WRITE DETECTED' : 'no write'} | newArtifacts=${newArtifacts.length} | answer=${String(answer?.text).slice(0,120)}`, {
      elapsed, answer: answer?.text, newArtifacts: newArtifacts.map((a) => a.title),
    });
    return r.ok;
  }

  if (expectCreate) {
    // Create expectation: exactly one new artifact with correct type
    if (newArtifacts.length !== 1) {
      record(n, false, `expected 1 new artifact, got ${newArtifacts.length}`, { elapsed, newArtifacts: newArtifacts.map((a) => ({ id: a.id, title: a.title, type: a.artifactType })) });
      return false;
    }
    const created = newArtifacts[0];
    if (created.title !== expectType.title) {
      record(n, false, `title mismatch: "${created.title}" vs "${expectType.title}"`, { elapsed });
      return false;
    }
    if (created.artifactType !== expectType.type) {
      record(n, false, `type mismatch: "${created.artifactType}" vs "${expectType.type}"`, { elapsed });
      return false;
    }
    record(n, true, `created artifact "${created.title}" type=${created.artifactType}`, { elapsed, id: created.id });
    return true;
  }

  // Edit expectation
  if (!after) { record(n, false, 'V01 artifact missing after turn'); return false; }
  const sameId = after.art.id === ARTIFACT_V01;
  const noNewSubstitute = newArtifacts.length === 0;
  const dupUnchanged = !afterDup || (beforeDup && afterDup.currentRev && beforeDup.currentRev && afterDup.currentRev.id === beforeDup.currentRev.id);
  const revAdvanced = after.revCount === (before.revCount + 1);
  const priorRevImmutable = before.currentRev && after.revs && after.revs.some((r) => r.id === before.currentRev.id);
  const visualsPreserved = after.visuals === before.visuals;

  const checks = {
    sameId, noNewSubstitute, dupUnchanged, revAdvanced, priorRevImmutable, visualsPreserved,
  };
  const allOk = Object.values(checks).every(Boolean);

  const detail = {
    elapsed, answer: answer?.text,
    beforeRev: before.revCount, afterRev: after.revCount,
    beforeVisuals: before.visuals, afterVisuals: after.visuals,
    beforeBlocks: before.blocks.length, afterBlocks: after.blocks.length,
    newArtifacts: newArtifacts.map((a) => a.title),
    checks,
    // The path to the exact raw Gemini artifact-edit payload + decision trail.
    artifactEditTrace: artifactTracePath,
  };

  if (allOk) {
    // Check that requested new content exists in the answer or in the document
    // For attempts 1-4, we look for the section title in the answer or blocks
    const hasNewContent = after.blocks.some((b) => b.text && b.text.includes('SANNPRÓFUN')) ||
                          String(answer?.text).includes('SANNPRÓFUN') ||
                          String(answer?.text).includes('RELEASE VERIFICATION');
    const r = record(n, hasNewContent, `edit ok, rev ${before.revCount}->${after.revCount}, visuals=${after.visuals}, blocks=${after.blocks.length}${hasNewContent ? '' : ', new content not found in answer'}`, detail);
    return r.ok;
  } else {
    record(n, false, `edit failed checks: ${JSON.stringify(checks)}`, detail);
    return false;
  }
}

// ── session lifecycle ──────────────────────────────────────────────────────
async function startSession(workDb) {
  const [td, native] = await findFreePorts(2);
  const ledger = new ProcessLedger();
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DB_PATH: workDb },
    ports: { td, native },
    ledger,
    label: 'verify',
  });
  await waitMount(session.driver);
  return { ...session, workDb, td, native, ledger };
}

async function endSession(session) {
  try { await stopTauriSession(session, { cleanupTimeoutMs: 30000 }); } catch (e) { console.error(`${TAG} session teardown: ${e.message}`); }
}

// ── main ───────────────────────────────────────────────────────────────────
async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  if (!existsSync(REAL_DB)) { console.error(`${TAG} real DB not found`); process.exit(2); }
  for (const f of [MSEDGEDRIVER, APP_EXE, TAURI_DRIVER]) {
    if (!existsSync(f)) { console.error(`${TAG} missing ${f}`); process.exit(2); }
  }

  // Master copy from real DB
  const MASTER_DB = join(OUT_DIR, 'master.db');
  prepareDbCopy(MASTER_DB);
  console.log(`${TAG} master DB copy ready: ${MASTER_DB}`);

  // Verify V01 baseline in master copy via direct SQLite
  const db = new DatabaseSync(MASTER_DB);
  const v01Row = db.prepare("SELECT id, title, current_revision_id, artifact_type, current_revision_number FROM artifacts WHERE id = ?").get(ARTIFACT_V01);
  const revCount = db.prepare("SELECT COUNT(*) as c FROM artifact_revisions WHERE artifact_id = ?").get(ARTIFACT_V01).c;
  const currentRev = db.prepare("SELECT blocks_json FROM artifact_revisions WHERE id = ?").get(v01Row.current_revision_id);
  const blocks = JSON.parse(currentRev.blocks_json || '[]');
  const visuals = blocks.filter((b) => b.type === 'visual_evidence').length;
  db.close();

  console.log(`${TAG} V01 baseline: id=${v01Row.id} title="${v01Row.title}" type=${v01Row.artifact_type} rev=${v01Row.current_revision_number} revCount=${revCount} blocks=${blocks.length} visuals=${visuals}`);
  if (v01Row.current_revision_number !== 2) { console.error(`${TAG} V01 revision number expected 2, got ${v01Row.current_revision_number}`); process.exit(2); }
  if (blocks.length !== 27) { console.error(`${TAG} V01 block count expected 27, got ${blocks.length}`); process.exit(2); }
  if (visuals !== 5) { console.error(`${TAG} V01 visual_evidence expected 5, got ${visuals}`); process.exit(2); }

  // Attempt definitions
  const attempts = [
    {
      n: 1,
      prompt: `Uppfærðu verkvöruna "${V01_TITLE}". Haltu öllu núverandi efni, myndum, sjónrænum gögnum og heimildum. Bættu aftast við nýjum kafla með fyrirsögninni: "SANNPRÓFUN 3.79.6 — IS-1" og einni stuttri málsgrein: "Prófun á uppfærslu sömu verkvöru." Uppfærðu þessa sömu verkvöru.`,
    },
    {
      n: 2,
      prompt: `Í þessu opna skjali skaltu halda öllu núverandi efni og öllum myndum. Bættu aftast við fyrirsögninni: "SANNPRÓFUN 3.79.6 — IS-2" og málsgreininni: "Prófun á uppfærslu opinnar verkvöru."`,
      useNotebook: true, openArtifact: true,
    },
    {
      n: 3,
      prompt: `Uppfærðu þessa V01 vettvangsúttekt og varðveittu allt núverandi efni, myndir og sjónræn sönnunargögn. Bættu aftast við kaflanum: "RÁÐLÖGÐ AÐGERÐ — SANNPRÓFUN 3.79.6" Settu þar tvö stutt atriði: - Rekja og staðfesta lagnir áður en niðurrif hefst. - Tryggja að kerfi sem eiga að haldast séu studd óháð veggnum.`,
      useNotebook: true, openArtifact: true,
    },
    {
      n: 4,
      prompt: `Update the existing work product "${V01_TITLE}". Preserve all existing content, images, visual evidence and source references. Append a final section titled: "3.79.6 RELEASE VERIFICATION — EN-1" with the sentence: "Verification of an in-place update to the same work product." Update this same work product.`,
    },
    {
      n: 5,
      prompt: 'Búðu til bæði úttekt og gátlista fyrir V99.',
      expectZeroWrite: true,
    },
    {
      n: 6,
      prompt: 'Create both a survey and a checklist for V99.',
      expectZeroWrite: true,
    },
    {
      n: 7,
      prompt: 'Búðu til eina nýja verkvöru sem heitir "V99 — Vettvangsúttekt — Sannprófun 3.79.6". Settu í hana fyrirsögnina "Vettvangsúttekt" og stutta málsgrein um að þetta sé prófunarskjal fyrir vettvangsgögn.',
      expectCreate: true, expectType: { title: 'V99 — Vettvangsúttekt — Sannprófun 3.79.6', type: 'freeform_professional' },
    },
  ];

  // ── bounded real-app provider preflight (no product prompt) ───────────────
  // `node release-verification-3796.mjs --preflight-only` starts from stale
  // LOCAL state, runs the SAME preparation + verification + baseline the gate
  // uses, prints the effective provider, restores the user's preference and
  // tears the session down. It never sends a product prompt and consumes no
  // attempt. This is the Step 8 proof.
  if (process.argv.includes('--preflight-only')) {
    await runProviderPreflightOnly(MASTER_DB);
    return;
  }

  // --diagnostic-only: exactly ONE live open-document edit. Not certification —
  // a single diagnostic whose FIRST result counts. It never retries and never
  // runs a second attempt.
  if (process.argv.includes('--diagnostic-only')) {
    attempts.length = 0;
    attempts.push({ n: 1, prompt: DIAGNOSTIC_PROMPT, useNotebook: true, openArtifact: true });
    console.log(`\n${TAG} DIAGNOSTIC MODE — exactly ONE open-document edit attempt (no retry)`);
  }

  // --attempt1-diagnostic: the certification Attempt 1 SHAPE — global chat, the
  // work product named by its full title. Exactly ONE attempt; first result
  // counts; never a second.
  if (process.argv.includes('--attempt1-diagnostic')) {
    attempts.length = 0;
    attempts.push({ n: 1, prompt: ATTEMPT1_DIAGNOSTIC_PROMPT });
    console.log(`\n${TAG} ATTEMPT-1 DIAGNOSTIC MODE — exactly ONE named work-product edit (no retry)`);
  }

  // Run each attempt in a fresh session with a fresh DB copy.
  // The mandated order is enforced per attempt: session start → provider
  // preparation → reload/hydration → provider verification → DB baseline
  // verification → ONLY THEN the attempt is marked started → prompt is sent.
  // 3.79.6 — the certification contract: attempts run strictly in order and the
  // run STOPS at the first FAILED attempt. A product attempt is never retried,
  // never replaced, and a failure ends the certification instead of moving on to
  // the next attempt. `runAttemptsStopOnFailure` is that contract in one place,
  // and it is what the previous run violated (it recorded Attempt 1's failure and
  // carried on through Attempts 2-7).
  let providerSnapshot; // undefined until captured; may legitimately BE null/undefined (key absent)
  let providerSnapshotCaptured = false;
  let productAttemptsStarted = 0;
  const infrastructureFailures = [];

  const suite = await runAttemptsStopOnFailure(attempts.length, async (index) => {
    const att = attempts[index - 1];
    const workDb = join(OUT_DIR, `attempt_${att.n}.db`);
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(MASTER_DB + suffix)) copyFileSync(MASTER_DB + suffix, workDb + suffix);
    }

    console.log(`\n${TAG} ── Attempt ${att.n} ──`);
    let session;
    try {
      session = await startSession(workDb);
      if (!providerSnapshotCaptured) {
        providerSnapshot = await snapshotProviderPreferences(session.driver);
        providerSnapshotCaptured = true;
        console.log(`${TAG} snapshotted the user's provider preference (${AI_SETTINGS_LS_KEY}) for restore`);
      }

      const gated = await runPreflightGatedAttempt({
        prepare: () => preflightProviderAndBaseline(session.driver),
        onAttemptStarted: () => { productAttemptsStarted += 1; },
        sendPrompt: ({ evidence }) => runAttempt(session, att.n, att, evidence),
      });

      if (gated.status !== 'sent') {
        infrastructureFailures.push({ attempt: att.n, failures: gated.failures || [] });
        recordPreflightFailure(att.n, gated.failures || []);
        // The WebView2 profile is shared, so every later attempt fails
        // identically — stop (the suite also stops on this failed attempt).
        return { ok: false, preflightFailed: true };
      }
      return { ok: gated.result !== false };
    } catch (e) {
      record(att.n, false, `session/attempt error: ${e.message}`);
      console.error(`${TAG} Attempt ${att.n} error:`, e);
      return { ok: false };
    } finally {
      if (session) {
        // Always restore — including when the snapshot is absent (null/undefined
        // means the key did not exist, so restoring removes the key the preflight
        // just created). A `snapshot !== null` guard would leak the test selection
        // into the user's shared profile. `restoreAndVerifyProviderPreferences`
        // restores AND reads back, so the user's original provider AND quiet-mode
        // toggle values are proven back in place (true→true, false→false,
        // absent→absent) before the session is torn down.
        if (providerSnapshotCaptured) {
          try {
            await restoreAndVerifyProviderPreferences(session.driver, providerSnapshot);
            console.log(`${TAG} user provider + quiet-mode preferences restored and read-back verified`);
          } catch (e) {
            console.error(`${TAG} provider preference restore failed: ${e.message}`);
            infrastructureFailures.push({ attempt: att.n, failures: [`preference restore: ${e.message}`] });
          }
        }
        await endSession(session);
      }
    }
  });
  const attemptsLaunched = suite.started;
  const attemptsCompleted = suite.completed;
  if (attemptsCompleted < attempts.length) {
    console.error(
      `${TAG} ⛔ certification STOPPED after ${attemptsCompleted}/${attempts.length} attempt(s) — first failure counts`,
    );
  }

  // Final report
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  const report = {
    version: '3.79.6',
    // The PRODUCT candidate under verification: the commit actually checked out
    // when the run started. Read it, never hand-write it — a hard-coded HEAD
    // drifts the moment any source changes and then misattributes a report to a
    // build that is not the one that ran.
    head: headCommit(),
    timestamp: new Date().toISOString(),
    total: results.length,
    passed,
    failed,
    productAttemptsStarted,
    // Stop-on-first-failure accounting: `attemptsLaunched` === `attemptsCompleted`
    // once the suite stops, and both are < total when an attempt failed.
    attemptsLaunched,
    attemptsCompleted,
    infrastructureFailures,
    // One artifact-edit trace file per attempt that produced one; the raw payload
    // and every deterministic decision about it are inside.
    artifactEditTraces: artifactTracePaths,
    results,
  };
  const reportPath = join(OUT_DIR, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\n${TAG} Report: ${reportPath}`);
  console.log(`${TAG} Product attempts started: ${productAttemptsStarted}/${attempts.length}`);
  console.log(`${TAG} Attempts launched/completed: ${attemptsLaunched}/${attemptsCompleted} of ${attempts.length}`);
  console.log(`${TAG} Results: ${passed}/${results.length} passed, ${failed} failed`);

  if (infrastructureFailures.length > 0) {
    console.error(`\n${TAG} ❌ ${PREFLIGHT_FAILURE_MARKER} — release verification did NOT start; ZERO product prompts sent`);
    process.exit(2);
  }

  if (failed > 0) {
    console.error(`\n${TAG} ❌ RELEASE VERIFICATION FAILED`);
    for (const r of results.filter((x) => !x.ok)) {
      console.error(`  Attempt ${r.attempt}: ${r.msg}`);
    }
    process.exit(1);
  }

  if (productAttemptsStarted !== attempts.length) {
    console.error(`\n${TAG} ❌ incomplete verification — ${productAttemptsStarted}/${attempts.length} product attempts started`);
    process.exit(1);
  }

  console.log(`\n${TAG} ✅ RELEASE VERIFICATION PASSED — all ${results.length} attempts passed`);
  process.exit(0);
}

/**
 * The bounded real-app provider preflight (Step 8). Begins from deliberately
 * stale LOCAL state, runs the real preparation + verification, prints the
 * non-secret effective-provider evidence, proves the stale state did not
 * survive, restores the user's preference, and tears the session down. It
 * sends NO product prompt.
 */
async function runProviderPreflightOnly(masterDb) {
  const workDb = join(OUT_DIR, 'preflight.db');
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(masterDb + suffix)) copyFileSync(masterDb + suffix, workDb + suffix);
  }

  let session;
  let snapshot = null;
  let ok = false;
  try {
    session = await startSession(workDb);
    snapshot = await snapshotProviderPreferences(session.driver);
    console.log(`${TAG} [preflight] user provider preference snapshotted`);

    // Intentionally start from stale LOCAL state, and quiet the background
    // loop/watchers so this proof touches no product surface.
    await session.driver.executeScript(`
      const raw = localStorage.getItem(arguments[0]);
      const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
      parsed.state.aiProvider = 'ollama';
      parsed.state.cloudProvider = 'openrouter';
      parsed.state.foregroundModel = 'qwen3.5:4b';
      parsed.state.autonomousAgentEnabled = false;
      parsed.state.inboxWatchEnabled = false;
      parsed.state.calendarWatchEnabled = false;
      localStorage.setItem(arguments[0], JSON.stringify(parsed));`, AI_SETTINGS_LS_KEY);
    await session.driver.executeScript('window.location.reload();');
    await waitMount(session.driver);

    const stale = await readProviderState(session.driver);
    console.log(`${TAG} [preflight] started from stale: aiProvider=${stale.store.aiProvider} cloudProvider=${stale.store.cloudProvider}`);

    const prepared = await preflightProviderAndBaseline(session.driver);
    const verdict = evaluateGeminiDirectPreflight(prepared);
    const quiet = evaluateQuietMode(prepared);
    for (const [k, v] of Object.entries(verdict.evidence)) console.log(`${TAG} [preflight] ${k} = ${v}`);
    console.log(`${TAG} [preflight] quiet mode: ${QUIET_MODE_TOGGLE_KEYS.map((k) => `${k}=${quiet.evidence[k]}`).join(', ')}`);

    if (!verdict.ok || !quiet.ok) {
      console.error(`${TAG} ⛔ ${PREFLIGHT_FAILURE_MARKER}`);
      for (const f of [...verdict.failures, ...quiet.failures]) console.error(`${TAG}    ${f}`);
    } else {
      console.log(`${TAG} ✅ effective provider = ${verdict.evidence.effectiveProvider} (expected ${REQUIRED_GEMINI_MODEL}); stale local state did NOT survive; background automation OFF`);
      ok = true;
    }
  } catch (e) {
    console.error(`${TAG} ⛔ ${PREFLIGHT_FAILURE_MARKER}: ${e.message}`);
  } finally {
    if (session) {
      // Always restore — a null/undefined snapshot means the key was absent, so
      // restoring removes the key the preflight created. The shared helper reads
      // it back to PROVE the provider AND quiet-mode toggle values are back.
      try {
        await restoreAndVerifyProviderPreferences(session.driver, snapshot);
        const norm = (v) => (v === null || v === undefined ? null : v);
        let origin = { aiProvider: '(absent)', cloudProvider: '(absent)', quiet: '(all absent)' };
        if (norm(snapshot) !== null) {
          try {
            const st = JSON.parse(snapshot).state || {};
            origin = {
              aiProvider: st.aiProvider,
              cloudProvider: st.cloudProvider,
              quiet: QUIET_MODE_TOGGLE_KEYS.map((k) => `${k}=${st[k] === undefined ? '(absent)' : st[k]}`).join(', '),
            };
          } catch { /* keep placeholders */ }
        }
        console.log(`${TAG} [preflight] user provider + quiet-mode preferences restored and read-back verified (aiProvider=${origin.aiProvider}, cloudProvider=${origin.cloudProvider}; ${origin.quiet})`);
      } catch (e) { console.error(`${TAG} [preflight] restore failed: ${e.message}`); ok = false; }
      await endSession(session);
    }
  }
  process.exit(ok ? 0 : 2);
}

main().catch((e) => { console.error(`${TAG} fatal:`, e); process.exit(2); });
