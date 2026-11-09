import { describe, it, expect } from 'vitest';
import {
  emptyWorkflowState,
  recordProposalSet,
  recordReferent,
  parseWorkflowState,
  resolveReferent,
  resolveProposalSet,
  selectProposalItems,
  editProposalItem,
  dismissProposalItem,
  markProposalItemApplied,
  markProposalItemFailed,
  parseSubsetSpec,
  resolveSubsetSpec,
  resolveSelectionForSet,
  defaultSelectionForSet,
  openProposalItems,
  appliedProposalItems,
  renderWorkflowForPrompt,
  renderResumeSummary,
  describeWorkflow,
  MAX_REFERENTS,
  MAX_PROPOSAL_SETS,
} from '../lib/atlasRuntime/workflowContinuity';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { decideContinuityTurn, detectReferentKind, isResumeCue, isClearCue } from '../lib/atlasRuntime/continuityTurn';

const P1 = 'project-a';
const P2 = 'project-b';

function withRfis(projectId = P1) {
  const state = emptyWorkflowState(1000);
  return recordProposalSet(state, {
    kind: 'rfi',
    objective: 'V02 image review',
    projectId,
    sourceTurnId: 'turn_1',
    items: [
      { kind: 'rfi', title: 'Confirm wall penetration dimensions', payload: { subject: 'Confirm wall penetration dimensions' } },
      { kind: 'rfi', title: 'Clarify fire stopping detail', payload: { subject: 'Clarify fire stopping detail' } },
      { kind: 'rfi', title: 'Confirm lift pit reinforcement', payload: { subject: 'Confirm lift pit reinforcement' } },
    ],
    now: 1000,
  });
}

describe('workflowContinuity — proposal sets and identity', () => {
  it('mints application-owned ids and a proposal_set referent', () => {
    const { state, set } = withRfis();
    expect(set.setId).toBe('P1');
    expect(set.items.map((i) => i.itemId)).toEqual(['P1.1', 'P1.2', 'P1.3']);
    expect(state.activeProposalSetId).toBe('P1');
    expect(state.referents[0].kind).toBe('proposal_set');
    expect(state.referents[0].proposalSetId).toBe('P1');
  });

  it('never trusts a model-supplied id as a set identity', () => {
    const { state } = withRfis();
    // A model inventing a set id resolves to nothing.
    expect(resolveProposalSet(state, P1, 'made_up_123').status).toBe('not_found');
  });

  it('keeps item ids stable when another id is dismissed', () => {
    const { state } = withRfis();
    const next = dismissProposalItem(state, 'P1', 1, 1100);
    const set = next.proposalSets[0];
    expect(set.items.map((i) => i.itemId)).toEqual(['P1.1', 'P1.2', 'P1.3']);
    expect(set.items[1].state).toBe('dismissed');
    expect(set.version).toBe(2);
  });

  it('a content edit bumps the set version and does not touch applied items', () => {
    let { state } = withRfis();
    state = markProposalItemApplied(state, 'P1', 'P1.2', { kind: 'rfi', id: 'RFI-004', label: 'RFI-004' }, 1200);
    state = editProposalItem(state, 'P1', 'P1.1', { title: 'Ask specifically about fire stopping' }, 1300);
    state = editProposalItem(state, 'P1', 'P1.2', { title: 'should not change' }, 1300);
    const set = state.proposalSets[0];
    expect(set.version).toBe(3); // two edits
    expect(set.items[0].title).toBe('Ask specifically about fire stopping');
    expect(set.items[1].title).toBe('Clarify fire stopping detail');
    expect(set.items[1].state).toBe('applied');
  });

  it('records the canonical ref only after an applied create', () => {
    let { state } = withRfis();
    expect(state.proposalSets[0].items[0].appliedRef).toBeUndefined();
    state = markProposalItemApplied(state, 'P1', 'P1.1', { kind: 'rfi', id: 'RFI-007', label: 'RFI-007' }, 1500);
    expect(state.proposalSets[0].items[0].appliedRef?.id).toBe('RFI-007');
    expect(appliedProposalItems(state.proposalSets[0])).toHaveLength(1);
    expect(openProposalItems(state.proposalSets[0])).toHaveLength(2);
  });

  it('a failed apply keeps the item proposed with a truthful reason', () => {
    let { state } = withRfis();
    state = markProposalItemFailed(state, 'P1', 'P1.3', 'project is frozen', 1600);
    expect(state.proposalSets[0].items[2].state).toBe('proposed');
    expect(state.proposalSets[0].items[2].failReason).toBe('project is frozen');
  });
});

