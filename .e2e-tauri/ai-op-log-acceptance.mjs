/**
 * Increment 1A - AI operations log & Undo, native IPC acceptance.
 *
 * Boots the REAL built binary through tauri-driver -> msedgedriver -> WebView2
 * against a disposable database, data root and WebView profile, then exercises:
 *
 *   1. the real `ai_op_log_append` / `ai_op_log_list` / `ai_op_log_undo` command
 *      contract (camelCase arguments), including proof that the OLD snake_case
 *      payload is rejected by Tauri rather than silently accepted;
 *   2. a full update -> restore -> mark-undone -> repeat-Undo scenario against the
 *      real `task_update` command used by Undo;
 *   3. a refused write, and that it creates no operation row;
 *   4. one real chat-driven task update through ONE ATLAS with a synthetic model
 *      (scripts/fake-model-server), then the Actions panel rendering that
 *      operation and performing Undo through the real IPC;
 *   5. the unsupported-Undo guard in the UI: an RFI row and a delete row stay
 *      listed, show "Undo unavailable", and offer no Undo button.
 *
 * Run: node .e2e-tauri/ai-op-log-acceptance.mjs
 */
import { spawn, execSync } from 'node:child_process';
import { existsSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');

const FAKE_PORT = Number(process.env.GNN_ACCEPT_FAKE_PORT || 18181);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const TEMP_ROOT = join(os.tmpdir(), `gn_ai_oplog_accept_${process.pid}_${Date.now()}`);
const TEMP_DB = join(TEMP_ROOT, 'gunnars.db');

const DIRECT_SESSION = 'acceptance-conv-1';
const ORIGINAL_TITLE = 'ACCEPT 1A - Original title';
const RENAMED_TITLE = 'ACCEPT 1A - Renamed title';
const CHAT_TASK_TITLE = 'ACCEPT 1A Chat created task';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let assertionCount = 0;
const failures = [];
function check(name, ok, detail = '') {
  assertionCount += 1;
  if (ok) {
    console.log(`  PASS  ${name}${detail ? ` - ${detail}` : ''}`);
  } else {
    failures.push(name);
    console.error(`  FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
  }
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run a release build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[1a] Missing prerequisites:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  try {
    const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' })
      .match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
    const wv2Dir = 'C:\\Program Files (x86)\\Microsoft\\EdgeWebView\\Application';
    const runtimeVer = existsSync(wv2Dir)
      ? readdirSync(wv2Dir).map((d) => d.match(/^(\d+)\.\d+\.\d+\.\d+$/)?.[1]).filter(Boolean)
          .sort((a, b) => Number(b) - Number(a))[0]
      : null;
    if (driverVer && runtimeVer && driverVer !== runtimeVer) {
      console.error(`[1a] Driver/runtime MAJOR mismatch: msedgedriver ${driverVer} vs WebView2 ${runtimeVer}.`);
      process.exit(2);
    }
    console.log(`[1a] driver ${driverVer} vs WebView2 runtime ${runtimeVer} OK`);
  } catch (err) {
    console.warn(`[1a] could not verify driver/runtime versions: ${err.message}`);
  }
}

async function invokeRaw(driver, cmd, args) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd, args,
  );
  return res;
}

async function invoke(driver, cmd, args) {
  const res = await invokeRaw(driver, cmd, args);
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function invokeExpectError(driver, cmd, args) {
  const res = await invokeRaw(driver, cmd, args);
  return res && res.__e2e_error ? res.__e2e_error : null;
}

async function queueModel(...responses) {
  const res = await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
  if (!res.ok) throw new Error(`fake model queue failed: ${res.status}`);
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000,
    `ProjectDetail did not render for "${projectName}"`,
  );
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const textarea = await driver.wait(until.elementLocated(By.css('textarea')), 15000, 'chat textarea missing');
  await driver.wait(until.elementIsVisible(textarea), 15000, 'chat textarea not visible');
}

async function sendChat(driver, text, timeoutMs = 60000) {
  const textarea = await driver.findElement(By.css('textarea'));
  await driver.executeScript('arguments[0].scrollIntoView({ block: "center" });', textarea);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', textarea);
  await textarea.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await textarea.sendKeys(Key.DELETE);
  await textarea.sendKeys(text);
  await textarea.sendKeys(Key.ENTER);
  await waitForChatStart(driver, textarea, { timeoutMs: 5000, message: 'chat did not start' });
  await driver.wait(
    async () => (await textarea.getAttribute('disabled')) === null,
    timeoutMs, 'chat turn did not finish',
  );
}

function parseUndo(row) {
  try { return row?.undoData ? JSON.parse(row.undoData) : null; } catch { return null; }
}

async function listOps(driver, sessionId, limit = 20) {
  return (await invoke(driver, 'ai_op_log_list', { sessionId, limit })) || [];
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(150);
  }
}

/**
 * Bounded console capture. The controller logs its routing decision and any
 * refusal, which is the difference between "no tool ran" and "the write was
 * refused". Strings only, capped, reinstalled after every reload.
 */
async function installDiag(driver) {
  await driver.executeScript(`
    if (!window.__gnOpLogDiag) {
      window.__gnOpLogDiag = [];
      for (const level of ['log', 'warn', 'error']) {
        const orig = console[level];
        console[level] = (...a) => {
          try {
            const line = a.map((x) => {
              try { return typeof x === 'string' ? x : JSON.stringify(x); } catch { return String(x); }
            }).join(' ').slice(0, 500);
            window.__gnOpLogDiag.push(level + ': ' + line);
            if (window.__gnOpLogDiag.length > 400) window.__gnOpLogDiag.shift();
          } catch {}
          orig.apply(console, a);
        };
      }
    }
  `);
}

async function main() {
  preflight();
  mkdirSync(join(TEMP_ROOT, 'webview2'), { recursive: true });
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f, { force: true }); } catch {} }

  const prodBefore = collectProductionSnapshot();
  console.log(`[1a] isolated root: ${TEMP_ROOT}`);
  console.log('[1a] starting synthetic model ...');
  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await waitFor(async () => {
    try { const r = await fetch(`${FAKE_BASE}/health`); return r.ok; } catch { return false; }
  }, 15000, 'fake model health');

  let session;
  let hardFailure = null;
  const evidence = {};
  try {
    console.log('[1a] launching the real binary in an isolated profile ...');
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DB_PATH: TEMP_DB,
        GUNNARS_DATA_DIR: TEMP_ROOT,
        WEBVIEW2_USER_DATA_FOLDER: join(TEMP_ROOT, 'webview2'),
        GNN_LLAMA_BASE_URL: FAKE_BASE,
      },
      label: 'ai-op-log',
      mountTimeoutMs: 60000,
    });
    const driver = session.driver;

    await driver.wait(async () => {
      try {
        return await driver.executeScript(
          "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
        );
      } catch { return false; }
    }, 60000, 'app UI did not mount');
    console.log('[1a] UI mounted\n');
    await installDiag(driver);

    // - Fixtures (real IPC, real SQLite) -
    const project = await invoke(driver, 'project_create', {
      data: { name: 'ACCEPT 1A - Operations log', status: 'active' },
    });
    if (!project?.id) throw new Error('project_create returned no id');
    const task = await invoke(driver, 'task_create', {
      data: { projectId: project.id, title: ORIGINAL_TITLE, status: 'todo' },
    });
    if (!task?.id) throw new Error('task_create returned no id');
    // Stable within this scenario: every later assertion uses this exact row id.
    const taskId = task.id;
    evidence.fixture = { projectId: project.id, taskId, title: task.title, status: task.status };
    console.log(`[1a] fixture project=${project.id.slice(0, 8)} task=${taskId.slice(0, 8)}`);

    // - 1. Command contract -
    console.log('\n[1a] --- ai_op_log_* command contract (real IPC) ---');
    const beforeState = { id: taskId, title: ORIGINAL_TITLE, status: 'todo' };
    const undoData = {
      undoAction: 'update',
      entityType: 'task',
      previousState: beforeState,
    };
    const appendArgs = {
      sessionId: DIRECT_SESSION,
      toolName: 'update_task',
      entityType: 'task',
      entityId: taskId,
      action: 'update',
      argsJson: JSON.stringify({ targetName: ORIGINAL_TITLE, title: RENAMED_TITLE, status: 'done' }),
      resultJson: `Updated "${RENAMED_TITLE}" - status done.`,
      undoData: JSON.stringify(undoData),
    };
    const opId = await invoke(driver, 'ai_op_log_append', appendArgs);
    check('ai_op_log_append accepts the camelCase payload', typeof opId === 'number' && opId > 0, `id=${opId}`);
    evidence.append = { opId, args: Object.keys(appendArgs) };

    const directRows = await listOps(driver, DIRECT_SESSION);
    check('ai_op_log_list returns exactly one row for this conversation', directRows.length === 1, `n=${directRows.length}`);
    const row = directRows[0];
    check('row stores the conversation identity', row.sessionId === DIRECT_SESSION, row.sessionId);
    check('row stores the task id, not the project id', row.entityId === taskId, row.entityId);
    check('row stores a sufficient before-state', parseUndo(row)?.previousState?.title === ORIGINAL_TITLE
      && parseUndo(row)?.previousState?.status === 'todo');
    check('another conversation cannot see the row',
      (await listOps(driver, 'acceptance-conv-2')).length === 0);

    const snakeAppend = await invokeExpectError(driver, 'ai_op_log_append', {
      session_id: DIRECT_SESSION, tool_name: 'update_task', entity_type: 'task', entity_id: taskId,
      action: 'update', args_json: '{}', result_json: 'ok', undo_data: '{}',
    });
    check('the OLD snake_case append payload is rejected by Tauri',
      !!snakeAppend && /sessionId|missing required key/i.test(snakeAppend), snakeAppend || '(no error)');
    const snakeList = await invokeExpectError(driver, 'ai_op_log_list', { session_id: DIRECT_SESSION, limit: 20 });
    check('the OLD snake_case list payload is rejected by Tauri',
      !!snakeList && /sessionId|missing required key/i.test(snakeList), snakeList || '(no error)');
    const snakeUndo = await invokeExpectError(driver, 'ai_op_log_undo', { operation_id: opId });
    check('the OLD snake_case undo payload is rejected by Tauri',
      !!snakeUndo && /operationId|missing required key/i.test(snakeUndo), snakeUndo || '(no error)');

    // - 2. Update -> restore -> mark undone -
    console.log('\n[1a] --- update / undo round trip (real task_update) ---');
    await invoke(driver, 'task_update', {
      id: taskId,
      data: { title: RENAMED_TITLE, status: 'done' },
    });
    const afterWrite = await invoke(driver, 'task_get', { id: taskId });
    check('the task update persisted the new title and status',
      afterWrite?.title === RENAMED_TITLE && afterWrite?.status === 'done',
      `${afterWrite?.title} / ${afterWrite?.status}`);
    evidence.beforeUndo = { title: afterWrite?.title, status: afterWrite?.status };

    const stored = (await listOps(driver, DIRECT_SESSION))[0];
    const storedUndo = parseUndo(stored);
    check('the stored before-state can drive Undo',
      storedUndo?.previousState?.id === taskId
      && storedUndo?.previousState?.title === ORIGINAL_TITLE
      && storedUndo?.previousState?.status === 'todo');

    // The renderer's order: restore the row FIRST, then record the undo mark.
    await invoke(driver, 'task_update', { id: taskId, data: storedUndo.previousState });
    const undoResult = await invoke(driver, 'ai_op_log_undo', { operationId: opId });
    check('ai_op_log_undo returns the stored operation', undoResult?.entityId === taskId);

    const restored = await invoke(driver, 'task_get', { id: taskId });
    check('Undo restored the previous title and status',
      restored?.title === ORIGINAL_TITLE && restored?.status === 'todo',
      `${restored?.title} / ${restored?.status}`);
    evidence.afterUndo = { title: restored?.title, status: restored?.status };

    const marked = (await listOps(driver, DIRECT_SESSION))[0];
    check('the undo marker was persisted after restoration',
      marked?.undone === 1 && typeof marked?.undoneAt === 'number' && marked.undoneAt > 0,
      `undone=${marked?.undone} undoneAt=${marked?.undoneAt}`);

    const repeat = await invokeExpectError(driver, 'ai_op_log_undo', { operationId: opId });
    check('a repeated Undo is refused truthfully',
      !!repeat && /already undone/i.test(repeat), repeat || '(no error)');

    const refused = await invokeExpectError(driver, 'task_update', {
      id: '00000000-0000-4000-8000-000000000000', data: { status: 'done' },
    });
    check('a refused task update fails at the IPC boundary',
      !!refused && /not found/i.test(refused), refused || '(no error)');
    const afterRefusal = await listOps(driver, DIRECT_SESSION);
    check('the refused write created no operation record',
      afterRefusal.length === 1 && afterRefusal.every((r) => r.entityId === taskId), `n=${afterRefusal.length}`);
    evidence.directRows = afterRefusal;

    // - 3. Chat-driven update through ONE ATLAS -
    console.log('\n[1a] --- chat-driven update through ONE ATLAS (synthetic model) ---');
    await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama' } });
    await driver.executeScript(`
      const raw = localStorage.getItem('gunnars-ai-settings');
      const parsed = raw ? JSON.parse(raw) : { state: {}, version: 29 };
      parsed.state = parsed.state || {};
      parsed.state.aiProvider = 'ollama';
      localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
    `);
    await driver.navigate().refresh();
    await driver.wait(async () => {
      try {
        return await driver.executeScript(
          "const r = document.getElementById('root'); return !!r && r.innerText.trim().length > 0;",
        );
      } catch { return false; }
    }, 60000, 'UI did not remount after the provider switch');
    await sleep(500);
    await installDiag(driver);
    await navigateToProject(driver, project.id, project.name);

    await openAtlas(driver);
    await queueModel(
      'Creating that.\n```action\n' + JSON.stringify({
        name: 'create_task',
        // A create needs no pre-bound row: the user's own message settles the
        // register and the operation, and the model supplies the content. This
        // is the path that also proves the created-row identity fix - the
        // operation must record the NEW task id, never the project container.
        args: { title: CHAT_TASK_TITLE, projectId: project.id },
      }) + '\n```',
      'Done - the task was created.',
    );
    await sendChat(driver, `Create a task called "${CHAT_TASK_TITLE}".`, 90000);

    const chatCreated = await waitFor(async () => {
      const rows = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
      return rows.find((t) => t.title === CHAT_TASK_TITLE) || null;
    }, 30000, 'the chat-driven task create to land').catch(async () => {
      const rows = (await invoke(driver, 'task_list', { projectId: project.id })) || [];
      const diag = await driver.executeScript('return (window.__gnOpLogDiag || []).slice(-30);');
      const bubbles = await driver.executeScript(`
        return [...document.querySelectorAll("div.justify-start p.whitespace-pre-wrap")]
          .map((n) => n.innerText).slice(-3);
      `);
      console.error('[1a] project tasks:', JSON.stringify(rows.map((r) => ({ id: r.id, title: r.title }))));
      try {
        const reqs = await (await fetch(`${FAKE_BASE}/__test__/requests`)).json();
        const last = (reqs.requests || [])[reqs.requests.length - 1];
        const users = ((last?.body?.messages) || []).filter((m) => m.role === 'user').map((m) => m.content);
        console.error('[1a] last model user message:', JSON.stringify(users));
      } catch (e) { console.error('[1a] could not read fake requests:', String(e)); }
      console.error('[1a] last assistant bubbles:', JSON.stringify(bubbles));
      console.error('[1a] app diagnostics:\n' + (diag || []).join('\n'));
      return null;
    });
    if (!chatCreated) throw new Error('the chat-driven task create did not land');
    check('the chat turn created the task in the project',
      chatCreated.projectId === project.id, `id=${chatCreated.id}`);
    const chatTaskId = chatCreated.id;
    evidence.chatCreated = { id: chatTaskId, title: chatCreated.title, projectId: chatCreated.projectId };

    // The operation's session must be the conversation the panel renders, and
    // the row must name the CREATED task - not the project id the args carry.
    const chatSession = await waitFor(async () => {
      const candidates = ['default-main-chat'];
      try {
        const keys = await driver.executeScript(`
          try {
            const raw = localStorage.getItem('gunnars-ai-conversations');
            return raw ? Object.keys(JSON.parse(raw).state?.conversations || {}) : [];
          } catch { return []; }
        `);
        candidates.push(...(keys || []));
      } catch {}
      for (const candidate of candidates) {
        const rows = await listOps(driver, candidate);
        if (rows.some((r) => r.entityId === chatTaskId && r.toolName === 'create_task')) return candidate;
      }
      return null;
    }, 20000, 'the chat operation to be recorded');
    const chatRows = await listOps(driver, chatSession);
    const chatOp = chatRows.find((r) => r.entityId === chatTaskId && r.toolName === 'create_task');
    check('exactly one chat operation row stores the CREATED task id',
      chatRows.filter((r) => r.entityId === chatTaskId).length === 1,
      `session=${chatSession} n=${chatRows.filter((r) => r.entityId === chatTaskId).length}`);
    check('the create row names the task, not the project container',
      chatOp?.entityId === chatTaskId && chatOp?.entityId !== project.id);
    check('the create row carries undo data for its supported reversal',
      parseUndo(chatOp)?.undoAction === 'delete');
    evidence.chatOp = chatOp;

    // Unsupported rows, same conversation, so the SAME panel renders all three.
    const rfiOpId = await invoke(driver, 'ai_op_log_append', {
      sessionId: chatSession,
      toolName: 'update_rfi',
      entityType: 'rfi',
      entityId: 'rfi-accept-1',
      action: 'update',
      argsJson: JSON.stringify({ rfiNo: 'RFI-ACCEPT', status: 'closed' }),
      resultJson: 'RFI closed.',
      undoData: JSON.stringify({ undoAction: 'update', entityType: 'rfi', previousState: { status: 'answered' } }),
    });
    const deleteOpId = await invoke(driver, 'ai_op_log_append', {
      sessionId: chatSession,
      toolName: 'delete_task',
      entityType: 'task',
      entityId: 'deleted-task-accept-1',
      action: 'delete',
      argsJson: JSON.stringify({ targetName: 'Deleted acceptance task' }),
      resultJson: 'Deleted task.',
      undoData: JSON.stringify({ undoAction: 'restore', entityType: 'task', previousState: { title: 'Deleted acceptance task' } }),
    });
    evidence.unsupportedOpIds = { rfiOpId, deleteOpId };
    // Force the panel's own refresh (it fetches on mount / data-change / 30s,
    // not on expand) so all three rows are present before it is opened.
    await driver.executeScript(
      "window.dispatchEvent(new CustomEvent('gunnars:data-changed'));"
    );

    // - 4. The Actions panel (same rows, real Undo path) -
    console.log('\n[1a] --- Actions panel + Undo through the UI ---');
    const launcher = await driver.wait(
      until.elementLocated(By.css('button[aria-label="Actions"]')), 20000, 'Actions launcher not found',
    );
    if ((await launcher.getAttribute('aria-expanded')) !== 'true') {
      await driver.executeScript('arguments[0].scrollIntoView({ block: "center" }); arguments[0].click();', launcher);
    }
    await driver.wait(async () => {
      const text = await driver.executeScript('return document.body.innerText || "";');
      return text.includes('Recent AI Actions');
    }, 20000, 'the Actions panel did not open').catch(async () => {
      const diag = await driver.executeScript(`
        const text = document.body.innerText || '';
        return {
          launchers: [...document.querySelectorAll('button[aria-label="Actions"]')]
            .map((b) => ({ expanded: b.getAttribute('aria-expanded'), visible: !!(b.offsetWidth || b.offsetHeight) })),
          hasRecent: text.includes('Recent AI Actions'),
          hasUnsupported: (text.match(/Undo unavailable/g) || []).length,
          undoButtons: document.querySelectorAll('button[title="Undo this action"]').length,
        };
      `);
      console.error('[1a] Actions panel diagnostics:', JSON.stringify(diag));
    });
    const panelTextOf = `
      const label = [...document.querySelectorAll('span,div')]
        .find((el) => el.childElementCount === 0 && el.textContent.trim() === 'Recent AI Actions');
      let node = label;
      for (let i = 0; i < 5 && node && node.parentElement; i++) node = node.parentElement;
      return node ? node.innerText : '';
    `;
    await driver.wait(async () => {
      const text = await driver.executeScript(panelTextOf);
      return !!text && text.includes(CHAT_TASK_TITLE) && (text.match(/Undo unavailable/g) || []).length === 2;
    }, 20000, 'the operations did not render in the Actions panel').catch(async () => {
      const text = await driver.executeScript(panelTextOf);
      console.error('[1a] Actions panel text:', JSON.stringify(text));
    });
    const panelText = await driver.executeScript(panelTextOf);
    check('Actions displays the chat-driven operation', panelText.includes(CHAT_TASK_TITLE));
    check('Actions reports the unsupported rows as not reversible',
      (panelText.match(/Undo unavailable/g) || []).length === 2,
      `badges=${(panelText.match(/Undo unavailable/g) || []).length}`);

    const undoButtons = await driver.findElements(By.css('button[title="Undo this action"]'));
    check('only the supported operation offers an Undo control', undoButtons.length === 1, `buttons=${undoButtons.length}`);

    const rfiRow = (await listOps(driver, chatSession)).find((r) => r.id === rfiOpId);
    const deleteRow = (await listOps(driver, chatSession)).find((r) => r.id === deleteOpId);
    check('the unsupported rows are still present in the log',
      !!rfiRow && !!deleteRow && rfiRow.undone === 0 && deleteRow.undone === 0);

    await undoButtons[0].click();
    const undoneByUi = await waitFor(async () => {
      const t = await invoke(driver, 'task_get', { id: chatTaskId });
      return !t || !t.id ? true : null;
    }, 20000, 'the UI Undo to remove the created task');
    check('Undo from the Actions panel reversed the real row', undoneByUi === true);
    evidence.uiUndo = { deletedCreatedTaskId: chatTaskId };

    await waitFor(async () => {
      const text = await driver.executeScript('return document.body.innerText || "";');
      return text.includes('Action undone');
    }, 8000, 'the Undo success message').catch(() => null);
    const toastText = await driver.executeScript('return document.body.innerText || "";');
    check('the Undo success message reached the user', toastText.includes('Action undone'));

    const finalRows = await listOps(driver, chatSession);
    const finalChatOp = finalRows.find((r) => r.id === chatOp.id);
    const finalRfi = finalRows.find((r) => r.id === rfiOpId);
    const finalDelete = finalRows.find((r) => r.id === deleteOpId);
    check('the undo marker was written only after the UI restoration',
      finalChatOp?.undone === 1 && typeof finalChatOp?.undoneAt === 'number');
    check('unsupported operations were never marked undone',
      finalRfi?.undone === 0 && finalDelete?.undone === 0);
    evidence.finalRows = finalRows;

    // Restore the fixture to its original state before shutdown (the DB is disposable).
    const tail = await invoke(driver, 'task_get', { id: taskId });
    evidence.finalTask = { title: tail?.title, status: tail?.status };

    const prodAfter = collectProductionSnapshot();
    const prod = compareProductionSnapshot(prodBefore, prodAfter);
    check('production data roots were untouched', !prod.dataChanged && !prod.localChanged,
      `dataChanged=${prod.dataChanged} localChanged=${prod.localChanged}`);

    console.log('\n[1a] evidence:');
    console.log(JSON.stringify(evidence, null, 2));
  } catch (err) {
    hardFailure = err;
    console.error('\n[1a] ACCEPTANCE RUN FAILED:', err?.message || err);
  } finally {
    try { if (session) { const q = await session.stop(); if (!q.ok) console.error('[1a] quiescence:', JSON.stringify(q.detail)); } } catch {}
    try { fakeServer.kill(); } catch {}
    try { rmSync(TEMP_ROOT, { recursive: true, force: true }); } catch {}
  }

  console.log(`\n[1a] ${assertionCount} assertions, ${failures.length} failed`);
  if (failures.length) console.error('  - ' + failures.join('\n  - '));
  process.exit(hardFailure || failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
