/**
 * ATLAS RUNTIME STAGE 6 — PHASE 1: THE CONTEXTBUNDLE BUDGET (BEHAVIOURAL).
 *
 * These drive the REAL allocator in `src/renderer/lib/context/budget.ts` and the
 * real assembly in `assemble.ts`. They replaced the Phase-0 source probes.
 *
 * Frozen contract (architecture §18, Corrections 12 & 13):
 *   • LOCAL  hard cap 1,600 chars; CLOUD hard cap 4,000 chars.
 *   • The global cap always wins; category ceilings compete inside it.
 *   • Trimming is deterministic and high-priority kinds are protected.
 *   • Overflow is loud, never a silent drop.
 */

import { describe, it, expect } from 'vitest';
import {
  CLOUD_CONTEXT_BUNDLE_CAP,
  CLOUD_KIND_CEILINGS,
  LOCAL_CONTEXT_BUNDLE_CAP,
  LOCAL_KIND_CEILINGS,
  budgetFor,
  buildContextBundle,
  planContextBudget,
  renderCandidate,
  CONTEXT_CANDIDATE_KINDS,
} from '../lib/context';
import type {
  BudgetEntry,
  ContextCandidate,
  ContextCandidateKind,
  ContextProvenance,
  ContextRuntime,
} from '../lib/context';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';

const PROVENANCE: ContextProvenance = {
  sourceClass: 'application_state',
  evidenceBasis: 'canonical_application_state',
  epistemic: 'confirmed',
  currentness: 'current',
};

function makeCandidate(
  kind: ContextCandidateKind,
  over: Partial<ContextCandidate> = {}
): ContextCandidate {
  return {
    id: over.id ?? `${kind}-1`,
    kind,
    scope: 'project',
    projectId: PROJECT,
    body: 'B'.repeat(40),
    provenance: PROVENANCE,
    ...over,
  };
}

function kindsRecord(kinds: readonly ContextCandidateKind[], value: number): Record<ContextCandidateKind, number> {
  return Object.fromEntries(kinds.map((kind) => [kind, value])) as Record<ContextCandidateKind, number>;
}

describe('Stage-6 ContextBundle budget — frozen hard caps', () => {
  it('the local hard cap is 1,600 chars and the cloud hard cap is 4,000 chars', () => {
    expect(LOCAL_CONTEXT_BUNDLE_CAP).toBe(1600);
    expect(CLOUD_CONTEXT_BUNDLE_CAP).toBe(4000);
  });

  it('category ceilings compete inside the cap and never sum past it', () => {
    const localSum = Object.values(LOCAL_KIND_CEILINGS).reduce((a, b) => a + b, 0);
    const cloudSum = Object.values(CLOUD_KIND_CEILINGS).reduce((a, b) => a + b, 0);
    expect(localSum).toBeLessThanOrEqual(LOCAL_CONTEXT_BUNDLE_CAP);
    expect(cloudSum).toBeLessThanOrEqual(CLOUD_CONTEXT_BUNDLE_CAP);
  });

  it('resolves the runtime from the profile and honours an explicit override', () => {
    expect(budgetFor('chat_local').runtime).toBe('local');
    expect(budgetFor('chat_cloud').runtime).toBe('cloud');
    expect(budgetFor('chat_cloud', 'local').capChars).toBe(LOCAL_CONTEXT_BUNDLE_CAP);
    expect(budgetFor('chat_local', 'cloud').capChars).toBe(CLOUD_CONTEXT_BUNDLE_CAP);
  });

  it('resolves explicit runtimes exactly, never falling through to the cloud cap (F4)', () => {
    expect(budgetFor('chat_local', 'local').capChars).toBe(1600);
    expect(budgetFor('chat_cloud', 'cloud').capChars).toBe(4000);
    expect(budgetFor('chat_local', 'local').runtime).toBe('local');
    expect(budgetFor('chat_cloud', 'cloud').runtime).toBe('cloud');
  });

  it('fails closed on an invalid explicit runtime override instead of granting the cloud cap (F4)', () => {
    expect(() => budgetFor('chat_local', 'cloudx' as unknown as ContextRuntime)).toThrow(
      /Invalid runtime override/
    );
    let cap: number | undefined;
    let runtime: ContextRuntime | undefined;
    try {
      const bad = budgetFor('chat_local', 'cloudx' as unknown as ContextRuntime);
      cap = bad.capChars;
      runtime = bad.runtime;
    } catch {
      // expected: fail closed
    }
    expect(cap).toBeUndefined();
    expect(runtime).toBeUndefined();
  });

  it('fails closed on an invalid runtime override passed through the bundle builder (F4)', () => {
    expect(() =>
      buildContextBundle({
        profile: 'chat_local',
        projectId: PROJECT,
        runtime: 'cloudx' as unknown as ContextRuntime,
        candidates: [makeCandidate('canonical_state', { id: 'state-1' })],
      })
    ).toThrow(/Invalid runtime override/);
  });
});

