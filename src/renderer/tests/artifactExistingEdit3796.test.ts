/**
 * 3.79.6 — an explicit request to UPDATE an existing Work Product must actually
 * edit it, and must be able to claim only what the app confirms.
 *
 * The real field failure this file replays: the user asked, in full Icelandic,
 * to UPDATE the existing "V01 — Úttekt á núverandi aðstæðum og undirbúningur
 * niðurrifs" work product (additive, bounded), and Atlas answered with prose
 * claiming a revision number, a block count and an artifact id that were never
 * written — no `edit_artifact` ran. Two deterministic causes are pinned here:
 *
 *   1. the document the message NAMES by TITLE was never resolved, because the
 *      preflight was gated on a detected artifact TYPE (`detectType('V01 —
 *      Úttekt …')` is undefined), so the model was handed a title and no id and
 *      no block ids;
 *   2. the edit capability line never told the model to emit an action block or
 *      named the patch vocabulary, unlike the create line.
 *
 * Plus the acceptance list that must hold for ANY existing artifact: targeted
 * edits preserve every untouched block (visual evidence and source references
 * included), revision history is complete and immutable, an ambiguous or
 * wrong-project target is never guessed, and a fabricated artifact id cannot
 * redirect the write away from the document the app already settled.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  classifyTurn,
  routeCapability,
  renderCapabilityForPrompt,
  deriveWriteEnvelope,
  envelopeHintFor,
  checkWriteAuthority,
  isReviewOnlyTurn,
  checkTurnClaim,
  buildVerifiedConfirmation,
} from '../lib/atlasRuntime';
import { artifactsNamedInMessage, createSubstitutesExistingArtifact, preflightArtifactCandidates, resolveArtifactTarget } from '../lib/artifacts/service';

const IS_REQUEST = `Uppfærðu NÚVERANDI verkvöru:

V01 — Úttekt á núverandi aðstæðum og undirbúningur niðurrifs

Þú hefur heimild til að breyta og vista þessa sömu V01 verkvöru.

MIKILVÆGT:
Þetta er VIÐBÓT OG AFMÖRKUD UPPFÆRSLA á núverandi verkvöru.

Varðveittu allt núverandi efni verkvörunnar.

Varðveittu sérstaklega:
- allar núverandi myndir og sjónræn gögn;
- allar myndatilvísanir;
- kafla 1–10;
- allar ítarlegar athuganir;
- öll núverandi V01-auðkenni;
- staðfestingar og óvissu;
- tengsl milli mynda;
- núverandi uppbyggingu skjalsins.

Ekki endurgera verkvöruna frá grunni.

Bættu við kaflanum:

11. RÁÐLÖGÐ MEÐHÖNDLUN OG FORSENDUR NIÐURRIFS

Vistaðu síðan sem nýja revision af SÖMU V01 verkvöru.`;

const IS_SHORT = 'Uppfærðu núverandi verkvöru og bættu við kafla 11.';
const EN_REQUEST = `Update the EXISTING work product "V01 — Survey of current conditions and demolition preparation".
This is an ADDITIVE, BOUNDED update: preserve all existing content, the photographs, the visual evidence and sections 1-10.
Add section 11: RECOMMENDED HANDLING AND DEMOLITION PRECONDITIONS. Do not regenerate the document from scratch.
Then save it as a new revision of the SAME V01 work product.`;

// ── Pure routing / authority ────────────────────────────────────────────────

const routeIs = (message: string, surface: Record<string, unknown> = {}) =>
  routeCapability(message, classifyTurn(message), surface as any);

describe('an explicit existing-artifact edit derives edit authority', () => {
  it('Icelandic field request routes to edit_artifact and the envelope allows it', () => {
    const intent = classifyTurn(IS_REQUEST);
    const capability = routeCapability(IS_REQUEST, intent, { projectId: 'p1' } as any);
    expect(capability.target).toBe('edit_artifact');
    expect(capability.documentOps).toContain('edit');
    const envelope = deriveWriteEnvelope(IS_REQUEST, intent, envelopeHintFor(capability));
    expect(envelope.unrestricted).toBe(false);
    expect(checkWriteAuthority('edit_artifact', envelope, { targetName: 'V01' }, IS_REQUEST).allowed).toBe(true);
    // …and the same turn may NOT be read as a create.
    expect(checkWriteAuthority('create_artifact', envelope, {}, IS_REQUEST).allowed).toBe(false);
  });

  it('the English equivalent routes the same way', () => {
    const intent = classifyTurn(EN_REQUEST);
    const capability = routeCapability(EN_REQUEST, intent, { projectId: 'p1' } as any);
    expect(capability.target).toBe('edit_artifact');
    const envelope = deriveWriteEnvelope(EN_REQUEST, intent, envelopeHintFor(capability));
    expect(checkWriteAuthority('edit_artifact', envelope, { targetName: 'V01' }, EN_REQUEST).allowed).toBe(true);
  });

  it('the capability line TELLS the model how to edit (the live cause it did not)', () => {
    const line = renderCapabilityForPrompt(routeIs(IS_REQUEST), 'cloud');
    // Fails against 3.79.5, whose edit line said only "Edit the artifact…".
    expect(line).toMatch(/emit one action block/i);
    expect(line).toMatch(/edit_artifact/);
    expect(line).toMatch(/insert_blocks/);
    expect(line).toMatch(/replace_section/);
    expect(line).toMatch(/read_artifact/);
    // And forbids claiming from prose.
    expect(line).toMatch(/ONLY from the `edit_artifact` result/i);
    // The existing link rule survives.
    expect(line).toMatch(/EXISTING row/);
  });

  it('the field request has NO detected artifact type — why the old preflight never fired', () => {
    // The 3.79.5 "document the request names" preflight was gated on
    // `capability.artifact?.type`; a title with no type keyword left it undefined
    // and the document was never resolved.
    const capability = routeIs(IS_REQUEST);
    expect(capability.artifact?.type).toBeUndefined();
    expect(capability.needsArtifactResolution).toBe(true);
  });

  it('a create with a publish prohibition keeps the create and refuses the publish', () => {
    const message = 'Búðu til drög að verkvöru en ekki birta hana.';
    const intent = classifyTurn(message);
    const capability = routeCapability(message, intent, {} as any);
    const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
    expect(envelope.forbiddenDocumentOps?.has('publish')).toBe(true);
    expect(checkWriteAuthority('publish_artifact', envelope, {}, message).allowed).toBe(false);
  });

  it('an edit that also forbids creating leaves the edit in authority and refuses the create', () => {
    const message = 'Uppfærðu verkvöruna V01 en búðu ekki til nýja verkvöru.';
    const intent = classifyTurn(message);
    const capability = routeCapability(message, intent, { artifactId: 'a1', artifactType: 'freeform_professional' } as any);
    const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
    expect(checkWriteAuthority('edit_artifact', envelope, {}, message).allowed).toBe(true);
    expect(checkWriteAuthority('create_artifact', envelope, {}, message).allowed).toBe(false);
  });

  it('a read-only question is not a write turn', () => {
    expect(isReviewOnlyTurn('Hvað segir V01 verkvaran um niðurrif?')).toBe(true);
    expect(isReviewOnlyTurn(IS_REQUEST)).toBe(false);
  });
});

// ── Named document resolution (the deterministic half the app can settle) ────

const V01_TITLE = 'V01 — Úttekt á núverandi aðstæðum og undirbúningur niðurrifs';
const V01_ID = 'art_be1f1c23-f323-4978-a57f-23ae94fa21d3';

const summary = (over: Record<string, unknown> = {}) => ({
  id: V01_ID,
  projectId: 'p-active',
  title: V01_TITLE,
  artifactType: 'freeform_professional',
  status: 'draft',
  currentRevisionNumber: 1,
  currentRevisionId: 'rev_1',
  lastPublicationLabel: '',
  ...over,
});

describe('the document the message NAMES is resolved by TITLE', () => {
  it('finds the V01 work product in the real field request', () => {
    const found = artifactsNamedInMessage([summary()] as any, IS_REQUEST);
    expect(found.map((a) => a.id)).toEqual([V01_ID]);
  });

  it('finds it when the title is quoted, and finds nothing when no title is given', () => {
    expect(artifactsNamedInMessage([summary()] as any, `Uppfærðu núverandi verkvöru: ${V01_TITLE}`).length).toBe(1);
    // A phrasing with no title at all resolves by the sole-artifact rule, not here.
    expect(artifactsNamedInMessage([summary()] as any, IS_SHORT)).toEqual([]);
    expect(artifactsNamedInMessage([summary()] as any, 'Búðu til framkvæmdaáætlun.')).toEqual([]);
  });

  it('resolves nothing for an unrelated message', () => {
    expect(artifactsNamedInMessage([summary()] as any, 'Hvað er klukkan?')).toEqual([]);
  });

  it('a nested title prefers the most specific match', () => {
    const short = summary({ id: 'art_short', title: 'V01 — Úttekt' });
    const long = summary({ id: 'art_long', title: 'V01 — Úttekt á núverandi aðstæðum og undirbúningur niðurrifs' });
    const found = artifactsNamedInMessage([short, long] as any, IS_REQUEST);
    expect(found.map((a) => a.id)).toEqual(['art_long']);
  });

  it('two independent matching titles stay ambiguous (the caller must not guess)', () => {
    const a = summary({ id: 'art_a', title: 'V01 — Úttekt á núverandi aðstæðum' });
    const b = summary({ id: 'art_b', title: 'V01 — Undirbúningur niðurrifs' });
    const message = 'Uppfærðu "V01 — Úttekt á núverandi aðstæðum" og "V01 — Undirbúningur niðurrifs" hvora um sig.';
    const found = artifactsNamedInMessage([a, b] as any, message);
    expect(found.map((x) => x.id).sort()).toEqual(['art_a', 'art_b']);
    // …and the executor's own resolver refuses rather than picking one.
    const resolution = resolveArtifactTarget([a, b] as any, 'V01');
    expect(resolution.kind).toBe('ambiguous');
  });

  it('the preflight pick prefers title, then type, then the sole document, and refuses ambiguity', () => {
    const v01 = summary();
    // Title wins.
    expect(preflightArtifactCandidates([v01] as any, IS_REQUEST)).toEqual({ via: 'title', candidates: [v01] });
    // No title → the detected type.
    const plan = summary({ id: 'art_plan', title: 'Framkvæmdaáætlun', artifactType: 'execution_plan' });
    const typed = preflightArtifactCandidates([v01, plan] as any, 'Uppfærðu skjalið.', 'execution_plan');
    expect(typed.via).toBe('type');
    expect(typed.candidates.map((c) => c.id)).toEqual(['art_plan']);
    // No title, no type → the project's sole document (the field request's own case).
    const sole = preflightArtifactCandidates([v01] as any, IS_SHORT);
    expect(sole.via).toBe('sole');
    expect(sole.candidates[0].id).toBe(V01_ID);
    // Two same-type documents and no title → ambiguous, resolve nothing.
    const plan2 = summary({ id: 'art_plan2', title: 'Önnur áætlun', artifactType: 'execution_plan' });
    expect(preflightArtifactCandidates([plan, plan2] as any, 'Uppfærðu áætlunina.', 'execution_plan').via).toBe('ambiguous');
    // Nothing to resolve.
    expect(preflightArtifactCandidates([plan, plan2] as any, 'Hvað er klukkan?').via).toBe('none');
  });
});

// ── The executor: targeted edit, preservation, binding ───────────────────────

const PROJECT = 'p-active';
const OTHER = 'p-other';
const OTHER_ARTIFACT = 'art_bbbbbbbb-6b5a-4948-8736-251403f2e1d0';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

let artifacts: any[] = [];
let revisions: any[] = [];

const originalBlocks = () => [
  { id: 'h1', type: 'heading', level: 1, text: V01_TITLE },
  { id: 'p1', type: 'paragraph', text: 'Inngangur að úttekt.' },
  { id: 'h2', type: 'heading', level: 1, text: '1. Aðstæður' },
  { id: 'p2', type: 'paragraph', text: 'Lýsing á aðstæðum.' },
  { id: 't1', type: 'table', columns: ['Atriði', 'Athugun', 'Möguleg tengsl', 'Staðfesting', 'Ábyrgð', 'Áhætta'], rows: [{ id: 'row1', cells: ['Lagnir', 'Sýnilegar', 'Loftræsting', 'Staðfesta', 'JAR', 'Miðlungs'] }] },
  { id: 've1', type: 'visual_evidence', sourceType: 'source', sourceId: 'src-austur', caption: 'Austurveggur', contentSha256: SHA_A },
  { id: 'sr1', type: 'source_reference', sourceType: 'source', sourceId: 'src-austur', note: 'mynd heimild' },
  { id: 'h3', type: 'heading', level: 1, text: '2. Myndir' },
  { id: 've2', type: 'visual_evidence', sourceType: 'source', sourceId: 'src-vestur', caption: 'Vesturveggur', contentSha256: SHA_B },
  { id: 'h4', type: 'heading', level: 1, text: '10. Næstu skref' },
  { id: 'p3', type: 'paragraph', text: 'Framkvæma vettvangsskoðun.' },
];

const detailOf = (a: any) => ({ summary: a, revision: revisions.find((r) => r.id === a.currentRevisionId), publications: [] });

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
    case 'project_list':
      return [
        { id: PROJECT, name: 'Ölgerðin', lifecycle: 'active', status: 'active' },
        { id: OTHER, name: 'Brúin yfir Ölfusá', lifecycle: 'active', status: 'active' },
      ];
    case 'project:get':
    case 'project_get':
      return { id: PROJECT, name: 'Ölgerðin', lifecycle: 'active', status: 'active', metadata: {} };
    case 'artifact_list':
      return args?.projectId ? artifacts.filter((a) => a.projectId === args.projectId) : artifacts;
    case 'artifact_get': {
      const a = artifacts.find((x) => x.id === args.id);
      return a ? detailOf(a) : null;
    }
    case 'artifact_update': {
      const d = args.data;
      const a = artifacts.find((x) => x.id === d.id);
      if (d.baseRevisionId && d.baseRevisionId !== a.currentRevisionId) {
        throw new Error('The document changed since it was read. Nothing was changed.');
      }
      const prev = revisions.find((r) => r.id === a.currentRevisionId);
      const rev = {
        id: `rev_${a.id}_${a.currentRevisionNumber + 1}`,
        artifactId: a.id,
        revisionNumber: a.currentRevisionNumber + 1,
        title: d.title ?? prev.title,
        blocks: d.blocks ?? prev.blocks,
        sourceManifest: d.sourceManifest ?? prev.sourceManifest,
        changeSummary: d.changeSummary ?? 'Updated',
      };
      revisions.push(rev);
      Object.assign(a, { currentRevisionId: rev.id, currentRevisionNumber: rev.revisionNumber, title: rev.title });
      return detailOf(a);
    }
    case 'artifact_create': {
      const d = args.data;
      const id = `art_new_${artifacts.length + 1}`;
      const rev = { id: `rev_${id}_1`, artifactId: id, revisionNumber: 1, title: d.title, blocks: d.blocks, sourceManifest: d.sourceManifest ?? [], changeSummary: 'Initial version' };
      revisions.push(rev);
      const a = { id, projectId: d.projectId, title: d.title, artifactType: d.artifactType, status: 'draft', currentRevisionId: rev.id, currentRevisionNumber: 1 };
      artifacts.push(a);
      return detailOf(a);
    }
    case 'artifact_revision_restore': {
      const d = args.data;
      const a = artifacts.find((x) => x.id === d.artifactId);
      const src = revisions.find((r) => r.id === d.revisionId);
      const rev = { ...src, id: `rev_${a.id}_${a.currentRevisionNumber + 1}`, revisionNumber: a.currentRevisionNumber + 1, changeSummary: `Restored revision ${src.revisionNumber}` };
      revisions.push(rev);
      Object.assign(a, { currentRevisionId: rev.id, currentRevisionNumber: rev.revisionNumber, title: rev.title });
      return detailOf(a);
    }
    case 'artifact_revision_list':
      return revisions.filter((r) => r.artifactId === args.artifactId).sort((x, y) => y.revisionNumber - x.revisionNumber);
    case 'knowledgebase_resolve_visual_source': {
      const sha = args.sourceId === 'src-austur' ? SHA_A : args.sourceId === 'src-vestur' ? SHA_B : 'c'.repeat(64);
      return { status: 'ok', sourceId: args.sourceId, projectId: PROJECT, knowledgeBaseId: 'kb1', name: args.sourceId, format: 'png', width: 100, height: 100, bytes: 10, sha256: sha, ingestedVision: false, visionModel: null };
    }
    case 'task_list':
    case 'rfi_list':
    case 'risk_list':
    case 'entity_link_list':
      return [];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const seed = () => {
  artifacts = [{ id: V01_ID, projectId: PROJECT, title: V01_TITLE, artifactType: 'freeform_professional', status: 'draft', currentRevisionId: 'rev_1', currentRevisionNumber: 1 }];
  revisions = [{ id: 'rev_1', artifactId: V01_ID, revisionNumber: 1, title: V01_TITLE, blocks: originalBlocks(), sourceManifest: [], changeSummary: 'Initial version' }];
};

const run = async (args: Record<string, unknown>, context: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute(
    { name: 'edit_artifact', args } as any,
    { mutationAuthority: testAuthority(['create_artifact', 'edit_artifact', 'publish_artifact']), ...context } as any
  );
};

const targetedPatch = {
  id: V01_ID,
  summary: 'Bætti við kafla 11 og uppfærði töflu',
  ops: [
    { op: 'update_table', blockId: 't1', columns: ['Atriði', 'Athugun', 'Möguleg tengsl', 'Staðfesting', 'Ábyrgð', 'Áhætta'], rows: [{ id: 'row1', cells: ['Lagnir', 'Sýnilegar', 'Loftræsting', 'Staðfesta', 'JAR', 'Há'] }] },
    { op: 'insert_blocks', sectionHeadingId: 'h4', blocks: [{ id: 'h11', type: 'heading', level: 1, text: '11. RÁÐLÖGÐ MEÐHÖNDLUN OG FORSENDUR NIÐURRIFS' }, { id: 'p11', type: 'paragraph', text: 'Rjúfa rafmagn, loka lagnir.' }] },
  ],
};

beforeEach(() => {
  seed();
  invoke.mockClear();
});

describe('edit_artifact preserves everything the patch did not target', () => {
  it('applies a targeted table edit + section append as a new revision, preserving all untouched blocks', async () => {
    const res = await run(targetedPatch, { projectId: PROJECT });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(res.metadata?.artifactId).toBe(V01_ID);

    const before = originalBlocks();
    const after = revisions.find((r) => r.revisionNumber === 2)!.blocks as any[];
    const afterIds = new Set(after.map((b) => b.id));
    // Every untouched original block survives.
    for (const b of before) expect(afterIds.has(b.id)).toBe(true);
    // Visual evidence and source references are unchanged.
    expect(after.filter((b) => b.type === 'visual_evidence').length).toBe(2);
    expect(after.find((b) => b.id === 've1').sourceId).toBe('src-austur');
    expect(after.find((b) => b.id === 've2').sourceId).toBe('src-vestur');
    expect(after.find((b) => b.id === 'sr1')?.sourceId).toBe('src-austur');
    // The new section is present.
    expect(after.some((b) => /11\./.test(b.text ?? ''))).toBe(true);
    // Only the targeted blocks changed.
    expect(after.length).toBe(before.length + 2);
  });

  it('revision 1 stays immutable and revision 2 is the complete current document', async () => {
    await run(targetedPatch, { projectId: PROJECT });
    const { artifactService } = await import('../lib/artifacts/service');
    const history = await artifactService.listRevisions(V01_ID);
    expect(history.map((r) => r.revisionNumber).sort()).toEqual([1, 2]);
    const rev1 = history.find((r) => r.revisionNumber === 1)!;
    const rev2 = history.find((r) => r.revisionNumber === 2)!;
    expect((rev1.blocks as any[]).length).toBe(originalBlocks().length);
    expect((rev2.blocks as any[]).length).toBe(originalBlocks().length + 2);
    // Revision 2 carries the whole document, not a delta.
    expect((rev2.blocks as any[]).some((b) => b.id === 'h1')).toBe(true);
    expect((rev2.blocks as any[]).some((b) => b.id === 've1')).toBe(true);
  });
});

describe('the target is the canonical document — never a guess', () => {
  it('resolves the document by the TITLE the user named (no id given)', async () => {
    const res = await run({ ...targetedPatch, id: undefined, targetName: V01_TITLE }, { projectId: PROJECT });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(res.metadata?.artifactId).toBe(V01_ID);
  });

  it('a model-fabricated artifact id cannot redirect (or lose) the edit', async () => {
    const fabricated = 'art_27145930-f856-4c0f-a419-a2d5015752e7';
    // Without the turn binding it refuses — the 3.79.5 behaviour for a made-up id.
    const refused = await run({ ...targetedPatch, id: fabricated }, { projectId: PROJECT });
    expect(refused.metadata?.notApplied).toBe(true);
    // With the app-resolved document for the turn, it edits THAT document.
    seed();
    const bound = await run({ ...targetedPatch, id: fabricated }, { projectId: PROJECT, turnArtifactId: V01_ID });
    expect(bound.metadata?.notApplied, bound.content).toBeUndefined();
    expect(bound.metadata?.artifactId).toBe(V01_ID);
  });

  it('an artifact of another project cannot be edited', async () => {
    artifacts.push({ id: OTHER_ARTIFACT, projectId: OTHER, title: 'Annað skjal', artifactType: 'freeform_professional', status: 'draft', currentRevisionId: 'rev_other', currentRevisionNumber: 1 });
    revisions.push({ id: 'rev_other', artifactId: OTHER_ARTIFACT, revisionNumber: 1, title: 'Annað skjal', blocks: [{ id: 'x', type: 'paragraph', text: 'x' }], sourceManifest: [] });
    const res = await run({ id: OTHER_ARTIFACT, ops: [{ op: 'set_title', title: 'Hacked' }] }, { projectId: PROJECT, projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'Ölgerðin' } });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/different project/i);
    expect(artifacts.find((a) => a.id === OTHER_ARTIFACT)!.title).toBe('Annað skjal');
  });
});

// ── The claim boundary ───────────────────────────────────────────────────────

describe('claimCheck stays the deterministic truth boundary', () => {
  const FABRICATED = `Ég hef uppfært verkvöruna "${V01_TITLE}" með nýjum kafla 11.
Artifact ID: art_27145930-f856-4c0f-a419-a2d5015752e7
Revision: 03
Heildarfjöldi blokka: 24
Allar breytingar eru nú aðgengilegar í verkvörunni.`;

  it('a prose-only success claim with no edit_artifact is corrected as a fabrication', () => {
    const verdict = checkTurnClaim({
      intent: classifyTurn(IS_REQUEST),
      userMessage: IS_REQUEST,
      modelText: FABRICATED,
      appliedTools: [],
      executedTools: [],
    });
    expect(verdict.fabricated).toBe(true);
  });

  it('the same words are NOT a fabrication once a write really applied', () => {
    const verdict = checkTurnClaim({
      intent: classifyTurn(IS_REQUEST),
      userMessage: IS_REQUEST,
      modelText: FABRICATED,
      appliedTools: ['edit_artifact'],
      appliedWrites: [{ tool: 'edit_artifact', reference: V01_ID }] as any,
      executedTools: ['edit_artifact'],
    });
    expect(verdict.fabricated).toBe(false);
  });

  it('the verified confirmation is built from the tool result, never model prose', () => {
    const resultText = `Bætti við 2 blokkum. Revision 2 saved (13 blocks) in "${V01_TITLE}". Artifact ID: ${V01_ID}`;
    const good = buildVerifiedConfirmation('edit_artifact', { id: V01_ID }, resultText, { artifactId: V01_ID });
    expect(good?.text).toMatch(/Artifact updated/);
    expect(good?.text).toContain(V01_TITLE);
    // A refused edit earns nothing.
    expect(buildVerifiedConfirmation('edit_artifact', { id: V01_ID }, 'Refused. Nothing was changed.', { notApplied: true })).toBeNull();
  });
});

// ── INVESTIGATION C: no duplicate artifact, no title-simulated revision ──────

const runTool = async (name: string, args: Record<string, unknown>, context: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute(
    { name, args } as any,
    { mutationAuthority: testAuthority(['create_artifact', 'edit_artifact', 'publish_artifact']), ...context } as any
  );
};

const createArgs = (over: Record<string, unknown> = {}) => ({
  title: V01_TITLE,
  artifactType: 'freeform_professional',
  blocks: [
    { id: 'ch1', type: 'heading', level: 1, text: V01_TITLE },
    { id: 'cp1', type: 'paragraph', text: '11. Ráðlögð meðhöndlun.' },
  ],
  ...over,
});

describe('a create may not substitute for an edit of an existing document', () => {
  it('the real duplicate: a titled create with "(Rev 02)" is refused, and nothing is created', async () => {
    const res = await runTool(
      'create_artifact',
      createArgs({ title: `${V01_TITLE} (Rev 02)`, artifactType: 'freeform_professional' }),
      { projectId: PROJECT, rawUserMessage: IS_REQUEST }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/did not create a second document/i);
    expect(res.content).toContain(V01_ID);
    expect(artifacts.length).toBe(1);
    expect(invoke).not.toHaveBeenCalledWith('artifact_create', expect.anything());
  });

  it('a create whose title carries a revision suffix matching an existing document is refused', () => {
    const verdict = createSubstitutesExistingArtifact(`${V01_TITLE} (Rev 02)`, 'Vista sem nýja útgáfu.', [summary() as any]);
    expect(verdict.refuse).toBe(true);
    expect(verdict.reason).toBe('revision-suffix-title');
    expect(verdict.target?.id).toBe(V01_ID);
    // "(Revision 2)" and "v2" are the same defect.
    expect(createSubstitutesExistingArtifact(`${V01_TITLE} (Revision 2)`, 'x', [summary() as any]).refuse).toBe(true);
    expect(createSubstitutesExistingArtifact(`${V01_TITLE} v2`, 'x', [summary() as any]).refuse).toBe(true);
  });

  it('an explicit request for a NEW / separate document is always allowed', async () => {
    const res = await runTool(
      'create_artifact',
      createArgs({ title: 'Önnur verkvara' }),
      { projectId: PROJECT, rawUserMessage: 'Búðu til nýja verkvöru um niðurrif.' }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(artifacts.length).toBe(2);
    // …and a copy request naming the existing title is allowed too.
    expect(createSubstitutesExistingArtifact('Afrit af V01', `Búðu til afrit af ${V01_TITLE}.`, [summary() as any]).refuse).toBe(false);
  });

  it('a create naming the existing document is refused; an unrelated create is not', () => {
    expect(createSubstitutesExistingArtifact(V01_TITLE, `Uppfærðu ${V01_TITLE}`, [summary() as any]).refuse).toBe(true);
    const unrelated = summary({ id: 'art_x', title: 'Framkvæmdaáætlun' });
    expect(
      createSubstitutesExistingArtifact('Gátlisti um öryggi', 'Búðu til gátlista um öryggi.', [v01() as any, unrelated as any]).refuse
    ).toBe(false);
  });
});

const v01 = () => summary();

describe('two same-title artifacts are never guessed between', () => {
  it('an exact-title reference that matches two artifacts is ambiguous', () => {
    const a = summary({ id: 'art_a1', currentRevisionId: 'rev_a1' });
    const b = summary({ id: 'art_a2', currentRevisionId: 'rev_a2' });
    const resolution = resolveArtifactTarget([a, b] as any, V01_TITLE);
    expect(resolution.kind).toBe('ambiguous');
  });

  it('the executor binds to the turn document when the title is ambiguous and the app resolved one', async () => {
    const a = summary({ id: 'art_a1', currentRevisionId: 'rev_a1' });
    const b = summary({ id: 'art_a2', currentRevisionId: 'rev_a2' });
    artifacts = [a, b];
    revisions = [
      { id: 'rev_a1', artifactId: 'art_a1', revisionNumber: 1, title: V01_TITLE, blocks: originalBlocks(), sourceManifest: [] },
      { id: 'rev_a2', artifactId: 'art_a2', revisionNumber: 1, title: V01_TITLE, blocks: originalBlocks(), sourceManifest: [] },
    ];
    const res = await run(
      { ops: [{ op: 'set_title', title: 'Nýr titill' }], targetName: V01_TITLE },
      { projectId: PROJECT, turnArtifactId: 'art_a2' }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(res.metadata?.artifactId).toBe('art_a2');
    expect(artifacts.find((x) => x.id === 'art_a1')!.title).toBe(V01_TITLE);
    expect(artifacts.find((x) => x.id === 'art_a2')!.title).toBe('Nýr titill');
  });
});

describe('type stability and restore', () => {
  it('editing an artifact never changes its type', async () => {
    const before = artifacts[0].artifactType;
    const res = await run(targetedPatch, { projectId: PROJECT });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(artifacts[0].artifactType).toBe(before);
    expect(artifacts[0].artifactType).toBe('freeform_professional');
  });

  it('restore appends a new revision to the SAME artifact, never a new artifact', async () => {
    await run(targetedPatch, { projectId: PROJECT });
    const { artifactService } = await import('../lib/artifacts/service');
    const restored = await artifactService.restoreRevision(V01_ID, 'rev_1', 'user');
    expect(restored.summary.id).toBe(V01_ID);
    expect(restored.summary.currentRevisionNumber).toBe(3);
    expect(artifacts.length).toBe(1);
  });
});
