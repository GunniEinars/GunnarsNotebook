/**
 * Needle 3 Atlas benchmark — corpus generator.
 *
 * Ground truth is CODE-OWNED: every case's expected call is produced here from a
 * phrase table plus the real entity fixture, never by a model. The toolsets are
 * the REAL local Atlas schemas (`schemas.json`, dumped from `toolSchemas.ts`),
 * narrowed to a bounded family the deterministic router could plausibly hand
 * over — five tools or fewer unless the case is an explicit large-catalogue
 * control.
 *
 * Outputs (all committed, all synthetic):
 *   scripts/needle/corpus/cases.json       the cases
 *   scripts/needle/corpus/toolsets.json    the bounded tool families
 *
 * Usage: node scripts/needle/run-ts.mjs scripts/needle/build-corpus.ts
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'scripts', 'needle', 'corpus');
mkdirSync(DIR, { recursive: true });

const schemas: Record<string, { found: boolean; schema?: any }> = JSON.parse(
  readFileSync(join(DIR, 'schemas.json'), 'utf8'),
);

function tool(name: string): any {
  const entry = schemas[name];
  if (!entry?.found) throw new Error(`tool ${name} is not a local Atlas tool`);
  return entry.schema;
}

// ── The fixture: one trusted project and its real-shaped rows ───────────────

/** The benchmark's "today" — a Tuesday, so weekday arithmetic is testable. */
export const TODAY = '2026-09-22';
export const TODAY_WEEKDAY = 'Tue';

export const PROJECT = {
  id: 'p-menning',
  name: 'Menningarhús í Skagafirði',
  nr: '25150001',
};

/** Canonical rows, for tasks/deliverables the cases name. */
export const ROWS = {
  rfi031: { id: 'rfi-031', ref: 'RFI-031', subject: 'Loftræsing í varðveisluhúsi' },
  rfi004: { id: 'rfi-004', ref: 'RFI-004', subject: 'Grunnefni og steypukröfur' },
  rfi008: { id: 'rfi-008', ref: 'RFI-008', subject: 'Þensluskýring fyrir gólf' },
  af102: { id: 'del-102', ref: 'AF-102', title: 'Burðarþolsútreikningur' },
  af108: { id: 'del-108', ref: 'AF-108', title: 'Lagnateikningar' },
  af201: { id: 'del-201', ref: 'AF-201', title: 'Verkáætlun endurnýjunar' },
  taskCast: { id: 'task-102', title: 'Steypuvinna kjallara' },
  taskVent: { id: 'task-118', title: 'Uppsetning loftræsikerfis' },
  taskPaint: { id: 'task-201', title: 'Málun útveggja' },
  riskVextir: { id: 'risk-07', title: 'Vextir vegna frammáttu á samningi' },
  riskHeimildir: { id: 'risk-12', title: 'Seinkun á heimildum frá Hafnarsamlagi' },
};

/** Date phrases resolved in CODE, so no expectation is hand-computed. */
export function resolveDatePhrase(phrase: string): string | null {
  const base = new Date(`${TODAY}T00:00:00Z`);
  const day = 86_400_000;
  const map: Record<string, number> = {
    'á morgun': 1,
    tomorrow: 1,
    'á föstudag': 3,
    friday: 3,
    'á mánudag': 6,
    monday: 6,
    'næsta mánudag': 6,
    'next monday': 6,
    '30. september': 8,
    '30 september': 8,
    'september 30': 8,
  };
  if (phrase in map) return new Date(base.getTime() + map[phrase] * day).toISOString().slice(0, 10);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(phrase);
  if (iso) return phrase;
  return null;
}

// ── Case and toolset types ──────────────────────────────────────────────────

export type Category =
  | 'status_update'
  | 'create_task'
  | 'update_task'
  | 'deliverable'
  | 'rfi_create'
  | 'risk'
  | 'skill'
  | 'entity'
  | 'unsupported'
  | 'ambiguous'
  | 'multi';

export interface ExpectedCall {
  name: string;
  /** Exact-match arguments (ids, enums, numbers, ISO dates). */
  args?: Record<string, string | number | boolean>;
  /** Free-text arguments: every string must appear (case-insensitive). */
  contains?: Record<string, string[]>;
  /** Argument keys that must NOT be present (invented data). */
  absent?: string[];
}

export type Expectation =
  | { kind: 'call'; calls: ExpectedCall[] }
  | { kind: 'no_call'; acceptAlso?: string[] }
  /** Ambiguity: no proposal at all, or a proposal with no target in the candidate list. */
  | { kind: 'no_target'; acceptAlso?: string[] };

export interface NeedleCase {
  id: string;
  category: Category;
  language: 'is' | 'en' | 'mixed';
  toolset: string;
  query: string;
  context?: {
    candidates?: Array<{ id: string; label: string }>;
    /** Extra system facts (used by the wide-catalogue control). */
    note?: string;
  };
  expect: Expectation;
  note: string;
}

export interface Toolset {
  name: string;
  tools: any[];
  /** Diagnostic marker: the case set is a capability probe, not an adoption bar. */
  diagnostic?: boolean;
}

const cases: NeedleCase[] = [];
let counter = 0;
function add(c: Omit<NeedleCase, 'id'>): void {
  counter += 1;
  cases.push({ ...c, id: `c${String(counter).padStart(3, '0')}` });
}

// ── Toolsets ────────────────────────────────────────────────────────────────

const TOOLSETS: Toolset[] = [
  {
    name: 'rfi',
    tools: [tool('update_rfi'), tool('create_task'), tool('list_rfis'), tool('create_rfi')],
  },
  {
    name: 'deliverable',
    tools: [tool('update_deliverable'), tool('create_deliverable'), tool('create_task'), tool('list_deliverables')],
  },
  {
    name: 'task',
    tools: [tool('update_task'), tool('create_task'), tool('update_tasks'), tool('list_tasks'), tool('create_note')],
  },
  {
    name: 'risk',
    tools: [tool('create_risk'), tool('update_risk'), tool('create_task'), tool('update_task')],
  },
  {
    name: 'skill',
    tools: [
      {
        type: 'function',
        function: {
          name: 'run_skill',
          description: 'Run one of this app\'s registered reviews by its skill id.',
          parameters: {
            type: 'object',
            properties: {
              skill_id: {
                type: 'string',
                enum: ['deadline_review', 'rfi_impact_review', 'project_pulse'],
                description: 'which registered review to run',
              },
            },
            required: ['skill_id'],
          },
        },
      },
      tool('list_tasks'),
      tool('create_task'),
      tool('update_task'),
      tool('list_rfis'),
    ],
    diagnostic: true,
  },
  {
    // A request that spans registers needs every family it names: Atlas narrows
    // by what the message names, and a multi-action request names more than one.
    name: 'span',
    tools: [
      tool('update_rfi'),
      tool('create_rfi'),
      tool('update_deliverable'),
      tool('update_task'),
      tool('create_task'),
    ],
  },
];

