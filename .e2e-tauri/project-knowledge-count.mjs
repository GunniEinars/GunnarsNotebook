/**
 * Project Knowledge document-count acceptance (2026-11-06).
 *
 * The confirmed post-upgrade defect: `project_get_linked_knowledge_bases`
 * returned `document_count: 0` for a linked notebook even while the Notebook
 * page listed its documents. This harness drives the REAL built binary and the
 * REAL Project Detail → Knowledge tab, on a disposable data root, and asserts
 * the count the user sees is the authoritative `knowledge_base_documents` count
 * — populated, empty, unlinked and cross-project.
 *
 * The fixture is synthetic. No production database, profile or provider is
 * touched. No model is called.
 *
 * Run: node .e2e-tauri/project-knowledge-count.mjs
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, installSessionAbortGuard, sleep } from './lib/tauri-session.mjs';

const { By, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[project-knowledge-count]';
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const RUN_DIR = join(os.tmpdir(), `gn_project_knowledge_count_${process.pid}_${Date.now()}`);
const DB_PATH = join(RUN_DIR, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(RUN_DIR, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-06-post-upgrade-stabilization');

const PROJECT_A = 'PK Count Project Alpha';
const PROJECT_B = 'PK Count Project Beta';
const KB_POPULATED = 'PK Alpha populated';
const KB_EMPTY = 'PK Alpha empty';
const KB_BETA = 'PK Beta populated';
const KB_UNLINKED = 'PK Unlinked';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedDataRoot: RUN_DIR,
  isolatedDb: DB_PATH,
  isolatedWebviewProfile: WEBVIEW_PROFILE,
  fixture: { PROJECT_A, PROJECT_B, KB_POPULATED, KB_EMPTY, KB_BETA, KB_UNLINKED },
  checks: results,
  counts: {},
};

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${TAG} ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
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
    cmd,
    args,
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

async function go(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(300);
}

async function bodyText(driver) {
  return driver.executeScript('return document.body.innerText;');
}

async function clickKnowledgeTab(driver) {
  const tab = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//button[@role='tab' and (contains(normalize-space(.), 'Þekking') or contains(normalize-space(.), 'Knowledge'))]",
      ),
    ),
    20000,
    'Knowledge tab not found',
  );
  // The tab label carries the linked-notebook count. Wait for the project's
  // linked knowledge bases to land before switching, so the panel is rendered
  // with data rather than an empty first paint.
  await waitFor(
    async () => {
      const label = await tab.getText();
      return /\b[1-9]\d*\b/.test(label);
    },
    20000,
    'Knowledge tab never showed a loaded linked-notebook count',
  );
  console.log(`${TAG} tab: ${await tab.getText()}`);
  try {
    await tab.click();
  } catch {
    await driver.executeScript('arguments[0].click();', tab);
  }
  try {
    await waitFor(
      async () => {
        const text = await bodyText(driver);
        return text.includes('Tengd söfn') || text.includes('Linked Libraries');
      },
      25000,
      'Knowledge panel did not render',
    );
  } catch (e) {
    const text = await bodyText(driver);
    console.error(`${TAG} Knowledge panel timeout; body text follows:\n${text.slice(0, 4000)}`);
    throw e;
  }
}

async function linkedSectionText(driver) {
  const heading = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//h3[contains(normalize-space(.), 'Tengd söfn') or contains(normalize-space(.), 'Linked Libraries')]",
      ),
    ),
    10000,
    'Linked Libraries heading not found',
  );
  const section = await heading.findElement(By.xpath('..'));
  return section.getText();
}

async function countTextFor(driver, kbName) {
  const el = await driver.wait(
    until.elementLocated(By.xpath(`//h4[normalize-space(.)=${JSON.stringify(kbName)}]/following-sibling::p[1]`)),
    10000,
    `document count for "${kbName}" not rendered`,
  );
  return (await el.getText()).trim();
}

function saysCount(text, n) {
  return new RegExp(`(^|\\s)${n}\\s+(skjöl|skjal|documents?|document)(\\s|$)`, 'i').test(text);
}

async function main() {
  preflight();
  installSessionAbortGuard();
  mkdirSync(join(RUN_DIR, 'database'), { recursive: true });
  mkdirSync(WEBVIEW_PROFILE, { recursive: true });

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: RUN_DIR,
        WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
        // Nothing here may reach a real provider or the machine's real model.
        GNN_LLAMA_BASE_URL: 'http://127.0.0.1:9',
        GNN_VISION_BASE_URL: 'http://127.0.0.1:9',
      },
      label: 'project-knowledge-count',
      mountTimeoutMs: 90000,
    });
    const driver = session.driver;

    await waitFor(
      async () =>
        await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        ),
      60000,
      'app UI did not mount',
    );

    // ── seed through the app's own IPC (canonical rows only) ────────────────
    const alpha = await invoke(driver, 'project_create', { data: { name: PROJECT_A, status: 'active' } });
    const beta = await invoke(driver, 'project_create', { data: { name: PROJECT_B, status: 'active' } });
    check('seed-projects', !!alpha.id && !!beta.id && alpha.id !== beta.id, 'two canonical projects');

    const kbPopulated = await invoke(driver, 'knowledgebase_create', { data: { name: KB_POPULATED } });
    const kbEmpty = await invoke(driver, 'knowledgebase_create', { data: { name: KB_EMPTY } });
    const kbBeta = await invoke(driver, 'knowledgebase_create', { data: { name: KB_BETA } });
    const kbUnlinked = await invoke(driver, 'knowledgebase_create', { data: { name: KB_UNLINKED } });

    for (const name of ['Alpha one.pdf', 'Alpha two.pdf']) {
      await invoke(driver, 'knowledgebase_add_document', {
        data: { knowledgeBaseId: kbPopulated.id, name, type: 'text', content: `${name} synthetic content` },
      });
    }
    await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbBeta.id, name: 'Beta one.pdf', type: 'text', content: 'Beta synthetic content' },
    });
    await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbUnlinked.id, name: 'Unlinked one.pdf', type: 'text', content: 'Unlinked synthetic content' },
    });

    await invoke(driver, 'project_link_knowledge_base', { projectId: alpha.id, knowledgeBaseId: kbPopulated.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: alpha.id, knowledgeBaseId: kbEmpty.id });
    await invoke(driver, 'project_link_knowledge_base', { projectId: beta.id, knowledgeBaseId: kbBeta.id });

    // ── the command contract (what the UI reads) ────────────────────────────
    const alphaLinked = await invoke(driver, 'project_get_linked_knowledge_bases', { id: alpha.id });
    const betaLinked = await invoke(driver, 'project_get_linked_knowledge_bases', { id: beta.id });
    const byId = (rows) => Object.fromEntries((rows || []).map((kb) => [kb.id, kb.documentCount]));
    report.counts.alphaLinked = byId(alphaLinked);
    report.counts.betaLinked = byId(betaLinked);

    check(
      'ipc-populated',
      byId(alphaLinked)[kbPopulated.id] === 2,
      `populated linked notebook documentCount=${byId(alphaLinked)[kbPopulated.id]} (expected 2)`,
    );
    check(
      'ipc-empty',
      byId(alphaLinked)[kbEmpty.id] === 0,
      `empty linked notebook documentCount=${byId(alphaLinked)[kbEmpty.id]} (expected 0)`,
    );
    check(
      'ipc-isolation',
      !(kbBeta.id in byId(alphaLinked)) && !(kbUnlinked.id in byId(alphaLinked)),
      'Alpha does not return Beta-only or unlinked notebooks',
    );
    check(
      'ipc-beta',
      byId(betaLinked)[kbBeta.id] === 1,
      `Beta's linked notebook documentCount=${byId(betaLinked)[kbBeta.id]} (expected 1)`,
    );

    // ── REAL UI: Project Detail → Knowledge tab ─────────────────────────────
    await go(driver, `#/projects/${alpha.id}`);
    await waitFor(async () => (await bodyText(driver)).includes(PROJECT_A), 20000, 'project A page did not render');
    await clickKnowledgeTab(driver);

    const populatedText = await countTextFor(driver, KB_POPULATED);
    const emptyText = await countTextFor(driver, KB_EMPTY);
    report.counts.uiPopulated = populatedText;
    report.counts.uiEmpty = emptyText;
    check('ui-populated', saysCount(populatedText, 2), `Knowledge tab shows "${populatedText}" for the populated notebook`);
    check('ui-empty', saysCount(emptyText, 0), `Knowledge tab shows "${emptyText}" for the empty notebook`);

    const alphaLinkedText = await linkedSectionText(driver);
    check('ui-linked-section-has-alpha', alphaLinkedText.includes(KB_POPULATED), 'Linked Libraries names the populated notebook');
    check(
      'ui-linked-section-isolated',
      !alphaLinkedText.includes(KB_BETA) && !alphaLinkedText.includes(KB_UNLINKED),
      'Alpha\'s Linked Libraries never lists a Beta-only or unlinked notebook',
    );

    // ── re-read: navigating away and back re-derives the same count ─────────
    await go(driver, '#/projects');
    await sleep(500);
    await go(driver, `#/projects/${alpha.id}`);
    await waitFor(async () => (await bodyText(driver)).includes(PROJECT_A), 20000, 'project A page did not re-render');
    await clickKnowledgeTab(driver);
    const populatedAgain = await countTextFor(driver, KB_POPULATED);
    report.counts.uiPopulatedAfterNavigation = populatedAgain;
    check('ui-re-read', saysCount(populatedAgain, 2), `count survives navigation: "${populatedAgain}"`);

    // ── Project B's own knowledge tab ───────────────────────────────────────
    await go(driver, `#/projects/${beta.id}`);
    await waitFor(async () => (await bodyText(driver)).includes(PROJECT_B), 20000, 'project B page did not render');
    await clickKnowledgeTab(driver);
    const betaText = await countTextFor(driver, KB_BETA);
    report.counts.uiBeta = betaText;
    check('ui-beta', saysCount(betaText, 1), `Beta's Knowledge tab shows "${betaText}" for its one-document notebook`);
    const betaLinkedText = await linkedSectionText(driver);
    check('ui-beta-isolation', !betaLinkedText.includes(KB_POPULATED), 'Beta\'s Linked Libraries never lists Alpha\'s notebook');

    const failed = results.filter((r) => !r.ok);
    report.finishedAt = new Date().toISOString();
    report.assertions = results.length;
    report.failures = failed.length;
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(
      join(EVIDENCE_DIR, 'project-knowledge-count-native.json'),
      `${JSON.stringify(report, null, 2)}\n`,
      'utf8',
    );
    console.log(`${TAG} ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  } finally {
    try {
      if (session) await session.stop({ cleanupTimeoutMs: 20000 });
    } catch {
      /* teardown is best-effort */
    }
    try {
      rmSync(RUN_DIR, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* disposable root */
    }
  }
}

main().catch((err) => {
  console.error(`${TAG} FATAL`, err);
  process.exitCode = 1;
});
