/**
 * 3.79.2 — a dependent document action may not outlive the write it depends on.
 *
 * The production failure this pins (three runs, three masks): the model replied
 * with a BATCH — `create_artifact`, then a second action naming "the document I
 * just created". The create was refused; the second call executed anyway with a
 * placeholder reference, and the user read a misleading second error about a
 * document that never existed:
 *
 *   "…No artifact matches \"[id of the created artifact]\"."
 *   "…No artifact matches \"[THE_ID_OF_THE_NEW_ARTIFACT]\"."
 *   "…No artifact matches \"[INSERT_ID_FROM_PREVIOUS_STEP]\"."
 *
 * The rules under test:
 *   • suppress — a dependent call after a create that did NOT apply;
 *   • bind — a dependent call after a create that DID apply, to the canonical
 *     read-back id, so the model never needs to invent or copy one;
 *   • pass — a call naming some other document is not this create's dependency;
 *   • a placeholder is never resolved as a title, on any surface.
 */
import { describe, expect, it, vi } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

const invoke = vi.fn(async (command: string) => {
  switch (command) {
    case 'project_list':
    case 'project:list':
      return [{ id: PROJECT, name: 'PRÓFUN', status: 'active', lifecycle: 'active' }];
    case 'project_get':
    case 'project:get':
      return { id: PROJECT, name: 'PRÓFUN', status: 'active', lifecycle: 'active', metadata: {} };
    case 'artifact_list':
      return [
        {
          id: 'art_becfbac2',
          projectId: PROJECT,
          title: 'Test survey',
          artifactType: 'freeform_professional',
          status: 'draft',
          currentRevisionNumber: 1,
        },
      ];
    default:
      return null;
  }
});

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
    invoke: (c: string, a: any) => {
      try {
        return invoke(c, a);
      } catch {
        return Promise.resolve(null);
      }
    },
    listen: async () => () => {},
  },
}));

import {
  boundArtifactArgs,
  dependentArtifactVerdict,
  isPlaceholderArtifactReference,
  newArtifactTurnChainState,
  recordArtifactChainOutcome,
} from '../lib/atlasRuntime/artifactTurnChain';
import { agentController } from '../lib/agentController';
import { toolExecutor } from '../lib/toolExecutor';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The refusal sentences the production runs composed (state inputs).
const REFUSAL_STRUCTURE =
  "I couldn't safely apply that document change because its structure did not match the document format. Nothing was changed.";
const REFUSAL_CONTENT_CHANGED =
  "I couldn't safely apply that document change: converting the structure would have altered the text, so I left the document alone. Nothing was changed.";
const REFUSAL_TYPE = '"survey" is not an artifact type. Valid values: freeform_professional. Nothing was changed.';

describe('placeholder detection', () => {
  it('recognises the three production placeholders', () => {
    expect(isPlaceholderArtifactReference('[id of the created artifact]')).toBe(true);
    expect(isPlaceholderArtifactReference('[THE_ID_OF_THE_NEW_ARTIFACT]')).toBe(true);
    expect(isPlaceholderArtifactReference('[INSERT_ID_FROM_PREVIOUS_STEP]')).toBe(true);
  });

  it('recognises the other forms models write, and an empty reference', () => {
    expect(isPlaceholderArtifactReference('{{newArtifactId}}')).toBe(true);
    expect(isPlaceholderArtifactReference('<artifact id>')).toBe(true);
    expect(isPlaceholderArtifactReference('INSERT_ID_FROM_PREVIOUS_STEP')).toBe(true);
    expect(isPlaceholderArtifactReference('the id of the created artifact')).toBe(true);
    expect(isPlaceholderArtifactReference('')).toBe(true);
  });

  it('a real title, name or id is not a placeholder', () => {
    expect(isPlaceholderArtifactReference('Wall Demolition — Existing Conditions Survey')).toBe(false);
    expect(isPlaceholderArtifactReference('art_becfbac2-6bcf-40a1-a5f6-1d75cb3e4bf5')).toBe(false);
    expect(isPlaceholderArtifactReference('Léttur veggur (austur) sem á að rífa.png')).toBe(false);
  });

  it('a WRAPPED real id is a reference, not a placeholder (adversarial review)', () => {
    // The display's own `[id:…]` marker quoted back carries a real id of a REAL
    // document — treating it as a placeholder BOUND the call to the artifact
    // this turn created instead: a wrong-target write. The ALL-CAPS
    // word-joined forms are still placeholders.
    expect(isPlaceholderArtifactReference('[id:art_becfbac2-6bcf-40a1-a5f6-1d75cb3e4bf5]')).toBe(false);
    expect(isPlaceholderArtifactReference('(id: art_becfbac2-6bcf-40a1-a5f6-1d75cb3e4bf5)')).toBe(false);
    expect(isPlaceholderArtifactReference('[THE_ID_OF_THE_NEW_ARTIFACT]')).toBe(true);
    expect(isPlaceholderArtifactReference('[id of the created artifact]')).toBe(true);
  });

  it('a plausible title containing TODO is not a placeholder (adversarial review)', () => {
    // "TODO list for demolition" is a document a user could hold; `todo` never
    // appeared in any captured placeholder, and flagging it suppressed a
    // legitimate edit as a phantom dependency.
    expect(isPlaceholderArtifactReference('TODO list for demolition')).toBe(false);
    expect(isPlaceholderArtifactReference('INSERT_ID_FROM_PREVIOUS_STEP')).toBe(true);
  });
});