describe('workflowContinuity — parsing and bounding', () => {
  it('round-trips a state through JSON', () => {
    const { state } = withRfis();
    const parsed = parseWorkflowState(JSON.parse(JSON.stringify(state)));
    expect(parsed).not.toBeNull();
    expect(parsed!.proposalSets[0].items).toHaveLength(3);
  });

  it('fails closed on a foreign or unreadable blob', () => {
    expect(parseWorkflowState('not json')).toBeNull();
    expect(parseWorkflowState({ version: 99, proposalSets: [] })).toBeNull();
    expect(parseWorkflowState({ version: 1 })).toBeNull();
    expect(parseWorkflowState(null)).toBeNull();
  });

  it('bounds referents and sets', () => {
    let state = emptyWorkflowState(1);
    for (let i = 0; i < MAX_REFERENTS + 5; i++) {
      state = recordReferent(state, { kind: 'analysis', summary: `r${i}`, now: 1000 + i }).state;
    }
    expect(state.referents.length).toBe(MAX_REFERENTS);
    for (let i = 0; i < MAX_PROPOSAL_SETS + 3; i++) {
      const r = recordProposalSet(state, {
        kind: 'rfi',
        items: [{ kind: 'rfi', title: `t${i}`, payload: { subject: `t${i}` } }],
        now: 2000 + i,
      });
      state = r.state;
    }
    expect(state.proposalSets.length).toBe(MAX_PROPOSAL_SETS);
  });

  it('never persists nested objects or reasoning-shaped payloads', () => {
    const { state } = recordProposalSet(emptyWorkflowState(1), {
      kind: 'rfi',
      items: [{ kind: 'rfi', title: 'x', payload: { subject: 'ok', chainOfThought: { deep: 'no' }, image: ['base64'] } as any }],
    });
    expect(state.proposalSets[0].items[0].payload.subject).toBe('ok');
    expect((state.proposalSets[0].items[0].payload as any).chainOfThought).toBeUndefined();
  });
});

describe('workflowContinuity — deixis resolution', () => {
  it('resolves "that analysis" to the most recent analysis', () => {
    let state = emptyWorkflowState(1);
    state = recordReferent(state, { kind: 'analysis', summary: 'old', projectId: P1, now: 10 }).state;
    state = recordReferent(state, { kind: 'analysis', summary: 'new', projectId: P1, now: 20 }).state;
    const r = resolveReferent(state, { kind: 'analysis', activeProjectId: P1 });
    expect(r.status).toBe('resolved');
    expect(r.status === 'resolved' && r.referent.summary).toBe('new');
  });

  it('never grounds a referent from another project', () => {
    let state = emptyWorkflowState(1);
    state = recordReferent(state, { kind: 'analysis', summary: 'A', projectId: P1, now: 10 }).state;
    const r = resolveReferent(state, { kind: 'analysis', activeProjectId: P2 });
    expect(r.status).toBe('not_found');
  });

  it('refuses with no active project for a project-owned referent (fail closed)', () => {
    let state = emptyWorkflowState(1);
    state = recordReferent(state, { kind: 'analysis', summary: 'A', projectId: P1, now: 10 }).state;
    const r = resolveReferent(state, { kind: 'analysis', activeProjectId: undefined });
    expect(r.status).toBe('not_found');
  });

  it('reports a stale referent rather than silently falling back', () => {
    let state = emptyWorkflowState(1);
    state = recordReferent(state, { kind: 'analysis', summary: 'A', projectId: P1, now: 10 }).state;
    state = { ...state, referents: state.referents.map((r) => ({ ...r, status: 'stale' as const, staleReason: 'target_deleted' as const })) };
    const r = resolveReferent(state, { kind: 'analysis', activeProjectId: P1 });
    expect(r.status).toBe('stale');
  });

  it('is ambiguous when two referents share the newest timestamp', () => {
    let state = emptyWorkflowState(1);
    state = recordReferent(state, { kind: 'analysis', summary: 'A', projectId: P1, now: 10 }).state;
    state = recordReferent(state, { kind: 'analysis', summary: 'B', projectId: P1, now: 20 }).state;
    state = { ...state, lastReferentId: undefined, referents: state.referents.map((r) => ({ ...r, createdAt: 20 })) };
    const r = resolveReferent(state, { kind: 'analysis', activeProjectId: P1 });
    expect(r.status).toBe('ambiguous');
  });
});

