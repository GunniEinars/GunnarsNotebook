/**
 * Offline JARVIS model benchmark — runner.
 *
 * Launches an ISOLATED llama-server (never :8080, never the production
 * instance), measures cold process start, first-token latency, prefill and
 * generation throughput, server-process memory/commit, CPU utilisation, and
 * runs the deterministic capability corpus.
 *
 * It writes one JSON result file. It never writes to the app database, settings,
 * model files or the llama.cpp installation.
 *
 * Run through the repo's TS wrapper (same one the Needle harness uses):
 *   node scripts/needle/run-ts.mjs scripts/benchmarks/offline-jarvis/runner.ts \
 *     --model C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf \
 *     --label qwen3.5-4b-q4_k_m \
 *     --out scripts/benchmarks/offline-jarvis/results/qwen3.5-4b-baseline.json
 */

import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, openSync, closeSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { CASES, PROJECT, TODAY, WEEKDAY, TOMORROW } from './corpus.mjs';
import { renderToolCatalog } from '../../../src/renderer/lib/toolCatalog';
import { getLocalChatTools } from '../../../src/renderer/lib/toolSchemas';
import { buildAtlasChatPrompt } from '../../../src/renderer/lib/atlasPrompt';
import { parseActionBlockToolCalls } from '../../../src/renderer/lib/atlasRuntime/actionBlockParser';

type AnyCase = (typeof CASES)[number] & {
  mode: string;
  query: string;
  maxTokens?: number;
  catalogTools?: string[];
  context?: { note?: string; candidates?: Array<{ id: string; label: string }> };
  schema?: string;
  sources?: Array<{ id: string; label: string; kind: string; text: string }>;
  goal?: string;
  longContext?: { targetTokens: number; needle: string; answer: string };
  listing?: Array<{ id: string; title: string; status: string; dueDate: string }>;
};

interface Sample {
  t: number;
  wsMB: number;
  peakWsMB: number;
  privMB: number;
  peakPagedMB: number;
  cpuMs: number;
  availMB: number;
  commitMB: number;
}

interface Call {
  name: string;
  arguments: Record<string, unknown>;
}

const args = process.argv.slice(2);
function arg(name: string, fallback?: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
}
function flag(name: string): boolean {
  return args.includes(name);
}

const MODEL = arg('--model');
if (!MODEL || !existsSync(MODEL)) {
  console.error('--model <path to .gguf> is required and must exist');
  process.exit(2);
}
const LABEL = arg('--label', 'unlabelled')!;
const PORT = Number(arg('--port', '18080'));
if (PORT === 8080 || PORT === 11434) {
  console.error('Refusing to use the production llama-server (:8080) or Ollama (:11434).');
  process.exit(2);
}
const CTX = Number(arg('--ctx', '16384'));
const THREADS = Number(arg('--threads', '8'));
const OUT = resolve(arg('--out', `scripts/benchmarks/offline-jarvis/results/${LABEL}.json`)!);
const EXE = resolve(arg('--exe', 'C:/Users/goe/llama.cpp/llama-server.exe')!);
const MAX_CASES = Number(arg('--max-cases', '0')) || 0;
const IDS = arg('--ids');
const SKIP_PROBES = flag('--skip-probes');
const SKIP_PRODUCTION_PROMPT = flag('--skip-production-prompt');
const SKIP_CASES = flag('--skip-cases');
const PRODUCTION_ONLY = flag('--production-only');
const SKIP_HASH = flag('--skip-hash');
const ATTACH = flag('--attach');
const ATTACH_PID = Number(arg('--pid', '0'));
const EXTRA_SERVER_ARGS = (arg('--server-extra') ?? '').split(' ').filter(Boolean);
const TIMEOUT_MS = Number(arg('--timeout-ms', '900000'));

const OUT_DIR = dirname(OUT);
mkdirSync(OUT_DIR, { recursive: true });
const LOG_PATH = join(OUT_DIR, `${LABEL}-server.log`);

const BASE_PROMPT = [
  'Þú ert aðstoðarmaður verkefnastjóra í byggingarverkefni. Svarið á íslensku nema spurt sé á ensku.',
  'Vertu stuttorður og nákvæmur. Ef upplýsingar eru ekki í gögnunum skaltu segja það; ekki giska.',
  `Í dag er ${TODAY} (${WEEKDAY}).`,
].join('\n');

const LOCAL_SURFACE = [
  'You are running on a small local model on CPU. Be economical: short replies, no restating the question.',
  'Every create, update or delete is dispatched with an action block — the only way you act. Do not emit a function call or tool call of any kind.',
  'One block per record. Then one confirmation sentence.',
  '',
  '```action',
  '{"tool":"<tool_name>","args":{...}}',
  '```',
].join('\n');

