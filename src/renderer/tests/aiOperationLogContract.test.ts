/**
 * AI operations log — the WRITE and UNDO wire contracts.
 *
 * Tauri's `#[tauri::command]` macro renames multi-word Rust parameters to
 * camelCase by default (tauri-macros `command/wrapper.rs`:
 * `argument_case: ArgumentCase::Camel`), and the `ai_op_log_*` commands declare
 * no `rename_all`. So the real IPC contract is:
 *
 *   ai_op_log_append(session_id, tool_name, entity_type, entity_id, action,
 *                    args_json, result_json, undo_data)
 *     → { sessionId, toolName, entityType, entityId, action,
 *         argsJson, resultJson, undoData }
 *   ai_op_log_list(session_id, limit)      → { sessionId, limit }
 *   ai_op_log_undo(operation_id)           → { operationId }
 *
 * The writer in `toolExecutor.logOperation` sent snake_case, so every append
 * failed with `missing required key sessionId` — swallowed by a console.warn in
 * a fire-and-forget catch. Nothing was ever persisted, and the header Actions
 * panel (which already asks with camelCase) could only ever show health-check
 * noise from the audit store.
 *
 * This file derives the expected keys FROM THE RUST SOURCE rather than
 * retyping them, drives the REAL writer and the REAL undo path, and pins that
 * a refused write produces no row at all.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const invoke = vi.fn<(command: string, args?: any) => Promise<any>>(async () => undefined);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

vi.mock('../store/useLogStore', () => ({
  appLog: () => {},
  appWarn: () => {},
  appError: () => {},
}));

import { toolExecutor } from '../lib/toolExecutor';
import { agentController } from '../lib/agentController';

const ROOT = process.cwd();
const AI_RS = readFileSync(join(ROOT, 'src-tauri', 'src', 'commands', 'ai.rs'), 'utf8');

/** The parameters a `#[tauri::command]` fn declares, in source order. */
function rustParams(source: string, fn: string): string[] {
  const marker = `pub fn ${fn}(`;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`missing ${fn} in commands/ai.rs`);
  const end = source.indexOf(') ->', start);
  if (end < 0) throw new Error(`missing return type for ${fn}`);
  const block = source.slice(start + marker.length, end);
  return [...block.matchAll(/([a-z_][a-z0-9_]*)\s*:/g)].map((m) => m[1]);
}

function toCamel(snake: string): string {
  return snake.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
}

/** Does the command opt out of Tauri's camelCase rename? */
function declaresRename(source: string, fn: string): boolean {
  const idx = source.indexOf(`pub fn ${fn}(`);
  const attrStart = source.lastIndexOf('#[tauri::command', idx);
  return source.slice(attrStart, idx).includes('rename_all');
}

const APPEND_KEYS = rustParams(AI_RS, 'ai_op_log_append').map(toCamel);
const LIST_KEYS = rustParams(AI_RS, 'ai_op_log_list').map(toCamel);
const UNDO_KEYS = rustParams(AI_RS, 'ai_op_log_undo').map(toCamel);

const appliedUpdate = {
  sessionId: 'conv-1',
  toolName: 'update_task',
  entityType: 'task',
  entityId: 'task-9',
  action: 'update',
  args: { id: 'task-9', status: 'done' },
  result: 'Updated "Steypa" — status done.',
  undoData: {
    undoAction: 'update',
    entityType: 'task',
    previousState: { id: 'task-9', title: 'Steypa', status: 'todo' },
  },
};

function logCall() {
  return invoke.mock.calls.find(([command]) => command === 'ai:opLogAppend');
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async () => undefined);
});

