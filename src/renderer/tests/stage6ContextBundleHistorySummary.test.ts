/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7 FIX (B-1 + M-1): THE ROLLING SUMMARY IS MODEL
 * NARRATIVE, AND GENERATED NARRATIVE FAILS CLOSED.
 *
 * B-1 — `historySummary` is produced by an LLM summariser. Its FUNCTIONAL role is
 * continuity (kind `conversation_continuity`), but its SEMANTICS are model
 * narrative. Kind and source provenance are separate axes (Correction 1), so the
 * candidate keeps its kind while carrying:
 *
 *   sourceClass=model_narrative  evidenceBasis=model_interpretation
 *   epistemic=inferred           currentness=unknown
 *   modelGenerated=true          manifestEligible=false
 *
 * M-1 — a profile that forbids generated narrative must reject a candidate on
 * EITHER signal: the `modelGenerated` stamp OR `sourceClass=model_narrative`. A
 * mis-stamped candidate (`modelGenerated=false` but model-narrative semantics)
 * must not slip through.
 *
 * The first describe drives the REAL live gatherer (`gatherChatLiveContext`) and
 * the real production assembly seam — not a hand-built candidate.
 */

import { describe, it, expect } from 'vitest';
import {
  HISTORY_SUMMARY_PROVENANCE,
  assembleLiveContextCandidates,
  buildLiveContextBundle,
  conversationContinuityCandidates,
  profileAllowsCandidate,
  profileOf,
} from '../lib/context';
import type { ContextCandidate, ContextProfileId, LiveContextSources } from '../lib/context';
import type { ContextProvenance } from '../lib/context/types';
import { gatherChatLiveContext } from '../lib/context/liveGather';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const CONVERSATION = 'conv-1';

/** The seams make the gatherer deterministic: no IPC, only the summary arrives. */
const emptySeams = {
  loadSituation: async () => {
    throw new Error('not needed');
  },
  loadAssistantContext: async () => {
    throw new Error('not needed');
  },
  listAssertions: async () => {
    throw new Error('not needed');
  },
  snapshotWorkingSet: () => [],
};

const NARRATIVE: ContextProvenance = {
  sourceClass: 'model_narrative',
  evidenceBasis: 'model_interpretation',
  epistemic: 'inferred',
  currentness: 'unknown',
};

/** The candidate the production gatherer actually produces for a summary. */
async function gatheredHistoryCandidate(): Promise<{ candidate: ContextCandidate; sources: LiveContextSources }> {
  const sources = await gatherChatLiveContext({
    projectId: PROJECT,
    conversationId: CONVERSATION,
    historySummary: 'Earlier we discussed the lift pit reinforcement.',
    seams: emptySeams,
  });
  const candidates = assembleLiveContextCandidates({
    profile: 'notebook',
    projectId: PROJECT,
    conversationId: CONVERSATION,
    sources,
  });
  const candidate = candidates.find((c) => c.id === `history:${CONVERSATION}`);
  if (!candidate) throw new Error('the gatherer did not produce a history summary candidate');
  return { candidate, sources };
}

describe('Stage-6 Phase 7 B-1 — the rolling summary keeps continuity kind, model-narrative semantics', () => {
  it('the production gatherer produces the correct candidate', async () => {
    const { candidate } = await gatheredHistoryCandidate();
    expect(candidate.kind).toBe('conversation_continuity');
    expect(candidate.provenance.sourceClass).toBe('model_narrative');
    expect(candidate.provenance.evidenceBasis).toBe('model_interpretation');
    expect(candidate.provenance.epistemic).toBe('inferred');
    expect(candidate.provenance.currentness).toBe('unknown');
    expect(candidate.modelGenerated).toBe(true);
    expect(candidate.manifestEligible).toBe(false);
    // The frozen constant is the ONE source of those semantics.
    expect(candidate.provenance).toBe(HISTORY_SUMMARY_PROVENANCE);
  });

  it('TEST 1 — the notebook bundle renders it with [model-generated] and the semantic tokens', async () => {
    const { sources } = await gatheredHistoryCandidate();
    const bundle = buildLiveContextBundle({
      profile: 'notebook',
      projectId: PROJECT,
      conversationId: CONVERSATION,
      sources,
    });
    const line = bundle.text.split('\n').find((l) => l.includes(`[id:history:${CONVERSATION}]`));
    expect(line).toBeTruthy();
    expect(line).toContain('[kind:conversation_continuity]');
    expect(line).toContain('[model-generated]');
    expect(line).toContain('[class:model_narrative]');
    expect(line).toContain('[inferred]');
    expect(line).toContain('[basis:model_interpretation]');
    expect(line).toContain('[currentness:unknown]');
    // It must NEVER render as ordinary conversation continuity.
    expect(line).not.toContain('[class:conversation]');
    expect(line).not.toContain('[basis:reported_information]');
  });

  it('TEST 2 — chat cloud and chat local EXCLUDE the real gathered summary', async () => {
    const { sources } = await gatheredHistoryCandidate();
    for (const profile of ['chat_cloud', 'chat_local'] as const) {
      const bundle = buildLiveContextBundle({
        profile,
        projectId: PROJECT,
        conversationId: CONVERSATION,
        sources,
      });
      expect(bundle.candidates.some((c) => c.id === `history:${CONVERSATION}`), profile).toBe(false);
      expect(bundle.text).not.toContain('lift pit reinforcement');
    }
  });

  it('TEST 3 — notebook ADMITS the real gathered summary with generated semantics intact', async () => {
    const { sources } = await gatheredHistoryCandidate();
    const bundle = buildLiveContextBundle({
      profile: 'notebook',
      projectId: PROJECT,
      conversationId: CONVERSATION,
      sources,
    });
    const admitted = bundle.candidates.find((c) => c.id === `history:${CONVERSATION}`);
    expect(admitted).toBeTruthy();
    expect(admitted?.kind).toBe('conversation_continuity');
    expect(admitted?.provenance.sourceClass).toBe('model_narrative');
    expect(admitted?.provenance.evidenceBasis).toBe('model_interpretation');
    expect(admitted?.provenance.epistemic).toBe('inferred');
    expect(admitted?.modelGenerated).toBe(true);
    expect(admitted?.manifestEligible).toBe(false);
  });
});