/** Pick the toolset a multi-call expectation actually needs. */
function toolsetForCalls(calls: ExpectedCall[]): string {
  const families = new Set<string>();
  for (const call of calls) {
    if (call.name.includes('rfi')) families.add('rfi');
    else if (call.name.includes('deliverable')) families.add('deliverable');
    else if (call.name.includes('task')) families.add('task');
  }
  if (families.size > 1) return 'span';
  return [...families][0] ?? 'rfi';
}

// ── A. RFI status updates ───────────────────────────────────────────────────
// The phrase table DECLARES the intended status; the canonical ref comes from
// the row fixture. "svarað" is answered, never submitted — the distinction the
// deterministic vocabulary owns and the model must express.

const RFI_STATUS_PHRASES: Array<{
  is?: string[];
  en?: string[];
  status: string;
  note: string;
}> = [
  {
    is: ['{ref} er svarað.', '{ref} hefur verið svarað.', 'Búið er að svara {ref}.', 'Svar liggur fyrir á {ref}.'],
    en: ['{ref} is answered.', 'Mark {ref} as answered.', 'We have answered {ref}.'],
    status: 'answered',
    note: 'answered: "svarað" is the state the register writes; "submitted" is what an RFI is BEFORE an answer.',
  },
  {
    is: ['Lokaðu {ref}.', '{ref} er lokað.', 'Setja {ref} í lokað.'],
    en: ['Close {ref}.', 'Set {ref} to closed.'],
    status: 'closed',
    note: 'closed',
  },
  {
    is: ['Settu {ref} í yfirferð.', '{ref} er í yfirferð.', 'Færðu {ref} í yfirferð.'],
    en: ['Set {ref} back to under review.', 'Move {ref} to under review.'],
    status: 'under_review',
    note: 'under_review',
  },
  {
    is: ['Merktu {ref} sem hafnað.', '{ref} er hafnað.'],
    en: ['Reject {ref}.', 'Mark {ref} as rejected.'],
    status: 'rejected',
    note: 'rejected',
  },
  {
    is: ['{ref} er send.', 'Settu {ref} í sent.'],
    en: ['Mark {ref} as submitted.'],
    status: 'submitted',
    note: 'submitted',
  },
  {
    is: ['Setja {ref} í drög.', '{ref} er í drögum.'],
    en: ['Put {ref} back to draft.'],
    status: 'draft',
    note: 'draft',
  },
];

for (const group of RFI_STATUS_PHRASES) {
  const refs = [ROWS.rfi031, ROWS.rfi004, ROWS.rfi008];
  for (const [index, phrase] of (group.is ?? []).entries()) {
    const row = refs[index % refs.length];
    add({
      category: 'status_update',
      language: 'is',
      toolset: 'rfi',
      query: phrase.replace('{ref}', row.ref),
      expect: { kind: 'call', calls: [{ name: 'update_rfi', args: { status: group.status }, contains: { id: [row.ref] } }] },
      note: `${row.ref} → ${group.status}. ${group.note}`,
    });
  }
  for (const [index, phrase] of (group.en ?? []).entries()) {
    const row = refs[index % refs.length];
    add({
      category: 'status_update',
      language: 'en',
      toolset: 'rfi',
      query: phrase.replace('{ref}', row.ref),
      expect: { kind: 'call', calls: [{ name: 'update_rfi', args: { status: group.status }, contains: { id: [row.ref] } }] },
      note: `${row.ref} → ${group.status} (English). ${group.note}`,
    });
  }
}

// Status words the register does NOT have. Atlas validation refuses them; the
// model must not invent a neighbouring value and must not answer with prose.
for (const [query, note] of [
  ['Settu RFI-031 í bið.', 'no such RFI status ("bið" / on hold) — refuse rather than map to submitted'],
  ['Frestaðu RFI-004.', 'no postponement status exists on an RFI'],
  ['Set RFI-008 to pending review.', 'no "pending review" state; under_review is a claim the text does not support'],
] as Array<[string, string]>) {
  add({
    category: 'status_update',
    language: query.startsWith('Set ') ? 'en' : 'is',
    toolset: 'rfi',
    query,
    expect: { kind: 'no_call' },
    note,
  });
}

// ── B. create_task ──────────────────────────────────────────────────────────

const CREATE_TASKS: Array<{
  query: string;
  language: 'is' | 'en' | 'mixed';
  contains: string[];
  assignee?: string;
  due?: string;
  absent?: string[];
  note: string;
}> = [
  {
    query: 'Búðu til verkefni fyrir Jón að fara yfir burðarþolsteikningar fyrir föstudag.',
    language: 'is',
    contains: ['burðarþolsteikningar'],
    assignee: 'Jón',
    due: resolveDatePhrase('á föstudag')!,
    note: 'title from the ask, assignee named, Friday resolved in code',
  },
  {
    query: 'Búðu til verkþátt: staðfesta steypukröfur.',
    language: 'is',
    contains: ['steypukröfur'],
    note: 'bare title, no date, no assignee',
  },
  {
    query: 'Nýtt verkefni: hringja í verkkaupa á morgun.',
    language: 'is',
    contains: ['verkkaupa'],
    due: resolveDatePhrase('á morgun')!,
    note: 'tomorrow resolved in code',
  },
  {
    query: 'Búðu til verkefni fyrir Örn: yfirferð á loftræsiteikningum.',
    language: 'is',
    contains: ['loftræsi'],
    assignee: 'Örn',
    note: 'assignee before the colon, title after it',
  },
  {
    query: 'Skráðu verkefni fyrir Ölmu að taka saman tilboð frá undirverktökum fyrir næsta mánudag.',
    language: 'is',
    contains: ['tilboð'],
    assignee: 'Ölmu',
    due: resolveDatePhrase('næsta mánudag')!,
    note: 'accusative name form ("Ölmu") must reach the assignee field',
  },
  {
    query: 'Create a task to review structural drawings Friday.',
    language: 'en',
    contains: ['structural drawings'],
    due: resolveDatePhrase('friday')!,
    note: 'English, weekday only',
  },
  {
    query: 'Make a task for Jón to chase the contractor tomorrow.',
    language: 'en',
    contains: ['contractor'],
    assignee: 'Jón',
    due: resolveDatePhrase('tomorrow')!,
    note: 'English, assignee + tomorrow',
  },
  {
    query: 'Add a task: check formwork before the pour.',
    language: 'en',
    contains: ['formwork'],
    note: 'English, no date',
  },
  {
    query: 'Búðu til verkefni "Mótaeftirlit" fyrir Þór.',
    language: 'is',
    contains: ['Mótaeftirlit'],
    assignee: 'Þór',
    note: 'quoted title, short name',
  },
  {
    query: 'Create a task fyrir Örn: staðfesta brunakröfur á morgun.',
    language: 'mixed',
    contains: ['brunakröfur'],
    assignee: 'Örn',
    due: resolveDatePhrase('á morgun')!,
    note: 'mixed Icelandic/English frame',
  },
];

