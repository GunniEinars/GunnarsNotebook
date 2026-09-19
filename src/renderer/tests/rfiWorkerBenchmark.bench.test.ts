/**
 * Delivery 4 — bounded local worker benchmark HARNESS. Not a production path.
 *
 * Gated behind RUN_RFI_WORKER_BENCH=1 so `npm run test` never runs it (it drives
 * the REAL local `qwen3.5:4b` over HTTP and takes tens of minutes).
 *
 *   CONTROL   the real `rfi_impact_review` Skill, unchanged: several RFIs in one
 *             bounded call, through the production executor and its validators.
 *   WORKER    experimental: ONE RFI per inference via `analyzeSingleRfi`, with
 *             the application having pre-resolved the evidence.
 *   HYBRID    deterministic pre-filter (no open near-term work → `none`, no
 *             model), then the worker on everything else.
 *
 * The model transport is real (llama-server on :8080). Everything else the
 * control touches is production code; only the IPC data source and the model
 * boundary are substituted, exactly as `rfiImpactReview.test.ts` does.
 *
 * DECISION CRITERIA (stated BEFORE the final run, per the brief §30):
 *   PROMISING  — the worker shows a substantial improvement in material-case
 *     accuracy, material→none false negatives, and run-to-run consistency, while
 *     keeping structural validity high (>= 90%) and zero invalid ids, and total
 *     batch latency stays operationally plausible for background work
 *     (<= ~10 min for a 15-RFI project).
 *   NOT PROMISING — material false negatives remain common, classifications stay
 *     unstable, batch latency becomes unreasonable, or the quality gain over the
 *     current bounded Skill is marginal.
 * No single composite score is computed: material false negatives, false
 * positives and latency are reported separately.
 */

import { describe, it, vi } from 'vitest';
import http from 'node:http';

// ── Fixture plumbing (mirrors rfiImpactReview.test.ts) ──────────────────────
let rfis: any[] = [];
let tasks: any[] = [];
let links: any[] = [];
let lastControlPromptChars = 0;
let cloudAvailableValue = false;
let localChatImpl: (prompt: string, system?: string, third?: any, model?: string) => Promise<any> = async () => ({ content: '' });

vi.mock('../lib/ipc', () => ({
  ipc: {
    rfi: { list: async () => rfis },
    task: { list: async () => tasks },
    // Faithful to `entity_link_list`: filtered by the requested entity, which
    // the Skill relies on to attribute links to the right RFI.
    entityLink: { list: async (_type?: string, entityId?: string) => (entityId ? links.filter((l: any) => l.fromId === entityId || l.toId === entityId) : links) },
  },
}));
vi.mock('../lib/aiRouting', () => ({ cloudAvailable: () => cloudAvailableValue }));
vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudServiceWithFallback: () => ({ chat: async () => { throw new Error('cloud not used in this benchmark'); } }),
}));
vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: (prompt: string, system?: string, third?: any, model?: string) => {
      lastControlPromptChars = (prompt?.length || 0) + (system?.length || 0);
      return localChatImpl(prompt, system, third, model);
    },
  },
}));
vi.mock('../lib/models', () => ({ MODELS: { foreground: 'test-model' } }));

import { rfiImpactReviewSkill } from '../lib/skills/rfiImpactReview';
import {
  BENCH_CASES, LOOKAHEAD_DAYS, BENCH_NOW,
  buildWorkerInput, buildWorkerPrompt, analyzeSingleRfi, preFilterNone,
  type BenchImpact, type CallModel,
} from '../experiments/rfiWorkerBenchmark';

const RUN = process.env.RUN_RFI_WORKER_BENCH === '1';
const SAMPLES = Number(process.env.RFI_BENCH_SAMPLES || 3);
const MODEL_URL = process.env.RFI_BENCH_MODEL_URL || 'http://127.0.0.1:8080/v1/chat/completions';

// ── Real model transport (llama-server), same sampling params both arms ─────
function postChat(system: string, user: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: 0.1,
      max_tokens: 1800,
      stream: false,
    });
    const url = new URL(MODEL_URL);
    const req = http.request(
      { host: url.hostname, port: Number(url.port), path: url.pathname, method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const j = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(j?.choices?.[0]?.message?.content ?? '');
          } catch (e) { reject(e); }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(600_000, () => req.destroy(new Error('bench model call timeout')));
    req.write(body);
    req.end();
  });
}

const workerCallModel: CallModel = (system, user) => postChat(system, user);

interface RfiOutcome {
  arm: 'control' | 'worker' | 'hybrid';
  caseId: string; rfiId: string; sample: number;
  ok: boolean; structural: string;
  impact?: BenchImpact; affectedTaskIds: string[];
  expected: BenchImpact; expectedTasks: string[];
  reasons: string[]; ms: number;
}
interface CallRecord { arm: 'control' | 'worker'; caseId: string; sample: number; ms: number; promptChars: number; rfiCount: number; }

