/**
 * PHASE 3B — Corpus B harness: Icelandic construction morphology.
 *
 * Three layers, because a matcher that relates two tokens in isolation still
 * fails the product if the relation never reaches the evidence bundle:
 *
 *   1. the shared matcher (`buildTextMatcher` / `matchedTokenKinds`) — the rule,
 *      both directions, with the KIND reported (a corroborating generic window
 *      is not the same signal as a shared word);
 *   2. the real entity ranker for identifiers (Part 19) — codes are matched
 *      exactly, never stemmed;
 *   3. the real evidence pipeline (`buildEvidenceBundle`) on a brewery-shaped
 *      corpus with TWO projects holding near-identical floor wording — the
 *      floor evidence must be selected, the decoy rows and the known-bad
 *      `stöðuna` row must not, and cross-project leakage must be zero.
 *
 * Non-vacuity: every `baselineMiss` pair is asserted to produce NO relation
 * under the frozen 3.72.1 matcher copy in EITHER direction, and the floor
 * rows' baseline miss is re-proved against the frozen copy on the exact request
 * the end-to-end case uses.
 *
 * Thresholds are asserted from the acceptance contract (§5.3); metrics are
 * printed as factual per-family counts.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FLOOR_E2E,
  FLOOR_EVIDENCE,
  IDENTIFIER_CASES,
  MATCHER_CORPUS,
  SEM_P1,
  SEM_P2,
  SEMANTICS_NOW,
  buildFloorSemanticsCorpus,
  type MatcherCase,
} from './fixtures/icelandicSemanticsCorpus';
import { MATCHER_HOLDOUT } from './fixtures/icelandicSemanticsHoldout';
import { frozenMatchedKinds372 } from './fixtures/frozenIcelandic372';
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

const { buildTextMatcher, matchedTokenKinds, tokenMatchKind, rankEntityCandidates } = await import(
  '../lib/communications/candidateRanking'
);
const { buildEvidenceBundle } = await import('../lib/evidence');

const ALL_PAIRS: MatcherCase[] = [...MATCHER_CORPUS, ...MATCHER_HOLDOUT];

const ID_MARKER = /\[id:([^\]]+)\]/g;
function selectedIds(text: string): string[] {
  const out = new Set<string>();
  for (const match of text.matchAll(ID_MARKER)) out.add(match[1]);
  return [...out];
}

/** The relation production produces for a pair, in both directions, with kinds. */
function relationOf(a: string, b: string): { kinds: string[]; matched: boolean; solid: boolean } {
  const ab = matchedTokenKinds(buildTextMatcher(a), b).map((m) => m.kind);
  const ba = matchedTokenKinds(buildTextMatcher(b), a).map((m) => m.kind);
  const kinds = [...ab, ...ba];
  return { kinds, matched: kinds.length > 0, solid: kinds.some((k) => k !== 'compound') };
}

function frozenRelation(a: string, b: string): string[] {
  return [...frozenMatchedKinds372(a, b), ...frozenMatchedKinds372(b, a)].map((m) => m.kind);
}

beforeEach(() => {
  transport.bind(buildFloorSemanticsCorpus());
});

describe('the matcher corpus is well-formed', () => {
  it('has unique ids and every family the brief names', () => {
    const ids = ALL_PAIRS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const families = new Set(ALL_PAIRS.map((c) => c.family));
    for (const required of ['floor', 'wall', 'pipe', 'foundation', 'pit', 'reinforcement', 'demolition', 'mixed', 'stress']) {
      expect([...families], required).toContain(required);
    }
  });
});

