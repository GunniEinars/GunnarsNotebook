/**
 * v3.79.23 P0-A — the CHAT-origin artifact edit/publish authority.
 *
 * The pilot's primary product flow: the user has a work product on screen, asks
 * Atlas to change it, and Atlas edits the CORRECT document. The mutation gate
 * refused `edit_artifact` / `publish_artifact` because the artifact register's
 * chat grant was create-only, and the model was told to use a tool it could not
 * be authorised for.
 *
 * These tests deliberately build the authority the way `agentController` does —
 * the register resolver plus `resolveArtifactMutationGrants`, merged into a real
 * `createChatMutationAuthority` — and then exercise the real `authorizeMutation`
 * gate and the real `toolExecutor.execute`. There is NO `testAuthority`
 * substitute here: the point of the checkpoint is that the REAL path authorises
 * the resolved document and refuses every other.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  authorizeMutation,
  createChatMutationAuthority,
  type TurnMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import {
  resolveChatMutationAuthority,
  resolveArtifactMutationGrants,
  type ArtifactDocumentOp,
} from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const OTHER_PROJECT = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_e2e_1';
const OTHER_ARTIFACT = 'art_e2e_2';

const fixtureBlocks = () => [
  { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
  { id: 'p1', type: 'paragraph', text: 'Kanna aðstæður.' },
  { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Slökkva á rafmagni', checked: false }] },
];

let state: { revisionNumber: number; revisionId: string; blocks: any[]; title: string };

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
    case 'project_list':
      return [
        { id: PROJECT, name: 'Alpha', status: 'active', lifecycle: 'active' },
        { id: OTHER_PROJECT, name: 'Beta', status: 'active', lifecycle: 'active' },
      ];
    case 'project:get':
    case 'project_get':
      return { id: PROJECT, name: 'Alpha', status: 'active', lifecycle: 'active', metadata: {} };
    case 'artifact_list':
      return [
        {
          id: ARTIFACT,
          projectId: PROJECT,
          title: state.title,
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
    case 'artifact_update_publications':
    case 'artifact_publication_list':
      return [];
    case 'task_list':
    case 'rfi_list':
    case 'risk_list':
      return [];
    default:
      return [];
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  state = { revisionNumber: 1, revisionId: 'rev_1', blocks: fixtureBlocks(), title: 'Framkvæmdaáætlun' };
  invoke.mockClear();
});

/** Exactly what agentController builds for a document turn. */
const authorityFor = (
  message: string,
  doc: { artifactId?: string; projectId?: string; documentOps: ArtifactDocumentOp[] },
  projectBinding = PROJECT
): TurnMutationAuthority => {
  const registerGrants = resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId: projectBinding },
    entityResolution: [],
    turnIdentity: 'turn_test',
  });
  const artifactGrants = resolveArtifactMutationGrants({
    resolvedArtifactTarget: doc.artifactId ? { artifactId: doc.artifactId, projectId: doc.projectId } : undefined,
    documentOps: doc.documentOps,
    projectBinding,
    userMessage: message,
  });
  return createChatMutationAuthority({
    turnId: 'turn_test',
    projectBinding,
    grants: [...registerGrants, ...artifactGrants],
  });
};

const ctx = (message: string, authority: TurnMutationAuthority) =>
  ({
    rawUserMessage: message,
    projectId: PROJECT,
    projectScope: { kind: 'trusted' as const, projectId: PROJECT, projectName: 'Alpha' },
    mutationAuthority: authority,
  }) as any;

const wasWritten = (command: string) => invoke.mock.calls.some(([c]) => c === command);

