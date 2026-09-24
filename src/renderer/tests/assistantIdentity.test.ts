/**
 * Person identity resolution — WHO is this?
 *
 * The live failure that motivated the release: "Harpa Steinunn sendi mér email"
 * and nothing in the app knew who the mailbox's sender was. These tests pin the
 * resolution rules and, just as important, the two things it must NEVER do:
 * invent an address, or pick one of two plausible people.
 *
 * The fixtures are SYNTHETIC — a fictional patronymic and address. The live
 * mailbox's actual identity is deliberately not in this repository.
 */

import { describe, it, expect } from 'vitest';
import {
  resolvePersonIdentity,
  foldDefinite,
  personSearchKeys,
  emailInQuery,
  nameTokens,
} from '../lib/assistant/identity';

const CONTACTS = [
  {
    id: 'c-1',
    name: 'Harpa Steinunn Jónsdóttir',
    email: 'harpa@verkis.is',
    company: 'Verkís',
    isInternal: true,
    projectIds: ['p-mhus'],
  },
  {
    id: 'c-2',
    name: 'Birgir Teitsson',
    email: 'birgir@arkis.is',
    company: 'Arkís',
    isInternal: false,
    projectIds: ['p-mhus'],
  },
  { id: 'c-3', name: 'Harpa Sjöfn Jónsdóttir', email: 'hsj@annad.is', isInternal: false, projectIds: [] },
];

const OBSERVED = [
  { name: 'Harpa Steinunn Jónsdóttir', email: 'harpa@verkis.is', projectIds: ['p-mhus'], count: 3 },
  { name: 'Jón Einarsson', email: 'jon@verkis.is', projectIds: ['p-olgerdin'], count: 12 },
];

describe('the fold that makes Icelandic definite forms comparable', () => {
  it('folds the article but never an accent', () => {
    expect(foldDefinite('húsið')).toBe('hús');
    expect(foldDefinite('Húsið')).toBe('hús');
    expect(foldDefinite('fundurinn')).toBe('fundur');
    // Accents carry meaning and are preserved.
    expect(foldDefinite('hús')).toBe('hús');
    expect(foldDefinite('mhus')).toBe('mhus');
    // Too short to cut safely — "við" must not become "vi".
    expect(foldDefinite('við')).toBe('við');
  });
});

describe('an exact email is the identity', () => {
  it('resolves to the canonical contact', () => {
    const r = resolvePersonIdentity('Harpa Steinunn <harpa@verkis.is>', CONTACTS, OBSERVED);
    expect(r.state).toBe('resolved');
    if (r.state !== 'resolved') return;
    expect(r.person.contactId).toBe('c-1');
    expect(r.person.source).toBe('contact');
    expect(r.person.projectIds).toEqual(['p-mhus']);
    expect(r.person.evidence).toContain('harpa@verkis.is');
  });

  it('finds an address inside a longer query', () => {
    expect(emailInQuery('frá harpa@verkis.is um m-húsið')).toBe('harpa@verkis.is');
  });

  it('an unknown address resolves NOTHING — it is a key, not an identity', () => {
    const r = resolvePersonIdentity('someone@nowhere.is', CONTACTS, OBSERVED);
    expect(r.state).toBe('unknown');
  });

  it('never invents an address for a name it only half-knows', () => {
    const r = resolvePersonIdentity('Harpa Steinunn', CONTACTS, OBSERVED);
    expect(r.state).toBe('resolved');
    if (r.state !== 'resolved') return;
    // Exactly the canonical address, never a synthesised "harpa@…".
    expect(r.person.email).toBe('harpa@verkis.is');
  });
});

describe('names, the conservative way', () => {
  it('resolves a two-token name against a three-token contact', () => {
    const contacts = [{ id: 'c-9', name: 'Harpa Steinunn Jónsdóttir', email: '', projectIds: [] }];
    const r = resolvePersonIdentity('Harpa Steinunn', contacts, []);
    expect(r.state).toBe('resolved');
    if (r.state !== 'resolved') return;
    expect(r.person.contactId).toBe('c-9');
  });

  it('is AMBIGUOUS with two Harpas — and says so instead of picking', () => {
    const r = resolvePersonIdentity('Harpa', CONTACTS, []);
    expect(r.state).toBe('ambiguous');
    if (r.state !== 'ambiguous') return;
    expect(r.candidates.length).toBeGreaterThanOrEqual(2);
    // Enough distinguishing detail to ask a useful question.
    expect(r.candidates.map((c) => c.name).join(' ')).toContain('Sjöfn');
  });

  it('falls back to an OBSERVED sender when no contact matches', () => {
    // The live case: Harpa had no contact row at all, but the mailbox knew her.
    const r = resolvePersonIdentity('Harpa Steinunn', [], OBSERVED);
    expect(r.state).toBe('resolved');
    if (r.state !== 'resolved') return;
    expect(r.person.source).toBe('observed');
    expect(r.person.email).toBe('harpa@verkis.is');
    expect(r.person.projectIds).toEqual(['p-mhus']);
  });

  it('unknown is a legitimate answer — Atlas may still search, it just must not claim a person', () => {
    const r = resolvePersonIdentity('Guðrún Óþekkt', CONTACTS, OBSERVED);
    expect(r.state).toBe('unknown');
    // The search keys are still the words the user wrote.
    expect(personSearchKeys('Guðrún Óþekkt', r)).toEqual(['Guðrún Óþekkt']);
  });

  it('an exact contact beats a containment twin', () => {
    const r = resolvePersonIdentity('Birgir Teitsson', CONTACTS, OBSERVED);
    expect(r.state).toBe('resolved');
    if (r.state !== 'resolved') return;
    expect(r.person.contactId).toBe('c-2');
  });

  it('tokenises punctuation away but keeps accents', () => {
    expect(nameTokens('Harpa Steinunn,')).toEqual(['harpa', 'steinunn']);
    expect(nameTokens('Jónsdóttir')).toEqual(['jónsdóttir']);
  });
});

describe('search keys', () => {
  it('returns the address first, then the name — most precise first', () => {
    const identity = resolvePersonIdentity('Harpa Steinunn', CONTACTS, OBSERVED);
    expect(personSearchKeys('Harpa Steinunn', identity)).toEqual(['harpa@verkis.is', 'Harpa Steinunn Jónsdóttir']);
  });
});
