/**
 * B3 v1 — P-6 corrected pure-contract tests.
 *
 * These tests prove the approved identity/evidence contract, not an extractor.
 * Nothing here writes a task, a proposal row, a risk, an RFI or a milestone, and
 * nothing imports the module into a production path.
 *
 * The tests are intentionally non-vacuous:
 *   • exact key strings are pinned as literals from an independent calculation;
 *   • SHA-256 is checked against Node's crypto and the standard vectors;
 *   • the old prototype's cross-meeting equality, tokenless admission,
 *     deferred-kind admission and missing field-evidence admission all fail this
 *     contract (demonstrated separately against the HEAD module).
 */

import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  B3_V1_TOOL_ALLOWLIST,
  DEFERRED_KINDS,
  MAX_QUOTE_SCALARS,
  REPORT_ONLY_KINDS,
  dedupeMeetingProposals,
  encodeKeyComponent,
  isNoToIdPromotion,
  meetingItemText,
  meetingItemTextHash,
  normaliseItemNo,
  normaliseItemText,
  proposalContentAnchor,
  proposalDedupeKey,
  proposalPromotionKey,
  proposalSupersedeKey,
  proposalValueKey,
  resolveMeetingItemIdentities,
  resolveQuoteAnchor,
  scalarLength,
  sha256Hex,
  validateMeetingProposal,
  validateProposalOccurrence,
  type MeetingProposal,
  type MeetingProposalFieldEvidence,
  type MeetingProposalPayload,
  type MeetingProposalSource,
  type ProposalHistoryRow,
  type ProposalRejectionCode,
  type ProposalValidation,
  type ProposalValidationContext,
  type RawMeetingItem,
  type RawMeetingSource,
} from '../lib/projectIntelligence';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER_PROJECT = 'bbbbbbbb-2222-4222-8222-222222222222';
const MEETING = '11111111-1111-4111-8111-111111111111';
const OTHER_MEETING = '22222222-2222-4222-8222-222222222222';
const MEETING_DATE = '2026-03-12';
const LATER_MEETING_DATE = '2026-03-19';

const TOPIC = 'Steypt verður í kjallara.';
const CONTENT = 'Anna tekur að sér að senda teikningar fyrir 15. nóvember.';
const DEFAULT_QUOTE = 'Anna tekur að sér að senda teikningar';

function rawItem(overrides: Partial<RawMeetingItem> = {}): RawMeetingItem {
  return {
    id: 'i-abc',
    itemNo: '5',
    topic: TOPIC,
    content: CONTENT,
    actionBy: 'Anna Jónsdóttir',
    dateRequired: '15. nóvember 2026',
    ...overrides,
  };
}

function idsOf(items: readonly RawMeetingItem[]): string[] {
  return items
    .map((item) => (typeof item.id === 'string' ? item.id.trim() : ''))
    .filter((id) => id.length > 0);
}

function meetingFor(
  items: readonly RawMeetingItem[],
  overrides: Partial<RawMeetingSource> = {}
): RawMeetingSource {
  return {
    id: MEETING,
    projectId: PROJECT,
    meetingDate: MEETING_DATE,
    items,
    ...overrides,
  };
}

function contextFor(
  items: readonly RawMeetingItem[],
  overrides: {
    meeting?: Partial<RawMeetingSource>;
    persistedItemIds?: Iterable<string>;
    history?: ProposalHistoryRow[];
  } = {}
): ProposalValidationContext {
  const meeting = meetingFor(items, overrides.meeting);
  return {
    projectId: meeting.projectId,
    meeting,
    persistedItemIds: new Set(overrides.persistedItemIds ?? idsOf(items)),
    history: overrides.history,
  };
}

function defaultToken(item: RawMeetingItem): string {
  const id = typeof item.id === 'string' ? item.id.trim() : '';
  if (id) return `id:${id}`;
  const itemNo = normaliseItemNo(item.itemNo);
  return itemNo ? `no:${itemNo}` : '';
}

interface ProposalOptions {
  item?: RawMeetingItem;
  token?: string;
  meetingId?: string;
  sourceMeetingDate?: string;
  quote?: string;
  payload?: MeetingProposalPayload;
  fieldEvidence?: MeetingProposalFieldEvidence;
  certainty?: 'confirmed' | 'likely' | 'hedged';
  occurrenceId?: string;
  kind?: MeetingProposal['kind'];
  requiresApproval?: boolean;
  applyPath?: MeetingProposal['applyPath'];
  extractionEngine?: 'cloud' | 'local';
  overrides?: Partial<MeetingProposal>;
}

function proposal(options: ProposalOptions = {}): MeetingProposal {
  const item = options.item ?? rawItem();
  const token = options.token ?? defaultToken(item);
  const quote = options.quote ?? DEFAULT_QUOTE;
  const itemText = meetingItemText(item);
  const anchor = resolveQuoteAnchor(itemText, quote);
  if (!anchor.ok) throw new Error(`fixture quote rejected: ${anchor.reason}`);

  const source: MeetingProposalSource = {
    meetingId: options.meetingId ?? MEETING,
    itemToken: token,
    itemKey: token,
    itemRef: 'id:i-abc · no:5 · Steypt verður í kjallara',
    itemTextHash: sha256Hex(itemText),
    quote,
    quoteOffset: anchor.offset,
    meetingDate: options.sourceMeetingDate ?? '',
  };

  const base: MeetingProposal = {
    id: 'prop-1',
    kind: options.kind ?? 'create_task',
    projectId: PROJECT,
    payload: options.payload ?? { title: 'Senda teikningar' },
    fieldEvidence: options.fieldEvidence,
    certainty: options.certainty ?? 'confirmed',
    occurrenceId: options.occurrenceId ?? '',
    requiresApproval: options.requiresApproval ?? true,
    applyPath: options.applyPath ?? 'toolExecutor',
    mayAutoApply: false,
    extractionEngine: options.extractionEngine ?? 'cloud',
    extractionVersion: 'b3.v1',
    createdAt: 1,
    status: 'proposed',
    ...options.overrides,
    source: { ...source, ...(options.overrides?.source ?? {}) },
  };
  return base;
}

function codeOf(result: ProposalValidation): ProposalRejectionCode | 'ok' {
  return result.ok ? 'ok' : result.code;
}

function offsetInItem(item: RawMeetingItem, quote: string): number {
  const anchor = resolveQuoteAnchor(meetingItemText(item), quote);
  if (!anchor.ok) throw new Error(`fixture quote rejected: ${anchor.reason}`);
  return anchor.offset;
}

