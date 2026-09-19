/**
 * Gate B2 — a transparent logging proxy in front of the app-managed
 * `llama-server`.
 *
 * The bounded-inference benchmark needs the EXACT prompt the Skill sends and the
 * EXACT reply the model returns, so coverage / reference validity / hallucination
 * can be judged against what really happened — not against a re-rendered summary.
 * The app is pointed here via `GNN_LLAMA_BASE_URL` (the existing test seam); this
 * forwards every request to the real server on 8080 unchanged and records the
 * `/chat/completions` traffic.
 *
 * Control plane:
 *   POST /__proxy__/reset  -> clear records
 *   GET  /__proxy__/dump   -> { records: [{ url, ms, request, response }] }
 */

import http from 'node:http';

const PORT = Number(process.env.PROXY_PORT || 8081);
const UPSTREAM = process.env.PROXY_UPSTREAM || 'http://127.0.0.1:8080';

let records = [];

function safeJson(text) {
  try { return JSON.parse(text); } catch { return text; }
}

const server = http.createServer((req, res) => {
  if (req.url === '/__proxy__/reset') {
    records = [];
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
    return;
  }
  if (req.url === '/__proxy__/dump') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ records }));
    return;
  }

  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    const isChat = req.url.includes('/chat/completions');
    const t0 = Date.now();

    const headers = { ...req.headers, host: '127.0.0.1:8080' };
    // Responses are JSON/SSE; never let an upstream gzip defeat the recorder.
    delete headers['accept-encoding'];
    if (body) headers['content-length'] = Buffer.byteLength(body);

    const fwd = http.request(`${UPSTREAM}${req.url}`, { method: req.method, headers }, (up) => {
      const rchunks = [];
      up.on('data', (c) => rchunks.push(c));
      up.on('end', () => {
        const rbody = Buffer.concat(rchunks).toString('utf8');
        if (isChat) {
          records.push({ url: req.url, ms: Date.now() - t0, request: safeJson(body), response: safeJson(rbody) });
        }
        const outHeaders = { ...up.headers };
        delete outHeaders['content-encoding'];
        delete outHeaders['content-length'];
        res.writeHead(up.statusCode || 502, outHeaders);
        res.end(Buffer.concat(rchunks));
      });
    });
    fwd.on('error', (e) => {
      try { res.writeHead(502, { 'content-type': 'text/plain' }); res.end(String(e)); } catch { /* already sent */ }
    });
    if (body) fwd.write(body);
    fwd.end();
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[llama-proxy] listening on http://127.0.0.1:${PORT} -> ${UPSTREAM}`);
});
