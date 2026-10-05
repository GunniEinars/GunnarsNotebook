/**
 * Client for the authenticated local operator control surface (v3.79.20).
 *
 * The surface lives on the EXISTING loopback API server (127.0.0.1:9001); this
 * module only speaks to it. It is disabled unless the app was started with
 * `GUNNARS_OPERATOR_TOKEN`; every request carries `Authorization: Bearer <token>`.
 *
 * Endpoints:
 *   GET  /health
 *   POST /atlas/turn        { message, conversationId?, projectId? }
 *   GET  /atlas/turn/:id
 */
const DEFAULT_BASE = process.env.GNN_OPERATOR_BASE || 'http://127.0.0.1:9001';

export function operatorBase() {
  return DEFAULT_BASE;
}

async function request(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${operatorBase()}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  const text = await res.text();
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, body: json };
}

export const operator = {
  health: (token) => request('GET', '/health', { token }),
  turn: (token, payload) => request('POST', '/atlas/turn', { token, body: payload }),
  turnStatus: (token, id) => request('GET', `/atlas/turn/${encodeURIComponent(id)}`, { token }),
  /** Raw form for security tests that need a malformed/absent Host or token. */
  raw: request,
};

export { DEFAULT_BASE };
