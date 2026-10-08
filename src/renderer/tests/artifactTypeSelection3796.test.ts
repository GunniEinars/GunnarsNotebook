/**
 * 3.79.6 — artifact TYPE selection: the requested document, not a downstream mention.
 *
 * The real field artifact `art_be1f1c23-…` ("V01 — Úttekt á núverandi aðstæðum og
 * undirbúningur niðurrifs") is stored as type `checklist`, though it is a
 * professional existing-conditions survey. Two independent halves produced it:
 *
 *   1. THE ROUTER — `detectedType` was first-match-wins over the whole message,
 *      so any "gátlisti"/"checklist" token (a future deliverable, a negated one,
 *      or another clause entirely) hijacked the type. A survey request that ends
 *      "… verður hún notuð sem grunnur að framkvæmdaáætlun og gátlista" was
 *      routed as `execution_plan`/`checklist`, never as the professional default.
 *   2. THE EXECUTOR — the capability line told the model the type "exactly", but
 *      the model's own valid `artifactType` was honoured anyway. The byte-exact
 *      provider capture in `realSurvey3794.ts` shows the model writing
 *      `"artifactType":"checklist"` for a request the router had decided as
 *      `freeform_professional`; the executor stored the model's word.
 *
 * This file pins the requested-type rule, its negated/downstream/multi-document
 * boundaries, and the executor's authority over the type.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const captured: any[] = [];
let created: any[] = [];

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['create_artifact', 'edit_artifact']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      switch (command) {
        case 'project:list':
        case 'project_list':
          return [{ id: 'p1', name: 'Ölgerðin', lifecycle: 'active', status: 'active' }];
        case 'project:get':
        case 'project_get':
          return { id: 'p1', name: 'Ölgerðin', lifecycle: 'active', status: 'active', metadata: {} };
        case 'artifact_list':
          return created;
        case 'artifact_create': {
          captured.push(args.data);
          const id = `art_${created.length + 1}`;
          const a = { id, projectId: args.data.projectId, title: args.data.title, artifactType: args.data.artifactType, status: 'draft', currentRevisionId: `rev_${id}`, currentRevisionNumber: 1 };
          created.push(a);
          return { summary: a, revision: { id: `rev_${id}`, artifactId: id, revisionNumber: 1, title: a.title, blocks: args.data.blocks, sourceManifest: args.data.sourceManifest ?? [], changeSummary: 'Initial version' }, publications: [] };
        }
        case 'artifact_get':
          return created.find((a) => a.id === args.id) ? { summary: created.find((a) => a.id === args.id), revision: { id: created.find((a) => a.id === args.id).currentRevisionId, blocks: captured[captured.length - 1]?.blocks ?? [] }, publications: [] } : null;
        case 'task_list':
        case 'rfi_list':
        case 'risk_list':
        case 'entity_link_list':
          return [];
        default:
          return null;
      }
    },
    listen: async () => () => {},
  },
}));

import { classifyTurn } from '../lib/atlasRuntime/intent';
import { routeCapability, renderCapabilityForPrompt } from '../lib/atlasRuntime/capability';
import { SURVEY_REQUEST_IS } from './fixtures/realSurvey3794';

const typeOf = (message: string) =>
  routeCapability(message, classifyTurn(message), { projectId: 'p1' } as any).artifact?.type;

describe('the type of the REQUESTED document, not a downstream mention', () => {
  it('IS: professional survey with a future plan + checklist mention → freeform_professional', () => {
    const message = 'Búðu til úttekt á núverandi aðstæðum. Eftir yfirferð verður hún notuð sem grunnur að framkvæmdaáætlun og gátlista.';
    expect(typeOf(message)).toBe('freeform_professional');
  });

  it('IS: survey with a NEGATED checklist → freeform_professional', () => {
    expect(typeOf('Búðu til úttektina. Ekki búa til gátlista ennþá.')).toBe('freeform_professional');
  });

  it('EN: existing-conditions survey with a future checklist → freeform_professional', () => {
    expect(typeOf('Create an existing-conditions survey. We will create the checklist later.')).toBe('freeform_professional');
  });

  it('EN: "Create the survey, not the checklist." → freeform_professional', () => {
    expect(typeOf('Create the survey, not the checklist.')).toBe('freeform_professional');
  });

  it('an explicit checklist request is still a checklist (IS + EN)', () => {
    expect(typeOf('Búðu til gátlista.')).toBe('checklist');
    expect(typeOf('Create a checklist.')).toBe('checklist');
  });

  it('"both a survey and a checklist" is NOT collapsed into one artifact (3.79.6 follow-up)', () => {
    // Two distinct work products in one create request. The one-artifact path
    // cannot honour them, so the app asks which single document to create — it
    // must never pick the first/last keyword, merge them into one freeform, or
    // guess. (3.79.6 initially collapsed this to `freeform_professional`; the
    // independent review rejected that as unacceptable product semantics.)
    const message = 'Búðu til bæði úttekt og gátlista.';
    const decision = routeCapability(message, classifyTurn(message), { projectId: 'p1' } as any);
    expect(decision.target).toBe('ask_clarification');
    expect(decision.artifact).toBeUndefined();
  });

  it('the REAL survey fixture routes to the professional type (it was stored as checklist)', () => {
    expect(typeOf(SURVEY_REQUEST_IS)).toBe('freeform_professional');
    const line = renderCapabilityForPrompt(
      routeCapability(SURVEY_REQUEST_IS, classifyTurn(SURVEY_REQUEST_IS), { projectId: 'p1' } as any),
      'cloud'
    );
    expect(line).toContain('artifactType: "freeform_professional"');
    expect(line).not.toContain('artifactType: "checklist"');
  });
});

describe('the app-decided type is authoritative at the executor', () => {
  const noop = async () => undefined;
  const runCreate = async (args: Record<string, unknown>, context: Record<string, unknown>) => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    return withAuth(toolExecutor, { name: 'create_artifact', args } as any, context as any);
  };
  const blocks = [
    { id: 'h', type: 'heading', level: 1, text: 'Úttekt á núverandi aðstæðum' },
    { id: 'p', type: 'paragraph', text: 'Samantekt athugana.' },
  ];

  beforeEach(() => {
    captured.length = 0;
    created = [];
    void noop;
  });

  it('a model-supplied "checklist" cannot override the decided "freeform_professional" (the field bug)', async () => {
    const res = await runCreate(
      { title: 'Úttekt á núverandi aðstæðum og undirbúningur niðurrifs', artifactType: 'checklist', blocks },
      { projectId: 'p1', turnArtifactType: 'freeform_professional' }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(created[0].artifactType).toBe('freeform_professional');
    expect(captured[0].artifactType).toBe('freeform_professional');
  });

  it('the app decides "checklist" and a model writing another type does not change it', async () => {
    const res = await runCreate(
      { title: 'Gátlisti fyrir niðurrif', artifactType: 'freeform_professional', blocks },
      { projectId: 'p1', turnArtifactType: 'checklist' }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(created[0].artifactType).toBe('checklist');
  });

  it('without a decided type the caller\'s valid type is honoured (workspace / non-turn callers)', async () => {
    const res = await runCreate(
      { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks },
      { projectId: 'p1' }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(created[0].artifactType).toBe('execution_plan');
  });

  it('an unknown type is still refused with the valid values', async () => {
    const res = await runCreate(
      { title: 'X', artifactType: 'nonsense', blocks },
      { projectId: 'p1' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/not an artifact type/i);
  });
});
