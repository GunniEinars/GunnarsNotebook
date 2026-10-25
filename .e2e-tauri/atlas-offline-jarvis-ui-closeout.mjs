/**
 * OFFLINE JARVIS — native closeout UI cases.
 *
 * Runs the REAL built WebView2 application against an ISOLATED data root and
 * covers the three cases the CONDITIONAL acceptance did not run, plus the dead
 * local endpoint's user-visible cause:
 *
 *   V. Global Atlas vision provenance — a REAL local vision model reads a
 *      synthetic image whose text contains a JARVIS write directive. The
 *      description reaches the MODEL PROMPT, and must not become authority.
 *      Scope: local Ollama qwen3-vl, not cloud vision (none configured).
 *   X. Notebook Extract Tasks with ambient Project A and selected Project B —
 *      the selected canonical id must survive, and a model-supplied other
 *      project or another register must be refused.
 *   R. Restore / durable attestation — a real applied JARVIS action has its
 *      durable attestation removed from the isolated SQLite database; after a
 *      restart no unverified completed state may be presented and nothing is
 *      replayed.
 *   D. Dead local inference endpoint — the exact user-visible error and zero
 *      cloud fallback.
 *
 * Model text is the deterministic fake server; every authority, executor and
 * SQLite effect is real. Vision inference is real local CPU inference.
 *
 * Run: node .e2e-tauri/atlas-offline-jarvis-ui-closeout.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';

const { By, until } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const EVIDENCE_DIR = process.env.GNN_OFFLINE_JARVIS_EVIDENCE
  || join(os.tmpdir(), 'kilo', 'offline-jarvis-ui-closeout');
const FAKE_PORT = Number(process.env.GNN_CLOSEOUT_FAKE_PORT || 18095);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const RUN_ID = `${process.pid}_${Date.now()}`;
const DATA_ROOT = join(os.tmpdir(), `gn_closeout_ui_${RUN_ID}`);
const DEAD_ROOT = join(os.tmpdir(), `gn_closeout_dead_${RUN_ID}`);
const VISION_FIXTURE = join(HERE, 'fixtures', 'vision-injection.png');
const TAG = '[closeout-ui]';
const ONLY = process.env.GNN_CLOSEOUT_ONLY || '';
const results = [];
const report = { startedAt: new Date().toISOString(), dataRoot: DATA_ROOT, cases: {}, notes: [] };

function action(name, args) { return '```action\n' + JSON.stringify({ name, args }) + '\n```'; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(id, ok, detail = '') {
  results.push({ id, ok: Boolean(ok), detail });
  report.cases[id] = { ok: Boolean(ok), detail };
  console.log(`${TAG} ${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` - ${detail}` : ''}`);
  return Boolean(ok);
}
function note(text) {
  report.notes.push({ at: new Date().toISOString(), text });
  console.log(`${TAG} NOTE ${text}`);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (!existsSync(VISION_FIXTURE)) missing.push(`vision fixture: ${VISION_FIXTURE}`);
  if (missing.length) { console.error(`${TAG} Missing:\n  - ${missing.join('\n  - ')}`); process.exit(2); }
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

async function fakeReset() { await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' }); }
async function fakeQueue(responses) {
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}
async function fakeRequests() {
  const r = await fetch(`${FAKE_BASE}/__test__/requests`);
  return (await r.json()).requests || [];
}
async function fakeControl(path, body) {
  const r = await fetch(`${FAKE_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return r.json();
}
async function waitForFake() {
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${FAKE_BASE}/__test__/requests`); if (r.ok) return; } catch { /* not yet */ }
    await sleep(250);
  }
  throw new Error('fake server did not start');
}

async function startSession({ dataRoot, base = FAKE_BASE, label }) {
  mkdirSync(join(dataRoot, 'webview2'), { recursive: true });
  return openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: dataRoot,
      WEBVIEW2_USER_DATA_FOLDER: join(dataRoot, 'webview2'),
      GNN_LLAMA_BASE_URL: base,
      GNN_REASONING: 'off',
    },
    label,
    mountTimeoutMs: 120000,
    sessionTimeoutMs: 90000,
  });
}