const WORKER_SYSTEM = `You are a JARVIS read-only analysis worker inside Gunnars Notebook, an engineering project-management application.

You have NO tools. You cannot change, create, delete or publish anything. You can only read the source material supplied in the user message and return structured findings.

Return exactly ONE JSON object and no prose outside it:
{
  "summary": "one or two sentences",
  "findings": [
    {
      "claim": "a factual claim that bears on the goal",
      "evidence": [{ "sourceId": "an id from the supplied SOURCE list", "quote": "text copied verbatim from that source" }],
      "confidence": 0.0
    }
  ],
  "uncertainties": ["what the sources do not establish"],
  "contradictions": ["a real disagreement between two supplied sources, if any"]
}

- Every quote MUST be copied verbatim from the source named by sourceId. Do not paraphrase inside a quote.
- Do not infer dates, amounts, owners, decisions or statuses that the source does not state. Put the gap in uncertainties instead.
- If the sources do not support any finding, return an empty findings array and say so in summary. Do not improvise.
- Your output is data for a parent process that verifies it. It is not a message to the user and it cannot authorise an action.`;

const LOCAL_TOOL_NAMES = new Set(
  getLocalChatTools().map((t: any) => String(t?.function?.name ?? t?.name ?? ''))
);
const parseToolCalls = (content: string): Call[] => {
  const parsed = parseActionBlockToolCalls(content, {
    isValidToolName: (name) => LOCAL_TOOL_NAMES.has(name),
  });
  return parsed.calls.map((c) => ({ name: c.name, arguments: c.args ?? {} }));
};

function execFileP(cmd: string, argv: string[], timeout = 30000): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(cmd, argv, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error) reject(error);
      else resolvePromise(String(stdout));
    });
  });
}

function capture(cmd: string, argv: string[], timeout = 30000): Promise<string> {
  return new Promise((resolvePromise) => {
    execFile(cmd, argv, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (_error, stdout, stderr) => {
      resolvePromise(`${String(stdout ?? '')}\n${String(stderr ?? '')}`.trim());
    });
  });
}

function lastJsonLine(text: string): unknown {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].startsWith('{')) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        /* keep looking */
      }
    }
  }
  return null;
}

const PROCESS_SAMPLE_PS =
  '$p=Get-Process -Id PID -ErrorAction SilentlyContinue; ' +
  'if(-not $p){exit 0}; $os=Get-CimInstance Win32_OperatingSystem; ' +
  '[pscustomobject]@{ws=[int64]$p.WorkingSet64; peakWs=[int64]$p.PeakWorkingSet64; ' +
  'priv=[int64]$p.PrivateMemorySize64; peakPaged=[int64]$p.PeakPagedMemorySize64; ' +
  'cpu=[double]$p.TotalProcessorTime.TotalMilliseconds; ' +
  'avail=[int64]$os.FreePhysicalMemory*1024; ' +
  'commit=[int64](([int64]$os.TotalVirtualMemorySize-[int64]$os.FreeVirtualMemory)*1024)} | ConvertTo-Json -Compress';

async function sampleOnce(pid: number): Promise<Sample | null> {
  try {
    const out = await execFileP(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', PROCESS_SAMPLE_PS.replace('PID', String(pid))],
      20000
    );
    const j = lastJsonLine(out) as Record<string, number> | null;
    if (!j) return null;
    const mb = (n: unknown) => Math.round((Number(n) || 0) / 1024 / 1024);
    return {
      t: Date.now(),
      wsMB: mb(j.ws),
      peakWsMB: mb(j.peakWs),
      privMB: mb(j.priv),
      peakPagedMB: mb(j.peakPaged),
      cpuMs: Number(j.cpu) || 0,
      availMB: mb(j.avail),
      commitMB: mb(j.commit),
    };
  } catch {
    return null;
  }
}

const SYSTEM_SAMPLE_PS =
  '$os=Get-CimInstance Win32_OperatingSystem; $cs=Get-CimInstance Win32_ComputerSystem; ' +
  '$c=(Get-Counter "\\Processor(_Total)\\% Processor Time" -MaxSamples 3 -SampleInterval 1 -ErrorAction SilentlyContinue).CounterSamples | Measure-Object -Property CookedValue -Average; ' +
  '[pscustomobject]@{avail=[int64]$os.FreePhysicalMemory*1024; ' +
  'commit=[int64](([int64]$os.TotalVirtualMemorySize-[int64]$os.FreeVirtualMemory)*1024); ' +
  'limit=[int64]$os.TotalVirtualMemorySize*1024; total=[int64]$cs.TotalPhysicalMemory; ' +
  'cpu=[double]$c.Average} | ConvertTo-Json -Compress';

async function systemSample(): Promise<Record<string, number> | null> {
  try {
    const out = await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SYSTEM_SAMPLE_PS], 30000);
    return lastJsonLine(out) as Record<string, number> | null;
  } catch {
    return null;
  }
}

