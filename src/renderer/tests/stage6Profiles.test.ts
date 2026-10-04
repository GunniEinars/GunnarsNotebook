/**
 * ATLAS RUNTIME STAGE 6 — PHASE 1: THE CONTEXT PROFILE MATRIX (BEHAVIOURAL).
 *
 * These inspect the REAL exported profile definitions of
 * `src/renderer/lib/context/profiles.ts`. They replaced the Phase-0 absence
 * probes: the profile matrix now exists, so a source-text probe would prove
 * nothing.
 *
 * Frozen contract (architecture §16, Correction 8):
 *   Promoted assertions (`durable_user_memory`) are in scope for chat cloud,
 *   chat local, artifact and notebook and are NOT ambient for the loop or for
 *   communication analysis. The loop gets observation/state, open loops, the
 *   current object and (only as needed) the working set — zero durable user
 *   memory, zero conversation continuity, zero generated narrative.
 */

import { describe, it, expect } from 'vitest';
import {
  CONTEXT_CANDIDATE_KINDS,
  CONTEXT_PROFILE_IDS,
  CONTEXT_PROFILES,
  KIND_PRIORITY,
  profileAllowsCandidate,
  profileAllowsKind,
  profileOf,
} from '../lib/context';
import type { ContextCandidateKind, ContextProfileId } from '../lib/context';

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

const ALL_KINDS: ContextCandidateKind[] = [...CONTEXT_CANDIDATE_KINDS];

describe('Stage-6 context profiles — the six capabilities exist', () => {
  it('declares exactly the six frozen profile ids', () => {
    expect(sorted(CONTEXT_PROFILE_IDS)).toEqual(
      sorted([
        'chat_cloud',
        'chat_local',
        'loop',
        'artifact',
        'notebook',
        'communication_analysis',
      ])
    );
  });

  it('resolves every declared profile and each carries its own id', () => {
    for (const id of CONTEXT_PROFILE_IDS) {
      expect(profileOf(id).id).toBe(id);
    }
  });

  it('does not fall back to a broader profile for an unknown id', () => {
    expect(profileOf('nope' as unknown as ContextProfileId)).toBeUndefined();
  });
});

describe('Stage-6 context profiles — the frozen kind matrix', () => {
  it('CHAT CLOUD admits every candidate kind', () => {
    expect(sorted(CONTEXT_PROFILES.chat_cloud.allowedKinds)).toEqual(sorted(ALL_KINDS));
  });

  it('CHAT LOCAL admits every candidate kind (tighter budgets, same types)', () => {
    expect(sorted(CONTEXT_PROFILES.chat_local.allowedKinds)).toEqual(sorted(ALL_KINDS));
  });

  it('LOOP admits only observation/state, open loops, current object and working set', () => {
    expect(sorted(CONTEXT_PROFILES.loop.allowedKinds)).toEqual(
      sorted(['canonical_state', 'open_loop', 'current_object', 'working_set'])
    );
  });

  it('LOOP excludes durable user memory and conversation continuity', () => {
    expect(profileAllowsKind(CONTEXT_PROFILES.loop, 'durable_user_memory')).toBe(false);
    expect(profileAllowsKind(CONTEXT_PROFILES.loop, 'conversation_continuity')).toBe(false);
    expect(profileAllowsKind(CONTEXT_PROFILES.loop, 'project_evidence')).toBe(false);
    expect(profileAllowsKind(CONTEXT_PROFILES.loop, 'work_product_ref')).toBe(false);
  });

  it('ARTIFACT admits state, evidence, promoted assertions, work products and the current object', () => {
    expect(sorted(CONTEXT_PROFILES.artifact.allowedKinds)).toEqual(
      sorted([
        'canonical_state',
        'project_evidence',
        'durable_user_memory',
        'work_product_ref',
        'current_object',
      ])
    );
    // No raw conversation continuity.
    expect(profileAllowsKind(CONTEXT_PROFILES.artifact, 'conversation_continuity')).toBe(false);
  });

  it('NOTEBOOK admits continuity but not open loops or the working set', () => {
    expect(sorted(CONTEXT_PROFILES.notebook.allowedKinds)).toEqual(
      sorted([
        'canonical_state',
        'project_evidence',
        'durable_user_memory',
        'conversation_continuity',
        'work_product_ref',
      ])
    );
    expect(profileAllowsKind(CONTEXT_PROFILES.notebook, 'open_loop')).toBe(false);
    expect(profileAllowsKind(CONTEXT_PROFILES.notebook, 'working_set')).toBe(false);
  });

  it('COMMUNICATION ANALYSIS stays a narrow specialist input', () => {
    const kinds = CONTEXT_PROFILES.communication_analysis.allowedKinds;
    expect(kinds.length).toBeLessThanOrEqual(3);
    // It receives the source communication and canonical candidate records.
    expect(sorted(kinds)).toEqual(sorted(['canonical_state', 'project_evidence', 'current_object']));
    for (const forbidden of [
      'durable_user_memory',
      'conversation_continuity',
      'open_loop',
      'working_set',
      'work_product_ref',
    ]) {
      expect(profileAllowsKind(CONTEXT_PROFILES.communication_analysis, forbidden as ContextCandidateKind)).toBe(
        false
      );
    }
  });

  it('every allowed kind is a real candidate kind — no retyped vocabulary', () => {
    for (const id of CONTEXT_PROFILE_IDS) {
      for (const kind of CONTEXT_PROFILES[id].allowedKinds) {
        expect(ALL_KINDS).toContain(kind);
      }
    }
  });
});

describe('Stage-6 context profiles — generated narrative is never ambient except where stated', () => {
  it('only NOTEBOOK admits model-generated narrative', () => {
    const admitting = CONTEXT_PROFILE_IDS.filter((id) => CONTEXT_PROFILES[id].allowsGeneratedNarrative);
    expect(admitting).toEqual(['notebook']);
  });

  it('a model-generated candidate is refused by chat local and the loop', () => {
    expect(profileAllowsCandidate(CONTEXT_PROFILES.chat_local, 'canonical_state', true)).toBe(false);
    expect(profileAllowsCandidate(CONTEXT_PROFILES.loop, 'canonical_state', true)).toBe(false);
    // The same candidate without the generated flag is admitted.
    expect(profileAllowsCandidate(CONTEXT_PROFILES.chat_local, 'canonical_state', false)).toBe(true);
  });
});

describe('Stage-6 context profiles — kind priority is total', () => {
  it('covers every kind, with the current object highest and the working set lowest', () => {
    for (const kind of ALL_KINDS) {
      expect(typeof KIND_PRIORITY[kind]).toBe('number');
    }
    const entries = [...ALL_KINDS].sort((a, b) => KIND_PRIORITY[b] - KIND_PRIORITY[a]);
    expect(entries[0]).toBe('current_object');
    expect(entries[entries.length - 1]).toBe('working_set');
  });
});