function historyRow(
  id: string,
  status: ProposalHistoryRow['status'],
  incoming: MeetingProposal,
  overrides: Partial<ProposalHistoryRow> = {}
): ProposalHistoryRow {
  return {
    id,
    status,
    contentAnchor: proposalContentAnchor(incoming),
    valueKey: proposalValueKey(incoming),
    occurrenceId: '',
    sourceItemToken: incoming.source.itemToken,
    resultType: '',
    hasTaskLink: false,
    ...overrides,
  };
}

function assigneeEvidence(
  quote = 'Anna Jónsdóttir',
  source: 'actionBy' | 'item' = 'actionBy',
  offset = 0
): MeetingProposalFieldEvidence {
  return { assignee: { source, quote, offset } };
}

function absoluteDueDateEvidence(
  quote = '15. nóvember 2026'
): MeetingProposalFieldEvidence {
  return {
    dueDate: {
      source: 'dateRequired',
      quote,
      offset: 0,
      basis: 'absolute',
    },
  };
}

// ── One canonical normaliser ─────────────────────────────────────────────────

describe('P-6 normalisation — one NFC-aware owner', () => {
  it('folds curly quotes, dash variants and whitespace exactly once', () => {
    const input = '  “Steypt”  –—  Í  KJALLARA\u00A0\u00A0án  þess  ';
    expect(normaliseItemText(input)).toBe('"steypt" - í kjallara án þess');
    expect(normaliseItemText("Anna’s ‘verk’")).toBe('anna\'s \'verk\'');
  });

  it('applies NFC so composed and decomposed Icelandic compare equal', () => {
    const composed = 'Áfram í kjallara';
    const decomposed = 'A\u0301fram i\u0301 kjallara';
    expect(normaliseItemText(composed)).toBe('áfram í kjallara');
    expect(normaliseItemText(decomposed)).toBe('áfram í kjallara');
    expect(normaliseItemText(composed)).toBe(normaliseItemText(decomposed));
  });

  it('normalises itemNo with the same function and treats a blank as no token', () => {
    expect(normaliseItemNo('  2 . 1 . 3 ')).toBe('2 . 1 . 3');
    expect(normaliseItemNo('–')).toBe('-');
    expect(normaliseItemNo('   ')).toBe('');
  });

  it('builds itemText as normalised topic + newline + normalised content', () => {
    expect(meetingItemText({ topic: '  Efni  ', content: '  Texti  ' })).toBe('efni\ntexti');
    expect(meetingItemText({ topic: 'Efni', content: '' })).toBe('efni');
    expect(meetingItemText({})).toBe('');
  });

  it('counts Unicode scalar values, not UTF-16 code units', () => {
    expect(scalarLength('😀á')).toBe(2);
    expect('😀á'.length).toBe(3);
    expect(scalarLength('')).toBe(0);
  });

  it('hashes UTF-8 bytes with the standard SHA-256 vectors', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('agrees with Node crypto for Icelandic and astral text', () => {
    const fixtures = ['Áfram í kjallara', '😀 steypa', 'þæöð áéíóú ý', 'a\u0301'];
    for (const fixture of fixtures) {
      const expected = createHash('sha256').update(Buffer.from(fixture, 'utf8')).digest('hex');
      expect(sha256Hex(fixture), fixture).toBe(expected);
    }
  });
});

// ── Saved item identity ──────────────────────────────────────────────────────

describe('P-6 item identity — saved tokens only', () => {
  it('admits a persisted unique id as id:<id>', () => {
    const identities = resolveMeetingItemIdentities([rawItem()], new Set(['i-abc']));
    expect(identities[0].token).toBe('id:i-abc');
    expect(identities[0].itemKey).toBe('id:i-abc');
    expect(identities[0].reason).toBe('');
  });

  it('admits a unique itemNo as no:<itemNo> when there is no id', () => {
    const identities = resolveMeetingItemIdentities(
      [rawItem({ id: '', itemNo: '7' })],
      new Set()
    );
    expect(identities[0].token).toBe('no:7');
    expect(identities[0].reason).toBe('');
  });

  it('refuses a tokenless item even when its text is unique', () => {
    const identities = resolveMeetingItemIdentities(
      [rawItem({ id: '', itemNo: '', topic: 'Einstakt atriði' })],
      new Set()
    );
    expect(identities[0].token).toBe('');
    expect(identities[0].reason).toContain('no saved id');
  });

  it('refuses duplicate ids and duplicate itemNos', () => {
    const duplicateIds = resolveMeetingItemIdentities(
      [rawItem({ id: 'dup', topic: 'A' }), rawItem({ id: 'dup', topic: 'B' })],
      new Set(['dup'])
    );
    expect(duplicateIds.map((item) => item.token)).toEqual(['', '']);
    expect(duplicateIds[0].reason).toContain('duplicate item identifiers');

    const duplicateNos = resolveMeetingItemIdentities(
      [rawItem({ id: '', itemNo: '5', topic: 'A' }), rawItem({ id: '', itemNo: '5', topic: 'B' })],
      new Set()
    );
    expect(duplicateNos.map((item) => item.token)).toEqual(['', '']);
    expect(duplicateNos[0].reason).toContain('not unique');
  });

  it('never treats a generated in-memory id as identity', () => {
    const item = rawItem({ id: 'i-generated', itemNo: '7' });
    const identities = resolveMeetingItemIdentities([item], new Set());
    expect(identities[0].token).toBe('no:7');

    const noItemNo = resolveMeetingItemIdentities(
      [rawItem({ id: 'i-generated', itemNo: '' })],
      new Set()
    );
    expect(noItemNo[0].token).toBe('');
    expect(noItemNo[0].reason).toContain('not persisted');
  });

  it('marks legacy meetings report-only with no token at all', () => {
    const identities = resolveMeetingItemIdentities([rawItem()], new Set(['i-abc']), true);
    expect(identities[0].token).toBe('');
    expect(identities[0].reason).toContain('legacy');
  });

  it('is stable across a reorder (position is never identity)', () => {
    const a = rawItem({ id: 'i-a', topic: 'A' });
    const b = rawItem({ id: 'i-b', topic: 'B' });
    const before = resolveMeetingItemIdentities([a, b], new Set(['i-a', 'i-b']));
    const after = resolveMeetingItemIdentities([b, a], new Set(['i-a', 'i-b']));
    const aBefore = before.find((item) => item.token === 'id:i-a');
    const aAfter = after.find((item) => item.token === 'id:i-a');
    expect(aAfter).toEqual(aBefore);
    expect(aBefore?.itemTextHash).toBe(meetingItemTextHash(a));
  });

  it('gives two identical-text items distinct tokens', () => {
    const a = rawItem({ id: 'i-a' });
    const b = rawItem({ id: 'i-b' });
    const identities = resolveMeetingItemIdentities([a, b], new Set(['i-a', 'i-b']));
    expect(identities[0].itemTextHash).toBe(identities[1].itemTextHash);
    expect(identities[0].token).not.toBe(identities[1].token);
  });
});

// ── Exact approved key formulas ──────────────────────────────────────────────

describe('P-6 keys — exact approved formulas', () => {
  const fixture = proposal();

  it('pins the canonical item text and hash', () => {
    expect(meetingItemText(rawItem())).toBe(
      'steypt verður í kjallara.\nanna tekur að sér að senda teikningar fyrir 15. nóvember.'
    );
    expect(meetingItemTextHash(rawItem())).toBe(
      '9d98731110cb4b84be4865e159337871692c26f390d79925f99e42b7b7785c05'
    );
  });

  it('pins contentAnchor, supersedeKey, valueKey, dedupeKey and promotionKey', () => {
    expect(fixture.source.quoteOffset).toBe(26);
    expect(proposalContentAnchor(fixture)).toBe(
      'meeting|11111111-1111-4111-8111-111111111111|9d98731110cb4b84be4865e159337871692c26f390d79925f99e42b7b7785c05|26|create_task|create'
    );
    expect(proposalValueKey(fixture)).toBe('senda teikningar');
    expect(proposalSupersedeKey(fixture)).toBe(
      'meeting|11111111-1111-4111-8111-111111111111|9d98731110cb4b84be4865e159337871692c26f390d79925f99e42b7b7785c05|26|create_task|create|id:i-abc'
    );
    expect(proposalDedupeKey(fixture)).toBe(
      'meeting|11111111-1111-4111-8111-111111111111|9d98731110cb4b84be4865e159337871692c26f390d79925f99e42b7b7785c05|26|create_task|create|id:i-abc|senda teikningar|'
    );
    expect(proposalPromotionKey(fixture)).toBe(
      'meeting|11111111-1111-4111-8111-111111111111|9d98731110cb4b84be4865e159337871692c26f390d79925f99e42b7b7785c05|26|create_task|create|senda teikningar|'
    );
  });

  it('encodes only %, | and control characters with uppercase hex', () => {
    expect(encodeKeyComponent('a|b%c\u0001\u009F')).toBe('a%7Cb%25c%01%9F');
    expect(encodeKeyComponent('venjulegt-á')).toBe('venjulegt-á');
  });

  it('isolates two meetings even with identical text and title', () => {
    const same = proposal();
    const other = proposal({ meetingId: OTHER_MEETING });
    expect(proposalContentAnchor(same)).not.toBe(proposalContentAnchor(other));
    expect(proposalSupersedeKey(same)).not.toBe(proposalSupersedeKey(other));
    expect(proposalDedupeKey(same)).not.toBe(proposalDedupeKey(other));
  });

  it('keeps one content anchor but distinct identity for identical text in one meeting', () => {
    const a = proposal({ item: rawItem({ id: 'i-a' }), token: 'id:i-a' });
    const b = proposal({ item: rawItem({ id: 'i-b' }), token: 'id:i-b' });
    expect(a.source.quoteOffset).toBe(b.source.quoteOffset);
    expect(proposalContentAnchor(a)).toBe(proposalContentAnchor(b));
    expect(proposalSupersedeKey(a)).not.toBe(proposalSupersedeKey(b));
    expect(proposalDedupeKey(a)).not.toBe(proposalDedupeKey(b));
  });

  it('keeps the promotion key stable across the one permitted no: -> id: completion', () => {
    const before = proposal({ item: rawItem({ id: '', itemNo: '5' }) });
    const after = proposal({ item: rawItem({ id: 'i-abc', itemNo: '5' }) });
    expect(before.source.itemToken).toBe('no:5');
    expect(after.source.itemToken).toBe('id:i-abc');
    expect(proposalContentAnchor(before)).toBe(proposalContentAnchor(after));
    expect(proposalPromotionKey(before)).toBe(proposalPromotionKey(after));
    expect(proposalSupersedeKey(before)).not.toBe(proposalSupersedeKey(after));
    expect(proposalDedupeKey(before)).not.toBe(proposalDedupeKey(after));

    expect(
      isNoToIdPromotion(
        {
          token: before.source.itemToken,
          promotionKey: proposalPromotionKey(before),
          status: 'pending',
        },
        after,
        contextFor([rawItem({ id: 'i-abc', itemNo: '5' })])
      )
    ).toEqual({ promoted: true, reason: '' });
  });

  it('does not promote a changed value or a different item', () => {
    const before = proposal({ item: rawItem({ id: '', itemNo: '5' }) });
    const changedTitle = proposal({
      item: rawItem({ id: 'i-abc', itemNo: '5' }),
      payload: { title: 'Önnur verkefnalýsing' },
    });
    expect(
      isNoToIdPromotion(
        {
          token: before.source.itemToken,
          promotionKey: proposalPromotionKey(before),
          status: 'pending',
        },
        changedTitle,
        contextFor([rawItem({ id: 'i-abc', itemNo: '5' })])
      ).promoted
    ).toBe(false);

    const otherItem = proposal({
      item: rawItem({ id: 'i-other', itemNo: '6' }),
    });
    expect(
      isNoToIdPromotion(
        {
          token: before.source.itemToken,
          promotionKey: proposalPromotionKey(before),
          status: 'pending',
        },
        otherItem,
        contextFor([
          rawItem({ id: '', itemNo: '5' }),
          rawItem({ id: 'i-other', itemNo: '6' }),
        ])
      ).promoted
    ).toBe(false);
  });

  it('changes the anchor when the quote offset changes', () => {
    const item = rawItem({
      topic: 'Fyrri atriði',
      content: 'Fyrsta setning. Senda teikningar.',
    });
    const first = proposal({ item, quote: 'Senda teikningar' });
    const second = proposal({
      item,
      quote: 'Senda teikningar',
      overrides: { source: { ...first.source, quoteOffset: first.source.quoteOffset + 1 } },
    });
    expect(proposalContentAnchor(first)).not.toBe(proposalContentAnchor(second));
  });
});

// ── Quote anchors and scalar offsets ────────────────────────────────────────

describe('P-6 evidence quotes — present once, bounded, scalar offsets', () => {
  it('uses scalar offsets around astral characters', () => {
    const item = rawItem({ topic: '😀😀 áfram verk', content: 'Anna svarar.' });
    const text = meetingItemText(item);
    const anchor = resolveQuoteAnchor(text, 'áfram verk');
    expect(anchor.ok).toBe(true);
    if (!anchor.ok) return;
    expect(anchor.offset).toBe(3); // two emoji + one space, not five UTF-16 units
    expect(anchor.length).toBe(10);
  });

  it('accepts a curly-quote variant of the same item text', () => {
    const item = rawItem({ topic: '„Steypt“ verður í kjallara.', content: '' });
    const anchor = resolveQuoteAnchor(meetingItemText(item), '“steypt” verður');
    expect(anchor.ok).toBe(true);
    if (anchor.ok) expect(anchor.quote).toBe('"steypt" verður');
  });

  it('rejects a missing quote', () => {
    const result = resolveQuoteAnchor('steypt verður í kjallara', 'steypt kjallarann');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('quote_missing');
  });

  it('rejects an ambiguous quote', () => {
    const result = resolveQuoteAnchor('senda teikningar. senda teikningar.', 'senda teikningar');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('quote_ambiguous');
  });

  it('admits any non-empty unique quote and refuses only empty, missing, ambiguous or over-long', () => {
    // Revision 3/4 §4.2-§4.3 has NO minimum. The earlier P-6 build invented
    // `MIN_QUOTE_SCALARS = 3`, and a baseline that counted its rejection of a
    // valid one-character quote as an improvement was measuring the addition of
    // a non-contractual rule, not a contract gain. These assertions pin the
    // actual contract.
    const one = resolveQuoteAnchor('abc', 'a');
    expect(one.ok).toBe(true);
    if (one.ok) {
      expect(one.quote).toBe('a');
      expect(one.length).toBe(1);
    }

    const two = resolveQuoteAnchor('abc', 'ab');
    expect(two.ok).toBe(true);
    if (two.ok) expect(two.length).toBe(2);

    const empty = resolveQuoteAnchor('abc', '');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe('quote_missing');

    const long = resolveQuoteAnchor('x'.repeat(MAX_QUOTE_SCALARS + 1), 'x'.repeat(MAX_QUOTE_SCALARS + 1));
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.code).toBe('quote_too_long');
  });

  it('refuses an ambiguous one-character quote rather than admitting it', () => {
    const ambiguous = resolveQuoteAnchor('a a', 'a');
    expect(ambiguous.ok).toBe(false);
    if (!ambiguous.ok) expect(ambiguous.code).toBe('quote_ambiguous');
  });

  it('rejects a supplied offset or hash that disagrees with the canonical item', () => {
    const context = contextFor([rawItem()]);
    const offset = proposal({
      overrides: { source: { ...proposal().source, quoteOffset: proposal().source.quoteOffset + 1 } },
    });
    expect(codeOf(validateMeetingProposal(offset, context))).toBe('quote_offset_mismatch');

    const hash = proposal({
      overrides: { source: { ...proposal().source, itemTextHash: '0'.repeat(64) } },
    });
    expect(codeOf(validateMeetingProposal(hash, context))).toBe('item_text_hash_mismatch');
  });
});

