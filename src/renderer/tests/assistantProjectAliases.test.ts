/**
 * Project aliases — the shorthand people actually type, pointing AT canonical
 * projects.
 *
 * The key rule under test is the one the live case turns on: "m-húsið",
 * "M-hús" and "m hús" are ONE alias, because separators, case and the Icelandic
 * definite article carry no meaning for a shorthand. And the rule that keeps the
 * store honest: an observed alias may never move an existing mapping — only a
 * user confirmation may, which is enforced in Rust and mirrored in
 * `shouldLearnObservedAlias`'s strictness here.
 */

import { describe, it, expect } from 'vitest';
import {
  aliasKeyFor,
  aliasesMentionedIn,
  shouldLearnObservedAlias,
  MIN_ALIAS_CHARS,
} from '../lib/assistant/projectAliases';
import type { AssistantAlias } from '../lib/bindings';

const alias = (over: Partial<AssistantAlias>): AssistantAlias =>
  ({
    id: 'a-1',
    projectId: 'p-mhus',
    alias: 'm-húsið',
    aliasKey: 'mhús',
    source: 'user',
    evidence: '',
    sourceCommunicationId: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }) as unknown as AssistantAlias;

describe('one key for one shorthand', () => {
  it('separators, case and the definite article carry no meaning', () => {
    const key = aliasKeyFor('m-húsið');
    expect(key).toBe(aliasKeyFor('M-Hús'));
    expect(key).toBe(aliasKeyFor('m hús'));
    expect(key).toBe(aliasKeyFor('M-húsið'));
    expect(key).toBe('mhús');
  });

  it('accents DO carry meaning — "mhus" is a different key', () => {
    expect(aliasKeyFor('mhus')).not.toBe(aliasKeyFor('m-hús'));
  });

  it('too short to be an alias', () => {
    expect(aliasKeyFor('m').length).toBeLessThan(MIN_ALIAS_CHARS);
  });
});

describe('finding an alias in a sentence', () => {
  it('finds a long key inside the user\'s phrasing', () => {
    const rows = [alias({})];
    expect(aliasesMentionedIn('Hekla sendi mér email varðandi m-húsið og brunahólfun', rows)).toHaveLength(1);
    expect(aliasesMentionedIn('Lokaðu RFI á M-Hús', rows)).toHaveLength(1);
  });

  it('a two-character key must BE the whole text, never a substring', () => {
    const rows = [alias({ alias: 'G9', aliasKey: 'g9' })];
    expect(aliasesMentionedIn('G9', rows)).toHaveLength(1);
    // "G9" inside "Hönnunarfundur G9 2026" is not matched by substring — too
    // short to be certain, and a wrong alias is worse than none.
    expect(aliasesMentionedIn('þetta er um g9 fundinn okkar', rows)).toHaveLength(0);
  });
});

describe('learning an OBSERVED alias requires association-grade evidence', () => {
  it('learns when every message independently places the token on one project', () => {
    const d = shouldLearnObservedAlias({
      token: 'G9',
      placements: [
        { projectId: 'p-mhus', communicationId: 'c1' },
        { projectId: 'p-mhus', communicationId: 'c2' },
      ],
    });
    expect(d).toEqual({ projectId: 'p-mhus' });
  });

  it('refuses a single message — one sighting is not a stable reference', () => {
    expect(
      shouldLearnObservedAlias({
        token: 'G9',
        placements: [{ projectId: 'p-mhus', communicationId: 'c1' }],
      }),
    ).toBeNull();
  });

  it('refuses when ANY message cannot be placed — ambiguity is not evidence', () => {
    expect(
      shouldLearnObservedAlias({
        token: 'G9',
        placements: [
          { projectId: 'p-mhus', communicationId: 'c1' },
          { projectId: null, communicationId: 'c2' },
        ],
      }),
    ).toBeNull();
  });

  it('refuses when the token spans two projects', () => {
    expect(
      shouldLearnObservedAlias({
        token: 'G9',
        placements: [
          { projectId: 'p-mhus', communicationId: 'c1' },
          { projectId: 'p-other', communicationId: 'c2' },
        ],
      }),
    ).toBeNull();
  });

  it('refuses a token too short to be meaningful', () => {
    expect(
      shouldLearnObservedAlias({
        token: 'm',
        placements: [
          { projectId: 'p-mhus', communicationId: 'c1' },
          { projectId: 'p-mhus', communicationId: 'c2' },
        ],
      }),
    ).toBeNull();
  });
});

describe('an alias is mentioned only as WHOLE WORDS (3.67.1)', () => {
  it('every way a PM writes the shorthand still counts', async () => {
    const { textMentionsAliasKey, aliasKeyFor } = await import('../lib/assistant/projectAliases');
    const key = aliasKeyFor('m-húsið');
    for (const text of ['RE: M-hús, loftræsing', 'um m hús í gær', 'Mhús fundur', 'varðandi m-húsið og lagnir']) {
      expect(textMentionsAliasKey(text, key), text).toBe(true);
    }
  });

  it('words that merely RUN TOGETHER are not a mention', async () => {
    const { textMentionsAliasKey, aliasKeyFor, aliasesMentionedIn } = await import('../lib/assistant/projectAliases');
    const key = aliasKeyFor('m-húsið');
    // "fram húsinu" squashed to "framhus", which CONTAINS "mhus" — the old rule
    // counted it as naming the project.
    expect(textMentionsAliasKey('Við fluttum búnaðinn fram húsinu í gær', key)).toBe(false);
    expect(textMentionsAliasKey('grunnskólinn', aliasKeyFor('skóli'))).toBe(false);
    const row = { id: 'a1', projectId: 'p1', alias: 'm-húsið', aliasKey: key, source: 'observed' } as any;
    expect(aliasesMentionedIn('Við fluttum búnaðinn fram húsinu í gær', [row])).toEqual([]);
    expect(aliasesMentionedIn('RE: M-hús, loftræsing', [row])).toHaveLength(1);
  });
});