describe('Stage-6 ContextBundle budget — the allocator enforces both limits', () => {
  it('drops a candidate that would cross its category ceiling', () => {
    const budget = {
      runtime: 'local' as const,
      capChars: 10_000,
      ceilings: { ...LOCAL_KIND_CEILINGS, canonical_state: 100 },
    };
    const entries: BudgetEntry[] = [
      { candidate: makeCandidate('canonical_state', { id: 'a' }), line: 'x'.repeat(60) },
      { candidate: makeCandidate('canonical_state', { id: 'b' }), line: 'y'.repeat(60) },
    ];
    const plan = planContextBudget(entries, budget);
    expect(plan.included.map((e) => e.candidate.id)).toEqual(['a']);
    expect(plan.droppedByKind.canonical_state).toBe(1);
    expect(plan.overflowPrevented).toBe(true);
  });

  it('the global cap dominates category ceilings and keeps the earlier (higher-priority) entry', () => {
    const budget = {
      runtime: 'local' as const,
      capChars: 1000,
      ceilings: kindsRecord(CONTEXT_CANDIDATE_KINDS, 10_000),
    };
    const entries: BudgetEntry[] = [
      { candidate: makeCandidate('current_object', { id: 'keep' }), line: 'c'.repeat(300) },
      { candidate: makeCandidate('canonical_state', { id: 'drop-state' }), line: 's'.repeat(800) },
      { candidate: makeCandidate('working_set', { id: 'drop-set' }), line: 'w'.repeat(800) },
    ];
    const plan = planContextBudget(entries, budget);
    expect(plan.included.map((e) => e.candidate.id)).toEqual(['keep']);
    expect(plan.usedChars).toBe(300);
    expect(plan.overflowPrevented).toBe(true);
  });
});

describe('Stage-6 ContextBundle budget — end-to-end adversarial load', () => {
  function adversarialCandidates(countPerKind: number): ContextCandidate[] {
    const out: ContextCandidate[] = [];
    for (const kind of CONTEXT_CANDIDATE_KINDS) {
      for (let i = 0; i < countPerKind; i += 1) {
        out.push(makeCandidate(kind, { id: `${kind}-${i}` }));
      }
    }
    return out;
  }

  it('local bundle never exceeds 1,600 chars, whatever the candidate volume', () => {
    const bundle = buildContextBundle({
      profile: 'chat_local',
      projectId: PROJECT,
      candidates: adversarialCandidates(8),
    });
    expect(bundle.text.length).toBeLessThanOrEqual(LOCAL_CONTEXT_BUNDLE_CAP);
    expect(bundle.text.length).toBeGreaterThan(0);
    expect(bundle.diagnostics.overflowPrevented).toBe(true);
    expect(bundle.diagnostics.usedChars).toBe(bundle.text.length);
  });

  it('cloud bundle never exceeds 4,000 chars, whatever the candidate volume', () => {
    const bundle = buildContextBundle({
      profile: 'chat_cloud',
      projectId: PROJECT,
      candidates: adversarialCandidates(8),
    });
    expect(bundle.text.length).toBeLessThanOrEqual(CLOUD_CONTEXT_BUNDLE_CAP);
    expect(bundle.text.length).toBeGreaterThan(0);
    expect(bundle.diagnostics.usedChars).toBe(bundle.text.length);
  });

  it('no included kind exceeds its own category ceiling', () => {
    const bundle = buildContextBundle({
      profile: 'chat_local',
      projectId: PROJECT,
      candidates: adversarialCandidates(8),
    });
    const charsByKind = new Map<string, number>();
    for (const candidate of bundle.candidates) {
      const cost = renderCandidate(candidate).length + 1;
      charsByKind.set(candidate.kind, (charsByKind.get(candidate.kind) ?? 0) + cost);
    }
    for (const [kind, used] of charsByKind) {
      expect(used, `${kind} exceeded its local ceiling`).toBeLessThanOrEqual(
        LOCAL_KIND_CEILINGS[kind as ContextCandidateKind]
      );
    }
  });

  it('is deterministic — identical input yields byte-identical output', () => {
    const candidates = adversarialCandidates(5);
    const first = buildContextBundle({ profile: 'chat_local', projectId: PROJECT, candidates });
    const second = buildContextBundle({ profile: 'chat_local', projectId: PROJECT, candidates });
    expect(second.text).toBe(first.text);
    expect(second.diagnostics.includedTotal).toBe(first.diagnostics.includedTotal);
  });
});