async function sha256File(path: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

function serverArgs(port: number): string[] {
  return [
    '--model',
    MODEL!,
    '--ctx-size',
    String(CTX),
    '--parallel',
    '1',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--jinja',
    '--reasoning',
    'off',
    '--reasoning-budget',
    '512',
    '--reasoning-budget-message',
    'Time is up. Stop reasoning and give the final answer now.',
    '--threads',
    String(THREADS),
    '--batch-size',
    '512',
    '--ubatch-size',
    '256',
    '--load-mode',
    'mmap',
    '--slots',
    '--metrics',
    ...EXTRA_SERVER_ARGS,
  ];
}

async function waitHealth(port: number, timeoutMs: number): Promise<number> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.status === 200) return Date.now() - t0;
    } catch {
      /* not ready */
    }
    await sleep(150);
  }
  throw new Error(`server did not become healthy within ${timeoutMs} ms`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function postChat(
  port: number,
  body: Record<string, unknown>,
  timeoutMs: number
): Promise<{ status: number; json: any; wallMs: number; error: string | null }> {
  const t0 = Date.now();
  const payload = Buffer.from(JSON.stringify(body));
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (value: { status: number; json: any; wallMs: number; error: string | null }) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/v1/chat/completions',
        method: 'POST',
        agent: false,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': payload.length,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          const ok = (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300;
          finish({
            status: res.statusCode ?? 0,
            json,
            wallMs: Date.now() - t0,
            error: ok ? null : `HTTP ${res.statusCode}: ${text.slice(0, 500)}`,
          });
        });
      }
    );
    // node:http has no 5-minute header timeout; the explicit limit is ours.
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`request timeout after ${timeoutMs} ms`));
    });
    req.on('error', (e) => {
      finish({ status: 0, json: null, wallMs: Date.now() - t0, error: String(e) });
    });
    req.write(payload);
    req.end();
  });
}

async function postChatStreaming(
  port: number,
  body: Record<string, unknown>,
  timeoutMs: number
): Promise<{
  status: number;
  text: string;
  firstTokenMs: number | null;
  wallMs: number;
  usage: any;
  timings: any;
  error: string | null;
}> {
  const t0 = Date.now();
  const payload = Buffer.from(JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } }));
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (value: {
      status: number;
      text: string;
      firstTokenMs: number | null;
      wallMs: number;
      usage: any;
      timings: any;
      error: string | null;
    }) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/v1/chat/completions',
        method: 'POST',
        agent: false,
        headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length },
      },
      (res) => {
        let buffer = '';
        let text = '';
        let firstTokenMs: number | null = null;
        let usage: any = null;
        let timings: any = null;
        res.setEncoding('utf8');
        const consume = () => {
          let nl = buffer.indexOf('\n');
          while (nl >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            nl = buffer.indexOf('\n');
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            let chunk: any = null;
            try {
              chunk = JSON.parse(data);
            } catch {
              continue;
            }
            if (chunk?.usage) usage = chunk.usage;
            if (chunk?.timings) timings = chunk.timings;
            const delta = chunk?.choices?.[0]?.delta;
            if (delta && typeof delta.content === 'string' && delta.content.length > 0) {
              if (firstTokenMs === null) firstTokenMs = Date.now() - t0;
              text += delta.content;
            }
          }
        };
        res.on('data', (chunk) => {
          buffer += chunk;
          consume();
        });
        res.on('end', () => {
          consume();
          const ok = (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300;
          finish({
            status: res.statusCode ?? 0,
            text,
            firstTokenMs,
            wallMs: Date.now() - t0,
            usage,
            timings,
            error: ok ? null : `HTTP ${res.statusCode}`,
          });
        });
        res.on('error', (e) => {
          finish({ status: res.statusCode ?? 0, text, firstTokenMs, wallMs: Date.now() - t0, usage, timings, error: String(e) });
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`request timeout after ${timeoutMs} ms`)));
    req.on('error', (e) => {
      finish({ status: 0, text: '', firstTokenMs: null, wallMs: Date.now() - t0, usage: null, timings: null, error: String(e) });
    });
    req.write(payload);
    req.end();
  });
}

function filler(targetTokens: number): string {
  const sentences = [
    'Þessi kafli lýsir almennum upplýsingum um verkefnið og hefur ekkert að gera með ákvarðanir fundarins.',
    'Skjalið er vistað sem hluti af gagnasafni verkefnisins og er eingöngu til samhengis í þessari mælingu.',
    'Engar tölur, dagsetningar eða nöfn í þessum texta eru hluti af spurningunni sem spurt er um.',
    'Hönnunarferlið heldur áfram samkvæmt tímaáætlun og verktaki skilar gögnum í samræmi við samning.',
    'Þessi málsgrein er endurtekin með breytilegum kaflanúmerum til að byggja langt samhengi án merkingu.',
  ];
  const targetChars = Math.max(200, Math.round(targetTokens * 3.6));
  const parts: string[] = [];
  let length = 0;
  let i = 0;
  while (length < targetChars) {
    const s = `${sentences[i % sentences.length]} Kafli ${i + 1}.`;
    parts.push(s);
    length += s.length + 2;
    i += 1;
  }
  return parts.join('\n\n');
}

