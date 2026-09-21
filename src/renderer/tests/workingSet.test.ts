/**
 * Ids survive to the next turn, or Atlas invents them.
 *
 * Conversation history keeps only `user` and `assistant` prose — tool results
 * are never stored as messages. So this happened twice in live use:
 *
 *   Turn 1  "analyse the Ölgerðin tasks"  → list_tasks returns 65 rows with ids
 *   Turn 2  "yes, re-baseline them"        → model sees only its own prose,
 *                                            has no ids, and fabricates a scheme
 *                                            (`task_olgerdin_008`, `Ölgerðin-1`…)
 *
 * Every write refused correctly and nothing was corrupted, which is safe and
 * useless. The working set puts those ids in the live-context tail so the second
 * turn can actually address a row.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  recordListing,
  recordCreated,
  renderWorkingSet,
  clearWorkingSet,
  getWorkingSet,
  WORKING_SET_CAP,
} from '../lib/workingSet';

const OLGERDIN_TASKS = [
  { id: '2ed8db26-becc-498b-baca-0c38d7cf7884', label: 'Forhönnun og teikningar' },
  { id: '75ca78e4-208d-44ae-a4fa-0b29a32931ac', label: 'Útboð og samningagerð' },
  { id: 'c871a52b-f9bc-4763-9ecf-3b64776af6c5', label: 'Ástandsmat á botnplötu (BUR)' },
];

beforeEach(() => clearWorkingSet());

describe('recordListing', () => {
  it('keeps what a list_* call returned', () => {
    recordListing('task', OLGERDIN_TASKS);
    expect(getWorkingSet('task')).toHaveLength(3);
  });

  it('drops rows with no id — an entry without one defeats the purpose', () => {
    recordListing('task', [
      ...OLGERDIN_TASKS,
      { id: undefined, label: 'ghost' },
      { id: '   ', label: 'blank' },
    ]);
    expect(getWorkingSet('task')).toHaveLength(3);
  });

  it('replaces rather than accumulates — a re-list is the current truth', () => {
    recordListing('task', OLGERDIN_TASKS);
    recordListing('task', [OLGERDIN_TASKS[0]]);
    expect(getWorkingSet('task')).toHaveLength(1);
  });

  it('keeps kinds separate, so listing RFIs does not evict the tasks', () => {
    recordListing('task', OLGERDIN_TASKS);
    recordListing('rfi', [{ id: 'aaaaaaaa-1111-4111-8111-111111111111', label: 'RFI-004' }]);
    expect(getWorkingSet('task')).toHaveLength(3);
    expect(getWorkingSet('rfi')).toHaveLength(1);
  });

  it('an empty listing clears that kind instead of leaving a stale set', () => {
    recordListing('task', OLGERDIN_TASKS);
    recordListing('task', []);
    expect(getWorkingSet('task')).toHaveLength(0);
  });
});

describe('renderWorkingSet', () => {
  it('carries every id the follow-up turn needs', () => {
    recordListing('task', OLGERDIN_TASKS);
    const out = renderWorkingSet(WORKING_SET_CAP.cloud);
    for (const t of OLGERDIN_TASKS) {
      expect(out).toContain(t.id);
      expect(out).toContain(t.label);
    }
  });

  it('tells the model not to invent one', () => {
    recordListing('task', OLGERDIN_TASKS);
    expect(renderWorkingSet(WORKING_SET_CAP.cloud)).toMatch(/Never invent an id/i);
  });

  it('is empty when nothing has been listed — no dead heading in the prompt', () => {
    expect(renderWorkingSet(WORKING_SET_CAP.cloud)).toBe('');
  });

  it('caps per kind and says the list is partial', () => {
    const many = Array.from({ length: 65 }, (_, i) => ({
      id: `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`,
      label: `Verkþáttur ${i}`,
    }));
    recordListing('task', many);

    const local = renderWorkingSet(WORKING_SET_CAP.local);
    expect(local).toContain(many[0].id);
    expect(local).not.toContain(many[64].id);
    expect(local).toMatch(/more not listed/);
    // The heading still states the true total, so "65" is never mistaken for 12.
    expect(local).toContain('(65)');
  });

  it('fits the local budget — the directive reserve leaves little slack', () => {
    const many = Array.from({ length: 65 }, (_, i) => ({
      id: `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`,
      label: 'A fairly long Icelandic task title that goes on for a while ' + i,
    }));
    recordListing('task', many);
    // 14000 total budget, ~12000 reserved for the directive.
    expect(renderWorkingSet(WORKING_SET_CAP.local).length).toBeLessThan(1800);
  });

  it('truncates a runaway label instead of crowding out other rows', () => {
    recordListing('task', [{ id: '2ed8db26-becc-498b-baca-0c38d7cf7884', label: 'x'.repeat(500) }]);
    const out = renderWorkingSet(WORKING_SET_CAP.cloud);
    expect(out).toContain('…');
    // The fixed heading is ~200 chars; an untruncated 500-char label would push
    // this past 700.
    expect(out.length).toBeLessThan(350);
  });

  it('clearWorkingSet empties it — ids must not cross conversations', () => {
    recordListing('task', OLGERDIN_TASKS);
    clearWorkingSet();
    expect(renderWorkingSet(WORKING_SET_CAP.cloud)).toBe('');
  });
});

/**
 * A row Atlas just CREATED is addressable on the very next turn.
 *
 * Live: the model created a task, then — asked one turn later to mark it in
 * progress — had no id anywhere (history keeps prose, the live-context snapshot
 * is cached for 30 s) and invented one. `No task with id a3f8c850-… exists
 * here. Nothing was changed.` Safe and useless.
 */
describe('recordCreated', () => {
  it('makes a just-created row addressable next turn', () => {
    recordCreated('task', 'ba5e0f11-1111-4111-8111-111111111111', 'Ladder tool');
    const out = renderWorkingSet(WORKING_SET_CAP.cloud);
    expect(out).toContain('ba5e0f11-1111-4111-8111-111111111111');
    expect(out).toContain('Ladder tool');
  });

  it('prepends without wiping the listing the user is still reasoning about', () => {
    recordListing('task', OLGERDIN_TASKS);
    recordCreated('task', 'ba5e0f11-1111-4111-8111-111111111111', 'Nýtt verk');
    const entries = getWorkingSet('task');
    expect(entries).toHaveLength(4);
    expect(entries[0].id).toBe('ba5e0f11-1111-4111-8111-111111111111');
    // The three listed rows survive.
    expect(entries.slice(1).map((e) => e.id)).toEqual(OLGERDIN_TASKS.map((t) => t.id));
  });

  it('ignores a row with no id', () => {
    recordCreated('task', undefined, 'Nafnlaust');
    expect(getWorkingSet('task')).toHaveLength(0);
  });

  it('deduplicates by id so re-creating cannot crowd out other rows', () => {
    recordCreated('task', 'ba5e0f11-1111-4111-8111-111111111111', 'Fyrra nafn');
    recordCreated('task', 'ba5e0f11-1111-4111-8111-111111111111', 'Nýja nafn');
    const entries = getWorkingSet('task');
    expect(entries).toHaveLength(1);
    expect(entries[0].label).toBe('Nýja nafn');
  });
});
