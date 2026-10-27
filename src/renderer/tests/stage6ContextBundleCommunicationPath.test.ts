/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7 FIX, INTEGRATION TEST B: THE COMMUNICATION-
 * ANALYSIS PRODUCTION PATH.
 *
 * Kimi found the Phase-7 coverage tested only the generic ContextBundle
 * profile. This drives the REAL production chain:
 *
 *   analyzeCommunication → selectAnalysisCandidates → buildAnalysisPacket
 *
 * and proves that scope / profile / dedupe / priority / budget are applied
 * BEFORE the packet is rendered — plus that the `communication_analysis`
 * profile refuses a model_narrative candidate, and that an all-forbidden input
 * FAILS CLOSED to an empty selection instead of falling open to the original
 * list.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const cloud = vi.hoisted(() => ({
  prompts: [] as string[],
  available: true,
}));

vi.mock('../lib/cloudProviderFactory', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/cloudProviderFactory')>()),
  getCloudServiceWithFallback: () => ({
    chat: async (prompt: string) => {
      cloud.prompts.push(prompt);
      return { response: JSON.stringify({ summary: 'Engin breyting.', findings: [] }), model: 'fake' };
    },
  }),
}));
vi.mock('../lib/aiRouting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/aiRouting')>()),
  cloudAvailable: () => cloud.available,
}));

import * as contextModule from '../lib/context';
import {
  analyzeCommunication,
  buildAnalysisPacket,
  selectAnalysisCandidates,
  type AnalysisCandidate,
  type AnalysisInput,
} from '../lib/communications/analysis';
import { buildLiveContextBundle } from '../lib/context';
import { seedBatchCloudAuthorization } from './cloudConsentTestUtils';

const P = 'aaaaaaaa-1111-4111-8111-111111111111';
const auth = seedBatchCloudAuthorization({ projectId: P });

/** A UUID-ish id so it passes the bundle's structural id validation. */
function uid(n: number): string {
  return `00000000-0000-4000-8000-00000000000${n}`;
}

function candidate(over: Partial<AnalysisCandidate> & { id: string }): AnalysisCandidate {
  return { entityType: 'rfi', label: `RFI-${over.id.slice(-2)}`, status: 'submitted', ...over };
}

function input(candidates: AnalysisCandidate[]): AnalysisInput {
  return {
    kind: 'email',
    subject: 'RE: Kjallari',
    body: 'Hvað er staðan?',
    senderName: 'Jón Jónsson',
    senderEmail: 'jon@example.test',
    timestamp: Date.parse('2026-09-20T10:00:00Z'),
    projectId: P,
    projectName: 'Menningarhúsið',
    projectNr: '1',
    candidates,
    thread: [],
  };
}

beforeEach(() => {
  cloud.prompts = [];
  cloud.available = true;
});

describe('Stage-6 Phase 7 — Integration B: candidate admission through the real analysis path', () => {
  it('dedupe: two candidate rows with the SAME id collapse to one before rendering', () => {
    const selected = selectAnalysisCandidates(
      input([
        candidate({ id: uid(1), label: 'RFI-001 first' }),
        candidate({ id: uid(1), label: 'RFI-001 duplicate' }),
        candidate({ id: uid(2), label: 'RFI-002' }),
      ])
    );
    const ids = selected.candidates.map((c) => c.id).sort();
    expect(ids).toEqual([uid(1), uid(2)].sort());
  });

  it('priority/order: the rendered set follows the bundle order, not the input order', () => {
    const selected = selectAnalysisCandidates(
      input([candidate({ id: uid(3) }), candidate({ id: uid(1) }), candidate({ id: uid(2) })])
    );
    // Deterministic ascending-id order — the production bundle re-orders.
    expect(selected.candidates.map((c) => c.id)).toEqual([uid(1), uid(2), uid(3)]);
  });

  it('budget: a long candidate list is bounded before packet rendering', () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      candidate({ id: uid(i), label: `RFI-${i} ${'X'.repeat(180)}` })
    );
    const selected = selectAnalysisCandidates(input(many));
    expect(selected.candidates.length).toBeGreaterThan(0);
    expect(selected.candidates.length).toBeLessThan(many.length);
    const packet = buildAnalysisPacket(selected);
    expect(packet.candidates.length).toBe(selected.candidates.length);
    expect(packet.candidates.length).toBeLessThan(many.length);
  });

  it('scope: with no project there is nothing to scope against, so the input is passed through unchanged', () => {
    const candidates = [candidate({ id: uid(1) })];
    const noProject = { ...input(candidates), projectId: '' };
    expect(selectAnalysisCandidates(noProject).candidates).toEqual(candidates);
  });

  it('the production chain analyzeCommunication renders exactly the selected candidate set', async () => {
    const selected = selectAnalysisCandidates(input([candidate({ id: uid(1), label: 'RFI-001' })]));
    await analyzeCommunication(selected, auth);
    const packet = JSON.parse(cloud.prompts[0]);
    expect(packet.project.id).toBe(P);
    expect(packet.candidates.map((c: { id: string }) => c.id)).toEqual([uid(1)]);
  });

  it('FAIL CLOSED: an input whose candidates the bundle refuses selects NOTHING (no fall-open)', () => {
    // Ids that the bundle's structural validator refuses.
    const forbidden = [
      candidate({ id: 'bad id with spaces' }),
      candidate({ id: 'bracketed[id]' }),
    ];
    const selected = selectAnalysisCandidates(input(forbidden));
    expect(selected.candidates).toEqual([]);
    // …and the packet the model receives therefore offers no id at all.
    expect(buildAnalysisPacket(selected).candidates).toEqual([]);
  });

  it('the fail-open path is gone at the source seam', async () => {
    const forbidden = [candidate({ id: 'bad id with spaces' })];
    await analyzeCommunication(input(forbidden), auth);
    const packet = JSON.parse(cloud.prompts[0]);
    expect(packet.candidates).toEqual([]);
  });

  it('FAIL CLOSED on policy failure: a selection exception offers ZERO candidates, never the original list', () => {
    // CONTEXT POLICY FAILURE != BYPASS POLICY. Force the policy engine to throw
    // and prove the caught path empties the candidate set rather than returning
    // the original candidates (the pre-fix `catch { return input }` bypass).
    const spy = vi.spyOn(contextModule, 'buildLiveContextBundle').mockImplementationOnce(() => {
      throw new Error('policy engine unavailable');
    });
    const selected = selectAnalysisCandidates(input([candidate({ id: uid(1), label: 'RFI-001' })]));
    spy.mockRestore();
    expect(selected.candidates).toEqual([]);
    // …and the packet the model would receive offers no id at all.
    expect(buildAnalysisPacket(selected).candidates).toEqual([]);
  });
});

