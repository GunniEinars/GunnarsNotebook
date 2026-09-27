/**
 * Deterministic vision-backend stand-in for the Phase 3.77 native journey.
 *
 * Speaks the ONE wire shape the visual reader calls against this app: Ollama's
 * `/api/chat` (NDJSON streaming, images in the user message) plus `/api/tags`
 * for the availability probe. It lets the built app run the REAL pipeline —
 * rendering, normalisation, reader prompts, schema validation, merging, claim
 * handling — against scripted answers instead of a CPU vision model, exactly
 * the way `fake-model-server.mjs` stands in for the text model.
 *
 * Control plane:
 *   POST /__test__/queue   { responses: [string | { text }] }
 *   POST /__test__/reset
 *   GET  /__test__/requests   → what was sent (prompt + image byte sizes)
 *
 * What a test can therefore prove without a real VLM: WHICH images were sent
 * (count and identity by decoded byte size), WHICH mode prompt carried them,
 * and that whatever the model returns — including hostile text — stays data.
 */

import { createServer } from 'node:http';

const PORT = Number(process.argv[2] || process.env.FAKE_VISION_PORT || 18081);
const MODEL = process.env.FAKE_VISION_MODEL || 'qwen3-vl:4b-instruct';

let responseQueue = [];
let capturedRequests = [];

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

// The visual reader `fetch`es from the RENDERER (the WebView), so the browser's
// CORS policy applies even though the endpoint is on localhost — the same trap
// `fake-model-server.mjs` documents for the cloud seam.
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

/** Ollama streams newline-delimited JSON objects. */
function streamChat(res, text) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', ...CORS_HEADERS });
  const pieces = String(text).match(/[\s\S]{1,80}/g) ?? [''];
  for (const piece of pieces) {
    res.write(`${JSON.stringify({ model: MODEL, created_at: new Date().toISOString(), message: { role: 'assistant', content: piece }, done: false })}\n`);
  }
  res.write(`${JSON.stringify({ model: MODEL, created_at: new Date().toISOString(), message: { role: 'assistant', content: '' }, done: true })}\n`);
  res.end();
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      return res.end();
    }
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

    if (req.method === 'GET' && url.pathname === '/api/tags') {
      return sendJson(res, 200, { models: [{ name: MODEL, model: MODEL }] });
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      const body = await readBody(req);
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const user = messages.find((m) => Array.isArray(m?.images) && m.images.length > 0) ?? messages[0] ?? {};
      const images = Array.isArray(user?.images) ? user.images : [];
      capturedRequests.push({
        at: Date.now(),
        model: body?.model,
        prompt: String(user?.content ?? ''),
        imageByteSizes: images.map((b64) => {
          try { return Buffer.from(String(b64), 'base64').length; } catch { return -1; }
        }),
        stream: body?.stream === true,
      });
      console.log(`[fake-vision] chat hit: images=${images.length} bytes=${capturedRequests[capturedRequests.length - 1].imageByteSizes.join(',')}`);

      const next = responseQueue.shift();
      const text = typeof next === 'string' ? next : next?.text;
      if (next === undefined) {
        console.error('[fake-vision] chat called with an EMPTY queue — test setup bug. Returning a marker.');
      }
      if (body?.stream === false) {
        return sendJson(res, 200, {
          model: MODEL,
          created_at: new Date().toISOString(),
          message: { role: 'assistant', content: text ?? '__NO_SCRIPTED_VISION_RESPONSE__' },
          done: true,
        });
      }
      return streamChat(res, text ?? '__NO_SCRIPTED_VISION_RESPONSE__');
    }

    if (req.method === 'POST' && url.pathname === '/__test__/queue') {
      const body = await readBody(req);
      const items = Array.isArray(body.responses) ? body.responses : [body.response];
      responseQueue.push(...items.filter((s) => typeof s === 'string' || (s && typeof s.text === 'string')));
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

    sendJson(res, 404, { error: `no route for ${req.method} ${url.pathname}` });
  } catch (err) {
    sendJson(res, 500, { error: String(err?.message || err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[fake-vision] listening on http://127.0.0.1:${PORT}`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