/** A continuity source the profile gate can be driven with directly. */
function continuitySource(
  provenance: ContextProvenance,
  modelGenerated: boolean | undefined
): LiveContextSources {
  return {
    continuity: [
      {
        id: 'cont-1',
        body: 'We discussed the lift pit.',
        conversationId: CONVERSATION,
        projectId: PROJECT,
        provenance,
        ...(modelGenerated !== undefined ? { modelGenerated } : {}),
      },
    ],
  };
}

function admitted(profile: ContextProfileId, sources: LiveContextSources): boolean {
  const bundle = buildLiveContextBundle({
    profile,
    projectId: PROJECT,
    conversationId: CONVERSATION,
    sources,
  });
  return bundle.candidates.some((c) => c.id === 'cont-1');
}

describe('Stage-6 Phase 7 M-1 — generated-narrative admission fails closed on BOTH signals', () => {
  it('A — modelGenerated=true, sourceClass=model_narrative: normal chat excludes it', () => {
    for (const profile of ['chat_cloud', 'chat_local'] as const) {
      expect(admitted(profile, continuitySource(NARRATIVE, true)), profile).toBe(false);
    }
  });

  it('B — modelGenerated=absent/false, sourceClass=model_narrative: normal chat STILL excludes it', () => {
    for (const profile of ['chat_cloud', 'chat_local'] as const) {
      // The mis-stamped shape that previously slipped through.
      expect(admitted(profile, continuitySource(NARRATIVE, false)), profile).toBe(false);
      expect(admitted(profile, continuitySource(NARRATIVE, undefined)), profile).toBe(false);
    }
    // The predicate itself refuses the mis-stamped tuple.
    expect(profileAllowsCandidate(profileOf('chat_cloud'), 'conversation_continuity', false, 'model_narrative')).toBe(
      false
    );
  });

  it('C — modelGenerated=true, sourceClass=model_narrative: notebook admits it', () => {
    expect(admitted('notebook', continuitySource(NARRATIVE, true))).toBe(true);
  });

  it('D — modelGenerated=false, sourceClass=model_narrative: notebook admits it', () => {
    // Notebook admits model narrative even when it was not stamped generated.
    expect(admitted('notebook', continuitySource(NARRATIVE, false))).toBe(true);
  });

  it('E — ordinary continuity (sourceClass=conversation, modelGenerated=false) is admitted where the profile allows continuity', () => {
    const ordinary: ContextProvenance = {
      sourceClass: 'conversation',
      evidenceBasis: 'reported_information',
      epistemic: 'unknown',
      currentness: 'unknown',
    };
    for (const profile of ['chat_cloud', 'chat_local', 'notebook'] as const) {
      expect(admitted(profile, continuitySource(ordinary, false)), profile).toBe(true);
    }
  });

  it('the sourceClass backstop is real: the same kind is admitted as conversation and refused as model_narrative', () => {
    // Non-vacuity for the exact tuple that was the defect.
    expect(
      conversationContinuityCandidates([
        { id: 'c', body: 'x', conversationId: CONVERSATION, provenance: NARRATIVE, modelGenerated: false },
      ])[0].provenance.sourceClass
    ).toBe('model_narrative');
    expect(profileAllowsCandidate(profileOf('artifact'), 'conversation_continuity', false, 'conversation')).toBe(
      false
    ); // artifact forbids continuity kind outright
    expect(profileAllowsCandidate(profileOf('notebook'), 'conversation_continuity', false, 'conversation')).toBe(true);
  });
});
