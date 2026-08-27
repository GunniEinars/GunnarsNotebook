/**
 * An update that changes nothing is not an action.
 *
 * Of 191 real agent actions on Menningarhúsið, 156 were `update_task` and most
 * re-asserted a status the row already had — one task fifteen times over. Each
 * pointless write was persisted, logged as a success, emitted a data-changed
 * event that woke the loop again, and was reported to the user as work done.
 *
 * The guard has to be conservative: refusing a legitimate write is a bug, while
 * allowing a redundant one merely costs a round-trip. So it only reports a no-op
 * when EVERY supplied field provably already matches.
 */

import { describe, it, expect } from 'vitest';
import { diffUpdate } from '../lib/updateDiff';

const task = {
  id: 't1',
  title: 'Klára þverfaglega samræmingu (lagnir fyrst)',
  status: 'in-progress',
  priority: 'urgent',
  dueDate: 1789000000000,
  assignee: 'Gunnar',
  tags: ['Coordination', 'Design'],
  description: 'Existing text',
  kanbanColumn: 'in-progress',
  updatedAt: 1787000000000,
};

describe('the incident', () => {
  it('reports a no-op when the row already has that status and priority', () => {
    const v = diffUpdate(task, { status: 'in-progress', priority: 'urgent' }, task.title);
    expect(v.isNoOp).toBe(true);
    expect(v.changed).toEqual([]);
  });

  it('names the row and what it already is, rather than failing silently', () => {
    const v = diffUpdate(task, { status: 'in-progress' }, task.title);
    expect(v.message).toContain('Klára þverfaglega samræmingu');
    expect(v.message).toContain('status is already "in-progress"');
  });

  it('ends with the contract sentence, so wasApplied() reads it correctly', () => {
    // `toolOutcome.wasApplied` treats this exact sentence as "did not change
    // anything" — a no-op must never be announced as a completed action.
    expect(diffUpdate(task, { status: 'in-progress' }, task.title).message)
      .toMatch(/Nothing was changed\.$/);
  });
});

describe('what must still go through', () => {
  it('allows a real status change', () => {
    const v = diffUpdate(task, { status: 'done' }, task.title);
    expect(v.isNoOp).toBe(false);
    expect(v.changed).toContain('status');
  });

  it('allows a partial change even when other fields already match', () => {
    const v = diffUpdate(task, { status: 'in-progress', priority: 'high' }, task.title);
    expect(v.isNoOp).toBe(false);
    expect(v.changed).toEqual(['priority']);
    expect(v.unchanged).toEqual(['status']);
  });

  it('never claims a no-op when the current row is unknown', () => {
    expect(diffUpdate(null, { status: 'done' }).isNoOp).toBe(false);
    expect(diffUpdate(undefined, { status: 'done' }).isNoOp).toBe(false);
  });

  it('never claims a no-op when nothing comparable was supplied', () => {
    expect(diffUpdate(task, {}).isNoOp).toBe(false);
    expect(diffUpdate(task, { id: 't1', projectId: 'p1' }).isNoOp).toBe(false);
  });
});

describe('comparison rules', () => {
  it('ignores kanbanColumn, which is derived from status', () => {
    // Otherwise every status no-op looks like a change, because the executor
    // sets kanbanColumn alongside it.
    const v = diffUpdate(task, { status: 'in-progress', kanbanColumn: 'in-progress' }, task.title);
    expect(v.isNoOp).toBe(true);
  });

  it('ignores the id and lookup fields', () => {
    const v = diffUpdate(task, { id: 't1', targetName: 'whatever', status: 'in-progress' }, task.title);
    expect(v.isNoOp).toBe(true);
  });

  it('treats an ISO date string and its epoch equivalent as the same value', () => {
    const iso = new Date(task.dueDate).toISOString().slice(0, 10);
    const epochForIso = Date.parse(iso);
    const row = { ...task, dueDate: epochForIso };
    expect(diffUpdate(row, { dueDate: iso }, task.title).isNoOp).toBe(true);
  });

  it('sees a genuinely different due date as a change', () => {
    expect(diffUpdate(task, { dueDate: '2027-01-15' }, task.title).isNoOp).toBe(false);
  });

  it('compares tag arrays by content, not order', () => {
    expect(diffUpdate(task, { tags: ['Design', 'Coordination'] }, task.title).isNoOp).toBe(true);
    expect(diffUpdate(task, { tags: ['Design'] }, task.title).isNoOp).toBe(false);
  });

  it('ignores case and surrounding whitespace on strings', () => {
    expect(diffUpdate(task, { status: '  In-Progress ' }, task.title).isNoOp).toBe(true);
  });

  it('sees filling an empty field as a change', () => {
    const row = { ...task, assignee: '' };
    expect(diffUpdate(row, { assignee: 'Gunnar' }, task.title).isNoOp).toBe(false);
  });
});