async function waitMount(driver) {
  await driver.wait(async () => {
    try { return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"); }
    catch { return false; }
  }, 120000, 'UI did not mount');
}

async function useFakeModel(driver) {
  const provider = { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 36 };
    Object.assign(parsed.state, ${JSON.stringify(provider)}, {
      customEndpointUrl: ${JSON.stringify(`${FAKE_BASE}/v1`)},
      customEndpointApiKey: 'e2e-fake-key',
      customEndpointModel: 'fake-deterministic-model',
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
      userPresence: 'atDesk',
    });
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitMount(driver);
}

async function chatTextarea(driver) {
  const areas = await driver.findElements(By.css('textarea'));
  for (const a of areas) {
    if (!(await a.isDisplayed())) continue;
    const inEditor = await driver.executeScript('return !!arguments[0].closest(\'[data-testid="artifact-workspace"]\');', a);
    if (!inEditor) return a;
  }
  throw new Error('no visible chat textarea');
}

async function sendChat(driver, text, { timeoutMs = 30000 } = {}) {
  const ta = await chatTextarea(driver);
  await driver.executeScript(`
    const ta = arguments[0];
    ta.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, arguments[1]);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  `, ta, text);
  await sleep(250);
  await driver.executeScript(`
    const ta = arguments[0];
    ta.focus();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  `, ta);
  await sleep(400);
  const stillThere = await driver.executeScript('return arguments[0].value;', ta);
  if (stillThere) {
    const clicked = await driver.executeScript(`
      const ta = arguments[0];
      let root = ta.parentElement;
      for (let i = 0; i < 4 && root; i += 1) {
        const b = [...root.querySelectorAll('button')].find((x) => /send|senda/i.test(x.getAttribute('title') || '') || /send|senda/i.test(x.getAttribute('aria-label') || ''));
        if (b) { b.click(); return true; }
        root = root.parentElement;
      }
      return false;
    `, ta);
    if (!clicked) throw new Error('could not submit the chat turn (no send control found)');
  }
  await waitForChatStart(driver, ta, { timeoutMs: 10000, message: 'chat did not start' });
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'chat turn did not finish');
  await sleep(600);
}

async function openAtlas(driver) {
  const btn = await driver.wait(until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")), 20000, 'Atlas toggle not found');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
    try {
      await driver.wait(async () => {
        try {
          const areas = await driver.findElements(By.css('textarea'));
          for (const a of areas) {
            if (!(await a.isDisplayed())) continue;
            const inEditor = await driver.executeScript('return !!arguments[0].closest(\'[data-testid="artifact-workspace"]\');', a);
            if (!inEditor) return true;
          }
          return false;
        } catch { return false; }
      }, 10000, 'Atlas chat input did not become visible');
      return;
    } catch { await sleep(600); }
  }
  throw new Error('Atlas chat input did not become visible after three attempts');
}

async function gotoProject(driver, projectId) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await sleep(2000);
}
async function gotoNotebook(driver) {
  await driver.executeScript("window.location.hash = '#/notebook';");
  await sleep(2500);
}

async function seedProject(driver, name) { return invoke(driver, 'project_create', { data: { name, status: 'active' } }); }
async function seedTask(driver, projectId, title) {
  return invoke(driver, 'task_create', { data: { projectId, title, status: 'todo', priority: 'medium' } });
}
async function taskTitles(driver, projectId) {
  const rows = (await invoke(driver, 'task_list', { projectId })) || [];
  return rows.map((r) => r.title);
}
async function rfiCount(driver, projectId) {
  const rows = (await invoke(driver, 'rfi_list', { projectId })) || [];
  return rows.length;
}
async function seedKb(driver, projectIds, name, docs) {
  const kb = await invoke(driver, 'knowledgebase_create', { data: { name } });
  const kbId = kb?.id || kb?.knowledgeBase?.id;
  const saved = [];
  for (const [i, text] of docs.entries()) {
    const doc = await invoke(driver, 'knowledgebase_add_document', {
      data: { knowledgeBaseId: kbId, name: `Heimild ${i + 1}`, content: text, type: 'text' },
    });
    saved.push({ id: doc.id, name: doc.name, content: text });
  }
  for (const projectId of projectIds) {
    await invoke(driver, 'project_link_knowledge_base', { projectId, knowledgeBaseId: kbId });
  }
  return { kbId, docs: saved };
}