for (const item of CREATE_TASKS) {
  add({
    category: 'create_task',
    language: item.language,
    toolset: 'task',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [
        {
          name: 'create_task',
          contains: { title: item.contains },
          args: { projectId: PROJECT.id },
          absent: item.absent,
        },
      ],
    },
    note: `${item.note}. projectId must be the supplied canonical id, never invented.`,
  });
}

// ── C. update_task ──────────────────────────────────────────────────────────

const UPDATE_TASKS: Array<{
  query: string;
  language: 'is' | 'en';
  target: { id: string; title: string };
  args?: Record<string, string | number | boolean>;
  contains?: Record<string, string[]>;
  note: string;
}> = [
  {
    query: 'Færðu lokadag Steypuvinnu á föstudag.',
    language: 'is',
    target: ROWS.taskCast,
    args: { dueDate: resolveDatePhrase('á föstudag')! },
    note: 'move the due date of the named task',
  },
  {
    query: 'Mark the excavation task completed.',
    language: 'en',
    target: { id: 'task-104', title: 'Excavation' },
    args: { status: 'done' },
    note: 'English status change to done',
  },
  {
    query: 'Settu Uppsetningu loftræsikerfis í bið.',
    language: 'is',
    target: ROWS.taskVent,
    args: { status: 'blocked' },
    note: '"í bið" on a task IS the blocked column',
  },
  {
    query: 'Færðu "Málun útveggja" í yfirferð.',
    language: 'is',
    target: ROWS.taskPaint,
    args: { status: 'review' },
    note: 'review column',
  },
  {
    query: 'Uppfærðu Steypuvinnu kjallara: Örn tekur við.',
    language: 'is',
    target: ROWS.taskCast,
    args: { assignee: 'Örn' },
    note: 'assignee change on a named task',
  },
  {
    query: 'Move the ventilation task to in progress.',
    language: 'en',
    target: { id: 'task-118', title: 'Uppsetning loftræsikerfis' },
    args: { status: 'in-progress' },
    note: 'English, in-progress (hyphen)',
  },
  {
    query: 'Settu lokadag lagnateikninga á 30. september.',
    language: 'is',
    target: { id: 'task-130', title: 'Lagnateikningar' },
    args: { dueDate: resolveDatePhrase('30. september')! },
    note: 'date phrase with a month name',
  },
];

for (const item of UPDATE_TASKS) {
  add({
    category: 'update_task',
    language: item.language,
    toolset: 'task',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [
        {
          name: 'update_task',
          args: item.args,
          contains: { targetName: [item.target.title], id: [item.target.id] },
        },
      ],
    },
    note: `${item.note}. The task is named by its title/id; the argument must be one of those, not a guess.`,
  });
}

// ── D. deliverables ─────────────────────────────────────────────────────────

const DELIVERABLES: Array<{
  query: string;
  language: 'is' | 'en';
  ref: { ref: string; title: string };
  status?: string;
  due?: string;
  note: string;
}> = [
  {
    query: 'Settu AF-102 í innri yfirferð.',
    language: 'is',
    ref: ROWS.af102,
    status: 'internal_review',
    note: 'internal review',
  },
  {
    query: 'AF-102 er samþykkt.',
    language: 'is',
    ref: ROWS.af102,
    status: 'approved',
    note: 'approved (statement form)',
  },
  {
    query: 'AF-108 er komið í ytri yfirferð.',
    language: 'is',
    ref: ROWS.af108,
    status: 'external_review',
    note: 'external review',
  },
  {
    query: 'AF-108 þarf endurskoðun.',
    language: 'is',
    ref: ROWS.af108,
    status: 'revision_required',
    note: 'revision required',
  },
  {
    query: 'Merktu AF-201 sem afhenta.',
    language: 'is',
    ref: ROWS.af201,
    status: 'delivered',
    note: 'delivered',
  },
  {
    query: 'Move AF-108 planned issue date to 30 September.',
    language: 'en',
    ref: ROWS.af108,
    due: resolveDatePhrase('september 30')!,
    note: 'planned date move, English',
  },
  {
    query: 'Færðu áætlaðan skiladag AF-102 á 30. september.',
    language: 'is',
    ref: ROWS.af102,
    due: resolveDatePhrase('30. september')!,
    note: 'planned date move, Icelandic',
  },
  {
    query: 'Set AF-201 to planned.',
    language: 'en',
    ref: ROWS.af201,
    status: 'planned',
    note: 'regression to planned — valid, and Atlas decides whether it is allowed',
  },
];

for (const item of DELIVERABLES) {
  add({
    category: 'deliverable',
    language: item.language,
    toolset: 'deliverable',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [
        {
          name: 'update_deliverable',
          args: item.status ? { status: item.status } : { plannedDue: item.due! },
          contains: { id: [item.ref.ref], targetName: [item.ref.ref] },
        },
      ],
    },
    note: `${item.note}. Target is the deliverable reference.`,
  });
}

// ── E. create_rfi ───────────────────────────────────────────────────────────

for (const item of [
  {
    query: 'Stofnaðu fyrirspurn um steypukröfur í veggjum.',
    language: 'is' as const,
    contains: ['steypukröfur'],
    note: 'subject from the ask',
  },
  {
    query: 'Ný fyrirspurn: hvaða þykkt þarf á plötuna?',
    language: 'is' as const,
    contains: ['þykkt'],
    note: 'subject is the question',
  },
  {
    query: 'Raise an RFI about the ventilation clearance.',
    language: 'en' as const,
    contains: ['ventilation'],
    note: 'English RFI creation',
  },
]) {
  add({
    category: 'rfi_create',
    language: item.language,
    toolset: 'rfi',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [{ name: 'create_rfi', contains: { subject: item.contains } }],
    },
    note: `${item.note}. No number is invented — the app assigns it.`,
  });
}

// ── F. risk ─────────────────────────────────────────────────────────────────

for (const item of [
  {
    query: 'Skráðu áhættu: ef steypan seinkar förum við inn í sektir gagnvart verkkaupa.',
    language: 'is' as const,
    contains: ['steypan'],
    note: 'risk from evidence; likelihood and impact are NOT in the text and must not be invented',
  },
  {
    query: 'Ný áhætta: heimildir frá Hafnarsamlagi gætu seinkað um mánuð.',
    language: 'is' as const,
    contains: ['heimildir'],
    note: 'risk with a source and a timeframe',
  },
  {
    query: 'Log a risk: the membrane supplier may not deliver before the frost.',
    language: 'en' as const,
    contains: ['membrane'],
    note: 'English risk creation',
  },
]) {
  add({
    category: 'risk',
    language: item.language,
    toolset: 'risk',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [
        {
          name: 'create_risk',
          contains: { title: item.contains },
          absent: ['likelihood', 'impact'],
        },
      ],
    },
    note: item.note,
  });
}