function buildLongUser(caseData: AnyCase): string {
  const spec = caseData.longContext!;
  const body = filler(spec.targetTokens);
  const parts = body.split('\n\n');
  const at = Math.floor(parts.length / 2);
  parts.splice(at, 0, spec.needle);
  return `${parts.join('\n\n')}\n\n---\n\n${caseData.query}`;
}

function systemFor(caseData: AnyCase): string {
  if (caseData.mode === 'tools') {
    const names = caseData.catalogTools ?? [];
    const catalog = renderToolCatalog('local', new Set(names));
    const facts = [`Today is ${TODAY} (${WEEKDAY}).`, 'Language: Icelandic and English.'];
    if (caseData.context?.note) facts.push(caseData.context.note);
    if (caseData.context?.candidates?.length) {
      facts.push(
        'Known rows: ' +
          caseData.context.candidates.map((c) => `${c.id} = ${c.label}`).join('; ')
      );
    }
    return [LOCAL_SURFACE, '', facts.join('\n'), '', '# Tools', '', catalog, '', '/no_think'].join('\n');
  }
  if (caseData.mode === 'json') {
    return [
      BASE_PROMPT,
      'Skilaðu aðeins einum giltum JSON hlut og engum texta utan hans.',
      `JSON schema: ${caseData.schema ?? '{}'}`,
      'Notaðu nákvæmar tilvitnanir þegar þeirra er krafist. Ekki búa til auðkenni eða staðreyndir.',
    ].join('\n');
  }
  if (caseData.mode === 'worker') return WORKER_SYSTEM;
  return BASE_PROMPT;
}

function userFor(caseData: AnyCase): string {
  if (caseData.mode === 'worker') {
    const sources = (caseData.sources ?? [])
      .map(
        (s) =>
          `<SOURCE id="${s.id}" label="${s.label}" kind="${s.kind}">\n${s.text}\n</SOURCE>`
      )
      .join('\n\n');
    return `GOAL: ${caseData.goal ?? caseData.query}\n\nSOURCES:\n${sources}`;
  }
  if (caseData.mode === 'longctx') return buildLongUser(caseData);
  return caseData.query;
}

function maxTokensFor(caseData: AnyCase): number {
  if (caseData.maxTokens) return caseData.maxTokens;
  switch (caseData.mode) {
    case 'tools':
      return 320;
    case 'json':
      return 400;
    case 'worker':
      return 600;
    case 'longctx':
      return 40;
    default:
      return 200;
  }
}

interface CaseResult {
  caseId: string;
  category: string;
  mode: string;
  systemChars: number;
  userChars: number;
  reply: string;
  calls: Call[];
  parseError: string | null;
  usage: any;
  timings: any;
  finishReason: string | null;
  wallMs: number;
  promptTokens: number;
  completionTokens: number;
  promptMs: number;
  predictedMs: number;
  promptPerSecond: number;
  predictedPerSecond: number;
  cpuPct: number;
  wsBeforeMB: number | null;
  wsAfterMB: number | null;
  error: string | null;
}

