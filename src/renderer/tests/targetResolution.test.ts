/**
 * Regression cover for the silent wrong-row write.
 *
 * Sixteen `update_task` calls, each naming a different task by title and none
 * carrying an id, all landed on the same row: the executor fell back to "the
 * most recently updated task", which after the first write was the row it had
 * just written. Fifteen tasks were never touched and every call reported
 * success. These tests pin the rule that replaced it — resolve positively or
 * refuse.
 */

import { describe, it, expect } from 'vitest';
import {
  resolveWriteTarget,
  pickUpdateReference,
  looksLikeUuid,
  __resetCandidateListing,
} from '../lib/targetResolution';

const task = (id: string, title: string, updatedAt = 0) => ({ id, title, updatedAt });
const titleOf = (t: { title: string }) => t.title;

const OLGERDIN = [
  task('11111111-1111-4111-8111-111111111111', 'Forhönnun og frumhönnun'),
  task('22222222-2222-4222-8222-222222222222', 'Vinnuteikningar og sérhönnun'),
  task('33333333-3333-4333-8333-333333333333', 'Útboð og samningagerð'),
  task('44444444-4444-4444-8444-444444444444', 'Gerð útboðsgagna', 999),
];

describe('resolveWriteTarget', () => {
  it('never falls back to the most recently updated row', () => {
    // 'Gerð útboðsgagna' has the newest updatedAt — the old code would have
    // picked it for every unresolvable reference.
    const result = resolveWriteTarget(OLGERDIN, 'Ekkert sem passar', titleOf, 'task');
    expect(result.kind).toBe('not-found');
    if (result.kind === 'not-found') {
      expect(result.message).toContain('Nothing was changed');
      expect(result.message).not.toContain('Gerð útboðsgagna (id: 4444');
    }
  });

  it('resolves each Ölgerðin title to its own row, not a shared one', () => {
    const ids = OLGERDIN.map((t) => {
      const r = resolveWriteTarget(OLGERDIN, t.title, titleOf, 'task');
      expect(r.kind, `${t.title} did not resolve`).toBe('resolved');
      return r.kind === 'resolved' ? r.entity.id : 'unresolved';
    });
    // The bug: one id, sixteen times.
    expect(new Set(ids).size).toBe(OLGERDIN.length);
    expect(ids).toEqual(OLGERDIN.map((t) => t.id));
  });

  it('matches an id exactly', () => {
    const r = resolveWriteTarget(OLGERDIN, OLGERDIN[1].id, titleOf, 'task');
    expect(r).toMatchObject({ kind: 'resolved', matchedOn: 'id' });
  });

  it('treats a supplied id that does not exist as an error, not a name search', () => {
    // Falling through to a name search here would let a stale id from an earlier
    // turn silently retarget a different row.
    const r = resolveWriteTarget(OLGERDIN, '99999999-9999-4999-8999-999999999999', titleOf, 'task');
    expect(r.kind).toBe('not-found');
    if (r.kind === 'not-found') expect(r.message).toContain('may have been deleted');
  });

  it('is insensitive to case and internal whitespace', () => {
    const r = resolveWriteTarget(OLGERDIN, '  forhönnun   OG frumhönnun ', titleOf, 'task');
    expect(r).toMatchObject({ kind: 'resolved', matchedOn: 'exact' });
  });

  it('accepts a single partial match', () => {
    const r = resolveWriteTarget(OLGERDIN, 'Vinnuteikningar', titleOf, 'task');
    expect(r).toMatchObject({ kind: 'resolved', matchedOn: 'partial' });
  });

  it('refuses an ambiguous partial match and names the candidates', () => {
    const dupes = [
      task('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Úttekt á lagnakerfum'),
      task('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Úttekt á rafkerfum'),
      task('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Úttekt á brunavörnum'),
    ];
    const r = resolveWriteTarget(dupes, 'Úttekt', titleOf, 'task');
    expect(r.kind).toBe('ambiguous');
    if (r.kind === 'ambiguous') {
      expect(r.candidates).toHaveLength(3);
      expect(r.message).toContain('aaaaaaaa');
      expect(r.message).toContain('bbbbbbbb');
    }
  });

  it('refuses when two rows share the same exact title', () => {
    const dupes = [
      task('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Ástandsmat'),
      task('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'Ástandsmat'),
    ];
    const r = resolveWriteTarget(dupes, 'Ástandsmat', titleOf, 'task');
    expect(r.kind).toBe('ambiguous');
  });

  it('asks for a reference rather than picking one when none is given', () => {
    const r = resolveWriteTarget(OLGERDIN, undefined, titleOf, 'task');
    expect(r.kind).toBe('not-found');
    if (r.kind === 'not-found') expect(r.message).toContain('which task to update');
  });

  it('reports an empty set plainly', () => {
    const r = resolveWriteTarget([], 'anything', titleOf, 'task');
    expect(r.kind).toBe('not-found');
  });

  it('prints the full list once per burst, not once per failed call', () => {
    // A model that guesses one id guesses six, in one parallel batch. Six
    // refusals used to render the same wall of ids six times over.
    __resetCandidateListing();
    const many = Array.from({ length: 12 }, (_, i) =>
      task(`${i}`.padStart(8, '0') + '-0000-4000-8000-000000000000', `Verk ${i}`)
    );

    const first = resolveWriteTarget(many, 'Ölgerðin-1', titleOf, 'task');
    const second = resolveWriteTarget(many, 'Ölgerðin-2', titleOf, 'task');
    if (first.kind === 'not-found' && second.kind === 'not-found') {
      expect(first.message).toContain('Verk 0');
      expect(second).not.toBe(first);
      expect(second.message).not.toContain('Verk 0');
      expect(second.message).toMatch(/same 12 candidates listed above/);
      // It still refuses, and still says so.
      expect(second.message).toContain('Nothing was changed.');
    }
  });

  it('truncates a long candidate list, and says how to get the rest', () => {
    __resetCandidateListing();
    const many = Array.from({ length: 30 }, (_, i) =>
      task(`${i}`.padStart(8, '0') + '-0000-4000-8000-000000000000', `Verk ${i}`)
    );
    const r = resolveWriteTarget(many, 'nothing matches', titleOf, 'task');
    // Cap is 25, not 8: a twelve-task re-baseline once saw eight ids and the
    // model INVENTED UUIDs for the rest, so a truncated list must never read as
    // the whole set.
    if (r.kind === 'not-found') {
      expect(r.message).toContain('and 5 more');
      expect(r.message).toContain('Do NOT guess an id');
    }
  });
});

describe('pickUpdateReference', () => {
  it('prefers an explicit id', () => {
    expect(
      pickUpdateReference({ id: 'abc', targetName: 'x', title: 'y' })
    ).toEqual({ reference: 'abc', usedTitleAsLookup: false });
  });

  it('uses targetName next, and does not treat it as a rename', () => {
    expect(pickUpdateReference({ targetName: 'Forhönnun', title: 'New name' })).toEqual({
      reference: 'Forhönnun',
      usedTitleAsLookup: false,
    });
  });

  it('falls back to title AND flags it as a lookup, not a rename', () => {
    // This is the flag that stops "update the task called X" from renaming a
    // guessed row to X.
    expect(pickUpdateReference({ title: 'Forhönnun og frumhönnun' })).toEqual({
      reference: 'Forhönnun og frumhönnun',
      usedTitleAsLookup: true,
    });
  });

  it('returns nothing when there is no usable reference', () => {
    expect(pickUpdateReference({ id: '   ', title: '' })).toEqual({ usedTitleAsLookup: false });
  });
});

describe('looksLikeUuid', () => {
  it('accepts a real uuid and rejects a title', () => {
    expect(looksLikeUuid('ee3a4702-8651-46f4-8dc2-ff186d07b3ca')).toBe(true);
    expect(looksLikeUuid('Forhönnun og frumhönnun')).toBe(false);
    // The old check was /^[a-f0-9-]{36}$/i, which accepts 36 hyphens.
    expect(looksLikeUuid('------------------------------------')).toBe(false);
  });
});
