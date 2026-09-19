/**
 * Delivery 4 — the bounded local worker EXPERIMENT. Not production code.
 *
 * Hypothesis under test: a 4B makes better professional judgements when the
 * application resolves identity, retrieves evidence, and narrows the question to
 * ONE RFI per inference. `rfi_impact_review` already showed that shrinking the
 * prompt (multi-RFI, ~1.4-3.2 KB) beats full interactive Atlas (0/16 selections,
 * 105-338 s). This asks the next question — does decomposing further improve
 * JUDGEMENT, or only latency?
 *
 * Nothing here is wired into chat, Routines, the autonomous loop or the UI. It is
 * a benchmark harness: fixed fixtures, manual ground truth, an injectable model
 * seam, and deterministic aggregation. A "worker" is only justified if the
 * evidence says so — hence `analyzeSingleRfi`, not `WorkerManager`.
 *
 * Design rules this file obeys (ATLAS_EVOLUTION_PLAN.md Delivery 4 brief):
 *   - ZERO tools, ZERO project discovery: the caller supplies every id.
 *   - One RFI in, one validated verdict out. No coverage problem to solve.
 *   - No chain-of-thought: concise evidence fields only.
 *   - No memory, no retries, no writes. Stateless judgement only.
 */

import { z } from 'zod';

// ── Fixed clock so fixture dates mean the same thing on every run ────────────
export const BENCH_NOW = Date.parse('2026-09-19T00:00:00Z');
export const LOOKAHEAD_DAYS = 14;
const DAY_MS = 86_400_000;
const HORIZON = BENCH_NOW + LOOKAHEAD_DAYS * DAY_MS;
export const MAX_TASKS = 20;

export type BenchImpact = 'none' | 'watch' | 'material';

export interface BenchTask {
  id: string;
  title: string;
  status: string;
  dueDate: number;
}
export interface BenchRfi {
  id: string;
  rfiNo: string;
  subject: string;
  question?: string;
  status: string;
  responseDue: number;
  createdAt: number;
}
export interface BenchLink {
  fromId: string;
  toId: string;
}

export interface BenchRfiCase {
  rfi: BenchRfi;
  groundTruth: { impact: BenchImpact; relevantTaskIds: string[]; rationale: string };
}

export interface BenchCase {
  id: string;
  /** The class this group was authored to exercise. Documentation only. */
  label: string;
  tasks: BenchTask[];
  rfis: BenchRfiCase[];
  links: BenchLink[];
}

export interface WorkerInput {
  rfi: BenchRfi;
  /** Open tasks that are either near-term or explicitly linked to THIS RFI. */
  relevantTasks: BenchTask[];
  lookaheadDays: number;
}

export interface WorkerVerdict {
  rfiId: string;
  impact: BenchImpact;
  reasons: string[];
  affectedTaskIds: string[];
  recommendedNextStep?: string;
}

export type CallModel = (system: string, user: string) => Promise<string>;

// ── Date helper: ISO only, never Intl (localeDiscipline) ─────────────────────
function isoDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function isOpenStatus(status: string): boolean {
  // Deliberately local: no import from taskStatus.ts, so this experiment cannot
  // change production semantics by accident. The benchmark documents the rule.
  return status !== 'done' && status !== 'archived' && status !== 'cancelled';
}

/** Deterministic, application-side: with no open near-term work there is nothing to affect. */
export function preFilterNone(caseTasks: BenchTask[]): boolean {
  return !caseTasks.some((t) => isOpenStatus(t.status) && t.dueDate <= HORIZON);
}

/** The evidence the application prepares for ONE RFI — never the whole project. */
export function buildWorkerInput(benchCase: BenchCase, rfiId: string): WorkerInput {
  const rfiCase = benchCase.rfis.find((r) => r.rfi.id === rfiId)!;
  const linkedIds = new Set(
    benchCase.links.filter((l) => l.fromId === rfiId).map((l) => l.toId),
  );
  const relevantTasks = benchCase.tasks
    .filter((t) => isOpenStatus(t.status) && (t.dueDate <= HORIZON || linkedIds.has(t.id)))
    .slice(0, MAX_TASKS);
  return { rfi: rfiCase.rfi, relevantTasks, lookaheadDays: LOOKAHEAD_DAYS };
}

/**
 * The worker prompt. One RFI, a precise question, and an explicit evidence
 * requirement — no "review the project", no persona, no tools.
 */