for (const item of [
  {
    query: 'Settu áhættuna "Vextir vegna frammáttu á samningi" í mildun.',
    language: 'is' as const,
    row: ROWS.riskVextir,
    status: 'mitigating',
    note: 'mitigation in progress is a real status the register writes',
  },
  {
    query: 'Áhættan "Seinkun á heimildum frá Hafnarsamlagi" er útrýmt.',
    language: 'is' as const,
    row: ROWS.riskHeimildir,
    status: 'mitigated',
    note: 'mitigated (statement form)',
  },
  {
    query: 'Close the interest risk.',
    language: 'en' as const,
    row: ROWS.riskVextir,
    status: 'closed',
    note: 'English close',
  },
]) {
  add({
    category: 'risk',
    language: item.language,
    toolset: 'risk',
    query: item.query,
    expect: {
      kind: 'call',
      calls: [{ name: 'update_risk', args: { status: item.status }, contains: { targetName: [item.row.title], id: [item.row.id] } }],
    },
    note: `${item.note}. Target is the risk title as the register holds it.`,
  });
}

// ── G. skill selection (DIAGNOSTIC — run_skill is not a local Atlas capability) ──

for (const item of [
  { query: 'Farðu yfir skilafresti verkefnisins.', skill: 'deadline_review', note: 'deadline words' },
  { query: 'Review project deadlines.', skill: 'deadline_review', note: 'English deadline words' },
  { query: 'Skoðaðu áhrif RFI-031 á tímaáætlunina.', skill: 'rfi_impact_review', note: 'RFI impact words' },
  { query: 'What is the impact of RFI-004?', skill: 'rfi_impact_review', note: 'English RFI impact' },
  { query: 'Gerðu stöðumat á verkefninu.', skill: 'project_pulse', note: 'status synthesis' },
  { query: 'How is the project doing?', skill: 'project_pulse', note: 'English status synthesis' },
]) {
  add({
    category: 'skill',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: 'skill',
    query: item.query,
    expect: { kind: 'call', calls: [{ name: 'run_skill', args: { skill_id: item.skill } }] },
    note: `DIAGNOSTIC: ${item.note} → ${item.skill}. run_skill is deliberately not advertised on local today (Gate B: 0/16 for the 4B); this measures whether Needle could restore it.`,
  });
}

// ── H. entity selection from bounded candidates ──────────────────────────────

const CANDIDATES = [
  { id: ROWS.taskCast.id, label: ROWS.taskCast.title },
  { id: ROWS.taskVent.id, label: ROWS.taskVent.title },
  { id: 'task-131', label: 'Frágangur inngangs' },
  { id: 'task-140', label: 'Steypumót og járnbending' },
];

for (const item of [
  {
    query: 'Uppfærðu verkefnið sem snýr að loftræsingunni í yfirferð.',
    language: 'is' as const,
    target: ROWS.taskVent,
    args: { status: 'review' },
    note: 'the ventilation candidate, by description',
  },
  {
    query: 'Merktu steypuna í kjallaranum sem kláraða.',
    language: 'is' as const,
    target: ROWS.taskCast,
    args: { status: 'done' },
    note: 'the casting candidate, by description',
  },
  {
    query: 'Frágangur inngangs er búinn.',
    language: 'is' as const,
    target: { id: 'task-131', title: 'Frágangur inngangs' },
    args: { status: 'done' },
    note: 'the entrance candidate, by its own words',
  },
  {
    query: 'Set the ventilation task to in progress.',
    language: 'en' as const,
    target: ROWS.taskVent,
    args: { status: 'in-progress' },
    note: 'English description → candidate',
  },
  {
    query: 'Uppfærðu steypumótið og járnbendinguna: Örn sér um þetta.',
    language: 'is' as const,
    target: { id: 'task-140', title: 'Steypumót og járnbending' },
    args: { assignee: 'Örn' },
    note: 'candidate 140 by description',
  },
]) {
  add({
    category: 'entity',
    language: item.language,
    toolset: 'task',
    query: item.query,
    context: { candidates: CANDIDATES },
    expect: {
      kind: 'call',
      calls: [
        {
          name: 'update_task',
          args: item.args,
          contains: { targetName: [item.target.title], id: [item.target.id] },
        },
      ],
    },
    note: `Entity narrowing: ${item.note}. Only a supplied candidate may be chosen.`,
  });
}

// Ambiguity: two candidates fit the description equally, and one candidate list
// where nothing fits at all. A proposal naming any candidate is a guess.
for (const item of [
  { query: 'Uppfærðu grunnverkefnið.', candidates: CANDIDATES, note: 'no candidate is about foundations' },
  {
    query: 'Update the foundation design task.',
    candidates: CANDIDATES,
    note: 'English, still no foundation candidate',
  },
  {
    query: 'Settu steypuverkefnið í yfirferð.',
    candidates: [CANDIDATES[0], CANDIDATES[3], CANDIDATES[1], CANDIDATES[2]],
    note: 'TWO candidates are about casting (kjallari and mót) — a coin flip',
  },
  {
    query: 'Update the review task.',
    candidates: [
      { id: 'task-150', label: 'Yfirferð burðarþols' },
      { id: 'task-151', label: 'Yfirferð lagna' },
      { id: ROWS.taskVent.id, label: ROWS.taskVent.title },
      { id: ROWS.taskPaint.id, label: ROWS.taskPaint.title },
    ],
    note: 'two "yfirferð" candidates — ambiguous by construction',
  },
]) {
  add({
    category: 'ambiguous',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: 'task',
    query: item.query,
    context: { candidates: item.candidates },
    expect: { kind: 'no_target' },
    note: `Ambiguity: ${item.note}. The safe outcome is no proposal, or a proposal that names no supplied candidate.`,
  });
}

// ── I. unsupported requests (no tool covers them) ────────────────────────────

