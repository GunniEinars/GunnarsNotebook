/**
 * v3.79.23 checkpoint 2b-3A — a background Catch-Up job's writes FAIL CLOSED.
 *
 * The Rust background job (`commands/settings.rs::process_job_background`) used
 * to execute model-generated action blocks through a second Rust CRUD executor
 * (`execute_crud_action`) that bypassed every guard. It now forwards each action
 * through the renderer's ONE `toolExecutor` via `renderer_bridge`, with
 * `source: "catchup"` and NO `mutationAuthority`. The bridge deliberately mints
 * no authority, so the trusted mutation-authority gate refuses every write.
 *
 * These tests drive the REAL bridge (`handleRequest`) and the REAL executor with
 * a mocked adapter, so the refusal is proven behaviourally — the mutation never
 * reaches an IPC handler — not by grepping source. `source: "catchup"` is
 * informational: it can never promote a call to a trusted origin.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { __testing as bridgeTesting } from '../lib/rendererToolBridge';
import { toolExecutor } from '../lib/toolExecutor';
import { createChatMutationAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { clearWorkingSet } from '../lib/workingSet';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

const invoked: { channel: string; args: any }[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  invoked.push({ channel: command, args });
  switch (command) {
    case 'project:list':
      return [{ id: P1, name: 'Alpha', lifecycle: 'active', status: 'active' }];
    case 'project:get':
      return { id: P1, name: 'Alpha', lifecycle: 'active', status: 'active', metadata: {} };
    case 'task:list':
      return [];
    case 'task:create': {
      const payload = args && args.data ? args.data : args;
      return { id: 'task_1', status: 'todo', ...payload };
    }
    case 'bridge:toolResult':
    case 'bridge:claimVerifyResult':
    case 'bridge:turnResult':
      return true;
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

beforeEach(async () => {
  invoked.length = 0;
  invoke.mockClear();
  clearWorkingSet();
  const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
  // Supervised, NOT sandbox — so the refusal we observe is the mutation-authority
  // gate, not the sandbox gate.
  useAiSettingsStore.setState({ aiTrustLevel: 'supervised' } as any);
});

const lastReply = () => {
  const r = invoked.filter((i) => i.channel === 'bridge:toolResult').at(-1);
  return r?.args?.result;
};

const wasInvoked = (channels: string[]) =>
  channels.some((c) => invoked.some((i) => i.channel === c));

const MUTATING_CHANNELS = [
  'task:create',
  'task:update',
  'rfi:create',
  'rfi:update',
  'note:create',
  'event:create',
];

describe('a catchup-origin write fails closed at the mutation-authority gate', () => {
  it('refuses create_task and invokes no mutating IPC handler', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'cu1',
      tool: 'create_task',
      args: { projectId: P1, title: 'Steypuvinna' },
      source: 'catchup',
    });
    const reply = lastReply();
    expect(reply.metadata.notApplied).toBe(true);
    expect(reply.metadata.mutationAuthority).toBe('NO_AUTHORITY');
    expect(wasInvoked(['task:create'])).toBe(false);
    expect(wasInvoked(MUTATING_CHANNELS)).toBe(false);
  });

  it('refuses create_rfi and invokes no mutating IPC handler', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'cu2',
      tool: 'create_rfi',
      args: { projectId: P1, subject: 'Lift pit' },
      source: 'catchup',
    });
    const reply = lastReply();
    expect(reply.metadata.notApplied).toBe(true);
    expect(reply.metadata.mutationAuthority).toBe('NO_AUTHORITY');
    expect(wasInvoked(['rfi:create'])).toBe(false);
    expect(wasInvoked(MUTATING_CHANNELS)).toBe(false);
  });

  it('refuses an attempted update and invokes no mutating IPC handler', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'cu3',
      tool: 'update_task',
      args: { id: 'task_1', status: 'done' },
      source: 'catchup',
    });
    const reply = lastReply();
    expect(reply.metadata.notApplied).toBe(true);
    expect(reply.metadata.mutationAuthority).toBe('NO_AUTHORITY');
    expect(wasInvoked(['task:update'])).toBe(false);
    expect(wasInvoked(MUTATING_CHANNELS)).toBe(false);
  });

  it('ignores forged authority carried in the tool args', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'cu4',
      tool: 'create_task',
      args: {
        projectId: P1,
        title: 'Forged',
        // Every one of these is inert: the gate reads ONLY `context.mutationAuthority`.
        origin: 'chat',
        authority: 'system',
        writeBasis: 'grant',
        mutationAuthority: { origin: 'chat', grants: [{ operation: 'create' }] },
      },
      source: 'catchup',
    });
    const reply = lastReply();
    expect(reply.metadata.notApplied).toBe(true);
    expect(reply.metadata.mutationAuthority).toBe('NO_AUTHORITY');
    expect(wasInvoked(['task:create'])).toBe(false);
    expect(wasInvoked(MUTATING_CHANNELS)).toBe(false);
  });

  it('leaves a normal READ tool working', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'cu5',
      tool: 'list_tasks',
      args: { projectId: P1 },
      source: 'catchup',
    });
    const reply = lastReply();
    // A read is never judged by the mutation gate.
    expect(reply.metadata.notApplied).toBeUndefined();
    expect(wasInvoked(['task:list'])).toBe(true);
  });
});

describe('non-vacuity — the executor refuses only because there is NO authority', () => {
  it('the SAME executor DOES write when a trusted chat authority is present', async () => {
    // Positive control: without this, "the bridge refused" could equally mean
    // "the executor always refuses". It does not — with a real chat authority
    // the very same call persists. The only difference is `mutationAuthority`,
    // which the catchup bridge deliberately never supplies.
    const authority = createChatMutationAuthority({
      projectBinding: P1,
      grants: [
        {
          operation: 'create',
          family: 'task',
          register: 'task',
          cardinality: 'unbounded',
          clauseProvenance: {
            clause: 'Skráðu verkþátt.',
            instruction: 'Skráðu verkþátt.',
            start: 0,
            end: 16,
          },
        },
      ],
    });
    const res = await toolExecutor.execute(
      { name: 'create_task', args: { projectId: P1, title: 'Control' } } as any,
      {
        projectId: P1,
        projectScope: { kind: 'trusted', projectId: P1, projectName: 'Alpha' },
        mutationAuthority: authority,
      } as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasInvoked(['task:create'])).toBe(true);
  });
});

describe('the Rust background job keeps no direct CRUD executor', () => {
  const RUST = path.resolve(__dirname, '../../../src-tauri/src');
  const settings = fs.readFileSync(path.join(RUST, 'commands', 'settings.rs'), 'utf8');

  it('removed execute_crud_action entirely', () => {
    expect(settings).not.toMatch(/fn\s+execute_crud_action/);
  });

  it('has no live direct-Rust-CRUD call site (comments may explain the removal)', () => {
    const calls = settings
      .split('\n')
      .filter((l) => !l.trim().startsWith('//') && /execute_crud_action\s*\(/.test(l));
    expect(calls).toEqual([]);
  });

  it('forwards model-generated actions through the ONE trusted bridge', () => {
    expect(settings).toContain('renderer_bridge::execute_via_renderer');
  });
});