// ── Proposal validation ─────────────────────────────────────────────────────

describe('P-6 validation — actionable create_task only', () => {
  it('accepts a create_task whose quote and token are canonical', () => {
    const result = validateMeetingProposal(proposal(), contextFor([rawItem()]));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.canonical.quoteOffset).toBe(26);
      expect(result.canonical.quote).toBe('anna tekur að sér að senda teikningar');
    }
  });

  it('refuses a tokenless actionable proposal', () => {
    const item = rawItem({ id: '', itemNo: '' });
    const result = validateMeetingProposal(proposal({ item }), contextFor([item]));
    expect(codeOf(result)).toBe('token_invalid');
  });

  it('refuses an ordinal or legacy token', () => {
    expect(
      codeOf(
        validateMeetingProposal(
          proposal({ token: 'ord:1' }),
          contextFor([rawItem()])
        )
      )
    ).toBe('legacy_item_refused');
    expect(
      codeOf(
        validateMeetingProposal(
          proposal({ token: 'legacy:decisions:0' }),
          contextFor([rawItem()], { meeting: { legacy: true } })
        )
      )
    ).toBe('legacy_item_refused');
  });

  it('refuses a generated id but accepts the unique itemNo fallback', () => {
    const item = rawItem({ id: 'i-generated', itemNo: '7' });
    const context = contextFor([item], { persistedItemIds: [] });
    expect(codeOf(validateMeetingProposal(proposal({ item, token: 'id:i-generated' }), context))).toBe(
      'generated_id_refused'
    );
    expect(codeOf(validateMeetingProposal(proposal({ item, token: 'no:7' }), context))).toBe('ok');
  });

  it('refuses duplicate id: and no: tokens', () => {
    const duplicateIds = [
      rawItem({ id: 'dup', topic: 'A' }),
      rawItem({ id: 'dup', topic: 'B' }),
    ];
    expect(
      codeOf(
        validateMeetingProposal(
          proposal({ item: duplicateIds[0], token: 'id:dup' }),
          contextFor(duplicateIds)
        )
      )
    ).toBe('token_ambiguous');

    const duplicateNos = [
      rawItem({ id: '', itemNo: '5', topic: 'A' }),
      rawItem({ id: '', itemNo: '5', topic: 'B' }),
    ];
    expect(
      codeOf(
        validateMeetingProposal(
          proposal({ item: duplicateNos[0], token: 'no:5' }),
          contextFor(duplicateNos)
        )
      )
    ).toBe('token_ambiguous');
  });

  it('refuses update_task, risk, RFI and milestone apply as deferred', () => {
    for (const kind of ['update_task', 'create_risk', 'create_rfi', 'milestone_impact'] as const) {
      const result = validateMeetingProposal(
        proposal({ kind, payload: { title: 'X' } }),
        contextFor([rawItem()])
      );
      expect(codeOf(result), kind).toBe('deferred_kind');
      expect(DEFERRED_KINDS.has(kind)).toBe(true);
    }
    expect(B3_V1_TOOL_ALLOWLIST).toEqual(['create_task']);
  });

  it('refuses a hedged actionable proposal', () => {
    expect(
      codeOf(
        validateMeetingProposal(
          proposal({ certainty: 'hedged' }),
          contextFor([rawItem()])
        )
      )
    ).toBe('hedged_applicable');
  });

  it('refuses an actionable proposal whose CANONICAL QUOTE hedges, even when the model says confirmed', () => {
    const item = rawItem({
      topic: 'Ákvörðun um teikningar',
      content: 'Við stefnum á að senda teikningar.',
    });
    const hedgedQuote = proposal({
      item,
      quote: 'við stefnum á að senda teikningar',
      certainty: 'confirmed',
    });
    const result = validateMeetingProposal(hedgedQuote, contextFor([item]));
    expect(codeOf(result)).toBe('hedged_applicable');
    if (!result.ok) {
      expect(result.reason).toContain('hedge');
    }
  });

  it('keeps a hedged report-only decision as information with no apply path', () => {
    const item = rawItem({
      topic: 'Ákvörðun um teikningar',
      content: 'Við stefnum á að senda teikningar.',
    });
    const finding = proposal({
      item,
      quote: 'við stefnum á að senda teikningar',
      certainty: 'confirmed',
      kind: 'record_decision',
      payload: { text: 'Teikningar verða sendar.' },
      applyPath: 'none',
      requiresApproval: false,
    });
    const result = validateMeetingProposal(finding, contextFor([item]));
    expect(codeOf(result)).toBe('ok');
    expect(finding.applyPath).toBe('none');
    expect(finding.requiresApproval).toBe(false);
  });

  it('refuses a proposal that could auto-apply or claims approval for a finding', () => {
    const auto = proposal({ overrides: { mayAutoApply: true as never } });
    expect(codeOf(validateMeetingProposal(auto, contextFor([rawItem()])))).toBe(
      'auto_apply_forbidden'
    );

    const finding = proposal({
      kind: 'record_decision',
      payload: { text: 'Steypt verður í nóvember.' },
      applyPath: 'none',
      requiresApproval: false,
    });
    expect(
      codeOf(
        validateMeetingProposal(
          { ...finding, requiresApproval: true },
          contextFor([rawItem()])
        )
      )
    ).toBe('approval_flag_invalid');
  });

  it('refuses a proposal bound to another project or meeting', () => {
    expect(
      codeOf(
        validateMeetingProposal(
          { ...proposal(), projectId: OTHER_PROJECT },
          contextFor([rawItem()])
        )
      )
    ).toBe('project_mismatch');
    expect(
      codeOf(
        validateMeetingProposal(
          { ...proposal(), source: { ...proposal().source, meetingId: OTHER_MEETING } },
          contextFor([rawItem()])
        )
      )
    ).toBe('meeting_mismatch');
  });

  it('requires an exact, non-empty meeting project binding', () => {
    const item = rawItem();
    const valid = proposal();

    // A proposal with no project identity is refused.
    expect(
      codeOf(validateMeetingProposal({ ...valid, projectId: '' }, contextFor([item])))
    ).toBe('project_required');

    // The meeting's own project is REQUIRED — a non-empty context project does
    // not rescue a meeting that carries no binding.
    const noMeetingProject: ProposalValidationContext = {
      projectId: PROJECT,
      meeting: meetingFor([item], { projectId: '' }),
      persistedItemIds: new Set(['i-abc']),
    };
    expect(codeOf(validateMeetingProposal(valid, noMeetingProject))).toBe('project_required');

    const blankMeetingProject: ProposalValidationContext = {
      projectId: PROJECT,
      meeting: meetingFor([item], { projectId: '   ' }),
      persistedItemIds: new Set(['i-abc']),
    };
    expect(codeOf(validateMeetingProposal(valid, blankMeetingProject))).toBe('project_required');

    // Exact equality is required: a different meeting project is a mismatch even
    // when both ids are individually non-empty and the context agrees.
    const otherMeetingProject: ProposalValidationContext = {
      projectId: PROJECT,
      meeting: meetingFor([item], { projectId: OTHER_PROJECT }),
      persistedItemIds: new Set(['i-abc']),
    };
    expect(codeOf(validateMeetingProposal(valid, otherMeetingProject))).toBe('project_mismatch');
  });
});

