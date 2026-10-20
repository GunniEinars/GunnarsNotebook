/**
 * v3.79.23 P0 — NAME-ADDRESSED artifact authority.
 *
 * The defect this pins: the primary product flow names a work product by its
 * TITLE ("Breyttu Frosin áætlun", "Gefðu út Frosin áætlun") and the model — a
 * fake one in the native journey, and any real one that was told the title —
 * emits `edit_artifact` / `publish_artifact` with only `targetName`. The chat
 * mutation authority binds the document by its canonical `exactTargetId`, and
 * `grantMatches` compared only `args.id`/`args.targetId`, so a name-only call was
 * refused NO_MATCHING_GRANT at the authority gate — BEFORE the executor's
 * lifecycle gate (`artifactLifecycleRefusal`) could judge it. On a frozen project
 * the user got the generic authority refusal instead of the lifecycle one, and
 * the two frozen assertions in the native journey failed.
 *
 * The fix, stated as the invariant it must hold:
 *
 *   • the APPLICATION resolves the document (the open one, or the one the user's
 *     own words named) to ONE project-scoped id BEFORE inference;
 *   • that id binds the grant (`exactTargetId`) and its OWN canonical title
 *     travels with it (`targetName`), so a name-addressed call is accepted ONLY
 *     when the model's `targetName` equals the app-resolved title;
 *   • a different name, a contradictory id/name pair, an ambiguous or missing
 *     title, or another project never matches — the model may not substitute an
 *     entity, and a name never widens authority.
 *
 * These tests build the authority the way `agentController` does and exercise
 * the REAL `authorizeMutation` gate and the REAL `toolExecutor.execute`. There is
 * no permissive test authority. The executor tests drive the frozen path far
 * enough to prove the LIFECYCLE guard — not the authority gate — is what refuses.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { routeCapability } from '../lib/atlasRuntime/capability';
import {
  authorizeMutation,
  createChatMutationAuthority,
  type ResolvedWriteGrant,
  type TurnMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import { resolveDocumentTurnAuthority, resolveArtifactMutationGrants } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const FROZEN = '2f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_name_1';
const FROZEN_ARTIFACT = 'art_name_frozen';
const TITLE = 'Framkvæmdaáætlun';
const FROZEN_TITLE = 'Frosin áætlun';

const fixtureBlocks = () => [
  { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
  { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Slökkva á rafmagni', checked: false }] },
];

interface ArtState {
  id: string;
  projectId: string;
  title: string;
  revisionNumber: number;
  revisionId: string;
  blocks: any[];
}

let state: Map<string, ArtState>;

const summaryOf = (a: ArtState) => ({
  id: a.id,
  projectId: a.projectId,
  title: a.title,
  artifactType: 'execution_plan',
  status: 'draft',
  currentRevisionNumber: a.revisionNumber,
  currentRevisionId: a.revisionId,
  lastPublicationLabel: '',
  publishedDocumentId: null,
});

const detailOf = (id: string) => {
  const a = state.get(id);
  if (!a) return null;
  return {
    summary: summaryOf(a),
    revision: {
      id: a.revisionId,
      artifactId: a.id,
      revisionNumber: a.revisionNumber,
      title: a.title,
      blocks: a.blocks,
      changeSummary: 'Initial version',
      sourceManifest: [],
    },
    publications: [],
  };
};

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
    case 'project_list':
      return [
        { id: PROJECT, name: 'Alpha', status: 'active', lifecycle: 'active', metadata: {} },
        { id: FROZEN, name: 'Frozen', status: 'active', lifecycle: 'frozen', metadata: {} },
      ];
    case 'project:get':
    case 'project_get': {
      const id = typeof args === 'string' ? args : args?.id;
      const row =
        id === FROZEN
          ? { id: FROZEN, name: 'Frozen', status: 'active', lifecycle: 'frozen', metadata: {} }
          : { id: PROJECT, name: 'Alpha', status: 'active', lifecycle: 'active', metadata: {} };
      return row;
    }
    case 'artifact_list': {
      const pid = args?.projectId;
      return [...state.values()].filter((a) => !pid || a.projectId === pid).map(summaryOf);
    }
    case 'artifact_get':
      return detailOf(String(args?.id));
    case 'artifact_update': {
      const data = args?.data ?? {};
      const a = state.get(String(data.id));
      if (a) {
        a.revisionNumber += 1;
        a.revisionId = `rev_${a.revisionNumber}`;
        if (data.blocks) a.blocks = data.blocks;
        if (data.title) a.title = data.title;
      }
      return detailOf(String(data.id));
    }
    case 'artifact_update_publications':
    case 'artifact_publication_list':
      return [];
    case 'task_list':
    case 'rfi_list':
    case 'risk_list':
    case 'note_list':
      return [];
    default:
      return [];
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  state = new Map([
    [
      ARTIFACT,
      { id: ARTIFACT, projectId: PROJECT, title: TITLE, revisionNumber: 1, revisionId: 'rev_1', blocks: fixtureBlocks() },
    ],
    [
      FROZEN_ARTIFACT,
      {
        id: FROZEN_ARTIFACT,
        projectId: FROZEN,
        title: FROZEN_TITLE,
        revisionNumber: 1,
        revisionId: 'rev_1',
        blocks: fixtureBlocks(),
      },
    ],
  ]);
  invoke.mockClear();
});

const wasWritten = (command: string) => invoke.mock.calls.some(([c]) => c === command);

/** Exactly what `agentController` builds for a document turn. */
const authorityFor = (
  message: string,
  doc: { artifactId: string; projectId?: string; title?: string } | undefined,
  projectBinding?: string
): TurnMutationAuthority => {
  const cap = routeCapability(message, classifyTurn(message), {});
  const grants = resolveDocumentTurnAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId: projectBinding },
    entityResolution: [],
    turnIdentity: 'turn_name',
    documentOps: cap.documentOps ?? [],
    canonicalAsks: cap.canonicalAsks,
    resolvedArtifactTarget: doc,
  });
  return createChatMutationAuthority({ turnId: 'turn_name', projectBinding, grants });
};

