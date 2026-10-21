/**
 * v3.79.30 FINAL ACCEPTANCE — native human-approval surfaces.
 *
 * Narrow, synthetic, isolated. Proves through the REAL built application:
 *
 *   B1. `publish_artifact` REJECT writes no publication.
 *   B2. `publish_artifact` APPROVE writes exactly one; a double click cannot
 *       execute the same approval twice; a process restart still shows exactly
 *       one publication and no pending request.
 *   B3. `folder_delete` REJECT leaves the target and its control sibling.
 *   B4. `folder_delete` APPROVE removes ONLY the target.
 *   C.  The same `folder_delete` approval initiated from Notebook Atlas renders
 *       the SAME ApprovalCard inside the notebook chat, and reject/approve match
 *       Global Atlas.
 *
 * Only the model's choice is scripted (fake-model-server.mjs). Every layer above
 * the model boundary is the production code path. Data is a throwaway root.
 *
 * Run: node .e2e-tauri/atlas-master-final-approvals.mjs
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_atlas_final_${process.pid}`);
const PROJECT_FOLDER = join(ROOT, 'attached-project-folder');
const LIBRARY_ROOT = join(ROOT, 'library');

const FAKE_MODEL_PORT = 18083;
const FAKE_MODEL_BASE = `http://127.0.0.1:${FAKE_MODEL_PORT}`;
const FOLDER_ONLY = process.argv.includes('--folder-only');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = [];
let assertionCount = 0;
function check(scenario, condition, message) {
  assertionCount += 1;
  if (!condition) {
    failures.push(`[${scenario}] ${message}`);
    console.error(`[atlas-final-approvals]   FAIL ${scenario}: ${message}`);
  } else {
    console.log(`[atlas-final-approvals]   PASS ${scenario}: ${message}`);
  }
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build the release first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[atlas-final-approvals] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean).sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[atlas-final-approvals] driver/runtime MAJOR mismatch: ${driverVer} vs ${runtimeVer}`);
      process.exit(2);
    }
    console.log(`[atlas-final-approvals] driver ${driverVer} vs WebView2 ${runtimeVer} OK`);
  } catch (err) {
    console.warn(`[atlas-final-approvals] could not verify versions: ${err.message}`);
  }
}

async function invoke(driver, cmd, args) {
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

async function fakeQueue(...responses) {
  await fetch(`${FAKE_MODEL_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ responses }),
  });
}
async function fakeReset() {
  await fetch(`${FAKE_MODEL_BASE}/__test__/reset`, { method: 'POST' });
}

async function applyCloudFake(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state = parsed.state || {};
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(FAKE_MODEL_BASE + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    parsed.state.aiTrustLevel = 'supervised';
    parsed.state.userPresence = 'atDesk';
    // The background loop is not under test and must not consume the scripted
    // model queue (a Morning Brief at boot did exactly that on a restart).
    parsed.state.autonomousAgentEnabled = false;
    parsed.state.inboxWatchEnabled = false;
    parsed.state.calendarWatchEnabled = false;
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await driver.wait(async () => {
    try {
      return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
    } catch { return false; }
  }, 60000, 'app did not remount after the provider switch');
  const effective = await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const s = raw ? (JSON.parse(raw).state || {}) : {};
    return { aiProvider: s.aiProvider, cloudProvider: s.cloudProvider, hasEndpoint: !!s.customEndpointUrl, presence: s.userPresence };
  `);
  if (effective.aiProvider !== 'openrouter' || !effective.hasEndpoint) {
    throw new Error(`provider switch did not take: ${JSON.stringify(effective)}`);
  }
  const assets = await driver.executeScript(
    "return performance.getEntriesByType('resource').map(e => e.name).filter(n => /index-.*\\.js|Notebook-.*\\.js/.test(n));"
  );
  console.log('[atlas-final-approvals] loaded bundle assets: ' + JSON.stringify(assets));
  return effective;
}

function actionBlock(responseText, toolName, args) {
  return `${responseText}\n\`\`\`action\n${JSON.stringify({ name: toolName, args })}\n\`\`\``;
}

async function openAtlasPanel(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 15000, 'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat textarea not found');
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea not visible');
}

async function sendChatMessage(driver, text, { timeoutMs = 90000 } = {}) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(textarea), 10000, 'chat textarea not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, { timeoutMs: 8000, message: 'chat did not start' });
  await driver.wait(async () => {
    const state = await driver.executeScript(
      "const t = document.querySelector('textarea'); return t ? { disabled: t.disabled } : null;"
    );
    return !!state && !state.disabled;
  }, timeoutMs, 'chat turn did not finish');
}

async function sendNotebookMessage(driver, text, { timeoutMs = 90000 } = {}) {
  const textarea = await driver.findElement(By.css('textarea[aria-label="Chat message input"]'));
  await driver.wait(until.elementIsVisible(textarea), 15000, 'notebook chat textarea not visible');
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(200);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, { timeoutMs: 8000, message: 'notebook chat did not start' });
  await driver.wait(async () => {
    const state = await driver.executeScript(
      "const t = document.querySelector('textarea[aria-label=\"Chat message input\"]'); return t ? { disabled: t.disabled } : null;"
    );
    return !!state && !state.disabled;
  }, timeoutMs, 'notebook chat turn did not finish');
}

async function waitForApprovalCard(driver, timeoutMs = 30000, scope = null) {
  try {
    let approve = null;
    await driver.wait(async () => {
      const nodes = scope
        ? await scope.findElements(By.css('[data-testid="approval-approve"]'))
        : await driver.findElements(By.css('[data-testid="approval-approve"]'));
      if (nodes.length > 0) {
        approve = nodes[0];
        return true;
      }
      return false;
    }, timeoutMs, 'approval card did not render');
    await driver.wait(until.elementIsVisible(approve), timeoutMs, 'approval card is not visible');
    return approve;
  } catch (err) {
    let text = '';
    try {
      const turns = await driver.findElements(By.xpath(
        "//div[contains(concat(' ', normalize-space(@class), ' '), ' justify-start ') " +
        "and contains(concat(' ', normalize-space(@class), ' '), ' gap-3 ')]",
      ));
      text = turns.length ? await turns[turns.length - 1].getText() : '';
    } catch { /* noop */ }
    console.error('[atlas-final-approvals]   (diagnostic) last assistant turn: ' + text);
    try {
      const users = await driver.findElements(By.xpath(
        "//div[contains(concat(' ', normalize-space(@class), ' '), ' justify-end ') " +
        "and contains(concat(' ', normalize-space(@class), ' '), ' gap-3 ')]",
      ));
      const tail = users.slice(-3);
      for (const u of tail) console.error('[atlas-final-approvals]   (diagnostic) user turn: ' + (await u.getText()));
      console.error(`[atlas-final-approvals]   (diagnostic) user turns: ${users.length}`);
    } catch { /* noop */ }
    try {
      const details = await driver.findElements(By.css('[data-testid="tool-call-summary-details"]'));
      if (details.length) console.error('[atlas-final-approvals]   (diagnostic) tool details: ' + (await details[details.length - 1].getText()));
    } catch { /* noop */ }
    try {
      console.error('[atlas-final-approvals]   (diagnostic) queue: ' + JSON.stringify(await invoke(driver, 'agent_approval_list')));
    } catch { /* noop */ }
    throw err;
  }
}