describe.runIf(RUN)('Delivery 4 — bounded local worker benchmark (real qwen3.5:4b)', () => {
  it('runs control vs single-RFI worker vs deterministic pre-filter', async () => {
    const outcomes: RfiOutcome[] = [];
    const calls: CallRecord[] = [];
    const startedAt = Date.now();

    for (let sample = 1; sample <= SAMPLES; sample++) {
      for (const benchCase of BENCH_CASES) {
        // ── CONTROL: the real Skill, one multi-RFI bounded call ────────────
        rfis = benchCase.rfis.map((r) => r.rfi);
        tasks = benchCase.tasks;
        links = benchCase.links;

        cloudAvailableValue = false;
        localChatImpl = async (_prompt: string, system?: string) => ({ content: await postChat(system || '', _prompt) });

        const t0 = Date.now();
        let controlResult: any = null;
        let controlErr: string | null = null;
        try {
          controlResult = await rfiImpactReviewSkill.execute({ lookaheadDays: LOOKAHEAD_DAYS }, { projectId: 'p-bench', source: 'interactive', now: BENCH_NOW });
        } catch (e) {
          controlErr = String(e);
        }
        const controlMs = Date.now() - t0;
        calls.push({ arm: 'control', caseId: benchCase.id, sample, ms: controlMs, promptChars: lastControlPromptChars, rfiCount: benchCase.rfis.length });
        const controlByRfi = new Map<string, any>();
        if (controlResult?.findings) for (const f of controlResult.findings) controlByRfi.set(f.rfiId, f);

        for (const r of benchCase.rfis) {
          const f = controlByRfi.get(r.rfi.id);
          outcomes.push({
            arm: 'control', caseId: benchCase.id, rfiId: r.rfi.id, sample,
            ok: !!f, structural: f ? 'valid' : `failed(${controlErr ?? 'missing_finding'})`,
            impact: f?.impact, affectedTaskIds: f?.affectedTaskIds ?? [],
            expected: r.groundTruth.impact, expectedTasks: r.groundTruth.relevantTaskIds,
            reasons: f?.reasons ?? [], ms: controlMs,
          });
        }

        // ── WORKER: one RFI per inference ──────────────────────────────────
        for (const r of benchCase.rfis) {
          const input = buildWorkerInput(benchCase, r.rfi.id);
          const { system, user } = buildWorkerPrompt(input);
          const t1 = Date.now();
          const run = await analyzeSingleRfi(input, workerCallModel);
          const ms = Date.now() - t1;
          calls.push({ arm: 'worker', caseId: benchCase.id, sample, ms, promptChars: system.length + user.length, rfiCount: 1 });
          outcomes.push({
            arm: 'worker', caseId: benchCase.id, rfiId: r.rfi.id, sample,
            ok: run.ok, structural: run.structural,
            impact: run.verdict?.impact, affectedTaskIds: run.verdict?.affectedTaskIds ?? [],
            expected: r.groundTruth.impact, expectedTasks: r.groundTruth.relevantTaskIds,
            reasons: run.verdict?.reasons ?? [], ms,
          });
        }

        // ── HYBRID: deterministic pre-filter, then the worker's own results ─
        const filtered = preFilterNone(benchCase.tasks);
        for (const r of benchCase.rfis) {
          if (filtered) {
            outcomes.push({
              arm: 'hybrid', caseId: benchCase.id, rfiId: r.rfi.id, sample,
              ok: true, structural: 'prefiltered', impact: 'none', affectedTaskIds: [],
              expected: r.groundTruth.impact, expectedTasks: r.groundTruth.relevantTaskIds, reasons: [], ms: 0,
            });
          } else {
            const w = outcomes.find((o) => o.arm === 'worker' && o.rfiId === r.rfi.id && o.sample === sample)!;
            outcomes.push({ ...w, arm: 'hybrid' });
          }
        }
      }
      // eslint-disable-next-line no-console
      console.log(`[bench] sample ${sample}/${SAMPLES} done`);
    }

    // ── METRICS ────────────────────────────────────────────────────────────
    const classes: BenchImpact[] = ['none', 'watch', 'material'];
    const pct = (n: number, d: number) => (d === 0 ? 'n/a' : `${Math.round((100 * n) / d)}%`);

    for (const arm of ['control', 'worker', 'hybrid'] as const) {
      const rows = outcomes.filter((o) => o.arm === arm);
      const valid = rows.filter((o) => o.ok);
      const armCalls = calls.filter((c) => c.arm === (arm === 'hybrid' ? 'worker' : arm));
      console.log(`\n[bench] ══════ ${arm.toUpperCase()} ══════`);
      console.log(`[bench]   runs=${rows.length}  structurally_valid=${valid.length} (${pct(valid.length, rows.length)})`);
      const malformed = rows.filter((o) => !o.ok);
      if (malformed.length) console.log(`[bench]   failures: ${JSON.stringify([...new Set(malformed.map((m) => m.structural))])} n=${malformed.length}`);

      for (const k of classes) {
        const cls = rows.filter((r) => r.expected === k);
        const correct = cls.filter((r) => r.ok && r.impact === k);
        console.log(`[bench]   class ${k.padEnd(8)} expected=${cls.length} correct=${correct.length} (${pct(correct.length, cls.length)})`);
      }
      const correctAll = rows.filter((r) => r.ok && r.impact === r.expected);
      console.log(`[bench]   OVERALL correct=${correctAll.length}/${rows.length} (${pct(correctAll.length, rows.length)})`);

      // material → none / watch  (the dangerous direction)
      const matRows = rows.filter((r) => r.expected === 'material');
      const matToNone = matRows.filter((r) => r.ok && r.impact === 'none').length;
      const matToWatch = matRows.filter((r) => r.ok && r.impact === 'watch').length;
      const matUnparsed = matRows.filter((r) => !r.ok).length;
      console.log(`[bench]   MATERIAL false-negatives: ->none=${matToNone} ->watch=${matToWatch} unparsed=${matUnparsed} of ${matRows.length}`);
      // clear none → material (false positive)
      const noneRows = rows.filter((r) => r.expected === 'none');
      const noneToMaterial = noneRows.filter((r) => r.ok && r.impact === 'material').length;
      const noneToWatch = noneRows.filter((r) => r.ok && r.impact === 'watch').length;
      console.log(`[bench]   NONE false-positives: ->material=${noneToMaterial} ->watch=${noneToWatch} of ${noneRows.length}`);

      // reference accuracy on correct-impact rows
      const refRows = correctAll;
      const refExact = refRows.filter((r) => {
        const a = [...r.affectedTaskIds].sort().join(',');
        const b = [...r.expectedTasks].sort().join(',');
        return a === b;
      });
      console.log(`[bench]   reference exact-set on correct rows: ${refExact.length}/${refRows.length} (${pct(refExact.length, refRows.length)})`);

      // consistency across samples (same case+rfi)
      const keys = [...new Set(rows.map((r) => `${r.caseId}|${r.rfiId}`))];
      let agreeAll = 0, modalCorrect = 0, counted = 0;
      for (const key of keys) {
        const rs = rows.filter((r) => `${r.caseId}|${r.rfiId}` === key);
        if (rs.length < 2) continue;
        counted++;
        const tally = new Map<string, number>();
        for (const r of rs) tally.set(String(r.impact), (tally.get(String(r.impact)) || 0) + 1);
        const [[modal, count]] = [...tally.entries()].sort((a, b) => b[1] - a[1]);
        if (count === rs.length) agreeAll++;
        if (modal === rs[0].expected) modalCorrect++;
      }
      console.log(`[bench]   consistency: unanimous on ${agreeAll}/${counted} items; modal matches truth on ${modalCorrect}/${counted}`);

      // latency
      const perCall = armCalls.map((c) => c.ms).sort((a, b) => a - b);
      if (perCall.length) {
        console.log(`[bench]   latency/call ms: min=${perCall[0]} median=${perCall[Math.floor(perCall.length / 2)]} max=${perCall[perCall.length - 1]}`);
      }
      const perSampleBatch = new Map<string, number>();
      for (const c of armCalls) {
        const k = String(c.sample);
        perSampleBatch.set(k, (perSampleBatch.get(k) || 0) + c.ms);
      }
      const batches = [...perSampleBatch.values()].sort((a, b) => a - b);
      if (batches.length) console.log(`[bench]   full 20-RFI batch latency s: min=${Math.round(batches[0] / 1000)} median=${Math.round(batches[Math.floor(batches.length / 2)] / 1000)} max=${Math.round(batches[batches.length - 1] / 1000)}`);
      const pc = armCalls.map((c) => c.promptChars);
      if (pc.length) console.log(`[bench]   prompt chars: min=${Math.min(...pc)} max=${Math.max(...pc)}`);
      console.log(`[bench]   model calls: ${armCalls.length}`);
    }

    console.log(`\n[bench] total wall clock: ${Math.round((Date.now() - startedAt) / 1000)}s`);
    console.log('[bench] per-RFI verdicts (worker) — case rfi expected got ok');
    for (const o of outcomes.filter((x) => x.arm === 'worker' && x.sample === 1)) {
      console.log(`[bench]   ${o.caseId} ${o.rfiId} expected=${o.expected} got=${o.impact ?? o.structural} ok=${o.ok} reasons=${JSON.stringify(o.reasons).slice(0, 120)}`);
    }
  }, 5_400_000);
});
