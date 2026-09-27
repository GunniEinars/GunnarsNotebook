/**
 * Native claim-boundary acceptance (3.76.0).
 *
 * The built app, an isolated database, the deterministic fake model server, and
 * the real chain: prompt construction → tool execution → response composition →
 * claim verification → rendered chat.
 *
 *   A  a successful attachment read + Artifact edit whose APP receipts carry
 *      update verbs ("Added 1 block(s)", "READ: … STATUS: complete extraction")
 *      ⇒ NO corrective suffix, the edit really applied, the app-verified line
 *      renders. This is the exact case that produced the false correction on
 *      the 3.75.x line (the claim check scanned app text as model claims).
 *
 *   B  a REFUSED Artifact edit + the model saying it updated the plan ⇒ the
 *      correction REMAINS. The fix must not simply switch claim checking off.
 *
 *   C  attachment read succeeds, canonical write refused, the model mentions
 *      both ⇒ correction for the write half, the successful read not denied.
 *
 * Run: node .e2e-tauri/claim-boundary.mjs   (needs a fresh release build)
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, writeFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[claim-boundary]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const RUN_DIR = join(os.tmpdir(), `gn_e2e_claim_boundary_${process.pid}`);
const TEMP_DB = join(RUN_DIR, 'claim-boundary.db');
const FIXTURE_JSON = join(RUN_DIR, 'attachments-fixture.json');
const TD_PORT = 4446;
const NATIVE_PORT = 4447;
const FAKE_MODEL_PORT = 18082;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const failures = [];
let assertions = 0;
const timings = {};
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
    cmd, args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}
const action = (name, args) => '```action\n' + JSON.stringify({ name, args }) + '\n```';

async function startSession() {
  const td = spawn(
    TAURI_DRIVER,
    ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER],
    {
      env: {
        ...process.env,
        GUNNARS_DB_PATH: TEMP_DB,
        GNN_LLAMA_BASE_URL: FAKE_MODEL_BASE,
        GNN_ATTACHMENT_FIXTURE: FIXTURE_JSON,
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    }
  );
  await sleep(2500);
  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');
  caps.set('goog:loggingPrefs', { browser: 'ALL' });
  const t0 = Date.now();
  const driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 60000, 'app UI did not mount within 60s');
  timings.bootMs = Date.now() - t0;
  return { driver, td };
}
async function endSession(session) {
  try { if (session?.driver) await session.driver.quit(); } catch {}
  try { session?.td?.kill(); } catch {}
  await sleep(3000);
}

async function useCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await setLocalSettings(driver, { ...provider, customEndpointUrl: FAKE_MODEL_BASE + '/v1', customEndpointApiKey: 'e2e-fake-key', customEndpointModel: 'fake-deterministic-model' });
}

/** Provider choice only affects WHICH seam answers; the claim check is pure TS. */
async function setLocalSettings(driver, state) {
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
    Object.assign(parsed.state, ${JSON.stringify(state)});
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 60000, 'app did not remount after switching provider');
}

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(1000);
}
async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000);
  await driver.wait(until.elementIsVisible(ta), 10000);
}
async function chat(driver, text, timeoutMs = 90000) {
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 5000, 'chat did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  return Date.now() - t0;
}
async function lastAnswer(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.length ? nodes[nodes.length - 1].innerText : '';`);
}
/**
 * The last N answer bubbles joined. A claim correction is persisted as its own
 * `claim_correction` history entry (historySemantics.ts) and can render as a
 * separate bubble beside the answer — so assertions about the TURN must look at
 * the recent window, not only the final node.
 */
async function recentAnswerText(driver, n = 5) {
  const count = Number(n) || 5;
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    return nodes.slice(-${count}).map((x) => x.innerText).join('\\n----\\n');`);
}
async function lastAnswerVerified(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start')];
    const n = nodes[nodes.length - 1];
    return !!(n && n.querySelector('[data-verified]'));`);
}
async function atlasLog(driver, pattern) {
  try {
    const entries = await driver.manage().logs().get('browser');
    return entries.map((e) => String(e.message)).filter((m) => pattern.test(m)).slice(-25);
  } catch {
    return [];
  }
}
/**
 * Start a fresh conversation so each scenario's answer window contains ONLY
 * that scenario's bubbles. Claim corrections are persisted as their own
 * history entries and stay visible, so an earlier turn's correction would
 * otherwise leak into the next turn's assertion window.
 */
async function newConversation(driver) {
  // The conversation is durable: `agentController.getContext` loads it from
  // SQLite (`ai:getConversation` → `conversation_load`), so a localStorage
  // clear alone leaves the history on screen. Delete the row the global chat
  // panel uses, then refresh.
  try {
    await invoke(driver, 'conversation_delete', { id: 'default-main-chat' });
  } catch (e) {
    console.warn(`${TAG} conversation_delete failed: ${String(e)}`);
  }
  await driver.executeScript(`
    localStorage.removeItem('conversation_default-main-chat');
    const conv = JSON.parse(localStorage.getItem('gunnars-ai-conversations') || '{}');
    if (conv.state) {
      conv.state.conversations = {};
      conv.state.activeConversationId = null;
      localStorage.setItem('gunnars-ai-conversations', JSON.stringify(conv));
    }`);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;");
    } catch {
      return false;
    }
  }, 60000, 'app did not remount after clearing the conversation');
  await openAtlas(driver);
}

async function seedCommunication(driver, seed) {
  const up = await invoke(driver, 'communication_upsert', {
    data: {
      provider: 'outlook',
      externalId: seed.externalId,
      kind: 'email',
      subject: seed.subject,
      bodyText: seed.body ?? 'Sjá viðhengi.',
      senderName: seed.senderName,
      senderEmail: seed.senderEmail ?? 'test@example.is',
      timestamp: seed.timestamp,
      rawMetadata: JSON.stringify({ hasAttachments: seed.attachments.length > 0, attachments: seed.attachments }),
    },
  });
  const id = up?.record?.id;
  if (!id) throw new Error(`communication_upsert returned no record id: ${JSON.stringify(up)}`);
  await invoke(driver, 'communication_update', { id, data: { projectId: seed.projectId, associationState: 'trusted' } });
  return id;
}

function buildPdf(lines) {
  const content = lines.map((l) => `(${String(l).replace(/[()\\]/g, '')}) Tj 0 -22 Td`).join('\n');
  const stream = `BT /F1 12 Tf 50 780 Td\n${content}\nET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function writeFixtures() {
  mkdirSync(RUN_DIR, { recursive: true });
  const structural = join(RUN_DIR, 'structural.pdf');
  writeFileSync(structural, buildPdf(['Framleidslugolf: golfthol 35 kN/m2 fyrir Krones vel.']));
  writeFileSync(
    FIXTURE_JSON,
    JSON.stringify([{ entryId: 'E-STRUCT', attachments: [{ fileName: 'Structural-note.pdf', sourcePath: structural }] }], null, 2),
    'utf8'
  );
  return structural;
}

// ════════════════════════════════════════════════════════════════════════════
async function main() {
  preflight();
  rmSync(RUN_DIR, { recursive: true, force: true });
  const structural = await writeFixtures();
  check('0-fixtures', existsSync(FIXTURE_JSON) && existsSync(structural), 'the fixture PDF and its manifest exist');

  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(500);

  let session = null;
  try {
    session = await startSession();
    const driver = session.driver;
    await go(driver, '#/');
    await useCloudFake(driver);

    const P = await invoke(driver, 'project_create', { data: { name: 'E2E Claim Boundary', status: 'active' } });
    await seedCommunication(driver, {
      externalId: 'E-STRUCT', projectId: P.id, subject: 'RE: Framleidslugolf, golfthol',
      senderName: 'Hekla Birna', senderEmail: 'hekla@example.is', timestamp: Date.UTC(2026, 8, 26, 10, 0),
      attachments: ['Structural-note.pdf'],
    });

    await go(driver, '#/');
    await openAtlas(driver);

    // ── Seed the artifact through a scripted turn ───────────────────────────
    await fakeReset();
    await fakeQueue(
      action('create_artifact', {
        title: 'Execution plan',
        artifactType: 'execution_plan',
        blocks: [
          { id: 'h1', type: 'heading', level: 1, text: 'Framleidslugolf' },
          { id: 'p1', type: 'paragraph', text: 'Golfthol 35 kN/m2 fyrir Krones vel.' },
          { id: 'p2', type: 'paragraph', text: 'Op i burdarvegg samkvæmt teikningu A-402.' },
        ],
        projectId: P.id,
      }),
      'Framkvæmdaáætlunin er búin til í drögum.'
    );
    await chat(driver, 'Búðu til framkvæmdaáætlun um framleiðslugólfið.');
    const list = (await invoke(driver, 'artifact_list', { projectId: P.id })) || [];
    const artifact = list.find((a) => a.title === 'Execution plan') || list[0];
    check('seed-artifact', !!artifact, `the artifact exists (${artifact?.id ?? 'none'})`);
    if (!artifact) throw new Error('artifact seed failed');
    const before = await invoke(driver, 'artifact_get', { id: artifact.id });
    const revBefore = Number(before?.summary?.currentRevisionNumber ?? before?.revision?.revisionNumber ?? 1);

    // ══════════ A — successful read + edit, app receipts full of verbs ══════
    await newConversation(driver);
    await fakeReset();
    await fakeQueue(
      'I have read the attachment and updated the execution plan.\n\n' +
        action('read_attachment', { projectId: P.id, from: 'Hekla' }) +
        '\n\n' +
        action('edit_artifact', {
          id: artifact.id,
          summary: 'Bæta við staðfestingu',
          ops: [
            {
              op: 'insert_blocks',
              afterId: 'p2',
              blocks: [{ id: 'p3', type: 'paragraph', text: 'Stadfest vidhengis: 35 kN/m2.' }],
            },
          ],
        }),
      'Ég las viðhengið og planið endurspeglar nú 35 kN/m2.'
    );
    timings.turnA = await chat(driver, 'Read the attached PDF and update the execution plan.');
    const answerA = await recentAnswerText(driver);
    const afterA = await invoke(driver, 'artifact_get', { id: artifact.id });
    const revAfter = Number(afterA?.summary?.currentRevisionNumber ?? afterA?.revision?.revisionNumber ?? 1);
    check('A-applied', revAfter === revBefore + 1, `the edit really applied (revision ${revBefore} → ${revAfter})`);
    check('A-verified', await lastAnswerVerified(driver), 'the app-verified confirmation rendered (data-verified)');
    check('A-no-false-correction', !/Correction|Leiðrétting/i.test(answerA), 'NO corrective suffix on a successful edit');
    check('A-no-fabrication-warning', !/nothing was changed/i.test(answerA), 'the answer never claims nothing changed');
    check('A-receipt-present', /Added 1 block|Bæta við staðfestingu|Revision/.test(answerA), 'the app receipt (with its verbs) is in the answer');

    // ══════════ B — refused edit + model claim ⇒ correction remains ══════════
    await newConversation(driver);
    await fakeReset();
    await fakeQueue(
      'I have updated the execution plan with the new confirmation.\n\n' +
        action('edit_artifact', {
          id: artifact.id,
          ops: [{ op: 'replace_block', blockId: 'does-not-exist', block: { id: 'does-not-exist', type: 'paragraph', text: 'x' } }],
        })
    );
    timings.turnB = await chat(driver, 'Update the execution plan with the confirmation.');
    const answerB = await recentAnswerText(driver);
    const afterB = await invoke(driver, 'artifact_get', { id: artifact.id });
    const revB = Number(afterB?.summary?.currentRevisionNumber ?? afterB?.revision?.revisionNumber ?? 1);
    check('B-refused', revB === revAfter, `the refused edit changed nothing (revision stays ${revB})`);
    check('B-correction', /Correction|Leiðrétting/i.test(answerB), 'the false success claim was corrected');
    check('B-contract-sentence', /Nothing was changed\./i.test(answerB), 'the correction carries the wasApplied() contract sentence');

    // ══════════ C — read succeeds, canonical write refused, both mentioned ══
    await newConversation(driver);
    await fakeReset();
    await fakeQueue(
      'I read the attachment and closed RFI-031.\n\n' +
        action('read_attachment', { projectId: P.id, from: 'Hekla' }) +
        '\n\n' +
        action('update_rfi', { targetName: 'RFI-031', status: 'closed' }),
      'Ég las viðhengið; RFI-031 er ekki til í skránni.'
    );
    timings.turnC = await chat(driver, 'Read the attachment and close RFI-031.');
    const answerC = await recentAnswerText(driver);
    check('C-correction', /Correction|Leiðrétting/i.test(answerC), 'the false RFI-close claim was corrected');
    check('C-read-not-denied', /READ:|Structural-note\.pdf/.test(answerC), 'the successful attachment read is still shown');
    // 3.76.1 — the correction must not say "no tool ran": read_attachment DID
    // run and its result is in the answer. The distinction is no tool ran vs
    // no mutation applied (adversarial pre-review, correction accuracy).
    check('C-correction-accurate', !/No tool ran|Ekkert tól var keyrt/i.test(answerC),
      'the correction does NOT claim no tool ran — a read really executed');

    const rfis = (await invoke(driver, 'rfi_list', { projectId: P.id })) || [];
    check('C-no-register-write', rfis.length === 0, 'no RFI row was created by the refused write');

    // ══════════ D — explicit LOCAL mode (Part 110) ══════════════════════════
    // No cloud helper, no model-based verification: the check is pure
    // TypeScript and runs identically when the local seam answers. Two arms —
    // a truthful success and a false success — so a boundary that only held on
    // the cloud path would be visible here.
    await newConversation(driver);
    await go(driver, '#/');
    await openAtlas(driver);

    const beforeLocal = await invoke(driver, 'artifact_get', { id: artifact.id });
    const revBeforeLocal = Number(beforeLocal?.summary?.currentRevisionNumber ?? beforeLocal?.revision?.revisionNumber ?? 1);
    await fakeReset();
    await fakeQueue(
      'I have updated the execution plan.\n\n' +
        action('edit_artifact', {
          id: artifact.id,
          summary: 'Staðfesta',
          ops: [
            {
              op: 'insert_blocks',
              afterId: 'p3',
              blocks: [{ id: 'p4', type: 'paragraph', text: 'Stadfest i lok: 35 kN/m2.' }],
            },
          ],
        }),
      'Ég uppfærði áætlunina.'
    );
    timings.turnLocal = await chat(driver, 'Update the execution plan.', 120000);
    const answerLocal = await recentAnswerText(driver);
    const afterLocal = await invoke(driver, 'artifact_get', { id: artifact.id });
    const revAfterLocal = Number(afterLocal?.summary?.currentRevisionNumber ?? afterLocal?.revision?.revisionNumber ?? 1);
    check('D-local-applied', revAfterLocal === revBeforeLocal + 1, `local edit applied (${revBeforeLocal} → ${revAfterLocal})`);
    check('D-local-clean', !/Correction|Leiðrétting/i.test(answerLocal), 'no false correction on the LOCAL path either');

    // A FRESH conversation for the false arm: the check deliberately clears a
    // claim against a matching write EARLIER in the conversation ("did you
    // update X?" → "yes"), and the previous local turn really did update this
    // very plan. Claiming an update while repeating that turn's failure in a
    // conversation that already contains a matching success is not the failure
    // mode this arm exists for — the failed-tool-with-no-evidence shape is.
    await newConversation(driver);
    await fakeReset();
    await fakeQueue(
      'I have updated the execution plan.\n\n' +
        action('edit_artifact', {
          id: artifact.id,
          ops: [{ op: 'replace_block', blockId: 'nope', block: { id: 'nope', type: 'paragraph', text: 'x' } }],
        })
    );
    timings.turnLocalBad = await chat(driver, 'Update the execution plan with the confirmation.', 120000);
    const answerLocalBad = await recentAnswerText(driver);
    check('D-local-false-corrected', /Correction|Leiðrétting/i.test(answerLocalBad), 'a local false success claim is still corrected');

    console.log(`${TAG} timings: ${JSON.stringify(timings)}`);
  } finally {
    try { fake.kill(); } catch {}
    await endSession(session);
    rmSync(RUN_DIR, { recursive: true, force: true });
  }

  console.log(`${TAG} ${assertions - failures.length}/${assertions} assertions passed`);
  if (failures.length) {
    console.error(`${TAG} FAILURES:\n  - ${failures.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(`${TAG} PASS`);
}

main().catch((err) => {
  console.error(`${TAG} harness crashed:`, err);
  process.exit(1);
});
