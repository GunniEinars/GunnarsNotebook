/**
 * 3.79.6 (bounded follow-up) — an EXPLICIT request for TWO work products must
 * never be silently collapsed into one Artifact.
 *
 * Found by the independent adversarial review: "Create both a survey and a
 * checklist." routed to `create_artifact` as a single `freeform_professional`
 * document. The review called it "accepted behaviour" because the one-artifact
 * path cannot create two documents — but silently merging two requested work
 * products into one generic artifact is not acceptable product semantics.
 *
 * The rule this file pins (existing architecture, no new framework):
 *
 *   • two distinct work products coordinated as the objects of ONE create
 *     request → `ask_clarification`, and a write envelope that forbids EVERY
 *     artifact write (ZERO writes);
 *   • a single document — one noun, a future/downstream mention, a negation —
 *     routes exactly as before.
 *
 * The assertions cross PRODUCTION behaviour end to end: `routeCapability` →
 * `envelopeHintFor` → `deriveWriteEnvelope` → `checkWriteAuthority`, and the
 * REAL `toolExecutor.execute` with that envelope (which must refuse before any
 * `artifact_create` reaches the backend).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const created: any[] = [];

import { testAuthority } from './helpers/testAuthority';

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
          const id = `art_${created.length + 1}`;
          const a = {
            id,
            projectId: args.data.projectId,
            title: args.data.title,
            artifactType: args.data.artifactType,
            status: 'draft',
            currentRevisionId: `rev_${id}`,
            currentRevisionNumber: 1,
          };
          created.push(a);
          return {
            summary: a,
            revision: {
              id: `rev_${id}`,
              artifactId: id,
              revisionNumber: 1,
              title: a.title,
              blocks: args.data.blocks,
              sourceManifest: args.data.sourceManifest ?? [],
              changeSummary: 'Initial version',
            },
            publications: [],
          };
        }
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
import { routeCapability, envelopeHintFor } from '../lib/atlasRuntime/capability';
import { deriveWriteEnvelope, checkWriteAuthority } from '../lib/atlasRuntime/writeEnvelope';

const decide = (message: string) => {
  const intent = classifyTurn(message);
  const capability = routeCapability(message, intent, { projectId: 'p1' } as any);
  const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
  return { intent, capability, envelope };
};

const MULTI = {
  enSurveyChecklist: 'Create both a survey and a checklist.',
  isSurveyChecklist: 'Búðu til bæði úttekt og gátlista.',
  enPlanChecklist: 'Create an execution plan and a checklist.',
  isPlanChecklist: 'Búðu til framkvæmdaáætlun og gátlista.',
} as const;

describe('an explicit two-document request is never collapsed into one Artifact', () => {
  beforeEach(() => {
    created.length = 0;
  });

  it.each(Object.values(MULTI))(
    '"%s" routes to a clarification, not a silent single artifact',
    (message) => {
      const { capability } = decide(message);
      expect(capability.target).toBe('ask_clarification');
      expect(capability.multiDocument).toBe(true);
      expect(capability.artifact).toBeUndefined();
    }
  );

  it.each(Object.values(MULTI))(
    '"%s": the write envelope forbids every artifact operation',
    (message) => {
      const { envelope } = decide(message);
      for (const tool of ['create_artifact', 'edit_artifact', 'publish_artifact', 'create_artifact_tasks']) {
        const verdict = checkWriteAuthority(tool, envelope, { title: 'x' }, message);
        expect(verdict.allowed, `${tool}: ${verdict.reason}`).toBe(false);
        expect(verdict.rule).toBe('prohibited');
      }
    }
  );

  it.each(Object.values(MULTI))(
    '"%s": the real executor refuses create_artifact — ZERO writes',
    async (message) => {
      const { envelope } = decide(message);
      const { toolExecutor } = await import('../lib/toolExecutor');
      const result = await withAuth(toolExecutor, 
        {
          name: 'create_artifact',
          args: {
            projectId: 'p1',
            title: 'Úttekt',
            artifactType: 'freeform_professional',
            blocks: [{ id: 'h', type: 'heading', level: 1, text: 'X' }],
          },
        } as any,
        { projectId: 'p1', writeEnvelope: envelope, rawUserMessage: message } as any
      );
      expect(result.metadata?.notApplied, result.content).toBe(true);
      expect(result.metadata?.writeAuthority).toBe('prohibited');
      // The refusal must end with the `wasApplied()` contract sentence.
      expect(result.content).toContain('Nothing was changed.');
      // Nothing reached the backend — zero artifact rows created.
      expect(created).toHaveLength(0);
    }
  );
});

describe('single-document behaviour is unchanged', () => {
  it('EN: "Create a checklist." is a checklist', () => {
    const { capability, envelope } = decide('Create a checklist.');
    expect(capability.target).toBe('create_artifact');
    expect(capability.artifact?.type).toBe('checklist');
    expect(checkWriteAuthority('create_artifact', envelope, { title: 'x' }, 'Create a checklist.').allowed).toBe(true);
  });

  it('IS: "Búðu til gátlista." is a checklist', () => {
    const { capability } = decide('Búðu til gátlista.');
    expect(capability.target).toBe('create_artifact');
    expect(capability.artifact?.type).toBe('checklist');
    expect(capability.multiDocument).toBeFalsy();
  });

  it('IS: "Búðu til úttekt." is a professional survey', () => {
    const { capability, envelope } = decide('Búðu til úttekt.');
    expect(capability.target).toBe('create_artifact');
    expect(capability.artifact?.type).toBe('freeform_professional');
    expect(checkWriteAuthority('create_artifact', envelope, { title: 'x' }, 'Búðu til úttekt.').allowed).toBe(true);
  });

  it('EN: "Create an existing-conditions survey." is a professional survey', () => {
    const { capability } = decide('Create an existing-conditions survey.');
    expect(capability.target).toBe('create_artifact');
    expect(capability.artifact?.type).toBe('freeform_professional');
  });
});

describe('a future/downstream or negated second document is NOT multi-document intent', () => {
  const singleCases: Array<[string, string]> = [
    // 5 — future / downstream second document.
    ['Búðu til úttekt. Hún verður síðar grunnur að gátlista.', 'freeform_professional'],
    ['Create an existing-conditions survey. We will create the checklist later.', 'freeform_professional'],
    // 6 — negated second document.
    ['Búðu til úttekt, ekki gátlista.', 'freeform_professional'],
    ['Create the survey, not the checklist.', 'freeform_professional'],
  ];

  it.each(singleCases)('"%s" stays a single %s create', (message, type) => {
    const { capability, envelope } = decide(message);
    expect(capability.target).toBe('create_artifact');
    expect(capability.multiDocument).toBeFalsy();
    expect(capability.artifact?.type).toBe(type);
    // …and the artifact create is still authorised.
    expect(checkWriteAuthority('create_artifact', envelope, { title: 'x' }, message).allowed).toBe(true);
  });

  it('the REAL V01 survey fixture stays one professional survey', async () => {
    const { SURVEY_REQUEST_IS } = await import('./fixtures/realSurvey3794');
    const { capability } = decide(SURVEY_REQUEST_IS);
    expect(capability.target).toBe('create_artifact');
    expect(capability.multiDocument).toBeFalsy();
    expect(capability.artifact?.type).toBe('freeform_professional');
  });
});
