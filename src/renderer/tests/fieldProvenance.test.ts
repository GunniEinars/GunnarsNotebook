/**
 * P2-2A/2B generalized — a model may not invent a canonical NON-date field.
 *
 * The date half is covered by `mutationProvenance.test.ts`. This file pins the
 * generic classifier for owner/assignee (person), status, priority, money and
 * quantity, and the CRITICAL property that a supplied value is decided from the
 * USER'S OWN WORDS, never from a model claim.
 */

import { describe, it, expect } from 'vitest';
import {
  classifyMutationField,
  shouldPersistMutationField,
  userNamedPerson,
  userSuppliedAmount,
  synonymsForStatus,
  synonymsForPriority,
} from '../lib/atlasRuntime/mutationProvenance';

describe('userNamedPerson — the user typed the name', () => {
  it('finds a full name', () => {
    expect(userNamedPerson('settu Jón Jónsson á þetta', 'Jón Jónsson')).toBe(true);
  });
  it('finds a distinctive surname', () => {
    expect(userNamedPerson('láttu Jónsson sjá um þetta', 'Jón Jónsson')).toBe(true);
  });
  it('does not match an unrelated message', () => {
    expect(userNamedPerson('búðu til verkþátt fyrir þakið', 'Jón Jónsson')).toBe(false);
  });
  it('does not match a name buried inside another word', () => {
    expect(userNamedPerson('þetta er ójónlegt', 'Jón')).toBe(false);
  });
  it('matches accented Icelandic names whole-word', () => {
    expect(userNamedPerson('Guðrún á þetta', 'Guðrún')).toBe(true);
  });
});

describe('userSuppliedAmount — the user typed the number', () => {
  it('matches a grouped amount', () => {
    expect(userSuppliedAmount('kostnaður 1.500.000 kr', '1500000')).toBe(true);
  });
  it('matches a plain amount', () => {
    expect(userSuppliedAmount('kostar 250000', 250000)).toBe(true);
  });
  it('does not match an unrelated number', () => {
    expect(userSuppliedAmount('verkþáttur 4', '1500000')).toBe(false);
  });
});

describe('classifyMutationField', () => {
  it('a person the user named is USER_EXPLICIT', () => {
    expect(
      classifyMutationField({ kind: 'person', message: 'settu Jón á þetta', value: 'Jón' })
    ).toBe('USER_EXPLICIT');
  });
  it('a person the model invented is MODEL_INFERRED', () => {
    expect(
      classifyMutationField({ kind: 'person', message: 'uppfærðu verkþáttinn', value: 'Jón' })
    ).toBe('MODEL_INFERRED');
  });
  it('a status the user named by synonym is USER_EXPLICIT', () => {
    expect(
      classifyMutationField({ kind: 'status', message: 'merktu þetta sem lokið', value: 'done' })
    ).toBe('USER_EXPLICIT');
  });
  it('an invented status is MODEL_INFERRED', () => {
    expect(
      classifyMutationField({ kind: 'status', message: 'uppfærðu verkþáttinn', value: 'done' })
    ).toBe('MODEL_INFERRED');
  });
  it('the register default status is APPLICATION_DEFAULT on create only', () => {
    expect(
      classifyMutationField({
        kind: 'status',
        message: 'búðu til verkþátt',
        value: 'todo',
        applicationDefaults: ['todo'],
      })
    ).toBe('APPLICATION_DEFAULT');
    // On update the caller omits applicationDefaults — a default value is still
    // a change the user did not ask for.
    expect(
      classifyMutationField({ kind: 'status', message: 'uppfærðu verkþáttinn', value: 'todo' })
    ).toBe('MODEL_INFERRED');
  });
  it('a priority the user named is USER_EXPLICIT', () => {
    expect(
      classifyMutationField({ kind: 'priority', message: 'settu forgang háan', value: 'high' })
    ).toBe('USER_EXPLICIT');
  });
  it('an invented priority is MODEL_INFERRED', () => {
    expect(
      classifyMutationField({ kind: 'priority', message: 'uppfærðu lýsinguna', value: 'high' })
    ).toBe('MODEL_INFERRED');
  });
  it('a date the user named is USER_EXPLICIT', () => {
    expect(
      classifyMutationField({ kind: 'date', message: 'kláraðu á mánudag', value: '2026-10-12' })
    ).toBe('USER_EXPLICIT');
  });
  it('an off-chat write (no user message) is DERIVED_FROM_CANONICAL_STATE', () => {
    expect(
      classifyMutationField({ kind: 'status', message: undefined, value: 'done' })
    ).toBe('DERIVED_FROM_CANONICAL_STATE');
  });
  it('an absent value is APPLICATION_DEFAULT', () => {
    expect(classifyMutationField({ kind: 'status', message: 'x', value: undefined })).toBe(
      'APPLICATION_DEFAULT'
    );
  });
  it('prose (description) is never suppressed', () => {
    expect(
      classifyMutationField({
        kind: 'text',
        message: 'skrifaðu lýsingu á áhættunni',
        value: 'Mikil hætta á seinkun.',
      })
    ).toBe('USER_EXPLICIT');
  });
});

describe('shouldPersistMutationField', () => {
  it('drops a model-inferred owner', () => {
    expect(
      shouldPersistMutationField({ kind: 'person', message: 'uppfærðu verkþáttinn', value: 'Jón' })
    ).toBe(false);
  });
  it('keeps a user-named owner', () => {
    expect(
      shouldPersistMutationField({ kind: 'person', message: 'settu Jón á þetta', value: 'Jón' })
    ).toBe(true);
  });
  it('keeps an off-chat value — the loop/watcher derives it', () => {
    expect(
      shouldPersistMutationField({ kind: 'status', message: undefined, value: 'done' })
    ).toBe(true);
  });
});

describe('synonym tables are conservative and bilingual', () => {
  it('knows done/closed and their Icelandic forms', () => {
    expect(synonymsForStatus('done')).toContain('lokið');
    expect(synonymsForStatus('closed')).toContain('lokað');
  });
  it('knows high/urgent', () => {
    expect(synonymsForPriority('high')).toContain('há');
    expect(synonymsForPriority('urgent')).toContain('brýnt');
  });
});
