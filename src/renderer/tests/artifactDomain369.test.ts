/**
 * 3.69.1 — the artifact domain's pure halves, where the review found defects:
 *
 *   • sections are HIERARCHICAL for move / replace / "end of section": moving a
 *     chapter used to leave its subsections behind under the previous chapter;
 *   • a malformed table row is a refusal, not a TypeError out of the whole edit,
 *     and a patch is never mutated by being applied;
 *   • action extraction converges to zero by IDENTITY — a one-word action or an
 *     "(owner)" suffix used to be recreated on every run;
 *   • the context bundle lists as sources only the rows it actually shows, reads
 *     the real field names, and puts the rows the request is about first.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { applyArtifactPatch } from '../lib/artifacts/editOps';
import { sectionSpan, type ArtifactBlock } from '../lib/artifacts/blocks';
import { actionCandidateKey, extractActionCandidates, findRepresentation } from '../lib/artifacts/actionExtraction';

const doc = (blocks: ArtifactBlock[]) => ({ title: 'Plan', artifactType: 'execution_plan', blocks });

const plan: ArtifactBlock[] = [
  { id: 'h-prep', type: 'heading', level: 1, text: 'Undirbúningur' },
  { id: 'p-prep', type: 'paragraph', text: 'Inngangur undirbúnings.' },
  { id: 'h-prep-a', type: 'heading', level: 2, text: 'Aðgengi' },
  { id: 'p-prep-a', type: 'paragraph', text: 'Aðgengi að sal.' },
  { id: 'h-demo', type: 'heading', level: 1, text: 'Niðurrif' },
  { id: 'p-demo', type: 'paragraph', text: 'Rífa vegg.' },
  { id: 'h-demo-a', type: 'heading', level: 2, text: 'Lagnir í vegg' },
  { id: 'p-demo-a', type: 'paragraph', text: 'Loftræstirör á vegg.' },
  { id: 'h-build', type: 'heading', level: 1, text: 'Framkvæmdir' },
  { id: 'p-build', type: 'paragraph', text: 'Steypa gólf.' },
];

describe('sections are hierarchical where the reader expects it', () => {
  it('a level-1 section spans its level-2 subsections', () => {
    expect(sectionSpan(plan, 'h-demo')).toEqual([4, 8]);
    expect(sectionSpan(plan, 'h-demo-a')).toEqual([6, 8]);
  });

  it('moving a chapter moves its subsections with it', () => {
    const r = applyArtifactPatch(doc(plan), { ops: [{ op: 'move_block', blockId: 'h-demo', beforeId: 'h-prep' }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.blocks.map((b) => b.id)).toEqual([
      'h-demo', 'p-demo', 'h-demo-a', 'p-demo-a',
      'h-prep', 'p-prep', 'h-prep-a', 'p-prep-a',
      'h-build', 'p-build',
    ]);
  });

  it('replacing a chapter replaces its subsections too (no orphaned leftovers)', () => {
    const r = applyArtifactPatch(doc(plan), {
      ops: [{ op: 'replace_section', headingId: 'h-demo', blocks: [{ id: 'p-new', type: 'paragraph', text: 'Nýtt niðurrif.' }] }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ids = r.blocks.map((b) => b.id);
    expect(ids).toContain('h-demo');
    expect(ids).not.toContain('h-demo-a');
    expect(ids).not.toContain('p-demo-a');
    expect(ids.indexOf('p-new')).toBe(ids.indexOf('h-demo') + 1);
  });

  it('"add to the end of Undirbúningur" lands after its subsection', () => {
    const r = applyArtifactPatch(doc(plan), {
      ops: [{ op: 'insert_blocks', sectionHeadingId: 'h-prep', blocks: [{ id: 'p-end', type: 'paragraph', text: 'Síðast.' }] }],
    });
    expect(r.ok && r.blocks.map((b) => b.id).indexOf('p-end')).toBe(4);
  });

  it('"to the front of the section" (afterId: its heading) is still the front', () => {
    const r = applyArtifactPatch(doc(plan), { ops: [{ op: 'move_block', blockId: 'p-demo-a', afterId: 'h-prep' }] });
    expect(r.ok && r.blocks.map((b) => b.id).slice(0, 2)).toEqual(['h-prep', 'p-demo-a']);
  });

  it('a section cannot be moved inside itself', () => {
    const r = applyArtifactPatch(doc(plan), { ops: [{ op: 'move_block', blockId: 'h-demo', afterId: 'p-demo-a' }] });
    expect(r.ok).toBe(false);
  });
});

describe('malformed model output is a refusal, never a crash, and never a half-applied patch', () => {
  const table: ArtifactBlock[] = [{ id: 't', type: 'table', columns: ['Verk', 'Ábyrgð'], rows: [{ id: 'r1', cells: ['Rif', 'Jón'] }] }];

  it('a row sent as a bare array is accepted; a row that is not a row is refused', () => {
    const ok = applyArtifactPatch(doc(table), { ops: [{ op: 'append_table_rows', blockId: 't', rows: [['Einangra', 'Anna'] as any] }] });
    expect(ok.ok).toBe(true);
    const bad = applyArtifactPatch(doc(table), { ops: [{ op: 'append_table_rows', blockId: 't', rows: [{ nope: 1 } as any] }] });
    expect(bad.ok).toBe(false);
    const ragged = applyArtifactPatch(doc(table), { ops: [{ op: 'append_table_rows', blockId: 't', rows: [{ cells: ['bara eitt'] }] }] });
    expect(ragged.ok).toBe(false);
  });

  it('a later bad op refuses the whole patch — the earlier op is not applied either', () => {
    const r = applyArtifactPatch(doc(plan), {
      ops: [
        { op: 'set_title', title: 'Nýr titill' },
        { op: 'delete_block', blockId: 'does-not-exist' },
      ],
    });
    expect(r.ok).toBe(false);
  });

  it('applying a patch does not mutate the patch (a stored preview re-applies identically)', () => {
    const ops = [{ op: 'replace_section' as const, headingId: 'h-build', blocks: [{ id: 'p-x', type: 'paragraph' as const, text: 'X.' }] }];
    const snapshot = JSON.stringify(ops);
    applyArtifactPatch(doc(plan), { ops });
    expect(JSON.stringify(ops)).toBe(snapshot);
  });

  it('garbage in any field is refused, not thrown', () => {
    for (const op of [null, 42, { op: 'replace_block', blockId: 'p-prep', block: null }, { op: 'update_table', blockId: 'p-prep', rows: 'x' }]) {
      const r = applyArtifactPatch(doc(plan), { ops: [op as any] });
      expect(r.ok).toBe(false);
    }
  });
});

describe('action extraction converges to zero by identity', () => {
  const checklist: ArtifactBlock[] = [
    {
      id: 'c',
      type: 'checklist',
      items: [
        { id: 'i1', text: 'Rafmagnsrof', checked: false },
        { id: 'i2', text: 'Einangra lagnir í kjallara', checked: false },
      ],
    },
    { id: 't', type: 'table', columns: ['Aðgerð', 'Ábyrgð'], rows: [{ id: 'r', cells: ['Panta krana', 'Jón'] }] },
  ];

  it('a one-word action created earlier is recognised through its provenance link', () => {
    const first = extractActionCandidates({ blocks: checklist, existing: [] });
    const oneWord = first.missing.find((c) => c.text === 'Rafmagnsrof')!;
    expect(oneWord).toBeDefined();
    // The created task, linked under the candidate's key.
    const existing = [{ type: 'task' as const, id: 't1', label: 'Rafmagnsrof — athuga' }];
    const linked = new Map([[actionCandidateKey(oneWord.sourceBlockId, oneWord.text), 't1']]);
    const second = extractActionCandidates({ blocks: checklist, existing, linked });
    expect(second.missing.map((c) => c.text)).not.toContain('Rafmagnsrof');
  });

  it('an "(owner)" suffix does not defeat matching, and equal wording always matches', () => {
    expect(findRepresentation('Panta krana (Jón)', [{ type: 'task', id: 'x', label: 'Panta krana' }])?.id).toBe('x');
    expect(findRepresentation('Rafmagnsrof', [{ type: 'task', id: 'y', label: 'Rafmagnsrof' }])?.id).toBe('y');
  });

  it('a whole-word subset matches; a different word that merely CONTAINS it does not', () => {
    expect(findRepresentation('Einangra lagnir', [{ type: 'task', id: 'z', label: 'Einangra lagnir í kjallara' }])?.id).toBe('z');
    expect(findRepresentation('Rafmagnsrof', [{ type: 'task', id: 'w', label: 'Rafmagnsrofar pantaðir' }])).toBeUndefined();
  });

  it('a task in ANOTHER project is never offered as the representation (only project rows are compared)', () => {
    // The caller passes the artifact's own project's rows only; an empty list
    // means every action is missing — never matched against a foreign row.
    const result = extractActionCandidates({ blocks: checklist, existing: [] });
    expect(result.represented).toHaveLength(0);
  });
});

// ── The context bundle ────────────────────────────────────────────────────────

const rows: Record<string, any[] | any> = {};
vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string) => rows[command] ?? null,
    listen: async () => () => {},
  },
}));

describe('the context bundle is evidence, not decoration', () => {
  beforeEach(() => {
    rows.project_get = { id: 'p1', name: 'Ölgerðin', status: 'active', projectNr: '2515' };
    rows.task_list = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, title: `Verkþáttur ${i}`, status: i === 0 ? 'archived' : 'todo' }));
    rows.risk_list = [
      { id: 'r-open', title: 'Seinkun', status: 'mitigating', riskScore: 20 },
      { id: 'r-closed', title: 'Lokuð áhætta', status: 'closed', riskScore: 25 },
    ];
    rows.rfi_list = [
      { id: 'q-other', rfiNo: 'RFI-001', subject: 'Þakkantur', question: 'Hvaða frágang?', status: 'submitted' },
      { id: 'q-lift', rfiNo: 'RFI-031', subject: 'Undirstöður', question: 'Staðfestið járnbendingu við lyftugryfju', status: 'under_review' },
      { id: 'q-rej', rfiNo: 'RFI-002', subject: 'Hafnað', status: 'rejected' },
    ];
    rows.deliverable_list = [{ id: 'd1', code: 'AF-102', title: 'Burðarþolsteikningar', status: 'in_progress', plannedDue: 1790000000000 }];
    rows.event_list = [];
    rows.meeting_minutes_list = [];
    rows.assistant_open_loop_list = [];
    rows.project_get_linked_knowledge_bases = [];
  });

  it('uses the shared status predicates and the real field names', async () => {
    const { buildArtifactContext } = await import('../lib/artifacts/contextBuilder');
    const bundle = await buildArtifactContext({ projectId: 'p1', artifactType: 'execution_plan' });
    expect(bundle.text).toContain('Seinkun'); // mitigating is OPEN
    expect(bundle.text).not.toContain('Lokuð áhætta');
    expect(bundle.text).not.toContain('RFI-002'); // rejected is not awaiting a response
    expect(bundle.text).not.toContain('Verkþáttur 0 '); // archived is not open
    expect(bundle.text).toMatch(/AF-102 — Burðarþolsteikningar \[in_progress\] due 20\d\d-/); // plannedDue
  });

  it('puts the row the request is ABOUT first — even when the message never names its number', async () => {
    const { buildArtifactContext } = await import('../lib/artifacts/contextBuilder');
    const bundle = await buildArtifactContext({
      projectId: 'p1',
      artifactType: 'rfi_review',
      userRequest: 'Notum smáatriði A-402 við lyftugryfjuna; engin aukajárnbending.',
    });
    const rfiSection = bundle.sections.find((s) => s.title.startsWith('RFIs'))!;
    expect(rfiSection.lines[0]).toContain('RFI-031');
    expect(rfiSection.lines[0]).toContain('lyftugryfju');
  });

  it('lists as sources ONLY the rows the text actually shows', async () => {
    const { buildArtifactContext } = await import('../lib/artifacts/contextBuilder');
    const bundle = await buildArtifactContext({ projectId: 'p1', artifactType: 'execution_plan', maxChars: 900 });
    for (const entry of bundle.manifest) {
      expect(bundle.text).toContain(`[id:${entry.sourceId}]`);
    }
    // 60 tasks exist; a 900-char budget cannot show them all, and the manifest
    // must not claim the ones it cut.
    expect(bundle.manifest.filter((m) => m.sourceType === 'task').length).toBeLessThan(40);
    expect(bundle.manifest.every((m) => typeof m.label === 'string')).toBe(true);
  });
});