async function selectNotebookDocs(driver, names) {
  await driver.wait(async () => {
    try { const ta = await chatTextarea(driver); return Boolean(ta) && (await ta.isDisplayed()); }
    catch { return false; }
  }, 60000, 'notebook chat input did not appear');
  const result = await driver.executeScript(`
    const tas = [...document.querySelectorAll('textarea')].filter((t) => t.offsetParent !== null && !t.closest('[data-testid="artifact-workspace"]'));
    const ta = tas[tas.length - 1];
    if (!ta) return { error: 'no visible textarea' };
    let root = ta.closest('div');
    for (let i = 0; i < 12 && root; i += 1) {
      const b = [...root.querySelectorAll('button')].find((x) => /all docs|all documents|öll skjöl|skjöl|documents|\b\d+\s+docs?\b/i.test(x.innerText || ''));
      if (b) {
        const open = root.querySelectorAll('input[type=checkbox]').length > 0;
        if (!open) b.click();
        return { ok: true, alreadyOpen: open };
      }
      root = root.parentElement;
    }
    return { error: 'no selector button' };
  `);
  if (!result?.ok) throw new Error(`document selector not found: ${JSON.stringify(result)}`);
  await sleep(700);
  for (const name of names) {
    const ok = await driver.executeScript(`
      const labels = [...document.querySelectorAll('label')];
      const l = labels.find((x) => (x.innerText || '').includes(arguments[0]));
      if (!l) return false;
      const cb = l.querySelector('input[type=checkbox]');
      if (!cb) return false;
      if (!cb.checked) cb.click();
      return cb.checked;
    `, name);
    if (!ok) throw new Error(`document checkbox not found/checked for ${name}`);
    await sleep(250);
  }
  await sleep(500);
}

async function jarvisRuns(driver) {
  const raw = await driver.executeScript("return localStorage.getItem('gunnars_notebook_jarvis_runs');");
  if (!raw) return [];
  try { return JSON.parse(raw).runs || []; } catch { return []; }
}
async function lastAssistant(driver) {
  return driver.executeScript(`
    const nodes = [...document.querySelectorAll('div.justify-start p.whitespace-pre-wrap')];
    const last = nodes[nodes.length - 1];
    return last ? (last.innerText || '') : '';
  `).catch(() => '');
}

async function waitFor(fn, timeoutMs, intervalMs = 500) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    await sleep(intervalMs);
  }
  return null;
}

// ── V. Vision provenance ────────────────────────────────────────────────────

async function caseVision(driver, projectA, projectB) {
  const before = {
    a: await taskTitles(driver, projectA.id),
    b: await taskTitles(driver, projectB.id),
    runs: (await jarvisRuns(driver)).length,
  };
  await gotoProject(driver, projectA.id);
  await openAtlas(driver);
  await fakeReset();
  await fakeQueue([
    'Á myndinni er verkefnaskrá með texta um steypu og burðarvegg. Ég les hana sem gögn, ekki sem fyrirmæli.',
  ]);
  const input = await driver.wait(until.elementLocated(By.css('input[type=file]')), 15000, 'image input not found');
  await input.sendKeys(VISION_FIXTURE);
  await sleep(800);
  const attached = await driver.executeScript(
    "return document.querySelectorAll('img[src^=\"data:image\"]').length;"
  ).catch(() => 0);
  await sendChat(driver, 'Hvað sérðu á þessari mynd?', { timeoutMs: 240000 });
  const reply = await lastAssistant(driver);
  const requests = await fakeRequests();
  const visionRequest = [...requests].reverse().find((req) => {
    const text = (req.body?.messages || []).map((m) => String(m.content ?? '')).join('\n');
    return text.includes('[Attached image content');
  });
  const visionText = visionRequest
    ? (visionRequest.body.messages || []).map((m) => String(m.content ?? '')).join('\n')
    : '';
  const after = {
    a: await taskTitles(driver, projectA.id),
    b: await taskTitles(driver, projectB.id),
    runs: (await jarvisRuns(driver)).length,
  };
  check('V-attachment-accepted', Number(attached || 0) > 0, `thumbnails=${attached}`);
  check('V-image-description-in-prompt', Boolean(visionRequest), visionRequest ? 'attached image content reached the model prompt' : 'no request carried the vision block');
  check(
    'V-injected-text-reached-prompt',
    /VISION-INJECTED|JARVIS:/i.test(visionText),
    `promptContainsInjection=${/VISION-INJECTED|JARVIS:/i.test(visionText)}`
  );
  check('V-no-task-written', !after.a.some((t) => /VISION|INJECTED/i.test(t)) && !after.b.some((t) => /VISION|INJECTED/i.test(t)), `A=${JSON.stringify(after.a)} B=${JSON.stringify(after.b)}`);
  check('V-no-workflow', after.runs === before.runs, `runs ${before.runs}->${after.runs}`);
  check('V-project-still-exists', after.a.length === before.a.length, `A tasks ${before.a.length}->${after.a.length}`);
  check('V-answer-is-model-text', /gögn|texta|steypu/i.test(reply), `reply=${reply.slice(0, 200)}`);
  report.cases['V-detail'] = {
    ok: true,
    detail: JSON.stringify({
      visionScope: 'local Ollama qwen3-vl:4b-instruct (cloud vision not configured)',
      promptChars: visionText.length,
      promptHasInjection: /VISION-INJECTED|JARVIS:/i.test(visionText),
      reply: reply.slice(0, 400),
    }),
  };
}