describe('workflowContinuity — proposal-set project isolation', () => {
  it('does not resolve a Project-A set while Project B is active', () => {
    const { state } = withRfis(P1);
    expect(resolveProposalSet(state, P2).status).toBe('not_found');
    expect(resolveProposalSet(state, P1).status).toBe('resolved');
  });

  it('a project-less set is eligible anywhere', () => {
    const { state } = recordProposalSet(emptyWorkflowState(1), {
      kind: 'rfi',
      items: [{ kind: 'rfi', title: 't', payload: { subject: 't' } }],
    });
    expect(resolveProposalSet(state, P2).status).toBe('resolved');
  });
});

describe('workflowContinuity — ordinals and subsets (English + Icelandic)', () => {
  const cases: Array<[string, number, number[]]> = [
    ['create the first two', 3, [0, 1]],
    ['create the first one', 3, [0]],
    ['the second one', 3, [1]],
    ['the third', 3, [2]],
    ['the last one', 3, [2]],
    ['the last two', 3, [1, 2]],
    ['all of them', 3, [0, 1, 2]],
    ['both', 3, [0, 1]],
    ['the remaining ones', 3, [0, 1, 2]],
    ['stofnaðu fyrstu tvö', 3, [0, 1]],
    ['bara það fyrsta', 3, [0]],
    ['annað atriðið', 3, [1]],
    ['þriðja', 3, [2]],
    ['síðasta', 3, [2]],
    ['öll', 3, [0, 1, 2]],
    ['bæði', 3, [0, 1]],
  ];
  for (const [message, count, expected] of cases) {
    it(`"${message}" → ${JSON.stringify(expected)}`, () => {
      const spec = parseSubsetSpec(message, count);
      expect(spec).not.toBeNull();
      const resolved = resolveSubsetSpec(spec!, count);
      expect(resolved.status).toBe('resolved');
      expect(resolved.status === 'resolved' && resolved.indices).toEqual(expected);
    });
  }

  it('resolves "remaining" against the real set (excludes applied)', () => {
    let { state } = withRfis();
    state = markProposalItemApplied(state, 'P1', 'P1.1', { kind: 'rfi', id: 'RFI-007' }, 1200);
    const set = state.proposalSets[0];
    const spec = parseSubsetSpec('create the remaining ones', set.items.length)!;
    const resolved = resolveSelectionForSet(spec, set);
    expect(resolved.status === 'resolved' && resolved.indices).toEqual([1, 2]);
  });

  it('defaults to the current selection, else all open', () => {
    let { state } = withRfis();
    expect(defaultSelectionForSet(state.proposalSets[0])).toEqual([0, 1, 2]);
    state = selectProposalItems(state, 'P1', [1], 1300);
    expect(defaultSelectionForSet(state.proposalSets[0])).toEqual([1]);
  });

  it('makes no subset reference on unrelated text', () => {
    expect(parseSubsetSpec('hvað er nýtt?', 3)).toBeNull();
  });
});

