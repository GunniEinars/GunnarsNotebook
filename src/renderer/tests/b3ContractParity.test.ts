/**
 * B3 v1 P-8a — shared TS/Rust contract fixture (TypeScript arm).
 *
 * The Rust arm lives in `src-tauri/src/b3_contract.rs` and reads the SAME file.
 * Two implementations of an identity rule drift unless a fixture pins them, so
 * this file asserts the TypeScript contract still produces exactly what the
 * fixture records, and the Rust test asserts its own module does too.
 *
 * The hedge rule is deliberately asymmetric (owner decision): TypeScript is the
 * accepted classifier, and Rust may reject MORE than TypeScript but never less.
 * The Rust test asserts that one-way implication; this one pins TS exactly.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  containsHedging,
} from '../lib/communications/findings';
import {
  meetingItemText,
  normaliseItemText,
  proposalContentAnchor,
  proposalDedupeKey,
  proposalPromotionKey,
  proposalSupersedeKey,
  proposalValueKey,
  resolveMeetingItemIdentities,
  resolveQuoteAnchor,
  sha256Hex,
  type MeetingProposal,
  type RawMeetingItem,
} from '../lib/projectIntelligence/b3Proposals';
import { minutesDay } from '../lib/meetingMinutesService';

interface NormalisationCase {
  input: string;
  expected: string;
}
interface ItemTextCase {
  topic: string;
  content: string;
  expected: string;
}
interface HashCase {
  text: string;
  expected: string;
}
interface KeyCase {
  meetingId: string;
  itemTextHash: string;
  quoteOffset: number;
  toolName: string;
  identityField: string;
  itemToken: string;
  title: string;
  occurrenceId: string;
  contentAnchor: string;
  supersedeKey: string;
  valueKey: string;
  dedupeKey: string;
  promotionKey: string;
}
interface QuoteCase {
  itemText: string;
  quote: string;
  ok: boolean;
  offset: number;
  length: number;
  code: string;
}
interface IdentityCase {
  items: Array<{ id?: string; itemNo?: string; topic?: string; content?: string }>;
  persistedIds: string[];
  legacy: boolean;
  expected: Array<{ token: string; itemTextHash: string; reason: string }>;
}
interface HedgeCase {
  text: string;
  hedged: boolean;
}
interface MeetingDayCase {
  column: string;
  data: Record<string, unknown>;
  expected: string;
}
interface Fixture {
  contract: string;
  normalisation: NormalisationCase[];
  itemText: ItemTextCase[];
  hashes: HashCase[];
  keys: KeyCase[];
  quotes: QuoteCase[];
  identities: IdentityCase[];
  hedging: HedgeCase[];
  meetingDays: MeetingDayCase[];
}

const fixture = JSON.parse(
  readFileSync(
    join(__dirname, '../../../src-tauri/tests/fixtures/b3-contract-parity.json'),
    'utf8',
  ),
) as Fixture;

function keyProposal(c: KeyCase): MeetingProposal {
  return {
    id: 'preview-1',
    kind: 'create_task',
    projectId: 'p1',
    source: {
      meetingId: c.meetingId,
      itemToken: c.itemToken,
      itemKey: c.itemToken,
      itemTextHash: c.itemTextHash,
      quote: 'steypa',
      quoteOffset: c.quoteOffset,
      meetingDate: '',
    },
    payload: { title: c.title },
    certainty: 'confirmed',
    occurrenceId: c.occurrenceId,
    requiresApproval: true,
    applyPath: 'toolExecutor',
    mayAutoApply: false,
    extractionEngine: 'cloud',
    extractionVersion: 'b3.v1',
    createdAt: 1,
    status: 'proposed',
  };
}

describe('B3 P-8a shared contract fixture — it is real evidence, not an empty table', () => {
  it('is the expected fixture and carries the Unicode cases both arms must survive', () => {
    expect(fixture.contract).toContain('B3 v1 P-8a');
    expect(fixture.normalisation.length).toBeGreaterThanOrEqual(5);
    expect(fixture.hashes.length).toBeGreaterThanOrEqual(4);
    expect(fixture.keys.length).toBeGreaterThanOrEqual(1);
    expect(fixture.quotes.length).toBeGreaterThanOrEqual(5);
    expect(fixture.hedging.length).toBeGreaterThanOrEqual(12);
    // An astral character AND Icelandic accents, the repository's byte-slice lesson.
    expect(fixture.normalisation.some((c) => c.input.includes('😀') && c.expected.includes('á'))).toBe(
      true,
    );
    expect(fixture.hashes.some((c) => c.text.includes('😀'))).toBe(true);
    expect(fixture.hedging.some((c) => c.hedged)).toBe(true);
    expect(fixture.hedging.some((c) => !c.hedged)).toBe(true);
  });
});

describe('B3 P-8a contract — TypeScript arm of the shared fixture', () => {
  it('normalises exactly as recorded (NFC, dash/quote folding, whitespace, lowercase)', () => {
    for (const c of fixture.normalisation) {
      expect(normaliseItemText(c.input), c.input).toBe(c.expected);
    }
  });

  it('builds itemText as normalised topic + newline + normalised content', () => {
    for (const c of fixture.itemText) {
      expect(meetingItemText({ topic: c.topic, content: c.content })).toBe(c.expected);
    }
  });

  it('hashes the UTF-8 bytes to the recorded lowercase hex', () => {
    for (const c of fixture.hashes) {
      expect(sha256Hex(c.text), c.text).toBe(c.expected);
    }
  });

  it('constructs the five approved keys exactly', () => {
    for (const c of fixture.keys) {
      const proposal = keyProposal(c);
      expect(proposalContentAnchor(proposal)).toBe(c.contentAnchor);
      expect(proposalSupersedeKey(proposal)).toBe(c.supersedeKey);
      expect(proposalValueKey(proposal)).toBe(c.valueKey);
      expect(proposalDedupeKey(proposal)).toBe(c.dedupeKey);
      expect(proposalPromotionKey(proposal)).toBe(c.promotionKey);
      // The promotion key deliberately excludes the token: it is the one
      // identity that must survive `no:` -> `id:`.
      expect(c.promotionKey.includes(c.itemToken)).toBe(false);
      expect(c.supersedeKey.endsWith(`|${c.itemToken}`)).toBe(true);
    }
  });

  it('resolves quote anchors by Unicode scalar offset, or refuses exactly', () => {
    for (const c of fixture.quotes) {
      const result = resolveQuoteAnchor(c.itemText, c.quote);
      if (c.ok) {
        expect(result.ok, c.quote).toBe(true);
        if (result.ok) {
          expect(result.offset).toBe(c.offset);
          expect(result.length).toBe(c.length);
        }
      } else {
        expect(result.ok, c.quote).toBe(false);
        if (!result.ok) expect(result.code).toBe(c.code);
      }
    }
  });

  it('resolves saved identity from persisted tokens only', () => {
    for (const c of fixture.identities) {
      const identities = resolveMeetingItemIdentities(
        c.items as RawMeetingItem[],
        new Set(c.persistedIds),
        c.legacy,
      );
      expect(identities.length).toBe(c.expected.length);
      identities.forEach((identity, index) => {
        expect(identity.token).toBe(c.expected[index].token);
        expect(identity.itemTextHash).toBe(c.expected[index].itemTextHash);
        expect(identity.reason).toBe(c.expected[index].reason);
      });
    }
  });

  it('detects exactly the recorded hedges (the Rust arm may be stricter)', () => {
    for (const c of fixture.hedging) {
      expect(containsHedging(c.text), c.text).toBe(c.hedged);
    }
  });

  it('resolves the meeting day from the same fields the Rust helper reads', () => {
    for (const c of fixture.meetingDays) {
      expect(
        minutesDay({ meetingDate: c.column, data: c.data } as unknown as Parameters<typeof minutesDay>[0]),
        c.column,
      ).toBe(c.expected);
    }
  });
});