describe('Stage-6 ContextBundle budget — diagnostics are bounded and honest', () => {
  it('reports included, dropped, per-kind and overflow', () => {
    const candidates = [
      makeCandidate('canonical_state', { id: 'state-1' }),
      makeCandidate('working_set', { id: 'set-1' }),
    ];
    const bundle = buildContextBundle({ profile: 'chat_local', projectId: PROJECT, candidates });
    const d = bundle.diagnostics;
    expect(d.profile).toBe('chat_local');
    expect(d.runtime).toBe('local');
    expect(d.capChars).toBe(LOCAL_CONTEXT_BUNDLE_CAP);
    expect(d.candidateTotal).toBe(2);
    expect(d.includedTotal).toBe(2);
    expect(d.droppedTotal).toBe(0);
    expect(d.includedByKind.canonical_state).toBe(1);
    expect(d.includedByKind.working_set).toBe(1);
  });
});

describe('Stage-6 ContextBundle budget — fail-closed validation', () => {
  it('refuses invalid candidates by reason and renders none of them', () => {
    const bad = [
      makeCandidate('canonical_state', { id: '' }),
      makeCandidate('canonical_state', { kind: 'nope' as unknown as ContextCandidateKind }),
      makeCandidate('canonical_state', { scope: 'project', projectId: null }),
      makeCandidate('canonical_state', { body: '' }),
      makeCandidate('canonical_state', { dedupeKey: '  ' }),
      makeCandidate('canonical_state', {
        provenance: { ...PROVENANCE, sourceClass: 'user_assertion' as never },
      }),
    ];
    const bundle = buildContextBundle({ profile: 'chat_local', projectId: PROJECT, candidates: bad });
    expect(bundle.text).toBe('');
    expect(bundle.diagnostics.includedTotal).toBe(0);
    expect(bundle.diagnostics.rejectedByReason.missing_id).toBe(1);
    expect(bundle.diagnostics.rejectedByReason.unknown_kind).toBe(1);
    expect(bundle.diagnostics.rejectedByReason.missing_project_id).toBe(1);
    expect(bundle.diagnostics.rejectedByReason.invalid_body).toBe(1);
    expect(bundle.diagnostics.rejectedByReason.malformed_dedupe_key).toBe(1);
    expect(bundle.diagnostics.rejectedByReason.invalid_provenance).toBe(1);
  });

  it('does not reinterpret a project candidate without a project id as global', () => {
    const bundle = buildContextBundle({
      profile: 'chat_local',
      projectId: PROJECT,
      candidates: [makeCandidate('canonical_state', { id: 'x', projectId: null })],
    });
    expect(bundle.text).toBe('');
    expect(bundle.diagnostics.rejectedByReason.missing_project_id).toBe(1);
    expect(bundle.diagnostics.includedByKind.canonical_state).toBeUndefined();
  });
});
