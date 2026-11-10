/**
 * ONE ATLAS Phase B — native WebView2 acceptance for the unified dock.
 *
 * Drives the REAL built application through tauri-driver against a FRESH
 * isolated data root (`GUNNARS_DATA_DIR`), with a localhost OpenAI-compatible
 * model stand-in on `GNN_LLAMA_BASE_URL`. No production database, profile or
 * outbound integration is touched. No installer is built.
 *
 * TWO BUILD MODES, both pointed at with `GNN_ONE_DOCK_APP_EXE`:
 *
 *   - ACCEPTANCE DEBUG — an acceptance-only binary that contains the unified
 *     dock without changing the production default:
 *
 *       PowerShell:  $env:VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE='1'
 *                    npx tauri build --debug --no-bundle --target x86_64-pc-windows-gnu
 *
 *       cmd.exe:     set VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE=1
 *                    npx tauri build --debug --no-bundle --target x86_64-pc-windows-gnu
 *
 *   - PRODUCTION RELEASE — the acceptance variable UNSET, so `import.meta.env.DEV`
 *     is false and the reviewed `ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT`
 *     decides the surface:
 *
 *       npx tauri build --no-bundle --target x86_64-pc-windows-gnu
 *
 * Set `GNN_ONE_DOCK_BUILD_MODE` and `GNN_ONE_DOCK_PRODUCTION_DEFAULT` so the JSON
 * report names the build it actually drove. The harness fails closed if the
 * mounted surface is not the unified notebook surface, so a binary built without
 * it cannot pass.
 *
 * Checks:
 *   1. one visible ATLAS dock, no duplicate chat panel;
 *   2. notebook / project context in the ATLAS interface;
 *   3. durable legacy transcript restoration;
 *   4. document references/citations restore after an application restart;
 *   5. a stream survives navigation away and back;
 *   6. Stop works after navigation, clicked while the stream is demonstrably
 *      active, and the transport confirms cancellation BEFORE natural
 *      completion;
 *   7. Clear during an active stream leaves nothing behind;
 *   8. geometry at 1366x768 and 1920x1080, including client-area dimensions and
 *      every edge measurement;
 *   9. "Ask ATLAS" opens and focuses the composer without sending;
 *  10. pointer AND keyboard resize change the dock within 320-520 px;
 *  11. collapse produces the 44 px rail, widens the workspace, and reopening
 *      restores the doc and its conversation;
 *  12. Work Products open and are usable without clipping;
 *  13. a long answer is rendered ONCE after collapse/reopen (local full answer
 *      reconciled with its truncated durable row);
 *  14. production data is byte-identical before/after;
 *  15. every screenshot and the JSON report come from the SAME binary, whose
 *      SHA-256 is recorded before and after the run.
 *
 * Run (acceptance debug):
 *   $env:VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE='1'
 *   npx tauri build --debug --no-bundle --target x86_64-pc-windows-gnu
 *   node .e2e-tauri/atlas-one-dock.mjs
 *
 * Run (production release, acceptance variable unset):
 *   npx tauri build --no-bundle --target x86_64-pc-windows-gnu
 *   $env:GNN_ONE_DOCK_APP_EXE=<release exe>
 *   $env:GNN_ONE_DOCK_BUILD_MODE='production release'
 *   $env:GNN_ONE_DOCK_PRODUCTION_DEFAULT='true'
 *   node .e2e-tauri/atlas-one-dock.mjs
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const DEFAULT_APP_EXE = join(
  REPO,
  'src-tauri',
  'target',
  'x86_64-pc-windows-gnu',
  'debug',
  'gunnars-notebook.exe'
);
const APP_EXE = process.env.GNN_ONE_DOCK_APP_EXE || DEFAULT_APP_EXE;
const ROOT = process.env.GNN_ONE_DOCK_ROOT || join(os.tmpdir(), `gn_one_dock_${process.pid}_${Date.now()}`);
const EVIDENCE =
  process.env.GNN_ONE_DOCK_EVIDENCE_DIR ||
  join(REPO, 'docs', 'acceptance-evidence', '2026-10-30-one-atlas-phase-b');
const BUILD_MODE = process.env.GNN_ONE_DOCK_BUILD_MODE || 'acceptance-env debug binary';
const KEEP_ROOT = process.env.GNN_ONE_DOCK_KEEP_ROOT === '1';
const MODEL = 'qwen3.5:4b';

const NOTEBOOK_NAME = 'ONE ATLAS Native Notebook';
const PROJECT_NAME = 'ONE ATLAS Native Project';
const DOCUMENT_NAME = 'Steypuskjal';
const HISTORY_MARK = 'NATIVE-PHASE-B-DURABLE-HISTORY';
const CITATION_MARK = 'NATIVE-PHASE-B-CITATION';
const SURVIVE_MARK = 'STREAM-SURVIVE';
const STOP_MARK = 'STREAM-STOP';
const CLEAR_MARK = 'STREAM-CLEAR';
const LONG_MARK = 'LONG-RESPONSE';
const LONG_ANSWER_MARK = 'LONG-ANSWER-BODY';
const LONG_TAIL = 'LONG-ANSWER-END';
const ASK_MARK = 'ASK-ATLAS-NO-SEND';
const IDENTICAL_TURN_MARK = 'NATIVE-PHASE-B-IDENTICAL-TURN';
const IMMEDIATE_ANSWER = 'NATIVE ATLAS ANSWER';
const LEGACY_REPEAT_MARK = 'NATIVE-PHASE-B-LEGACY-REPEAT';
const LEGACY_REPEAT_ANSWER = 'NATIVE-PHASE-B-LEGACY-ANSWER';
const WORK_PRODUCT_TITLE = 'ONE ATLAS Native Work Product';
const WORK_PRODUCT_BODY = 'WORK-PRODUCT-BODY-NOT-CLIPPED';
const SECOND_NOTEBOOK_NAME = 'ONE ATLAS Native Specs';
const FOLDER_ONE_DOC = 'Fundargerð 007';
const FOLDER_TWO_DOC = 'Verkefnalýsing rev B';
const MULTI_FOLDER_MARK = 'MULTI-FOLDER-PROBE';
const MULTI_FOLDER_ANSWER =
  `${FOLDER_ONE_DOC} segir að brunahólfun skuli lokið 15. desember 2026, en ` +
  `${FOLDER_TWO_DOC} segir að steypa skuli vera C30/37.`;
const ACCEPTANCE_BUILD_ENV =
  process.env.VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE === '1'
    ? 'VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE=1'
    : '(unset)';

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase();
}

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  binarySha256AtStart: existsSync(APP_EXE) ? sha256File(APP_EXE) : null,
  acceptanceBuildEnv: ACCEPTANCE_BUILD_ENV,
  buildMode: BUILD_MODE,
  productionDefault:
    process.env.GNN_ONE_DOCK_PRODUCTION_DEFAULT === 'true'
      ? true
      : process.env.GNN_ONE_DOCK_PRODUCTION_DEFAULT === 'false'
        ? false
        : null,
  isolatedRoot: ROOT,
  outboundIntegrations: 'none configured; fresh isolated data root; no production database copied',
  mode: `native WebView2 driver chain + ${BUILD_MODE} + isolated data root + localhost model stand-in`,
  checks: results,
  providerRequests: [],
  streams: [],
  geometry: {},
  evidenceFiles: [],
  productionSnapshot: null,
};

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build the debug binary first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  return missing;
}

// ---- localhost model stand-in ---------------------------------------------------
const mock = { server: null, port: 0, requests: [], streams: [], streamingCount: 0, nextStreamId: 1 };

function lastUserMessage(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') return String(messages[i].content ?? '');
  }
  return '';
}

function modeFor(text) {
  if (text.includes(MULTI_FOLDER_MARK)) return 'multi';
  if (text.includes(LONG_MARK)) return 'long';
  if (text.includes(SURVIVE_MARK)) return 'survive';
  if (text.includes(STOP_MARK)) return 'stop';
  if (text.includes(CLEAR_MARK)) return 'clear';
  return 'immediate';
}

function latestStream(mode) {
  for (let i = mock.streams.length - 1; i >= 0; i -= 1) {
    if (mock.streams[i].mode === mode) return mock.streams[i];
  }
  return null;
}

function startMockProvider() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = String(req.url ?? '');
      const method = String(req.method ?? 'GET').toUpperCase();
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': '*',
      };
      if (method === 'OPTIONS') {
        res.writeHead(204, cors);
        res.end();
        return;
      }
      if (url === '/health') {
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return;
      }
      if (url === '/slots') {
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify([{ id: 0, state: '0', n_ctx: 8192 }]));
        return;
      }
      if (url === '/props') {
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ model_path: 'Qwen3.5-4B-Q4_K_M.gguf', build_info: 'native-phase-b' }));
        return;
      }
      if (url === '/v1/models') {
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] }));
        return;
      }
      if (method !== 'POST' || !url.endsWith('/v1/chat/completions')) {
        res.writeHead(404, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }
      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 2_000_000) req.destroy();
      });
      req.on('end', () => {
        let body = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }
        const user = lastUserMessage(body);
        const mode = modeFor(user);
        const streamId = mock.nextStreamId;
        mock.nextStreamId += 1;
        const record = {
          id: streamId,
          at: Date.now(),
          streaming: body.stream === true,
          mode,
          lastUser: user.slice(0, 300),
          lastUserFull: user,
          planned: 0,
          sent: 0,
          completedNaturally: false,
          clientClosed: false,
          completedAt: null,
          clientClosedAt: null,
        };
        mock.requests.push({
          at: Date.now(),
          streaming: body.stream === true,
          mode,
          lastUser: user.slice(0, 300),
          lastUserFull: user,
        });
        mock.streams.push(record);
        report.streams = mock.streams;
        mock.streamingCount += 1;

        if (body.stream !== true) {
          record.completedNaturally = true;
          record.completedAt = Date.now();
          res.writeHead(200, { ...cors, 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'native-phase-b',
              object: 'chat.completion',
              model: MODEL,
              choices: [
                { index: 0, message: { role: 'assistant', content: 'Tilbúið.' }, finish_reason: 'stop' },
              ],
              usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
            })
          );
          return;
        }

        let chunks;
        if (mode === 'immediate') {
          chunks = ['NATIVE ATLAS ANSWER'];
        } else if (mode === 'multi') {
          const seesOne = user.includes(FOLDER_ONE_DOC);
          const seesTwo = user.includes(FOLDER_TWO_DOC);
          chunks = [
            seesOne && seesTwo
              ? MULTI_FOLDER_ANSWER
              : seesOne
                ? `${FOLDER_ONE_DOC} segir að brunahólfun skuli lokið 15. desember 2026.`
                : seesTwo
                  ? `${FOLDER_TWO_DOC} segir að steypa skuli vera C30/37.`
                  : 'Engin skjöl fundust um kjallara.',
          ];
        } else if (mode === 'stop') {
          // Long enough that the navigation round trip cannot outlive it; the
          // check is only valid if the stream is still running at the click.
          chunks = Array.from({ length: 120 }, (_, i) => `STREAM-${i + 1} `);
        } else if (mode === 'long') {
          const bodyText = 'Steypa og burðarvirki. '.repeat(90);
          const full = `${LONG_ANSWER_MARK} ${bodyText}${LONG_TAIL}`;
          chunks = [];
          for (let i = 0; i < full.length; i += 120) chunks.push(full.slice(i, i + 120));
        } else if (mode === 'survive') {
          chunks = Array.from({ length: 30 }, (_, i) => `STREAM-${i + 1} `);
        } else {
          chunks = Array.from({ length: 20 }, (_, i) => `STREAM-${i + 1} `);
        }
        record.planned = chunks.length;
        const delay = mode === 'immediate' ? 0 : mode === 'stop' ? 200 : 140;
        res.writeHead(200, {
          ...cors,
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        let index = 0;
        let closed = false;
        res.on('close', () => {
          closed = true;
          if (!record.completedNaturally) {
            record.clientClosed = true;
            record.clientClosedAt = Date.now();
          }
        });
        const writeNext = () => {
          if (closed || res.writableEnded || res.destroyed) return;
          if (index >= chunks.length) {
            record.completedNaturally = true;
            record.completedAt = Date.now();
            record.sent = index;
            res.write(
              `data: ${JSON.stringify({
                id: 'native-phase-b',
                object: 'chat.completion.chunk',
                choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              })}\n\n`
            );
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }
          const content = chunks[index];
          index += 1;
          record.sent = index;
          res.write(
            `data: ${JSON.stringify({
              id: 'native-phase-b',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: { content }, finish_reason: null }],
            })}\n\n`
          );
          if (delay === 0) writeNext();
          else setTimeout(writeNext, delay);
        };
        writeNext();
      });
    });
    server.listen(0, '127.0.0.1', () => {
      mock.server = server;
      mock.port = server.address().port;
      resolve();
    });
  });
}

// ---- page helpers ---------------------------------------------------------------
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

async function navigate(driver, hash) {
  await driver.executeScript(`window.location.hash = ${JSON.stringify(hash)};`);
  await sleep(900);
}

async function bodyText(driver) {
  return driver.executeScript('return document.body ? document.body.innerText : "";');
}

async function waitForRoot(driver) {
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    90000,
    'app UI did not mount'
  );
}

async function waitForDock(driver) {
  await driver.wait(
    until.elementLocated(By.css('[data-testid="notebook-atlas-dock"]')),
    45000,
    'ATLAS dock did not render'
  );
  await sleep(700);
}

async function chatTextarea(driver) {
  const ta = await driver.wait(
    until.elementLocated(By.css('[data-testid="notebook-atlas-dock"] textarea')),
    20000,
    'dock composer missing'
  );
  await driver.wait(until.elementIsVisible(ta), 10000, 'dock composer not visible');
  return ta;
}

async function typeIntoComposer(driver, text) {
  const ta = await chatTextarea(driver);
  await driver.wait(until.elementIsEnabled(ta), 30000, 'composer stayed disabled');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  return ta;
}

async function sendText(driver, text) {
  const ta = await typeIntoComposer(driver, text);
  await ta.sendKeys(Key.ENTER);
}

async function clickByTestId(driver, testId) {
  const el = await driver.wait(
    until.elementLocated(By.css(`[data-testid="${testId}"]`)),
    15000,
    `${testId} missing`
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', el);
  return el;
}

async function confirmDialog(driver) {
  const confirm = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//*[@role='dialog' or @role='alertdialog']//button[normalize-space(.)='Clear' or normalize-space(.)='Hreinsa']"
      )
    ),
    15000,
    'clear confirmation missing'
  );
  await driver.executeScript('arguments[0].click()', confirm);
  await sleep(900);
}

function readConversation(id) {
  const db = new DatabaseSync(join(ROOT, 'database', 'gunnars.db'), { readOnly: true });
  try {
    const row = db.prepare('SELECT id, project_id, messages FROM ai_conversations WHERE id = ?1').get(id);
    if (!row) return null;
    let messages = [];
    try {
      messages = JSON.parse(String(row.messages ?? '[]'));
    } catch {
      messages = [];
    }
    return { id: row.id, projectId: row.project_id, messages: Array.isArray(messages) ? messages : [] };
  } finally {
    db.close();
  }
}

function chunksForDocument(documentId) {
  if (!documentId) return 0;
  const db = new DatabaseSync(join(ROOT, 'database', 'gunnars.db'), { readOnly: true });
  try {
    const row = db
      .prepare('SELECT metadata FROM knowledge_base_documents WHERE id = ?1')
      .get(documentId);
    if (!row?.metadata) return 0;
    let assetId = '';
    try {
      assetId = String(JSON.parse(String(row.metadata)).assetId ?? '');
    } catch {
      return 0;
    }
    if (!assetId) return 0;
    return Number(
      db.prepare('SELECT COUNT(*) AS c FROM chunks WHERE asset_id = ?1').get(assetId).c ?? 0
    );
  } finally {
    db.close();
  }
}

async function waitForChunks(documentId, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  let last = 0;
  while (Date.now() < deadline) {
    last = chunksForDocument(documentId);
    if (last > 0) return last;
    await sleep(1000);
  }
  return last;
}

/**
 * Seed ONE readable chunk in a linked Notebook without starting the ingest
 * worker. Ingestion into two real folders is proven separately by
 * `one-atlas-reconciliation-ingestion.mjs`; this acceptance is about the
 * RETRIEVAL scope and the citations, and a background indexer holding the
 * shared connection would make the chat turn measure the worker, not Atlas.
 */