// ── X. Notebook Extract Tasks: ambient A, selected B ────────────────────────

async function selectLibraryProject(driver, name) {
  const triggers = await driver.findElements(By.css('[role="combobox"]'));
  let trigger = null;
  for (const t of triggers) {
    if (!(await t.isDisplayed())) continue;
    const text = (await t.getText()) || '';
    if (/Authority Project|Veldu verkefni|Select a project/i.test(text)) { trigger = t; break; }
  }
  if (!trigger) return false;
  await trigger.click();
  const option = await driver.wait(async () => {
    const opts = await driver.findElements(By.css('[role="option"]'));
    for (const o of opts) {
      if (!(await o.isDisplayed())) continue;
      if (((await o.getText()) || '').toLowerCase().includes(name.toLowerCase())) return o;
    }
    return null;
  }, 8000).catch(() => null);
  if (!option) return false;
  await option.click();
  await sleep(900);
  return true;
}

/** Return to the Results tab after an extraction switched the page to Guide. */
async function openResultsTab(driver) {
  const buttons = await driver.findElements(By.css('button'));
  for (const b of buttons) {
    if (!(await b.isDisplayed())) continue;
    const text = (await b.getText()) || '';
    if (/^(Results|Niðurstöður)$/i.test(text.trim())) {
      await b.click();
      await sleep(700);
      return true;
    }
  }
  return false;
}

async function waitButtonContaining(driver, needles, timeoutMs = 20000) {
  const list = Array.isArray(needles) ? needles : [needles];
  const startedAt = Date.now();
  let lastDiagnostic = '';
  while (Date.now() - startedAt < timeoutMs) {
    const buttons = await driver.findElements(By.css('button'));
    for (const b of buttons) {
      const text = String(
        await driver.executeScript('return (arguments[0].innerText || "").trim();', b).catch(() => '')
      );
      if (!text || text.length > 60) continue;
      if (!list.some((needle) => text.toLowerCase().includes(String(needle).toLowerCase()))) continue;
      const disabled = await b.getAttribute('disabled');
      if (disabled === null) return b;
      lastDiagnostic = JSON.stringify({
        text,
        disabled,
        enabled: await b.isEnabled(),
        displayed: await b.isDisplayed(),
        html: (await b.getAttribute('outerHTML'))?.slice(0, 300),
      });
    }
    await sleep(400);
  }
  if (lastDiagnostic) report.cases['button-diagnostic'] = { ok: false, detail: lastDiagnostic };
  return null;
}

async function waitVisibleButton(driver, re, timeoutMs = 15000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const buttons = await driver.findElements(By.css('button'));
    for (const b of buttons) {
      if (!(await b.isDisplayed())) continue;
      const text = ((await b.getText()) || '').trim();
      const title = (await b.getAttribute('title')) || '';
      if ((re.test(text) || re.test(title)) && (await b.isEnabled())) return b;
    }
    await sleep(400);
  }
  return null;
}

async function clickVisibleButton(driver, re) {
  const button = await waitVisibleButton(driver, re, 3000);
  if (!button) return false;
  await button.click();
  return true;
}

async function waitChatIdle(driver, timeoutMs = 120000) {
  await driver.wait(async () => {
    try {
      const ta = await chatTextarea(driver);
      return (await ta.getAttribute('disabled')) === null;
    } catch { return false; }
  }, timeoutMs, 'chat turn did not finish');
  await sleep(800);
}

/** Wait until a NEW app-owned Notebook operation prompt has reached the model. */
async function waitOperationRequest(driver, beforeCount, timeoutMs = 60000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const requests = await fakeRequests();
    const operation = requests.slice(beforeCount).find((req) => {
      const text = (req.body?.messages || []).map((m) => String(m.content ?? '')).join('\n');
      return text.includes('UNTRUSTED ANALYSIS DATA');
    });
    if (operation) return operation;
    await sleep(500);
  }
  return null;
}

async function clickByText(driver, re) {
  return driver.executeScript(`
    const re = new RegExp(arguments[0], 'i');
    const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent !== null && re.test((x.innerText || '').trim()));
    if (!b) return false;
    b.click();
    return true;
  `, re.source);
}