describe('Tauri command contract (derived from the Rust source)', () => {
  it('ai_op_log_* use the macro default (camelCase), not rename_all = snake_case', () => {
    expect(declaresRename(AI_RS, 'ai_op_log_append')).toBe(false);
    expect(declaresRename(AI_RS, 'ai_op_log_list')).toBe(false);
    expect(declaresRename(AI_RS, 'ai_op_log_undo')).toBe(false);
  });

  it('derives the exact keys the Rust signatures require', () => {
    expect(APPEND_KEYS).toEqual([
      'sessionId',
      'toolName',
      'entityType',
      'entityId',
      'action',
      'argsJson',
      'resultJson',
      'undoData',
    ]);
    expect(LIST_KEYS).toEqual(['sessionId', 'limit']);
    expect(UNDO_KEYS).toEqual(['operationId']);
  });

  it('the OLD snake_case payload is missing every multi-word key Tauri requires', () => {
    const oldPayload = {
      session_id: 'conv-1',
      tool_name: 'update_task',
      entity_type: 'task',
      entity_id: 'task-9',
      action: 'update',
      args_json: '{}',
      result_json: 'ok',
      undo_data: '{}',
    };
    // `action` is a single word, so it is the one key both conventions share.
    const multiWordKeys = APPEND_KEYS.filter((key) => key !== 'action');
    const missing = multiWordKeys.filter((key) => !(key in oldPayload));
    expect(missing).toEqual(multiWordKeys);
    expect(multiWordKeys).toHaveLength(7);
  });
});

