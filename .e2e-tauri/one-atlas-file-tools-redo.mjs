/**
 * Supplementary cross-format / image-annotation retry on the INSTALLED 3.79.44
 * binary, using the disposable root from the live file-tools run.
 *
 * The primary live run recorded a compound cross-format request that produced
 * no files on the first turn. This run asks for the same outcomes as explicit,
 * separate user requests against the same synthetic project and sources, and
 * records what was actually created. It does not modify production data.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { findConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { readLatestAssistant } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;
const APP_EXE = process.env.GNN_APP_EXE;
const ROOT = process.env.GNN_REDO_ROOT;
const DB_PATH = ROOT ? `${ROOT}\\database\\gunnars.db` : '';
const PROFILE = ROOT ? `${ROOT}\\webview2` : '';
const PROJECT = 'E2E G10 - Professional files (synthetic)';
const PROJECT_ID = 'ca000d1c-ef24-4a73-a7f2-62e052e24e48';
const KB_ID = '033c4f36-d045-4194-9732-df9a3bf5d62b';
const REPORT = `${ROOT}\\supplement-cross-format.json`;
const turns = [];
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: !!ok, detail: String(detail ?? '') }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); }
function sha256(p) { return createHash('sha256').update(readFileSync(p)).digest('hex'); }
function docs() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try { return db.prepare("SELECT id,name,metadata FROM knowledge_base_documents WHERE knowledge_base_id = ? ORDER BY created_at, id").all(KB_ID); }
  finally { db.close(); }
}
function meta(row) { try { return JSON.parse(row.metadata || '{}'); } catch { return {}; } }
async function navigateToProject(driver) {
  await driver.executeScript(`window.location.hash = '#/projects/${PROJECT_ID}';`);
  await driver.wait(until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(PROJECT)})]`)), 30000, 'project page did not render');
  await sleep(1000);
}
async function visibleChatInput(driver) {
  for (const node of await driver.findElements(By.css('textarea'))) { try { if (await node.isDisplayed()) return node; } catch {} }
  return driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat input missing');
}
async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await visibleChatInput(driver);
  await driver.wait(until.elementIsVisible(ta), 15000, 'chat input not visible');
}
async function sendTurn(driver, text, { timeoutMs = 600000 } = {}) {
  let ta = null; let ready = false;
  for (let attempt = 0; attempt < 4 && !ready; attempt += 1) {
    try {
      ta = await visibleChatInput(driver);
      await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
      await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].focus(); arguments[0].click();', ta);
      if ((await ta.getAttribute('disabled')) === null) ready = true;
    } catch { await sleep(800); }
  }
  if (!ready) throw new Error('the chat input never became interactable');
  await sleep(150);
  await driver.executeScript(`const ta = arguments[0], value = arguments[1];
     const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
     setter.call(ta, value); ta.dispatchEvent(new Event('input', { bubbles: true }));`, ta, text);
  await sleep(120);
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 15000, message: 'the turn did not start' });
  const consents = [];
  const deadline = Date.now() + timeoutMs;
  while (true) {
    ta = null;
    for (const node of await driver.findElements(By.css('textarea'))) { try { if (await node.isDisplayed()) { ta = node; break; } } catch {} }
    if (await findConsentBar(driver)) {
      const answered = await resolveConsentThroughUi(driver, { expected: { provider: 'deepseek', model: 'deepseek-flash' }, decision: 'conversation' });
      consents.push(answered); continue;
    }
    if (ta && (await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error(`turn did not finish within ${timeoutMs}ms`);
    await sleep(350);
  }
  await sleep(1800);
  const answer = String(readLatestAssistant(DB_PATH)?.content ?? '');
  const record = { text, consents: consents.length, answer };
  turns.push(record);
  console.log(`[redo] turn: ${answer.slice(0, 300)}`);
  return record;
}
async function newDocument(sinceIds) {
  const list = docs().filter((d) => !sinceIds.has(d.id));
  return list.map((d) => ({ id: d.id, name: d.name, nameLower: String(d.name).toLowerCase(), meta: meta(d) }));
}
async function main() {
  if (!APP_EXE || !ROOT || !existsSync(APP_EXE) || !existsSync(DB_PATH)) throw new Error('APP_EXE, REDO_ROOT and database are required');
  const HERE = dirname(fileURLToPath(import.meta.url));
  const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
  const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
  const session = await openTauriSession({ appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER, env: { GUNNARS_DATA_DIR: ROOT, GUNNARS_DB_PATH: DB_PATH, WEBVIEW2_USER_DATA_FOLDER: PROFILE }, label: 'redo', mountTimeoutMs: 180000 });
  let driver = session.driver;
  try {
    await driver.manage().window().setRect({ width: 2400, height: 1500, x: 0, y: 0 }).catch(() => {});
    await navigateToProject(driver);
    await openAtlas(driver);
    let since = new Set(docs().map((d) => d.id));

    // Office products first (xlsx provides the cost source, then Word, then PDF).
    await sendTurn(driver, 'Búðu til Excel-vinnubók sem heitir „Kostnaður – samantekt“ í verkefninu. Notaðu kostnaðarliðina úr „Upprunaleg kostnaðaráætlun.xlsx“ og settu formúlu fyrir samtals. Vistaðu sem .xlsx í verkefninu.');
    let fresh = await newDocument(since);
    const xlsx = fresh.find((d) => d.nameLower.endsWith('.xlsx'));
    check('redo excel: a new xlsx was filed', !!xlsx, JSON.stringify(fresh.map((d) => d.name)));
    if (xlsx) since.add(xlsx.id);

    await sendTurn(driver, 'Búðu til Word-skjal sem heitir „Stöðuskýrsla – samantekt“ í verkefninu. Notaðu efnið úr „Upprunaleg skýrsla.docx“ og „Upprunaleg kostnaðaráætlun.xlsx“: stutt stöðusamantekt með inngangi og tveimur punktum. Vistaðu sem .docx í verkefninu.');
    fresh = await newDocument(since);
    const docx = fresh.find((d) => d.nameLower.endsWith('.docx'));
    check('redo word: a new docx was filed', !!docx, JSON.stringify(fresh.map((d) => d.name)));
    if (docx) since.add(docx.id);

    await sendTurn(driver, docx ? `Búðu til PDF-afrit af „${docx.name}“ og vistaðu það í verkefninu.` : 'Búðu til PDF-afrit af Word-samantektinni og vistaðu það í verkefninu.');
    fresh = await newDocument(since);
    const pdf = fresh.find((d) => d.nameLower.endsWith('.pdf'));
    check('redo pdf: a new pdf was filed', !!pdf, JSON.stringify(fresh.map((d) => d.name)));
    if (pdf) since.add(pdf.id);

    // Image: request the frame explicitly and no text.
    await sendTurn(driver, 'Merktu myndina „Ljósmynd.png“ með rauðum ramma 40 pixlum innan við jaðar hennar. Ekki setja texta. Vistaðu merktu myndina í verkefninu.');
    fresh = await newDocument(since);
    const png = fresh.find((d) => d.nameLower.endsWith('.png'));
    check('redo image: a new png was filed', !!png, JSON.stringify(fresh.map((d) => d.name)));
    if (png) since.add(png.id);

    const out = {};
    for (const d of [xlsx, docx, pdf, png].filter(Boolean)) {
      const path = String(d.meta?.libraryPath ?? '');
      out[d.name] = { id: d.id, path, exists: !!path && existsSync(path), sha256: path && existsSync(path) ? sha256(path) : null };
    }
    const report = { kind: 'one-atlas-file-tools-redo', appExe: APP_EXE, root: ROOT, turns, checks, outputs: out, createdAt: new Date().toISOString() };
    writeFileSync(REPORT, JSON.stringify(report, null, 2));
    console.log(`[redo] report ${REPORT}`);
  } finally {
    try { await session.stop(); } catch {}
  }
  const failed = checks.filter((c) => !c.ok);
  console.log(`[redo] ${failed.length === 0 ? 'PASS' : 'FAIL'} ${checks.length - failed.length}/${checks.length}`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(e?.stack || e); process.exit(1); });
