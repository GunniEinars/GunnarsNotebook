/**
 * ATLAS RUNTIME STAGE 6 — PHASE 3: THE MEMORY TOOLS.
 *
 * Drives the REAL `toolExecutor.execute()` for `list_memories`,
 * `promote_memory` and `retract_memory` through a mock that mirrors the Rust
 * commands. Proves the tool contract: read-only listing, exact-source promotion,
 * fail-closed refusals, idempotency, retraction, and — critically — that the
 * autonomous loop has NO path to either write.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AUTONOMOUS_TOOL_WHITELIST } from '../lib/autonomousAgent/types';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

const h = vi.hoisted(() => {
  const rows = new Map<string, any>();
  const conversations = new Map<string, any>();
  const communications = new Map<string, any>();
  let seq = 0;
  const invoke = vi.fn(async (command: string, args: any): Promise<unknown> => {
    switch (command) {
      case 'project:list':
        return [
          { id: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Project A' },
          { id: 'bbbbbbbb-2222-4222-8222-222222222222', name: 'Project B' },
        ];
      case 'project:get':
        return { id: args, name: 'Project A', lifecycle: 'active', status: 'active' };
      case 'assertion_create': {
        const data = args?.data ?? {};
        const existing = [...rows.values()].find((r) => r.dedupeKey === data.dedupeKey);
        if (existing) return { ...existing };
        const now = Date.now();
        seq += 1;
        const row = {
          id: `asm-${seq}`,
          scope: data.scope,
          projectId: data.scope === 'global' ? null : (data.projectId ?? null),
          content: data.content,
          origin: data.origin,
          sourceClass: data.origin === 'user_manual' ? 'unknown' : (data.sourceClass ?? 'unknown'),
          evidenceBasis: data.origin === 'user_manual' ? 'reported_information' : (data.evidenceBasis ?? 'unknown'),
          epistemic: data.origin === 'user_manual' ? 'unknown' : (data.epistemic ?? 'unknown'),
          currentness: data.origin === 'user_manual' ? 'unknown' : (data.currentness ?? 'unknown'),
          status: 'active',
          replacesId: data.replacesId ?? null,
          dedupeKey: data.dedupeKey,
          originSourceType: data.originSourceType ?? null,
          originSourceId: data.originSourceId ?? null,
          originSourceRevision: data.originSourceRevision ?? null,
          originExcerpt: data.originExcerpt ?? null,
          promotedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        rows.set(row.id, row);
        return { ...row };
      }
      case 'assertion_get':
        return rows.get(args?.id) ? { ...rows.get(args.id) } : null;
      case 'assertion_get_by_dedupe':
        return [...rows.values()].find((r) => r.dedupeKey === args?.dedupeKey) ?? null;
      case 'assertion_retract': {
        const row = rows.get(args?.id);
        if (!row) throw new Error('no assertion with that id');
        row.status = 'retracted';
        row.currentness = 'unknown';
        return { ...row };
      }
      case 'assertion_list': {
        let list = [...rows.values()];
        if (args?.projectId) list = list.filter((r) => r.projectId === args.projectId);
        else list = [];
        return list.filter((r) => (args?.includeRetracted ? true : r.status === 'active'));
      }
      case 'ai:getConversation':
        return conversations.get(args);
      case 'communication_get':
        return communications.get(args?.id) ?? null;
      default:
        return null;
    }
  });
  return { rows, conversations, communications, invoke, reset: () => { rows.clear(); seq = 0; } };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => h.invoke(c, a), listen: async () => () => {} },
}));

const run = async (
  name: string,
  args: Record<string, unknown>,
  context?: Record<string, unknown>,
) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['promote_memory', 'retract_memory']),
    ...(context ?? {}),
  });
};

beforeEach(() => {
  h.reset();
  h.invoke.mockClear();
  h.conversations.clear();
  h.communications.clear();
  h.conversations.set('conv-1', {
    projectId: PROJECT_A,
    messages: [
      { messageId: 'm0', role: 'user', content: 'All four V02 openings are new.' },
      { messageId: 'm1', role: 'assistant', content: 'Understood.' },
    ],
  });
  h.communications.set('comm-1', {
    id: 'comm-1',
    projectId: PROJECT_A,
    subject: 'Burðarveggur',
    analysis: { summary: 'Staðfest að burðarveggur sé óbreyttur.' },
    bodyText: 'Sjá viðhengi.',
  });
});

describe('Stage 6 — list_memories is read-only (§26)', () => {
  it('lists a project\'s memories without writing anything', async () => {
    await run('promote_memory', { sourceType: 'communication', sourceId: 'comm-1', projectId: PROJECT_A, scope: 'project' });
    h.invoke.mockClear();

    const res = await run('list_memories', { projectId: PROJECT_A });
    expect(res.content).toContain('Burðarveggur');
    expect(res.content).toContain('[id:asm-1]');
    const wrote = h.invoke.mock.calls.filter(([c]) =>
      ['assertion_create', 'assertion_retract'].includes(c as string),
    );
    expect(wrote).toEqual([]);
  });

  it('returns an honest empty result for a project with nothing remembered', async () => {
    const res = await run('list_memories', { projectId: PROJECT_B });
    expect(res.content.toLowerCase()).toContain('no durable memories');
  });
});

describe('Stage 6 — promote_memory requires a real source (§27–§31)', () => {
  it('refuses without an explicit source identity', async () => {
    const res = await run('promote_memory', { sourceType: 'communication', projectId: PROJECT_A });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content.toLowerCase()).toContain('nothing was changed');
    expect(h.rows.size).toBe(0);
  });

  it('refuses an unresolved source', async () => {
    const res = await run('promote_memory', { sourceType: 'communication', sourceId: 'ghost', projectId: PROJECT_A });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content.toLowerCase()).toContain('nothing was changed');
    expect(h.rows.size).toBe(0);
  });

  it('refuses a foreign-project source', async () => {
    const res = await run('promote_memory', {
      sourceType: 'conversation',
      sourceId: 'conv-1',
      sourceMessageId: 'm0',
      projectId: PROJECT_B,
      scope: 'project',
    });
    expect(res.metadata?.notApplied).toBe(true);
    expect(h.rows.size).toBe(0);
  });

  it('promotes an exact source and copies its semantics', async () => {
    const res = await run('promote_memory', {
      sourceType: 'conversation',
      sourceId: 'conv-1',
      sourceMessageId: 'm0',
      projectId: PROJECT_A,
      scope: 'project',
    });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toContain('[id:asm-1]');
    expect(res.content).toContain('conversation');
    expect(h.rows.get('asm-1')?.evidenceBasis).toBe('user_confirmation');
    expect(h.rows.get('asm-1')?.epistemic).toBe('confirmed');
    expect(h.rows.get('asm-1')?.currentness).toBe('unknown');
  });

  it('is idempotent for an exact re-promotion', async () => {
    const first = await run('promote_memory', { sourceType: 'communication', sourceId: 'comm-1', projectId: PROJECT_A });
    const second = await run('promote_memory', { sourceType: 'communication', sourceId: 'comm-1', projectId: PROJECT_A });
    expect(first.content).toContain('Remembered');
    expect(second.content).toContain('Already remembered');
    expect(h.rows.size).toBe(1);
  });
});

describe('Stage 6 — current-turn conversation promotion defaults by identity (B2)', () => {
  it("uses THIS turn's active user message when no sourceMessageId is supplied", async () => {
    h.conversations.set('conv-1', {
      projectId: PROJECT_A,
      messages: [
        { messageId: 'm-old', role: 'user', content: 'An older, stale claim that must never be promoted.' },
        { messageId: 'm-current', role: 'user', content: 'All four V02 openings are new.' },
      ],
    });
    const res = await run(
      'promote_memory',
      { sourceType: 'conversation', sourceId: 'conv-1', projectId: PROJECT_A, scope: 'project' },
      { sessionId: 'conv-1', activeUserMessageId: 'm-current' },
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toContain('Remembered [id:asm-1]');
    const row = h.rows.get('asm-1');
    // The EXACT current message resolved — canonical content, stable identity,
    // never the earlier turn and never an array index.
    expect(row?.content).toBe('All four V02 openings are new');
    expect(row?.originSourceRevision).toBe('m-current');
    expect(row?.content).not.toContain('older');
    expect(h.rows.size).toBe(1);
  });

  it('fails closed when neither an active message id nor an explicit sourceMessageId exists', async () => {
    const res = await run(
      'promote_memory',
      { sourceType: 'conversation', sourceId: 'conv-1', projectId: PROJECT_A, scope: 'project' },
      { sessionId: 'conv-1' },
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content.toLowerCase()).toContain('nothing was changed');
    expect(h.rows.size).toBe(0);
  });
});

describe('Stage 6 — retract_memory (§32–§33)', () => {
  it('refuses an unknown id', async () => {
    const res = await run('retract_memory', { id: 'ghost' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content.toLowerCase()).toContain('nothing was changed');
  });

  it('retracts an active assertion on the same row', async () => {
    await run('promote_memory', { sourceType: 'communication', sourceId: 'comm-1', projectId: PROJECT_A });
    const res = await run('retract_memory', { id: 'asm-1' });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(h.rows.get('asm-1')?.status).toBe('retracted');
    expect(h.rows.get('asm-1')?.currentness).toBe('unknown');
    // And the default listing no longer shows it.
    const list = await run('list_memories', { projectId: PROJECT_A });
    expect(list.content).not.toContain('asm-1');
  });
});

describe('Stage 6 — no autonomous memory writes (§14/§34)', () => {
  it('the autonomous loop whitelist contains neither write tool', () => {
    expect(AUTONOMOUS_TOOL_WHITELIST.has('promote_memory' as never)).toBe(false);
    expect(AUTONOMOUS_TOOL_WHITELIST.has('retract_memory' as never)).toBe(false);
  });

  it('both writes are classified as writes by the one predicate', async () => {
    const { isWriteOperationName } = await import('../lib/writePredicate');
    expect(isWriteOperationName('promote_memory')).toBe(true);
    expect(isWriteOperationName('retract_memory')).toBe(true);
    expect(isWriteOperationName('list_memories')).toBe(false);
  });
});

describe('Stage 6 — the application result reflects actual DB state (§35)', () => {
  it('reads back the stored row the tool reported', async () => {
    const res = await run('promote_memory', { sourceType: 'communication', sourceId: 'comm-1', projectId: PROJECT_A });
    const match = /\[id:(asm-\d+)\]/.exec(res.content);
    expect(match).not.toBeNull();
    const stored = h.rows.get(match![1]);
    expect(stored).toBeTruthy();
    expect(stored.origin).toBe('user_promoted');
    expect(stored.projectId).toBe(PROJECT_A);
  });
});