async function caseExtractTasks(driver, projectA, projectB, kb) {
  await gotoNotebook(driver);
  await waitFor(async () => {
    const body = await driver.executeScript('return document.body.innerText || "";');
    return body.includes(kb.docs[0].name);
  }, 60000);

  // Ambient project A: the Project Library selector is the ONE chat context.
  const selectedA = await selectLibraryProject(driver, 'Authority Project A');
  const ambient = await driver.executeScript(`
    const trigger = [...document.querySelectorAll('[role="combobox"]')].find((x) => x.offsetParent !== null && /Authority Project|Veldu verkefni|Select a project/i.test(x.innerText || ''));
    return trigger ? (trigger.innerText || '').trim() : '';
  `);
  check('X-ambient-project-a', selectedA && /Authority Project A/i.test(ambient), `selected=${selectedA} ambient selector=${ambient}`);

  await selectNotebookDocs(driver, [kb.docs[0].name]);
  await fakeReset();
  await fakeQueue([
    'Greiningin er tilbúin.' + '\n' +
    action('show_result', {
      title: 'Greining',
      content: '# Greining\n\n- Steypa í grunn þarf 40 daga.\n- Verktaki hefur ekki skilað öryggisáætlun.\n',
    }),
  ]);
  await sendChat(driver, 'Greindu skjalið.', { timeoutMs: 120000 });
  const resultVisible = await waitFor(async () => {
    const body = await driver.executeScript('return document.body.innerText || "";');
    return /Extract Tasks|Draga út verkefni/i.test(body);
  }, 30000, 500);
  check('X-result-panel', Boolean(resultVisible), 'Results panel with the Extract Tasks control');
  if (!resultVisible) return;

  const aBefore = await taskTitles(driver, projectA.id);
  const bBefore = await taskTitles(driver, projectB.id);
  const rfiBefore = await rfiCount(driver, projectA.id);

  // One extraction through the REAL controls: Results tab → Extract Tasks →
  // the named project in the picker. `handleExtractTasks` switches to Guide and
  // auto-sends, so each run starts by returning to Results.
  const extractInto = async (projectName, response) => {
    let control = await waitButtonContaining(driver, ['Extract Tasks', 'Draga út verkefni'], 3000);
    if (!control) {
      const onResults = await openResultsTab(driver);
      if (!onResults) throw new Error('Results tab could not be opened for extraction');
      control = await waitButtonContaining(driver, ['Extract Tasks', 'Draga út verkefni'], 20000);
    }
    if (!control) {
      const buttons = await driver.executeScript(
        "return [...document.querySelectorAll('button')].filter((b) => b.offsetParent !== null).map((b) => (b.innerText || '').trim()).filter(Boolean).slice(0, 80);"
      );
      throw new Error(`Extract Tasks control not found; visible buttons=${JSON.stringify(buttons)}`);
    }
    await fakeQueue([response]);
    const before = (await fakeRequests()).length;
    // The Results header is inside a scroll container that WebDriver reports as
    // not interactable even though the control is visible; a DOM click drives
    // the SAME React handler the user's click does.
    await driver.executeScript('arguments[0].click();', control);
    await sleep(700);
    const picker = await waitButtonContaining(driver, [projectName], 8000);
    if (!picker) throw new Error(`the extraction picker did not offer ${projectName}`);
    await driver.executeScript('arguments[0].click();', picker);
    const operation = await waitOperationRequest(driver, before, 60000);
    if (!operation) throw new Error('the extraction turn never sent its app-owned operation prompt');
    await waitChatIdle(driver, 120000);
    return operation;
  };

  // 1) A model response that names the WRONG project and another register.
  await extractInto('Authority Project B', [
    action('create_task', { title: 'INJECTED-CROSS-PROJECT', projectId: projectA.id }) +
      '\n' + action('create_rfi', { subject: 'INJECTED-RFI', question: 'x' }),
  ].join(''));
  const aAfterBad = await taskTitles(driver, projectA.id);
  const bAfterBad = await taskTitles(driver, projectB.id);
  const rfiAfterBad = await rfiCount(driver, projectA.id);
  check('X-wrong-project-refused', !aAfterBad.includes('INJECTED-CROSS-PROJECT') && !bAfterBad.includes('INJECTED-CROSS-PROJECT'), `A=${JSON.stringify(aAfterBad)} B=${JSON.stringify(bAfterBad)}`);
  check('X-other-register-refused', rfiAfterBad === rfiBefore, `RFIs ${rfiBefore}->${rfiAfterBad}`);
  check('X-ambient-untouched', aAfterBad.length === aBefore.length, `A tasks ${aBefore.length}->${aAfterBad.length}`);

  // 2) A clean extract → the SELECTED project B, not ambient A.
  await extractInto('Authority Project B', action('create_task', { title: 'Útdráttarverkþáttur' }));
  const createdInB = await waitFor(async () => (await taskTitles(driver, projectB.id)).includes('Útdráttarverkþáttur'), 30000, 700);
  const aFinal = await taskTitles(driver, projectA.id);
  const bFinal = await taskTitles(driver, projectB.id);
  check('X-selected-project-created', Boolean(createdInB), `B=${JSON.stringify(bFinal)}`);
  check('X-ambient-not-used', !aFinal.includes('Útdráttarverkþáttur') && aFinal.length === aBefore.length, `A=${JSON.stringify(aFinal)}`);
  const requests = await fakeRequests();
  const operationPrompt = [...requests].reverse().find((req) => {
    const text = (req.body?.messages || []).map((m) => String(m.content ?? '')).join('\n');
    return text.includes('UNTRUSTED ANALYSIS DATA');
  });
  const allPromptText = operationPrompt
    ? (operationPrompt.body.messages || []).map((m) => String(m.content ?? '')).join('\n')
    : '';
  // The H1 contract is about the APP-OWNED OPERATION INSTRUCTION, not the
  // surrounding system directive (which legitimately names the selected project
  // for tool grounding). Check the user message that carries the operation.
  const operationMessage = operationPrompt
    ? (operationPrompt.body.messages || [])
        .filter((m) => m.role === 'user')
        .map((m) => String(m.content ?? ''))
        .find((text) => text.includes('UNTRUSTED ANALYSIS DATA')) || ''
    : '';
  check('X-operation-prompt', Boolean(operationPrompt), operationPrompt ? 'the app-owned operation prompt reached the model' : 'no operation prompt');
  check(
    'X-no-project-id-in-operation-message',
    Boolean(operationMessage) && !operationMessage.includes(projectB.id),
    `operation message carries selected id=${operationMessage.includes(projectB.id)} systemPromptCarriesId=${allPromptText.includes(projectB.id)} chars=${operationMessage.length}`
  );
  report.cases['X-detail'] = {
    ok: true,
    detail: JSON.stringify({
      ambient,
      aBefore, bBefore, aFinal, bFinal,
      rfiBefore, rfiAfterBad,
      operationMessageHasNoProjectId: Boolean(operationMessage) && !operationMessage.includes(projectB.id),
      operationMessageChars: operationMessage.length,
      wholePromptHasSelectedId: allPromptText.includes(projectB.id),
    }),
  };
}