function seedRetrievalChunk(knowledgeBaseId, name, text) {
  const db = new DatabaseSync(join(ROOT, 'database', 'gunnars.db'));
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const now = Date.now();
    const docId = randomUUID();
    const assetId = randomUUID();
    const fileName = `${name}.txt`;
    const digest = createHash('sha256').update(text).digest('hex');
    db.prepare(
      `INSERT INTO assets
         (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
       VALUES (?1, NULL, 'document', ?2, ?3, 'text/plain', ?4, ?5, 'upload', 'searchable', ?6, ?6)`
    ).run(assetId, fileName, `seed/${fileName}`, digest, Buffer.byteLength(text), now);
    db.prepare(
      `INSERT INTO knowledge_base_documents
         (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at)
       VALUES (?1, ?2, ?3, '', 'txt', ?4, ?5, ?5)`
    ).run(
      docId,
      knowledgeBaseId,
      fileName,
      JSON.stringify({
        assetId,
        extension: 'txt',
        modality: 'native_text',
        processingStatus: 'completed',
        size: Buffer.byteLength(text),
      }),
      now
    );
    db.prepare(
      `INSERT INTO chunks
         (id, asset_id, chunk_index, text, token_estimate, char_count, created_at)
       VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6)`
    ).run(
      `${assetId}_0`,
      assetId,
      text,
      Math.ceil(text.length / 4),
      text.length,
      now
    );
    return { docId, assetId };
  } finally {
    db.close();
  }
}