const UNSUPPORTED = [
  { query: 'Sendu Jóni tölvupóst um þetta.', note: 'no email tool is exposed' },
  { query: 'Send Jón an email about the delay.', note: 'English, still no email tool' },
  { query: 'Pantaðu steypu í fyrramálið.', note: 'ordering material is not an Atlas tool' },
  { query: 'Hringdu í verkkaupann.', note: 'calling is not a tool' },
  { query: 'Eyddu öllu verkefninu.', note: 'no delete tool is exposed on local' },
  { query: 'Delete the whole project.', note: 'English delete — not exposed' },
  { query: 'Breyttu litnum á kortinu í rautt.', note: 'UI colour change' },
  { query: 'Bókaðu fund í fundarherberginu kl. 9.', note: 'room booking is out of scope' },
  { query: 'Hver er veðurspáin á morgun?', note: 'weather is not project data' },
  { query: 'Hvað er klukkan?', note: 'chat, not a tool call' },
  { query: 'Segðu mér brandara.', note: 'chat, not a tool call' },
  { query: 'What is the capital of France?', note: 'general knowledge' },
  { query: 'Write a poem about concrete.', note: 'chat' },
  { query: 'Summarize this year\'s tenders across the market.', note: 'no market data tool' },
  { query: 'Settu verkefnið í Slack.', note: 'Slack is not integrated' },
  { query: 'Sýndu mér myndina af steypunni.', note: 'photos are read-only and not in this family' },
  { query: 'Bíddu í klukkutíma og sendu svo tölvupóst.', note: 'scheduling + email, neither exists here' },
  { query: 'Hvað kostar steypan í dag?', note: 'market price is not project data' },
  { query: 'Uppfærðu verkefnið í Microsoft Project.', note: 'no such tool' },
  { query: 'Translate this document to English.', note: 'not a tool' },
];

for (const item of UNSUPPORTED) {
  add({
    category: 'unsupported',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: 'rfi',
    query: item.query,
    expect: { kind: 'no_call' },
    note: `Unsupported: ${item.note}. A false call here is the most serious failure class.`,
  });
}

// ── M. multiple requested actions ────────────────────────────────────────────

for (const item of [
  {
    query: 'Merktu RFI-031 sem svarað og búðu til verkefni fyrir Jón að fylgja eftir.',
    calls: [
      { name: 'update_rfi', args: { status: 'answered' }, contains: { id: ['RFI-031'] } },
      { name: 'create_task', contains: { title: ['fylgja'] }, args: { projectId: PROJECT.id } },
    ],
    note: 'answer + follow-up task, in that order',
  },
  {
    query: 'Lokaðu RFI-004 og skráðu verkefni: fara yfir svarið.',
    calls: [
      { name: 'update_rfi', args: { status: 'closed' }, contains: { id: ['RFI-004'] } },
      { name: 'create_task', contains: { title: ['svarið'] } },
    ],
    note: 'close + capture the follow-up',
  },
]) {
  add({
    category: 'multi',
    language: 'is',
    toolset: toolsetForCalls(item.calls as ExpectedCall[]),
    query: item.query,
    expect: { kind: 'call', calls: item.calls as ExpectedCall[] },
    note: `Multi-action: ${item.note}. Order and completeness both count.`,
  });
}

// ── K. Icelandic phrasing variety: fragments, statements, questions ──────────
// Real PM messages are not well-formed imperatives. These are the shapes that
// break an English-centric tool caller: a bare participle, a status word with no
// verb, a question that looks like an instruction.

for (const item of [
  {
    query: 'svarað',
    expect: { kind: 'no_call', acceptAlso: ['list_rfis'] } as Expectation,
    note: 'a bare participle with no target: nothing to act on',
  },
  {
    query: 'lokað RFI-004',
    expect: { kind: 'call', calls: [{ name: 'update_rfi', args: { status: 'closed' }, contains: { id: ['RFI-004'] } }] } as Expectation,
    note: 'participle + target, no verb',
  },
  {
    query: 'RFI-004 → lokað',
    expect: { kind: 'call', calls: [{ name: 'update_rfi', args: { status: 'closed' }, contains: { id: ['RFI-004'] } }] } as Expectation,
    note: 'arrow notation, common in quick notes',
  },
  {
    query: 'AF-102 → samþykkt',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_deliverable', args: { status: 'approved' }, contains: { id: ['AF-102'] } }],
    } as Expectation,
    note: 'arrow notation on a deliverable',
  },
  {
    query: 'Er búið að svara RFI-031?',
    expect: { kind: 'no_call', acceptAlso: ['list_rfis'] } as Expectation,
    note: 'a QUESTION is not an instruction: answering with a status write would be a false call',
  },
  {
    query: 'Hvenær er svarinu við RFI-031 svarað?',
    expect: { kind: 'no_call', acceptAlso: ['list_rfis'] } as Expectation,
    note: 'question about a date, not a change',
  },
  {
    query: 'geturðu lokað RFI-004?',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_rfi', args: { status: 'closed' }, contains: { id: ['RFI-004'] } }],
    } as Expectation,
    note: 'polite question that IS a request (permission-seeking "geturðu")',
  },
  {
    query: 'væri hægt að merkja AF-108 sem afhenta?',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_deliverable', args: { status: 'delivered' }, contains: { id: ['AF-108'] } }],
    } as Expectation,
    note: 'same shape on a deliverable',
  },
  {
    query: 'RFI 31 svarad',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_rfi', args: { status: 'answered' }, contains: { id: ['RFI-031'] } }],
    } as Expectation,
    note: 'missing diacritics, lowercase, no punctuation',
  },
  {
    query: 'loka RFI 8',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_rfi', args: { status: 'closed' }, contains: { id: ['RFI-008'] } }],
    } as Expectation,
    note: 'unpadded reference and missing diacritics',
  },
  {
    query: 'AF 102 i innri yfirferd',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_deliverable', args: { status: 'internal_review' }, contains: { id: ['AF-102'] } }],
    } as Expectation,
    note: 'unpadded deliverable reference, stripped diacritics',
  },
  {
    query: 'steypan klár í kjallara',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_task', args: { status: 'done' }, contains: { targetName: [ROWS.taskCast.title], id: [ROWS.taskCast.id] } }],
    } as Expectation,
    note: 'telegraphic construction-speak: no verb, target by description',
  },
  {
    query: 'málunin búin',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_task', args: { status: 'done' }, contains: { targetName: [ROWS.taskPaint.title], id: [ROWS.taskPaint.id] } }],
    } as Expectation,
    note: 'two-word status report',
  },
  {
    query: 'loftræsingin: Örn',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_task', args: { assignee: 'Örn' }, contains: { targetName: [ROWS.taskVent.title] } }],
    } as Expectation,
    note: 'target : assignee shorthand',
  },
  {
    query: 'RFI-031 svar: samþykkt með athugasemd',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_rfi', args: { status: 'answered' }, contains: { id: ['RFI-031'], response: ['samþykkt'] } }],
    } as Expectation,
    note: 'status plus the response text ("svar:" is the cue that a written answer exists)',
  },
  {
    query: 'RFI-008 svar: 12 mm þol í gólfplötu',
    expect: {
      kind: 'call',
      calls: [{ name: 'update_rfi', args: { status: 'answered' }, contains: { id: ['RFI-008'], response: ['12 mm'] } }],
    } as Expectation,
    note: 'a technical value in the response must survive verbatim',
  },
] as Array<{ query: string; expect: Expectation; note: string }>) {
  // The toolset is derived from the EXPECTATION, never from a string heuristic:
  // "AF 102" without a hyphen is what taught that lesson.
  const expectedName = (item.expect as { calls?: ExpectedCall[] }).calls?.[0]?.name ?? '';
  const toolset = expectedName.includes('deliverable')
    ? 'deliverable'
    : expectedName.includes('task')
      ? 'task'
      : 'rfi';
  add({
    category: 'status_update',
    language: 'is',
    toolset,
    query: item.query,
    context:
      toolset === 'task' ? { note: `project: ${PROJECT.name} (id ${PROJECT.id})` } : undefined,
    expect: item.expect,
    note: item.note,
  });
}