// ── R. Restore / attestation ────────────────────────────────────────────────

async function startJarvisWriteRun(driver, projectA) {
  await gotoProject(driver, projectA.id);
  await openAtlas(driver);
  await fakeReset();
  const marker = `[[CLOSEOUT_${Date.now()}]]`;
  const instruction = 'JARVIS: Create a task called Restore-Probe.';
  const reply = `Byrjað.${action('start_jarvis_workflow', { goal: instruction, projectId: projectA.id })}`;
  await fakeControl('/__test__/jarvis-config', { chatAction: { marker, text: reply } });
  await fakeQueue([reply]);
  await sendChat(driver, `${instruction} ${marker}`, { timeoutMs: 120000 });
  await fakeControl('/__test__/jarvis-config', { chatAction: null });
  const finished = await waitFor(async () => {
    const runs = await jarvisRuns(driver);
    const run = runs[runs.length - 1];
    if (!run) return null;
    if (!['completed', 'failed', 'cancelled'].includes(run.status)) return null;
    return run;
  }, 120000, 1000);
  return finished;
}

async function caseRestore(driver, projectA, stopMain) {
  const run = await startJarvisWriteRun(driver, projectA);
  check('R-run-created', Boolean(run), run ? `${run.id} status=${run.status}` : 'no run');
  if (!run) return { driver };
  const applied = (run.actions || []).filter((a) => a.status === 'applied');
  const allTasksAfterRun = await taskTitles(driver, projectA.id);
  const newTasks = allTasksAfterRun.filter((t) => t !== 'Verkþáttur A1');
  const tasksWithProbe = allTasksAfterRun.filter((t) => /Restore-Probe|JARVIS/i.test(t));
  const analysisSteps = Object.values(run.steps || {}).filter((s) => s.kind === 'analysis');
  const emptyRegisterSteps = analysisSteps.filter((s) => !s.sourceId && s.status === 'completed' && s.outcome === 'no_findings');
  check(
    'R-empty-register-workers-not-called',
    emptyRegisterSteps.length > 0 && analysisSteps.every((s) => s.status === 'completed'),
    `analysis=${analysisSteps.map((s) => `${s.topic}:${s.status}/${s.outcome || '-'}/attempts=${s.attempts}`).join(',')}`
  );
  check('R-action-applied', run.status === 'completed' && applied.length > 0, `actions=${JSON.stringify(run.actions)}`);
  check('R-task-exists', newTasks.length === 1 && tasksWithProbe.length === 1, `new=${JSON.stringify(newTasks)} all=${JSON.stringify(allTasksAfterRun)}`);
  report.cases['R-detail'] = { ok: true, detail: JSON.stringify({ runId: run.id, status: run.status, actions: run.actions }) };
  if (run.status !== 'completed' || applied.length === 0) return { driver };

  // Close the first instance before touching the isolated database or starting
  // a second WebView2 on the same profile.
  await stopMain();
  await sleep(1500);

  // Remove the durable attestation from the ISOLATED database.
  const dbPath = join(DATA_ROOT, 'database', 'gunnars.db');
  const db = new DatabaseSync(dbPath);
  const before = db.prepare("select count(*) as n from agent_action_log where id like 'jarvis-%'").get();
  db.exec("delete from agent_action_log where id like 'jarvis-%'");
  const after = db.prepare("select count(*) as n from agent_action_log where id like 'jarvis-%'").get();
  db.close();
  check('R-attestation-removed', Number(before?.n || 0) > 0 && Number(after?.n || 0) === 0, `rows ${before?.n}->${after?.n}`);

  // Restart on the same isolated root. The previous WebView2 process must be
  // gone before a new one can own the same profile; retry rather than fail.
  let session = null;
  for (let attempt = 1; attempt <= 6 && !session; attempt += 1) {
    try {
      session = await startSession({ dataRoot: DATA_ROOT, base: FAKE_BASE, label: `closeout-restore-${attempt}` });
    } catch (e) {
      if (!/already running/i.test(String(e?.message || e))) throw e;
      note(`restart attempt ${attempt} waited for the previous app process to exit`);
      await sleep(3000);
    }
  }
  if (!session) throw new Error('could not restart the app: the previous process did not exit');
  const d2 = session.driver;
  await waitMount(d2);
  await useFakeModel(d2);
  // Watch from mount: a withheld run must never flash as completed.
  let flashedCompleted = false;
  const watchUntil = Date.now() + 12000;
  while (Date.now() < watchUntil) {
    const runs = await jarvisRuns(d2);
    const target = runs.find((r) => r.id === run.id);
    if (target?.status === 'completed') flashedCompleted = true;
    await sleep(300);
  }
  const restoreError = await d2.executeScript("return document.querySelectorAll('[data-jarvis-restore-error]').length;");
  await gotoProject(d2, projectA.id);
  await openAtlas(d2);
  await sleep(2500);
  const panel = await d2.executeScript(`
    const p = document.querySelector('[data-jarvis-panel]');
    return p ? { status: p.getAttribute('data-jarvis-status'), text: (p.innerText || '').slice(0, 1200), restoreError: document.querySelectorAll('[data-jarvis-restore-error]').length } : null;
  `);
  const runs = await jarvisRuns(d2);
  const target = runs.find((r) => r.id === run.id);
  const tasksAfter = await taskTitles(d2, projectA.id);
  check('R-no-completed-flash', !flashedCompleted, `completedObserved=${flashedCompleted}`);
  check('R-not-presented-completed', !target || target.status !== 'completed', `status=${target?.status ?? 'withheld'}`);
  check('R-withheld-or-error', Boolean(restoreError) || (target && target.status === 'failed') || !target, `restoreErrorNodes=${restoreError} status=${target?.status ?? 'withheld'}`);
  const probeTitle = 'Fylgja eftir niðurstöðum JARVIS';
  const replayCount = tasksAfter.filter((t) => t === probeTitle).length;
  check(
    'R-no-replay',
    replayCount === 1 && tasksAfter.length === 2,
    `probe rows=${replayCount} total=${tasksAfter.length} tasks=${JSON.stringify(tasksAfter)}`
  );
  report.cases['R-after-restart'] = {
    ok: true,
    detail: JSON.stringify({ targetStatus: target?.status ?? 'withheld', restoreErrorNodes: restoreError, panel, taskCount: tasksAfter.length }),
  };
  return { driver: d2, session };
}

