/**
 * Stage 1I — undo correctness.
 *
 * AiAuditPanel's Undo called `tauriAdapter.invoke(cmd, entry.entityId)` for
 * one of five delete commands, then unconditionally treated the absence of a
 * thrown exception as success — marking the entry undone and telling the
 * user their AI-created row was removed. A DELETE whose WHERE clause matches
 * zero rows is not an error in SQLite; it is a silent no-op, and all five
 * Rust commands (task/note/project/transmittal/contact _delete) discarded
 * the rows-affected count `database::execute` already returns, reporting
 * `()` regardless. Only `event_delete` was already correct.
 *
 * Real Rust-side proof lives in src-tauri (each of the five now returns
 * Result<usize, String>, matching event_delete's pre-existing shape,
 * verified by `cargo build`). This file proves the FRONTEND correctly
 * consumes that count: undoEntry must return 0 (not throw, not silently
 * treat it as done) when the backend reports no row was affected, and the
 * caller must not mark the entry undone in that case.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AiAuditEntry } from '../store/useAiAuditStore';

const invoke = vi.fn();

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const entry: AiAuditEntry = {
  auditId: 'audit-1',
  entityType: 'task',
  entityId: 'task-does-not-exist',
  entityTitle: 'Some task',
  source: 'CatchUp',
  createdAt: Date.now(),
  undone: false,
};

beforeEach(() => {
  invoke.mockReset();
});

describe('undoEntry consults the real rows-affected count, not just "did it throw"', () => {
  it('returns 0 when the backend reports no row was deleted — the exact live bug shape', async () => {
    invoke.mockResolvedValue(0); // task_delete's new, correct return: no row matched
    const { undoEntry } = await import('../components/ai/AiAuditPanel');
    const rowsDeleted = await undoEntry(entry);
    expect(rowsDeleted).toBe(0);
    expect(invoke).toHaveBeenCalledWith('task:delete', entry.entityId);
  });

  it('does not emit a data-changed event when nothing was actually deleted', async () => {
    invoke.mockResolvedValue(0);
    const events: any[] = [];
    window.addEventListener('gunnars:data-changed', (e: any) => events.push(e.detail));
    const { undoEntry } = await import('../components/ai/AiAuditPanel');
    await undoEntry(entry);
    expect(events).toHaveLength(0);
  });

  it('returns the real count and emits data-changed when a row genuinely was deleted', async () => {
    invoke.mockResolvedValue(1);
    const events: any[] = [];
    const handler = (e: any) => events.push(e.detail);
    window.addEventListener('gunnars:data-changed', handler);
    const { undoEntry } = await import('../components/ai/AiAuditPanel');
    const rowsDeleted = await undoEntry(entry);
    window.removeEventListener('gunnars:data-changed', handler);
    expect(rowsDeleted).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'task', action: 'delete', id: entry.entityId });
  });
});

describe('the delete commands AiAuditPanel targets all report rows affected in Rust', () => {
  it('AiAuditPanel.tsx no longer treats a not-thrown delete as automatic success', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'components', 'ai', 'AiAuditPanel.tsx'),
      'utf8'
    );
    // The handler must branch on the returned count, not call onUndo
    // unconditionally after undoEntry resolves.
    const handleUndoAt = src.indexOf('const handleUndo = async () => {');
    const handleUndoEnd = src.indexOf('\n  };', handleUndoAt);
    const body = src.slice(handleUndoAt, handleUndoEnd);
    expect(body).toContain('rowsDeleted > 0');
    expect(body).toContain('onUndo(entry.auditId)');
    // onUndo must be inside the rowsDeleted>0 branch, not called first.
    expect(body.indexOf('rowsDeleted > 0')).toBeLessThan(body.indexOf('onUndo(entry.auditId)'));
  });

  it('every _delete command AiAuditPanel maps to returns Result<usize, String> in Rust', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const entitiesSrc = readFileSync(
      join(process.cwd(), 'src-tauri', 'src', 'commands', 'entities.rs'),
      'utf8'
    );
    const registersSrc = readFileSync(
      join(process.cwd(), 'src-tauri', 'src', 'commands', 'registers.rs'),
      'utf8'
    );
    const combined = entitiesSrc + '\n' + registersSrc;
    for (const fn of ['task_delete', 'note_delete', 'project_delete', 'transmittal_delete', 'contact_delete', 'event_delete']) {
      expect(combined, `${fn} must return Result<usize, String>`).toMatch(
        new RegExp(`pub fn ${fn}\\(id: String\\) -> Result<usize, String>`)
      );
    }
  });
});
