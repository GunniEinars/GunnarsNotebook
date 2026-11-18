import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { openTauriSession } from './lib/tauri-session.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_EXE = process.env.GNN_APP_EXE;
const ROOT = process.env.GNN_REDO_ROOT;
const DB_PATH = ROOT ? `${ROOT}\\database\\gunnars.db` : '';
const PROFILE = ROOT ? `${ROOT}\\webview2` : '';
const PROD_DB = join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const TAURI_DRIVER = join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase();

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1])).then((r) => cb({ ok: r })).catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function main() {
  if (!APP_EXE || !ROOT || !existsSync(APP_EXE) || !existsSync(DB_PATH)) throw new Error('APP_EXE and REDO_ROOT are required');
  const prodBefore = sha256(PROD_DB);
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: { GUNNARS_DATA_DIR: ROOT, GUNNARS_DB_PATH: DB_PATH, WEBVIEW2_USER_DATA_FOLDER: PROFILE },
    label: 'file-tools-restart',
    mountTimeoutMs: 180000,
  });
  const driver = session.driver;
  const out = { appExe: APP_EXE, root: ROOT, checks: [] };
  const check = (name, ok, detail = '') => { out.checks.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
  try {
    await driver.manage().window().setRect({ width: 2000, height: 1300, x: 0, y: 0 }).catch(() => {});
    const env = await invoke(driver, 'file_tools_environment');
    check('worker ready after restart', env?.packaged === true && env?.ok === true, JSON.stringify(env));
    const inspect = await invoke(driver, 'file_tools_execute', {
      data: {
        operation: 'pdf.inspect',
        projectId: 'ca000d1c-ef24-4a73-a7f2-62e052e24e48',
        sourceDocumentIds: ['6749b414-a5b9-41b8-bf98-e3bd1b6b6ce2'],
        params: {},
      },
    });
    check('real file operation works after restart', inspect?.ok === true, JSON.stringify(inspect).slice(0, 400));

    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    try {
      const one = (sql, ...p) => { const r = db.prepare(sql).get(...p); return r ? Object.values(r)[0] : null; };
      const docs = db.prepare('SELECT id,name,metadata FROM knowledge_base_documents WHERE knowledge_base_id=?').all('033c4f36-d045-4194-9732-df9a3bf5d62b').map((d) => {
        let m = {}; try { m = JSON.parse(d.metadata || '{}'); } catch {}
        return { id: d.id, name: d.name, path: m.libraryPath };
      });
      const generated = docs.filter((d) => d.path);
      out.docs = generated;
      check('generated UAT files still exist on disk', generated.every((d) => existsSync(d.path)), `${generated.length}/${docs.length}`);
      check('Work Products persist after restart', one('SELECT count(*) FROM artifacts WHERE project_id=?', 'ca000d1c-ef24-4a73-a7f2-62e052e24e48') >= 9, String(one('SELECT count(*) FROM artifacts WHERE project_id=?', 'ca000d1c-ef24-4a73-a7f2-62e052e24e48')));
      check('artifact revisions persist', one('SELECT count(*) FROM artifact_revisions') >= 9, String(one('SELECT count(*) FROM artifact_revisions')));
      check('Atlas conversations persist', one('SELECT count(*) FROM ai_conversations') >= 1, String(one('SELECT count(*) FROM ai_conversations')));
      const s = db.prepare('SELECT ai_provider,cloud_provider,deepseek_model FROM settings LIMIT 1').get();
      out.settings = s;
      check('cloud model selection persists', s?.ai_provider === 'openrouter' && s?.cloud_provider === 'deepseek' && s?.deepseek_model === 'deepseek-flash', JSON.stringify(s));
      const project = db.prepare('SELECT id,name FROM projects WHERE id=?').get('ca000d1c-ef24-4a73-a7f2-62e052e24e48');
      check('synthetic UAT project persists', project?.name === 'E2E G10 - Professional files (synthetic)', JSON.stringify(project));
    } finally { db.close(); }
    const prodAfter = sha256(PROD_DB);
    check('production database unchanged', prodBefore === prodAfter, `${prodBefore} -> ${prodAfter}`);
    out.production = { before: prodBefore, after: prodAfter };
  } finally {
    try { await session.stop(); } catch {}
  }
  writeFileSync(join(ROOT, 'restart-check.json'), JSON.stringify(out, null, 2));
  const failed = out.checks.filter((c) => !c.ok);
  console.log(`[restart] ${failed.length === 0 ? 'PASS' : 'FAIL'} ${out.checks.length - failed.length}/${out.checks.length}`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(e?.stack || e); process.exit(1); });
