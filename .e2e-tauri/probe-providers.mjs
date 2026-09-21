/**
 * Direct provider probes — determines the REAL cause of the cloud failures.
 * Credentials come from the disposable DB copy and are NEVER printed.
 * No Atlas prompts, no tools catalogue, no routing: minimal requests only.
 */
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.argv[2], { readOnly: true });
const s = db.prepare('SELECT * FROM settings LIMIT 1').get() ?? {};
const OR_KEY = s.open_router_api_key;
const G_KEY = s.gemini_api_key;

const redact = (t) => String(t ?? '')
  .replace(/sk-or-[A-Za-z0-9\-_.]+/g, 'sk-or-***')
  .replace(/AIza[A-Za-z0-9\-_.]+/g, 'AIza***')
  .slice(0, 500);

const clean = (obj) => {
  const j = JSON.stringify(obj);
  return redact(j);
};

async function probe(label, url, headers, body) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const text = await res.text();
    let j = null; try { j = JSON.parse(text); } catch { /* keep raw */ }
    let summary;
    if (j?.error) summary = `error: ${clean(j.error)}`;
    else if (j?.candidates?.[0]) {
      const c = j.candidates[0];
      const parts = c.content?.parts ?? [];
      const txt = parts.map((p) => p.text ?? (p.functionCall ? `[fn:${p.functionCall.name}]` : '')).join('');
      summary = `finish=${c.finishReason ?? '-'} text="${String(txt).slice(0, 60)}"`;
    } else if (j?.choices?.[0]) {
      const c = j.choices[0];
      const txt = c.message?.content ?? (c.message?.tool_calls ? `[tool_calls:${c.message.tool_calls.length}]` : '');
      summary = `finish=${c.finish_reason ?? '-'} text="${String(txt).slice(0, 60)}"`;
    } else summary = clean(text);

    console.log(`[probe] ${label.padEnd(46)} HTTP ${res.status}  ${(Date.now() - t0)}ms  ${summary}`);
    return { ok: res.ok, status: res.status, body: j };
  } catch (e) {
    console.log(`[probe] ${label.padEnd(46)} TRANSPORT ERROR  ${redact(e.message)}`);
    return { ok: false, status: 0, body: null };
  }
}

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
const OR = 'https://openrouter.ai/api/v1/chat/completions';

async function gemini(model) {
  const key = G_KEY;
  const url = `${GEMINI}/${model}:generateContent?key=${key}`;
  const H = { 'content-type': 'application/json' };
  const base = [{ role: 'user', parts: [{ text: 'Reply exactly with OK.' }] }];

  console.log(`\n--- GEMINI DIRECT: ${model} ---`);
  await probe(`${model} plain text`, url, H, { contents: base });
  await probe(`${model} + tool`, url, H, {
    contents: base,
    tools: [{ functionDeclarations: [{ name: 'ping', description: 'Ping', parameters: { type: 'OBJECT', properties: { v: { type: 'STRING' } } } }] }],
  });
  await probe(`${model} structured`, url, H, {
    contents: base,
    generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { ok: { type: 'STRING' } }, required: ['ok'] } },
  });
}

async function openrouter(model) {
  const H = { 'content-type': 'application/json', authorization: `Bearer ${OR_KEY}`, 'HTTP-Referer': 'https://localhost', 'X-Title': 'Gunnars Notebook' };
  const base = [{ role: 'user', content: 'Reply exactly with OK.' }];

  console.log(`\n--- OPENROUTER: ${model} ---`);
  await probe(`${model} plain text`, OR, H, { model, messages: base, max_tokens: 50 });
  await probe(`${model} + tool`, OR, H, {
    model, messages: base, max_tokens: 50,
    tools: [{ type: 'function', function: { name: 'ping', description: 'Ping', parameters: { type: 'object', properties: { v: { type: 'string' } } } } }],
  });
  await probe(`${model} structured`, OR, H, { model, messages: base, max_tokens: 50, response_format: { type: 'json_object' } });
}

const mode = process.argv[3] || 'all';
if (mode === 'gemini' || mode === 'all') {
  await gemini('gemini-3.1-flash-lite');
  await gemini('gemini-3.8-flash');
}
if (mode === 'openrouter' || mode === 'all') {
  await openrouter('google/gemini-3.1-flash-lite');
  await openrouter('google/gemini-3.8-flash');
}
db.close();