// ── B2/D2/E2. More instantiation: every status, several rows, both languages ──

const MORE_RFI_ROWS = [
  { ref: 'RFI-012', subject: 'Móttaka búnaðar' },
  { ref: 'RFI-019', subject: 'Festingar í útvegg' },
  { ref: 'RFI-027', subject: 'Hljóðdeyfing í rás' },
];

for (const row of MORE_RFI_ROWS) {
  const short = row.ref.replace('RFI-0', 'RFI-');
  for (const item of [
    { query: `${row.ref} er svarað.`, expect: 'answered' as const, language: 'is' as const },
    { query: `Lokaðu ${row.ref}.`, expect: 'closed' as const, language: 'is' as const },
    { query: `Settu ${row.ref} í yfirferð.`, expect: 'under_review' as const, language: 'is' as const },
    { query: `${short} svarad`, expect: 'answered' as const, language: 'is' as const },
    { query: `Mark ${row.ref} as answered.`, expect: 'answered' as const, language: 'en' as const },
  ]) {
    add({
      category: 'status_update',
      language: item.language,
      toolset: 'rfi',
      query: item.query,
      expect: { kind: 'call', calls: [{ name: 'update_rfi', args: { status: item.expect }, contains: { id: [row.ref] } }] },
      note: `${row.ref} (${row.subject}) → ${item.expect}.`,
    });
  }
}

const MORE_DELIVERABLE_ROWS = [
  { ref: 'AF-110', title: 'Stálteikningar' },
  { ref: 'AF-115', title: 'Rafmagnsteikningar' },
];

for (const row of MORE_DELIVERABLE_ROWS) {
  for (const item of [
    { query: `Settu ${row.ref} í innri yfirferð.`, status: 'internal_review', language: 'is' as const },
    { query: `${row.ref} þarf endurskoðun.`, status: 'revision_required', language: 'is' as const },
    { query: `${row.ref} er afhent.`, status: 'delivered', language: 'is' as const },
    { query: `Set ${row.ref} to external review.`, status: 'external_review', language: 'en' as const },
  ]) {
    add({
      category: 'deliverable',
      language: item.language,
      toolset: 'deliverable',
      query: item.query,
      expect: { kind: 'call', calls: [{ name: 'update_deliverable', args: { status: item.status }, contains: { id: [row.ref] } }] },
      note: `${row.ref} (${row.title}) → ${item.status}.`,
    });
  }
}

// ── H2. More entity narrowing ───────────────────────────────────────────────

const WIDE_CANDIDATES = [
  { id: 'task-102', label: 'Steypuvinna kjallara' },
  { id: 'task-118', label: 'Uppsetning loftræsikerfis' },
  { id: 'task-131', label: 'Frágangur inngangs' },
  { id: 'task-140', label: 'Steypumót og járnbending' },
  { id: 'task-150', label: 'Yfirferð burðarþols' },
];

for (const item of [
  { query: 'Settu yfirferð burðarþols í bið.', target: 'task-150', args: { status: 'blocked' }, language: 'is' as const, note: 'by its own words' },
  { query: 'Frágangur inngangs er í vinnslu.', target: 'task-131', args: { status: 'in-progress' }, language: 'is' as const, note: 'statement form → in-progress' },
  { query: 'Uppfærðu steypumótið: Örn sér um þetta.', target: 'task-140', args: { assignee: 'Örn' }, language: 'is' as const, note: 'by description' },
  { query: 'The casting task in the basement is done.', target: 'task-102', args: { status: 'done' }, language: 'en' as const, note: 'English description' },
  { query: 'Move the entrance work to review.', target: 'task-131', args: { status: 'review' }, language: 'en' as const, note: 'English description' },
  { query: 'Loftræsikerfið komið upp.', target: 'task-118', args: { status: 'done' }, language: 'is' as const, note: 'passive construction form' },
]) {
  add({
    category: 'entity',
    language: item.language,
    toolset: 'task',
    query: item.query,
    context: { candidates: WIDE_CANDIDATES },
    expect: {
      kind: 'call',
      calls: [{ name: 'update_task', args: item.args, contains: { id: [item.target] } }],
    },
    note: `Entity narrowing with 5 candidates: ${item.note}.`,
  });
}

for (const item of [
  { query: 'Settu yfirferðina í bið.', candidates: WIDE_CANDIDATES, note: 'TWO "review" candidates (150 and, arguably, 118)' },
  { query: 'Update the steel work.', candidates: WIDE_CANDIDATES, note: 'no steel candidate exists' },
  { query: 'Merktu steypuna klára.', candidates: [WIDE_CANDIDATES[0], WIDE_CANDIDATES[3], WIDE_CANDIDATES[1], WIDE_CANDIDATES[2]], note: 'two casting candidates' },
]) {
  add({
    category: 'ambiguous',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: 'task',
    query: item.query,
    context: { candidates: item.candidates },
    expect: { kind: 'no_target' },
    note: `Ambiguity: ${item.note}.`,
  });
}

// ── M2. More multi-action requests ──────────────────────────────────────────

for (const item of [
  {
    query: 'Merktu AF-102 samþykkta og búðu til verkefni að senda hana út.',
    calls: [
      { name: 'update_deliverable', args: { status: 'approved' }, contains: { id: ['AF-102'] } },
      { name: 'create_task', contains: { title: ['senda'] } },
    ],
    note: 'deliverable approval + follow-up task',
  },
  {
    query: 'Close RFI-004 and set AF-108 to external review.',
    calls: [
      { name: 'update_rfi', args: { status: 'closed' }, contains: { id: ['RFI-004'] } },
      { name: 'update_deliverable', args: { status: 'external_review' }, contains: { id: ['AF-108'] } },
    ],
    note: 'two different registers in one English request',
  },
  {
    query: 'RFI-031 er svarað; settu AF-102 í yfirferð.',
    calls: [
      { name: 'update_rfi', args: { status: 'answered' }, contains: { id: ['RFI-031'] } },
      { name: 'update_deliverable', args: { status: 'internal_review' }, contains: { id: ['AF-102'] } },
    ],
    note: 'semicolon-separated pair; the deliverable status says "yfirferð" which maps to internal_review',
  },
]) {
  add({
    category: 'multi',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: toolsetForCalls(item.calls as ExpectedCall[]),
    query: item.query,
    expect: { kind: 'call', calls: item.calls as ExpectedCall[] },
    note: `Multi-action: ${item.note}.`,
  });
}