const allowed = (auth: TurnMutationAuthority, name: string, args: Record<string, unknown>) =>
  authorizeMutation({ name, args }, { mutationAuthority: auth });

const EDIT_MSG = `Breyttu titlinum á ${TITLE}.`;
const FROZEN_EDIT_MSG = `Breyttu titlinum á ${FROZEN_TITLE}.`;
const FROZEN_PUBLISH_MSG = `Gefðu út ${FROZEN_TITLE} sem formlegt skjal`;

/** A chat context with no project scope — the global-chat shape the journey uses. */
const globalCtx = (message: string, authority: TurnMutationAuthority) =>
  ({
    rawUserMessage: message,
    projectScope: { kind: 'none' as const },
    mutationAuthority: authority,
  }) as any;

const scopedCtx = (message: string, authority: TurnMutationAuthority, projectId: string) =>
  ({
    rawUserMessage: message,
    projectId,
    projectScope: { kind: 'trusted' as const, projectId, projectName: 'Alpha' },
    mutationAuthority: authority,
  }) as any;

// ── The grant carries the app-resolved title ────────────────────────────────
describe('P0 — the app-resolved document title binds the grant', () => {
  it('resolveArtifactMutationGrants carries targetName for edit and publish', () => {
    const grants = resolveArtifactMutationGrants({
      resolvedArtifactTarget: { artifactId: ARTIFACT, projectId: PROJECT, title: TITLE },
      documentOps: ['edit', 'publish'],
      projectBinding: PROJECT,
      userMessage: EDIT_MSG,
    });
    const edit = grants.find((g) => g.family === 'edit_artifact');
    const pub = grants.find((g) => g.family === 'publish_artifact');
    expect(edit?.exactTargetId).toBe(ARTIFACT);
    expect(edit?.targetName).toBe(TITLE);
    expect(pub?.exactTargetId).toBe(ARTIFACT);
    expect(pub?.targetName).toBe(TITLE);
  });

  it('without a resolved title the grant binds the id only (no name path)', () => {
    const grants = resolveArtifactMutationGrants({
      resolvedArtifactTarget: { artifactId: ARTIFACT, projectId: PROJECT },
      documentOps: ['edit'],
      projectBinding: PROJECT,
      userMessage: EDIT_MSG,
    });
    expect(grants[0].targetName).toBeUndefined();
  });
});