describe('continuityTurn — decisions', () => {
  const decide = (message: string, state: ReturnType<typeof withRfis>['state'] | null, projectId = P1) =>
    decideContinuityTurn({ message, intent: classifyTurn(message), state, activeProjectId: projectId });

  it('applies an explicit "create the first two"', () => {
    const { state } = withRfis();
    const d = decide('Create the first two.', state);
    expect(d.mode).toBe('apply');
    expect(d.itemIds).toEqual(['P1.1', 'P1.2']);
  });

  it('a NEW plan request is never answered with an older proposal set', () => {
    // Native acceptance 2026-11-07: "Show me the plan first" matched the generic
    // show cue, so an exhausted set answered a brand-new plan request and the
    // model never ran. A new proposal request is its own turn.
    const { state } = withRfis();
    const d = decide(
      'Review these requirements and prepare a project task plan. Show me the plan first; do not create anything.',
      state
    );
    expect(d.mode).toBe('none');
    // The bare approval is still a continuation of the reviewed set.
    expect(decide('Create them.', state).mode).toBe('apply');
  });

  it('a follow-up task-plan request with a hyphenated noun is still a NEW plan', () => {
    const message =
      'Prepare another two-task plan from the programme in the requirements: one task for planning approval, ' +
      'and one for the tender issue which must depend on it. Show me the plan first; do not create anything.';
    const intent = classifyTurn(message);
    expect(intent.proposal).toBe(true);
    const { state } = withRfis();
    expect(decideContinuityTurn({ message, intent, state, activeProjectId: P1 }).mode).toBe('none');
  });

  it('applies the whole open set on "create them"', () => {
    const { state } = withRfis();
    const d = decide('Create them.', state);
    expect(d.mode).toBe('apply');
    expect(d.itemIds).toEqual(['P1.1', 'P1.2', 'P1.3']);
  });

  it('still applies a bare Icelandic approval', () => {
    const { state } = withRfis();
    expect(decide('Búðu þau til.', state).mode).toBe('apply');
  });

  it('does not hijack an unrelated write while a proposal set is pending or exhausted', () => {
    // Reported live 2026-11-06: after a task plan was applied, every following
    // write request was answered "There is nothing left to create in that
    // proposal set" and never reached the model. A write verb alone is not an
    // approval of an unrelated proposal.
    const pending = withRfis();
    expect(decide('Skráðu áhættu: seinkun á steypu vegna veðurs.', pending.state).mode).toBe('none');
    expect(decide('Uppfærðu verkefnasniðið: samningsgerð er föst verð.', pending.state).mode).toBe('none');
    expect(decide('Búðu til stöðuskýrslu fyrir verkefnið.', pending.state).mode).toBe('none');
    // Found live 2026-11-07: `list_cost_estimates` supplied the generic "list"
    // show cue, so an unrelated cost-estimate save was answered with the
    // proposal list and never reached the model.
    expect(
      decide(
        'Vistaðu kostnaðaráætlunina "Synthetic Cost Estimate - Fjord Community Centre" í verkefnasafnið (Notebook) fyrir þetta verkefni. Notaðu rétt auðkenni úr list_cost_estimates.',
        pending.state,
      ).mode,
    ).toBe('none');

    let { state } = withRfis();
    for (const id of ['P1.1', 'P1.2', 'P1.3']) {
      state = markProposalItemApplied(state, 'P1', id, { kind: 'rfi', id: `RFI-${id}`, label: id }, 1200);
    }
    expect(decide('Skráðu áhættu: seinkun á steypu vegna veðurs.', state).mode).toBe('none');
    // A real re-approval of the exhausted set is still answered truthfully.
    const again = decide('Búðu þau til.', state);
    expect(again.mode).toBe('show');
    expect(again.message).toMatch(/nothing left/i);
  });

  it('handles Icelandic "stofnaðu fyrstu tvö"', () => {
    const { state } = withRfis();
    const d = decide('Stofnaðu fyrstu tvö.', state);
    expect(d.mode).toBe('apply');
    expect(d.itemIds).toEqual(['P1.1', 'P1.2']);
  });

  it('shows the second one with ZERO writes', () => {
    const { state } = withRfis();
    const d = decide('Show me the second one again.', state);
    expect(d.mode).toBe('show');
    expect(d.indices).toEqual([1]);
    expect(d.itemIds).toEqual(['P1.2']);
  });

  it('treats "actually only the first two" as a revision, not an apply', () => {
    const { state } = withRfis();
    const d = decide('Actually only the first two.', state);
    expect(d.mode).toBe('revise');
    expect(d.indices).toEqual([0, 1]);
  });

  it('never applies on a no-write fence', () => {
    const { state } = withRfis();
    const d = decide("Don't create them yet.", state);
    expect(d.mode).toBe('none');
    expect(d.instruction).toContain('NO writes');
  });

  it('never applies on a persistence prohibition — "create them but don\'t save them"', () => {
    const { state } = withRfis();
    expect(decide("Create the first two but don't save them.", state).mode).toBe('none');
    expect(decide('Stofnaðu fyrstu tvö en vistaðu þau ekki.', state).mode).toBe('none');
  });

  it('dismisses "forget the second item" without deleting anything canonical', () => {
    const { state } = withRfis();
    const d = decide('Forget the second item of the proposal.', state);
    expect(d.mode).toBe('dismiss');
    expect(d.indices).toEqual([1]);
  });

  it('resumes and clears', () => {
    const { state } = withRfis();
    expect(decide('Continue where we left off.', state).mode).toBe('resume');
    expect(decide('Cancel that proposal.', state).mode).toBe('clear');
  });

  it('handles Icelandic resume and clear', () => {
    const { state } = withRfis();
    expect(decide('Höldum áfram þar sem frá var horfið.', state).mode).toBe('resume');
    expect(decide('Hreinsaðu tillögurnar.', state).mode).toBe('clear');
  });

  it('does nothing when there is no workflow state', () => {
    expect(decide('Create the first two.', null).mode).toBe('none');
  });

  it('does not resolve a Project-A proposal set while Project B is active', () => {
    const { state } = withRfis(P1);
    const d = decide('Create the first one.', state, P2);
    expect(d.mode).toBe('none');
  });

  it('hands the model a grounded referent for "add that analysis"', () => {
    let state = emptyWorkflowState(1);
    state = recordReferent(state, { kind: 'analysis', summary: 'Lift pit needs no extra bars', projectId: P1, sourceIds: ['doc1'], now: 10 }).state;
    const d = decideContinuityTurn({
      message: 'Bættu þeirri greiningu við þessa verkvöru.',
      intent: classifyTurn('Bættu þeirri greiningu við þessa verkvöru.'),
      state,
      activeProjectId: P1,
    });
    expect(d.mode).toBe('referent');
    expect(d.referentKind).toBe('analysis');
    expect(d.instruction).toContain('Lift pit needs no extra bars');
  });
});

