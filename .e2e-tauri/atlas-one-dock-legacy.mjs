/**
 * ONE ATLAS production-gate rollback check.
 *
 * Boots a binary built WITHOUT `VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE`, while
 * `ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT` is false, and proves the Notebook
 * page renders the legacy EnhancedChatPanel - same conversation identity, same
 * seeded history - with no unified ATLAS surface.
 *
 * Set `GNN_LEGACY_ROOT` to an existing isolated root and `GNN_LEGACY_SEED=0` to
 * verify the OTHER direction: a conversation created by the unified
 * production-default surface is still restored by the rollback binary.
 *
 * Run:
 *   npx tauri build --no-bundle --target x86_64-pc-windows-gnu
 *   node .e2e-tauri/atlas-one-dock-legacy.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';

const { By, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const APP_EXE =
  process.env.GNN_LEGACY_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const ROOT = process.env.GNN_LEGACY_ROOT || join(os.tmpdir(), `gn_legacy_${process.pid}_${Date.now()}`);
const REUSE_ROOT = Boolean(process.env.GNN_LEGACY_ROOT);
const SEED = process.env.GNN_LEGACY_SEED !== '0';
const EVIDENCE =
  process.env.GNN_LEGACY_EVIDENCE_DIR ||
  join(REPO, 'docs', 'acceptance-evidence', '2026-10-30-one-atlas-production-activation');
const BUILD_MODE = process.env.GNN_LEGACY_BUILD_MODE || 'production-default-off release binary';
const EXPECT_MARK = process.env.GNN_LEGACY_EXPECT_MARK || 'LEGACY-ROLLBACK-HISTORY';
const EXPECT_ID = process.env.GNN_LEGACY_EXPECT_ID || '';
const MODEL = 'qwen3.5:4b';
const NOTEBOOK_NAME = process.env.GNN_LEGACY_EXPECT_NOTEBOOK || 'ONE ATLAS Legacy Notebook';
const PROJECT_NAME = process.env.GNN_LEGACY_EXPECT_PROJECT || 'ONE ATLAS Legacy Project';
const HISTORY_MARK = 'LEGACY-ROLLBACK-HISTORY';
const CITATION_MARK = 'LEGACY-ROLLBACK-CITATION';

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase();
}

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  binarySha256AtStart: existsSync(APP_EXE) ? sha256File(APP_EXE) : null,
  acceptanceBuildEnv: '(unset)',
  buildMode: BUILD_MODE,
  productionDefault:
    process.env.GNN_LEGACY_PRODUCTION_DEFAULT === 'true'
      ? true
      : process.env.GNN_LEGACY_PRODUCTION_DEFAULT === 'false'
        ? false
        : null,
  isolatedRoot: ROOT,
  reusedRoot: REUSE_ROOT,
  checks: results,
};

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function startMock() {
  const mock = { server: null, port: 0 };
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = String(req.url ?? '');
      const method = String(req.method ?? 'GET').toUpperCase();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
      if (url === '/health') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'ok' })); return; }
      if (url === '/slots') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify([{ id: 0, state: '0', n_ctx: 8192 }])); return; }
      if (url === '/props') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify({ model_path: 'Qwen3.5-4B-Q4_K_M.gguf', build_info: 'legacy-rollback' })); return; }
      if (url === '/v1/models') { res.writeHead(200, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] })); return; }
      res.writeHead(404, { ...cors, 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
    });
    server.listen(0, '127.0.0.1', () => {
      mock.server = server;
      mock.port = server.address().port;
      resolve(mock);
    });
  });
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
    cmd,
    args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function waitFor(predicate, timeoutMs, label, pollMs = 250) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (await predicate()) return true;
    } catch {
      /* retry */
    }
    await sleep(pollMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms: ${label}`);
}

async function main() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(MSEDGEDRIVER);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(TAURI_DRIVER);
  if (missing.length) {
    console.error('[legacy] NOT VERIFIED — missing:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }

  if (!REUSE_ROOT) {
    rmSync(ROOT, { recursive: true, force: true });
    mkdirSync(ROOT, { recursive: true });
  }
  mkdirSync(EVIDENCE, { recursive: true });
  const mock = await startMock();
  const before = collectProductionSnapshot();
  report.productionSnapshot = { before };
  let session = null;
  let fatal = null;

  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2'),
        GNN_LLAMA_BASE_URL: `http://127.0.0.1:${mock.port}`,
      },
      label: 'legacy',
      mountTimeoutMs: 90000,
    });
    const driver = session.driver;
    await waitFor(
      async () => await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"),
      90000,
      'app UI did not mount'
    );

    await invoke(driver, 'settings_update', {
      data: { aiProvider: 'ollama', autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false },
    });
    await driver.executeScript(`
      localStorage.setItem('gunnars-ai-settings', JSON.stringify({
        version: 34,
        state: { aiProvider: 'ollama', autonomousAgentEnabled: false, inboxWatchEnabled: false, calendarWatchEnabled: false }
      }));
      window.location.reload();
    `);
    await waitFor(
      async () => await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"),
      90000,
      'app UI did not remount'
    );
    await sleep(1200);

    if (SEED) {
      const project = await invoke(driver, 'project_create', { data: { name: PROJECT_NAME, status: 'active' } });
      const kb = await invoke(driver, 'knowledgebase_create', { data: { name: NOTEBOOK_NAME } });
      await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });
      // The SAME canonical identity both surfaces use, with legacy (id-less) rows.
      const conversationId = `nb_${kb.id}::${project.id}`;
      await invoke(driver, 'conversation_save', {
        data: {
          id: conversationId,
          projectId: project.id,
          title: 'ONE ATLAS legacy rollback',
          messages: [
            { role: 'user', kind: 'user', content: `${HISTORY_MARK} - hva segir skjalid?` },
            { role: 'assistant', kind: 'assistant', content: `${HISTORY_MARK} - svar visar i ${CITATION_MARK}.` },
          ],
        },
      });
    }

    await driver.executeScript("window.location.hash = '#/notebook';");
    await waitFor(
      async () => await driver.executeScript('return !!document.querySelector(\'[data-testid="notebook-legacy-chat-panel"]\');'),
      45000,
      'legacy Notebook panel did not render'
    );
    await waitFor(
      async () => (await driver.executeScript('return document.body ? document.body.innerText : "";')).includes(EXPECT_MARK),
      45000,
      'legacy history did not restore'
    );
    await sleep(700);

    const surfaces = await driver.executeScript(`
      const visible = (el) => {
        if (!el) return false;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
          r.left < window.innerWidth && r.top < window.innerHeight;
      };
      const dock = document.querySelector('[data-testid="notebook-atlas-dock"]');
      return {
        legacy: [...document.querySelectorAll('[data-testid="notebook-legacy-chat-panel"]')].filter(visible).length,
        unifiedInDock: dock
          ? [...dock.querySelectorAll('[data-testid="atlas-chat-surface"]')].filter(visible).length
          : 0,
        unifiedKindsAnywhere: [...document.querySelectorAll('[data-testid="atlas-chat-surface"]')]
          .map((el) => el.getAttribute('data-atlas-surface-kind')),
      };
    `);
    const text = await driver.executeScript('return document.body ? document.body.innerText : "";');
    check('production-default-off build renders the legacy Notebook panel', surfaces.legacy === 1, `legacy=${surfaces.legacy}`);
    check(
      'no unified Notebook ATLAS surface in the rollback build',
      surfaces.unifiedInDock === 0 && !surfaces.unifiedKindsAnywhere.includes('notebook'),
      `inDock=${surfaces.unifiedInDock} kinds=${surfaces.unifiedKindsAnywhere.join(',')}`
    );
    check(
      'legacy panel restores the existing conversation',
      text.includes(EXPECT_MARK) && (REUSE_ROOT || text.includes(CITATION_MARK))
    );
    check('legacy panel shows the Notebook and project context', text.includes(NOTEBOOK_NAME) && text.includes(PROJECT_NAME));
    if (EXPECT_ID) {
      const row = await invoke(driver, 'conversation_load', { id: EXPECT_ID });
      check(
        'the existing conversation is readable through the canonical IPC',
        Boolean(row) && Array.isArray(row.messages) && row.messages.length > 0,
        `${row?.messages?.length ?? 0} message(s)`
      );
    }

    const png = await driver.takeScreenshot();
    const shot = 'legacy-rollback-notebook.png';
    writeFileSync(join(EVIDENCE, shot), Buffer.from(png, 'base64'));
    report.evidenceFiles = [{ name: shot, at: new Date().toISOString(), binarySha256: sha256File(APP_EXE) }];

    const after = collectProductionSnapshot();
    const changed = compareProductionSnapshot(before, after);
    report.productionSnapshot.after = after;
    check(
      'production data/profile byte-identical',
      !changed.dataChanged && !changed.localChanged,
      changed.dataChanged ? 'production data changed' : changed.localChanged ? 'production profile changed' : ''
    );
  } catch (e) {
    fatal = e;
    console.error('[legacy] FATAL', e);
  } finally {
    if (session) await session.stop().catch(() => {});
    if (mock.server) await new Promise((resolve) => mock.server.close(resolve));
    report.binarySha256AtFinish = existsSync(APP_EXE) ? sha256File(APP_EXE) : null;
    check(
      'screenshot and JSON came from the same binary',
      Boolean(report.binarySha256AtStart) && report.binarySha256AtStart === report.binarySha256AtFinish,
      `${report.binarySha256AtStart} -> ${report.binarySha256AtFinish}`
    );
    writeFileSync(
      join(EVIDENCE, 'legacy-rollback.json'),
      JSON.stringify({ ...report, fatal: fatal ? String(fatal) : null, finishedAt: new Date().toISOString() }, null, 2)
    );
    if (REUSE_ROOT) {
      console.log(`[legacy] kept reused root: ${ROOT}`);
    } else {
      try {
        rmSync(ROOT, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n[legacy] ${passed}/${results.length} checks passed`);
  process.exit(fatal || results.some((r) => !r.ok) ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