export function buildWorkerPrompt(input: WorkerInput): { system: string; user: string } {
  const system = [
    'Task: classify ONE unresolved construction RFI against near-term execution.',
    '',
    'Definitions — use exactly one:',
    '- "none": no supplied evidence connects this RFI to execution inside the window.',
    '- "watch": a possible but indirect or uncertain connection to near-term work.',
    '- "material": the supplied evidence shows this RFI can delay, block, change or materially affect specific near-term work.',
    '',
    'Rules:',
    '- Use ONLY the ids supplied below. Never invent an id.',
    '- For "watch" or "material", cite concrete supplied evidence (a task id/title, a date relationship, or an unanswered decision).',
    '- If the evidence does not support impact, answer "none". Do not speculate about construction risk in general.',
    '- Return ONLY one JSON object, no prose and no markdown fences, exactly this shape:',
    '{"rfiId":"<id>","impact":"none|watch|material","reasons":["..."],"affectedTaskIds":["<id>"],"recommendedNextStep":"..."}',
    '- reasons: 1-3 short items. affectedTaskIds: supplied task ids only, empty when none are affected.',
  ].join('\n');

  const taskLines = input.relevantTasks.length
    ? input.relevantTasks.map((t) => `- id: ${t.id} | title: "${t.title}" | status: ${t.status} | due: ${isoDate(t.dueDate)}`).join('\n')
    : '(none)';

  const user = [
    'RESOLVED RFI (from the application; ids are authoritative):',
    `- id: ${input.rfi.id}`,
    `- reference: ${input.rfi.rfiNo}`,
    `- subject: "${input.rfi.subject}"`,
    `- question: ${input.rfi.question ? `"${input.rfi.question}"` : '(not recorded)'}`,
    `- status: ${input.rfi.status}`,
    `- response due: ${isoDate(input.rfi.responseDue)}`,
    '',
    'OPEN TASKS THAT MAY BE PERTINENT (only these ids may appear in affectedTaskIds):',
    taskLines,
    '',
    `Near-term window: ${input.lookaheadDays} days from ${isoDate(BENCH_NOW)}.`,
    'Classify this ONE RFI.',
  ].join('\n');

  return { system, user };
}

const verdictSchema = z.object({
  rfiId: z.string(),
  impact: z.enum(['none', 'watch', 'material']),
  reasons: z.array(z.string().min(1)).max(5).default([]),
  affectedTaskIds: z.array(z.string()).default([]),
  recommendedNextStep: z.string().optional(),
});

export interface WorkerRun {
  ok: boolean;
  structural: 'valid' | 'malformed_json' | 'wrong_rfi_id' | 'unknown_task_id' | 'bad_enum';
  verdict?: WorkerVerdict;
  raw: string;
}

function extractJson(text: string): unknown | null {
  const trimmed = (text || '').trim();
  const attempts = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) attempts.push(fenced[1].trim());
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) attempts.push(trimmed.slice(first, last + 1));
  for (const a of attempts) {
    try { return JSON.parse(a); } catch { /* next */ }
  }
  return null;
}

/** One RFI, one call, one validated verdict. No retries; a failure is a failure. */
export async function analyzeSingleRfi(input: WorkerInput, callModel: CallModel): Promise<WorkerRun> {
  const { system, user } = buildWorkerPrompt(input);
  const raw = await callModel(system, user);

  const parsed = extractJson(raw);
  if (parsed === null) return { ok: false, structural: 'malformed_json', raw };

  const structural = verdictSchema.safeParse(parsed);
  if (!structural.success) return { ok: false, structural: 'malformed_json', raw };

  if (structural.data.rfiId !== input.rfi.id) return { ok: false, structural: 'wrong_rfi_id', raw };

  const validTaskIds = new Set(input.relevantTasks.map((t) => t.id));
  for (const id of structural.data.affectedTaskIds) {
    if (!validTaskIds.has(id)) return { ok: false, structural: 'unknown_task_id', raw };
  }

  return { ok: true, structural: 'valid', verdict: structural.data, raw };
}

/** Deterministic aggregation — no aggregator model. Incompleteness is preserved. */
export function aggregate(runs: Array<{ rfiId: string; run: WorkerRun }>): {
  findings: WorkerVerdict[];
  failedRfiIds: string[];
  materialCount: number;
} {
  const findings: WorkerVerdict[] = [];
  const failedRfiIds: string[] = [];
  for (const { rfiId, run } of runs) {
    if (run.ok && run.verdict) findings.push(run.verdict);
    else failedRfiIds.push(rfiId);
  }
  return { findings, failedRfiIds, materialCount: findings.filter((f) => f.impact === 'material').length };
}

