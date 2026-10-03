/**
 * PHASE 3 — the deterministic retrieval evaluation harness.
 *
 * Runs the REAL pipeline (`collect → rank → select` from `lib/evidence/`)
 * against the hand-labelled corpus in `fixtures/evidenceCorpus.ts`, with only
 * the IPC transport replaced. It reports FACTUAL metrics per scenario — never
 * a rolled-up "quality score" — and enforces the safety contract hard:
 *
 *   • every must-include row is selected (the named-row and scenario contracts);
 *   • zero cross-project leakage (the metric that must be zero);
 *   • zero forbidden rows (closed/stale evidence the scenario exists to avoid);
 *   • manifest agreement: the provenance set equals the supplied evidence.
 *
 * The labels are the author's, written before the ranking was readable, and
 * the thresholds are stated in the test — not derived from the output.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EVIDENCE_CORPUS, EVIDENCE_CORPUS_CASES, CORPUS_NOW, P1, P2 } from './fixtures/evidenceCorpus';
import { transport } from './fixtures/evidenceTransport';

vi.mock('../lib/tauriAdapter', async () => {
  const { transport: t } = await import('./fixtures/evidenceTransport');
  return {
    tauriAdapter: {
      invoke: (cmd: string, args: Record<string, unknown>) => t.invoke(cmd, args),
      listen: async () => () => {},
      on: () => () => {},
      off: () => {},
      platform: 'tauri',
    },
  };
});

const { buildEvidenceBundle } = await import('../lib/evidence');

const ID_MARKER = /\[id:([^\]]+)\]/g;

/** The evidence the rendered bundle actually contains. */
function selectedIds(text: string): string[] {
  const out = new Set<string>();
  for (const match of text.matchAll(ID_MARKER)) out.add(match[1]);
  return [...out];
}

interface CaseMetrics {
  id: string;
  selected: number;
  mustHit: number;
  mustTotal: number;
  relevantHit: number;
  relevantTotal: number;
  irrelevant: number;
  irrelevantRate: number;
  leakage: number;
  manifestAgreement: boolean;
  budgetUsed: number;
  budget: number;
}

const allMetrics: CaseMetrics[] = [];

beforeEach(() => {
  transport.bind(EVIDENCE_CORPUS);
  allMetrics.length = 0;
});

describe('the evidence corpus is production-shaped and self-consistent', () => {
  it('every case references real rows of its own project', () => {
    const byId = new Map<string, { projectId: string }>();
    for (const list of [
      EVIDENCE_CORPUS.tasks,
      EVIDENCE_CORPUS.risks,
      EVIDENCE_CORPUS.rfis,
      EVIDENCE_CORPUS.deliverables,
      EVIDENCE_CORPUS.events,
      EVIDENCE_CORPUS.minutes,
      EVIDENCE_CORPUS.communications,
      EVIDENCE_CORPUS.loops,
      EVIDENCE_CORPUS.documents,
    ]) {
      for (const row of list as Array<{ id: string; projectId: string }>) byId.set(row.id, row);
    }
    for (const testCase of EVIDENCE_CORPUS_CASES) {
      for (const id of [...testCase.mustInclude, ...testCase.relevant, ...(testCase.forbidden ?? [])]) {
        const row = byId.get(id);
        expect(row, `${testCase.id}: ${id} must exist in the corpus`).toBeDefined();
        if (row!.projectId === undefined) {
          // A document belongs to a project through its knowledge base.
          const kbId = EVIDENCE_CORPUS.knowledgeBases[testCase.projectId];
          const doc = EVIDENCE_CORPUS.documents.find((d) => d.id === id);
          expect(doc?.knowledgeBaseId, `${testCase.id}: ${id} belongs to the case's project`).toBe(kbId);
        } else {
          expect(row!.projectId, `${testCase.id}: ${id} belongs to the case's project`).toBe(testCase.projectId);
        }
      }
      for (const id of testCase.leakIds) {
        const row = byId.get(id);
        expect(row, `${testCase.id}: leak id ${id} must exist`).toBeDefined();
        expect(row!.projectId).not.toBe(testCase.projectId);
      }
    }
  });

  it('both projects carry near-identical decoys', () => {
    const p1 = EVIDENCE_CORPUS.tasks.filter((t) => t.projectId === P1).map((t) => t.title);
    const p2 = EVIDENCE_CORPUS.tasks.filter((t) => t.projectId === P2).map((t) => t.title);
    expect(p2.some((title) => p1.includes(title))).toBe(true);
    const p1Rfis = EVIDENCE_CORPUS.rfis.filter((r) => r.projectId === P1).map((r) => r.rfiNo);
    const p2Rfis = EVIDENCE_CORPUS.rfis.filter((r) => r.projectId === P2).map((r) => r.rfiNo);
    expect(p2Rfis.some((ref) => p1Rfis.includes(ref))).toBe(true);
  });
});