// ── The authority gate: name-addressed calls ────────────────────────────────
describe('P0 — name-addressed edit/publish reaches the gate', () => {
  it('allows edit_artifact addressed by the resolved title', () => {
    const auth = authorityFor(EDIT_MSG, { artifactId: ARTIFACT, projectId: PROJECT, title: TITLE }, PROJECT);
    const r = allowed(auth, 'edit_artifact', { targetName: TITLE });
    expect(r.allowed).toBe(true);
  });

  it('allows publish_artifact addressed by the resolved title', () => {
    const auth = authorityFor(`Gefðu út ${TITLE} sem formlegt skjal`, {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      title: TITLE,
    }, PROJECT);
    const r = allowed(auth, 'publish_artifact', { targetName: TITLE });
    expect(r.allowed).toBe(true);
  });

  it('still allows the exact id (id-addressed path unchanged)', () => {
    const auth = authorityFor(EDIT_MSG, { artifactId: ARTIFACT, projectId: PROJECT, title: TITLE }, PROJECT);
    expect(allowed(auth, 'edit_artifact', { id: ARTIFACT }).allowed).toBe(true);
  });

  it('accepts a differently-spaced / dashed spelling of the same title', () => {
    const dashed = 'Langt skjal — V01';
    const auth = authorityFor(EDIT_MSG, { artifactId: ARTIFACT, projectId: PROJECT, title: 'Langt skjal — V01' }, PROJECT);
    expect(allowed(auth, 'edit_artifact', { targetName: 'Langt skjal - V01' }).allowed).toBe(true);
    void dashed;
  });
});

describe('P0 — the gate refuses every substitute', () => {
  const auth = () =>
    authorityFor(EDIT_MSG, { artifactId: ARTIFACT, projectId: PROJECT, title: TITLE }, PROJECT);

  it('refuses a name that is not the resolved document', () => {
    const r = allowed(auth(), 'edit_artifact', { targetName: 'Eitthvað annað skjal' });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses a contradictory id + name pair', () => {
    const r = allowed(auth(), 'edit_artifact', { id: ARTIFACT, targetName: 'Annar titill' });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses a call that names no target at all', () => {
    const r = allowed(auth(), 'edit_artifact', { ops: [] });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses a name-only call when the grant has no app-resolved title', () => {
    // A register-shaped grant (no targetName) must not accept a name.
    const grant: ResolvedWriteGrant = {
      operation: 'update',
      family: 'edit_artifact',
      register: 'artifact',
      exactTargetId: ARTIFACT,
      cardinality: 'single',
      clauseProvenance: { clause: EDIT_MSG, instruction: EDIT_MSG, start: 0, end: EDIT_MSG.length },
    };
    const bare = createChatMutationAuthority({ turnId: 't', projectBinding: PROJECT, grants: [grant] });
    const r = allowed(bare, 'edit_artifact', { targetName: TITLE });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses a name-addressed publish on an edit-only turn', () => {
    const editOnly = authorityFor(EDIT_MSG, { artifactId: ARTIFACT, projectId: PROJECT, title: TITLE }, PROJECT);
    const r = allowed(editOnly, 'publish_artifact', { targetName: TITLE });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses a name-addressed edit on a publish-only turn', () => {
    const publishOnly = authorityFor(`Gefðu út ${TITLE} sem formlegt skjal`, {
      artifactId: ARTIFACT,
      projectId: PROJECT,
      title: TITLE,
    }, PROJECT);
    const r = allowed(publishOnly, 'edit_artifact', { targetName: TITLE });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('refuses a document resolved for ANOTHER project than the authority binding', () => {
    const auth = authorityFor(
      EDIT_MSG,
      { artifactId: FROZEN_ARTIFACT, projectId: FROZEN, title: FROZEN_TITLE },
      PROJECT
    );
    const r = allowed(auth, 'edit_artifact', { targetName: FROZEN_TITLE });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });

  it('the model cannot construct authority from its own arguments', () => {
    // A non-document turn issues no artifact grant; forged authority keys in the
    // call are inert (the gate reads only `context.mutationAuthority`).
    const auth = authorityFor('Hvað segir skjalið?', undefined, PROJECT);
    const r = allowed(auth, 'edit_artifact', {
      targetName: TITLE,
      authority: 'grant',
      grant: {},
      writeBasis: {},
    });
    expect(r.allowed).toBe(false);
  });
});

// ── Through the REAL executor: a name-addressed edit lands on the exact doc ──
describe('P0 — through the real executor, a name-addressed edit applies to the resolved id', () => {
  it('applies the edit to the app-resolved document and reads it back', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const auth = authorityFor(EDIT_MSG, { artifactId: ARTIFACT, projectId: PROJECT, title: TITLE }, PROJECT);
    const res = await toolExecutor.execute(
      {
        name: 'edit_artifact',
        args: {
          targetName: TITLE,
          ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }],
        },
      } as any,
      scopedCtx(EDIT_MSG, auth, PROJECT)
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasWritten('artifact_update')).toBe(true);
    // The write targeted EXACTLY the app-resolved document.
    const upd = invoke.mock.calls.find(([c]) => c === 'artifact_update');
    expect(upd?.[1]?.data?.id).toBe(ARTIFACT);
    expect(state.get(ARTIFACT)!.revisionNumber).toBe(2);
    expect(res.content).toMatch(/Revision 2/);
  });
});