describe('P0-A — the resolved document is authorised for edit', () => {
  it('allows edit_artifact on the EXACT resolved id (real gate)', () => {
    const auth = authorityFor('Breyttu kaflanum í skjalinu.', {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      documentOps: ['edit'],
    });
    const r = authorizeMutation({ name: 'edit_artifact', args: { id: ARTIFACT } }, { mutationAuthority: auth });
    expect(r.allowed).toBe(true);
  });

  it('refuses edit_artifact on a DIFFERENT document', () => {
    const auth = authorityFor('Breyttu kaflanum í skjalinu.', {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      documentOps: ['edit'],
    });
    const r = authorizeMutation({ name: 'edit_artifact', args: { id: OTHER_ARTIFACT } }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses edit_artifact when NO document was resolved', () => {
    const auth = authorityFor('Breyttu kaflanum í skjalinu.', { documentOps: ['edit'] });
    const r = authorizeMutation({ name: 'edit_artifact', args: { id: ARTIFACT } }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses an edit of a document in ANOTHER project', () => {
    const auth = authorityFor('Breyttu kaflanum í skjalinu.', {
      artifactId: ARTIFACT,
      projectId: OTHER_PROJECT,
      documentOps: ['edit'],
    });
    const r = authorizeMutation({ name: 'edit_artifact', args: { id: ARTIFACT } }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses an absent target (no id on the call)', () => {
    const auth = authorityFor('Breyttu kaflanum í skjalinu.', {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      documentOps: ['edit'],
    });
    const r = authorizeMutation({ name: 'edit_artifact', args: {} }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });
});

describe('P0-A — publish is resolved separately', () => {
  it('refuses publish_artifact on an EDIT-ONLY turn', () => {
    const auth = authorityFor('Breyttu kaflanum í skjalinu.', {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      documentOps: ['edit'],
    });
    const r = authorizeMutation({ name: 'publish_artifact', args: { id: ARTIFACT } }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('allows an explicitly authorised publish', () => {
    const auth = authorityFor('Gefðu út skjalið.', {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      documentOps: ['publish'],
    });
    const r = authorizeMutation({ name: 'publish_artifact', args: { id: ARTIFACT } }, { mutationAuthority: auth });
    expect(r.allowed).toBe(true);
  });

  it('a publish grant does NOT authorise an edit (families stay separate)', () => {
    const auth = authorityFor('Gefðu út skjalið.', {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      documentOps: ['publish'],
    });
    const r = authorizeMutation({ name: 'edit_artifact', args: { id: ARTIFACT } }, { mutationAuthority: auth });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });
});

describe('P0-A — the document grant cannot reach a project register', () => {
  it('an edit turn cannot create an RFI', () => {
    const auth = authorityFor('Breyttu kaflanum í skjalinu.', {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      documentOps: ['edit'],
    });
    const r = authorizeMutation(
      { name: 'create_rfi', args: { projectId: PROJECT, subject: 'x' } },
      { mutationAuthority: auth }
    );
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });
});

describe('P0-A — through the REAL executor', () => {
  it('applies a small edit to the resolved document, and reads it back', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const message = 'Merktu liðinn sem búinn.';
    const auth = authorityFor(message, { artifactId: ARTIFACT, projectId: PROJECT, documentOps: ['edit'] });
    const res = await toolExecutor.execute(
      {
        name: 'edit_artifact',
        args: {
          id: ARTIFACT,
          ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }],
        },
      } as any,
      ctx(message, auth)
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasWritten('artifact_update')).toBe(true);
    expect(state.revisionNumber).toBe(2);
    expect(res.content).toMatch(/Revision 2/);
  });

  it('refuses the WRONG document before any artifact write, with the contract sentence', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const message = 'Merktu liðinn sem búinn.';
    const auth = authorityFor(message, { artifactId: ARTIFACT, projectId: PROJECT, documentOps: ['edit'] });
    const res = await toolExecutor.execute(
      {
        name: 'edit_artifact',
        args: {
          id: OTHER_ARTIFACT,
          ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }],
        },
      } as any,
      ctx(message, auth)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(wasWritten('artifact_update')).toBe(false);
    expect(state.revisionNumber).toBe(1);
    expect(res.content.trim().endsWith('Nothing was changed.')).toBe(true);
  });

  it('refuses publish on an edit-only turn through the executor, changing nothing', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const message = 'Merktu liðinn sem búinn.';
    const auth = authorityFor(message, { artifactId: ARTIFACT, projectId: PROJECT, documentOps: ['edit'] });
    const res = await toolExecutor.execute(
      { name: 'publish_artifact', args: { id: ARTIFACT } } as any,
      ctx(message, auth)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(wasWritten('artifact_publish_commit')).toBe(false);
    expect(res.content.trim().endsWith('Nothing was changed.')).toBe(true);
  });

  it('a valid publish pass the GATE (reaches the handler; not a WRITE_NOT_AUTHORIZED refusal)', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const message = 'Gefðu út skjalið.';
    const auth = authorityFor(message, { artifactId: ARTIFACT, projectId: PROJECT, documentOps: ['publish'] });
    const res = await toolExecutor.execute(
      { name: 'publish_artifact', args: { id: ARTIFACT } } as any,
      ctx(message, auth)
    );
    // The gate authorised it: whatever the handler then did, the outcome is NOT
    // a mutation-authority refusal.
    expect(res.metadata?.mutationAuthority).toBeUndefined();
    expect(res.metadata?.outcomeCode).not.toBe('WRITE_NOT_AUTHORIZED');
  });
});
