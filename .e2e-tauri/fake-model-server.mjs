/**
 * Deterministic model stand-in for the Atlas E2E suite (Stage 2F).
 *
 * Speaks the ONE wire shape both real model backends already speak against
 * this app — OpenAI-compatible `/v1/chat/completions` (streaming + non-streaming),
 * plus llama.cpp's `/health` and `/slots` — so it can sit behind EITHER seam
 * with no protocol translation:
 *
 *   local:  src-tauri/src/llama_client.rs `base_url()` (GNN_LLAMA_BASE_URL)
 *   cloud:  cloudProviderFactory.ts OpenAICompatibleAdapter (settings.customEndpointUrl)
 *
 * Every real application layer above this server still runs for real — prompt
 * construction, tool selection, target resolution, toolExecutor, IPC, SQLite,
 * wasApplied/claim verification, frontend rendering. Only the model's own
 * "intelligence" is replaced: this server returns exactly the text a test
 * script queued for it, and records exactly what it was asked (including the
 * full system prompt, so a test can assert what tool catalogue / write-kind
 * constraint the model was actually shown).
 *
 * Not a general-purpose mock — single-consumer, single-process, queue-driven,
 * built for this suite only.
 */

import { createServer } from 'node:http';

const PORT = Number(process.argv[2] || process.env.FAKE_MODEL_PORT || 18080);

/** @type {Array<string | { text: string, chunkDelayMs: number }>} */
let responseQueue = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** @type {Array<{ path: string, body: any, at: number }>} */
let capturedRequests = [];

/**
 * Phase B — JARVIS worker/synthesis routing and concurrency telemetry.
 *
 * The production planner/engine validate every reference and parse every
 * structure below; this server only supplies a deterministic reply. Routing on
 * the SYSTEM MARKER (not on queue order) is what makes three concurrent workers
 * deterministic even though they hit one HTTP server at the same instant.
 */
let jarvisWorkerDelayMs = 0;
let jarvisSynthesisDelayMs = 0;
let jarvisFailSourceIds = [];
// A deterministic reply to ONE main-chat request identified by a marker. This
// exists because auxiliary model calls (title, memory summary, proactive loop)
// share the same provider; a FIFO queue cannot prove WHICH call received the
// tool action. The marker makes the tool-start request unambiguous.
let jarvisChatAction = null;
let jarvisChatActionPending = false;
const jarvisStats = {
  inFlight: 0,
  maxConcurrent: 0,
  workers: 0,
  synthesis: 0,
  requests: [],
};

function isJarvisWorker(body) {
  const system = (body?.messages || []).find((m) => m?.role === 'system');
  return typeof system?.content === 'string' &&
    system.content.startsWith('You are a JARVIS read-only analysis worker');
}

function isJarvisSynthesis(body) {
  const system = (body?.messages || []).find((m) => m?.role === 'system');
  return typeof system?.content === 'string' &&
    (system.content.includes('JARVIS PARENT SYNTHESIS') || system.content.includes('JARVIS parent synthesis stage'));
}

function jarvisUserText(body) {
  return (body?.messages || [])
    .filter((m) => m?.role === 'user')
    .map((m) => String(m.content ?? ''))
    .join('\n');
}

function jarvisWorkerResponse(body) {
  const user = jarvisUserText(body);
  const match = /<SOURCE\s+id="([^"]+)"[^>]*>\s*([\s\S]*?)\s*<\/SOURCE>/.exec(user);
  const sourceId = match?.[1] || 'unknown-source';
  if (!match) console.log('[fake-model-server] worker prompt had no SOURCE block; head=', user.slice(0, 400));
  const text = (match?.[2] || '').replace(/\s+/g, ' ').trim();
  const quote = text.slice(0, 80) || 'source';
  return JSON.stringify({
    summary: `Staðfest niðurstaða úr ${sourceId}.`,
    findings: [
      {
        claim: `Heimildin ${sourceId} staðfestir það sem hún segir.`,
        evidence: [{ sourceId, quote }],
        confidence: 0.9,
      },
    ],
    uncertainties: ['Aðeins er byggt á þeim heimildum sem voru lagðar fram.'],
    contradictions: [],
  });
}