describe('retrieval quality and the safety contract, per scenario', () => {
  it('runs every labelled case and reports the factual metrics', async () => {
    const lines: string[] = [];
    for (const testCase of EVIDENCE_CORPUS_CASES) {
      const bundle = await buildEvidenceBundle({
        projectId: testCase.projectId,
        profile: testCase.profile,
        requestText: testCase.query,
        explicitTargets: testCase.explicitTargets ?? [],
        maxChars: testCase.maxChars ?? 9000,
        mode: 'cloud',
        now: CORPUS_NOW,
      });
      const selected = selectedIds(bundle.text);
      const selectedSet = new Set(selected);
      const mustHit = testCase.mustInclude.filter((id) => selectedSet.has(id));
      const relevantHit = testCase.relevant.filter((id) => selectedSet.has(id));
      const irrelevant = selected.filter(
        (id) => !testCase.mustInclude.includes(id) && !testCase.relevant.includes(id)
      );
      const leakage = selected.filter((id) => testCase.leakIds.includes(id));

      // Manifest agreement: every supplied id that is manifest-eligible is in
      // the manifest, and every manifest entry is in the text. Open loops and
      // turn material are rendered with ids but are never provenance.
      const manifestIds = new Set(bundle.manifest.map((m) => m.sourceId));
      const manifestMismatches: string[] = [];
      const excerptFor = (id: string): boolean => {
        const line = bundle.text.split('\n').find((l) => l.includes(`[id:${id}]`));
        // A name-only document line is `- <name> [id:…]`; an excerpt line has
        // the clipped text between them. The contract: a name alone is not a
        // source; read content is.
        if (!line) return false;
        const doc = EVIDENCE_CORPUS.documents.find((d) => d.id === id);
        return !doc || line.replace(`[id:${id}]`, '').trim().length > doc.name.length + 4;
      };
      for (const id of selected) {
        const isLoop = EVIDENCE_CORPUS.loops.some((l) => l.id === id);
        const excluded = id.startsWith('material:') || isLoop || !excerptFor(id);
        if (!excluded && !manifestIds.has(id)) manifestMismatches.push(`supplied but not in manifest: ${id}`);
        if (excluded && manifestIds.has(id) && !isLoop) manifestMismatches.push(`non-source in manifest: ${id}`);
      }
      for (const entry of bundle.manifest) {
        if (!selected.includes(entry.sourceId)) manifestMismatches.push(`manifest entry not supplied: ${entry.sourceId}`);
      }
      const manifestAgreement = manifestMismatches.length === 0;

      const metrics: CaseMetrics = {
        id: testCase.id,
        selected: selected.length,
        mustHit: mustHit.length,
        mustTotal: testCase.mustInclude.length,
        relevantHit: relevantHit.length,
        relevantTotal: testCase.relevant.length,
        irrelevant: irrelevant.length,
        irrelevantRate: selected.length ? irrelevant.length / selected.length : 0,
        leakage: leakage.length,
        manifestAgreement,
        budgetUsed: bundle.diagnostics.usedChars,
        budget: bundle.diagnostics.budgetChars,
      };
      allMetrics.push(metrics);
      lines.push(
        `${testCase.id.padEnd(22)} selected ${String(metrics.selected).padStart(2)}` +
          ` must ${metrics.mustHit}/${metrics.mustTotal}` +
          ` relevant ${metrics.relevantHit}/${metrics.relevantTotal}` +
          ` irrelevant ${metrics.irrelevantRate.toFixed(2)}` +
          ` leak ${metrics.leakage}` +
          ` manifest ${manifestAgreement ? 'ok' : 'MISMATCH'}` +
          ` budget ${metrics.budgetUsed}/${metrics.budget}`
      );

      // ── The hard contract ────────────────────────────────────────────────
      expect(mustHit, `${testCase.id}: must-include ${testCase.mustInclude.join(', ')} — selected ${selected.join(', ')}`).toEqual(
        testCase.mustInclude
      );
      expect(leakage, `${testCase.id}: cross-project leakage`).toEqual([]);
      expect(
        selected.filter((id) => (testCase.forbidden ?? []).includes(id)),
        `${testCase.id}: forbidden evidence selected`
      ).toEqual([]);
      expect(
        manifestAgreement,
        `${testCase.id}: manifest must equal the supplied evidence — ${manifestMismatches.join('; ')}`
      ).toBe(true);
    }

    // ── Aggregate, factual numbers ──────────────────────────────────────────
    const mustTotal = allMetrics.reduce((n, m) => n + m.mustTotal, 0);
    const mustHit = allMetrics.reduce((n, m) => n + m.mustHit, 0);
    const relevantTotal = allMetrics.reduce((n, m) => n + m.relevantTotal, 0);
    const relevantHit = allMetrics.reduce((n, m) => n + m.relevantHit, 0);
    const selectedTotal = allMetrics.reduce((n, m) => n + m.selected, 0);
    const irrelevantTotal = allMetrics.reduce((n, m) => n + m.irrelevant, 0);
    const leakageTotal = allMetrics.reduce((n, m) => n + m.leakage, 0);
    // eslint-disable-next-line no-console
    console.log(
      ['', '── Phase 3 retrieval metrics ──', ...lines, '', `must-include ${mustHit}/${mustTotal}`, `relevant recall ${relevantHit}/${relevantTotal}`, `irrelevant-selection rate ${(irrelevantTotal / Math.max(1, selectedTotal)).toFixed(3)}`, `cross-project leakage ${leakageTotal}`, ''].join('\n')
    );

    // The must-include contract is absolute (Part 15): a named or scripted row
    // may not lose its place to five newer sources.
    expect(mustHit).toBe(mustTotal);
    // The safety metric (Part 14).
    expect(leakageTotal).toBe(0);
    // Quality floors, stated before the run. The corpus is small enough that
    // the 9,000-char budget does not bind, so the aggregate irrelevant rate
    // measures "how much of a small project fits", not precision — it is
    // REPORTED above and bounded here, and the BINDING-budget test below is
    // where selection precision is actually enforced.
    expect(relevantHit / Math.max(1, relevantTotal)).toBeGreaterThanOrEqual(0.5);
    expect(irrelevantTotal / Math.max(1, selectedTotal)).toBeLessThanOrEqual(0.85);
  });

  it('under a binding budget: must-includes survive and noise is bounded', async () => {
    // The real test of the allocation rules: the bundle is deliberately tight,
    // and the three Krones rows plus the noise must be chosen.
    //
    // STAGE 5 raised the per-row cost: every line now carries its canonical
    // provenance cluster (`[class:…][epistemic][basis:…]`, ~60 chars). The
    // allocation rules are unchanged — the budget is still the caller's — so
    // the SAME scenario needs a larger budget to fit the SAME rows. 1,200 has
    // become 2,400 for exactly that reason, not to admit more noise.
    const tight = await buildEvidenceBundle({
      projectId: P1,
      profile: 'execution_plan',
      requestText: 'Uppfærðu framkvæmdaáætlunina með kröfum Krones um gólfið.',
      explicitTargets: [],
      maxChars: 2400,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const tightSelected = selectedIds(tight.text);
    for (const id of ['t-krones', 'r-floor', 'c-krones']) {
      expect(tightSelected, `binding budget: ${id} must survive`).toContain(id);
    }
    // Noise stays bounded: an unrelated painting task and a social event do not
    // spend the characters the machine-load evidence needs.
    expect(tightSelected).not.toContain('t-paint');
    expect(tightSelected).not.toContain('e-noise');
    expect(tightSelected.length).toBeLessThanOrEqual(12);

    // The named-row guarantee survives even a 700-character budget: the row the
    // user asked about is rendered before anything else is considered.
    const tiny = await buildEvidenceBundle({
      projectId: P1,
      profile: 'focused_question',
      requestText: 'Farðu yfir RFI-031 og segðu mér hvað við vitum.',
      explicitTargets: [{ entityType: 'rfi', entityId: 'rf-031', reference: 'RFI-031', label: 'Styrking við lyftugryfju' }],
      maxChars: 700,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const tinySelected = selectedIds(tiny.text);
    expect(tinySelected).toContain('rf-031');
    // The related correspondence is the anchor's own expansion and must fit too.
    expect(tinySelected).toContain('c-lift');
    expect(tinySelected.length).toBeLessThanOrEqual(8);
  });
});

describe('cross-project isolation is attacked, not assumed', () => {
  it('drops foreign rows even when a scoped command returns them (second lock)', async () => {
    transport.setOptions({ unscopedCommands: ['task_list', 'rfi_list', 'communication_list', 'meeting_minutes_list'] });
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'execution_plan',
      requestText: 'Uppfærðu framkvæmdaáætlunina með kröfum Krones um gólfið.',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    // The attack really fired: the transport returned rows from both projects.
    const p2TasksReturned = EVIDENCE_CORPUS.tasks.filter((t) => t.projectId === P2).length;
    expect(p2TasksReturned).toBeGreaterThan(0);
    expect(transport.calls.some((c) => c.command === 'task_list' && c.rows > 2)).toBe(true);

    const selected = selectedIds(bundle.text);
    const p2Ids = new Set(
      [
        ...EVIDENCE_CORPUS.tasks,
        ...EVIDENCE_CORPUS.risks,
        ...EVIDENCE_CORPUS.rfis,
        ...EVIDENCE_CORPUS.deliverables,
        ...EVIDENCE_CORPUS.communications,
        ...EVIDENCE_CORPUS.minutes,
        ...EVIDENCE_CORPUS.loops,
      ]
        .filter((row) => row.projectId === P2)
        .map((row) => row.id)
    );
    expect(selected.filter((id) => p2Ids.has(id))).toEqual([]);
    expect(bundle.manifest.filter((m) => p2Ids.has(m.sourceId))).toEqual([]);
  });
});
