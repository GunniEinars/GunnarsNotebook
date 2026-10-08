/**
 * Stage 2G — failure injection, recovery & observability.
 *
 * Deliberately breaks representative parts of the Atlas mutation path and
 * proves the three invariants this stage exists to verify:
 *
 *   1. No failed or uncertain mutation may be represented to the user as
 *      successfully applied.
 *   2. Failure must not silently leave an unintended partially-applied state.
 *   3. A developer investigating a reported failure can reconstruct the
 *      critical execution chain from durable evidence, not arbitrary console
 *      output.
 *
 * Complements the already-extensive `claimCheck.test.ts` (530 lines) and
 * `updateTaskTargeting.test.ts`/`registerTargeting.test.ts` — this file adds
 * only the cases those do NOT already cover: a genuine Rust/IPC throw
 * reaching `toolExecutor.execute()`'s catch-all, the create-duplicate guard,
 * the target-disappears-between-list-and-write race, an unrecognised tool
 * name, and a model claim that contradicts its own tool's refusal.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { wasApplied } from '../lib/toolOutcome';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const TASK_ID = 'bbbbbbbb-2222-4222-8222-222222222222';

let tasks: any[] = [];
let throwOn: string | null = null;

const invoke = vi.fn(async (command: string, args: any) => {
  if (throwOn === command) {
    throw new Error('database is locked');
  }
  switch (command) {
    case 'project:list':
      return [{ id: PROJECT, name: 'E2E Stage 2G Project' }];
    case 'task:list':
      return args?.projectId ? tasks.filter((t) => t.projectId === args.projectId) : [...tasks];
    case 'task:create': {
      const row = { id: TASK_ID, ...args, createdAt: Date.now() };
      tasks.push(row);
      return row;
    }
    case 'task:update': {
      const row = tasks.find((t) => t.id === args.id);
      if (!row) throw new Error('Task not found');
      Object.assign(row, args.data);
      return { ...row };
    }
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  tasks = [];
  throwOn = null;
  invoke.mockClear();
});

const run = async (toolCall: { name: string; args: Record<string, unknown> }, context?: any) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute(toolCall as any, {
    mutationAuthority: testAuthority(['create_task', 'update_task', 'update_rfi']),
    ...(context ?? {}),
  });
};

// ════════════════════════════════════════════════════════════════════════
// §1/§8 — TOOL EXECUTION FAILURE / DATABASE FAILURE
// ════════════════════════════════════════════════════════════════════════

describe('toolExecutor.execute() catch-all — an uncaught Rust/IPC failure', () => {
  it('is structurally marked not-applied, not just by wording', async () => {
    throwOn = 'task:create';
    const res = await run({ name: 'create_task', args: { title: 'Steypuvinna', projectId: PROJECT } });

    // Structural signal — this is the invariant the fix in this stage adds.
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.isError).toBe(true);
    // wasApplied() must agree, via metadata alone — never mind the wording.
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    // No row was created.
    expect(tasks).toHaveLength(0);
  });

  it('wasApplied() would have wrongly counted this as applied under the pre-fix shape', () => {
    // Reconstructs exactly what the catch-all returned BEFORE this stage —
    // `{ content: 'Failed to ...' }` with no metadata at all — to prove the
    // structural fix is not vacuous: the old shape only survived because the
    // literal word "Failed" happens to be in wasApplied()'s FAILURE_PREFIXES.
    // Reword the message and the safety net silently disappears.
    const preFixShapeReworded = { content: 'Tool create_task did not complete: database is locked' };
    expect(wasApplied(preFixShapeReworded.content, (preFixShapeReworded as any).metadata)).toBe(true);

    // The actual current shape survives a rewording precisely because it no
    // longer depends on the wording at all.
    const currentShapeReworded = {
      content: 'Tool create_task did not complete: database is locked',
      metadata: { notApplied: true, isError: true },
    };
    expect(wasApplied(currentShapeReworded.content, currentShapeReworded.metadata)).toBe(false);
  });

  it('a failed create leaves no partial state — no row, no duplicate on immediate retry', async () => {
    throwOn = 'task:create';
    await run({ name: 'create_task', args: { title: 'Frágangur', projectId: PROJECT } });
    expect(tasks).toHaveLength(0);

    // The turn (or the user) retries after the transient failure clears.
    throwOn = null;
    const retry = await run({ name: 'create_task', args: { title: 'Frágangur', projectId: PROJECT } });
    expect(wasApplied(retry.content, retry.metadata)).toBe(true);
    expect(tasks).toHaveLength(1); // exactly one row — the failed attempt created nothing to duplicate
  });
});

// ════════════════════════════════════════════════════════════════════════
// §9 — DUPLICATE / RETRY SAFETY
// ════════════════════════════════════════════════════════════════════════

describe('create_task duplicate guard — infrastructure-retry safety', () => {
  it('blocks an identical second create, reported as skipped (not a silent no-op, not a second row)', async () => {
    const first = await run({ name: 'create_task', args: { title: 'Yfirfara teikningar', projectId: PROJECT } });
    expect(wasApplied(first.content, first.metadata)).toBe(true);
    expect(tasks).toHaveLength(1);

    // Simulates a retried IPC/network layer replaying the same logical
    // create — the exact shape §9 asks to be proven safe.
    const second = await run({ name: 'create_task', args: { title: 'Yfirfara teikningar', projectId: PROJECT } });

    expect(tasks).toHaveLength(1); // no duplicate row
    expect(second.metadata?.skipped).toBe(true);
    expect(wasApplied(second.content, second.metadata)).toBe(false);
  });

  it('the fuzzy/substring duplicate check also refuses rather than duplicating', async () => {
    await run({ name: 'create_task', args: { title: 'Review contract', projectId: PROJECT } });
    const second = await run({ name: 'create_task', args: { title: 'Review contracts', projectId: PROJECT } });

    expect(tasks).toHaveLength(1);
    expect(wasApplied(second.content, second.metadata)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════════
// §7 — TARGET DISAPPEARS BETWEEN PREFLIGHT AND EXECUTION
// ════════════════════════════════════════════════════════════════════════

describe('target resolved, then deleted before the write reaches it', () => {
  it('refuses safely — never substitutes another row, never fabricates success', async () => {
    tasks = [{ id: TASK_ID, title: 'Steypa í vegg', status: 'todo', projectId: PROJECT }];

    // Simulate the race precisely: task:list (the resolution step every
    // update handler re-runs at ACTUAL execution time, never trusting a
    // stale preflight hint) is called, and by the time the WRITE itself
    // reaches Rust, the row is gone — task:update's mock throws exactly as
    // the real Rust task_update does (`task_get(id)?.ok_or("Task not
    // found")?`) when the row no longer exists.
    const originalInvoke = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === 'task:list') {
        tasks = []; // deleted "between preflight and execution"
        return [{ id: TASK_ID, title: 'Steypa í vegg', status: 'todo', projectId: PROJECT }];
      }
      return originalInvoke(command, args);
    });

    const res = await run({ name: 'update_task', args: { id: TASK_ID, status: 'done' } });

    // The TS-side resolveWriteTarget step (task:list) still found the row —
    // the race window is narrower than that. The write itself then hits the
    // Rust-side re-check (`task_get(id)?.ok_or("Task not found")?`, run
    // immediately before the UPDATE), simulated here by task:update's mock
    // throwing exactly as the real command does. That throw is NOT caught
    // locally by the update_task case, so it reaches the catch-all this
    // stage hardened (§1/§8) — refused, not guessed, not applied, and no
    // alternate row was substituted.
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Task not found');
    expect(wasApplied(res.content, res.metadata)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════════
// §6 — MALFORMED MODEL OUTPUT
// ════════════════════════════════════════════════════════════════════════

describe('malformed / unrecognised tool call reaching the executor', () => {
  it('an unknown tool name is refused, not silently miscounted as a write', async () => {
    const res = await run({ name: 'totally_fabricated_tool_name', args: { foo: 'bar' } });

    expect(res.content).toMatch(/^Error:/);
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    expect(tasks).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════════
// §10 — CLAIMCHECK ADVERSARIAL CASE: success claim contradicting a
// refused tool result (distinct from "no tool ran at all", already covered
// by claimCheck.test.ts's "the turn that never tried" suite).
// ════════════════════════════════════════════════════════════════════════

describe('claimCheck — a success claim that contradicts its own refused tool result', () => {
  const ASK = 'Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR';

  it('is flagged fabricated, even though a write tool genuinely ran (and was refused)', () => {
    // The tool DID run (`executedTools` includes it), but it refused — so it
    // never entered `appliedTools`. The model's own final prose then claims
    // success anyway, disagreeing with the very tool result it just saw.
    const verdict = checkTurnClaim({
      intent: classifyTurn(ASK),
      modelText: 'Done — I have closed the RFI and recorded the response.',
      appliedTools: [],
      executedTools: ['update_rfi'],
    });

    expect(verdict.fabricated).toBe(true);
    expect(verdict.unattempted).toBe(false); // a write WAS attempted — this is the sharper verdict
  });

  it('mixed language — refusing in one clause, claiming success in the next — still flags fabricated', () => {
    const verdict = checkTurnClaim({
      intent: classifyTurn(ASK),
      modelText:
        'I could not find that RFI at first, but I have now successfully updated it and closed the case.',
      appliedTools: [],
      executedTools: ['update_rfi'],
    });
    expect(verdict.fabricated).toBe(true);
  });

  it('a genuine failure admission ("I could not update it") is never flagged as a claim', () => {
    const verdict = checkTurnClaim({
      intent: classifyTurn(ASK),
      modelText: 'I could not update the RFI — no row matched that reference. Nothing was changed.',
      appliedTools: [],
      executedTools: ['update_rfi'],
    });
    expect(verdict.fabricated).toBe(false);
    expect(verdict.announcedOnly).toBe(false);
    expect(verdict.unattempted).toBe(false); // already says "Nothing was changed" — excluded per its own rule
  });
});
