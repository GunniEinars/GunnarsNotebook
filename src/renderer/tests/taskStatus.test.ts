/**
 * Shelving work must not look like finishing it.
 *
 * Asked to clear a stale backlog, Atlas marked legacy Ölgerðin tasks `done`.
 * They were never done — it had no other way to get them off the overdue list.
 * That quietly corrupts completion metrics, the project health score and every
 * report built on them.
 *
 * The reason there was no other way: `task.status !== 'done'` was written out
 * 51 times across the renderer. Any second terminal status would have counted
 * archived work as OPEN in all 51 places at once. So the duplication had to go
 * first; these tests pin the predicate that replaced it.
 */

import { describe, it, expect } from 'vitest';
import {
  isOpenTask,
  isCompletedTask,
  isTerminalStatus,
  isOverdueTask,
  normalizeTaskStatus,
  TASK_STATUSES,
} from '../lib/taskStatus';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 7, 26);

describe('archived is terminal but not completed', () => {
  it('takes the task off the board', () => {
    expect(isOpenTask({ status: 'archived' })).toBe(false);
    expect(isTerminalStatus('archived')).toBe(true);
  });

  it('does NOT count as completed — this is the whole point', () => {
    expect(isCompletedTask({ status: 'archived' })).toBe(false);
    expect(isCompletedTask({ status: 'done' })).toBe(true);
  });

  it('is never overdue, however old the due date', () => {
    expect(isOverdueTask({ status: 'archived', dueDate: NOW - 400 * DAY }, NOW)).toBe(false);
    expect(isOverdueTask({ status: 'done', dueDate: NOW - 400 * DAY }, NOW)).toBe(false);
    expect(isOverdueTask({ status: 'todo', dueDate: NOW - 1 * DAY }, NOW)).toBe(true);
  });
});

describe('isOpenTask', () => {
  it.each(['todo', 'in-progress', 'review', 'blocked'])('counts %s as open', (status) => {
    expect(isOpenTask({ status })).toBe(true);
  });

  it.each(['done', 'archived'])('does not count %s as open', (status) => {
    expect(isOpenTask({ status })).toBe(false);
  });

  it('treats a missing or unknown status as open, never silently closed', () => {
    // Losing a task from the board because its status was empty is worse than
    // showing one too many.
    expect(isOpenTask({ status: undefined })).toBe(true);
    expect(isOpenTask({})).toBe(true);
    expect(isOpenTask({ status: 'something-new' })).toBe(true);
  });

  it('is case- and whitespace-insensitive, as stored data is not clean', () => {
    expect(isOpenTask({ status: ' DONE ' })).toBe(false);
    expect(isOpenTask({ status: 'Archived' })).toBe(false);
  });
});

describe('isOverdueTask', () => {
  it('needs a due date to be overdue', () => {
    expect(isOverdueTask({ status: 'todo', dueDate: null }, NOW)).toBe(false);
    expect(isOverdueTask({ status: 'todo' }, NOW)).toBe(false);
  });

  it('accepts epoch ms and date strings alike', () => {
    expect(isOverdueTask({ status: 'todo', dueDate: NOW - DAY }, NOW)).toBe(true);
    expect(isOverdueTask({ status: 'todo', dueDate: '2020-01-01' }, NOW)).toBe(true);
  });

  it('is not overdue when the due date is ahead', () => {
    expect(isOverdueTask({ status: 'todo', dueDate: NOW + DAY }, NOW)).toBe(false);
  });
});

describe('normalizeTaskStatus', () => {
  it('maps the words a model actually uses for shelving', () => {
    for (const word of ['archived', 'archive', 'shelved', 'cancelled', 'canceled', 'dropped']) {
      expect(normalizeTaskStatus(word)).toBe('archived');
    }
  });

  it('still maps the completion words to done', () => {
    for (const word of ['done', 'completed', 'complete', 'finished', 'closed']) {
      expect(normalizeTaskStatus(word)).toBe('done');
    }
  });

  it('never invents a status outside the set', () => {
    for (const raw of ['', 'nonsense', undefined, null, 'in_progress', 'ON HOLD']) {
      expect(TASK_STATUSES).toContain(normalizeTaskStatus(raw as never));
    }
  });

  it('falls back to todo, not to a terminal state', () => {
    // Defaulting an unrecognised status to done would erase live work.
    expect(normalizeTaskStatus('wat')).toBe('todo');
  });
});

describe('the module owns "still owed" — no call site may re-derive it', () => {
  /**
   * `isCompletedTask` is NOT the inverse of `isOpenTask`: `archived` is
   * terminal but not completed, deliberately. Four live call sites used the
   * completed-predicate as a skip-guard for date work — `if (!t.dueDate ||
   * isCompletedTask(t)) return false` — so shelved tasks counted as overdue in
   * the Calendar health dot and, worse, in `observationLayer`, whose
   * `deadlineSummary.overdue` feeds `urgencyScore` directly: Atlas escalated
   * on work the PM had shelved.
   *
   * The rule, enforced on the source because the bug is a shape rather than a
   * value: `isCompletedTask` may decide "is this finished", never "is this
   * still owed". A skip-guard on the same line is how the second reading is
   * written.
   */
  const SKIP_GUARD = /if\s*\([^)]*isCompletedTask\([^)]*\)[^)]*\)\s*(return false|continue)/;

  it('no renderer file uses isCompletedTask as a skip-guard', async () => {
    const { readdirSync, readFileSync, statSync } = await import('fs');
    const { join } = await import('path');
    const root = join(__dirname, '..');
    const offenders: string[] = [];

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry === 'tests' || entry === 'bindings') continue;
          walk(full);
        } else if (/\.tsx?$/.test(entry) && !full.includes('taskStatus.ts')) {
          readFileSync(full, 'utf8').split(/\r?\n/).forEach((line, i) => {
            if (SKIP_GUARD.test(line)) offenders.push(`${full}:${i + 1}: ${line.trim()}`);
          });
        }
      }
    };
    walk(root);

    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('the guard would catch the exact line that shipped', () => {
    // Non-vacuousness: the real line from observationLayer.ts, before the fix.
    expect(SKIP_GUARD.test('      if (!t.dueDate || isCompletedTask(t)) return false;')).toBe(true);
    expect(SKIP_GUARD.test('      if (isCompletedTask(t)) return false;')).toBe(true);
    // The legitimate use — counting finished work — is not flagged.
    expect(SKIP_GUARD.test('    const done = tasks.filter((t) => isCompletedTask(t)).length;')).toBe(false);
  });
});