describe('the shared matcher — per-pair labels', () => {
  it('relates every CORE pair as labelled', () => {
    const failures: string[] = [];
    const extendedMisses: string[] = [];
    for (const c of ALL_PAIRS) {
      const { matched, solid, kinds } = relationOf(c.a, c.b);
      let line: string | null = null;
      if (c.expected === 'match' && !matched) {
        line = `${c.id} (${c.family}): expected a relation, got none — "${c.a}" vs "${c.b}"`;
      }
      if (c.expected === 'no-match' && matched) {
        line = `${c.id} (${c.family}): expected NO relation, got ${kinds.join(',')} — "${c.a}" vs "${c.b}"`;
      }
      if (c.expected === 'corroboration-only' && (!matched || solid)) {
        line = `${c.id} (${c.family}): expected a corroborating (compound-only) relation, got ${kinds.join(',') || 'none'}`;
      }
      if (!line) continue;
      if (c.binding === 'core') failures.push(line);
      else extendedMisses.push(line);
    }
    if (extendedMisses.length) {
      // Extended families are measured and reported, not enforced (contract §5).
      // eslint-disable-next-line no-console
      console.log(`\n── Phase 3B matcher extended (recorded, not enforced) ──\n${extendedMisses.join('\n')}\n`);
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('non-vacuity: every baseline-miss pair produces nothing under frozen 3.72.1', () => {
    const misses = ALL_PAIRS.filter((c) => c.baselineMiss);
    expect(misses.length, 'the corpus must contain real baseline misses').toBeGreaterThanOrEqual(12);
    for (const c of misses) {
      expect(frozenRelation(c.a, c.b), `${c.id} must be a real 3.72.1 miss`).toEqual([]);
      // ...and production must actually produce the relation.
      expect(relationOf(c.a, c.b).matched, `${c.id} must be fixed by 3.73.0`).toBe(true);
    }
  });

  it('the known bad pairs stay corroboration-only, never solid', () => {
    // These two pairs are the review's own examples; the frozen window still
    // joins them (it is the lift-pit rule), and Phase 3's admission arithmetic
    // is what keeps them out. Phase 3B must not escalate them.
    for (const [a, b] of [
      ['undirstöður fyrir vél', 'stöðuna á vefsíðu'],
      ['framleiðslu á gólfi', 'leiðslur í kaffistofu'],
    ] as const) {
      const { kinds, solid } = relationOf(a, b);
      expect(kinds.length, `${a} vs ${b}: a corroborating join must still exist`).toBeGreaterThan(0);
      expect(kinds.every((k) => k === 'compound'), `${a} vs ${b}: ${kinds.join(',')}`).toBe(true);
      expect(solid).toBe(false);
      expect(tokenMatchKind(buildTextMatcher(a), 'stöðuna')).not.toBe('stem');
    }
  });

  it('the carve-out is exactly root-kind: the frozen regressions are untouched', () => {
    // The lift-pit pair still works, and the 4-char traps the frozen comment
    // names still do not merge.
    expect(tokenMatchKind(buildTextMatcher('lyftugryfju'), 'gryfjuna')).toBe('compound');
    expect(tokenMatchKind(buildTextMatcher('járnbendingu'), 'viðbótarjárnbendingu')).toBe('compound');
    expect(tokenMatchKind(buildTextMatcher('membrane'), 'member')).toBeNull();
    expect(tokenMatchKind(buildTextMatcher('undirstöður'), 'stöðuna')).toBe('compound');
    // The new kind, and that it fires only through a declared root.
    expect(tokenMatchKind(buildTextMatcher('gólf'), 'gólfið')).toBe('root');
    expect(tokenMatchKind(buildTextMatcher('framleiðslugólfið'), 'gólfþol')).toBe('root');
    expect(tokenMatchKind(buildTextMatcher('veggur'), 'vegginn')).toBe('root');
  });

  it('does not leak the carve-out into the communications ranking', () => {
    // `rankEntityCandidates` has its own thresholds and does not use the
    // compound rule; Phase 3B must not change the communications ranking.
    const ranked = rankEntityCandidates(
      [
        {
          id: 'r1',
          entityType: 'task',
          label: 'Gólfið í framleiðslusal',
          status: 'todo',
          searchText: 'Gólfplata og gólfþol.',
        },
      ],
      'gólfþol þarf að mæla'
    );
    expect(ranked).toEqual([]);
  });
});

describe('identifiers (Part 19) — exact, never stemmed', () => {
  it('offers the row exactly when the code matches, and never a neighbour', () => {
    const failures: string[] = [];
    for (const c of IDENTIFIER_CASES) {
      const ranked = rankEntityCandidates(
        [{ id: 'row', entityType: 'rfi', label: c.label, status: 'submitted', searchText: '' }],
        c.message
      );
      const offered = ranked.some((r) => r.id === 'row');
      if (offered !== c.shouldOffer) {
        failures.push(`${c.id}: expected offered=${c.shouldOffer}, got ${offered}`);
      }
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('the frozen matcher does not relate a code to its neighbour either (guard)', () => {
    // Both matchers tokenise `RFI-031` into `rfi` + `031`; the digits decide,
    // and neither the stem nor the root rule may bridge them.
    expect(tokenMatchKind(buildTextMatcher('RFI-031'), '031')).toBe('exact');
    expect(tokenMatchKind(buildTextMatcher('RFI-031'), 'RFI-310')).not.toBe('root');
  });
});

describe('the end-to-end floor scenario (brewery corpus)', () => {
  const floorRows: Array<{ id: string; text: string }> = (() => {
    const corpus = buildFloorSemanticsCorpus();
    return corpus.tasks
      .filter((t) => t.projectId === SEM_P1 && `${t.title} ${t.description ?? ''}`.length > 0)
      .map((t) => ({ id: t.id, text: `${t.title} ${t.description ?? ''}` }))
      .concat(
        corpus.communications
          .filter((c) => c.projectId === SEM_P1)
          .map((c) => ({ id: c.id, text: `${c.subject} ${c.bodyText}` }))
      );
  })();

  it('the floor evidence had no admissible signal at 3.72.1 and is reachable now', () => {
    const request = FLOOR_E2E.request;
    const floorIds = [FLOOR_EVIDENCE.task1, FLOOR_EVIDENCE.task2, FLOOR_EVIDENCE.task3, FLOOR_EVIDENCE.comm];
    for (const row of floorRows.filter((r) => floorIds.includes(r.id as never))) {
      // Frozen: at most the generic five-character window (compound), which
      // Phase 3 does not admit a row on alone — or nothing at all.
      const frozen = frozenRelation(request, row.text);
      expect(frozen.some((k) => k !== 'compound'), `${row.id}: frozen must have no solid signal`).toBe(false);
      // Production: a declared-root match, which is solid — the reason the row
      // can now be selected.
      const { matched, solid, kinds } = relationOf(request, row.text);
      expect(matched, `${row.id}: production must find it`).toBe(true);
      expect(solid, `${row.id}: production must find a solid signal, got ${kinds.join(',')}`).toBe(true);
      expect(kinds, `${row.id}`).toContain('root');
    }
  });

  it('selects the floor evidence, excludes the decoys, and leaks nothing', async () => {
    transport.bind(buildFloorSemanticsCorpus());
    const bundle = await buildEvidenceBundle({
      projectId: SEM_P1,
      profile: FLOOR_E2E.profile,
      requestText: FLOOR_E2E.request,
      explicitTargets: [],
      maxChars: FLOOR_E2E.maxChars,
      mode: 'cloud',
      now: SEMANTICS_NOW,
    });
    const selected = selectedIds(bundle.text);
    for (const id of FLOOR_E2E.mustInclude) {
      expect(selected, `must include ${id} — selected ${selected.join(', ')}`).toContain(id);
    }
    for (const id of FLOOR_E2E.forbidden) {
      expect(selected, `forbidden ${id} must not be selected`).not.toContain(id);
    }
    const p2Ids = new Set([
      'sem-p2-t-floor',
      'sem-p2-t-exec',
      'sem-p2-c-floor',
    ]);
    expect(selected.filter((id) => p2Ids.has(id))).toEqual([]);
    expect(bundle.manifest.filter((m) => p2Ids.has(m.sourceId))).toEqual([]);

    // Manifest agreement: what was rendered is what was supplied.
    const manifestIds = new Set(bundle.manifest.map((m) => m.sourceId));
    for (const id of selected) {
      if (id === FLOOR_EVIDENCE.decoyStatus) continue;
      expect(manifestIds, `${id} rendered must be in the manifest`).toContain(id);
    }
    for (const entry of bundle.manifest) {
      expect(selected, `manifest entry ${entry.sourceId} must be rendered`).toContain(entry.sourceId);
    }
    // The floor communication renders with its qualifier and its sentence.
    const commLine = bundle.text.split('\n').find((l) => l.includes(`[id:${FLOOR_EVIDENCE.comm}]`)) ?? '';
    expect(commLine.startsWith('- [class:project_evidence][observed][basis:reported_information]')).toBe(true);
    expect(commLine).toContain('gólfþol');
  });

  it('isolation holds when a command returns foreign rows (second lock attack)', async () => {
    transport.setOptions({ unscopedCommands: ['task_list', 'communication_list'] });
    const bundle = await buildEvidenceBundle({
      projectId: SEM_P1,
      profile: FLOOR_E2E.profile,
      requestText: FLOOR_E2E.request,
      explicitTargets: [],
      maxChars: FLOOR_E2E.maxChars,
      mode: 'cloud',
      now: SEMANTICS_NOW,
    });
    // The attack really fired: task_list returned both projects' rows.
    expect(transport.calls.some((c) => c.command === 'task_list' && c.rows > 3)).toBe(true);
    const selected = selectedIds(bundle.text);
    const p2Ids = new Set(['sem-p2-t-floor', 'sem-p2-t-exec', 'sem-p2-c-floor']);
    expect(selected.filter((id) => p2Ids.has(id))).toEqual([]);
    expect(bundle.manifest.filter((m) => p2Ids.has(m.sourceId))).toEqual([]);
  });

  it('runs identically in LOCAL mode with zero model/provider commands (Part 40)', async () => {
    transport.bind(buildFloorSemanticsCorpus());
    const before = transport.calls.length;
    const bundle = await buildEvidenceBundle({
      projectId: SEM_P1,
      profile: FLOOR_E2E.profile,
      requestText: FLOOR_E2E.request,
      explicitTargets: [],
      maxChars: FLOOR_E2E.maxChars,
      mode: 'local',
      now: SEMANTICS_NOW,
    });
    const commands = transport.calls.slice(before).map((c) => c.command);
    expect(commands.some((c) => /^(ai_|chat|cloud|ollama|openrouter|gemini)/i.test(c)), commands.join(',')).toBe(false);
    const selected = selectedIds(bundle.text);
    for (const id of FLOOR_E2E.mustInclude) {
      expect(selected, `local mode must include ${id}`).toContain(id);
    }
  });
});

describe('acceptance metrics — factual, per family', () => {
  it('reports the numbers and enforces the thresholds', () => {
    const evaluate = (cases: MatcherCase[]) => {
      const byFamily = new Map<string, { total: number; pass: number; baselinePass: number }>();
      for (const c of cases) {
        const { matched, solid } = relationOf(c.a, c.b);
        const frozen = frozenRelation(c.a, c.b).length > 0;
        const ok =
          c.expected === 'match'
            ? matched
            : c.expected === 'no-match'
              ? !matched
              : matched && !solid;
        const bucket = byFamily.get(c.family) ?? { total: 0, pass: 0, baselinePass: 0 };
        bucket.total += 1;
        if (ok) bucket.pass += 1;
        // Baseline "pass" is judging the same label against the frozen rule.
        const frozenMatched = frozenRelation(c.a, c.b).length > 0;
        const frozenSolid = frozenRelation(c.a, c.b).some((k) => k !== 'compound');
        const baselineOk =
          c.expected === 'match' ? frozenMatched : c.expected === 'no-match' ? !frozenMatched : frozenMatched && !frozenSolid;
        if (baselineOk) bucket.baselinePass += 1;
        byFamily.set(c.family, bucket);
      }
      return byFamily;
    };

    const dev = evaluate(MATCHER_CORPUS.filter((c) => c.binding === 'core'));
    const holdout = evaluate(MATCHER_HOLDOUT);
    const lines = ['', '── Phase 3B matcher metrics (core dev / holdout) ──'];
    for (const [name, families] of [
      ['development', dev],
      ['holdout', holdout],
    ] as const) {
      for (const [family, bucket] of families.entries()) {
        lines.push(`${name.padEnd(12)} ${family.padEnd(14)} ${bucket.pass}/${bucket.total} (frozen ${bucket.baselinePass}/${bucket.total})`);
      }
    }
    lines.push('');
    // eslint-disable-next-line no-console
    console.log(lines.join('\n'));

    const coreTotal = [...dev.values()].reduce((n, b) => n + b.total, 0);
    const corePass = [...dev.values()].reduce((n, b) => n + b.pass, 0);
    const holdoutTotal = [...holdout.values()].reduce((n, b) => n + b.total, 0);
    const holdoutPass = [...holdout.values()].reduce((n, b) => n + b.pass, 0);
    // Contract §5.3: every core label holds; the holdout is the overfit guard.
    expect(corePass).toBe(coreTotal);
    expect(holdoutPass / holdoutTotal).toBeGreaterThanOrEqual(0.9);
    // The baseline really was worse on the core set — otherwise nothing moved.
    const coreBaselinePass = [...dev.values()].reduce((n, b) => n + b.baselinePass, 0);
    expect(coreBaselinePass).toBeLessThan(corePass);
  });

  it('measures its own overhead on a production-shaped candidate set', () => {
    const request = FLOOR_E2E.request;
    const candidates = Array.from({ length: 60 }, (_, i) => `Verkþáttur ${i}: steypa, gólfplata, veggur, lögn ${i}`);
    const start = performance.now();
    for (let round = 0; round < 200; round++) {
      const matcher = buildTextMatcher(request);
      for (const text of candidates) matchedTokenKinds(matcher, text);
    }
    const elapsed = performance.now() - start;
    // eslint-disable-next-line no-console
    console.log(
      `\n── Phase 3B matcher overhead ──\n200 rounds × 60 candidates: ${elapsed.toFixed(1)} ms (${(elapsed / (200 * 60) * 1000).toFixed(1)} µs/candidate)\n`
    );
    // A sanity bound only; the number is reported, not tuned against (§9).
    expect(elapsed).toBeLessThan(2000);
  });
});
