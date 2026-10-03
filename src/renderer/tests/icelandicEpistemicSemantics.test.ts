/**
 * PHASE 3B — Corpus A harness: epistemic Icelandic.
 *
 * Runs the hand-labelled corpus through THREE layers, because a classifier that
 * is correct in isolation still fails the product if the qualifier is dropped on
 * the way to the model (acceptance contract §4, Parts 30–31):
 *
 *   1. the classifier (`containsHedging`) — the rule itself;
 *   2. the certainty guard (`validateFindings`) — a model's `confirmed` claim on
 *      hedged evidence must become `likely`, and a firm statement must survive;
 *   3. the real evidence path (`collectProjectEvidence` → candidate → rendered
 *      line) — the `[tentative]` / `[observed]` qualifier the model reads.
 *
 * Non-vacuity: every case marked `baselineMiss` is asserted FALSE against the
 * frozen 3.72.1 classifier copy. The corpus was authored before the rule, and
 * the frozen copy is the rule the review found lacking — if a case here passed
 * against it, the case would prove nothing.
 *
 * Metrics are printed as FACTUAL per-category counts (acceptance contract
 * §4.1); the thresholds are asserted, never derived from the output.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EPISTEMIC_CORPUS,
  SEM_P1,
  SEMANTICS_NOW,
  buildFloorSemanticsCorpus,
  type EpistemicCase,
} from './fixtures/icelandicSemanticsCorpus';
import { EPISTEMIC_HOLDOUT } from './fixtures/icelandicSemanticsHoldout';
import { frozenContainsHedging372 } from './fixtures/frozenIcelandic372';
import type { EvidenceCorpus } from './fixtures/evidenceCorpus';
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

const { containsHedging, validateFindings } = await import('../lib/communications/findings');
const { collectProjectEvidence } = await import('../lib/evidence/collect');
const { renderEvidenceLine } = await import('../lib/evidence/selection');
const { profileOf } = await import('../lib/evidence/profiles');
const { buildEvidenceBundle } = await import('../lib/evidence');

const ALL_CASES: EpistemicCase[] = [...EPISTEMIC_CORPUS, ...EPISTEMIC_HOLDOUT];

function corpusWithCommunication(id: string, text: string, analysisJson = ''): EvidenceCorpus {
  const base = buildFloorSemanticsCorpus();
  return {
    ...base,
    communications: [
      {
        ...base.communications[0],
        id,
        bodyText: text,
        analysisState: analysisJson ? 'analyzed' : 'pending',
        analysisJson,
      },
    ],
  };
}

async function collectOne(id: string, text: string, analysisJson = '') {
  transport.bind(corpusWithCommunication(id, text, analysisJson));
  const { candidates } = await collectProjectEvidence({
    projectId: SEM_P1,
    profile: profileOf('meeting_minutes'),
    requestText: 'Hvað segir þessi skilaboð?',
    explicitTargets: [],
    now: SEMANTICS_NOW,
    mode: 'cloud',
  });
  return candidates.find((c) => c.id === id) ?? null;
}

beforeEach(() => {
  transport.bind(buildFloorSemanticsCorpus());
});

describe('the epistemic corpus is well-formed and its labels are internal', () => {
  it('has unique ids, and a tentative line always follows a hedged classifier result', () => {
    const ids = ALL_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of ALL_CASES) {
      expect(['core', 'extended'], c.id).toContain(c.binding);
      // The evidence model maps a hedged message to `tentative` and a plain one
      // to `observed`; a case whose two labels disagree would be mis-authored.
      expect(c.expectedEpistemic, c.id).toBe(c.expectedHedge ? 'tentative' : 'observed');
    }
  });

  it('covers every category the contract names', () => {
    const categories = new Set(EPISTEMIC_CORPUS.map((c) => c.category));
    for (const required of ['confirmed', 'observed', 'tentative', 'conditional', 'negation', 'multi-claim']) {
      expect([...categories], required).toContain(required);
    }
  });
});

describe('the classifier — per-case labels', () => {
  it('classifies every CORE corpus case as the label says', () => {
    const failures: string[] = [];
    const extendedMisses: string[] = [];
    for (const c of ALL_CASES) {
      const hedged = containsHedging(c.text);
      if (hedged === c.expectedHedge) continue;
      const line = `${c.id}: expected hedge=${c.expectedHedge}, got ${hedged}`;
      if (c.binding === 'core') failures.push(line);
      else extendedMisses.push(line);
    }
    if (extendedMisses.length) {
      // Extended families are measured and reported, not enforced (contract §4).
      // eslint-disable-next-line no-console
      console.log(`\n── Phase 3B epistemic extended (recorded, not enforced) ──\n${extendedMisses.join('\n')}\n`);
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('non-vacuity: every case this phase fixes fails against the frozen 3.72.1 rule', () => {
    const baselineMisses = ALL_CASES.filter((c) => c.baselineMiss);
    expect(baselineMisses.length, 'the corpus must contain real baseline misses').toBeGreaterThanOrEqual(12);
    for (const c of baselineMisses) {
      expect(frozenContainsHedging372(c.text), `${c.id} must be a real 3.72.1 miss`).toBe(false);
    }
  });

  it('the frozen rule really did hedge the pre-existing-marker cases (guard against a fake baseline)', () => {
    // t-stefnum / t-liklega / t-mogulega / t-stefnt rely on markers that
    // already existed. If the frozen copy did not hedge them, either the corpus
    // or the frozen copy is wrong. (`t-aelum` is deliberately NOT here: the
    // frozen `ætla` stem missed the person form `ætlum` — a real baseline miss.)
    for (const id of ['t-stefnum', 't-liklega', 't-mogulega', 't-stefnt']) {
      const c = ALL_CASES.find((x) => x.id === id)!;
      expect(frozenContainsHedging372(c.text), `${id} should be hedged already at 3.72.1`).toBe(true);
    }
    // And the one precision miss the corpus found in the frozen rule: the
    // `var að` substring fired on an ordinary past-tense decision.
    const opening = ALL_CASES.find((x) => x.id === 'c-opening')!;
    expect(frozenContainsHedging372(opening.text), 'c-opening must be a frozen false tentative').toBe(true);
    expect(containsHedging(opening.text), 'c-opening must be firm in 3.73.0').toBe(false);
  });
});

describe('the certainty guard — hedged evidence never stays confirmed', () => {
  it('downgrades a confirmed claim on hedged evidence and leaves firm evidence alone', () => {
    const failures: string[] = [];
    for (const c of ALL_CASES.filter((x) => x.binding === 'core')) {
      const { validated } = validateFindings({
        findings: [
          {
            kind: 'new_action',
            evidence: c.text,
            certainty: 'confirmed',
            title: 'Verkþáttur úr skilaboðum',
          },
        ],
        candidates: [],
        projectId: 'p-semantics',
        text: c.text,
        timestamp: SEMANTICS_NOW,
      });
      const got = validated[0]?.certainty;
      const want = c.expectedHedge ? 'likely' : 'confirmed';
      if (got !== want) failures.push(`${c.id}: expected certainty ${want}, got ${got}`);
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });
});

describe('the real evidence path — candidate and rendered qualifier', () => {
  it('sets the candidate epistemic state and renders the qualifier on the line', async () => {
    const failures: string[] = [];
    for (const c of ALL_CASES.filter((x) => x.binding === 'core')) {
      const candidate = await collectOne(c.id, c.text);
      if (!candidate) {
        failures.push(`${c.id}: no communication candidate collected`);
        continue;
      }
      if (candidate.epistemic !== c.expectedEpistemic) {
        failures.push(`${c.id}: candidate epistemic ${candidate.epistemic} != ${c.expectedEpistemic}`);
      }
      const line = renderEvidenceLine({
        ...candidate,
        score: 0,
        reasons: [],
        tier: 'background',
        anchorRelated: false,
      });
      if (!line.startsWith(`- [class:project_evidence][${c.expectedEpistemic}][basis:reported_information]`)) {
        failures.push(`${c.id}: rendered line has no [${c.expectedEpistemic}] qualifier: ${line.slice(0, 40)}`);
      }
      if (!line.includes(c.text.slice(0, Math.min(30, c.text.length)))) {
        failures.push(`${c.id}: rendered line does not carry the source text`);
      }
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('renders a tentative message through the FULL bundle with its hedge intact', async () => {
    transport.bind(
      corpusWithCommunication(
        'sem-c-tentative',
        'Við reynum að ljúka niðurrifi fyrir föstudag.',
        JSON.stringify({
          summary: 'Framkvæmdaraðili stefnir á að ljúka niðurrifi.',
          findings: [],
          analyzedAt: SEMANTICS_NOW,
          version: 'lci-2',
        })
      )
    );
    const bundle = await buildEvidenceBundle({
      projectId: SEM_P1,
      profile: 'meeting_minutes',
      requestText: 'Hvað er nýjast?',
      explicitTargets: [],
      maxChars: 2400,
      mode: 'cloud',
      now: SEMANTICS_NOW,
    });
    const line = bundle.text.split('\n').find((l) => l.includes('[id:sem-c-tentative]')) ?? '';
    expect(line.startsWith('- [class:project_evidence][tentative][basis:reported_information]')).toBe(true);
    expect(line).toContain('reynum að');
  });

  it('classifies identically in LOCAL mode with zero model/provider commands (Part 40)', async () => {
    transport.bind(corpusWithCommunication('sem-c-local', 'Föstudagur kemur til greina.'));
    const before = transport.calls.length;
    const { candidates } = await collectProjectEvidence({
      projectId: SEM_P1,
      profile: profileOf('meeting_minutes'),
      requestText: 'Hvað segir þessi skilaboð?',
      explicitTargets: [],
      now: SEMANTICS_NOW,
      mode: 'local',
    });
    const candidate = candidates.find((c) => c.id === 'sem-c-local');
    expect(candidate?.epistemic).toBe('tentative');
    const commands = transport.calls.slice(before).map((c) => c.command);
    expect(commands.some((c) => /^(ai_|chat|cloud|ollama|openrouter|gemini)/i.test(c)), commands.join(',')).toBe(false);
  });

  it('multi-claim: a laundered summary is never what renders when the excerpt hedges', async () => {
    // The message says both things; the stored summary has dropped the hedge.
    // The qualifier is `tentative` (safe direction, one per source) AND the
    // verbatim hedged clause must be the text the model reads — a summary that
    // turned "við reynum að" into a flat statement must not be supplied.
    transport.bind(
      corpusWithCommunication(
        'sem-c-multiclaim',
        'Rafmagn hefur verið rofið en við reynum að ljúka niðurrifi á föstudag.',
        JSON.stringify({
          summary: 'Niðurrif hefst á föstudag.',
          findings: [],
          analyzedAt: SEMANTICS_NOW,
          version: 'lci-2',
        })
      )
    );
    const bundle = await buildEvidenceBundle({
      projectId: SEM_P1,
      profile: 'meeting_minutes',
      requestText: 'Hvað er nýjast?',
      explicitTargets: [],
      maxChars: 2400,
      mode: 'cloud',
      now: SEMANTICS_NOW,
    });
    const line = bundle.text.split('\n').find((l) => l.includes('[id:sem-c-multiclaim]')) ?? '';
    expect(line.startsWith('- [class:project_evidence][tentative][basis:reported_information]')).toBe(true);
    expect(line).toContain('reynum að');
    expect(line).not.toContain('Niðurrif hefst á föstudag');
    // The firm clause may also be present (one qualifier per source, documented);
    // what may not happen is the tentative clause disappearing behind a summary.
  });
});

/**
 * The 3.73.0 rule, copied verbatim, so the review cases below cannot go
 * vacuous. It is deliberately only the two things 3.73.1 changed: the
 * single-string negation neutralisation, and the `vonast` marker without its
 * middle-voice person forms. `frozenIcelandic372.ts` is the 3.72.1 baseline and
 * stays untouched; this is the baseline for THIS fix.
 */