// ── Field evidence and date basis ───────────────────────────────────────────

describe('P-6 consequential fields and date basis', () => {
  it('requires evidence for assignee and dueDate', () => {
    expect(
      codeOf(
        validateMeetingProposal(
          proposal({ payload: { title: 'X', assignee: 'Anna Jónsdóttir' } }),
          contextFor([rawItem()])
        )
      )
    ).toBe('field_evidence_missing');

    expect(
      codeOf(
        validateMeetingProposal(
          proposal({ payload: { title: 'X', dueDate: '2026-11-15' } }),
          contextFor([rawItem()])
        )
      )
    ).toBe('field_evidence_missing');
  });

  it('applies the same authoritative quote bounds to consequential-field evidence', () => {
    // One scalar, unique: admissible. The field quote goes through the SAME
    // `resolveQuoteAnchor`, so it inherits the contract with no second minimum.
    const one = rawItem({ actionBy: 'A' });
    const good = proposal({
      item: one,
      payload: { title: 'X', assignee: 'A' },
      fieldEvidence: { assignee: { source: 'actionBy', quote: 'A', offset: 0 } },
    });
    expect(codeOf(validateMeetingProposal(good, contextFor([one])))).toBe('ok');

    const long = 'a'.repeat(MAX_QUOTE_SCALARS + 1);
    const longItem = rawItem({ actionBy: long });
    const bad = proposal({
      item: longItem,
      payload: { title: 'X', assignee: long },
      fieldEvidence: { assignee: { source: 'actionBy', quote: long, offset: 0 } },
    });
    const result = validateMeetingProposal(bad, contextFor([longItem]));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('field_evidence_quote_missing');
  });

  it('accepts actionBy as the assignee source and refuses a partial value', () => {
    const good = proposal({
      payload: { title: 'X', assignee: 'Anna Jónsdóttir' },
      fieldEvidence: assigneeEvidence(),
    });
    expect(codeOf(validateMeetingProposal(good, contextFor([rawItem()])))).toBe('ok');

    const partial = proposal({
      payload: { title: 'X', assignee: 'Anna' },
      fieldEvidence: assigneeEvidence('Anna'),
    });
    expect(codeOf(validateMeetingProposal(partial, contextFor([rawItem()])))).toBe(
      'field_value_mismatch'
    );
  });

  it('accepts a person phrase from item text when it matches the value', () => {
    const item = rawItem();
    const good = proposal({
      item,
      payload: { title: 'X', assignee: 'Anna tekur að sér' },
      fieldEvidence: assigneeEvidence(
        'Anna tekur að sér',
        'item',
        offsetInItem(item, 'Anna tekur að sér')
      ),
    });
    expect(codeOf(validateMeetingProposal(good, contextFor([item])))).toBe('ok');
  });

  it('refuses ambiguous or misplaced field evidence', () => {
    const item = rawItem({ actionBy: 'Anna Anna' });
    const ambiguous = proposal({
      item,
      payload: { title: 'X', assignee: 'Anna Anna' },
      fieldEvidence: assigneeEvidence('Anna', 'actionBy'),
    });
    expect(codeOf(validateMeetingProposal(ambiguous, contextFor([item])))).toBe(
      'field_evidence_ambiguous'
    );

    const misplaced = proposal({
      payload: { title: 'X', assignee: 'Anna Jónsdóttir' },
      fieldEvidence: assigneeEvidence('Anna Jónsdóttir', 'actionBy', 2),
    });
    expect(codeOf(validateMeetingProposal(misplaced, contextFor([rawItem()])))).toBe(
      'field_evidence_offset_mismatch'
    );
  });

  it('accepts an absolute due date with no meeting-date basis', () => {
    const good = proposal({
      payload: { title: 'X', dueDate: '2026-11-15' },
      fieldEvidence: absoluteDueDateEvidence(),
    });
    expect(codeOf(validateMeetingProposal(good, contextFor([rawItem()])))).toBe('ok');
  });

  it('accepts a relative due date resolved against the fresh meeting day', () => {
    const item = rawItem({ dateRequired: 'næsta föstudag' });
    const good = proposal({
      item,
      sourceMeetingDate: MEETING_DATE,
      payload: { title: 'X', dueDate: '2026-03-20' },
      fieldEvidence: {
        dueDate: {
          source: 'dateRequired',
          quote: 'næsta föstudag',
          offset: 0,
          basis: 'meeting_date',
        },
      },
    });
    expect(codeOf(validateMeetingProposal(good, contextFor([item])))).toBe('ok');
  });

  it('refuses a date-basis mismatch against the actual meeting date', () => {
    const item = rawItem({ dateRequired: 'næsta föstudag' });
    const changed = proposal({
      item,
      sourceMeetingDate: MEETING_DATE,
      payload: { title: 'X', dueDate: '2026-03-20' },
      fieldEvidence: {
        dueDate: {
          source: 'dateRequired',
          quote: 'næsta föstudag',
          offset: 0,
          basis: 'meeting_date',
        },
      },
    });
    expect(
      codeOf(
        validateMeetingProposal(
          changed,
          contextFor([item], { meeting: { meetingDate: LATER_MEETING_DATE } })
        )
      )
    ).toBe('date_basis_mismatch');
  });

  it('refuses an empty or contradictory resolution basis', () => {
    const item = rawItem({ dateRequired: 'næsta föstudag' });
    const emptyBasis = proposal({
      item,
      payload: { title: 'X', dueDate: '2026-03-20' },
      fieldEvidence: {
        dueDate: {
          source: 'dateRequired',
          quote: 'næsta föstudag',
          offset: 0,
          basis: 'meeting_date',
        },
      },
    });
    expect(codeOf(validateMeetingProposal(emptyBasis, contextFor([item])))).toBe(
      'date_basis_invalid'
    );

    const absoluteWithBasis = proposal({
      item,
      sourceMeetingDate: MEETING_DATE,
      payload: { title: 'X', dueDate: '2026-11-15' },
      fieldEvidence: absoluteDueDateEvidence(),
    });
    expect(codeOf(validateMeetingProposal(absoluteWithBasis, contextFor([rawItem()])))).toBe(
      'date_basis_invalid'
    );
  });

  it('refuses an invalid due date and an ISO dateRequired with a relative basis', () => {
    expect(
      codeOf(
        validateMeetingProposal(
          proposal({
            payload: { title: 'X', dueDate: '20. mars 2026' },
            fieldEvidence: absoluteDueDateEvidence(),
          }),
          contextFor([rawItem()])
        )
      )
    ).toBe('due_date_invalid');

    const isoItem = rawItem({ dateRequired: '2026-11-15' });
    const relativeBasis = proposal({
      item: isoItem,
      sourceMeetingDate: MEETING_DATE,
      payload: { title: 'X', dueDate: '2026-11-15' },
      fieldEvidence: {
        dueDate: {
          source: 'dateRequired',
          quote: '2026-11-15',
          offset: 0,
          basis: 'meeting_date',
        },
      },
    });
    expect(codeOf(validateMeetingProposal(relativeBasis, contextFor([isoItem])))).toBe(
      'date_basis_invalid'
    );
  });

  it('does not invalidate an unrelated proposal when an unused actionBy changes', () => {
    const context = contextFor([rawItem({ actionBy: 'Einhver annar' })]);
    expect(codeOf(validateMeetingProposal(proposal(), context))).toBe('ok');
  });
});