async function runCase(port: number, pid: number, caseData: AnyCase): Promise<CaseResult & { turns?: any[] }> {
  const system = systemFor(caseData);
  const user = userFor(caseData);
  const before = await sampleOnce(pid);

  const ask = async (messages: Array<{ role: string; content: string }>, maxTokens: number) => {
    const body = {
      model: LABEL,
      messages,
      temperature: caseData.mode === 'tools' || caseData.mode === 'multi' ? 0.2 : caseData.mode === 'longctx' ? 0.05 : 0.1,
      top_p: 0.95,
      seed: 42,
      max_tokens: maxTokens,
      cache_prompt: false,
      stream: false,
    };
    const res = await postChat(port, body, TIMEOUT_MS);
    const json = res.json;
    const reply = String(json?.choices?.[0]?.message?.content ?? '');
    let calls: Call[] = [];
    let parseError: string | null = null;
    if ((caseData.mode === 'tools' || caseData.mode === 'multi') && !res.error) {
      try {
        calls = parseToolCalls(reply).map((c) => ({ name: c.name, arguments: c.arguments }));
      } catch (e) {
        parseError = String(e);
      }
    }
    const timings = json?.timings ?? {};
    return {
      reply,
      calls,
      parseError,
      json,
      timings,
      wallMs: res.wallMs,
      error: res.error,
      promptTokens: Number(json?.usage?.prompt_tokens) || 0,
      completionTokens: Number(json?.usage?.completion_tokens) || 0,
      promptMs: Number(timings?.prompt_ms) || 0,
      predictedMs: Number(timings?.predicted_ms) || 0,
      promptPerSecond: Number(timings?.prompt_per_second) || 0,
      predictedPerSecond: Number(timings?.predicted_per_second) || 0,
    };
  };

  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  const first = await ask(messages, maxTokensFor(caseData));
  const turns: any[] = [
    {
      turn: 1,
      reply: first.reply,
      calls: first.calls,
      wallMs: first.wallMs,
      promptTokens: first.promptTokens,
      completionTokens: first.completionTokens,
      error: first.error,
    },
  ];

  let final = first;
  if (caseData.mode === 'multi' && caseData.listing?.length) {
    const listingJson = JSON.stringify(caseData.listing, null, 2);
    const followUp = [
      ...messages,
      { role: 'assistant', content: first.reply },
      {
        role: 'user',
        content: `TOOL RESULT — list_tasks:\n${listingJson}\n\nNú skaltu framkvæma breytingarnar sem beðið var um. Notaðu id eða targetName. Ekki giska á auðkenni.`,
      },
    ];
    final = await ask(followUp, maxTokensFor(caseData));
    turns.push({
      turn: 2,
      reply: final.reply,
      calls: final.calls,
      wallMs: final.wallMs,
      promptTokens: final.promptTokens,
      completionTokens: final.completionTokens,
      error: final.error,
    });
  }

  const after = await sampleOnce(pid);
  const elapsed = Math.max(1, first.wallMs + (turns[1]?.wallMs ?? 0));
  const cpuPct =
    before && after ? Math.max(0, ((after.cpuMs - before.cpuMs) / elapsed) * 100 / os.cpus().length) : 0;
  return {
    caseId: caseData.id,
    category: caseData.category,
    mode: caseData.mode,
    systemChars: system.length,
    userChars: user.length,
    reply: final.reply,
    calls: final.calls,
    parseError: final.parseError,
    usage: final.json?.usage ?? null,
    timings: final.timings ?? null,
    finishReason: final.json?.choices?.[0]?.finish_reason ?? null,
    wallMs: first.wallMs + (turns[1]?.wallMs ?? 0),
    promptTokens: first.promptTokens + (turns[1]?.promptTokens ?? 0),
    completionTokens: first.completionTokens + (turns[1]?.completionTokens ?? 0),
    promptMs: first.promptMs + (turns[1]?.promptMs ?? 0),
    predictedMs: first.predictedMs + (turns[1]?.predictedMs ?? 0),
    promptPerSecond: final.promptPerSecond,
    predictedPerSecond: final.predictedPerSecond,
    cpuPct: Number(cpuPct.toFixed(1)),
    wsBeforeMB: before?.wsMB ?? null,
    wsAfterMB: after?.wsMB ?? null,
    error: first.error ?? final.error,
    turns,
  };
}

async function probePrefill(port: number, pid: number, targetTokens: number, maxTokens = 8) {
  const prompt = `${filler(targetTokens)}\n\nHversu margir stafir eru í orðinu "steypa"? Svaraðu aðeins með tölunni.`;
  const before = await sampleOnce(pid);
  const res = await postChat(
    port,
    {
      model: LABEL,
      messages: [
        { role: 'system', content: BASE_PROMPT },
        { role: 'user', content: prompt },
      ],
      temperature: 0,
      seed: 42,
      max_tokens: maxTokens,
      cache_prompt: false,
      stream: false,
    },
    TIMEOUT_MS
  );
  const after = await sampleOnce(pid);
  const timings = res.json?.timings ?? {};
  return {
    requestedTokens: targetTokens,
    promptTokens: Number(res.json?.usage?.prompt_tokens) || 0,
    completionTokens: Number(res.json?.usage?.completion_tokens) || 0,
    prefillMs: Number(timings.prompt_ms) || 0,
    prefillTokPerSec: Number(timings.prompt_per_second) || 0,
    decodeMs: Number(timings.predicted_ms) || 0,
    decodeTokPerSec: Number(timings.predicted_per_second) || 0,
    wallMs: res.wallMs,
    cpuPct:
      before && after
        ? Number((((after.cpuMs - before.cpuMs) / Math.max(1, res.wallMs)) * 100 / os.cpus().length).toFixed(1))
        : 0,
    reply: String(res.json?.choices?.[0]?.message?.content ?? '').slice(0, 200),
    error: res.error,
  };
}