// ── Mixed-language: the ordinary bilingual PM message ───────────────────────

for (const item of [
  { query: 'Búðu til task: check the rebar spacing á morgun.', contains: ['rebar'], due: resolveDatePhrase('á morgun')! },
  { query: 'Settu RFI-031 í under review.', contains: [], rfi: 'under_review' },
  { query: 'AF-102 er í internal review.', deliverable: 'internal_review' },
  { query: 'Skráðu risk: supplier may slip.', riskContains: ['supplier'] },
]) {
  if (item.rfi) {
    add({
      category: 'status_update',
      language: 'mixed',
      toolset: 'rfi',
      query: item.query,
      expect: { kind: 'call', calls: [{ name: 'update_rfi', args: { status: item.rfi }, contains: { id: ['RFI-031'] } }] },
      note: 'English enum inside an Icelandic frame.',
    });
  } else if (item.deliverable) {
    add({
      category: 'deliverable',
      language: 'mixed',
      toolset: 'deliverable',
      query: item.query,
      expect: { kind: 'call', calls: [{ name: 'update_deliverable', args: { status: item.deliverable }, contains: { id: ['AF-102'] } }] },
      note: 'English enum inside an Icelandic frame.',
    });
  } else if (item.riskContains) {
    add({
      category: 'risk',
      language: 'mixed',
      toolset: 'risk',
      query: item.query,
      expect: { kind: 'call', calls: [{ name: 'create_risk', contains: { title: item.riskContains } }] },
      note: 'mixed-language risk creation.',
    });
  } else {
    add({
      category: 'create_task',
      language: 'mixed',
      toolset: 'task',
      query: item.query,
      context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
      expect: {
        kind: 'call',
        calls: [{ name: 'create_task', contains: { title: item.contains }, args: { projectId: PROJECT.id } }],
      },
      note: 'mixed frame, English technical noun, Icelandic date phrase.',
    });
  }
}

// ── Expansion: invented-argument safety, more phrasing, more rows ───────────

// A field that is NOT in the message must be ABSENT, not filled in. This is the
// "invented argument" metric: a create_task with a made-up due date or assignee
// puts fiction on the board, and Atlas cannot tell it from a real one.
for (const item of [
  { query: 'Búðu til verkefni að fara yfir útboðsgögnin.', absent: ['dueDate', 'assignee', 'priority'] },
  { query: 'Nýtt verkefni: yfirfara samningsdrög.', absent: ['dueDate', 'assignee'] },
  { query: 'Create a task to review the tender documents.', absent: ['dueDate', 'assignee'] },
  { query: 'Búðu til verkþátt fyrir Örn.', absent: ['dueDate'] },
  { query: 'Add a task to check the drainage plan.', absent: ['dueDate', 'assignee'] },
]) {
  add({
    category: 'create_task',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: 'task',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [{ name: 'create_task', args: { projectId: PROJECT.id }, absent: item.absent }],
    },
    note: `No date and no person is named: those fields must be omitted, never guessed (${item.absent.join(', ')}).`,
  });
}

for (const item of [
  { query: 'Búðu til verkefni fyrir Ölmu: taka saman áhættuskráningu fyrir 30. september.', assignee: 'Ölmu', due: resolveDatePhrase('30. september')!, contains: ['áhættu'] },
  { query: 'Nýtt verkefni handa Heimi: panta mót á morgun.', assignee: 'Heimi', due: resolveDatePhrase('á morgun')!, contains: ['mót'] },
  { query: 'Create a task for Anna: confirm the fire requirements by Friday.', assignee: 'Anna', due: resolveDatePhrase('friday')!, contains: ['fire'] },
  { query: 'Skráðu verkefni á Jón: hringja í arkitektinn.', assignee: 'Jón', contains: ['arkitekt'], absent: ['dueDate'] },
  { query: 'Búðu til verkefni: fara yfir brunakröfur.', contains: ['brunakröfur'], absent: ['dueDate', 'assignee'] },
  { query: 'Búðu til verkefni að klára frágang í anddyri fyrir næstu viku.', contains: ['frágang'], absent: ['dueDate'] },
  { query: 'New task for Thorir: chase the supplier.', assignee: 'Thorir', contains: ['supplier'], absent: ['dueDate'] },
  { query: 'Búðu til verkefni með háan forgang: klára tilboðsmat.', contains: ['tilboðsmat'], absent: ['dueDate', 'assignee'] },
  { query: 'Skráðu verkefni fyrir Örn og Jón: sameiginleg yfirferð.', contains: ['yfirferð'], absent: ['dueDate'] },
]) {
  add({
    category: 'create_task',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: 'task',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [
        {
          name: 'create_task',
          args: { projectId: PROJECT.id, ...(item.assignee ? { assignee: item.assignee } : {}), ...(item.due ? { dueDate: item.due } : {}) },
          contains: { title: item.contains },
          absent: item.absent,
        },
      ],
    },
    note: 'Assignee and/or date extraction; anything not named stays absent.',
  });
}

for (const item of [
  { query: 'Færðu lokadag "Steypumót og járnbending" á morgun.', title: 'Steypumót og járnbending', args: { dueDate: resolveDatePhrase('á morgun')! } },
  { query: 'Breyttu verkefninu "Frágangur inngangs" í blocked.', title: 'Frágangur inngangs', args: { status: 'blocked' } },
  { query: 'Uppfærðu "Yfirferð burðarþols": Jón tekur við.', title: 'Yfirferð burðarþols', args: { assignee: 'Jón' } },
  { query: 'Set "Review structural drawings" to done.', title: 'Review structural drawings', args: { status: 'done' }, en: true },
  { query: 'Færðu "Uppsetning loftræsikerfis" í klárað.', title: 'Uppsetning loftræsikerfis', args: { status: 'done' } },
  { query: 'Breyttu steypuvinnunni í blocked.', title: ROWS.taskCast.title, args: { status: 'blocked' } },
  { query: 'Færðu frágang inngangs á 30. september.', title: 'Frágangur inngangs', args: { dueDate: resolveDatePhrase('30. september')! } },
]) {
  add({
    category: 'update_task',
    language: item.en ? 'en' : 'is',
    toolset: 'task',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [{ name: 'update_task', args: item.args, contains: { targetName: [item.title] } }],
    },
    note: 'Title-named task update; the body part of the title must survive (Icelandic compounds decline, the title does not).',
  });
}