function platformEnv() {
  return {
    GUNNARS_DATA_DIR: ROOT,
    WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2'),
    GNN_LLAMA_BASE_URL: `http://127.0.0.1:${mock.port}`,
  };
}

async function bootSession(label) {
  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: platformEnv(),
    label,
    mountTimeoutMs: 90000,
  });
  const driver = session.driver;
  await waitForRoot(driver);
  return { session, driver };
}

async function configureLocalProvider(driver) {
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'ollama',
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
    },
  });
  await driver.executeScript(`
    localStorage.setItem('gunnars-ai-settings', JSON.stringify({
      version: 34,
      state: {
        aiProvider: 'ollama',
        autonomousAgentEnabled: false,
        inboxWatchEnabled: false,
        calendarWatchEnabled: false
      }
    }));
    window.location.reload();
  `);
  await waitForRoot(driver);
  await sleep(1200);
}

async function seedSyntheticData(driver) {
  const project = await invoke(driver, 'project_create', {
    data: { name: PROJECT_NAME, status: 'active' },
  });
  const kb = await invoke(driver, 'knowledgebase_create', {
    data: { name: NOTEBOOK_NAME },
  });
  await invoke(driver, 'project_link_knowledge_base', {
    projectId: project.id,
    knowledgeBaseId: kb.id,
  });
  await invoke(driver, 'knowledgebase_add_document', {
    data: {
      knowledgeBaseId: kb.id,
      name: DOCUMENT_NAME,
      content: 'Steypa skal vera C30/37. Stálstangir K12. Þetta er prófunarskjal.',
      docType: 'text',
    },
  });
  const workProduct = await invoke(driver, 'artifact_create', {
    data: {
      projectId: project.id,
      title: WORK_PRODUCT_TITLE,
      artifactType: 'execution_plan',
      templateKey: '',
      blocks: [
        { id: 'h-work', type: 'heading', level: 1, text: WORK_PRODUCT_TITLE },
        { id: 'p-work', type: 'paragraph', text: WORK_PRODUCT_BODY },
      ],
      sourceManifest: [],
      createdBy: 'user',
    },
  });
  const conversationId = `nb_${kb.id}`;
  const conversationMessages = [
    { role: 'user', kind: 'user', content: `${HISTORY_MARK} — hvað segir skjalið?` },
    {
      role: 'assistant',
      kind: 'assistant',
      content: `${HISTORY_MARK} — svarið vísar í ${CITATION_MARK}.`,
      documentReferences: [DOCUMENT_NAME],
      projectId: project.id,
    },
  ];
  // The Notebook surface can be displayed before or after the linked project
  // resolves, so the canonical identity is either the base id or
  // `nb_<kb>::<project>`. Seed both with the same durable history; the harness
  // reads the ACTIVE identity from the rendered surface.
  await invoke(driver, 'conversation_save', {
    data: {
      id: conversationId,
      projectId: null,
      title: 'ONE ATLAS Phase B',
      messages: conversationMessages,
    },
  });
  await invoke(driver, 'conversation_save', {
    data: {
      id: `${conversationId}::${project.id}`,
      projectId: project.id,
      title: 'ONE ATLAS Phase B',
      messages: conversationMessages,
    },
  });
  return { project, kb, conversationId, workProduct };
}

/**
 * Add a SECOND linked Notebook folder and upload one real, chunked document
 * into each folder. Called AFTER the original transcript checks so the existing
 * `knowledgebase:list` order (and the selected Notebook) is unchanged.
 */
async function seedSecondFolder(driver, seeded) {
  const kbTwo = await invoke(driver, 'knowledgebase_create', {
    data: { name: SECOND_NOTEBOOK_NAME },
  });
  await invoke(driver, 'project_link_knowledge_base', {
    projectId: seeded.project.id,
    knowledgeBaseId: kbTwo.id,
  });

  const folderOne = seedRetrievalChunk(
    seeded.kb.id,
    FOLDER_ONE_DOC,
    `${FOLDER_ONE_DOC}\nBrunahólfun í kjallara skal lokið 15. desember 2026. Ábyrgð: Anna Jónsdóttir.`
  );
  const folderTwo = seedRetrievalChunk(
    kbTwo.id,
    FOLDER_TWO_DOC,
    `${FOLDER_TWO_DOC}\nSteypa í kjallara skal vera C30/37 og þjappað með 98% Proctor.`
  );
  check(
    'two folders are indexed for retrieval',
    !!folderOne.docId && !!folderTwo.docId,
    `${FOLDER_ONE_DOC}:1 chunk · ${FOLDER_TWO_DOC}:1 chunk`
  );
  await sleep(500);
  return { kbTwo, folderOneDocId: folderOne.docId, folderTwoDocId: folderTwo.docId };
}

async function visibleSurfaceCount(driver) {
  return driver.executeScript(`
    const visible = (el) => {
      if (!el) return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
        r.left < window.innerWidth && r.top < window.innerHeight;
    };
    return {
      docks: [...document.querySelectorAll('[data-testid="notebook-atlas-dock"]')].filter(visible).length,
      surfaces: [...document.querySelectorAll('[data-testid="atlas-chat-surface"]')].filter(visible).length,
      legacy: [...document.querySelectorAll('[data-testid="notebook-legacy-chat-panel"]')].filter(visible).length,
      surfaceKinds: [...document.querySelectorAll('[data-testid="atlas-chat-surface"]')]
        .filter(visible)
        .map((el) => el.getAttribute('data-atlas-surface-kind'))
    };
  `);
}

async function openResultForOneShot(driver) {
  // The Sources panel and its per-document View action live in the Guide tab's
  // My Library scope. Viewing a document populates the Results panel through
  // the production path, which offers the one-shot Extract Tasks operation.
  await clickByTestId(driver, 'nb-guide-tab');
  await clickByTestId(driver, 'nb-my-library');
  await clickByTestId(driver, 'notebook-view-document');
  await waitFor(
    async () =>
      await driver.executeScript(
        'return !!document.querySelector(\'[data-testid="notebook-extract-tasks"]\');'
      ),
    30000,
    'document view did not offer Extract Tasks'
  );
}

async function activeIdentity(driver) {
  return driver.executeScript(
    `const el = document.querySelector('[data-testid="atlas-chat-surface"]');
     return el ? el.getAttribute('data-atlas-conversation-identity') : null;`
  );
}

/** Occurrences of `needle` in `text` (a plain count, not a substring search). */
function countOccurrences(text, needle) {
  return (String(text ?? '').split(needle).length - 1);
}

/** Text of the ONE visible ATLAS surface, excluding an exiting route copy. */
async function visibleSurfaceText(driver) {
  return driver.executeScript(`
    const visible = (el) => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 &&
        r.left < window.innerWidth && r.top < window.innerHeight;
    };
    const el = [...document.querySelectorAll('[data-testid="atlas-chat-surface"]')].find(visible);
    return el ? el.innerText : '';
  `);
}

