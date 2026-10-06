/**
 * v3.79.21 — TEST-PROVIDER CREDENTIAL CIPHERTEXT INTEGRITY.
 *
 * Proves the isolated `GUNNARS_TEST_PROVIDER_KEY` override is PROCESS-MEMORY ONLY:
 * booting the real built app with it active must not change a single persisted
 * provider credential ciphertext, and must not touch the production database.
 *
 * Deterministic and key-independent — a bogus (never-logged) override key is
 * enough, because the claim is "nothing is persisted", not "the provider worked".
 *
 * Env:
 *   GUNNARS_TEST_PROVIDER=gemini
 *   GUNNARS_TEST_PROVIDER_KEY=<any non-empty isolated key>   (never logged)
 *   GUNNARS_TEST_PROVIDER_MODEL=gemini-3.1-flash-lite
 *
 * What it checks:
 *   1. the override is genuinely ACTIVE on the isolated root (provider + hasKey);
 *   2. every credential ciphertext in the working copy is byte-identical
 *      before/after — open_router_api_key, gemini_api_key, anthropic_api_key,
 *      openai_api_key, deepseek_api_key;
 *   3. the override key value is absent from the persisted database bytes;
 *   4. the PRODUCTION database file is unchanged.
 *
 * Usage: node .e2e-tauri/atlas-acceptance-test-provider-integrity.mjs
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { openTauriSession } from './lib/tauri-session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[test-provider-integrity]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const REAL_DB = join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const ROOT = join(os.tmpdir(), `gn_test_provider_integrity_${process.pid}_${Date.now()}`);
const WORK_DB = join(ROOT, 'work.db');
const OUT_DIR = join(os.tmpdir(), `gn_test_provider_integrity_out_${process.pid}`);

const PROVIDER = process.env.GUNNARS_TEST_PROVIDER || '';
const KEY = process.env.GUNNARS_TEST_PROVIDER_KEY || '';
const MODEL = process.env.GUNNARS_TEST_PROVIDER_MODEL || 'gemini-3.1-flash-lite';

const CRED_COLUMNS = ['open_router_api_key', 'gemini_api_key', 'anthropic_api_key', 'openai_api_key', 'deepseek_api_key'];
const sha256 = (b) => createHash('sha256').update(b).digest('hex').toUpperCase();

const report = { startedAt: new Date().toISOString(), checks: [], before: {}, after: {}, productionBefore: null, productionAfter: null };
const failures = [];
function check(step, ok, message) {
  report.checks.push({ step, ok: !!ok, message });
  if (ok) console.log(`${TAG}   OK ${step}: ${message}`);
  else { failures.push(`[${step}] ${message}`); console.error(`${TAG}   XX ${step}: ${message}`); }
  return !!ok;
}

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

function readCiphertexts(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare(`SELECT ${CRED_COLUMNS.join(', ')} FROM settings LIMIT 1`).get();
    return row || {};
  } finally { db.close(); }
}

async function main() {
  if (!existsSync(APP_EXE)) { console.error(`${TAG} missing built app`); process.exit(2); }
  if (!existsSync(MSEDGEDRIVER)) { console.error(`${TAG} missing msedgedriver`); process.exit(2); }
  if (!existsSync(REAL_DB)) { console.error(`${TAG} no live database at ${REAL_DB}`); process.exit(2); }
  if (PROVIDER !== 'gemini') { console.error(`${TAG} GUNNARS_TEST_PROVIDER must be "gemini" (got "${PROVIDER}")`); process.exit(2); }
  if (!KEY) { console.error(`${TAG} GUNNARS_TEST_PROVIDER_KEY is required (never logged)`); process.exit(2); }
  console.log(`${TAG} provider=gemini model=${MODEL} key=<set,${KEY.length} chars>`);

  mkdirSync(ROOT, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(REAL_DB + suffix)) copyFileSync(REAL_DB + suffix, WORK_DB + suffix);
  }
  const productionBefore = sha256(readFileSync(REAL_DB));
  report.productionBefore = productionBefore;
  report.before = readCiphertexts(WORK_DB);

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2'),
        GUNNARS_DB_PATH: WORK_DB,
        GUNNARS_TEST_PROVIDER: PROVIDER,
        GUNNARS_TEST_PROVIDER_KEY: KEY,
        GUNNARS_TEST_PROVIDER_MODEL: MODEL,
      },
      label: 'test-provider-integrity', mountTimeoutMs: 90000,
    });
    const driver = session.driver;
    await driver.wait(async () => { try { return await driver.executeScript("const r=document.getElementById('root');return !!r && r.innerText.trim().length>0;"); } catch { return false; } }, 90000, 'app UI did not mount');

    const override = await invoke(driver, 'system_test_provider_status', {});
    report.override = override;
    check('1-override-active', override?.active === true && override?.provider === 'gemini' && override?.hasKey === true,
      `the isolated test-provider override is ACTIVE (provider=${override?.provider}, hasKey=${override?.hasKey}) — so the run really exercised it`);

    // Give the app a moment to finish its boot writes, then compare the stored
    // ciphertexts. A re-encrypt (a persist of the override key, or a re-save of
    // settings under the fresh salt) would change at least one column.
    await new Promise((r) => setTimeout(r, 4000));
    report.after = readCiphertexts(WORK_DB);

    const changed = CRED_COLUMNS.filter((c) => String(report.before[c] ?? '\u0000') !== String(report.after[c] ?? '\u0000'));
    check('2-ciphertexts-unchanged', changed.length === 0,
      changed.length === 0
        ? 'NO stored provider credential ciphertext changed (open_router, gemini, anthropic, openai, deepseek)'
        : `changed columns: ${changed.join(', ')}`);
    check('2-key-not-persisted', CRED_COLUMNS.every((c) => !String(report.after[c] ?? '').includes(KEY)),
      'the override key value is NOT present in any stored credential');

    const workBytes = readFileSync(WORK_DB);
    check('3-key-absent-from-db-bytes', !workBytes.includes(Buffer.from(KEY, 'utf8')),
      'the override key plaintext is absent from the persisted database bytes');

    const productionAfter = sha256(readFileSync(REAL_DB));
    report.productionAfter = productionAfter;
    check('4-production-db-unchanged', productionBefore === productionAfter,
      `the production database file is byte-identical (${productionAfter.slice(0, 12)}…)`);
  } catch (err) {
    failures.push(`[fatal] ${err && err.stack ? err.stack : err}`);
    console.error(`${TAG} fatal: ${err && err.stack ? err.stack : err}`);
  } finally {
    try { if (session) await session.stop(); } catch { /* best effort */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  report.failures = failures;
  mkdirSync(OUT_DIR, { recursive: true });
  // Never include ciphertext VALUES in the report — only equality facts.
  report.before = Object.fromEntries(CRED_COLUMNS.map((c) => [c, report.before[c] == null ? null : 'present']));
  report.after = Object.fromEntries(CRED_COLUMNS.map((c) => [c, report.after[c] == null ? null : 'present']));
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n${TAG} checks=${report.checks.length} failures=${failures.length} report=${join(OUT_DIR, 'report.json')}`);
  if (failures.length) { console.error(`${TAG} FAILED:\n- ${failures.join('\n- ')}`); process.exit(1); }
  console.log(`${TAG} ALL PASSED`);
}

main();