function jarvisSynthesisResponse(body) {
  const user = jarvisUserText(body);
  const sourceId =
    /SOURCE INDEX:\n- ([^\s]+)/.exec(user)?.[1] ||
    /<SOURCE id="([^"]+)"/.exec(user)?.[1] ||
    'source';
  const actionSpecs = [];
  const re = /stepId "([^"]+)": (create_artifact|edit_artifact|publish_artifact|create_task|update_task)/g;
  let m;
  while ((m = re.exec(user))) actionSpecs.push({ stepId: m[1], tool: m[2] });
  const actions = actionSpecs.map(({ stepId, tool }) => {
    if (tool === 'create_artifact') {
      return {
        stepId,
        args: {
          title: 'JARVIS framkvæmdaáætlun',
          artifactType: 'execution_plan',
          blocks: [
            { type: 'heading', level: 1, text: 'JARVIS framkvæmdaáætlun' },
            { type: 'paragraph', text: 'Byggt á staðfestum heimildum úr gögnunum.' },
            { type: 'bullet_list', items: [{ text: 'Fara yfir burðarþol veggja.' }, { text: 'Staðfesta steypuframkvæmd.' }] },
          ],
        },
      };
    }
    if (tool === 'edit_artifact') {
      return {
        stepId,
        args: {
          summary: 'Uppfært eftir endurskoðun',
          ops: [{ op: 'set_title', title: 'JARVIS framkvæmdaáætlun (endurskoðuð)' }],
        },
      };
    }
    if (tool === 'create_task') {
      return {
        stepId,
        args: {
          // Deliberately identical to the plan's app-settled args so the
          // RESTORE path tests the durable-ATTESTATION gate, not a plan/step
          // argument mismatch.
          title: 'Fylgja eftir niðurstöðum JARVIS',
          description: 'Created from verified JARVIS findings.',
        },
      };
    }
    return { stepId, args: {} };
  });
  return JSON.stringify({
    answer: `Samantekt: gögnin styðja áætlunina. [id:${sourceId}]`,
    contradictions: [],
    uncertainties: ['Ekki er hægt að staðfesta tímasetningar úr gögnunum.'],
    actions,
  });
}

function beginJarvis(kind) {
  const at = Date.now();
  jarvisStats.inFlight += 1;
  jarvisStats.maxConcurrent = Math.max(jarvisStats.maxConcurrent, jarvisStats.inFlight);
  if (kind === 'worker') jarvisStats.workers += 1;
  if (kind === 'synthesis') jarvisStats.synthesis += 1;
  return at;
}

function endJarvis(kind, at) {
  jarvisStats.inFlight = Math.max(0, jarvisStats.inFlight - 1);
  jarvisStats.requests.push({ kind, start: at, end: Date.now() });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

/**
 * CORS. The CLOUD adapter `fetch`es from the RENDERER, so a browser policy
 * applies to it; the LOCAL llama seam is a Rust-side HTTP call, which never did.
 * Without these headers a cloud-mode fake endpoint is unreachable — the renderer
 * gets "Failed to fetch" and the scenario silently falls back, while the local
 * seam keeps answering and hides the difference. That is exactly the illusion
 * this server used to create.
 *
 * The adapter sends `Content-Type: application/json` and an `Authorization`
 * header, which makes the request non-simple, so the preflight is mandatory.
 */
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '600',
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    ...CORS_HEADERS,
  });
  res.end(body);
}