// ── Report-only decisions and deferred kinds ───────────────────────────────

describe('P-6 report-only and deferred kinds', () => {
  const decision = (overrides: Partial<ProposalOptions> = {}) =>
    proposal({
      kind: 'record_decision',
      payload: { text: 'Steypt verður í nóvember.' },
      applyPath: 'none',
      requiresApproval: false,
      ...overrides,
    });

  it('accepts a decision as a report-only finding, even on a tokenless item', () => {
    const item = rawItem({ id: '', itemNo: '' });
    const result = validateMeetingProposal(decision({ item }), contextFor([item]));
    expect(result.ok).toBe(true);
    expect(REPORT_ONLY_KINDS.has('record_decision')).toBe(true);
  });

  it('still displays a report-only decision when two items share identical text', () => {
    const items = [
      rawItem({ id: '', itemNo: '', topic: 'Sama', content: 'Sama setning.' }),
      rawItem({ id: '', itemNo: '', topic: 'Sama', content: 'Sama setning.' }),
    ];
    const finding = proposal({
      item: items[0],
      token: '',
      quote: 'Sama setning',
      kind: 'record_decision',
      payload: { text: 'Sama setning.' },
      applyPath: 'none',
      requiresApproval: false,
    });
    expect(codeOf(validateMeetingProposal(finding, contextFor(items)))).toBe('ok');

    // The same ambiguity must not admit an actionable proposal.
    const actionable = proposal({
      item: items[0],
      token: '',
      quote: 'Sama setning',
    });
    expect(codeOf(validateMeetingProposal(actionable, contextFor(items)))).toBe(
      'item_text_ambiguous'
    );
  });

  it('refuses a decision that claims an apply path', () => {
    expect(
      codeOf(
        validateMeetingProposal(
          { ...decision(), applyPath: 'toolExecutor' },
          contextFor([rawItem()])
        )
      )
    ).toBe('report_only_apply_path');
  });

  it('keeps a hedged decision report-only and accepted', () => {
    expect(
      codeOf(validateMeetingProposal(decision({ certainty: 'hedged' }), contextFor([rawItem()])))
    ).toBe('ok');
  });

  it('separates report-only and deferred proposals in the batch result', () => {
    const result = dedupeMeetingProposals(
      [
        decision({ overrides: { id: 'decision-1' } }),
        proposal({ kind: 'update_task', overrides: { id: 'update-1' } }),
        proposal(),
      ],
      contextFor([rawItem()])
    );
    expect(result.reportOnly.map((item) => item.id)).toEqual(['decision-1']);
    expect(result.deferred.map((item) => item.proposal.id)).toEqual(['update-1']);
    expect(result.accepted.map((item) => item.id)).toEqual(['prop-1']);
  });
});