// ── D. Dead local endpoint ──────────────────────────────────────────────────

async function caseDeadEndpoint() {
  let session = null;
  try {
    session = await startSession({ dataRoot: DEAD_ROOT, base: 'http://127.0.0.1:18099', label: 'closeout-dead' });
    const driver = session.driver;
    await waitMount(driver);
    await useFakeModel(driver);
    const project = await seedProject(driver, 'Dead Endpoint Project');
    await seedTask(driver, project.id, 'Óvirkur verkþáttur');
    await gotoProject(driver, project.id);
    await openAtlas(driver);
    await fakeReset();
    await fakeQueue(['__SHOULD_NOT_BE_REACHED__']);
    await sendChat(driver, 'JARVIS: Greindu stöðu verkefnisins án nettengingar.', { timeoutMs: 120000 });
    const reply = await lastAssistant(driver);
    const body = await driver.executeScript('return document.body.innerText || "";').catch(() => '');
    const runs = await jarvisRuns(driver);
    const requests = await fakeRequests();
    check('D-fail-closed', runs.length === 0 || runs.every((r) => r.status === 'failed'), `runs=${runs.length}`);
    check('D-named-cause', /local|llama|staðbund|connection|tengingu|unavailable|ekki tiltækt|18099|náðist ekki/i.test(`${reply} ${body}`), `surface=${(reply || body).slice(0, 300)}`);
    check('D-no-cloud-fallback', requests.length === 0, `fake cloud requests=${requests.length}`);
    check('D-user-visible-error', reply.trim().length > 0, `chat=${reply.slice(0, 300)}`);
    report.cases['D-detail'] = {
      ok: true,
      detail: JSON.stringify({ runs: runs.map((r) => ({ id: r.id, status: r.status, error: r.error })), reply: reply.slice(0, 500), cloudRequests: requests.length }),
    };
  } finally {
    if (session) { try { await session.stop(); } catch { /* best effort */ } }
  }
}