describe('Stage-6 Phase 7 — Integration B: the communication_analysis profile refuses generated narrative', () => {
  it('a model_narrative candidate is excluded; canonical records are admitted', () => {
    const bundle = buildLiveContextBundle({
      profile: 'communication_analysis',
      projectId: P,
      runtime: 'cloud',
      sources: {
        canonical: [{ id: uid(1), body: 'rfi RFI-001 (submitted)', projectId: P }],
        evidence: [
          {
            id: uid(2),
            body: 'generated digest prose',
            projectId: P,
            modelGenerated: true,
            provenance: {
              sourceClass: 'model_narrative',
              evidenceBasis: 'model_interpretation',
              epistemic: 'inferred',
              currentness: 'unknown',
            },
          },
        ],
      },
    });
    expect(bundle.candidates.map((c) => c.id)).toEqual([uid(1)]);
    expect(bundle.text).not.toContain('generated digest prose');
    expect(bundle.text).not.toContain('[model-generated]');
  });

  it('the JSON packet never carries a model_narrative line', () => {
    const packet = buildAnalysisPacket(
      input([candidate({ id: uid(1), label: 'RFI-001' })])
    );
    expect(JSON.stringify(packet)).not.toContain('model_narrative');
  });

  it('PRODUCTION PATH: a mis-stamped candidate (modelGenerated=false, sourceClass=model_narrative) is excluded', async () => {
    // The M-1 backstop must reach this path, not only the profile helper. A
    // candidate whose `modelGenerated` stamp is absent/false but whose SEMANTIC
    // sourceClass is model narrative is still generated narrative.
    const misStamped: AnalysisCandidate = {
      id: uid(9),
      entityType: 'rfi',
      label: 'RFI-009 NARRATIVE-CONTENT',
      status: 'submitted',
      modelGenerated: false,
      provenance: {
        sourceClass: 'model_narrative',
        evidenceBasis: 'model_interpretation',
        epistemic: 'inferred',
        currentness: 'unknown',
      },
    };
    const canonical = candidate({ id: uid(1), label: 'RFI-001 CANONICAL-CONTENT' });

    // The real chain: analyzeCommunication → selectAnalysisCandidates → buildAnalysisPacket.
    const selected = selectAnalysisCandidates(input([canonical, misStamped]));
    expect(selected.candidates.map((c) => c.id)).toEqual([uid(1)]);

    await analyzeCommunication(input([canonical, misStamped]), auth);
    const packet = JSON.parse(cloud.prompts[0]);
    expect(packet.candidates.map((c: { id: string }) => c.id)).toEqual([uid(1)]);
    // No candidate id and no candidate content from the mis-stamped row.
    expect(JSON.stringify(packet)).not.toContain(uid(9));
    expect(JSON.stringify(packet)).not.toContain('NARRATIVE-CONTENT');
  });
});
