/**
 * PHASE 3 — the non-vacuity proof (Part 39).
 *
 * The evaluation corpus is also run against the FROZEN 3.71.1 selector — a
 * byte-extract of `lib/artifacts/contextBuilder.ts` at `0629f29`, with only its
 * import paths rewritten — so the new acceptance cases can be shown to FAIL
 * against the behaviour Phase 3 replaced, rather than merely passing around
 * whatever the new code does.
 *
 * The legacy selector is given every advantage that existed: the same corpus,
 * the same transport, the same budget, and the `referencedEntities` channel it
 * accepted. It still cannot reach correspondence (it never read the ledger),
 * cannot surface an explicitly named terminal row (it read "RFIs awaiting a
 * response" only), and has no epistemic vocabulary at all — which is exactly
 * what Phase 3 exists to fix.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EVIDENCE_CORPUS, EVIDENCE_CORPUS_CASES, CORPUS_NOW } from './fixtures/evidenceCorpus';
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
const { buildArtifactContext: buildLegacyContext } = await import('./fixtures/legacyContextBuilder371');

const ID_MARKER = /\[id:([^\]]+)\]/g;
const selectedIds = (text: string): string[] => {
  const out = new Set<string>();
  for (const m of text.matchAll(ID_MARKER)) out.add(m[1]);
  return [...out];
};

const LEGACY_ARTIFACT_TYPE: Record<string, string> = {
  execution_plan: 'execution_plan',
  risk_review: 'risk_review',
  meeting_agenda: 'meeting_agenda',
  weekly_report: 'weekly_report',
  rfi_review: 'rfi_review',
  freeform_professional: 'freeform_professional',
  focused_question: 'rfi_review',
};

interface RunResult {
  ids: string[];
  text: string;
  mustHit: number;
  mustTotal: number;
  leakage: number;
  hasCommunications: boolean;
  epistemicMarkers: number;
}

async function runNew(testCase: (typeof EVIDENCE_CORPUS_CASES)[number]): Promise<RunResult> {
  const bundle = await buildEvidenceBundle({
    projectId: testCase.projectId,
    profile: testCase.profile,
    requestText: testCase.query,
    explicitTargets: testCase.explicitTargets ?? [],
    maxChars: testCase.maxChars ?? 9000,
    mode: 'cloud',
    now: CORPUS_NOW,
  });
  const ids = selectedIds(bundle.text);
  return {
    ids,
    text: bundle.text,
    mustHit: testCase.mustInclude.filter((id) => ids.includes(id)).length,
    mustTotal: testCase.mustInclude.length,
    leakage: ids.filter((id) => testCase.leakIds.includes(id)).length,
    hasCommunications: ids.some((id) => id.startsWith('c-')),
    epistemicMarkers: (bundle.text.match(/\[(observed|tentative)\]/g) ?? []).length,
  };
}

async function runLegacy(testCase: (typeof EVIDENCE_CORPUS_CASES)[number]): Promise<RunResult> {
  const bundle = await buildLegacyContext({
    projectId: testCase.projectId,
    artifactType: LEGACY_ARTIFACT_TYPE[testCase.profile] ?? 'freeform_professional',
    userRequest: testCase.query,
    maxChars: testCase.maxChars ?? 9000,
    referencedEntities: (testCase.explicitTargets ?? []).map((t) => ({
      entityType: t.entityType,
      entityId: t.entityId,
    })),
  });
  const ids = selectedIds(bundle.text);
  return {
    ids,
    text: bundle.text,
    mustHit: testCase.mustInclude.filter((id) => ids.includes(id)).length,
    mustTotal: testCase.mustInclude.length,
    leakage: ids.filter((id) => testCase.leakIds.includes(id)).length,
    hasCommunications: ids.some((id) => id.startsWith('c-')),
    epistemicMarkers: (bundle.text.match(/\[(observed|tentative)\]/g) ?? []).length,
  };
}

beforeEach(() => transport.bind(EVIDENCE_CORPUS));

describe('the frozen 3.71.1 selector fails the new acceptance (non-vacuity)', () => {
  it('runs both selectors over the whole corpus and reports the delta', async () => {
    const rows: string[] = [];
    let newMust = 0;
    let newMustTotal = 0;
    let legacyMust = 0;
    let legacyMustTotal = 0;
    let legacyLeak = 0;
    let newLeak = 0;
    for (const testCase of EVIDENCE_CORPUS_CASES) {
      const fresh = await runNew(testCase);
      const old = await runLegacy(testCase);
      newMust += fresh.mustHit;
      newMustTotal += fresh.mustTotal;
      legacyMust += old.mustHit;
      legacyMustTotal += old.mustTotal;
      legacyLeak += old.leakage;
      newLeak += fresh.leakage;
      rows.push(
        `${testCase.id.padEnd(24)} new ${fresh.mustHit}/${fresh.mustTotal} comm ${fresh.hasCommunications} epi ${fresh.epistemicMarkers}` +
          ` | legacy ${old.mustHit}/${old.mustTotal} comm ${old.hasCommunications} epi ${old.epistemicMarkers}`
      );
    }
    // eslint-disable-next-line no-console
    console.log(
      [
        '',
        '── Phase 3 vs 3.71.1 (must-include / correspondence / epistemic) ──',
        ...rows,
        '',
        `must-include: new ${newMust}/${newMustTotal} vs legacy ${legacyMust}/${legacyMustTotal}`,
        `cross-project leakage: new ${newLeak}, legacy ${legacyLeak}`,
        '',
      ].join('\n')
    );

    // The new selector meets the contract; the frozen one does not — and the
    // gap is the feature set Phase 3 adds, not a tuning difference.
    expect(newMust).toBe(newMustTotal);
    expect(newLeak).toBe(0);
    // Legacy leakage was already zero (its reads were project-scoped) — stated
    // honestly rather than claimed as a Phase 3 win.
    expect(legacyLeak).toBe(0);
    expect(legacyMust).toBeLessThan(newMust);

    // The specific new-contract cases that fail against 3.71.1:
    const caseC = EVIDENCE_CORPUS_CASES.find((c) => c.id === 'C-unlabelled-rfi')!;
    const legacyC = await runLegacy(caseC);
    expect(legacyC.ids).not.toContain('c-lift'); // no ledger read at all
    const newC = await runNew(caseC);
    expect(newC.ids).toContain('c-lift');

    const caseJ = EVIDENCE_CORPUS_CASES.find((c) => c.id === 'J-canonical-over-history')!;
    const legacyJ = await runLegacy(caseJ);
    const newJ = await runNew(caseJ);
    // The old selector HAD a `referencedEntities` section (given its channel it
    // can fetch a named row — note that production never passed it), but it has
    // no ledger and no epistemic vocabulary: the historical "still open" email
    // is unreachable, and nothing in the bundle distinguishes a source's words
    // from the register's state.
    expect(legacyJ.ids).not.toContain('c-stale-open');
    expect(newJ.ids).toContain('c-stale-open');
    expect(legacyJ.epistemicMarkers).toBe(0);
    expect(newJ.epistemicMarkers).toBeGreaterThan(0);

    // The aggregate epistemic gap: the old path has no state vocabulary at all,
    // while the new path renders one wherever a source says something.
    for (const testCase of EVIDENCE_CORPUS_CASES) {
      expect((await runLegacy(testCase)).epistemicMarkers, `${testCase.id}: 3.71.1 had no epistemic markers`).toBe(0);
    }

    // No epistemic vocabulary existed on the old path.
    expect(legacyC.text).not.toMatch(/\[(observed|tentative)\]/);
    expect(newC.text).toMatch(/\[(observed|tentative)\]/);

    // And correspondence is absent from EVERY legacy bundle while the new path
    // supplies it where it is relevant.
    for (const testCase of EVIDENCE_CORPUS_CASES) {
      const legacy = await runLegacy(testCase);
      expect(legacy.hasCommunications, `${testCase.id}: 3.71.1 never read the ledger`).toBe(false);
    }
  });
});
