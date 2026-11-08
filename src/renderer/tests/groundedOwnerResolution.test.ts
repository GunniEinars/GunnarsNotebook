/**
 * Grounded task-owner provenance (2026-11-07, Stage B).
 *
 * The task register stores ONE free-text `assignee`. The app may state exactly
 * one thing about ownership with certainty: the USER named this person in their
 * own turn. Everything else is a model SUGGESTION the user confirms by
 * approving the reviewed plan. Contact membership is reported as a fact and is
 * NEVER promoted to an assignment — being in the address book does not make a
 * person responsible for a task.
 */
import { describe, it, expect } from 'vitest';
import {
  assessProposedOwner,
  contactFactsFromRows,
  detectOwnerRequirement,
} from '../lib/atlasRuntime/ownerProvenance';
import { readOwnerAssignments } from '../lib/atlasRuntime/taskRequestedFields';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

const CONTACTS = contactFactsFromRows([
  { id: 'c-anna', name: 'Anna Jónsdóttir', email: 'anna@verkis.is', isInternal: true, projects: JSON.stringify([P1]) },
  { id: 'c-jon', name: 'Jón Jónsson', email: 'jon@verkis.is', isInternal: true, projects: [P1, P2] },
  { id: 'c-elin', name: 'Elín Þórsdóttir', email: 'elin@client.is', isInternal: false, projects: JSON.stringify([P2]) },
]);

describe('contact facts and owner requirements', () => {
  it('reads the project links from either a JSON string or an array', () => {
    expect(CONTACTS.find((c) => c.id === 'c-anna')?.projectIds).toEqual([P1]);
    expect(CONTACTS.find((c) => c.id === 'c-jon')?.projectIds).toEqual([P1, P2]);
  });

  it('ignores a nameless row instead of inventing a person', () => {
    expect(contactFactsFromRows([{ id: 'x', name: '   ' }])).toEqual([]);
  });

  it('recognises a plural/every-task owner demand in both languages', () => {
    for (const message of [
      'Prepare a plan with owners for each task.',
      'Assign an owner to every task.',
      'Gerðu verkefnaáætlun með ábyrgðarmönnum.',
      'Ábyrgðarmaður á hverjum verkþætti þarf að koma fram.',
      'Tilgreina ábyrgðarmann fyrir hvert verk.',
    ]) {
      expect(`${message}:${detectOwnerRequirement(message)}`).toBe(`${message}:true`);
    }
  });

  it('does not treat an ordinary plan or one named person as a plural demand', () => {
    for (const message of [
      'Prepare a task plan from the documents.',
      'Búðu til verkefnaáætlun úr skjölunum.',
      'Búðu til verkþátt með ábyrgð Anna Jónsdóttir.',
    ]) {
      expect(`${message}:${detectOwnerRequirement(message)}`).toBe(`${message}:false`);
    }
  });
});

