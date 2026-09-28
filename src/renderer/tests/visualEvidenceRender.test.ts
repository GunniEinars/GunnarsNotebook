/**
 * 3.79.0 — visual evidence in the render model, the HTML view and the DOCX.
 *
 * Proves the publication contract:
 *   • the ACTUAL resolved image reaches the DOCX as a real `word/media/*` part
 *     with a drawing in `word/document.xml` and a relationship — verified by
 *     unzipping the produced bytes, never by file name or size;
 *   • two images publish in document order, each with its own caption;
 *   • a source that is unavailable or has CHANGED refuses publication BEFORE
 *     anything is stored — the chosen policy (acceptance contract §10), because
 *     a silently incomplete evidence report is worse than no report;
 *   • the HTML view shows the verified bytes, and an honest marker otherwise;
 *   • nothing renders a filesystem path or raw base64 as text.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_visual_1';
const REVISION = 'rev_visual_1';

/** Two REAL 4×4 PNGs — distinct bytes, so each image must become its own
 * `word/media` part (docx deduplicates identical parts). */
const PNG_WEST =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGM4oaEBRwzEcQDRQxGBSNLB6wAAAABJRU5ErkJggg==';
const PNG_EAST =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGOQszkBRwzEcQDM4xIhBMI9HwAAAABJRU5ErkJggg==';
const SHA_WEST = 'a'.repeat(64);
const SHA_EAST = 'b'.repeat(64);

const visualBlock = (id: string, sourceId: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'visual_evidence',
  sourceType: 'source',
  sourceId,
  ...extra,
});

const blocks = () => [
  { id: 'h1', type: 'heading', level: 1, text: 'Ástand' },
  visualBlock('v1', 'doc-west', { caption: 'Sprunga í vesturvegg', viewLabel: 'Vestur', contentSha256: SHA_WEST, imageFormat: 'png', imageWidth: 1200, imageHeight: 900 }),
  { id: 'p1', type: 'paragraph', text: 'Myndin sýnir sprungu.' },
  visualBlock('v2', 'doc-east', { caption: 'Raki í austurvegg', viewLabel: 'Austur', contentSha256: SHA_EAST, imageFormat: 'png', imageWidth: 900, imageHeight: 1200 }),
];

let visualsAvailable = true;
let changedSha = false;
let commitCalls = 0;
let committed: any = null;
let docs = new Map<string, { projectIds: string[] }>();
let resolveCalls: Array<{ sourceId: string; projectId: string }> = [];

const resolutionFor = (sourceId: string) => {
  if (!visualsAvailable) {
    return { status: 'unavailable', code: 'missing_file', reason: 'The original image file is no longer where it was uploaded from.' };
  }
  const sha = changedSha ? 'c'.repeat(64) : sourceId === 'doc-west' ? SHA_WEST : SHA_EAST;
  return {
    status: 'ok',
    sourceId,
    projectId: PROJECT,
    knowledgeBaseId: 'kb1',
    name: sourceId === 'doc-west' ? 'wall-west.png' : 'wall-east.png',
    format: 'png',
    width: 1200,
    height: 900,
    bytes: 60_000,
    sha256: sha,
    ingestedVision: true,
    visionModel: 'qwen3-vl:4b-instruct',
    presentation: {
      base64: sourceId === 'doc-west' ? PNG_WEST : PNG_EAST,
      format: 'png',
      width: 1200,
      height: 900,
      bytes: 1234,
    },
  };
};