async function clickWhenReady(driver, testid, scope = null) {
  let el = null;
  await driver.wait(async () => {
    const nodes = scope
      ? await scope.findElements(By.css(`[data-testid="${testid}"]`))
      : await driver.findElements(By.css(`[data-testid="${testid}"]`));
    if (nodes.length > 0) {
      el = nodes[0];
      return true;
    }
    return false;
  }, 15000, `${testid} not found`);
  await driver.wait(until.elementIsVisible(el), 15000, `${testid} not visible`);
  await driver.executeScript('arguments[0].click();', el);
}

async function waitForCardGone(driver, timeoutMs = 30000) {
  try {
    await driver.wait(async () => {
      try {
        const nodes = await driver.findElements(By.css('[data-testid="approval-approve"]'));
        return nodes.length === 0;
      } catch { return true; }
    }, timeoutMs, 'approval card did not disappear');
  } catch (err) {
    try {
      console.error('[atlas-final-approvals]   (diagnostic) queue: ' + JSON.stringify(await invoke(driver, 'agent_approval_list')));
    } catch { /* noop */ }
    try {
      const toast = await driver.findElements(By.css('[data-testid="toast-viewport"]'));
      if (toast.length) console.error('[atlas-final-approvals]   (diagnostic) toasts: ' + (await toast[0].getText()));
    } catch { /* noop */ }
    throw err;
  }
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    15000, `ProjectDetail did not render for "${projectName}"`,
  );
}