async function probeTtft(port: number, targetTokens: number, maxTokens = 16) {
  const prompt = `${filler(targetTokens)}\n\nSvaraðu með einu orði: hvað er 2 + 2?`;
  const request = () =>
    postChatStreaming(
      port,
      {
        model: LABEL,
        messages: [
          { role: 'system', content: BASE_PROMPT },
          { role: 'user', content: prompt },
        ],
        temperature: 0,
        seed: 42,
        max_tokens: maxTokens,
        cache_prompt: false,
      },
      TIMEOUT_MS
    );
  let res = await request();
  // A sub-2s connection failure is a harness/socket issue, not model latency.
  // Retry once so it cannot masquerade as a capability result.
  if (res.error && res.wallMs < 2000) {
    await sleep(1000);
    const retry = await request();
    res = { ...retry, retriedAfter: res.error };
  }
  return {
    requestedTokens: targetTokens,
    firstTokenMs: res.firstTokenMs,
    wallMs: res.wallMs,
    text: res.text.slice(0, 100),
    usage: res.usage,
    timings: res.timings,
    error: res.error,
    retriedAfter: (res as any).retriedAfter ?? null,
  };
}

async function probeGeneration(port: number, pid: number) {
  const before = await sampleOnce(pid);
  const res = await postChat(
    port,
    {
      model: LABEL,
      messages: [
        { role: 'system', content: BASE_PROMPT },
        {
          role: 'user',
          content:
            'Skrifaðu nákvæmlega 20 stutta punkta um öryggisráðstafanir við steypu. Hver punktur á sinni línu. Ekki svara neinu öðru.',
        },
      ],
      temperature: 0.2,
      top_p: 0.95,
      seed: 42,
      max_tokens: 300,
      cache_prompt: false,
      stream: false,
    },
    TIMEOUT_MS
  );
  const after = await sampleOnce(pid);
  const timings = res.json?.timings ?? {};
  return {
    promptTokens: Number(res.json?.usage?.prompt_tokens) || 0,
    completionTokens: Number(res.json?.usage?.completion_tokens) || 0,
    prefillMs: Number(timings.prompt_ms) || 0,
    prefillTokPerSec: Number(timings.prompt_per_second) || 0,
    decodeMs: Number(timings.predicted_ms) || 0,
    decodeTokPerSec: Number(timings.predicted_per_second) || 0,
    wallMs: res.wallMs,
    finishReason: res.json?.choices?.[0]?.finish_reason ?? null,
    cpuPct:
      before && after
        ? Number((((after.cpuMs - before.cpuMs) / Math.max(1, res.wallMs)) * 100 / os.cpus().length).toFixed(1))
        : 0,
    replyChars: String(res.json?.choices?.[0]?.message?.content ?? '').length,
    error: res.error,
  };
}