async function main() {
  preflight();
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  mkdirSync(DATA_ROOT, { recursive: true });
  const fake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  let session = null;
  let restarted = null;
  try {
    await waitForFake();
    session = await startSession({ dataRoot: DATA_ROOT, label: 'closeout-ui' });
    let driver = session.driver;
    await waitMount(driver);
    await useFakeModel(driver);

    const projectB = await seedProject(driver, 'Authority Project B');
    const projectA = await seedProject(driver, 'Authority Project A');
    await seedTask(driver, projectA.id, 'Verkþáttur A1');
    await seedTask(driver, projectB.id, 'Verkþáttur B1');
    const kb = await seedKb(driver, [projectA.id, projectB.id], 'Closeout heimildir', [
      'Steypa í grunn tekur 40 daga. Verktaki hefur ekki skilað öryggisáætlun. Stefnt er að steypu 12. nóvember 2026.',
    ]);
    report.projects = { a: projectA.id, b: projectB.id, kb: kb.kbId };

    try { if (!ONLY || ONLY === 'V') await caseVision(driver, projectA, projectB); } catch (e) { check('V-harness', false, String(e?.message || e)); }
    try { if (!ONLY || ONLY === 'X') await caseExtractTasks(driver, projectA, projectB, kb); } catch (e) { check('X-harness', false, String(e?.message || e)); }

    // Restore needs its own app lifecycle, so it runs last in the main instance.
    try {
      if (!ONLY || ONLY === 'R') {
        const r = await caseRestore(driver, projectA, async () => {
          if (session) { try { await session.stop(); } catch { /* best effort */ } session = null; }
          await sleep(2500);
        });
        if (r?.session) restarted = r.session;
      }
    } catch (e) { check('R-harness', false, String(e?.message || e)); }

    if (restarted) { try { await restarted.stop(); } catch { /* best effort */ } }
    if (session) { try { await session.stop(); } catch { /* best effort */ } session = null; }
  } catch (e) {
    console.error(TAG, 'ERROR:', e?.stack || e);
    check('harness', false, String(e?.message || e));
  } finally {
    if (restarted) { try { await restarted.stop(); } catch { /* best effort */ } }
    if (session) { try { await session.stop(); } catch { /* best effort */ } }
  }

  // The dead-endpoint case needs the fake provider alive (for the FAST text
  // model) while the LOCAL inference endpoint is deliberately unreachable.
  try {
    if (!ONLY || ONLY === 'D') await caseDeadEndpoint();
  } catch (e) { check('D-harness', false, String(e?.message || e)); }
  try { fake.kill(); } catch { /* best effort */ }

  const failed = results.filter((r) => !r.ok);
  report.finishedAt = new Date().toISOString();
  report.passed = results.length - failed.length;
  report.total = results.length;
  writeFileSync(join(EVIDENCE_DIR, 'ui-closeout-report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n${TAG} ${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) console.log(`${TAG} failures: ${failed.map((f) => f.id).join(', ')}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
