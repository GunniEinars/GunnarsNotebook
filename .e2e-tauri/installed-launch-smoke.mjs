/**
 * ONE ATLAS 3.79.52-rc.1 — installed launch smoke.
 *
 * Boots the INSTALLED application against a disposable VACUUM copy of the real
 * production database and verifies that the Dashboard and every existing project
 * page open without a load-error state. No model, mailbox or register write is
 * performed. The production database is hashed before and after.
 *
 * Run:
 *   $env:GNN_APP_EXE='C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe';
 *   node .e2e-tauri/installed-launch-smoke.mjs
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep, stopTauriSession } from './lib/tauri-session.mjs';
import { neutraliseOutbound } from './neutralise-outbound.mjs';

const { By, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const APP_EXE = process.env.GNN_APP_EXE;
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const PROD_DB = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const PROD_SALT = join(process.env.APPDATA ?? '', 'gunnars-notebook', '.encryption_salt');
const ROOT = join(os.tmpdir(), `gn_launch_smoke_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const OUT_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-12-one-atlas-3.79.52-rc.1-install');
const OUT_PATH = process.env.GNN_LAUNCH_SMOKE_OUT || join(OUT_DIR, 'installed-launch-smoke.json');

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
function sha256(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();
}
function openDb() {
  return new DatabaseSync(DB_PATH, { readOnly: true });
}

async function main() {
  if (!APP_EXE || !existsSync(APP_EXE)) throw new Error(`missing app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) throw new Error('missing tauri-driver');
  if (!existsSync(MSEDGEDRIVER)) throw new Error('missing msedgedriver');
  if (!existsSync(PROD_DB)) throw new Error('missing production database');

  const prodBefore = sha256(PROD_DB);
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  const src = new DatabaseSync(PROD_DB, { readOnly: true });
  try {
    src.exec(`VACUUM INTO '${DB_PATH.replace(/'/g, "''")}'`);
  } finally {
    src.close();
  }
  copyFileSync(PROD_SALT, join(ROOT, '.encryption_salt'));
  neutraliseOutbound(DB_PATH, (m) => console.log(`[launch] ${m}`));
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec("UPDATE settings SET ai_provider = 'ollama', backup_enabled = 0");
  } finally {
    db.close();
  }
  const ro = openDb();
  const projects = ro.prepare('SELECT id, name FROM projects ORDER BY name').all();
  ro.close();

  let session = null;
  const report = { kind: 'installed-launch-smoke', startedAt: new Date().toISOString(), appExe: APP_EXE, dataRoot: ROOT, projects, checks, production: { before: prodBefore } };
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT, GUNNARS_DB_PATH: DB_PATH, WEBVIEW2_USER_DATA_FOLDER: PROFILE },
      label: 'launch-smoke',
      mountTimeoutMs: 240000,
    });
    const driver = session.driver;
    try {
      await driver.manage().window().setRect({ width: 1600, height: 1000, x: 0, y: 0 });
    } catch {
      /* best effort */
    }
    await driver.executeScript("window.location.hash = '#/';");
    await driver.wait(until.elementLocated(By.css('[data-testid="morning-briefing"]')), 120000, 'Dashboard morning briefing did not render');
    await sleep(1500);
    const dashboardText = await driver.executeScript('return document.body.innerText || "";');
    check('dashboard: the morning briefing renders', true);
    check('dashboard: no load-error state is shown', !/Failed to (load|fetch)|Something went wrong|error loading/i.test(dashboardText), dashboardText.slice(0, 200));
    check('dashboard: real work is present', /G9|Ölgerðin|Menningarhús|task|verkefni/i.test(dashboardText), `${dashboardText.length} chars`);

    for (const p of projects) {
      await driver.executeScript(`window.location.hash = ${JSON.stringify(`#/projects/${p.id}`)};`);
      await driver.wait(until.elementLocated(By.css('[data-testid="project-page"]')), 60000, `project page ${p.name} did not mount`);
      await sleep(1500);
      await driver.wait(async () => {
        const t = await driver.executeScript('return document.body.innerText || "";');
        return t.includes(p.name);
      }, 60000, `project ${p.name} did not render`);
      const t = await driver.executeScript('return document.body.innerText || "";');
      check(`project opens: ${p.name}`, t.includes(p.name), `${t.length} chars`);
      check(`project has no load-error state: ${p.name}`, !/Failed to (load|fetch)|Something went wrong|error loading/i.test(t), '');
    }

    const prodAfter = sha256(PROD_DB);
    report.production.after = prodAfter;
    check('production: the live database is byte-identical', prodBefore === prodAfter, `${prodBefore} -> ${prodAfter}`);
  } finally {
    report.finishedAt = new Date().toISOString();
    report.verdict = checks.every((c) => c.ok) ? 'PASS' : 'FAIL';
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
    console.log(`[launch] ${report.verdict}: ${checks.filter((c) => c.ok).length}/${checks.length}`);
    console.log(`[launch] report: ${OUT_PATH}`);
    try {
      await stopTauriSession(session, { cleanupTimeoutMs: 30000 });
    } catch {
      /* best effort */
    }
  }
  if (report.verdict !== 'PASS') process.exitCode = 1;
}

main().catch((e) => {
  console.error(`[launch] FAILED: ${e?.stack || e}`);
  process.exit(1);
});