// Split into a handful of pieces so streaming consumers exercise their real
// chunk-accumulation path rather than getting the whole answer in one frame.
function chunksOf(text) {
  if (text.length <= 40) return [text];
  const n = 5;
  const size = Math.ceil(text.length / n);
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

// `chunkDelayMs` (Stage 2G, §12 interrupted-streaming scenarios) inserts a
// real pause between SSE frames so a test can reliably click Stop partway
// through a response — with no delay, all 5 chunks land in one JS tick and
// there is no window to interrupt. 0/undefined preserves the original
// instant behaviour every other scenario depends on.
async function streamCompletion(res, text, chunkDelayMs = 0) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    ...CORS_HEADERS,
  });
  const pieces = chunksOf(text);
  for (let i = 0; i < pieces.length; i++) {
    const frame = { choices: [{ delta: { content: pieces[i] }, index: 0, finish_reason: null }] };
    res.write(`data: ${JSON.stringify(frame)}\n\n`);
    if (chunkDelayMs > 0 && i < pieces.length - 1) await sleep(chunkDelayMs);
  }
  res.write(`data: [DONE]\n\n`);
  res.end();
}

function nonStreamCompletion(res, text) {
  sendJson(res, 200, {
    id: 'fake-cmpl-1',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'fake-deterministic-model',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: text },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  });
}

/**
 * The header status dots run ONE real cloud generation on mount
 * (`runCloudModelTest()` → `chat('Say OK', undefined, { maxTokens: 10 })`).
 * It is not a scripted turn, and consuming a queued reply for it makes any
 * harness that scripts exactly one response racy (found while building the
 * Phase 3 evidence harness: the probe ate the artifact reply, the turn got the
 * empty-queue marker, and no document appeared). The probe gets a constant
 * answer and does NOT shift the queue; every real turn still does.
 */
function isStatusProbe(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const userMessages = messages.filter((m) => m?.role === 'user');
  return (
    userMessages.length === 1 &&
    String(userMessages[0].content ?? '').trim() === 'Say OK' &&
    typeof body?.max_tokens === 'number' &&
    body.max_tokens <= 16
  );
}

/**
 * The background conversation-memory summariser (`compressConversation` in
 * agentController.ts) fires between turns with a dedicated system prompt. It is
 * not a scripted turn either: consuming a queued reply for it shifted every
 * later response by one and made the Phase 4 attachment harness flaky in
 * exactly the way the status probe did. It gets a constant summary and does not
 * shift the queue.
 */
function isMemorySummariser(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const system = messages.find((m) => m?.role === 'system');
  return (
    typeof system?.content === 'string' &&
    system.content.startsWith('Write a structured memory summary of this conversation')
  );
}

/**
 * The autonomous Agent's planning cycle (`generatePlan` in planningLayer.ts,
 * reached through `planViaLocal`/`planViaCloud`) runs on its own timer and on
 * reactive data-change triggers, so it can fire BETWEEN scripted turns. It is
 * not a scripted turn, and its prompt carries the loop-only heading
 * `# Autonomous cycle` in BOTH the local and cloud system prompts.
 *
 * 3.79.6: consuming a queued reply for it shifted every later response. That is
 * the Part 20 release-gate failure verbatim — a background cycle ate the one
 * queued `create_mission` reply, the `Fylgdu RFI-ASH eftir` turn got the
 * empty-queue marker, no Mission was created, six assertions failed and the
 * scenario then crashed on the missing attention row's `id`. It gets a constant
 * "no action" plan (the documented no-op shape) and does NOT shift the queue.
 */