const detail = () => ({
  summary: {
    id: ARTIFACT,
    projectId: PROJECT,
    title: 'Ástandsskoðun — vesturveggur',
    artifactType: 'freeform_professional',
    status: committed ? 'published' : 'draft',
    publishedDocumentId: committed ? committed.documentId : '',
    currentRevisionNumber: 1,
    currentRevisionId: REVISION,
    lastPublicationLabel: committed ? '01' : '',
  },
  revision: {
    id: REVISION,
    artifactId: ARTIFACT,
    revisionNumber: 1,
    title: 'Ástandsskoðun — vesturveggur',
    blocks: blocks(),
    changeSummary: 'Initial version',
    sourceManifest: [
      { sourceType: 'source', sourceId: 'doc-west', note: 'included as visual evidence', visual: { contentSha256: SHA_WEST, format: 'png', width: 1200, height: 900, analysis: 'ingest_vision', visionModel: 'qwen3-vl:4b-instruct' } },
    ],
  },
  publications: committed ? [committed.publication] : [],
});

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'artifact_get':
      return detail();
    case 'project_get':
      return { id: PROJECT, name: 'Menningarhúsið', projectNr: '25150001' };
    case 'project_get_linked_knowledge_bases':
      return [{ id: 'kb_linked', name: 'Skjöl — Menningarhúsið' }];
    case 'knowledgebase_document_scope': {
      const doc = docs.get(String(args.docId));
      return { found: Boolean(doc), knowledgeBaseId: 'kb1', projectIds: doc?.projectIds ?? [], name: 'wall.png' };
    }
    case 'knowledgebase_resolve_visual_source': {
      resolveCalls.push({ sourceId: String(args.sourceId), projectId: String(args.projectId) });
      return resolutionFor(String(args.sourceId));
    }
    case 'artifact_publish_commit': {
      commitCalls += 1;
      const fileName = `${args.data.fileStem} ${args.data.expectedDocumentRevision}.docx`;
      committed = {
        documentId: 'doc1',
        fileName,
        libraryPath: `C:/lib/${args.data.knowledgeBaseId}/${fileName}`,
        publication: {
          id: 'pub1',
          artifactId: ARTIFACT,
          revisionId: REVISION,
          revisionNumber: 1,
          documentRevision: args.data.expectedDocumentRevision,
          documentId: 'doc1',
          format: 'docx',
          fileName,
          bytes: Math.floor((args.data.base64Content.length * 3) / 4),
        },
      };
      return committed;
    }
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  visualsAvailable = true;
  changedSha = false;
  commitCalls = 0;
  committed = null;
  resolveCalls = [];
  docs = new Map([
    ['doc-west', { projectIds: [PROJECT] }],
    ['doc-east', { projectIds: [PROJECT] }],
  ]);
  invoke.mockClear();
});

async function modelFor(blockList = blocks()) {
  const { buildRenderModel } = await import('../lib/artifacts/renderModel');
  return buildRenderModel({
    summary: { ...detail().summary, blocks: undefined } as any,
    revision: { ...detail().revision, blocks: blockList } as any,
    project: { id: PROJECT, name: 'Menningarhúsið', projectNr: '25150001' },
    blocks: blockList as any,
    language: 'is',
    documentRevision: '01',
  });
}

describe('buildRenderModel / resolveVisualBlocks', () => {
  it('resolves every visual block through the canonical resolver, with its project', async () => {
    const model = await modelFor();
    expect(model.visuals?.get('v1')?.kind).toBe('ok');
    expect(model.visuals?.get('v2')?.kind).toBe('ok');
    expect(resolveCalls).toEqual([
      { sourceId: 'doc-west', projectId: PROJECT },
      { sourceId: 'doc-east', projectId: PROJECT },
    ]);
  });

  it('a source that no longer verifies is `unavailable` — not a substitute', async () => {
    visualsAvailable = false;
    const model = await modelFor();
    expect(model.visuals?.get('v1')?.kind).toBe('unavailable');
  });

  it('a revision whose stored hash differs from the current bytes is `changed`', async () => {
    changedSha = true;
    const model = await modelFor();
    expect(model.visuals?.get('v1')?.kind).toBe('changed');
  });
});