function hedging3730(text: string): boolean {
  const haystack = String(text ?? '')
    .toLowerCase()
    .replace(/\bekki\s+til\s+greina/gu, 'ekki tilgreina');
  const markers = [
    'til greina',
    'reyna að',
    'reynum að',
    'reynir að',
    'reyni að',
    'reynt að',
    'vonast',
    'vonan',
    'gæti',
    'gætu',
    'mögulega',
  ];
  return markers.some((m) => haystack.includes(m));
}

describe('review 3.73.1 — the word orders and person forms 3.73.0 missed', () => {
  // Icelandic is V2: a refusal fronts the negator, and 3.73.0 neutralised only
  // the contiguous `ekki til greina`. Measured against the frozen 3.72.1
  // classifier these three were FALSE TENTATIVES THIS PHASE INTRODUCED — the
  // markers they fire on are the ones 3.73.0 added.
  const FRONTED_NEGATIONS = [
    'Ekki kemur til greina að hefja niðurrif.',
    'Það kemur aldrei til greina að fresta verkinu.',
    'Ekki er verið að reyna að ljúka þessu.',
    'Aldrei er reynt að flýta niðurrifi.',
    'Ekki kæmi til greina að opna vegginn.',
  ];

  it('reads a fronted or adverbial negation as the refusal it is', () => {
    for (const text of FRONTED_NEGATIONS) {
      expect(containsHedging(text), text).toBe(false);
    }
  });

  it('non-vacuity: 3.73.0 called every one of them tentative, and 3.72.1 did not', () => {
    for (const text of FRONTED_NEGATIONS) {
      expect(hedging3730(text), `${text} must be a real 3.73.0 false tentative`).toBe(true);
      expect(frozenContainsHedging372(text), `${text} was firm at 3.72.1`).toBe(false);
    }
  });

  it('does not neutralise a genuine uncertainty that merely contains `ekki`', () => {
    // The bound is a few words and cannot cross punctuation, so these stay
    // tentative — over-neutralising is the unsafe direction.
    for (const text of [
      'Ekki er víst að föstudagur komi til greina.',
      'Ekki er víst að þeir reyni að koma.',
      'Ekki veit ég hvort við reynum að klára.',
      'Ekki kemur til greina að fresta, en mögulega þarf að styrkja plötuna.',
    ]) {
      expect(containsHedging(text), text).toBe(true);
    }
  });

  it('keeps every negation the contract froze', () => {
    for (const text of [
      'Það kemur ekki til greina að hefja niðurrif áður en rafmagn er rofið.',
      'Þetta kemur alls ekki til greina.',
      'Kjallarinn kemur ekki til greina sem geymsla.',
      'Við reynum ekki að klára þetta í þessari viku.',
    ]) {
      expect(containsHedging(text), text).toBe(false);
    }
    // the deliberate exception: the negation is on the COMPLEMENT
    expect(containsHedging('Það gæti ekki verið hægt að halda framleiðslu gangandi.')).toBe(true);
  });

  it('reads a multi-word marker through a line break or a double space', () => {
    // Most of these markers are more than one word and real mail is
    // hard-wrapped; the certainty guard sees the RAW evidence the model quoted
    // out of the body. 3.73.0 matched literal single-space strings, so a wrap
    // inside the phrase silently made a hedged message read firm — and this
    // phase is the one that added most of the multi-word markers.
    for (const text of [
      'Við reynum\nað klára gólfið á föstudag.',
      'Við reynum   að klára gólfið á föstudag.',
      'Föstudagur kemur til\ngreina.',
      'Við ætlum\nað hefja vinnu á mánudag.',
    ]) {
      expect(containsHedging(text), JSON.stringify(text)).toBe(true);
      expect(hedging3730(text), `${JSON.stringify(text)} must be a real 3.73.0 miss`).toBe(false);
    }
  });

  it('joins only whitespace — punctuation still ends the phrase', () => {
    expect(containsHedging('Hvað kemur til.\nGreina þarf málið.')).toBe(false);
    expect(containsHedging('Við reynum.\nAð klára er annað mál.')).toBe(false);
    // and the negation still neutralises across a wrap
    expect(containsHedging('Það kemur\nekki til greina að hefja niðurrif.')).toBe(false);
  });
  it('hedges the middle-voice person forms of the verb this phase added', () => {
    expect(containsHedging('Við vonumst til að klára á föstudag.')).toBe(true);
    expect(containsHedging('Þið vonist til að klára á föstudag.')).toBe(true);
    // non-vacuity in both directions: neither 3.73.0 nor 3.72.1 saw them,
    // while the passive the contract named was already covered.
    expect(hedging3730('Við vonumst til að klára á föstudag.')).toBe(false);
    expect(frozenContainsHedging372('Við vonumst til að klára á föstudag.')).toBe(false);
    expect(hedging3730('Vonast er til að afhending verði á föstudag.')).toBe(true);
  });
});

