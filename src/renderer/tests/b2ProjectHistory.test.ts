/**
 * B2 BLOCKER-02 — per-project conversation storage and history filtering.
 *
 * The global chat panel uses ONE conversation id across project pages. Before
 * this correction the stored transcript mixed every project's turns, so a
 * Project A message was replayed in a Project B cloud payload and a save in one
 * project overwrote the other project's history.
 *
 * `getContext` now reads a per-project row (with a one-time legacy fallback)
 * and filters by the project tag on each message. These tests drive the REAL
 * controller method with a mocked native conversation store.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const C = 'cccccccc-0000-4000-8000-00000000000c';

const rows = vi.hoisted(() => new Map<string, any>());
const failures = vi.hoisted(() => ({ save: false, clear: false }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string, args?: any) => {
      if (command === 'ai:getConversation') return rows.get(String(args)) ?? null;
      if (command === 'ai:saveConversation') {
        if (failures.save) throw new Error('injected durable save failure');
        const prev = rows.get(String(args?.id));
        rows.set(String(args?.id), {
          id: args?.id,
          projectId: args?.projectId ?? null,
          messages: Array.isArray(args?.messages) ? args.messages : [],
          ...(prev?.historySummary ? { historySummary: prev.historySummary } : {}),
        });
        return { success: true, id: args?.id };
      }
      if (command === 'ai:clearConversation') {
        if (failures.clear) throw new Error('injected durable clear failure');
        rows.delete(String(args));
        return true;
      }
      if (command === 'project:list') {
        return [
          { id: A, name: 'Alpha Conversation Project', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Conversation Project', projectNr: 'BRAVO-2' },
          { id: C, name: 'Charlie Conversation Project', projectNr: 'CHARLIE-3' },
        ];
      }
      if (command === 'project:get') {
        const id = typeof args === 'string' ? args : args?.id;
        const row = [
          { id: A, name: 'Alpha Conversation Project', projectNr: 'ALPHA-1' },
          { id: B, name: 'Bravo Conversation Project', projectNr: 'BRAVO-2' },
          { id: C, name: 'Charlie Conversation Project', projectNr: 'CHARLIE-3' },
        ].find((p) => p.id === id);
        return row ? { ...row, status: 'active', lifecycle: 'active', metadata: {} } : null;
      }
      if (
        command === 'task:list' ||
        command === 'risk:list' ||
        command === 'deliverable_list' ||
        command === 'rfi:list' ||
        command === 'co:list' ||
        command === 'coordinationMilestone:list' ||
        command === 'coordinationInterface:list' ||
        command === 'entity_link_list' ||
        command === 'meetingMinutes:list' ||
        command === 'note:list'
      ) {
        return [];
      }
      if (command === 'appState:get') return null;
      if (command === 'appState:set') return true;
      if (command === 'ai:listConversations' || command === 'agent_approval_list') return null;
      return null;
    }),
    listen: vi.fn(async () => () => {}),
  },
}));

import { agentController } from '../lib/agentController';

function message(content: string, projectId?: string) {
  return { role: 'user', kind: 'user', content, messageId: content, ...(projectId ? { projectId } : {}) };
}

beforeEach(() => {
  rows.clear();
  failures.save = false;
  failures.clear = false;
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  rows.set('main::' + A, {
    projectId: A,
    historySummary: 'A summary',
    messages: [message('A one', A), message('A two', A)],
  });
  rows.set('main::' + B, {
    projectId: B,
    historySummary: 'B summary',
    messages: [message('B one', B)],
  });
  // Legacy single row, written before per-project storage existed.
  rows.set('legacy', {
    projectId: A,
    historySummary: 'legacy summary',
    messages: [message('legacy A', A), message('legacy B', B), message('legacy untagged')],
  });
});

describe('B2 BLOCKER-02 — getContext is project-scoped', () => {
  it('loads only Project A’s stored transcript for Project A', async () => {
    const ctx = await agentController.getContext('main', A);
    expect(ctx.history.map((m) => m.content)).toEqual(['A one', 'A two']);
    expect(ctx.historyProjectId).toBe(A);
    expect(ctx.historySummary).toBe('A summary');
  });

  it('loads only Project B’s stored transcript for Project B', async () => {
    const ctx = await agentController.getContext('main', B);
    expect(ctx.history.map((m) => m.content)).toEqual(['B one']);
    expect(ctx.historyProjectId).toBe(B);
    expect(ctx.historySummary).toBe('B summary');
  });

  it('a legacy row is filtered; an untagged message is included only when the row’s project matches', async () => {
    const a = await agentController.getContext('legacy', A);
    expect(a.history.map((m) => m.content)).toEqual(['legacy A', 'legacy untagged']);
    const b = await agentController.getContext('legacy', B);
    expect(b.history.map((m) => m.content)).toEqual(['legacy B']);
    const c = await agentController.getContext('legacy', C);
    expect(c.history).toEqual([]);
  });
});

describe('B2 RESIDUAL-01 — clearing ONE conversation identity', () => {
  it('clear Project A leaves B, the portfolio row and the legacy row intact', async () => {
    rows.set('main', {
      projectId: null,
      messages: [message('portfolio one')],
    });

    await agentController.clearContext('main', A);

    // A is durably EMPTY (the tombstone stops the legacy fallback).
    expect(rows.get('main::' + A)?.messages).toEqual([]);
    // B and the portfolio are untouched.
    expect(rows.get('main::' + B)?.messages.map((m: any) => m.content)).toEqual(['B one']);
    expect(rows.get('main')?.messages.map((m: any) => m.content)).toEqual(['portfolio one']);
    // The legacy/base transcript is NOT deleted or rewritten.
    expect(rows.get('legacy')?.messages.map((m: any) => m.content)).toEqual([
      'legacy A',
      'legacy B',
      'legacy untagged',
    ]);

    const a = await agentController.getContext('main', A);
    expect(a.history).toEqual([]);
    const b = await agentController.getContext('main', B);
    expect(b.history.map((m) => m.content)).toEqual(['B one']);
    const portfolio = await agentController.getContext('main');
    expect(portfolio.history.map((m) => m.content)).toEqual(['portfolio one']);
  });

  it('clearing a project whose transcript came from the legacy row does not resurrect it', async () => {
    // No project-specific row yet: the A view comes from the legacy base row.
    const before = await agentController.getContext('legacy', A);
    expect(before.history.map((m) => m.content)).toEqual(['legacy A', 'legacy untagged']);

    await agentController.clearContext('legacy', A);

    // The legacy row itself is preserved...
    expect(rows.get('legacy')?.messages.map((m: any) => m.content)).toEqual([
      'legacy A',
      'legacy B',
      'legacy untagged',
    ]);
    // ...but the cleared project's view is now empty, not the old fallback.
    const after = await agentController.getContext('legacy', A);
    expect(after.history).toEqual([]);
    // A different project still reads its own legacy messages.
    const b = await agentController.getContext('legacy', B);
    expect(b.history.map((m) => m.content)).toEqual(['legacy B']);
  });

  it('portfolio clear removes the base row only, never a project transcript', async () => {
    await agentController.clearContext('main');
    expect(rows.has('main')).toBe(false);
    expect(rows.get('main::' + A)?.messages).toHaveLength(2);
    expect(rows.get('main::' + B)?.messages).toHaveLength(1);
  });
});

describe('M1 closeout - a failed durable clear is a failure', () => {
  it('a project clear rejection propagates, preserves the transcript and writes no local success marker', async () => {
    localStorage.setItem(
      'conversation_main::' + A,
      JSON.stringify({ history: [message('LOCAL A', A)], projectId: A })
    );
    failures.save = true;

    await expect(agentController.clearContext('main', A)).rejects.toThrow(
      /could not be cleared/i
    );

    expect(rows.get('main::' + A)?.messages.map((m: any) => m.content)).toEqual([
      'A one',
      'A two',
    ]);
    // The local mirror was not replaced by an empty "cleared" marker.
    expect(JSON.parse(localStorage.getItem('conversation_main::' + A)!).history).toHaveLength(1);
    // A reload sees the same conversation, not an empty one.
    const after = await agentController.getContext('main', A);
    expect(after.history.map((m) => m.content)).toEqual(['A one', 'A two']);
  });

  it('a portfolio clear rejection propagates and keeps the base row', async () => {
    rows.set('main', { projectId: null, messages: [message('portfolio one')] });
    failures.clear = true;

    await expect(agentController.clearContext('main')).rejects.toThrow(/could not be cleared/i);
    expect(rows.get('main')?.messages.map((m: any) => m.content)).toEqual(['portfolio one']);
  });

  it('a retry after a failed clear succeeds and persists the tombstone', async () => {
    failures.save = true;
    await expect(agentController.clearContext('main', A)).rejects.toThrow();
    failures.save = false;

    await agentController.clearContext('main', A);
    expect(rows.get('main::' + A)?.messages).toEqual([]);
    expect(JSON.parse(localStorage.getItem('conversation_main::' + A)!).history).toEqual([]);
    const after = await agentController.getContext('main', A);
    expect(after.history).toEqual([]);
  });

  it('a context loaded before a clear cannot resurrect the cleared transcript', async () => {
    const stale = await agentController.getContext('main', A);
    await agentController.clearContext('main', A);

    stale.history.push(message('LATE SAVE FROM A STOPPED TURN', A));
    await (agentController as any).saveContext(stale);

    expect(rows.get('main::' + A)?.messages).toEqual([]);
    const after = await agentController.getContext('main', A);
    expect(after.history).toEqual([]);
  });
});

describe('M2 closeout - conversation identity agrees with storage', () => {
  it('an explicit portfolio context reads and writes the base row while tagging the effective project', async () => {
    rows.set('main', {
      projectId: null,
      messages: [message('PORTFOLIO HISTORY'), message('B TURN', B)],
    });

    const context = await agentController.getContext('main', B, null);
    // The portfolio conversation is displayed whole; its entries keep their own tags.
    expect(context.history.map((m) => m.content)).toEqual(['PORTFOLIO HISTORY', 'B TURN']);
    context.history.push(message('B ANSWER', B));
    await (agentController as any).saveContext(context);

    expect(rows.get('main')?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO HISTORY',
      'B TURN',
      'B ANSWER',
    ]);
    expect(rows.get('main')?.messages.find((m: any) => m.content === 'B ANSWER')?.projectId).toBe(B);
    // The ROW is still the portfolio conversation, not a Project B row.
    expect(rows.get('main')?.projectId).toBeNull();
    // It did not silently move the turn into Project B's transcript.
    expect(rows.get('main::' + B)?.messages.map((m: any) => m.content)).toEqual(['B one']);
  });

  it('a named-project turn from the portfolio is saved to the displayed portfolio transcript, tagged to that project', async () => {
    rows.set('main', {
      projectId: null,
      messages: [message('PORTFOLIO HISTORY')],
    });

    const chunks: any[] = [];
    for await (const chunk of agentController.processMessageStream(
      'Hvað er staðan í Bravo Conversation Project?',
      {
        userMessage: 'Hvað er staðan í Bravo Conversation Project?',
        conversationId: 'main',
        projectId: undefined,
        conversationProjectId: null,
        cloudConsentSurface: 'headless',
      }
    )) {
      chunks.push(chunk);
    }

    const final = chunks.find((c) => typeof c === 'object' && c && c.content);
    expect(final?.content).toBeTruthy();
    // The displayed portfolio conversation received the turn...
    const base = rows.get('main');
    expect(base?.projectId).toBeNull();
    expect(base?.messages.map((m: any) => m.content)).toEqual([
      'PORTFOLIO HISTORY',
      'Hvað er staðan í Bravo Conversation Project?',
      expect.any(String),
    ]);
    // ...tagged with the effective project, so egress can scope it later.
    expect(base?.messages[1]?.projectId).toBe(B);
    expect(base?.messages[2]?.projectId).toBe(B);
    // The project's own transcript was not touched.
    expect(rows.get('main::' + B)?.messages.map((m: any) => m.content)).toEqual(['B one']);
  });

  it('a named project different from the displayed project is refused before any save', async () => {
    const chunks: any[] = [];
    for await (const chunk of agentController.processMessageStream(
      'Hvað er staðan í Bravo Conversation Project?',
      {
        userMessage: 'Hvað er staðan í Bravo Conversation Project?',
        conversationId: 'main',
        projectId: A,
        conversationProjectId: A,
        cloudConsentSurface: 'headless',
      }
    )) {
      chunks.push(chunk);
    }

    const final = chunks.find((c) => typeof c === 'object' && c && c.content);
    expect(final?.content).toContain('Alpha Conversation Project');
    expect(final?.content).toContain('Bravo Conversation Project');
    expect(final?.content).toContain('Nothing was changed.');
    expect(final?.metadata?.notApplied).toBe(true);
    expect(final?.metadata?.conversationScopeMismatch).toBe(true);
    // Nothing was written to either transcript.
    expect(rows.get('main::' + A)?.messages).toHaveLength(2);
    expect(rows.get('main::' + B)?.messages.map((m: any) => m.content)).toEqual(['B one']);
  });
});