describe('the HTML view', () => {
  it('renders the actual verified image and its caption', async () => {
    const { renderVerkisHtml } = await import('../lib/artifacts/renderModel');
    const html = renderVerkisHtml(await modelFor());
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('Vestur — Sprunga í vesturvegg');
    expect(html).toContain('Austur — Raki í austurvegg');
    // Never a path, never raw base64 as TEXT (a data URL in `src` is the image).
    expect(html).not.toMatch(/C:\\|file:\/\//);
    expect(html).not.toMatch(/>[^<]*iVBOR/);
  });

  it('shows an honest marker when the image is unavailable — never a different image', async () => {
    visualsAvailable = false;
    const { renderVerkisHtml } = await import('../lib/artifacts/renderModel');
    const html = renderVerkisHtml(await modelFor());
    expect(html).toContain('ekki tiltæk');
    expect(html).not.toContain('data:image/png;base64,');
  });

  it('shows the changed marker rather than the new bytes', async () => {
    changedSha = true;
    const { renderVerkisHtml } = await import('../lib/artifacts/renderModel');
    const html = renderVerkisHtml(await modelFor());
    expect(html).toContain('hefur breyst');
    expect(html).not.toContain('data:image/png;base64,');
  });
});

describe('the DOCX', () => {
  it('embeds both images as real media parts, in document order, with captions', async () => {
    const JSZip = (await import('jszip')).default;
    const { buildArtifactDocx } = await import('../lib/artifacts/publish');
    const blob = await buildArtifactDocx(await modelFor());
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    const media = Object.keys(zip.files).filter((name) => name.startsWith('word/media/') && !zip.files[name].dir);
    // The Verkís logo is also a media part; what must be present is the EXACT
    // bytes of both source images — the strongest "correct image embedded" proof.
    const embedded = await Promise.all(
      media.map(async (name) => Buffer.from(await zip.file(name)!.async('uint8array')).toString('base64'))
    );
    expect(embedded).toContain(PNG_WEST);
    expect(embedded).toContain(PNG_EAST);

    const xml = await zip.file('word/document.xml')!.async('string');
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    expect(xml).toMatch(/<w:drawing>/);
    expect(xml).toContain('Sprunga í vesturvegg');
    expect(xml).toContain('Raki í austurvegg');
    // Every image relationship resolves to a real media part.
    const relTargets = [...rels.matchAll(/Target="media\/([^"]+)"/g)].map((m) => m[1]);
    expect(relTargets.length).toBeGreaterThanOrEqual(2);
    for (const target of relTargets) {
      expect(zip.file(`word/media/${target}`)).toBeTruthy();
    }
    // Document order: west before east.
    expect(xml.indexOf('Sprunga í vesturvegg')).toBeLessThan(xml.indexOf('Raki í austurvegg'));
    // The transformation preserves the aspect ratio (1200×900 → 4:3).
    const extent = xml.match(/<wp:extent cx="(\d+)" cy="(\d+)"/);
    expect(extent, 'a drawing extent must exist').toBeTruthy();
    const cx = Number(extent![1]);
    const cy = Number(extent![2]);
    expect(cx / cy).toBeCloseTo(4 / 3, 1);
    // Inside the A4 text column: ≤ 17 cm ≈ 6 048 000 EMU.
    expect(cx).toBeLessThanOrEqual(6_048_000);
  });

  it('publishArtifact REFUSES when required evidence cannot be resolved, storing nothing', async () => {
    visualsAvailable = false;
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/myndgögn|image evidence/i);
    expect(outcome.message).toMatch(/Nothing was changed\.$/);
    expect(commitCalls).toBe(0);
  });

  it('publishArtifact REFUSES when the stored bytes are no longer the referenced evidence', async () => {
    changedSha = true;
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/breyst|changed/);
    expect(commitCalls).toBe(0);
  });

  it('publishArtifact proceeds when every image verifies', async () => {
    const { publishArtifact } = await import('../lib/artifacts/publish');
    const outcome = await publishArtifact({ artifactId: ARTIFACT, format: 'docx' });
    expect(outcome.ok).toBe(true);
    expect(commitCalls).toBe(1);
  });
});

describe('source project scope (Capability 3)', () => {
  it('a source from ANOTHER project resolves as other-project — its name is not shown', async () => {
    docs.set('doc-west', { projectIds: ['some-other-project'] });
    const { resolveReferences, referenceKey } = await import('../lib/artifacts/renderModel');
    const map = await resolveReferences(blocks() as any, PROJECT);
    const west = map.get(referenceKey('source', 'source', 'doc-west'));
    expect(west?.status).toBe('other-project');
  });

  it('a source from an UNLINKED notebook is not resolvable in the artifact either', async () => {
    docs.set('doc-west', { projectIds: [] });
    const { resolveReferences, referenceKey } = await import('../lib/artifacts/renderModel');
    const map = await resolveReferences(blocks() as any, PROJECT);
    expect(map.get(referenceKey('source', 'source', 'doc-west'))?.status).toBe('other-project');
  });

  it('validateModelReferences refuses a visual block whose source is not in the project', async () => {
    docs.set('doc-west', { projectIds: ['some-other-project'] });
    const { validateModelReferences } = await import('../lib/artifacts/renderModel');
    const issue = await validateModelReferences([visualBlock('v1', 'doc-west')] as any, PROJECT);
    expect(issue).toBeTruthy();
    expect(issue).toMatch(/another project|other/i);
  });

  it('a guessed/nonexistent source id is REFUSED with a missing message', async () => {
    docs.delete('doc-west');
    const { validateModelReferences } = await import('../lib/artifacts/renderModel');
    const issue = await validateModelReferences([visualBlock('v1', 'doc-west')] as any, PROJECT);
    expect(issue).toBeTruthy();
    expect(issue).toMatch(/no such record|not in this project/i);
  });
});