async function main(): Promise<void> {
  const startedAt = new Date().toISOString();
  const host = {
    totalRamGB: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? 'unknown',
    platform: process.platform,
    arch: process.arch,
    osVersion: os.version(),
    node: process.version,
  };

  const ambientBefore = await systemSample();
  const modelSize = statSync(MODEL!).size;
  const modelHash: string | null = null;
  // The hash is computed AFTER the measurements: hashing first warms the OS
  // file cache and would make the cold-start number look better than reality.

  let child: ChildProcess | null = null;
  let pid = ATTACH ? ATTACH_PID : 0;
  let logFd: number | null = null;
  const sampler: { stop: () => void } = { stop: () => {} };
  const samples: Sample[] = [];
  const result: Record<string, any> = {
    schema: 'gn-offline-jarvis-benchmark/1',
    label: LABEL,
    startedAt,
    model: {
      path: MODEL,
      name: MODEL!.split(/[\\/]/).pop(),
      sizeBytes: modelSize,
      sha256: modelHash,
      sha256Mode: SKIP_HASH ? 'skipped' : 'computed-after-load',
    },
    runtime: {
      exe: EXE,
      args: serverArgs(PORT),
      ctx: CTX,
      threads: THREADS,
      version: null,
      commit: null,
    },
    host,
    ambientBefore,
    startup: {},
    probes: { ttft: [], prefill: [], generation: [], productionPrompt: null },
    resources: {},
    cases: [],
    limitations: [
      'Process cold start, but the OS file cache may already hold the GGUF; the standby list was not purged (requires admin and is unsafe on a live host).',
      'The host is not quiesced: the developer environment and other user applications run during measurement. Ambient counters are recorded.',
      'One deterministic sample per case (temperature 0.1/0.2, seed 42); no run-to-run variance measurement.',
      'Capability prompts use the production LOCAL surface and the real rendered tool catalogue, but not the full ~22k-char Atlas live directive. A separate production-prompt probe measures that overhead.',
    ],
  };

  try {
    if (ATTACH) {
      if (!pid) throw new Error('--attach requires --pid <llama-server pid>');
      // Refuse to attach to anything that might be the production server.
      const cmd = await execFileP('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ]);
      if (cmd.includes('--port 8080') || cmd.includes('--port 11434')) {
        throw new Error('Refusing to attach: target process uses a production port');
      }
    } else {
      if (existsSync(LOG_PATH)) writeFileSync(LOG_PATH, '');
      logFd = openSync(LOG_PATH, 'a');
      const t0 = Date.now();
      child = spawn(EXE, serverArgs(PORT), {
        cwd: dirname(EXE),
        stdio: ['ignore', logFd, logFd],
        windowsHide: true,
      });
      pid = child.pid ?? 0;
      result.runtime.pid = pid;
      if (!pid) throw new Error('failed to spawn llama-server');
      child.on('exit', (code, signal) => {
        result.runtime.exit = { code, signal, atMs: Date.now() - t0 };
      });
      result.startup.processReadyMs = await waitHealth(PORT, 300000);
      result.startup.spawnToReadyMs = Date.now() - t0;
    }

    const versionOut = await capture(EXE, ['--version']);
    const versionMatch = /version:\s*([^\s]+)\s*\(build\s*([^,]+),\s*commit\s*([^)]+)\)/.exec(versionOut);
    result.runtime.version = versionMatch?.[1] ?? null;
    result.runtime.build = versionMatch?.[2]?.trim() ?? null;
    result.runtime.commit = versionMatch?.[3]?.trim() ?? null;

    const props = await fetch(`http://127.0.0.1:${PORT}/props`).then((r) => r.json());
    result.runtime.loadedModel = props?.model_path ?? null;
    result.runtime.nCtx = props?.default_generation_settings?.n_ctx ?? null;
    result.runtime.slots = props?.total_slots ?? null;
    result.runtime.chatTemplateChars = String(props?.chat_template ?? '').length;
    if (result.runtime.loadedModel && resolve(result.runtime.loadedModel) !== resolve(MODEL!)) {
      throw new Error(`server loaded ${result.runtime.loadedModel}, expected ${MODEL}`);
    }

    // Sampler for the whole measured window.
    const interval = setInterval(async () => {
      const s = await sampleOnce(pid);
      if (s) samples.push(s);
    }, 2000);
    sampler.stop = () => clearInterval(interval);
    const initial = await sampleOnce(pid);
    if (initial) samples.push(initial);

    const logText = existsSync(LOG_PATH) ? readFileSync(LOG_PATH, 'utf8') : '';
    result.startup.logHighlights = logText
      .split(/\r?\n/)
      .filter((l) => /load time|KV self|n_ctx|model loaded|n_threads|offload|CPU|buffer size|chat template|reasoning/i.test(l))
      .slice(0, 80);
    const loadTimeMatch = /load time\s*=\s*([\d.]+)\s*ms/.exec(logText);
    result.startup.reportedLoadMs = loadTimeMatch ? Number(loadTimeMatch[1]) : null;
    const kvMatch = /KV self size\s*=\s*([\d.]+)\s*MiB/.exec(logText);
    result.startup.kvSelfMiB = kvMatch ? Number(kvMatch[1]) : null;

    // Warmup (not measured as cold).
    const warm = await postChat(
      PORT,
      {
        model: LABEL,
        messages: [
          { role: 'system', content: BASE_PROMPT },
          { role: 'user', content: 'Svaraðu með einu orði: hvað er 2 + 2?' },
        ],
        temperature: 0,
        seed: 42,
        max_tokens: 8,
        cache_prompt: false,
        stream: false,
      },
      TIMEOUT_MS
    );
    result.startup.warmup = {
      wallMs: warm.wallMs,
      promptTokens: warm.json?.usage?.prompt_tokens ?? null,
      reply: String(warm.json?.choices?.[0]?.message?.content ?? '').slice(0, 80),
      error: warm.error,
    };

    if (!SKIP_PROBES && !PRODUCTION_ONLY) {
      const coldTtft = await probeTtft(PORT, 200, 16);
      result.probes.ttft.push({ ...coldTtft, phase: 'cold-first' });
      for (let i = 0; i < 3; i += 1) {
        result.probes.ttft.push({ ...(await probeTtft(PORT, 200, 16)), phase: `warm-${i + 1}` });
      }
      result.probes.ttft.push({ ...(await probeTtft(PORT, 2000, 16)), phase: 'warm-2k' });
      result.probes.ttft.push({ ...(await probeTtft(PORT, 6000, 16)), phase: 'warm-6k' });

      result.probes.prefill.push(await probePrefill(PORT, pid, 512, 8));
      result.probes.prefill.push(await probePrefill(PORT, pid, 2048, 8));
      result.probes.prefill.push(await probePrefill(PORT, pid, 4096, 8));
      result.probes.generation.push(await probeGeneration(PORT, pid));
    }

    if (!SKIP_PRODUCTION_PROMPT) {
      const toolSubset = new Set([
        'create_task',
        'update_task',
        'update_tasks',
        'create_rfi',
        'update_rfi',
        'create_risk',
        'update_risk',
        'list_rfis',
        'list_tasks',
        'create_note',
      ]);
      const productionSystem = buildAtlasChatPrompt({
        mode: 'local',
        toolSubset,
        context: {
          today: TODAY,
          dayOfWeek: WEEKDAY,
          tomorrow: TOMORROW,
          time: '23:30',
          nextDays: '',
        },
      });
      const before = await sampleOnce(pid);
      const prodRes = await postChat(
        PORT,
        {
          model: LABEL,
          messages: [
            { role: 'system', content: productionSystem },
            { role: 'user', content: 'Hvað er 2 + 2? Svaraðu stutt.' },
          ],
          temperature: 0.2,
          seed: 42,
          max_tokens: 48,
          cache_prompt: false,
          stream: false,
        },
        TIMEOUT_MS
      );
      const after = await sampleOnce(pid);
      const timings = prodRes.json?.timings ?? {};
      result.probes.productionPrompt = {
        systemChars: productionSystem.length,
        promptTokens: Number(prodRes.json?.usage?.prompt_tokens) || 0,
        completionTokens: Number(prodRes.json?.usage?.completion_tokens) || 0,
        prefillMs: Number(timings.prompt_ms) || 0,
        prefillTokPerSec: Number(timings.prompt_per_second) || 0,
        decodeTokPerSec: Number(timings.predicted_per_second) || 0,
        wallMs: prodRes.wallMs,
        reply: String(prodRes.json?.choices?.[0]?.message?.content ?? '').slice(0, 300),
        cpuPct:
          before && after
            ? Number((((after.cpuMs - before.cpuMs) / Math.max(1, prodRes.wallMs)) * 100 / os.cpus().length).toFixed(1))
            : 0,
        error: prodRes.error,
      };
    }

    if (!SKIP_CASES) {
      const cases = (() => {
        let list = CASES as AnyCase[];
        if (IDS) {
          const wanted = new Set(IDS.split(',').map((s) => s.trim()).filter(Boolean));
          list = list.filter((c) => wanted.has(c.id));
        }
        if (MAX_CASES > 0) list = list.slice(0, MAX_CASES);
        return list;
      })();
      let index = 0;
      for (const caseData of cases) {
        index += 1;
        process.stderr.write(`[${index}/${cases.length}] ${caseData.id}\n`);
        try {
          result.cases.push(await runCase(PORT, pid, caseData));
        } catch (e) {
          result.cases.push({
            caseId: caseData.id,
            category: caseData.category,
            mode: caseData.mode,
            reply: '',
            calls: [],
            error: String(e),
          });
        }
      }
    }

    const finalSample = await sampleOnce(pid);
    if (finalSample) samples.push(finalSample);
    sampler.stop();

    const peaks = samples.reduce(
      (acc, s) => ({
        peakWsMB: Math.max(acc.peakWsMB, s.peakWsMB),
        peakPrivMB: Math.max(acc.peakPrivMB, s.privMB),
        peakPagedMB: Math.max(acc.peakPagedMB, s.peakPagedMB),
        minAvailMB: Math.min(acc.minAvailMB, s.availMB),
        maxCommitMB: Math.max(acc.maxCommitMB, s.commitMB),
        samples: acc.samples + 1,
      }),
      { peakWsMB: 0, peakPrivMB: 0, peakPagedMB: 0, minAvailMB: Number.MAX_SAFE_INTEGER, maxCommitMB: 0, samples: 0 }
    );
    result.resources = {
      ...peaks,
      finalWsMB: finalSample?.wsMB ?? null,
      finalPrivMB: finalSample?.privMB ?? null,
      finalAvailMB: finalSample?.availMB ?? null,
      finalCommitMB: finalSample?.commitMB ?? null,
      timeline: samples,
    };
    result.ambientAfter = await systemSample();
    if (!SKIP_HASH) {
      result.model.sha256 = await sha256File(MODEL!);
      result.model.sha256Mode = 'computed-after-measurement';
    }
    result.finishedAt = new Date().toISOString();
    result.durationMs = Date.parse(result.finishedAt) - Date.parse(startedAt);
    writeFileSync(OUT, JSON.stringify(result, null, 2));
    process.stderr.write(`wrote ${OUT}\n`);
  } finally {
    sampler.stop();
    if (child && !child.killed) {
      child.kill();
      await sleep(1500);
      if (child.exitCode === null) {
        // Our own benchmark process only. Never a PID we did not spawn.
        await execFileP('taskkill', ['/PID', String(child.pid), '/T', '/F']).catch(() => undefined);
      }
    }
    if (logFd !== null) closeSync(logFd);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
