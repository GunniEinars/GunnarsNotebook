/**
 * P2-2A/2B — a model may not invent a canonical date.
 *
 * Confirmed live: a coordination gate created with name/order/status and NO date
 * stored a date the model supplied. These cases pin the deterministic
 * user-supplied-date classifier and the keep/drop decision built on it.
 */

import { describe, it, expect } from 'vitest';
import {
  userSuppliedDate,
  provenanceForDateArgument,
  shouldPersistModelDate,
  classifyMutationField,
} from '../lib/atlasRuntime/mutationProvenance';

describe('userSuppliedDate — the user DID name a date', () => {
  const yes = [
    'Stofnaðu hlið 12. október',
    'búðu til verkþátt sem klárast 2026-10-12',
    'skilaðu þessu 3.11.2026',
    'fundur næsta mánudag',
    'kláraðu eftir viku',
    'tímamót á morgun',
    'settu frest til október 12',
    'deadline is 15 November',
    'schedule it for Friday',
    'in 3 days',
    'next week please',
  ];
  it.each(yes)('detects a date in: %s', (msg) => {
    expect(userSuppliedDate(msg)).toBe(true);
  });
});

describe('userSuppliedDate — the user did NOT name a date', () => {
  const no = [
    'stofnaðu hlið',
    'status framundan',
    'order 99',
    'búðu til verkþátt fyrir þakviðgerð',
    'lokaðu RFI-004',
    'CO-007 er í vinnslu',
    'V02 - Ákveða hvað verður um hlutinn',
    'merktu þetta sem lokið',
    'númer 4',
    'create a task for the foundation',
  ];
  it.each(no)('finds no date in: %s', (msg) => {
    expect(userSuppliedDate(msg)).toBe(false);
  });
});

describe('provenanceForDateArgument', () => {
  it('a model date with no date in the message is MODEL_INFERRED', () => {
    expect(provenanceForDateArgument('stofnaðu hlið', 1791224494429)).toBe('MODEL_INFERRED');
  });
  it('a model date the user supported is USER_EXPLICIT', () => {
    expect(provenanceForDateArgument('stofnaðu hlið 12. október', '2026-10-12')).toBe('USER_EXPLICIT');
  });
  it('no model value is APPLICATION_DEFAULT', () => {
    expect(provenanceForDateArgument('stofnaðu hlið', undefined)).toBe('APPLICATION_DEFAULT');
    expect(provenanceForDateArgument('stofnaðu hlið', '')).toBe('APPLICATION_DEFAULT');
  });
  it('a date with NO user message (loop/watcher/Telegram) is derived, never inferred', () => {
    expect(provenanceForDateArgument(undefined, 1791224494429)).toBe('DERIVED_FROM_CANONICAL_STATE');
    expect(provenanceForDateArgument('', 1791224494429)).toBe('DERIVED_FROM_CANONICAL_STATE');
  });
});

describe('shouldPersistModelDate', () => {
  it('drops an invented date', () => {
    expect(shouldPersistModelDate('stofnaðu hlið', 1791224494429)).toBe(false);
  });
  it('keeps a user-supported date', () => {
    expect(shouldPersistModelDate('stofnaðu hlið 12. október', '2026-10-12')).toBe(true);
  });
  it('keeps an invented date only when the register owns a default', () => {
    expect(shouldPersistModelDate('stofnaðu hlið', 1791224494429, true)).toBe(true);
  });
  it('with no model value, the caller default logic applies', () => {
    expect(shouldPersistModelDate('stofnaðu hlið', undefined)).toBe(true);
  });
  it('an off-chat date (no user message) is kept — the loop/watcher derives it', () => {
    expect(shouldPersistModelDate(undefined, 1791224494429)).toBe(true);
  });
});

describe('status field provenance — the Icelandic imperative the user actually types', () => {
  it('"Lokaðu verkþættinum" authorises a done status', () => {
    // The live defect: `lokaðu` was listed for `closed` but not for `done`, so a
    // user asking to close a task had the model's `done` dropped as invented.
    expect(classifyMutationField({ message: "Lokaðu verkþættinum 'Steypa vegg'", value: 'done', kind: 'status' })).toBe('USER_EXPLICIT');
    expect(classifyMutationField({ message: "Kláraðu verkþáttinn", value: 'completed', kind: 'status' })).toBe('USER_EXPLICIT');
  });

  it('"Settu X í vinnslu" authorises in_progress', () => {
    expect(classifyMutationField({ message: "Settu 'Forgangsprof' í vinnslu", value: 'in_progress', kind: 'status' })).toBe('USER_EXPLICIT');
  });

  it('a status the user never named is still MODEL_INFERRED (dropped)', () => {
    expect(classifyMutationField({ message: "Lokaðu verkþættinum 'Steypa vegg'", value: 'blocked', kind: 'status' })).toBe('MODEL_INFERRED');
  });
});