// ── Dedupe, supersede and batch semantics ───────────────────────────────────

describe('P-6 batch dedupe — exact, not prose', () => {
  it('collapses an exact repeat into one proposal', () => {
    const a = proposal();
    const b = proposal({ overrides: { id: 'prop-2' } });
    expect(proposalDedupeKey(a)).toBe(proposalDedupeKey(b));
    const result = dedupeMeetingProposals([a, b], contextFor([rawItem()]));
    expect(result.accepted.map((item) => item.id)).toEqual(['prop-1']);
    expect(result.duplicates).toEqual([{ proposal: b, duplicateOf: 'prop-1' }]);
  });

  it('supersedes a different value for the same anchor and token', () => {
    const first = proposal({ payload: { title: 'Senda teikningar' } });
    const second = proposal({
      payload: { title: 'Senda endurskoðaðar teikningar' },
      overrides: { id: 'prop-2' },
    });
    expect(proposalSupersedeKey(first)).toBe(proposalSupersedeKey(second));
    expect(proposalDedupeKey(first)).not.toBe(proposalDedupeKey(second));
    const result = dedupeMeetingProposals([first, second], contextFor([rawItem()]));
    expect(result.accepted.map((item) => item.id)).toEqual(['prop-2']);
    expect(result.superseded).toEqual([{ proposal: first, supersededBy: 'prop-2' }]);
  });

  it('never merges two distinct tokens in one meeting', () => {
    const a = proposal({ item: rawItem({ id: 'i-a' }), token: 'id:i-a' });
    const b = proposal({
      item: rawItem({ id: 'i-b' }),
      token: 'id:i-b',
      overrides: { id: 'prop-2' },
    });
    const result = dedupeMeetingProposals(
      [a, b],
      contextFor([rawItem({ id: 'i-a' }), rawItem({ id: 'i-b' })])
    );
    expect(result.accepted.map((item) => item.id)).toEqual(['prop-1', 'prop-2']);
    expect(result.duplicates).toEqual([]);
  });

  it('never merges two meetings even when text and title are identical', () => {
    const a = proposal();
    const b = proposal({ meetingId: OTHER_MEETING, overrides: { id: 'prop-2' } });
    expect(proposalDedupeKey(a)).not.toBe(proposalDedupeKey(b));
    expect(proposalSupersedeKey(a)).not.toBe(proposalSupersedeKey(b));

    // A batch belongs to one raw meeting. A foreign-meeting proposal is
    // REFUSED by that binding, never silently folded into the local meeting.
    const result = dedupeMeetingProposals([a, b], contextFor([rawItem()]));
    expect(result.accepted.map((item) => item.id)).toEqual(['prop-1']);
    expect(result.rejected.map((item) => item.code)).toEqual(['meeting_mismatch']);
  });

  it('rejects an invalid proposal instead of silently dropping it', () => {
    const valid = proposal();
    const bad = proposal({
      overrides: {
        id: 'prop-bad',
        source: { ...valid.source, quote: 'ekki til staðar' },
      },
    });
    const result = dedupeMeetingProposals([bad], contextFor([rawItem()]));
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].code).toBe('quote_missing');
  });
});