describe('the turn chain rules', () => {
  it('a refused create suppresses every dependent form of the follow-up', () => {
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(state, 'create_artifact', { title: 'Wall Survey' }, REFUSAL_STRUCTURE, {
      notApplied: true,
    });
    expect(state.createAttempted).toBe(true);
    expect(state.createApplied).toBe(false);

    for (const [tool, args] of [
      ['edit_artifact', { id: '[INSERT_ID_FROM_PREVIOUS_STEP]' }],
      ['publish_artifact', { targetName: '[THE_ID_OF_THE_NEW_ARTIFACT]' }],
      ['read_artifact', { targetName: 'Wall Survey' }],
      ['edit_artifact', {}],
    ] as Array<[string, Record<string, unknown>]>) {
      const verdict = dependentArtifactVerdict(tool, args, state);
      expect(verdict.kind, `${tool} ${JSON.stringify(args)}`).toBe('suppress');
    }
  });

  it('an applied create BINDS the dependent call to the canonical read-back id', () => {
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(state, 'create_artifact', { title: 'Wall Survey' }, 'Created "Wall Survey" …', {
      artifactId: 'art_1',
    });
    expect(state.createApplied).toBe(true);

    const byPlaceholder = dependentArtifactVerdict('publish_artifact', { id: '[id of the created artifact]' }, state);
    expect(byPlaceholder.kind).toBe('bind');
    expect(byPlaceholder).toMatchObject({ id: 'art_1' });
    const byTitle = dependentArtifactVerdict('edit_artifact', { targetName: 'wall survey' }, state);
    expect(byTitle.kind).toBe('bind');
    const byNothing = dependentArtifactVerdict('read_artifact', {}, state);
    expect(byNothing.kind).toBe('bind');
  });

  it('TWO creates in one turn: a placeholder binds the MOST RECENT one', () => {
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(state, 'create_artifact', { title: 'First' }, 'Created "First" …', {
      artifactId: 'art_first',
    });
    recordArtifactChainOutcome(state, 'create_artifact', { title: 'Second' }, 'Created "Second" …', {
      artifactId: 'art_second',
    });
    const verdict = dependentArtifactVerdict('edit_artifact', { id: '[the new artifact]' }, state);
    expect(verdict.kind).toBe('bind');
    expect(verdict).toMatchObject({ id: 'art_second' });
  });

  it('a create that stored but did not read back does NOT authorise dependents', () => {
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(
      state,
      'create_artifact',
      { title: 'Wall Survey' },
      'The artifact "Wall Survey" was stored but did not read back as written …',
      { notApplied: true, artifactId: 'art_1' }
    );
    expect(state.createApplied).toBe(false);
    expect(dependentArtifactVerdict('edit_artifact', { id: '[id]' }, state).kind).toBe('suppress');
  });

  it("a call naming ANOTHER document is not this create's dependency", () => {
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(state, 'create_artifact', { title: 'Wall Survey' }, REFUSAL_TYPE, { notApplied: true });
    const other = dependentArtifactVerdict(
      'edit_artifact',
      { targetName: 'Gátlisti fyrir niðurrif – Ölgerðin' },
      state
    );
    expect(other.kind).toBe('pass');
  });

  it('no create earlier in the turn: nothing is gated', () => {
    const state = newArtifactTurnChainState();
    expect(dependentArtifactVerdict('edit_artifact', { targetName: '[whatever]' }, state).kind).toBe('pass');
    expect(dependentArtifactVerdict('edit_artifact', { id: 'art_1' }, state).kind).toBe('pass');
  });

  it("binding replaces the model's unusable reference fields", () => {
    const bound = boundArtifactArgs(
      { targetName: '[id of the created artifact]', projectId: 'p1', summary: 'x' },
      'art_1'
    );
    expect(bound.id).toBe('art_1');
    expect(bound.targetName).toBeUndefined();
    expect(bound.projectId).toBe('p1');
  });

  it('a dependent call naming ANOTHER document by a wrapped id PASSES, never binds (adversarial review)', () => {
    // "create A, then edit [id:B]" — B is a real document the model named by
    // the display's id marker. Binding it to A would edit the wrong document.
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(state, 'create_artifact', { title: 'Wall Survey' }, 'Created …', {
      artifactId: 'art_1',
    });
    const verdict = dependentArtifactVerdict(
      'edit_artifact',
      { id: '[id:art_becfbac2-6bcf-40a1-a5f6-1d75cb3e4bf5]' },
      state
    );
    expect(verdict.kind).toBe('pass');
  });

  it('the executor UNWRAPS a wrapped id and resolves the document it names', async () => {
    invoke.mockClear();
    const res = await withAuth(toolExecutor, 
      {
        id: 'call-wrap',
        name: 'edit_artifact',
        args: {
          id: '[id:art_becfbac2-6bcf-40a1-a5f6-1d75cb3e4bf5]',
          ops: [{ op: 'set_title', title: 'x' }],
        },
      } as any,
      {
        rawUserMessage: 'x',
        projectId: PROJECT,
        projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'PRÓFUN' },
      } as any
    );
    // It was not refused as a placeholder and not silently bound to anything —
    // it was resolved against the project's list like any other reference
    // (here: the mock's one artifact is not the id asked for, so the refusal
    // names the candidates — the honest outcome for an unresolvable id).
    expect(res.content).not.toMatch(/placeholder/i);
    expect(res.metadata?.notApplied).toBe(true);
    const commands = invoke.mock.calls.map((c) => c[0]);
    expect(commands).toContain('artifact_list');
  });

  it('BOTH dispatch loops consult the gate — a rule only one exit uses is half a rule', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');
    const gateCalls = src.match(/applyArtifactChainGate\((?:effective)?ToolCall\)/g) ?? [];
    expect(gateCalls.length).toBeGreaterThanOrEqual(2);
    expect(src).toMatch(/recordArtifactChain\((?:effective)?ToolCall/);
    expect(src).toContain('newArtifactTurnChainState()');
  });
});

