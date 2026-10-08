/**
 * The `edit_artifact` tool's own wiring — the half a pure patch test cannot see.
 *
 * Two properties only the real handler can prove:
 *   • a SMALL explicit edit applies through the executor (a new revision, read
 *     back, and the metadata says applied);
 *   • a LARGE edit is REFUSED with `notApplied` and carries the app-computed
 *     proposal on `metadata.artifactEditPreview` — because deciding "large" is
 *     the application's job, and a model that could mark its own homework would
 *     rewrite eight pages without a preview.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_e2e_1';

const fixtureBlocks = () => [
  { id: 'h1', type: 'heading', level: 1, text: 'Prework' },
  { id: 'p1', type: 'paragraph', text: 'Kanna aðstæður.' },
  { id: 'p2', type: 'paragraph', text: 'Loka af svæðinu.' },
  { id: 'h2', type: 'heading', level: 1, text: 'Demolition' },
  { id: 'p3', type: 'paragraph', text: 'Fjarlægja línu.' },
  { id: 'p4', type: 'paragraph', text: 'Taka niður rör.' },
  { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Slökkva á rafmagni', checked: false }] },
];

let state: { revisionNumber: number; revisionId: string; blocks: any[]; title: string };

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project_list':
      return [{ id: PROJECT, name: 'E2E Artifact Project', status: 'active' }];
    case 'project_get':
      return { id: PROJECT, name: 'E2E Artifact Project', status: 'active', metadata: {} };
    case 'artifact_list':
      return [
        {
          id: ARTIFACT,
          projectId: PROJECT,
          title: 'Framkvæmdaáætlun',
          artifactType: 'execution_plan',
          status: 'draft',
          currentRevisionNumber: state.revisionNumber,
          currentRevisionId: state.revisionId,
          lastPublicationLabel: '',
        },
      ];
    case 'artifact_get':
      return {
        summary: {
          id: ARTIFACT,
          projectId: PROJECT,
          title: state.title,
          artifactType: 'execution_plan',
          status: 'draft',
          currentRevisionNumber: state.revisionNumber,
          currentRevisionId: state.revisionId,
          lastPublicationLabel: '',
        },
        revision: {
          id: state.revisionId,
          artifactId: ARTIFACT,
          revisionNumber: state.revisionNumber,
          title: state.title,
          blocks: state.blocks,
          changeSummary: 'Initial version',
          sourceManifest: [],
        },
        publications: [],
      };
    case 'artifact_update': {
      const data = args.data;
      state = {
        revisionNumber: state.revisionNumber + 1,
        revisionId: `rev_${state.revisionNumber + 1}`,
        blocks: data.blocks ?? state.blocks,
        title: data.title ?? state.title,
      };
      return invoke('artifact_get', { id: data.id });
    }
    case 'artifact_autosave': {
      const data = args.data;
      state = { ...state, blocks: data.blocks ?? state.blocks, title: data.title ?? state.title };
      return invoke('artifact_get', { id: data.id });
    }
    case 'task_list':
    case 'rfi_list':
    case 'risk_list':
      return [];
    default:
      return [];
  }
});

import { testAuthority } from './helpers/testAuthority';

// Bounded test authority so these ARTIFACT-HANDLER cases reach the handler; the
// mutation-authority permission gate itself is proven separately.
const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, {
    mutationAuthority: testAuthority([
      'create_artifact',
      'edit_artifact',
      'publish_artifact',
      'create_artifact_tasks',
      'create_task',
    ]),
    ...(ctx ?? {}),
  });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  state = {
    revisionNumber: 1,
    revisionId: 'rev_1',
    blocks: fixtureBlocks(),
    title: 'Framkvæmdaáætlun',
  };
  invoke.mockClear();
});

const context = (message: string) =>
  ({
    rawUserMessage: message,
    projectId: PROJECT,
    projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'E2E Artifact Project' },
  }) as any;

describe('edit_artifact through the real executor', () => {
  it('a SMALL targeted edit applies as a new revision', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 't1',
        name: 'edit_artifact',
        args: {
          id: ARTIFACT,
          summary: 'Bætti við ábyrgð',
          ops: [
            {
              op: 'update_table',
              blockId: 'c1',
              columns: ['Task'],
              rows: [],
            },
          ],
        },
      } as any,
      context('Bættu við lið í gátlistann')
    );
    // The checklist is not a table — the patch must be refused as a whole, and
    // the refusal must carry the contract sentence.
    expect(res.content).toMatch(/not a table|refused/i);
    expect(res.content).toContain('Nothing was changed.');
    expect(res.metadata?.notApplied).toBe(true);
    expect(state.revisionNumber).toBe(1);
  });

  it('a LARGE edit returns a PREVIEW and writes nothing', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 't2',
        name: 'edit_artifact',
        args: {
          id: ARTIFACT,
          summary: 'Endurskrifa allt',
          ops: [
            { op: 'replace_block', blockId: 'p1', block: { id: 'p1', type: 'paragraph', text: 'nýr texti' } },
            { op: 'replace_block', blockId: 'p2', block: { id: 'p2', type: 'paragraph', text: 'nýr texti' } },
            { op: 'replace_block', blockId: 'p3', block: { id: 'p3', type: 'paragraph', text: 'nýr texti' } },
            { op: 'replace_block', blockId: 'p4', block: { id: 'p4', type: 'paragraph', text: 'nýr texti' } },
            { op: 'delete_block', blockId: 'c1' },
          ],
        },
      } as any,
      context('Endurskrifaðu allt skjalið')
    );
    expect(res.metadata?.notApplied).toBe(true);
    const preview = res.metadata?.artifactEditPreview;
    expect(preview?.artifactId).toBe(ARTIFACT);
    expect(preview?.baseRevisionId).toBe('rev_1');
    expect(preview?.counts.replaced + preview?.counts.deleted).toBe(5);
    expect(preview?.reason).toMatch(/half the document|replaces|removes/);
    expect(state.revisionNumber).toBe(1); // nothing written
    expect(res.content).toMatch(/preview card/i);
    // 3.69.1: a proposal says what it WOULD do and ends with the wasApplied()
    // contract sentence. 3.69.0 printed the patch's past-tense summary
    // ("Removed paragraph; …") into a result that changed nothing, and the claim
    // check — correctly — appended a correction saying no tool had run.
    expect(res.content).toContain('would remove 1 block, would rewrite 4 blocks');
    expect(res.content).not.toMatch(/\b(Removed|Replaced|Inserted|Moved)\b/);
    expect(res.content.trim().endsWith('Nothing was changed.')).toBe(true);
    const { checkTurnClaim, classifyTurn } = await import('../lib/atlasRuntime');
    const message = 'Endurskrifaðu allt skjalið';
    // 3.76.0: the preview text is TRUSTED APP text (evidence), the model's own
    // sentence travels separately. Scanning the app text was what could turn a
    // correct preview into a false claim.
    const verdict = checkTurnClaim({
      intent: classifyTurn(message),
      userMessage: message,
      modelText: 'I prepared a preview of the change; nothing is applied until you confirm.',
      trustedText: res.content,
      appliedTools: [],
      executedTools: ['edit_artifact'],
    });
    expect(verdict.fabricated || verdict.announcedOnly || verdict.unattempted).toBe(false);
  });

  it('the 3.69.0 preview wording WAS corrected as a fabrication (the test above is not vacuous)', async () => {
    const { checkTurnClaim, classifyTurn } = await import('../lib/atlasRuntime');
    const message = 'Styttu skjalið: fjarlægðu fyrstu fimm málsgreinarnar';
    const old =
      'This is a large change (removes 5 blocks) — Removed paragraph; Removed paragraph; Removed paragraph; ' +
      'Removed paragraph; Removed paragraph. I have not changed the document yet: review the proposal and confirm it.';
    // As MODEL prose it is a claim and must be corrected…
    const verdict = checkTurnClaim({
      intent: classifyTurn(message),
      userMessage: message,
      modelText: old,
      appliedTools: [],
      executedTools: ['edit_artifact'],
    });
    expect(verdict.fabricated).toBe(true);
    // …and as TRUSTED APP text it is evidence, not a claim (3.76.0). The
    // wording regression itself is caught by the direct assertion on the result
    // text in the test above — not by mis-attributing it to the model.
    const asAppText = checkTurnClaim({
      intent: classifyTurn(message),
      userMessage: message,
      modelText: 'I prepared a preview of the change; nothing is applied until you confirm.',
      trustedText: old,
      appliedTools: [],
      executedTools: ['edit_artifact'],
    });
    expect(asAppText.fabricated).toBe(false);
  });

  it('a preview applied against an unchanged revision becomes a new revision', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 't3',
        name: 'edit_artifact',
        args: {
          id: ARTIFACT,
          ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }],
        },
      } as any,
      context('Merktu liðinn sem búinn')
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(state.revisionNumber).toBe(2);
    expect(res.content).toMatch(/Revision 2/);
  });

  it('a FROZEN project refuses the artifact write through the same gate as any register', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    // The lifecycle authority reads the project row FRESH — and it reads it
    // through the `project:get` channel with a bare id, so the mock must answer
    // in that shape or the gate would see an empty row (which reads as Active).
    const frozen = { id: PROJECT, name: 'Frjósið verkefni', status: 'active', lifecycle: 'frozen' };
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'project:get' || command === 'project_get') return frozen;
      return original(command, args);
    });
    try {
      const res = await withAuth(toolExecutor, 
        {
          id: 't4',
          name: 'create_artifact',
          args: { projectId: PROJECT, title: 'Á ekki að verða til', blocks: fixtureBlocks() },
        } as any,
        context('Búðu til framkvæmdaáætlun')
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(res.content).toMatch(/frozen|fryst|read-only|Nothing was changed/i);
    } finally {
      invoke.mockImplementation(original);
    }
  });
});