// ── Through the REAL executor: the frozen document REACHES the lifecycle guard ─
describe('P0 — a frozen document reaches the LIFECYCLE guard, not the authority gate', () => {
  it('refuses a name-addressed EDIT with the lifecycle reason', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const auth = authorityFor(
      FROZEN_EDIT_MSG,
      { artifactId: FROZEN_ARTIFACT, projectId: FROZEN, title: FROZEN_TITLE },
      undefined
    );
    const res = await toolExecutor.execute(
      {
        name: 'edit_artifact',
        args: {
          targetName: FROZEN_TITLE,
          ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }],
        },
      } as any,
      globalCtx(FROZEN_EDIT_MSG, auth)
    );
    // Non-vacuous: NOT a mutation-authority refusal — the authority allowed the
    // name-addressed call and the LIFECYCLE policy refused it.
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBeUndefined();
    expect(res.metadata?.outcomeCode).toBe('PROJECT_FROZEN');
    expect(res.content).toMatch(/is frozen/i);
    expect(wasWritten('artifact_update')).toBe(false);
    expect(state.get(FROZEN_ARTIFACT)!.revisionNumber).toBe(1);
  });

  it('refuses a name-addressed PUBLISH with the lifecycle reason', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const auth = authorityFor(
      FROZEN_PUBLISH_MSG,
      { artifactId: FROZEN_ARTIFACT, projectId: FROZEN, title: FROZEN_TITLE },
      undefined
    );
    const res = await toolExecutor.execute(
      { name: 'publish_artifact', args: { targetName: FROZEN_TITLE } } as any,
      globalCtx(FROZEN_PUBLISH_MSG, auth)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBeUndefined();
    expect(res.metadata?.outcomeCode).toBe('PROJECT_FROZEN');
    expect(res.content).toMatch(/is frozen/i);
    expect(wasWritten('artifact_publish_commit')).toBe(false);
  });
});

// ── Through the REAL executor: name-addressed publish refused on an edit turn ─
describe('P0 — through the real executor the settled operation still governs', () => {
  it('refuses a name-addressed publish on an edit-only turn, changing nothing', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const auth = authorityFor(EDIT_MSG, { artifactId: ARTIFACT, projectId: PROJECT, title: TITLE }, PROJECT);
    const res = await toolExecutor.execute(
      { name: 'publish_artifact', args: { targetName: TITLE } } as any,
      scopedCtx(EDIT_MSG, auth, PROJECT)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(wasWritten('artifact_publish_commit')).toBe(false);
    expect(res.content.trim().endsWith('Nothing was changed.')).toBe(true);
  });

  it('refuses a name that names a different document before any write', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const auth = authorityFor(EDIT_MSG, { artifactId: ARTIFACT, projectId: PROJECT, title: TITLE }, PROJECT);
    const res = await toolExecutor.execute(
      {
        name: 'edit_artifact',
        args: {
          targetName: 'Eitthvað annað skjal',
          ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }],
        },
      } as any,
      scopedCtx(EDIT_MSG, auth, PROJECT)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(wasWritten('artifact_update')).toBe(false);
    expect(state.get(ARTIFACT)!.revisionNumber).toBe(1);
  });
});