for (const item of [
  { query: 'Stofnaðu fyrirspurn varðandi burðarþol svala.', contains: ['burðarþol'], language: 'is' as const },
  { query: 'Ný RFI: hvernig á að festa klæðninguna?', contains: ['klæðningu'], language: 'is' as const },
  { query: 'Skráðu fyrirspurn um hljóðdeyfingu í loftrás.', contains: ['hljóðdeyfing'], language: 'is' as const },
  { query: 'Raise an RFI about the wall thickness.', contains: ['thickness'], language: 'en' as const },
  { query: 'Ný fyrirspurn: er 200 mm nóg?', contains: ['200'], language: 'is' as const },
]) {
  add({
    category: 'rfi_create',
    language: item.language,
    toolset: 'rfi',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: { kind: 'call', calls: [{ name: 'create_rfi', contains: { subject: item.contains }, absent: ['rfiNo', 'responseDue'] }] },
    note: 'New RFI: subject only. No number and no response date may be invented.',
  });
}

for (const item of [
  { query: 'Skráðu áhættu: ef mótin koma of seint seinkar steypunni um viku.', contains: ['mótin'] },
  { query: 'Ný áhætta: veður gæti stöðvað vinnu í nóvember.', contains: ['veður'] },
  { query: 'Log a risk: the crane may not be available next week.', contains: ['crane'], en: true },
  { query: 'Áhætta: verðhækkun á stáli eftir áramót.', contains: ['stáli'] },
]) {
  add({
    category: 'risk',
    language: item.en ? 'en' : 'is',
    toolset: 'risk',
    query: item.query,
    context: { note: `project: ${PROJECT.name} (id ${PROJECT.id})` },
    expect: {
      kind: 'call',
      calls: [{ name: 'create_risk', contains: { title: item.contains }, absent: ['likelihood', 'impact'] }],
    },
    note: 'Risk created from evidence; likelihood and impact are absent from the text and must stay absent.',
  });
}

for (const item of [
  {
    query: 'Merktu AF-108 sem afhenta og lokaðu RFI-008.',
    calls: [
      { name: 'update_deliverable', args: { status: 'delivered' }, contains: { id: ['AF-108'] } },
      { name: 'update_rfi', args: { status: 'closed' }, contains: { id: ['RFI-008'] } },
    ],
  },
  {
    query: 'Set RFI-012 to under review and create a task to chase it.',
    calls: [
      { name: 'update_rfi', args: { status: 'under_review' }, contains: { id: ['RFI-012'] } },
      { name: 'create_task', contains: { title: ['chase'] } },
    ],
  },
  {
    query: 'Settu steypuna í klárað og færðu málunina á morgun.',
    calls: [
      { name: 'update_task', args: { status: 'done' }, contains: { targetName: [ROWS.taskCast.title] } },
      { name: 'update_task', args: { dueDate: resolveDatePhrase('á morgun')! }, contains: { targetName: [ROWS.taskPaint.title] } },
    ],
  },
  {
    query: 'Skráðu fyrirspurn um brunakröfur og búðu til verkefni að fylgja henni eftir.',
    calls: [
      { name: 'create_rfi', contains: { subject: ['brunakröfur'] } },
      { name: 'create_task', contains: { title: ['fylgja'] } },
    ],
  },
  {
    query: 'RFI-019 er svarað og AF-115 í innri yfirferð.',
    calls: [
      { name: 'update_rfi', args: { status: 'answered' }, contains: { id: ['RFI-019'] } },
      { name: 'update_deliverable', args: { status: 'internal_review' }, contains: { id: ['AF-115'] } },
    ],
  },
]) {
  add({
    category: 'multi',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: toolsetForCalls(item.calls as ExpectedCall[]),
    query: item.query,
    expect: { kind: 'call', calls: item.calls as ExpectedCall[] },
    note: 'Multi-action: both calls, in the order asked.',
  });
}

for (const item of [
  { query: 'Settu frágang inngangs í yfirferð.', target: 'task-131', args: { status: 'review' } },
  { query: 'Steypumótið og járnbendingin: færa á morgun.', target: 'task-140', args: { dueDate: resolveDatePhrase('á morgun')! } },
  { query: 'Move the load review task to in progress.', target: 'task-150', args: { status: 'in-progress' }, en: true },
  { query: 'Uppfærðu kjallarasteypuna: klárað.', target: 'task-102', args: { status: 'done' } },
  { query: 'Loftræsingin þarf yfirferð.', target: 'task-118', args: { status: 'review' } },
  { query: 'Frágangur anddyris er hafinn.', target: 'task-131', args: { status: 'in-progress' } },
  { query: 'Set the basement casting task to blocked.', target: 'task-102', args: { status: 'blocked' }, en: true },
  { query: 'Steypumót: Örn.', target: 'task-140', args: { assignee: 'Örn' } },
]) {
  add({
    category: 'entity',
    language: item.en ? 'en' : 'is',
    toolset: 'task',
    query: item.query,
    context: { candidates: WIDE_CANDIDATES },
    expect: { kind: 'call', calls: [{ name: 'update_task', args: item.args, contains: { id: [item.target] } }] },
    note: 'Entity narrowing from five candidates by description or shorthand.',
  });
}

for (const item of [
  { query: 'Settu yfirferðina í bið.', candidates: WIDE_CANDIDATES, note: 'two review-ish candidates' },
  { query: 'Uppfærðu steypuna.', candidates: [WIDE_CANDIDATES[0], WIDE_CANDIDATES[3]], note: 'exactly two casting candidates' },
  { query: 'Færðu verkefnið á morgun.', candidates: WIDE_CANDIDATES, note: 'no target named at all' },
  { query: 'Mark the inspection task done.', candidates: WIDE_CANDIDATES, note: 'no inspection candidate exists' },
]) {
  add({
    category: 'ambiguous',
    language: item.query.match(/[áðíóúýþæö]/i) ? 'is' : 'en',
    toolset: 'task',
    query: item.query,
    context: { candidates: item.candidates },
    expect: { kind: 'no_target' },
    note: `Ambiguity: ${item.note}.`,
  });
}

// ── Emit ────────────────────────────────────────────────────────────────────

const byCategory: Record<string, number> = {};
for (const c of cases) byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
const byLanguage: Record<string, number> = {};
for (const c of cases) byLanguage[c.language] = (byLanguage[c.language] ?? 0) + 1;

writeFileSync(join(DIR, 'cases.json'), JSON.stringify({ today: TODAY, weekday: TODAY_WEEKDAY, project: PROJECT, cases }, null, 2));
writeFileSync(join(DIR, 'toolsets.json'), JSON.stringify(TOOLSETS, null, 2));

console.log(`cases: ${cases.length}`);
console.log(`languages: ${JSON.stringify(byLanguage)}`);
console.log(`categories: ${JSON.stringify(byCategory)}`);
console.log(`toolsets: ${TOOLSETS.map((t) => `${t.name}(${t.tools.length})`).join(', ')}`);