describe('the writer sends the contract Tauri accepts', () => {
  it('logOperation sends exactly the camelCase keys, once', async () => {
    await toolExecutor.logOperation(appliedUpdate);

    const call = logCall();
    expect(call).toBeTruthy();
    const [, args] = call!;
    expect(Object.keys(args).sort()).toEqual([...APPEND_KEYS].sort());
    expect(args).not.toHaveProperty('session_id');
    expect(args).not.toHaveProperty('tool_name');

    expect(args.sessionId).toBe('conv-1');
    expect(args.toolName).toBe('update_task');
    expect(args.entityType).toBe('task');
    expect(args.entityId).toBe('task-9');
    expect(args.action).toBe('update');
    expect(JSON.parse(args.argsJson)).toEqual({ id: 'task-9', status: 'done' });
    expect(JSON.parse(args.undoData).previousState).toEqual({
      id: 'task-9',
      title: 'Steypa',
      status: 'todo',
    });
  });

  it('a refused / no-op write produces NO operation record', async () => {
    await toolExecutor.logOperation({
      ...appliedUpdate,
      result: 'No task matching "Steypa". Nothing was changed.',
      metadata: { notApplied: true },
      undoData: { undoAction: 'update', entityType: 'task', previousState: null },
    });
    await toolExecutor.logOperation({
      ...appliedUpdate,
      toolName: 'create_task',
      action: 'create',
      result: 'Blocked: task "Steypa" already exists.',
      metadata: { skipped: true, reason: 'duplicate' },
      undoData: { undoAction: 'delete', entityType: 'task' },
    });

    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('the chat writer records the row that actually changed', () => {
  it('uses the previous row id when the update resolved by title', async () => {
    (agentController as any).logToolOperation(
      'conv-1',
      'update_task',
      { targetName: 'Steypa', projectId: 'project-1', status: 'done' },
      'Updated "Steypa" — status done.',
      { id: 'task-9', title: 'Steypa', status: 'todo' },
      {}
    );

    const call = logCall();
    expect(call).toBeTruthy();
    const [, args] = call!;
    // project-1 is the CONTAINER; the task id is the row Undo must restore.
    expect(args.entityId).toBe('task-9');
    expect(args.sessionId).toBe('conv-1');
    expect(args.toolName).toBe('update_task');
    expect(args.entityType).toBe('task');
    expect(JSON.parse(args.undoData).previousState.id).toBe('task-9');
  });

  it('uses the created row id for a create with no id in its arguments', async () => {
    (agentController as any).logToolOperation(
      'conv-1',
      'create_task',
      { title: 'Steypa', projectId: 'project-1' },
      'Task "Steypa" created.',
      undefined,
      { createdId: 'task-new' }
    );

    const call = logCall();
    expect(call).toBeTruthy();
    expect(call![1].entityId).toBe('task-new');
  });

  it('a refused write from the controller produces NO operation record', async () => {
    (agentController as any).logToolOperation(
      'conv-1',
      'update_task',
      { targetName: 'Steypa' },
      'No task matching "Steypa". Nothing was changed.',
      undefined,
      { notApplied: true }
    );

    expect(invoke).not.toHaveBeenCalled();
  });
});

function operationRow(overrides: Record<string, any> = {}) {
  return {
    id: 7,
    sessionId: 'conv-1',
    ts: 1,
    toolName: 'update_task',
    entityType: 'task',
    entityId: 'task-9',
    action: 'update',
    argsJson: '{"id":"task-9","status":"done"}',
    resultJson: 'Updated "Steypa" — status done.',
    undoData: JSON.stringify({
      undoAction: 'update',
      entityType: 'task',
      previousState: { id: 'task-9', title: 'Steypa', status: 'todo' },
    }),
    undone: 0,
    ...overrides,
  };
}

describe('undo — the path the Actions panel calls', () => {
  it('lists by the ACTIVE conversation and marks undone with operationId, after restoring', async () => {
    const op = operationRow();
    invoke.mockImplementation(async (command: string) => {
      if (command === 'ai:opLogList') return [op];
      if (command === 'task:update') return { id: 'task-9', title: 'Steypa', status: 'todo' };
      if (command === 'ai:opLogUndo') return op;
      return undefined;
    });

    const result = await toolExecutor.undoOperation(7, 'conv-1');

    expect(result.metadata?.notApplied).toBeFalsy();
    expect(result.content).toContain('restored previous state');

    const listCall = invoke.mock.calls.find(([command]) => command === 'ai:opLogList');
    expect(listCall).toBeTruthy();
    expect(Object.keys(listCall![1]).sort()).toEqual([...LIST_KEYS].sort());
    expect(listCall![1]).toEqual({ sessionId: 'conv-1', limit: 100 });

    const updateCall = invoke.mock.calls.find(([command]) => command === 'task:update');
    expect(updateCall).toBeTruthy();
    expect(updateCall![1]).toEqual({
      id: 'task-9',
      data: { id: 'task-9', title: 'Steypa', status: 'todo' },
    });

    const undoCall = invoke.mock.calls.find(([command]) => command === 'ai:opLogUndo');
    expect(undoCall).toBeTruthy();
    expect(Object.keys(undoCall![1]).sort()).toEqual([...UNDO_KEYS].sort());
    expect(undoCall![1]).toEqual({ operationId: 7 });

    // The register is restored FIRST; a failure must not clear the undo mark.
    const restoreAt = invoke.mock.calls.findIndex(([command]) => command === 'task:update');
    const markAt = invoke.mock.calls.findIndex(([command]) => command === 'ai:opLogUndo');
    expect(restoreAt).toBeGreaterThanOrEqual(0);
    expect(restoreAt).toBeLessThan(markAt);
  });

  it('a failed restore is reported and is NOT marked undone', async () => {
    const op = operationRow();
    invoke.mockImplementation(async (command: string) => {
      if (command === 'ai:opLogList') return [op];
      if (command === 'task:update') throw new Error('Task update failed: no rows affected');
      if (command === 'ai:opLogUndo') return op;
      return undefined;
    });

    const result = await toolExecutor.undoOperation(7, 'conv-1');

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('Failed to undo operation #7');
    expect(invoke.mock.calls.some(([command]) => command === 'ai:opLogUndo')).toBe(false);
  });

  it('an operation outside the active conversation is not found, and says so', async () => {
    invoke.mockImplementation(async (command: string) =>
      command === 'ai:opLogList' ? [] : undefined
    );

    const result = await toolExecutor.undoOperation(7, 'conv-2');

    expect(result.content).toContain('Operation #7 not found');
    expect(result.metadata?.notApplied).toBe(true);
    expect(invoke.mock.calls.some(([command]) => command.startsWith('task:'))).toBe(false);
  });
});

describe('the Actions panel undo asks for the conversation it rendered', () => {
  it('passes the active conversation, never the old "default" placeholder', () => {
    const panel = readFileSync(
      join(ROOT, 'src', 'renderer', 'components', 'ai', 'AiActionsPanel.tsx'),
      'utf8'
    );
    expect(panel).toContain('undoOperation(opId, activeConversationId');
    expect(panel).not.toContain("undoOperation(opId, 'default')");
  });
});
