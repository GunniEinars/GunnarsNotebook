/**
 * The Atlas context engine — bounded memory in the prompt's volatile tail.
 *
 * What matters here:
 *
 *   • people are merged from CANONICAL contacts and OBSERVED senders, without
 *     duplicating either store, and a canonical contact wins a collision;
 *   • the block is BOUNDED, and degrades to '' rather than throwing;
 *   • one project's people never appear in another project's block.
 */

import { describe, it, expect } from 'vitest';
import {
  mergeProjectPeople,
  summarizeAssistantContext,
  CONTEXT_BUDGET_CLOUD,
  CONTEXT_BUDGET_LOCAL,
} from '../lib/assistant/contextEngine';
import type { AssistantOpenLoop } from '../lib/bindings';

const contact = (over: Record<string, unknown>) => ({
  id: 'c-1',
  name: 'Harpa Steinunn Steingrímsdóttir',
  email: 'harpa@verkis.is',
  company: 'Verkís',
  isInternal: true,
  projects: JSON.stringify(['p-mhus']),
  ...over,
});

describe('people on a project', () => {
  it('takes canonical contacts linked to the project, then observed senders', () => {
    const people = mergeProjectPeople(
      [contact({})],
      [{ name: 'Heimir Freyr Hauksson', email: 'heimir@arkis.is', count: 4 }],
      'p-mhus',
    );
    expect(people.map((p) => p.name)).toEqual(['Harpa Steinunn Steingrímsdóttir', 'Heimir Freyr Hauksson']);
    expect(people[0].source).toBe('contact');
    expect(people[1].source).toBe('observed');
    expect(people[1].count).toBe(4);
  });

  it('never shows another project\'s contacts — or their observed senders', () => {
    const people = mergeProjectPeople(
      [contact({}), contact({ id: 'c-2', name: 'Ólafur', email: 'olafur@olgerdin.is', projects: JSON.stringify(['p-other']) })],
      [{ name: 'Ólafur', email: 'olafur@olgerdin.is', count: 9, projectIds: ['p-other'] }],
      'p-mhus',
    );
    expect(people.map((p) => p.name)).toEqual(['Harpa Steinunn Steingrímsdóttir']);
  });

  it('deduplicates by address — the canonical contact wins', () => {
    const people = mergeProjectPeople(
      [contact({})],
      [{ name: 'Harpa S.', email: 'harpa@verkis.is', count: 7 }],
      'p-mhus',
    );
    expect(people).toHaveLength(1);
    expect(people[0].source).toBe('contact');
  });

  it('a contact with malformed projects JSON is skipped, never crashes', () => {
    expect(mergeProjectPeople([contact({ projects: 'not json' })], [], 'p-mhus')).toEqual([]);
  });
});

describe('the assembled block', () => {
  const loop = {
    id: 'loop-1',
    projectId: 'p-mhus',
    kind: 'decision_needed',
    state: 'open',
    summary: 'Confirm basement compartmentation',
    ownerName: 'Gunnar',
    dueAt: new Date(2026, 4, 22).getTime(),
    sourceQuote: 'please confirm before Friday',
    canonicalEntityType: '',
    canonicalEntityId: '',
  } as unknown as AssistantOpenLoop;

  it('carries ids, labels, people, aliases and open loops — and no message bodies', () => {
    const text = summarizeAssistantContext({
      focus: {
        conversationId: 'conv-1',
        updatedAt: Date.now(),
        personName: 'Harpa Steinunn Steingrímsdóttir',
        communicationId: 'comm-1',
        entities: [],
        source: 'search',
      },
      project: {
        id: 'p-mhus',
        name: 'Menningarhús í Skagafirði',
        projectNr: '25150001',
        status: 'active',
        lifecycle: 'active',
      },
      aliases: [
        { id: 'a-1', projectId: 'p-mhus', alias: 'm-húsið', aliasKey: 'mhús', source: 'user', evidence: '', sourceCommunicationId: null, createdAt: 1, updatedAt: 1 },
      ] as any,
      people: [{ name: 'Harpa Steinunn Steingrímsdóttir', email: 'harpa@verkis.is', source: 'contact', isInternal: true }],
      loops: [loop],
      episodes: [{ id: 'comm-1', timestamp: MAY_REF, sender: 'Harpa Steinunn Steingrímsdóttir', subject: 'RE: M-hús, brunahólfun í kjallara' }],
      manageable: true,
    });
    expect(text).toContain('## Assistant context');
    expect(text).toContain('Menningarhús í Skagafirði');
    expect(text).toContain('25150001');
    expect(text).toContain('m-húsið');
    expect(text).toContain('Harpa Steinunn Steingrímsdóttir');
    expect(text).toContain('[decision_needed]');
    expect(text).toContain('[id:comm-1]');
    expect(text).toContain('please confirm before Friday');
    // The message BODY is never copied in — a subject pointer only.
    expect(text).not.toContain('Við skoðuðum');
  });

  it('says when the project is NOT manageable, so the model does not propose', () => {
    const text = summarizeAssistantContext({
      focus: null,
      project: { id: 'p', name: 'Frosið', projectNr: '', status: 'active', lifecycle: 'frozen' },
      aliases: [],
      people: [],
      loops: [],
      episodes: [],
      manageable: false,
    });
    expect(text).toContain('NOT manageable');
    expect(text).toContain('read only');
  });

  it('empty inputs render NOTHING rather than an empty section', () => {
    expect(
      summarizeAssistantContext({
        focus: null,
        project: null,
        aliases: [],
        people: [],
        loops: [],
        episodes: [],
        manageable: true,
      }),
    ).toBe('');
  });

  it('the budgets are the two real prompt classes, local smaller than cloud', () => {
    expect(CONTEXT_BUDGET_LOCAL).toBeLessThan(CONTEXT_BUDGET_CLOUD);
  });
});

const MAY_REF = new Date(2026, 4, 20, 15, 35).getTime();