async function geometry(driver) {
  return driver.executeScript(`
    const dock = document.querySelector('[data-testid="notebook-atlas-dock"]');
    const main = document.querySelector('[data-testid="notebook-workspace"]');
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      dockWidth: dock ? Math.round(dock.getBoundingClientRect().width) : null,
      mainWidth: main ? Math.round(main.getBoundingClientRect().width) : null,
      composerVisible: (() => {
        const ta = document.querySelector('[data-testid="notebook-atlas-dock"] textarea');
        if (!ta) return false;
        const r = ta.getBoundingClientRect();
        return r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
      })(),
    };
  `);
}

async function layoutDiagnostic(driver) {
  for (const [w, h] of [[1366, 768], [1920, 1080]]) {
    try {
      await driver.manage().window().setRect({ width: w, height: h, x: 40, y: 40 });
    } catch (e) {
      console.log(`[layout] setRect ${w}x${h} unsupported: ${e}`);
    }
    await sleep(800);
    const metrics = await driver.executeScript(`
      const rect = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
      };
      const style = (el) => {
        if (!el) return null;
        const s = getComputedStyle(el);
        return {
          margin: s.margin, padding: s.padding, background: s.backgroundColor,
          backgroundImage: s.backgroundImage, border: s.border, overflow: s.overflow,
          display: s.display, position: s.position
        };
      };
      const root = document.getElementById('root');
      const shell = root && root.firstElementChild;
      return {
        window: {
          innerWidth: window.innerWidth, innerHeight: window.innerHeight,
          outerWidth: window.outerWidth, outerHeight: window.outerHeight,
          screenX: window.screenX, screenY: window.screenY,
          screenWidth: window.screen.width, screenHeight: window.screen.height,
          devicePixelRatio: window.devicePixelRatio
        },
        document: {
          clientWidth: document.documentElement.clientWidth,
          clientHeight: document.documentElement.clientHeight,
          scrollWidth: document.documentElement.scrollWidth,
          scrollHeight: document.documentElement.scrollHeight
        },
        html: { rect: rect(document.documentElement), style: style(document.documentElement) },
        body: { rect: rect(document.body), style: style(document.body) },
        root: { rect: rect(root), style: style(root) },
        shell: { rect: rect(shell), style: style(shell) },
        dock: rect(document.querySelector('[data-testid="notebook-atlas-dock"]')),
        workspace: rect(document.querySelector('[data-testid="notebook-workspace"]')),
        atTopLeft: (() => {
          const el = document.elementFromPoint(1, 1);
          return el ? { tag: el.tagName, className: String(el.className || '').slice(0, 120), background: getComputedStyle(el).backgroundColor } : null;
        })()
      };
    `);
    report.geometry[`layout-${w}x${h}`] = metrics;
    console.log(`\n[layout] ${w}x${h}\n${JSON.stringify(metrics, null, 2)}`);

    const png = await driver.takeScreenshot();
    writeFileSync(join(EVIDENCE, `one-atlas-phase-b-layout-${w}x${h}.png`), Buffer.from(png, 'base64'));
    report.evidenceFiles.push({
      name: `one-atlas-phase-b-layout-${w}x${h}.png`,
      at: new Date().toISOString(),
    });
  }
}

async function capture(driver, name) {
  const png = await driver.takeScreenshot();
  writeFileSync(join(EVIDENCE, name), Buffer.from(png, 'base64'));
  report.evidenceFiles.push({ name, at: new Date().toISOString(), binarySha256: sha256File(APP_EXE) });
}

/** Client-area dimensions and every visible edge, measured in the real page. */
async function measureEdges(driver) {
  return driver.executeScript(`
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Math.round(r.left), top: Math.round(r.top),
        right: Math.round(r.right), bottom: Math.round(r.bottom),
        width: Math.round(r.width), height: Math.round(r.height),
      };
    };
    const dock = document.querySelector('[data-testid="notebook-atlas-dock"]');
    const rail = document.querySelector('[data-testid="notebook-atlas-rail"]');
    const workspace = document.querySelector('[data-testid="notebook-workspace"]');
    return {
      window: { innerWidth: window.innerWidth, innerHeight: window.innerHeight },
      document: {
        clientWidth: document.documentElement.clientWidth,
        clientHeight: document.documentElement.clientHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      },
      body: { clientWidth: document.body.clientWidth, clientHeight: document.body.clientHeight },
      dock: rect(dock),
      rail: rect(rail),
      workspace: rect(workspace),
      dockVisible: !!dock,
      railVisible: !!rail,
    };
  `);
}

async function dockWidth(driver) {
  return driver.executeScript(
    'const el=document.querySelector(\'[data-testid="notebook-atlas-dock"]\'); return el ? Math.round(el.getBoundingClientRect().width) : null;'
  );
}

async function workspaceWidth(driver) {
  return driver.executeScript(
    'const el=document.querySelector(\'[data-testid="notebook-workspace"]\'); return el ? Math.round(el.getBoundingClientRect().width) : null;'
  );
}

async function keyboardResize(driver, key, times) {
  const handle = await driver.findElement(By.css('[data-testid="notebook-atlas-dock-resize"]'));
  await driver.executeScript('arguments[0].focus();', handle);
  for (let i = 0; i < times; i += 1) await handle.sendKeys(key);
  await sleep(400);
}

/**
 * A real pointer drag on the separator. The component listens for
 * `pointerdown` on the handle and `pointermove`/`pointerup` on the window, so
 * this exercises the production resize path rather than setting the store.
 */
async function pointerResize(driver, deltaX) {
  await driver.executeScript(`
    const handle = document.querySelector('[data-testid="notebook-atlas-dock-resize"]');
    const rect = handle.getBoundingClientRect();
    const startX = rect.left + 2;
    const startY = rect.top + Math.min(40, rect.height / 2);
    const base = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 };
    handle.dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: startX, clientY: startY }));
    window.dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: startX + ${Number(deltaX)}, clientY: startY }));
    window.dispatchEvent(new PointerEvent('pointerup', { ...base, clientX: startX + ${Number(deltaX)}, clientY: startY }));
  `);
  await sleep(400);
}

async function openWorkProduct(driver) {
  await clickByTestId(driver, 'nb-artifacts-tab');
  await waitFor(
    async () =>
      await driver.executeScript(
        'return !!document.querySelector(\'[data-testid="artifact-list-item"]\');'
      ),
    20000,
    'work product list did not render'
  );
  const item = await driver.findElement(By.css('[data-testid="artifact-list-item"]'));
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', item);
  await waitFor(
    async () =>
      await driver.executeScript(
        'return !!document.querySelector(\'[data-testid="artifact-title-input"]\');'
      ),
    20000,
    'work product editor did not open'
  );
  await sleep(500);
}

async function measureWorkProduct(driver) {
  return driver.executeScript(`
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const workspace = document.querySelector('[data-testid="artifact-workspace"]');
    const title = document.querySelector('[data-testid="artifact-title-input"]');
    const blocks = [...document.querySelectorAll('[data-testid="artifact-block"]')].map((el) => ({
      type: el.getAttribute('data-block-type'),
      text: el.innerText,
      values: [...el.querySelectorAll('textarea,input')].map((input) => input.value),
    }));
    return {
      workspace: rect(workspace),
      title: rect(title),
      titleEditable: !!title,
      blocks,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      bodyText: document.body.innerText,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  `);
}