// ── Occurrence semantics ────────────────────────────────────────────────────

describe('P-6 occurrence — terminal tip, same item, one completion', () => {
  const incoming = proposal();
  const context = contextFor([rawItem()]);

  it('accepts an empty occurrence and a failed original tip', () => {
    expect(validateProposalOccurrence(incoming, [], context)).toEqual({ ok: true });

    const parent = historyRow('E1', 'failed', incoming);
    const retry = proposal({ occurrenceId: 'E1', overrides: { id: 'prop-retry' } });
    expect(validateProposalOccurrence(retry, [parent], context)).toEqual({ ok: true });
  });

  it('refuses applied, denied, pending and approved parents', () => {
    for (const status of ['applied', 'denied', 'pending', 'approved'] as const) {
      const parent = historyRow('E1', status, incoming);
      const retry = proposal({ occurrenceId: 'E1' });
      expect(
        validateProposalOccurrence(retry, [parent], context).ok,
        status
      ).toBe(false);
    }
  });

  it('refuses a retry row as a parent and a linked/unconfirmed failure', () => {
    const retryParent = historyRow('E2', 'failed', incoming, { occurrenceId: 'E1' });
    expect(
      validateProposalOccurrence(proposal({ occurrenceId: 'E2' }), [retryParent], context).ok
    ).toBe(false);

    for (const overrides of [
      { resultType: 'existing' as const },
      { resultType: 'unconfirmed' as const },
      { hasTaskLink: true },
    ]) {
      const parent = historyRow('E1', 'failed', incoming, overrides);
      expect(
        validateProposalOccurrence(proposal({ occurrenceId: 'E1' }), [parent], context).ok
      ).toBe(false);
    }
  });

  it('allows an expired tip chain but refuses a non-tip expired row', () => {
    const e1 = historyRow('E1', 'expired', incoming);
    const e2 = historyRow('E2', 'expired', incoming, { occurrenceId: 'E1' });
    expect(
      validateProposalOccurrence(proposal({ occurrenceId: 'E2' }), [e1, e2], context).ok
    ).toBe(true);
    expect(
      validateProposalOccurrence(proposal({ occurrenceId: 'E1' }), [e1, e2], context).ok
    ).toBe(false);
  });

  it('refuses a parent with a different anchor, value or token', () => {
    const wrongAnchor = historyRow('E1', 'failed', incoming, { contentAnchor: 'other' });
    expect(validateProposalOccurrence(proposal({ occurrenceId: 'E1' }), [wrongAnchor], context).ok).toBe(
      false
    );

    const wrongValue = historyRow('E1', 'failed', incoming, { valueKey: 'other' });
    expect(validateProposalOccurrence(proposal({ occurrenceId: 'E1' }), [wrongValue], context).ok).toBe(
      false
    );

    const tokenless = historyRow('E1', 'failed', incoming, { sourceItemToken: '' });
    expect(validateProposalOccurrence(proposal({ occurrenceId: 'E1' }), [tokenless], context).ok).toBe(
      false
    );
  });

  it('allows the one no: -> id: completion on the same item and refuses a different item', () => {
    const before = proposal({ item: rawItem({ id: '', itemNo: '5' }) });
    const after = proposal({ item: rawItem({ id: 'i-abc', itemNo: '5' }), occurrenceId: 'E1' });
    const parent = historyRow('E1', 'failed', after, {
      sourceItemToken: before.source.itemToken,
    });
    const afterContext = contextFor([rawItem({ id: 'i-abc', itemNo: '5' })]);
    expect(validateProposalOccurrence(after, [parent], afterContext)).toEqual({ ok: true });

    const different = proposal({ item: rawItem({ id: 'i-other', itemNo: '6' }), occurrenceId: 'E1' });
    const differentContext = contextFor([
      rawItem({ id: '', itemNo: '5' }),
      rawItem({ id: 'i-other', itemNo: '6' }),
    ]);
    const differentParent = historyRow('E1', 'failed', different, {
      sourceItemToken: 'no:5',
    });
    expect(validateProposalOccurrence(different, [differentParent], differentContext).ok).toBe(
      false
    );
  });

  it('refuses to promote a generated in-memory id that was never persisted', () => {
    const item = rawItem({ id: 'i-generated', itemNo: '5' });
    const before = proposal({ item: rawItem({ id: '', itemNo: '5' }) });
    const after = proposal({ item, occurrenceId: 'E1' });
    const context = contextFor([item], { persistedItemIds: [] });

    expect(before.source.itemToken).toBe('no:5');
    expect(after.source.itemToken).toBe('id:i-generated');

    expect(
      isNoToIdPromotion(
        {
          token: before.source.itemToken,
          promotionKey: proposalPromotionKey(after),
          status: 'pending',
        },
        after,
        context
      ).promoted
    ).toBe(false);

    const parent = historyRow('E1', 'failed', after, {
      sourceItemToken: before.source.itemToken,
    });
    expect(validateProposalOccurrence(after, [parent], context).ok).toBe(false);
  });

  it('promotes only a genuinely persisted id', () => {
    const item = rawItem({ id: 'i-abc', itemNo: '5' });
    const before = proposal({ item: rawItem({ id: '', itemNo: '5' }) });
    const after = proposal({ item, occurrenceId: 'E1' });
    const context = contextFor([item], { persistedItemIds: ['i-abc'] });

    expect(
      isNoToIdPromotion(
        {
          token: before.source.itemToken,
          promotionKey: proposalPromotionKey(after),
          status: 'pending',
        },
        after,
        context
      )
    ).toEqual({ promoted: true, reason: '' });

    const parent = historyRow('E1', 'failed', after, {
      sourceItemToken: before.source.itemToken,
    });
    expect(validateProposalOccurrence(after, [parent], context)).toEqual({ ok: true });
  });

  it('refuses an occurrence that is not in history or not supplied to validation', () => {
    const unknown = proposal({ occurrenceId: 'E404' });
    expect(validateProposalOccurrence(unknown, [], context).ok).toBe(false);
    expect(codeOf(validateMeetingProposal(unknown, context))).toBe('occurrence_invalid');

    const parent = historyRow('E1', 'failed', incoming);
    const retry = proposal({ occurrenceId: 'E1' });
    expect(codeOf(validateMeetingProposal(retry, context))).toBe('occurrence_invalid');
    expect(
      codeOf(validateMeetingProposal(retry, { ...context, history: [parent] }))
    ).toBe('ok');
  });
});

