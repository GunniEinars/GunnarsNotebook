/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0B: FROZEN STAGE-5 VOCABULARY FREEZE.
 *
 * This file is GREEN on the v3.79.18 baseline because it protects frozen
 * semantics, not a missing Stage-6 feature. It is a permanent anti-drift guard:
 * Stage 6 must IMPORT the Stage-5 vocabularies, never re-declare them
 * (architecture §5.1, risk R1).
 *
 * The three corrections it pins:
 *   C1  `user_assertion` is NOT a SourceClass. Assertion identity is a context
 *       `kind` (`durable_user_memory`) and a manifest `sourceType` (`assertion`).
 *   —   `historical_precedent` is an EvidenceBasis, NOT a SourceClass.
 *   P   Contradiction is RELATIONAL; it is never an epistemic state.
 */

import { describe, it, expect } from 'vitest';
import {
  SOURCE_CLASSES,
  EVIDENCE_BASES,
  CURRENTNESS_STATES,
} from '../lib/evidence/vocabulary';
import { EVIDENCE_EPISTEMIC_STATES } from '../lib/evidence/types';
import { CONTEXT_CANDIDATE_KINDS } from '../lib/context';

/** The frozen Stage-5 spellings, copied from the architecture §5.1 quote. */
const FROZEN_SOURCE_CLASSES = [
  'application_state',
  'project_evidence',
  'reference_material',
  'work_product',
  'conversation',
  'model_narrative',
  'unknown',
] as const;

const FROZEN_EVIDENCE_BASES = [
  'canonical_application_state',
  'direct_visual_record',
  'direct_site_observation',
  'design_intent',
  'regulatory_requirement',
  'technical_reference',
  'reported_information',
  'user_confirmation',
  'authored_work_product',
  'model_interpretation',
  'historical_precedent',
  'unknown',
] as const;

const FROZEN_EPISTEMIC = ['confirmed', 'observed', 'inferred', 'tentative', 'unknown'] as const;
const FROZEN_CURRENTNESS = ['current', 'superseded', 'unknown'] as const;

describe('Stage 6 — the Stage-5 vocabularies are frozen, value for value', () => {
  it('SourceClass is exactly the frozen seven', () => {
    expect([...SOURCE_CLASSES]).toEqual([...FROZEN_SOURCE_CLASSES]);
  });

  it('EvidenceBasis is exactly the frozen twelve', () => {
    expect([...EVIDENCE_BASES]).toEqual([...FROZEN_EVIDENCE_BASES]);
  });

  it('EvidenceEpistemic is exactly the frozen five', () => {
    expect([...EVIDENCE_EPISTEMIC_STATES]).toEqual([...FROZEN_EPISTEMIC]);
  });

  it('Currentness is exactly the frozen three', () => {
    expect([...CURRENTNESS_STATES]).toEqual([...FROZEN_CURRENTNESS]);
  });
});

describe('Stage 6 — the corrections the freeze encodes', () => {
  it('`user_assertion` is NOT a SourceClass (architecture Correction 1)', () => {
    expect(SOURCE_CLASSES as readonly string[]).not.toContain('user_assertion');
  });

  it('`historical_precedent` is an EvidenceBasis, NOT a SourceClass (§8.2)', () => {
    expect(SOURCE_CLASSES as readonly string[]).not.toContain('historical_precedent');
    expect(EVIDENCE_BASES as readonly string[]).toContain('historical_precedent');
  });

  it('contradiction is not an epistemic state — conflict is relational (invariant P)', () => {
    for (const state of EVIDENCE_EPISTEMIC_STATES) {
      expect(state.toLowerCase()).not.toContain('contradict');
    }
    expect(EVIDENCE_EPISTEMIC_STATES as readonly string[]).not.toContain('contradiction');
    expect(EVIDENCE_EPISTEMIC_STATES as readonly string[]).not.toContain('contradicts');
  });

  it('`unknown` is never the first member of a fail-closed vocabulary', () => {
    expect(SOURCE_CLASSES[0]).not.toBe('unknown');
    expect(EVIDENCE_BASES[0]).not.toBe('unknown');
    expect(EVIDENCE_EPISTEMIC_STATES[0]).not.toBe('unknown');
    expect(CURRENTNESS_STATES[0]).not.toBe('unknown');
  });
});

describe('Stage 6 — the ContextCandidateKind vocabulary is frozen and additive (§15.2)', () => {
  it('includes durable_user_memory and no Stage-7 model-memory kind', () => {
    expect(CONTEXT_CANDIDATE_KINDS as readonly string[]).toContain('durable_user_memory');
    for (const forbidden of [
      'user_assertion',
      'model_memory',
      'minni',
      'project_state',
      'living_brief',
    ]) {
      expect(CONTEXT_CANDIDATE_KINDS as readonly string[]).not.toContain(forbidden);
    }
  });

  it('is exactly the frozen eight, in the frozen order', () => {
    expect([...CONTEXT_CANDIDATE_KINDS]).toEqual([
      'canonical_state',
      'project_evidence',
      'durable_user_memory',
      'open_loop',
      'conversation_continuity',
      'work_product_ref',
      'current_object',
      'working_set',
    ]);
  });
});