describe('continuityTurn — cue readers', () => {
  it('detects referent kind nouns only, not the analyze verb', () => {
    expect(detectReferentKind('that analysis')).toBe('analysis');
    expect(detectReferentKind('Greindu þessar myndir.')).toBeUndefined();
    expect(detectReferentKind('þessi greining')).toBe('analysis');
    expect(detectReferentKind('niðurstöðurnar')).toBe('findings');
  });

  it('recognises resume and clear cues', () => {
    expect(isResumeCue('continue where we left off')).toBe(true);
    expect(isResumeCue('hvað er nýtt í dag?')).toBe(false);
    expect(isClearCue('start over')).toBe(true);
    expect(isClearCue('hreinsaðu vinnuflæðið')).toBe(true);
  });
});

describe('workflowContinuity — rendering and diagnostics', () => {
  it('renders a bounded, id-carrying prompt block', () => {
    const { state } = withRfis();
    const block = renderWorkflowForPrompt(state, P1);
    expect(block).toContain('Proposal set P1');
    expect(block).toContain('P1.1');
    expect(block).toContain('context, NOT permission');
    expect(block).not.toContain('P2');
  });

  it('renders nothing for another project and nothing for no state', () => {
    const { state } = withRfis(P1);
    expect(renderWorkflowForPrompt(state, P2)).toBe('');
    expect(renderWorkflowForPrompt(null, P1)).toBe('');
  });

  it('produces a resume summary that says no approval carries over', () => {
    const { state } = withRfis();
    const summary = renderResumeSummary(state, P1)!;
    expect(summary).toContain('3 proposed rfi');
    expect(summary).toContain('fresh instruction');
  });

  it('describes state without content', () => {
    const { state } = withRfis();
    const line = describeWorkflow(state);
    expect(line).toContain('sets=[P1:3/0applied]');
    expect(line).not.toContain('Confirm wall');
  });
});

describe('continuityTurn — a natural approval of the reviewed CHANGES', () => {
  const decide = (message: string, state: ReturnType<typeof withRfis>['state']) =>
    decideContinuityTurn({ message, intent: classifyTurn(message), state, activeProjectId: P1 });

  it('applies "Já, framkvæmdu breytingarnar sem eru staðfestar." (live 2026-11-09)', () => {
    const { state } = withRfis();
    const d = decide('Já, framkvæmdu breytingarnar sem eru staðfestar.', state);
    expect(d.mode).toBe('apply');
    expect(d.itemIds).toEqual(['P1.1', 'P1.2', 'P1.3']);
  });

  it('applies "Apply the changes." / "Staðfestu breytingarnar."', () => {
    const { state } = withRfis();
    expect(decide('Apply the changes.', state).mode).toBe('apply');
    expect(decide('Staðfestu breytingarnar.', state).mode).toBe('apply');
  });

  it('does NOT turn an unrelated change request into an apply', () => {
    const { state } = withRfis();
    // "Breyttu verkþætti 5" names a specific row; it must reach the model.
    expect(decide('Breyttu verkþætti 5.', state).mode).not.toBe('apply');
    // "Gerðu breytingar á skránni" is not an approval of the pending set.
    expect(decide('Gerðu breytingar á skránni.', state).mode).not.toBe('apply');
  });

  it('NEVER applies a denial ("Ekki framkvæma neitt ennþá") — live 2026-11-09', () => {
    const { state } = withRfis();
    for (const denial of [
      'Ekki framkvæma neitt ennþá. Bíddu með breytingarnar.',
      'Do not apply the changes yet.',
      'Don’t execute the changes.',
      'Bíddu — ekki samþykkja breytingarnar.',
    ]) {
      const d = decide(denial, state);
      expect(d.mode, denial).not.toBe('apply');
      expect(d.mode, denial).not.toBe('dismiss');
    }
  });
});