describe('review 3.73.1 — a hedge beyond the render bound', () => {
  // `selection.ts` clips a communication body to 280 characters. 3.73.0
  // preferred the whole hedged excerpt over a laundered summary, which is only
  // half a fix: with the hedge past the bound the line carried `[tentative]`
  // over 280 characters of flatly firm prose — the qualifier without its words,
  // which is what the fallback exists to prevent.
  const FILLER = 'Verkið á gólfinu gengur samkvæmt verkáætlun og allar mælingar liggja fyrir hjá eftirlitsaðila á staðnum. '.repeat(3);
  const LONG_BODY = `${FILLER}Við reynum að klára gólfið á föstudag.`;

  async function lineFor(id: string, body: string, analysisJson: string) {
    transport.bind(corpusWithCommunication(id, body, analysisJson));
    const bundle = await buildEvidenceBundle({
      projectId: SEM_P1,
      profile: 'meeting_minutes',
      requestText: 'Hvað er nýjast um gólfið?',
      explicitTargets: [],
      maxChars: 4000,
      mode: 'cloud',
      now: SEMANTICS_NOW,
    });
    return bundle.text.split('\n').find((l) => l.includes(`[id:${id}]`)) ?? '';
  }

  const analysis = (summary: string, evidence?: string) =>
    JSON.stringify({
      summary,
      findings: evidence ? [{ kind: 'date_change', evidence, certainty: 'likely' }] : [],
      analyzedAt: SEMANTICS_NOW,
      version: 'lci-2',
    });

  it('carries the hedge onto the line when the excerpt would clip it away', async () => {
    expect(LONG_BODY.indexOf('Við reynum')).toBeGreaterThan(280);
    const line = await lineFor('rev-long-excerpt', LONG_BODY, analysis('Gólf klárast á föstudag.'));
    expect(line.startsWith('- [class:project_evidence][tentative][basis:reported_information]')).toBe(true);
    expect(line, 'the hedge must reach the model, not just the qualifier').toContain('reynum að');
    expect(line).not.toContain('Gólf klárast á föstudag');
  });

  it("does the same for a finding's own long quote", async () => {
    const line = await lineFor('rev-long-quote', LONG_BODY, analysis('Gólf klárast.', LONG_BODY));
    expect(line.startsWith('- [class:project_evidence][tentative][basis:reported_information]')).toBe(true);
    expect(line).toContain('reynum að');
  });

  it('changes nothing when the hedge already survives the bound', async () => {
    // The narrowing that matters: a short message keeps its firm clauses.
    const both = 'Rafmagn hefur verið rofið. Við reynum að hefja niðurrif á föstudag.';
    const line = await lineFor('rev-short-both', both, '');
    expect(line.startsWith('- [class:project_evidence][tentative][basis:reported_information]')).toBe(true);
    expect(line).toContain('Rafmagn hefur verið rofið');
    expect(line).toContain('reynum að');
  });
});
describe('acceptance metrics — factual, per category', () => {
  it('reports the numbers and enforces the thresholds', () => {
    const dev = EPISTEMIC_CORPUS.filter((c) => c.binding === 'core');
    const holdout = EPISTEMIC_HOLDOUT;

    const evaluate = (cases: EpistemicCase[]) => {
      const byCategory = new Map<string, { total: number; correct: number; baselineCorrect: number }>();
      let tentativeTotal = 0;
      let tentativeHit = 0;
      let falseTentative = 0;
      let baselineTentativeHit = 0;
      for (const c of cases) {
        const got = containsHedging(c.text);
        const frozen = frozenContainsHedging372(c.text);
        const bucket = byCategory.get(c.category) ?? { total: 0, correct: 0, baselineCorrect: 0 };
        bucket.total += 1;
        if (got === c.expectedHedge) bucket.correct += 1;
        if (frozen === c.expectedHedge) bucket.baselineCorrect += 1;
        byCategory.set(c.category, bucket);
        if (c.expectedHedge) {
          tentativeTotal += 1;
          if (got) tentativeHit += 1;
          if (frozen) baselineTentativeHit += 1;
        } else if (got) {
          falseTentative += 1;
        }
      }
      return { byCategory, tentativeTotal, tentativeHit, falseTentative, baselineTentativeHit };
    };

    const devMetrics = evaluate(dev);
    const holdoutMetrics = evaluate(holdout);

    const lines = ['', '── Phase 3B epistemic metrics ──'];
    for (const [name, metrics] of [
      ['development', devMetrics],
      ['holdout', holdoutMetrics],
    ] as const) {
      for (const [category, bucket] of [...metrics.byCategory.entries()]) {
        lines.push(
          `${name.padEnd(12)} ${category.padEnd(12)} ${bucket.correct}/${bucket.total} correct (frozen ${bucket.baselineCorrect}/${bucket.total})`
        );
      }
      lines.push(
        `${name.padEnd(12)} tentative    ${metrics.tentativeHit}/${metrics.tentativeTotal} recall (frozen ${metrics.baselineTentativeHit}/${metrics.tentativeTotal}), false-tentative ${metrics.falseTentative}`
      );
    }
    lines.push('');
    // eslint-disable-next-line no-console
    console.log(lines.join('\n'));

    // Contract §4.1.
    expect(devMetrics.tentativeHit).toBe(devMetrics.tentativeTotal);
    expect(devMetrics.falseTentative).toBe(0);
    // The baseline really was worse — otherwise the phase fixed nothing.
    expect(devMetrics.baselineTentativeHit).toBeLessThan(devMetrics.tentativeTotal);
    expect(holdoutMetrics.tentativeHit / holdoutMetrics.tentativeTotal).toBeGreaterThanOrEqual(0.9);
    expect(holdoutMetrics.falseTentative).toBe(0);
  });
});