function isAutonomousLoopPlan(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  return messages.some(
    (m) =>
      m?.role === 'system' &&
      typeof m.content === 'string' &&
      m.content.includes('# Autonomous cycle'),
  );
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

    // The browser's preflight for a cross-origin POST with JSON + Authorization.
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      return res.end();
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, { status: 'ok' });
    }
    if (req.method === 'GET' && url.pathname === '/slots') {
      // llama_client::check_slots deserializes this as a raw array of slots.
      return sendJson(res, 200, [{ id: 0, state: '0', n_ctx: 4096 }]);
    }
    if (req.method === 'POST' && url.pathname === '/v1/embeddings') {
      const body = await readBody(req);
      const n = Array.isArray(body.input) ? body.input.length : 1;
      return sendJson(res, 200, {
        object: 'list',
        data: Array.from({ length: n }, (_, i) => ({ object: 'embedding', embedding: [0.01, 0.02, 0.03], index: i })),
        model: 'fake-embed',
        usage: { prompt_tokens: 1, completion_tokens: 0, total_tokens: 1 },
      });
    }

    if (req.method === 'POST' && (url.pathname === '/v1/chat/completions' || url.pathname === '/chat/completions')) {
      const body = await readBody(req);
      capturedRequests.push({ path: url.pathname, body, at: Date.now() });
      console.log(`[fake-model-server] chat/completions hit: stream=${body.stream} nMsgs=${body.messages?.length} model=${body.model}`);

      // Phase B — marker-routed, so three concurrent workers never depend on
      // queue order. The delay is what lets a harness MEASURE real overlap.
      if (isJarvisWorker(body)) {
        const at = beginJarvis('worker');
        try {
          const user = jarvisUserText(body);
          const sourceId = /<SOURCE id="([^"]+)"/.exec(user)?.[1] || '';
          if (jarvisFailSourceIds.includes(sourceId)) {
            return sendJson(res, 500, { error: `synthetic worker failure for ${sourceId}` });
          }
          if (jarvisWorkerDelayMs > 0) await sleep(jarvisWorkerDelayMs);
          const text = jarvisWorkerResponse(body);
          if (body.stream) return streamCompletion(res, text);
          return nonStreamCompletion(res, text);
        } finally {
          endJarvis('worker', at);
        }
      }
      if (isJarvisSynthesis(body)) {
        const at = beginJarvis('synthesis');
        try {
          if (jarvisSynthesisDelayMs > 0) await sleep(jarvisSynthesisDelayMs);
          const text = jarvisSynthesisResponse(body);
          if (body.stream) return streamCompletion(res, text);
          return nonStreamCompletion(res, text);
        } finally {
          endJarvis('synthesis', at);
        }
      }

      if (jarvisChatAction?.marker && jarvisChatActionPending) {
        const users = (body.messages || [])
          .filter((m) => m?.role === 'user')
          .map((m) => String(m.content ?? ''));
        if (users.some((text) => text.includes(jarvisChatAction.marker))) {
          jarvisChatActionPending = false;
          if (body.stream) return streamCompletion(res, jarvisChatAction.text);
          return nonStreamCompletion(res, jarvisChatAction.text);
        }
      }

      if (isStatusProbe(body)) {
        console.log('[fake-model-server] status-dot probe answered without consuming the queue');
        if (body.stream) return streamCompletion(res, 'OK');
        return nonStreamCompletion(res, 'OK');
      }

      if (isMemorySummariser(body)) {
        console.log('[fake-model-server] memory summariser answered without consuming the queue');
        const constant = '- Working on: e2e run\n- Key facts: none\n- Decisions made: none\n- Open items: none';
        if (body.stream) return streamCompletion(res, constant);
        return nonStreamCompletion(res, constant);
      }

      if (isAutonomousLoopPlan(body)) {
        console.log('[fake-model-server] autonomous loop planning answered without consuming the queue');
        const noAction = '{"action":"none","reasoning":"e2e harness: background cycle answered out of band"}';
        if (body.stream) return streamCompletion(res, noAction);
        return nonStreamCompletion(res, noAction);
      }

      // A response may name the model it is for. A background call (the local
      // memory summariser, a status probe) then cannot STEAL a scripted cloud
      // response that a harness queued for the turn under test. Untyped strings
      // keep matching any model, so existing harnesses are unchanged.
      const matchIndex = responseQueue.findIndex(
        (item) =>
          typeof item === 'string' ||
          !item ||
          !item.model ||
          item.model === (body.model ?? ''),
      );
      const next = matchIndex >= 0 ? responseQueue.splice(matchIndex, 1)[0] : undefined;
      const text = typeof next === 'string' ? next : next?.text;
      const chunkDelayMs = typeof next === 'object' && next ? next.chunkDelayMs : 0;
      // v3.79.33 — the autonomous planner uses the NON-streaming seam, so a
      // delay there is what gives a native harness a real in-flight window to
      // press Pause/Stop in. Streaming keeps its existing chunkDelayMs.
      const delayMs = typeof next === 'object' && next ? Number(next.delayMs) || 0 : 0;
      if (next === undefined) {
        console.error(`[fake-model-server] chat/completions called with an EMPTY queue — test setup bug. ` +
          `Returning a marker string instead of hanging.`);
      }

      if (body.stream) return streamCompletion(res, text ?? '__NO_SCRIPTED_RESPONSE_QUEUED__', chunkDelayMs);
      if (delayMs > 0) await sleep(delayMs);
      return nonStreamCompletion(res, text ?? '__NO_SCRIPTED_RESPONSE_QUEUED__');
    }

    // ── Test control plane ──────────────────────────────────────────
    if (req.method === 'POST' && url.pathname === '/__test__/queue/clear') {
      responseQueue = [];
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/__test__/queue') {
      const body = await readBody(req);
      const items = Array.isArray(body.responses) ? body.responses : [body.response];
      responseQueue.push(
        ...items.filter(
          (s) => typeof s === 'string' || (s && typeof s.text === 'string' && (s.model === undefined || typeof s.model === 'string')),
        ),
      );
      return sendJson(res, 200, { queued: responseQueue.length });
    }
    if (req.method === 'POST' && url.pathname === '/__test__/reset') {
      responseQueue = [];
      capturedRequests = [];
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/__test__/requests') {
      return sendJson(res, 200, { requests: capturedRequests });
    }
    if (req.method === 'GET' && url.pathname === '/__test__/pending') {
      return sendJson(res, 200, { pending: responseQueue.length });
    }
    if (req.method === 'POST' && url.pathname === '/__test__/jarvis-config') {
      const body = await readBody(req);
      if (typeof body.workerDelayMs === 'number') jarvisWorkerDelayMs = Math.max(0, body.workerDelayMs);
      if (typeof body.synthesisDelayMs === 'number') jarvisSynthesisDelayMs = Math.max(0, body.synthesisDelayMs);
      if (Array.isArray(body.failSourceIds)) jarvisFailSourceIds = body.failSourceIds.map(String);
      if (body.chatAction === null) {
        jarvisChatAction = null;
        jarvisChatActionPending = false;
      } else if (body.chatAction && typeof body.chatAction === 'object') {
        jarvisChatAction = {
          marker: String(body.chatAction.marker ?? ''),
          text: String(body.chatAction.text ?? ''),
        };
        jarvisChatActionPending = Boolean(body.chatAction.marker && body.chatAction.text);
      }
      if (body.resetStats === true) {
        jarvisStats.inFlight = 0;
        jarvisStats.maxConcurrent = 0;
        jarvisStats.workers = 0;
        jarvisStats.synthesis = 0;
        jarvisStats.requests = [];
      }
      return sendJson(res, 200, {
        ok: true,
        workerDelayMs: jarvisWorkerDelayMs,
        synthesisDelayMs: jarvisSynthesisDelayMs,
        failSourceIds: jarvisFailSourceIds,
      });
    }
    if (req.method === 'GET' && url.pathname === '/__test__/jarvis-stats') {
      return sendJson(res, 200, {
        ...jarvisStats,
        requests: jarvisStats.requests.slice(),
      });
    }

    sendJson(res, 404, { error: `no route for ${req.method} ${url.pathname}` });
  } catch (err) {
    sendJson(res, 500, { error: String(err?.message || err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[fake-model-server] listening on http://127.0.0.1:${PORT}`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