describe("the production batches, replayed through the controller's parser", () => {
  it('run at 08:30: create refused + edit with [INSERT_ID_FROM_PREVIOUS_STEP] → suppressed, never bound', () => {
    const reply = [
      '```action',
      '{"tool":"create_artifact","title":"Wall Survey","artifactType":"survey","blocks":[{"id":"b1","type":"paragraph","text":"x"}]}',
      '```',
      '```action',
      '{"tool":"edit_artifact","args":{"id":"[INSERT_ID_FROM_PREVIOUS_STEP]","ops":[]}}',
      '```',
    ].join('\n');
    const calls = (agentController as any).parseToolCalls(reply) as Array<{ name: string; args: any }>;
    expect(calls.map((c) => c.name)).toEqual(['create_artifact', 'edit_artifact']);

    // The create's own outcome (the executor's refusal) seeds the state…
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(state, 'create_artifact', calls[0].args, REFUSAL_STRUCTURE, { notApplied: true });
    // …and the dependent edit is then suppressed, not executed.
    expect(dependentArtifactVerdict(calls[1].name, calls[1].args, state).kind).toBe('suppress');
  });

  it('run at 08:19: content-changed refusal + [id of the created artifact] → suppressed', () => {
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(state, 'create_artifact', { title: 'Wall Survey' }, REFUSAL_CONTENT_CHANGED, {
      notApplied: true,
    });
    expect(dependentArtifactVerdict('publish_artifact', { id: '[id of the created artifact]' }, state).kind).toBe(
      'suppress'
    );
  });

  it('a successful create + [THE_ID_OF_THE_NEW_ARTIFACT] → bound to the real id', () => {
    const state = newArtifactTurnChainState();
    recordArtifactChainOutcome(
      state,
      'create_artifact',
      { title: 'Wall Survey' },
      'Created "Wall Survey" (freeform_professional) as a draft, revision 1, with 14 block(s). Artifact ID: art_9',
      { artifactId: 'art_9' }
    );
    const verdict = dependentArtifactVerdict('edit_artifact', { id: '[THE_ID_OF_THE_NEW_ARTIFACT]' }, state);
    expect(verdict.kind).toBe('bind');
    expect(verdict).toMatchObject({ id: 'art_9' });
  });
});

describe('the executor refuses a placeholder with an honest sentence, never the candidate dump', () => {
  it('edit_artifact with a placeholder reference says so and lists nothing', async () => {
    invoke.mockClear();
    const res = await withAuth(toolExecutor, 
      {
        id: 'call-1',
        name: 'edit_artifact',
        args: { id: '[INSERT_ID_FROM_PREVIOUS_STEP]', ops: [{ op: 'set_title', title: 'x' }] },
      } as any,
      {
        rawUserMessage: 'x',
        projectId: PROJECT,
        projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'PRÓFUN' },
      } as any
    );
    expect(res.content).toContain('placeholder');
    expect(res.content).toContain('Nothing was changed.');
    // The old behaviour echoed the placeholder into a candidate dump:
    // `No artifact matches "[INSERT_ID_FROM_PREVIOUS_STEP]". Existing artifacts: …`
    expect(res.content).not.toContain('No artifact matches');
    expect(res.content).not.toContain('Do NOT guess an id');
    expect(res.metadata?.notApplied).toBe(true);
    // The placeholder was never looked up as an artifact: the project's list is
    // the only document read (no direct id lookup against the placeholder).
    const commands = invoke.mock.calls.map((c) => c[0]);
    expect(commands).toContain('artifact_list');
    expect(commands).not.toContain('artifact_get');
  });
});