// ---- main -----------------------------------------------------------------------
async function main() {
  const missing = preflight();
  if (missing.length) {
    console.error('[one-dock] NOT VERIFIED — missing prerequisites:\n  - ' + missing.join('\n  - '));
    console.error('[one-dock] build the binary first (debug acceptance or production release), then set GNN_ONE_DOCK_APP_EXE');
    process.exit(2);
  }

  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(EVIDENCE, { recursive: true });
  await startMockProvider();
  console.log(`[one-dock] localhost model stand-in on 127.0.0.1:${mock.port}`);
  console.log(`[one-dock] isolated data root: ${ROOT}`);

  const before = collectProductionSnapshot();
  report.productionSnapshot = { before };
  let session = null;
  let fatal = null;

  try {
    ({ session } = await bootSession('one-dock-1'));
    let driver = session.driver;
    await configureLocalProvider(driver);
    const seeded = await seedSyntheticData(driver);

    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    await waitFor(
      async () => (await bodyText(driver)).includes(HISTORY_MARK),
      45000,
      'durable transcript did not restore'
    );

    if (process.argv.includes('--layout-diagnostic')) {
      await layoutDiagnostic(driver);
      console.log('[one-dock] layout diagnostic complete');
      return;
    }

    const surfaces = await visibleSurfaceCount(driver);
    check('one visible ATLAS dock', surfaces.docks === 1, `docks=${surfaces.docks}`);
    check('one visible ATLAS surface', surfaces.surfaces === 1, `surfaces=${surfaces.surfaces} kinds=${surfaces.surfaceKinds.join(',')}`);
    check(
      'the visible surface is the Notebook ATLAS',
      surfaces.surfaceKinds.length === 1 && surfaces.surfaceKinds[0] === 'notebook',
      surfaces.surfaceKinds.join(',')
    );
    check('no duplicate legacy chat panel', surfaces.legacy === 0, `legacy=${surfaces.legacy}`);

    const text = await bodyText(driver);
    check('notebook context shown', text.includes(NOTEBOOK_NAME), NOTEBOOK_NAME);
    check('project context shown', text.includes(PROJECT_NAME), PROJECT_NAME);
    check('durable legacy history restored', text.includes(HISTORY_MARK));
    check('document citation restored', text.includes(CITATION_MARK) && text.includes(DOCUMENT_NAME));

    // Geometry — laptop and large desktop.
    for (const [w, h] of [[1366, 768], [1920, 1080]]) {
      try {
        await driver.manage().window().setRect({ width: w, height: h, x: 40, y: 40 });
      } catch (e) {
        report.geometry[`${w}x${h}`] = { resizeSupported: false, error: String(e) };
      }
      await sleep(700);
      const g = await geometry(driver);
      const edges = await measureEdges(driver);
      report.geometry[`${w}x${h}`] = g;
      report.geometry[`edges-${w}x${h}`] = edges;
      check(`dock width in range at ${w}x${h}`, g.dockWidth >= 320 && g.dockWidth <= 520, `dock=${g.dockWidth}`);
      check(`workspace remains usable at ${w}x${h}`, g.mainWidth >= 500, `main=${g.mainWidth}`);
      check(`composer is not clipped at ${w}x${h}`, g.composerVisible === true);
      check(
        `client-area and edge measurements captured at ${w}x${h}`,
        edges.document.clientWidth > 0 &&
          edges.document.clientHeight > 0 &&
          edges.dock !== null &&
          edges.workspace !== null &&
          edges.dock.right <= edges.window.innerWidth + 1 &&
          edges.workspace.left >= 0,
        `client=${edges.document.clientWidth}x${edges.document.clientHeight} dock=${edges.dock?.left}-${edges.dock?.right} workspace=${edges.workspace?.left}-${edges.workspace?.right}`
      );
      check(
        `no whole-page horizontal overflow at ${w}x${h}`,
        edges.document.horizontalOverflow === false,
        `scroll=${edges.document.scrollWidth} client=${edges.document.clientWidth}`
      );
      await capture(driver, `one-atlas-phase-b-layout-${w}x${h}.png`);
    }

    // ── Dock resize: keyboard and pointer, both through the production
    // separator and its clamp. The width must stay inside 320–520 px.
    const widthBeforeKeys = await dockWidth(driver);
    await keyboardResize(driver, Key.ARROW_LEFT, 2);
    const widthAfterKeys = await dockWidth(driver);
    check(
      'keyboard resize changes the dock width within range',
      widthAfterKeys > widthBeforeKeys &&
        widthAfterKeys - widthBeforeKeys >= 24 &&
        widthAfterKeys <= 520,
      `${widthBeforeKeys} → ${widthAfterKeys}`
    );
    await pointerResize(driver, -48);
    const widthAfterPointer = await dockWidth(driver);
    check(
      'pointer drag changes the dock width within range',
      widthAfterPointer > widthAfterKeys &&
        widthAfterPointer - widthAfterKeys >= 36 &&
        widthAfterPointer <= 520,
      `${widthAfterKeys} → ${widthAfterPointer}`
    );
    const resizedEdges = await measureEdges(driver);
    report.geometry.resized = resizedEdges;
    check(
      'resized dock and workspace edges stay inside the client area',
      resizedEdges.dock.right <= resizedEdges.window.innerWidth + 1 &&
        resizedEdges.workspace.left >= 0 &&
        resizedEdges.document.horizontalOverflow === false,
      `dock=${resizedEdges.dock.left}-${resizedEdges.dock.right} workspace=${resizedEdges.workspace.left}-${resizedEdges.workspace.right}`
    );
    await capture(driver, 'one-atlas-phase-b-resized.png');

    // ── Collapse: 44 px rail, more usable workspace, same conversation.
    const openWorkspace = await workspaceWidth(driver);
    const openDock = await dockWidth(driver);
    await clickByTestId(driver, 'notebook-atlas-close');
    await waitFor(
      async () =>
        await driver.executeScript(
          'return !!document.querySelector(\'[data-testid="notebook-atlas-rail"]\');'
        ),
      10000,
      'collapsed rail did not render'
    );
    await sleep(400);
    const railEdges = await measureEdges(driver);
    report.geometry.collapsed = railEdges;
    check(
      'collapse produces the 44 px rail',
      railEdges.rail !== null && Math.round(railEdges.rail.width) === 44,
      `rail=${railEdges.rail?.width}`
    );
    check(
      'collapse increases usable workspace width',
      railEdges.workspace.width > openWorkspace,
      `${openWorkspace} → ${railEdges.workspace.width}`
    );
    check(
      'no duplicate dock while collapsed',
      railEdges.dockVisible === false,
      'dock present with rail'
    );
    await capture(driver, 'one-atlas-phase-b-collapsed.png');

    await clickByTestId(driver, 'notebook-atlas-open');
    await waitForDock(driver);
    await sleep(600);
    const reopenedDock = await dockWidth(driver);
    const reopenedText = await visibleSurfaceText(driver);
    check(
      'reopening restores the dock',
      reopenedDock >= 320 && reopenedDock <= 520 && Math.abs(reopenedDock - openDock) <= 2,
      `${openDock} → ${reopenedDock}`
    );
    check(
      'reopening restores the intended conversation',
      reopenedText.includes(HISTORY_MARK) && reopenedText.includes(CITATION_MARK),
      'durable conversation restored'
    );

    // ── Work Products: open the seeded document and use the editor.
    await openWorkProduct(driver);
    const workProduct = await measureWorkProduct(driver);
    report.geometry.workProduct = {
      workspace: workProduct.workspace,
      title: workProduct.title,
      horizontalOverflow: workProduct.horizontalOverflow,
    };
    const seededBodyVisible = (workProduct.blocks ?? []).some(
      (block) =>
        String(block.text ?? '').includes(WORK_PRODUCT_BODY) ||
        (block.values ?? []).some((value) => String(value).includes(WORK_PRODUCT_BODY))
    );
    check(
      'Work Product opens with the seeded body',
      workProduct.bodyText.includes(WORK_PRODUCT_TITLE) && seededBodyVisible,
      `${WORK_PRODUCT_TITLE}; blocks=${(workProduct.blocks ?? []).length}`
    );
    check(
      'Work Product editor is not clipped',
      workProduct.title !== null &&
        workProduct.title.width >= 120 &&
        workProduct.title.left >= 0 &&
        workProduct.title.right <= workProduct.innerWidth + 1 &&
        workProduct.workspace !== null &&
        workProduct.workspace.width >= 240 &&
        workProduct.horizontalOverflow === false,
      `title=${workProduct.title?.width} workspace=${workProduct.workspace?.width}`
    );
    const titleInput = await driver.findElement(By.css('[data-testid="artifact-title-input"]'));
    await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', titleInput);
    await titleInput.sendKeys(Key.chord(Key.CONTROL, 'a'));
    await titleInput.sendKeys(`${WORK_PRODUCT_TITLE} edited`);
    await sleep(300);
    const editedTitle = await driver.executeScript(
      'return document.querySelector(\'[data-testid="artifact-title-input"]\').value;'
    );
    check(
      'Work Product is usable (title edit reaches the editor)',
      editedTitle === `${WORK_PRODUCT_TITLE} edited`,
      String(editedTitle)
    );
    await capture(driver, 'one-atlas-phase-b-work-product.png');
    await clickByTestId(driver, 'nb-guide-tab');
    await waitForDock(driver);
    await sleep(400);

    // Ask ATLAS opens, focuses, and does not send the typed text.
    await typeIntoComposer(driver, ASK_MARK);
    await clickByTestId(driver, 'notebook-ask-atlas');
    await sleep(700);
    const focused = await driver.executeScript(
      'return document.activeElement === document.querySelector(\'[data-testid="notebook-atlas-dock"] textarea\');'
    );
    const composerValue = await driver.executeScript(
      'return document.querySelector(\'[data-testid="notebook-atlas-dock"] textarea\').value;'
    );
    check('Ask ATLAS focuses the composer', focused === true);
    check(
      'Ask ATLAS sends nothing',
      composerValue === ASK_MARK && !mock.requests.some((r) => r.lastUser.includes(ASK_MARK)),
      `composer="${composerValue}"`
    );

    // Stream survives navigation and remount.
    await sendText(driver, `${SURVIVE_MARK} stream through navigation`);
    await waitFor(async () => (await bodyText(driver)).includes('STREAM-3'), 30000, 'stream did not start');
    await navigate(driver, '#/projects');
    await sleep(600);
    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    await waitFor(async () => (await bodyText(driver)).includes('STREAM-30'), 45000, 'stream did not finish after remount');
    const survived = await bodyText(driver);
    check('stream survives navigation and remount', survived.includes('STREAM-30'));
    check('the user turn was not duplicated', (survived.match(new RegExp(SURVIVE_MARK, 'g')) || []).length === 1);

    // Stop after navigation. The fake provider confirms cancellation from the
    // transport itself; the check must FAIL if the stream finished naturally.
    await sendText(driver, `${STOP_MARK} stop after navigation`);
    await waitFor(async () => (await bodyText(driver)).includes('STREAM-3'), 30000, 'stop stream did not start');
    await navigate(driver, '#/projects');
    await sleep(500);
    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    const stopStream = latestStream('stop');
    const stopWasActive =
      stopStream !== null &&
      stopStream.sent >= 3 &&
      stopStream.sent < stopStream.planned &&
      stopStream.completedNaturally === false &&
      stopStream.clientClosed === false;
    check(
      'Stop is clicked while the stream is demonstrably active',
      stopWasActive,
      stopStream
        ? `sent ${stopStream.sent}/${stopStream.planned}, completed=${stopStream.completedNaturally}`
        : 'no stop stream'
    );
    await clickByTestId(driver, 'atlas-send-stop');
    check('Stop control reachable after navigation', true);
    try {
      await waitFor(
        () => stopStream !== null && stopStream.clientClosed === true,
        15000,
        'transport did not confirm cancellation'
      );
    } catch {
      /* recorded below as a failed check, not a silent pass */
    }
    const cancelled = stopStream !== null && stopStream.clientClosed === true;
    const completedNaturally = stopStream?.completedNaturally === true;
    check(
      'transport confirms cancellation before natural completion',
      cancelled && !completedNaturally && stopStream.sent < stopStream.planned,
      stopStream
        ? `sent ${stopStream.sent}/${stopStream.planned}, closed=${stopStream.clientClosed}, completed=${stopStream.completedNaturally}`
        : 'no stop stream'
    );
    await sleep(500);
    const stoppedAt = (await bodyText(driver)).match(/STREAM-\d+/g)?.length ?? 0;
    await sleep(1600);
    const afterStop = (await bodyText(driver)).match(/STREAM-\d+/g)?.length ?? 0;
    check('Stop prevents further tokens', afterStop <= stoppedAt, `${stoppedAt} → ${afterStop}`);
    check(
      'Stop did not pass after natural completion',
      !completedNaturally,
      stopStream ? `planned ${stopStream.planned}, sent ${stopStream.sent}` : 'no stop stream'
    );

    // ── A long answer: complete local copy + complete durable row must render
    // ONCE across a real dock collapse/reopen (the rejected Phase B defect).
    // P2 changed what the durable row IS: it now stores the COMPLETE answer,
    // byte-identical to what the user saw. The historical 1,200/2,000-char cap
    // belonged to a projection that showed a restored conversation a truncation
    // the user never saw. This check asserts the complete body.
    await sendText(driver, `${LONG_MARK} give me the long answer`);
    await waitFor(async () => (await bodyText(driver)).includes(LONG_TAIL), 45000, 'long answer did not finish');
    const identityForLong = await activeIdentity(driver);
    await waitFor(
      () => {
        const row = identityForLong ? readConversation(identityForLong) : null;
        return (row?.messages ?? []).some(
          (m) =>
            m.role === 'assistant' &&
            String(m.content ?? '').startsWith(LONG_ANSWER_MARK) &&
            String(m.content ?? '').includes(LONG_TAIL)
        );
      },
      20000,
      'complete durable long answer was not written'
    );
    const longRow = identityForLong ? readConversation(identityForLong) : null;
    const durableLong = (longRow?.messages ?? []).find(
      (m) => m.role === 'assistant' && String(m.content ?? '').startsWith(LONG_ANSWER_MARK)
    );
    const beforeCollapseText = await visibleSurfaceText(driver);
    check(
      'the long answer renders once before collapse',
      (beforeCollapseText.match(new RegExp(LONG_ANSWER_MARK, 'g')) || []).length === 1 &&
        (beforeCollapseText.match(new RegExp(LONG_TAIL, 'g')) || []).length === 1,
      `summary=${(beforeCollapseText.match(new RegExp(LONG_ANSWER_MARK, 'g')) || []).length}`
    );
    check(
      'the durable long answer is the complete answer',
      durableLong !== undefined &&
        String(durableLong.content).startsWith(LONG_ANSWER_MARK) &&
        String(durableLong.content).includes(LONG_TAIL),
      `${String(durableLong?.content ?? '').length} chars`
    );

    await clickByTestId(driver, 'notebook-atlas-close');
    await waitFor(
      async () =>
        await driver.executeScript(
          'return !!document.querySelector(\'[data-testid="notebook-atlas-rail"]\');'
        ),
      10000,
      'rail did not render before long-answer reopen'
    );
    await sleep(500);
    await clickByTestId(driver, 'notebook-atlas-open');
    await waitForDock(driver);
    await waitFor(
      async () => (await bodyText(driver)).includes(LONG_TAIL),
      45000,
      'long answer did not return after reopen'
    );
    const reopenedLong = await visibleSurfaceText(driver);
    check(
      'a long answer is rendered once after dock collapse/reopen',
      (reopenedLong.match(new RegExp(LONG_ANSWER_MARK, 'g')) || []).length === 1 &&
        (reopenedLong.match(new RegExp(LONG_TAIL, 'g')) || []).length === 1,
      `summary=${(reopenedLong.match(new RegExp(LONG_ANSWER_MARK, 'g')) || []).length} tail=${(reopenedLong.match(new RegExp(LONG_TAIL, 'g')) || []).length}`
    );
    check(
      'normal and document history remain correct across navigation',
      (reopenedLong.match(new RegExp(HISTORY_MARK, 'g')) || []).length === 2 &&
        (reopenedLong.match(new RegExp(CITATION_MARK, 'g')) || []).length === 1,
      `history=${(reopenedLong.match(new RegExp(HISTORY_MARK, 'g')) || []).length} citation=${(reopenedLong.match(new RegExp(CITATION_MARK, 'g')) || []).length}`
    );
    await capture(driver, 'one-atlas-phase-b-long-reopened.png');

    // Restart — document-analysis history survives the process. This runs
    // BEFORE Clear, because Clear is supposed to erase this same conversation.
    await session.stop();
    session = null;
    await sleep(1200);
    ({ session } = await bootSession('one-dock-2'));
    driver = session.driver;
    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    await waitFor(
      async () => (await bodyText(driver)).includes(CITATION_MARK),
      45000,
      'document analysis history did not survive restart'
    );
    const restarted = await bodyText(driver);
    check('document-analysis history survives restart', restarted.includes(HISTORY_MARK) && restarted.includes(CITATION_MARK));

    // ── Stable message identity: two DISTINCT turns with IDENTICAL text must
    // stay two turns with two stable ids, through a real remount merge. With no
    // ids/text-identity shortcut they would collapse into one rendered answer.
    const identityForIdentical = await activeIdentity(driver);
    await sendText(driver, IDENTICAL_TURN_MARK);
    await waitFor(
      async () => countOccurrences(await visibleSurfaceText(driver), IDENTICAL_TURN_MARK) === 1,
      30000,
      'first identical-text turn did not render'
    );
    await waitFor(
      async () => countOccurrences(await visibleSurfaceText(driver), IMMEDIATE_ANSWER) === 1,
      30000,
      'first identical-text turn did not finish'
    );
    await sendText(driver, IDENTICAL_TURN_MARK);
    await waitFor(
      async () => countOccurrences(await visibleSurfaceText(driver), IDENTICAL_TURN_MARK) === 2,
      30000,
      'second identical-text turn did not render'
    );
    await waitFor(
      async () => countOccurrences(await visibleSurfaceText(driver), IMMEDIATE_ANSWER) === 2,
      30000,
      'second identical-text turn did not finish'
    );
    await navigate(driver, '#/projects');
    await sleep(600);
    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    await waitFor(
      async () => (await visibleSurfaceText(driver)).includes(IDENTICAL_TURN_MARK),
      45000,
      'identical-text turns did not return after remount'
    );
    const identicalText = await visibleSurfaceText(driver);
    const identicalRow = identityForIdentical ? readConversation(identityForIdentical) : null;
    const identicalUserRows = (identicalRow?.messages ?? []).filter(
      (m) => m.role === 'user' && String(m.content ?? '') === IDENTICAL_TURN_MARK
    );
    const identicalAnswerRows = (identicalRow?.messages ?? []).filter(
      (m) => m.role === 'assistant' && String(m.content ?? '').includes(IMMEDIATE_ANSWER)
    );
    const identicalIds = identicalAnswerRows.map((m) => m.messageId).filter(Boolean);
    check(
      'two distinct turns with identical text stay two user turns',
      countOccurrences(identicalText, IDENTICAL_TURN_MARK) === 2 && identicalUserRows.length === 2,
      `visible=${countOccurrences(identicalText, IDENTICAL_TURN_MARK)} durable=${identicalUserRows.length}`
    );
    check(
      'identical-text answers keep distinct stable message ids',
      identicalAnswerRows.length === 2 && identicalIds.length === 2 && new Set(identicalIds).size === 2,
      `${identicalAnswerRows.length} answer(s), ${identicalIds.length} id(s), ${new Set(identicalIds).size} distinct`
    );

    // Exactly-once Results-panel operation: opening the document populates the
    // Results panel through the production path; Extract Tasks dispatches ONE
    // typed turn, and navigating away and back must not dispatch it again.
    await openResultForOneShot(driver);
    await clickByTestId(driver, 'notebook-extract-tasks');
    await waitFor(
      async () => (await bodyText(driver)).includes('Búðu til verkþætti'),
      30000,
      'one-shot operation did not dispatch'
    );
    const firstText = await visibleSurfaceText(driver);
    const firstCount = (firstText.match(/Búðu til verkþætti/g) || []).length;
    const firstRequests = mock.requests.filter((r) =>
      r.lastUser.includes('Steypa skal vera C30/37')
    ).length;
    const identityForOneShot = await activeIdentity(driver);
    await waitFor(
      () => {
        const row = identityForOneShot ? readConversation(identityForOneShot) : null;
        return (row?.messages ?? []).some((m) => String(m.content ?? '').includes('Búðu til verkþætti'));
      },
      15000,
      'durable one-shot turn was not written'
    );
    const durableForOneShot = identityForOneShot ? readConversation(identityForOneShot) : null;
    const firstDurableCount = (durableForOneShot?.messages ?? []).filter(
      (m) => String(m.content ?? '').includes('Búðu til verkþætti')
    ).length;
    await navigate(driver, '#/projects');
    await sleep(600);
    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    await sleep(1000);
    const secondText = await visibleSurfaceText(driver);
    const secondCount = (secondText.match(/Búðu til verkþætti/g) || []).length;
    const secondRequests = mock.requests.filter((r) =>
      r.lastUser.includes('Steypa skal vera C30/37')
    ).length;
    const durableAfterOneShot = identityForOneShot ? readConversation(identityForOneShot) : null;
    const secondDurableCount = (durableAfterOneShot?.messages ?? []).filter(
      (m) => String(m.content ?? '').includes('Búðu til verkþætti')
    ).length;
    if (firstCount !== 1 || secondCount !== 1) {
      console.log('[one-dock] one-shot diagnostic', JSON.stringify({
        firstCount,
        secondCount,
        firstRequests,
        secondRequests,
        firstDurableCount,
        secondDurableCount,
        durableMessages: (durableAfterOneShot?.messages ?? []).map((m) => String(m.content ?? '').slice(0, 80)),
        context: secondText.slice(Math.max(0, secondText.indexOf('Búðu til verkþætti') - 200), secondText.indexOf('Búðu til verkþætti') + 400)
      }, null, 2));
    }
    check(
      'one-shot operation dispatches exactly once',
      firstCount === 1 &&
        secondCount === 1 &&
        firstDurableCount <= 1 &&
        secondDurableCount === 1,
      `visible ${firstCount} → ${secondCount}; durable ${firstDurableCount} → ${secondDurableCount}`
    );

    // The one-shot turn may still be settling its follow-up loop when the
    // durable answer appears. Wait for the surface itself to go idle before
    // starting an unrelated retrieval turn, otherwise the next send is queued
    // behind the previous conversation's turn.
    await waitFor(
      async () => !(await bodyText(driver)).includes('Local model is processing'),
      120000,
      'the previous turn did not settle before the retrieval turn'
    );

    // Add the second folder only now, so the original Notebook selection and
    // its durable transcript checks are unaffected. A navigation round trip
    // reloads the project library with both folders.
    await seedSecondFolder(driver, seeded);
    await navigate(driver, '#/projects');
    await sleep(600);
    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    await sleep(1200);

    // ── One project question across TWO linked Notebook folders. The default
    // project scope must read both; the folder scope must read only the open
    // one, and both answers must cite the documents they actually read.
    const multiQuery = `${MULTI_FOLDER_MARK} Hvað segja skjölin um kjallara?`;
    const projectScopeButton = await driver.findElement(
      By.css('[data-testid="atlas-source-scope-project"]')
    );
    check(
      'project source scope is the default',
      (await projectScopeButton.getAttribute('aria-pressed')) === 'true'
    );
    await driver.executeScript(`
      window.__gnLogs = [];
      if (!window.__gnLogHook) {
        window.__gnLogHook = true;
        const original = console.log;
        console.log = (...args) => {
          try {
            window.__gnLogs.push(args.map((a) => typeof a === 'string' ? a : JSON.stringify(a)).join(' '));
            if (window.__gnLogs.length > 200) window.__gnLogs.shift();
          } catch {}
          original.apply(console, args);
        };
      }
    `);
    const beforeProjectRequests = mock.requests.length;
    await sendText(driver, multiQuery);
    try {
      await waitFor(
        async () => {
          const text = await visibleSurfaceText(driver);
          return text.includes(FOLDER_ONE_DOC) && text.includes(FOLDER_TWO_DOC);
        },
        120000,
        'project-scope answer did not arrive'
      );
    } catch (error) {
      console.log('[one-dock] project-scope timeout diagnostic', JSON.stringify({
        requests: mock.requests.slice(-8).map((request) => ({
          mode: request.mode,
          tail: String(request.lastUserFull ?? '').slice(-400),
        })),
        logs: await driver.executeScript('return (window.__gnLogs || []).slice(-60)'),
        visible: (await visibleSurfaceText(driver)).slice(-1600),
      }, null, 2));
      throw error;
    }
    const projectRequest = mock.requests
      .slice(beforeProjectRequests)
      .find((request) => String(request.lastUserFull ?? '').includes(MULTI_FOLDER_MARK));
    const projectPrompt = String(projectRequest?.lastUserFull ?? '');
    if (!projectPrompt.includes(FOLDER_ONE_DOC) || !projectPrompt.includes(FOLDER_TWO_DOC)) {
      console.log('[one-dock] multi-folder diagnostic', JSON.stringify({
        foundRequest: !!projectRequest,
        requestCount: mock.requests.length,
        projectPrompt: projectPrompt.slice(0, 1600),
        visible: (await visibleSurfaceText(driver)).slice(-1200),
        logs: await driver.executeScript('return (window.__gnLogs || []).slice(-40)'),
        recentRequests: mock.requests.slice(-6).map((request) => ({
          mode: request.mode,
          tail: String(request.lastUserFull ?? '').slice(-300),
        })),
      }, null, 2));
    }
    check(
      'the project scope read BOTH linked folders',
      projectPrompt.includes(FOLDER_ONE_DOC) && projectPrompt.includes(FOLDER_TWO_DOC),
      `${FOLDER_ONE_DOC}=${projectPrompt.includes(FOLDER_ONE_DOC)} ${FOLDER_TWO_DOC}=${projectPrompt.includes(FOLDER_TWO_DOC)}`
    );
    const projectAnswer = await visibleSurfaceText(driver);
    check(
      'the project answer cites a document from each folder',
      projectAnswer.includes(FOLDER_ONE_DOC) && projectAnswer.includes(FOLDER_TWO_DOC),
      `visible text contains both document names`
    );

    await waitFor(
      async () => !(await bodyText(driver)).includes('Local model is processing'),
      60000,
      'the project-scope turn did not settle'
    );
    await clickByTestId(driver, 'atlas-source-scope-folder');
    const beforeFolderRequests = mock.requests.length;
    await sendText(driver, multiQuery);
    await waitFor(
      () =>
        mock.requests
          .slice(beforeFolderRequests)
          .some((request) => String(request.lastUserFull ?? '').includes(MULTI_FOLDER_MARK)),
      60000,
      'folder-scope request did not arrive'
    );
    const folderRequest = mock.requests
      .slice(beforeFolderRequests)
      .find((request) => String(request.lastUserFull ?? '').includes(MULTI_FOLDER_MARK));
    const folderPrompt = String(folderRequest?.lastUserFull ?? '');
    const folderSawOne = folderPrompt.includes(FOLDER_ONE_DOC);
    const folderSawTwo = folderPrompt.includes(FOLDER_TWO_DOC);
    check(
      'the folder scope read ONLY the open folder',
      (folderSawOne || folderSawTwo) && !(folderSawOne && folderSawTwo),
      `${FOLDER_ONE_DOC}=${folderSawOne} ${FOLDER_TWO_DOC}=${folderSawTwo}`
    );
    await clickByTestId(driver, 'atlas-source-scope-project');

    // Clear during an active stream.
    const identity = await activeIdentity(driver);
    report.conversationIdentity = identity;
    check('active Notebook identity is canonical', typeof identity === 'string' && identity.startsWith(`nb_${seeded.kb.id}`), String(identity));
    await sendText(driver, `${CLEAR_MARK} clear while streaming`);
    await waitFor(async () => (await bodyText(driver)).includes('STREAM-3'), 30000, 'clear stream did not start');
    await clickByTestId(driver, 'atlas-clear');
    check('Clear control reachable while streaming', true);
    await sleep(400);
    await confirmDialog(driver);
    await sleep(1800);
    const clearedText = await bodyText(driver);
    check('Clear removes the streaming transcript', !clearedText.includes(CLEAR_MARK) && !clearedText.includes('STREAM-20'));
    const durableAfterClear = identity ? readConversation(identity) : null;
    check(
      'durable conversation is empty after Clear',
      !durableAfterClear || durableAfterClear.messages.length === 0,
      `${durableAfterClear?.messages.length ?? 0} message(s) in ${identity}`
    );

    // ── Legacy ID-less repeated turns must be PRESERVED through a remount
    // merge. Equal (role, content) is not identity: two legacy messages saying
    // the same thing are two messages, and collapsing them hides real content.
    const legacyMessages = [
      { role: 'user', kind: 'user', content: LEGACY_REPEAT_MARK },
      { role: 'assistant', kind: 'assistant', content: LEGACY_REPEAT_ANSWER },
      { role: 'user', kind: 'user', content: LEGACY_REPEAT_MARK },
      { role: 'assistant', kind: 'assistant', content: LEGACY_REPEAT_ANSWER },
    ];
    await invoke(driver, 'conversation_save', {
      data: {
        id: identity,
        projectId: seeded.project.id,
        title: 'ONE ATLAS legacy repeated turns',
        messages: legacyMessages,
      },
    });
    const legacySeeded = identity ? readConversation(identity) : null;
    check(
      'legacy repeated history is seeded without stable ids',
      (legacySeeded?.messages ?? []).length === 4 &&
        (legacySeeded?.messages ?? []).every((m) => !m.messageId),
      `${(legacySeeded?.messages ?? []).length} message(s)`
    );
    // First remount loads the durable transcript into an empty live bucket.
    await navigate(driver, '#/projects');
    await sleep(600);
    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    await waitFor(
      async () => (await visibleSurfaceText(driver)).includes(LEGACY_REPEAT_MARK),
      45000,
      'legacy repeated history did not load'
    );
    // Second remount runs the merge with a NON-EMPTY live bucket, which is the
    // path that could drop the repeated tail.
    await navigate(driver, '#/projects');
    await sleep(600);
    await navigate(driver, '#/notebook');
    await waitForDock(driver);
    await waitFor(
      async () => (await visibleSurfaceText(driver)).includes(LEGACY_REPEAT_MARK),
      45000,
      'legacy repeated history did not survive the merge'
    );
    const legacyText = await visibleSurfaceText(driver);
    const legacyRow = identity ? readConversation(identity) : null;
    const legacyUserRows = (legacyRow?.messages ?? []).filter(
      (m) => m.role === 'user' && String(m.content ?? '') === LEGACY_REPEAT_MARK
    );
    const legacyAnswerRows = (legacyRow?.messages ?? []).filter(
      (m) => m.role === 'assistant' && String(m.content ?? '') === LEGACY_REPEAT_ANSWER
    );
    check(
      'legacy ID-less repeated turns are preserved through the merge',
      countOccurrences(legacyText, LEGACY_REPEAT_MARK) === 2 &&
        legacyUserRows.length === 2 &&
        legacyAnswerRows.length === 2,
      `visible=${countOccurrences(legacyText, LEGACY_REPEAT_MARK)} durable users=${legacyUserRows.length} answers=${legacyAnswerRows.length}`
    );
    check(
      'legacy repeated turns kept distinct row identity (no id invented by the merge)',
      legacyUserRows.every((m) => !m.messageId) && legacyAnswerRows.every((m) => !m.messageId),
      `${legacyUserRows.length} user row(s), ${legacyAnswerRows.length} answer row(s)`
    );

    // Production unchanged.
    const after = collectProductionSnapshot();
    const changed = compareProductionSnapshot(before, after);
    const same = !changed.dataChanged && !changed.localChanged;
    report.productionSnapshot.after = after;
    check(
      'production data/profile byte-identical',
      same,
      changed.dataChanged ? 'production data changed' : changed.localChanged ? 'production profile changed' : ''
    );
  } catch (e) {
    fatal = e;
    console.error('[one-dock] FATAL', e);
  } finally {
    if (session) await session.stop().catch(() => {});
    if (mock.server) await new Promise((resolve) => mock.server.close(resolve));
    report.binarySha256AtFinish = existsSync(APP_EXE) ? sha256File(APP_EXE) : null;
    check(
      'screenshots and JSON came from the same binary',
      Boolean(report.binarySha256AtStart) &&
        report.binarySha256AtStart === report.binarySha256AtFinish,
      `${report.binarySha256AtStart} → ${report.binarySha256AtFinish}`
    );
    report.streams = mock.streams;
    writeFileSync(
      join(EVIDENCE, 'one-atlas-phase-b-native.json'),
      JSON.stringify({ ...report, fatal: fatal ? String(fatal) : null, finishedAt: new Date().toISOString() }, null, 2)
    );
    if (KEEP_ROOT) {
      console.log(`[one-dock] kept isolated root: ${ROOT}`);
    } else {
      try {
        rmSync(ROOT, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n[one-dock] ${passed}/${results.length} checks passed`);
  process.exit(fatal || results.some((r) => !r.ok) ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