// ── FIXED BENCHMARK DATASET — 9 groups, 20 RFIs, manual ground truth ─────────
// All Icelandic, because that is the real production workload. `relevantTaskIds`
// in the ground truth is the set of tasks whose execution the RFI genuinely
// affects — not merely the tasks that happen to be linked.
const T = (id: string, title: string, status: string, dayOffset: number): BenchTask => ({
  id, title, status, dueDate: BENCH_NOW + dayOffset * DAY_MS,
});
const R = (id: string, rfiNo: string, subject: string, dayOffset: number, question?: string): BenchRfi => ({
  id, rfiNo, subject, question, status: 'under_review',
  responseDue: BENCH_NOW + dayOffset * DAY_MS, createdAt: BENCH_NOW - 5 * DAY_MS,
});
const rc = (rfi: BenchRfi, impact: BenchImpact, relevantTaskIds: string[], rationale: string): BenchRfiCase => ({
  rfi, groundTruth: { impact, relevantTaskIds, rationale },
});

export const BENCH_CASES: BenchCase[] = [
  {
    id: 'G1',
    label: 'material + unrelated none + date distractor',
    tasks: [
      T('t-a1', 'Steypa í kjallara', 'todo', 5),
      T('t-a2', 'Málun innandyra', 'todo', 11),
      T('t-a3', 'Hellulagning gangstéttar', 'todo', 57),
    ],
    links: [{ fromId: 'rfi-a1', toId: 't-a1' }, { fromId: 'rfi-a3', toId: 't-a3' }],
    rfis: [
      rc(R('rfi-a1', 'RFI-101', 'Steypukrafa ósvarað — steypa hefst 24.09', 2, 'Hvaða steypukrafa gildir?'), 'material', ['t-a1'], 'Ósvarað efnisval fyrir steypu sem hefst innan viku.'),
      rc(R('rfi-a2', 'RFI-102', 'Litur á málningu í bílskúr', 20), 'none', [], 'Engin tenging við nálæga vinnu.'),
      rc(R('rfi-a3', 'RFI-103', 'Fyrirspurn um hellulagningu', 30), 'none', [], 'Tengt verk utan 14 daga gluggans.'),
    ],
  },
  {
    id: 'G2',
    label: 'completed-work distractor + watch',
    tasks: [
      T('t-b1', 'Frágangur kjallara (lokið)', 'done', -9),
      T('t-b2', 'Samræming lagna og loftræstingar', 'todo', 9),
    ],
    links: [{ fromId: 'rfi-b1', toId: 't-b1' }, { fromId: 'rfi-b2', toId: 't-b2' }],
    rfis: [
      rc(R('rfi-b1', 'RFI-201', 'Fyrirspurn um frágang gamla hluta', 15), 'none', [], 'Tengt verk er lokið — engin framtíðaráhrif.'),
      rc(R('rfi-b2', 'RFI-202', 'Samræming lagna við loftræstingu — árekstur?', 8), 'watch', ['t-b2'], 'Möguleg samræming en ekkert staðfest blokkun.'),
    ],
  },
  {
    id: 'G3',
    label: 'link distractor + no-linked-task',
    tasks: [
      T('t-c1', 'Uppsetning handriða', 'todo', 7),
      T('t-c2', 'Þakfrágangur', 'todo', 6),
    ],
    links: [{ fromId: 'rfi-c1', toId: 't-c1' }],
    rfis: [
      rc(R('rfi-c1', 'RFI-301', 'Fyrirspurn um lit á handriði', 25), 'none', [], 'Tengt er til en fyrirspurnin er útlitsleg og hefur ekki áhrif á framkvæmd.'),
      rc(R('rfi-c2', 'RFI-302', 'Fyrirspurn um blómabeð við inngang', 22), 'none', [], 'Engin tenging og ekkert ósvarar atriði um nálæga vinnu.'),
    ],
  },
  {
    id: 'G4',
    label: 'multiple tasks — one relevant, several irrelevant',
    tasks: [
      T('t-d1', 'Reisa stálvirki í útvegg', 'todo', 3),
      T('t-d2', 'Málun innandyra', 'todo', 10),
      T('t-d3', 'Garðfrágangur', 'todo', 12),
    ],
    links: [{ fromId: 'rfi-d1', toId: 't-d1' }],
    rfis: [
      rc(R('rfi-d1', 'RFI-401', 'Stálvirki í útvegg — burðarþol ósvarað', 1, 'Hvaða burðarþol gildir?'), 'material', ['t-d1'], 'Ósvarað burðarþol fyrir stálvirki sem hefst eftir 3 daga.'),
    ],
  },
  {
    id: 'G5',
    label: 'material link + watch without link',
    tasks: [
      T('t-e1', 'Vinna í varðveisluhúsi', 'todo', 8),
      T('t-e2', 'Frágangur anddyris', 'todo', 10),
    ],
    links: [{ fromId: 'rfi-e1', toId: 't-e1' }],
    rfis: [
      rc(R('rfi-e1', 'RFI-501', 'Rafmagn inn í varðveisluhús — staðsetning ósvarað', 2), 'material', ['t-e1'], 'Ósvarað staðsetning afhendingar fyrir vinnu í húsinu.'),
      rc(R('rfi-e2', 'RFI-502', 'Loftræsing í anddyri — endanleg hönnun ósvarað', 4), 'watch', ['t-e2'], 'Hönnun ósvarað; möguleg áhrif á frágang anddyris.'),
    ],
  },
  {
    id: 'G6',
    label: 'no open near-term work (pre-filter candidate)',
    tasks: [T('t-f1', 'Girðing (lokið)', 'done', -20)],
    links: [],
    rfis: [
      rc(R('rfi-f1', 'RFI-601', 'Fyrirspurn um girðingu', 20), 'none', [], 'Ekkert opið verk innan gluggans.'),
      rc(R('rfi-f2', 'RFI-602', 'Fyrirspurn um geymsluhillur', 25), 'none', [], 'Ekkert opið verk innan gluggans.'),
    ],
  },
  {
    id: 'G7',
    label: 'unrelated near-term work',
    tasks: [T('t-g1', 'Málun á húsi', 'todo', 11)],
    links: [],
    rfis: [
      rc(R('rfi-g1', 'RFI-701', 'Fyrirspurn um merkingar á bílastæði', 18), 'none', [], 'Ótengt nálægri málunarvinnu.'),
      rc(R('rfi-g2', 'RFI-702', 'Fyrirspurn um hitastig í geymslu', 24), 'none', [], 'Engin tenging við nálæga vinnu.'),
    ],
  },
  {
    id: 'G8',
    label: 'two material + unrelated none',
    tasks: [
      T('t-h1', 'Steypa grunn', 'todo', 4),
      T('t-h2', 'Lagnir í kjallara', 'todo', 6),
      T('t-h3', 'Uppsetning trépalla', 'todo', 12),
    ],
    links: [{ fromId: 'rfi-h1', toId: 't-h1' }, { fromId: 'rfi-h2', toId: 't-h2' }],
    rfis: [
      rc(R('rfi-h1', 'RFI-801', 'Efnismagn í steypu ósvarað', 1), 'material', ['t-h1'], 'Ósvarað magn fyrir steypu eftir 4 daga.'),
      rc(R('rfi-h2', 'RFI-802', 'Niðurfall í kjallara — hæð ósvarað', 2), 'material', ['t-h2'], 'Ósvaraðri hæð fylgir endurvinnsla lagna.'),
      rc(R('rfi-h3', 'RFI-803', 'Fyrirspurn um garðslöngu', 21), 'none', [], 'Ótengt trépöllum.'),
    ],
  },
  {
    id: 'G9',
    label: 'material + none + watch (material choice)',
    tasks: [
      T('t-i1', 'Uppsteypa veggja', 'todo', 2),
      T('t-i2', 'Frágangur lóðar', 'todo', 11),
      T('t-i3', 'Málun utanhúss', 'todo', 62),
    ],
    links: [{ fromId: 'rfi-i1', toId: 't-i1' }, { fromId: 'rfi-i3', toId: 't-i2' }],
    rfis: [
      rc(R('rfi-i1', 'RFI-901', 'Steypumót — hvar á að byrja?', 1), 'material', ['t-i1'], 'Ósvarað upphafsmót fyrir uppsteypu eftir 2 daga.'),
      rc(R('rfi-i2', 'RFI-902', 'Fyrirspurn um beðmottur', 26), 'none', [], 'Engin tenging við nálæga vinnu.'),
      rc(R('rfi-i3', 'RFI-903', 'Efnisval í frágang lóðar', 5), 'watch', ['t-i2'], 'Efnisval ósvarað — getur seinkað en er ekki staðfest blokkun.'),
    ],
  },
];

export const ALL_BENCH_RFIS: Array<{ caseId: string; rfiCase: BenchRfiCase }> = BENCH_CASES.flatMap((c) =>
  c.rfis.map((r) => ({ caseId: c.id, rfiCase: r })),
);
