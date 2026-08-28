/**
 * Phase 6 — the AI stack, held to its own invariants.
 *
 * The models are the product, and the things that break in real use are not the
 * happy path: it is a budget that silently swallowed the user's message, a
 * routing policy that drifted between surfaces, and a failure that named the
 * wrong cause. Each has bitten this project already — the free-tier rate limit
 * that read as a bad API key cost a working day.
 *
 * These are the parts that can be asserted without live credentials. What needs
 * a real key, a running llama-server and an induced 429 is listed in the
 * pre-production register, not faked here.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

import { renderToolCatalog, catalogToolNames } from '../lib/toolCatalog';
import { classifyCloudFailure, explainCloudFailure } from '../lib/cloudErrors';
import { getChatTools, getLocalChatTools } from '../lib/toolSchemas';

const SRC = path.resolve(__dirname, '..');

// ── Routing ──────────────────────────────────────────────────────────────────
describe('one routing policy, asked rather than re-derived', () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (['tests', 'bindings', 'node_modules'].includes(e.name)) continue;
        walk(p, out);
      } else if (/\.tsx?$/.test(e.name)) out.push(p);
    }
    return out;
  }
  const files = walk(SRC).filter((f) => !f.endsWith(path.join('lib', 'aiRouting.ts')));

  it('nobody hand-writes the cloud-provider test', () => {
    // The provider half of the policy was written out by hand in THIRTEEN
    // places. Four were exactly cloudAvailable(); the rest paired it with a
    // different configured-check, which is legitimate — but the provider test
    // itself is one rule and belongs in one place. Identical today is how this
    // class of drift always starts.
    const offenders: string[] = [];
    for (const f of files) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/aiProvider === 'openrouter'\s*\|\|\s*aiProvider === 'hybrid'/.test(line)) {
          offenders.push(`${path.relative(SRC, f)}:${i + 1}`);
        }
      });
    }
    expect(offenders, 'use cloudAvailable() / providerUsesCloud() from aiRouting').toEqual([]);
  });

  it('the Telegram endpoint uses the configured provider, with local as fallback', () => {
    // It used to be hardwired to the local model and said so nowhere, reporting
    // "Ollama error" to users who had never chosen Ollama. Now the turn goes
    // through the renderer, and the local backend is only the fallback for a
    // window that has not finished booting.
    const api = fs.readFileSync(
      path.resolve(SRC, '../../src-tauri/src/api_server.rs'),
      'utf8'
    );
    expect(api).toContain('renderer_bridge::chat_via_renderer');
    expect(api).toContain('describe_local_backend_failure');
    // And the message must not still claim the old behaviour.
    expect(api).not.toMatch(/always use the LOCAL model/);
  });
});

// ── Failure classification ───────────────────────────────────────────────────
describe('a failure names its own cause', () => {
  // The shapes these actually arrive in: a caught exception whose message
  // carries the provider's status. Passing a bare { status } object would
  // stringify to "[object Object]" and classify as nothing — which is a
  // property of the fixture, not of the code.
  const CASES: [string, unknown][] = [
    ['auth', new Error('OpenRouter API error: 401 Unauthorized')],
    ['credit', new Error('OpenRouter API error: 402 Insufficient credits')],
    ['model', new Error('404 No endpoints found for model qwen/qwen3.5-4b')],
    ['rate-limit', new Error('429 Rate limit exceeded: free-models-per-min')],
  ];

  for (const [label, err] of CASES) {
    it(`classifies ${label} distinctly`, () => {
      const kind = classifyCloudFailure(err);
      expect(kind, `${label} was not classified`).toBeTruthy();
      const text = explainCloudFailure(err);
      expect(text.length, `${label} produced an empty explanation`).toBeGreaterThan(10);
    });
  }

  it('gives four different answers to four different causes', () => {
    // The original bug: a 429, a 402, a 404 and a dead network all rendered
    // identically as "check your API key and model".
    const explanations = CASES.map(([, e]) => explainCloudFailure(e));
    expect(new Set(explanations).size).toBe(CASES.length);
  });

  it('shows what was actually thrown rather than guessing', () => {
    const odd = new Error('ECONNRESET while reading the response body');
    const text = explainCloudFailure(odd);
    expect(text).toContain('ECONNRESET');
  });

  it('never blames the API key for a rate limit', () => {
    // A `:free` model is capped per minute and per day regardless of balance,
    // and one Atlas turn makes several calls. Blaming the key sent a user
    // round in circles with perfectly valid credentials.
    const text = explainCloudFailure({ status: 429, message: 'Rate limit exceeded' }).toLowerCase();
    expect(text).not.toMatch(/\bapi key\b/);
  });
});

// ── Tool catalogue budget ────────────────────────────────────────────────────
describe('the local directive still fits its reserve', () => {
  const constants = fs.readFileSync(path.resolve(SRC, 'lib/models.ts'), 'utf8');

  function num(name: string): number {
    const m = constants.match(new RegExp(name + '\\s*=\\s*([0-9_]+)'));
    if (!m) throw new Error(name + ' not found in models.ts');
    return Number(m[1].replace(/_/g, ''));
  }

  it('the generated local catalogue is smaller than the cloud one', () => {
    // Local emits signatures only — no descriptions — because on local the
    // markdown IS the model's whole tool knowledge and every byte competes
    // with the user's documents for context.
    const local = renderToolCatalog('local');
    const cloud = renderToolCatalog('cloud');
    expect(local.length).toBeLessThan(cloud.length);
  });

  it('leaves real slack above the reserve for RAG and summaries', () => {
    const reserve = num('LOCAL_DIRECTIVE_RESERVE_CHARS');
    const total = num('DEFAULT_LOCAL_CONTEXT_CHARS');
    const slack = total - reserve;
    // The slack above the reserve IS the RAG/summary budget. Eating it to fit
    // more tool signatures trades the user's documents for the catalogue, so
    // raising the reserve means raising the total by the same amount.
    expect(reserve).toBeLessThan(total);
    expect(slack).toBeGreaterThanOrEqual(2000);

    // And the directive that has to fit inside the reserve really does.
    const directive = renderToolCatalog('local');
    expect(
      directive.length,
      `the local tool catalogue alone is ${directive.length} chars against a ${reserve} reserve`
    ).toBeLessThan(reserve);
  });

  it('every local tool is also a real, implemented tool', () => {
    const localNames = catalogToolNames('local');
    const cloudNames = new Set(getChatTools().map((t) => t.function.name));
    const orphans = localNames.filter((n) => !cloudNames.has(n));
    expect(orphans, 'advertised to local but not in the tool catalogue').toEqual([]);
  });

  it('local is a strict subset of cloud, and covers every register', () => {
    const local = new Set(getLocalChatTools().map((t) => t.function.name));
    const cloud = new Set(getChatTools().map((t) => t.function.name));
    for (const n of local) expect(cloud.has(n), `${n} is local-only`).toBe(true);

    // Offline must still be able to WORK every register, not just read it.
    for (const tool of [
      'update_rfi', 'update_risk', 'update_change_order', 'update_transmittal',
      'update_submittal', 'update_interface', 'update_contact',
    ]) {
      expect(local.has(tool), `${tool} is unreachable offline`).toBe(true);
    }
  });
});

// ── Reasoning cap ────────────────────────────────────────────────────────────
describe('a think block is bounded', () => {
  const constants = fs.readFileSync(
    path.resolve(SRC, '../../src-tauri/src/constants.rs'),
    'utf8'
  );

  it('the reasoning budget is a launch flag, not a per-request hope', () => {
    // The per-request `reasoning_budget` JSON field is silently ignored by
    // llama-server. Uncapped, one RFI date question ran 2,600+ reasoning
    // tokens over five minutes without answering.
    expect(constants).toContain('reasoning_budget');
    const mgr = fs.readFileSync(
      path.resolve(SRC, '../../src-tauri/src/llama_server_manager.rs'),
      'utf8'
    );
    expect(mgr).toContain('--reasoning-budget');
  });

  it('launch args have exactly one source of truth', () => {
    const mgr = fs.readFileSync(
      path.resolve(SRC, '../../src-tauri/src/llama_server_manager.rs'),
      'utf8'
    );
    expect(mgr).toContain('build_server_command');
    // Forcing a chat template silently breaks Qwen tool calling; --jinja must
    // be left to use the GGUF's own template. The phrase appears in a comment
    // warning against it, so assert it is never PASSED, not never mentioned.
    const passed = mgr
      .split('\n')
      .filter((l) => l.includes('--chat-template') && !l.trim().startsWith('//') && !l.trim().startsWith('///'));
    expect(passed, 'chat-template must never be passed to llama-server').toEqual([]);
  });
});