async function navigateToNotebook(driver) {
  await driver.executeScript("window.location.hash = '#/notebook';");
  await driver.wait(
    until.elementLocated(By.css('textarea[aria-label="Chat message input"]')),
    30000, 'Notebook Atlas chat did not render',
  );
}

function publicationCount(rows) {
  return Array.isArray(rows) ? rows.length : 0;
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(PROJECT_FOLDER, { recursive: true });
  mkdirSync(LIBRARY_ROOT, { recursive: true });

  const folderTarget = join(PROJECT_FOLDER, 'E2E-DELETE-TARGET');
  const folderControl = join(PROJECT_FOLDER, 'E2E-KEEP-CONTROL');
  mkdirSync(folderTarget, { recursive: true });
  mkdirSync(folderControl, { recursive: true });
  writeFileSync(join(folderTarget, 'payload.txt'), 'synthetic target payload');
  writeFileSync(join(folderControl, 'keep.txt'), 'synthetic control payload');

  const notebookTarget = join(PROJECT_FOLDER, 'E2E-NOTEBOOK-DELETE');
  const notebookControl = join(PROJECT_FOLDER, 'E2E-NOTEBOOK-KEEP');
  mkdirSync(notebookTarget, { recursive: true });
  mkdirSync(notebookControl, { recursive: true });
  writeFileSync(join(notebookTarget, 'payload.txt'), 'synthetic notebook target payload');
  writeFileSync(join(notebookControl, 'keep.txt'), 'synthetic notebook control payload');

  console.log('[atlas-final-approvals] starting fake model server ...');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_MODEL_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session;
  try {
    console.log('[atlas-final-approvals] launching isolated app ...');
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: { GUNNARS_DATA_DIR: ROOT },
      label: 'atlas-final-approvals-1',
      mountTimeoutMs: 120000,
    });
    let driver = session.driver;
    await applyCloudFake(driver);

    const project = await invoke(driver, 'project_create', {
      data: {
        name: 'E2E Final Approvals (disposable)',
        status: 'active',
        metadata: { attachedFolder: PROJECT_FOLDER },
      },
    });
    check('setup', !!project?.id, 'isolated project created with an attached folder');
    // Which spelling does Tauri actually bind for `system_fs_delete`'s
    // `root_folder` parameter? The renderer adapter does NOT rewrite this key,
    // so this is the difference between the sandbox root arriving and being
    // silently dropped to `None`.
    {
      const probeCamel = join(PROJECT_FOLDER, 'PROBE-CAMEL');
      const probeSnake = join(PROJECT_FOLDER, 'PROBE-SNAKE');
      mkdirSync(probeCamel, { recursive: true });
      mkdirSync(probeSnake, { recursive: true });
      await invoke(driver, 'system_fs_delete', { path: probeCamel, rootFolder: PROJECT_FOLDER }).catch(() => {});
      await invoke(driver, 'system_fs_delete', { path: probeSnake, root_folder: PROJECT_FOLDER }).catch(() => {});
      check('setup', !existsSync(probeCamel), 'system_fs_delete binds the camelCase rootFolder argument');
      check('setup', existsSync(probeSnake), 'the snake_case spelling is NOT bound (the renderer must send rootFolder)');
    }
    const controlProject = await invoke(driver, 'project_create', {
      data: { name: 'E2E Final Approvals OTHER', status: 'active' },
    });
    check('setup', !!controlProject?.id, 'unrelated control project created');

    const artifact = await invoke(driver, 'artifact_create', {
      data: {
        projectId: project.id,
        title: 'E2E-PUBLISH — Formleg skýrsla',
        artifactType: 'freeform_professional',
        templateKey: '',
        blocks: [
          { id: 'blk_h1', type: 'heading', level: 1, text: 'E2E-PUBLISH' },
          { id: 'blk_p1', type: 'paragraph', text: 'Synthetic acceptance content for the publication approval gate.' },
        ],
        sourceManifest: [{ sourceType: 'project', sourceId: project.id, label: project.name }],
        createdBy: 'e2e-acceptance',
      },
    });
    check('setup', !!artifact?.summary?.id, 'synthetic Work Product created');
    const artifactId = artifact?.summary?.id;

    await navigateToProject(driver, project.id, project.name);
    await openAtlasPanel(driver);

    // ── B1 — publish REJECT writes nothing ───────────────────────────────
    {
    if (!FOLDER_ONLY) {
    const S = 'B1-publish-reject';
      await fakeReset();
      await fakeQueue(
        actionBlock('Publishing the document.', 'publish_artifact', { targetName: 'E2E-PUBLISH — Formleg skýrsla' }),
        'Waiting for your decision.',
      );
      await sendChatMessage(driver, 'Publish the document E2E-PUBLISH — Formleg skýrsla.');

      await waitForApprovalCard(driver);
      check(S, true, 'the ONE ApprovalCard rendered for publish_artifact');
      const targetText = await driver.findElement(By.css('[data-testid="approval-target"]')).getText();
      check(S, targetText.includes('E2E-PUBLISH'), 'the card names the resolved Work Product');
      const details = await driver.executeScript(`
        const t = document.querySelector('[data-testid="tool-call-summary-toggle"]');
        return t ? t.innerText : '';
      `);
      check(S, /publish artifact/i.test(details) || /publish_artifact/.test(details), 'the turn reports the attempted publish tool');

      const before = await invoke(driver, 'artifact_publication_list', { artifactId });
      check(S, publicationCount(before) === 0, 'no publication exists while approval is pending');

      await clickWhenReady(driver, 'approval-reject');
      await waitForCardGone(driver);
      await sleep(500);

      const after = await invoke(driver, 'artifact_publication_list', { artifactId });
      const queue = await invoke(driver, 'agent_approval_list');
      const artifactAfter = await invoke(driver, 'artifact_get', { id: artifactId });
      check(S, publicationCount(after) === 0, 'REJECTING the publication wrote NO publication');
      check(S, !artifactAfter?.summary?.publishedDocumentId, 'the Work Product is still unpublished');
      check(S, !Array.isArray(queue) || queue.length === 0, 'the rejected request is removed from the queue');
    }

    // ── B2 — publish APPROVE writes exactly one, once ─────────────────────
    if (!FOLDER_ONLY) {
    {
      const S = 'B2-publish-approve';
      await fakeReset();
      await fakeQueue(
        actionBlock('Publishing the document.', 'publish_artifact', { targetName: 'E2E-PUBLISH — Formleg skýrsla' }),
        'Waiting for your decision.',
      );
      await sendChatMessage(driver, 'Publish the document E2E-PUBLISH — Formleg skýrsla.');
      await waitForApprovalCard(driver);
      const pending = await invoke(driver, 'agent_approval_list');
      check(S, Array.isArray(pending) && pending.length === 1, 'exactly one approval is durably queued');

      // Two synchronous clicks: the approval is one-shot, so the second must
      // not produce a second publication.
      const doubleClicked = await driver.executeScript(`
        const b = document.querySelector('[data-testid="approval-approve"]');
        if (!b) return false;
        b.click(); b.click();
        return true;
      `);
      check(S, doubleClicked === true, 'the approve control was clicked twice in one action');
      await waitForCardGone(driver, 45000);
      await sleep(1200);

      const pubs = await invoke(driver, 'artifact_publication_list', { artifactId });
      const queue = await invoke(driver, 'agent_approval_list');
      check(S, publicationCount(pubs) === 1, `APPROVING wrote EXACTLY one publication (got ${publicationCount(pubs)})`);
      check(S, !Array.isArray(queue) || queue.length === 0, 'the executed approval is no longer pending');
      const publication = (pubs || [])[0];
      check(S, !!publication?.documentRevision, 'the publication carries a document revision label');
      check(S, typeof publication?.libraryPath === 'string' && publication.libraryPath.length > 0, 'the publication records a library path');
      if (publication?.libraryPath) {
        const fileOk = existsSync(publication.libraryPath) && statSync(publication.libraryPath).size > 0;
        check(S, fileOk, 'the formal document exists on disk with non-zero bytes');
      }
      const artifactAfter = await invoke(driver, 'artifact_get', { id: artifactId });
      check(S, !!artifactAfter?.summary?.publishedDocumentId, 'the Work Product records the published document');

      // Restart: a completed approval cannot come back or execute again.
      console.log('[atlas-final-approvals] restarting after the publication ...');
      await session.stop().catch(() => {});
      session = await openTauriSession({
        appExe: APP_EXE, tauriDriverPath: TAURI_DRIVER, msedgedriverPath: MSEDGEDRIVER,
        env: { GUNNARS_DATA_DIR: ROOT }, label: 'atlas-final-approvals-2', mountTimeoutMs: 120000,
      });
      driver = session.driver;
      await sleep(1500);
    await applyCloudFake(driver);
    console.log('[atlas-final-approvals] loaded assets: ' + JSON.stringify(await driver.executeScript(
      "return performance.getEntriesByType('resource').map(e => e.name).filter(n => /index-.*\\.js|Notebook-.*\\.js/.test(n));"
    )));
      const pubsAfterRestart = await invoke(driver, 'artifact_publication_list', { artifactId });
      const queueAfterRestart = await invoke(driver, 'agent_approval_list');
      check(S, publicationCount(pubsAfterRestart) === 1, 'RESTART keeps exactly one publication (no replay)');
      check(S, !Array.isArray(queueAfterRestart) || queueAfterRestart.length === 0, 'RESTART does not resurrect the executed approval');
    }
    }
    }

    // ── B3/B4 — folder delete reject/approve ──────────────────────────────
    await navigateToProject(driver, project.id, project.name);
    await openAtlasPanel(driver);
    {
      const S = 'B3-folder-reject';
      await fakeReset();
      await fakeQueue(
        actionBlock('Deleting the folder.', 'folder_delete', { path: folderTarget }),
        'Waiting for your decision.',
      );
      await sendChatMessage(driver, `Delete the folder ${folderTarget}.`);
      await waitForApprovalCard(driver);
      const targetText = await driver.findElement(By.css('[data-testid="approval-target"]')).getText();
      check(S, targetText.includes('E2E-DELETE-TARGET'), 'the approval card names the resolved folder');
      check(S, existsSync(folderTarget) && existsSync(folderControl), 'both folders still exist while approval is pending');

      await clickWhenReady(driver, 'approval-reject');
      await waitForCardGone(driver);
      await sleep(500);
      check(S, existsSync(folderTarget), 'REJECTING the delete preserved the target folder');
      check(S, existsSync(join(folderTarget, 'payload.txt')), 'and its contents');
      check(S, existsSync(folderControl), 'and the unrelated control folder');
    }

    {
      const S = 'B4-folder-approve';
      await fakeReset();
      await fakeQueue(
        actionBlock('Deleting the folder.', 'folder_delete', { path: folderTarget }),
        'Waiting for your decision.',
      );
      await sendChatMessage(driver, `Delete the folder ${folderTarget}.`);
      await waitForApprovalCard(driver);
      await clickWhenReady(driver, 'approval-approve');
      await sleep(2000);
      {
        const toast = await driver.findElements(By.css('[data-testid="toast-viewport"]'));
        if (toast.length) {
          const full = await driver.executeScript(
            "const t=document.querySelector('[data-testid=\"toast-viewport\"]'); return t ? t.textContent : '';"
          );
          console.log('[atlas-final-approvals]   (B4) toast(textContent): ' + full);
        }
        console.log('[atlas-final-approvals]   (B4) target still exists: ' + existsSync(folderTarget));
        const projectsNow = await invoke(driver, 'project_list');
        console.log('[atlas-final-approvals]   (B4) project metadata: ' + JSON.stringify(
          (projectsNow || []).map((p) => ({ id: p.id, name: p.name, metadata: p.metadata })),
        ));
        try {
          const log = await invoke(driver, 'agent_log_list', { limit: 5 });
          console.log('[atlas-final-approvals]   (B4) action log: ' + JSON.stringify(log));
        } catch (e) { console.log('[atlas-final-approvals]   (B4) action log read failed: ' + e.message); }
        console.log('[atlas-final-approvals]   (B4) queue after approve: ' + JSON.stringify(await invoke(driver, 'agent_approval_list')));
      }
      await waitForCardGone(driver, 30000);
      await sleep(800);
      check(S, !existsSync(folderTarget), 'APPROVING removed the intended target folder');
      check(S, existsSync(folderControl), 'and ONLY that target — the control folder survives');
      check(S, existsSync(join(folderControl, 'keep.txt')), 'the control folder contents survive');
      const queue = await invoke(driver, 'agent_approval_list');
      check(S, !Array.isArray(queue) || queue.length === 0, 'the executed folder approval is no longer pending');
    }

    // ── C — Notebook Atlas shows the SAME approval card ───────────────────
    {
      const S = 'C-notebook-approval';
      const kb = await invoke(driver, 'knowledgebase_create', {
        data: { name: 'E2E Final Notebook', description: 'Disposable notebook for approval acceptance.' },
      });
      check(S, !!kb?.id, 'disposable notebook created');
      await invoke(driver, 'project_link_knowledge_base', { projectId: project.id, knowledgeBaseId: kb.id });

      await navigateToNotebook(driver);
      await sleep(1500);

      await fakeReset();
      await fakeQueue(
        actionBlock('Deleting the notebook folder.', 'folder_delete', { path: notebookTarget }),
        'Waiting for your decision.',
      );
      await sendNotebookMessage(driver, `Delete the folder ${notebookTarget}.`);

      const notebookTextarea = await driver.findElement(By.css('textarea[aria-label="Chat message input"]'));
      const notebookPanel = await notebookTextarea.findElement(By.xpath('ancestor::div[contains(@class,"h-full") and contains(@class,"flex-col")][1]'));
      let notebookCard = null;
      try {
        notebookCard = await waitForApprovalCard(driver, 30000, notebookPanel);
      } catch (err) {
        check(S, false, `Notebook Atlas did NOT render the ApprovalCard (${err.message})`);
      }
      check(S, !!notebookCard, 'Notebook Atlas renders the SAME ApprovalCard as Global Atlas');
      if (notebookCard) {
        const targetText = await notebookPanel.findElement(By.css('[data-testid="approval-target"]')).getText();
        check(S, targetText.includes('E2E-NOTEBOOK-DELETE'), 'the notebook card names the resolved folder');
        check(S, existsSync(notebookTarget), 'the target exists while the notebook approval is pending');

        await clickWhenReady(driver, 'approval-reject', notebookPanel);
        await driver.wait(async () => {
          const nodes = await notebookPanel.findElements(By.css('[data-testid="approval-approve"]'));
          return nodes.length === 0;
        }, 30000, 'notebook approval card did not disappear');
        await sleep(500);
        check(S, existsSync(notebookTarget), 'REJECT in Notebook Atlas preserved the target');
        check(S, existsSync(notebookControl), 'and the control folder');

        await fakeReset();
        await fakeQueue(
          actionBlock('Deleting the notebook folder.', 'folder_delete', { path: notebookTarget }),
          'Waiting for your decision.',
        );
        await sendNotebookMessage(driver, `Delete the folder ${notebookTarget}.`);
        const secondCard = await waitForApprovalCard(driver, 30000, notebookPanel);
        check(S, !!secondCard, 'Notebook Atlas raised a SECOND, fresh approval');
        await clickWhenReady(driver, 'approval-approve', notebookPanel);
        await driver.wait(async () => {
          const nodes = await notebookPanel.findElements(By.css('[data-testid="approval-approve"]'));
          return nodes.length === 0;
        }, 45000, 'notebook approval card did not disappear after approve');
        await sleep(800);
        check(S, !existsSync(notebookTarget), 'APPROVE in Notebook Atlas removed the intended target');
        check(S, existsSync(notebookControl), 'and ONLY the target — the control folder survives');
      }
    }

    // Isolation sanity — every project row is a disposable fixture.
    const projects = await invoke(driver, 'project_list');
    check('isolation', (projects || []).every((p) => String(p.name).startsWith('E2E Final Approvals')),
      'the isolated database contains ONLY the disposable fixtures');
  } finally {
    if (session) await session.stop().catch(() => {});
    try { fakeServer.kill(); } catch { /* noop */ }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log(`\n[atlas-final-approvals] assertions: ${assertionCount}, failures: ${failures.length}`);
  if (failures.length) {
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('[atlas-final-approvals] ALL PASS');
}

main().catch((err) => {
  console.error('[atlas-final-approvals] FATAL', err);
  process.exit(1);
});