// ── Production isolation ────────────────────────────────────────────────────

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (name === 'node_modules' || name === 'tests') continue;
      walkFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

describe('P-6 is wired only to the P-10 extraction service', () => {
  it('imports ONLY the existing pure hedging helper — no IPC, storage, executor or approval integration', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'projectIntelligence', 'b3Proposals.ts'),
      'utf8'
    );
    // The one permitted import is the app-level hedging rule (ADR-02 §4.5).
    // A second classifier is forbidden; so is any transport, store, approval or
    // executor integration.
    expect(source.match(/^\s*import\s.*$/gm) ?? []).toEqual([
      "import { containsHedging } from '../communications/findings';",
    ]);
    expect(source).not.toMatch(/tauriAdapter|tauriInvoke|\.invoke\(/);
    expect(source).not.toMatch(
      /\bfrom\s+['"][^'"]*(?:\/ipc|tauriAdapter|toolExecutor|toolSchemas|humanApproval|actionProposals|useLogStore)[^'"]*['"]/
    );
    expect(source).not.toMatch(/\b(localStorage|sessionStorage|window\.__TAURI__)\b/);
    expect(source).not.toMatch(/HEDGE_MARKERS|function\s+containsHedging/);
    expect(source).not.toMatch(
      /export\s+(async\s+)?function\s+\w*(apply|execute|approve|persist|store)\w*/i
    );
  });

  it('is imported only by its own barrel, the P-10 extraction service and the 1C review', () => {
    const root = join(process.cwd(), 'src', 'renderer');
    const importers = walkFiles(root)
      .filter((file) => !file.endsWith('b3Proposals.ts'))
      .filter((file) => /from\s+['"].*b3Proposals['"]/.test(readFileSync(file, 'utf8')))
      .map((file) => file.replace(/\\/g, '/'));
    expect(importers.sort()).toEqual(
      [
        join(root, 'lib', 'projectIntelligence', 'index.ts'),
        join(root, 'lib', 'meetingMinutesTaskExtraction.ts'),
        // ONE ATLAS Increment 1C — the project REVIEW reuses the canonical
        // meeting-item identity and normaliser (`normaliseItemText`,
        // `resolveMeetingItemIdentities`) instead of re-deriving them. It is a
        // read-only consumer: it imports no tool, executor, IPC or provider
        // surface from P-6, and it creates no proposal.
        join(root, 'lib', 'projectIntelligence', 'review.ts'),
      ]
        .map((file) => file.replace(/\\/g, '/'))
        .sort(),
    );
  });

  it('is not reachable from the tool executor or the tool catalogue', () => {
    const executor = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'toolExecutor.ts'),
      'utf8'
    );
    const schemas = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'toolSchemas.ts'),
      'utf8'
    );
    expect(executor).not.toContain('b3Proposals');
    expect(executor).not.toContain('dedupeMeetingProposals');
    expect(executor).not.toContain('validateMeetingProposal');
    expect(schemas).not.toContain('meeting_proposal');
  });
});