describe('assessProposedOwner — explicit, suggested, unassigned', () => {
  it('EXPLICIT only when the user themselves named the person', () => {
    const result = assessProposedOwner({
      assignee: 'Anna Jónsdóttir',
      userMessage: 'Búðu til verkþátt fyrir steypu með ábyrgð Anna Jónsdóttir.',
      contacts: CONTACTS,
      projectId: P1,
      taskTitle: 'Steypa',
      planItemCount: 1,
    });
    expect(result.provenance).toBe('explicit');
    expect(result.note).toBe('from your request');
  });

  it('matches a first name the user wrote to the full contact name', () => {
    const result = assessProposedOwner({
      assignee: 'Anna Jónsdóttir',
      userMessage: 'Setja ábyrgð: Anna, steypuvinna.',
      contacts: CONTACTS,
      projectId: P1,
      taskTitle: 'Steypuvinna',
      planItemCount: 1,
    });
    expect(result.provenance).toBe('explicit');
  });

  it('supports SEVERAL independently labelled owners in one request', () => {
    const message =
      '1) Steypa – ábyrgð Anna Jónsdóttir; 2) Málun – ábyrgð Jón Jónsson.';
    expect(readOwnerAssignments(message).map((entry) => entry.names)).toEqual([
      ['Anna Jónsdóttir'],
      ['Jón Jónsson'],
    ]);
    const anna = assessProposedOwner({
      assignee: 'Anna Jónsdóttir',
      userMessage: message,
      contacts: CONTACTS,
      projectId: P1,
      taskTitle: 'Steypa',
      planItemCount: 2,
    });
    const jon = assessProposedOwner({
      assignee: 'Jón Jónsson',
      userMessage: message,
      contacts: CONTACTS,
      projectId: P1,
      taskTitle: 'Málun',
      planItemCount: 2,
    });
    expect(anna.provenance).toBe('explicit');
    expect(jon.provenance).toBe('explicit');
  });

  it('a name named for ANOTHER task is not explicit for this one', () => {
    const message =
      '1) Steypa – ábyrgð Anna Jónsdóttir; 2) Málun – ábyrgð Jón Jónsson.';
    const wrongTask = assessProposedOwner({
      assignee: 'Jón Jónsson',
      userMessage: message,
      contacts: CONTACTS,
      projectId: P1,
      taskTitle: 'Steypa',
      planItemCount: 2,
    });
    expect(wrongTask.provenance).toBe('suggested');
    expect(wrongTask.note).toMatch(/not clearly attached to this task/i);
  });

  it('a name in an instruction that does not name the task is only a suggestion', () => {
    const result = assessProposedOwner({
      assignee: 'Anna Jónsdóttir',
      userMessage: 'Prepare a plan from the documents. Ábyrgð: Anna Jónsdóttir.',
      contacts: CONTACTS,
      projectId: P1,
      taskTitle: 'Confirm groundwater control before piling',
      planItemCount: 3,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.note).toMatch(/not clearly attached/i);
  });

  it('a proposed unique project contact is a SUGGESTION with its facts, never an assignment', () => {
    const result = assessProposedOwner({
      assignee: 'Jón Jónsson',
      userMessage: 'Prepare a task plan from the documents.',
      contacts: CONTACTS,
      projectId: P1,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.knownContact).toBe(true);
    expect(result.inProject).toBe(true);
    expect(result.note).toContain('suggested');
  });

  it('a contact linked only to ANOTHER project is surfaced as such', () => {
    const result = assessProposedOwner({
      assignee: 'Elín Þórsdóttir',
      userMessage: 'Prepare a task plan from the documents.',
      contacts: CONTACTS,
      projectId: P1,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.knownContact).toBe(true);
    expect(result.inProject).toBe(false);
    expect(result.note).toMatch(/not linked to this project/i);
  });

  it('an unknown name is still a suggestion, flagged as not a known contact', () => {
    const result = assessProposedOwner({
      assignee: 'Hekla Birna',
      userMessage: 'Prepare a task plan from the documents.',
      contacts: CONTACTS,
      projectId: P1,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.knownContact).toBe(false);
    expect(result.note).toMatch(/not a known contact/i);
  });

  it('uses the ENFORCED ambiguity decision, never a second rule', () => {
    const result = assessProposedOwner({
      assignee: 'Jón Jónsson',
      userMessage: 'Prepare a task plan from the documents.',
      contacts: CONTACTS,
      projectId: P1,
      ownerIsAmbiguous: true,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.ambiguous).toBe(true);
    expect(result.note).toMatch(/more than one contact/i);
  });

  it('duplicate contact RECORDS for one name are a display fact, not a false refusal', () => {
    const duplicated = contactFactsFromRows([
      { id: 'a1', name: 'Jón Jónsson', email: 'jon1@x.is', projects: [P1] },
      { id: 'a2', name: 'Jón Jónsson', email: 'jon2@x.is', projects: [P1] },
    ]);
    const result = assessProposedOwner({
      assignee: 'Jón Jónsson',
      userMessage: 'Prepare a task plan from the documents.',
      contacts: duplicated,
      projectId: P1,
      // The enforced rule dedupes identical names: this is NOT ambiguous for
      // the free-text assignee, which is the name itself.
      ownerIsAmbiguous: false,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.knownContact).toBe(true);
    expect(result.note).toMatch(/more than one record/i);
    expect(result.note).not.toMatch(/not a known contact/i);
  });

  it('a person the user named, but the model replaced, is a conflict', () => {
    const result = assessProposedOwner({
      assignee: 'Jón Jónsson',
      userMessage: 'Búðu til verkþátt með ábyrgð Anna Jónsdóttir.',
      contacts: CONTACTS,
      projectId: P1,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.conflict).toBe(true);
    expect(result.note).toContain('Anna Jónsdóttir');
  });

  it('an ambiguous USER request does not become an explicit assignment', () => {
    const result = assessProposedOwner({
      assignee: 'Anna Jónsdóttir',
      userMessage: 'Búðu til verkþátt með ábyrgð Anna Jónsdóttir eða Jón Jónsson.',
      contacts: CONTACTS,
      projectId: P1,
      taskTitle: 'Steypa',
      planItemCount: 1,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.note).toMatch(/more than one person/i);
  });

  it('no owner is UNASSIGNED — never filled from the contact list', () => {
    const result = assessProposedOwner({
      assignee: '   ',
      userMessage: 'Prepare a task plan from the documents.',
      contacts: CONTACTS,
      projectId: P1,
    });
    expect(result.provenance).toBe('unassigned');
    expect(result.note).toBe('not specified');
  });

  it('a failed contact read is reported as unavailable, not as "no contacts"', () => {
    const result = assessProposedOwner({
      assignee: 'Anna Jónsdóttir',
      userMessage: 'Prepare a task plan.',
      contacts: [],
      contactsKnown: false,
      projectId: P1,
    });
    expect(result.provenance).toBe('suggested');
    expect(result.note).toMatch(/could not be read/i);
    expect(result.note).not.toMatch(/not a known contact/i);
  });
});
