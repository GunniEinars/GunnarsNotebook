/**
 * CONVERSATION HISTORY INTEGRITY — the ONE ATLAS daily-use P0.
 *
 * The daily-use acceptance reproduced three defects in the DURABLE transcript:
 *
 *   • a project conversation's first save COPIED every portfolio message that
 *     merely named that project into the project row (Alpha inherited 6 of 6);
 *   • the post-response "history compression" saved the SHORTENED array as the
 *     whole conversation, so the portfolio went 8 messages → 4;
 *   • the transcript was written from the project-FILTERED model view.
 *
 * These tests drive the REAL `agentController` persistence boundary against an
 * in-memory stand-in for `ai_conversations` and assert on the stored rows and
 * their ordered `messageId`s — never on UI text and never on source shape.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const C = 'cccccccc-0000-4000-8000-00000000000c';
const CONV = 'main';
const PORTFOLIO_ROW = CONV;
const ALPHA_ROW = `${CONV}::${A}`;
const BRAVO_ROW = `${CONV}::${B}`;
const NOTEBOOK = 'nb_one_atlas';
const NOTEBOOK_ALPHA_ROW = `${NOTEBOOK}::${A}`;

const MEETING = 'meeting-1';

const state = vi.hoisted(() => ({
  rows: new Map<string, any>(),
  meetings: [] as any[],
  failSave: false,
  failClear: false,
}));

const PROJECTS = [
  { id: A, name: 'Project Alpha', projectNr: 'ALPHA-1' },
  { id: B, name: 'Project Bravo', projectNr: 'BRAVO-2' },
  { id: C, name: 'Project Charlie', projectNr: 'CHARLIE-3' },
];

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    switch (command) {
      case 'ai:getConversation':
        return state.rows.get(String(args)) ?? null;
      case 'ai:saveConversation': {
        if (state.failSave) throw new Error('injected durable save failure');
        const id = String(args?.id);
        state.rows.set(id, {
          id,
          projectId: args?.projectId ?? null,
          messages: Array.isArray(args?.messages) ? args.messages : [],
        });
        return { success: true, id };
      }
      case 'ai:clearConversation':
        if (state.failClear) throw new Error('injected durable clear failure');
        state.rows.delete(String(args));
        return true;
      case 'project:list':
        return PROJECTS;
      case 'project:get': {
        const id = typeof args === 'string' ? args : args?.id;
        const row = PROJECTS.find((p) => p.id === id);
        return row ? { ...row, status: 'active', lifecycle: 'active', metadata: {} } : null;
      }
      case 'meetingMinutes:list':
        return state.meetings;
      case 'settings:get':
        return { aiProvider: 'ollama', cloudProvider: 'openrouter' };
      case 'ai:llamacppHealth':
        return { healthy: true, backend: 'llamacpp' };
      case 'task:list':
      case 'risk:list':
      case 'rfi:list':
      case 'co:list':
      case 'deliverable_list':
      case 'coordinationMilestone:list':
      case 'coordinationInterface:list':
      case 'entity_link_list':
      case 'agent_approval_list':
      case 'ingestJob:list':
      case 'appState:get':
        return [];
      default:
        return null;
    }
  })
);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke, listen: async () => () => {} },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => false,
    getModel: () => 'local-model',
    getProvider: () => 'ollama',
    getProviderName: () => 'ollama',
    async *streamChat() {
      yield 'ANSWER';
    },
    async chat() {
      return { response: 'ANSWER', content: 'ANSWER', model: 'local-model' };
    },
  };
  return {
    getCloudService: () => service,
    getCloudServiceWithFallback: () => service,
    createCloudServiceFor: () => service,
    initCloudServicesFromDB: vi.fn(async () => undefined),
    setCachedCloudProvider: vi.fn(),
  };
});

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    executeChatRequest: vi.fn(async () => ({
      content: 'ANSWER',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
  },
}));

import { agentController } from '../lib/agentController';

const row = (storageId: string) => state.rows.get(storageId);
const ids = (storageId: string) =>
  (row(storageId)?.messages ?? []).map((m: any) => m.messageId);
const contents = (storageId: string) =>
  (row(storageId)?.messages ?? []).map((m: any) => String(m.content));

/** One real turn through the REAL controller. */
async function turn(
  text: string,
  opts: {
    conversationId?: string;
    projectId?: string;
    conversationProjectId?: string | null;
  } = {}
) {
  const conversationId = opts.conversationId ?? CONV;
  const chunks: any[] = [];
  for await (const chunk of agentController.processMessageStream(text, {
    userMessage: text,
    conversationId,
    cloudConsentSurface: 'headless',
    ...(opts.projectId ? { projectId: opts.projectId } : {}),
    ...(opts.conversationProjectId !== undefined
      ? { conversationProjectId: opts.conversationProjectId }
      : {}),
  } as any)) {
    chunks.push(chunk);
  }
  return chunks.find((c) => typeof c === 'object' && c && typeof c.content === 'string');
}

/** The portfolio chat: no project on screen, explicit portfolio conversation. */
const portfolioTurn = (text: string) =>
  turn(text, { projectId: undefined, conversationProjectId: null });
/** A project page: the project is both displayed and effective. */
const projectTurn = (text: string, projectId: string) =>
  turn(text, { projectId, conversationProjectId: projectId });

beforeEach(() => {
  state.rows.clear();
  state.meetings = [
    {
      id: MEETING,
      projectId: A,
      title: 'Project Alpha kickoff',
      date: '2026-11-05',
      summary: 'kickoff',
      data: {
        items: [
          {
            id: 'i-1',
            itemNo: '1',
            content: 'Tryggja brunahólfun í kjallara',
            actionBy: 'Anna Jónsdóttir',
            dateRequired: '',
          },
        ],
      },
    },
  ];
  state.failSave = false;
  state.failClear = false;
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
});

describe('1. portfolio → Alpha → portfolio keeps each conversation distinct', () => {
  it('a project conversation inherits NOTHING from the portfolio', async () => {
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    await portfolioTurn('Hvað er staðan í Project Alpha?');

    const portfolioIds = ids(PORTFOLIO_ROW);
    expect(portfolioIds).toHaveLength(6);

    await projectTurn('Hvað er staðan í Project Alpha?', A);
    expect(ids(ALPHA_ROW)).toHaveLength(2);
    // Not one portfolio message was copied into the project conversation.
    for (const id of ids(ALPHA_ROW)) expect(portfolioIds).not.toContain(id);
    // The portfolio itself was not touched by the project turn.
    expect(ids(PORTFOLIO_ROW)).toEqual(portfolioIds);

    await portfolioTurn('Hvað er staðan í Project Alpha?');
    // The portfolio kept every earlier message, in order, and appended the turn.
    expect(ids(PORTFOLIO_ROW)).toEqual(expect.arrayContaining(portfolioIds));
    expect(ids(PORTFOLIO_ROW)).toHaveLength(8);
    expect(ids(PORTFOLIO_ROW).slice(0, 6)).toEqual(portfolioIds);
  });

  it('the portfolio row owns its messages even when a turn names a project', async () => {
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    const stored = row(PORTFOLIO_ROW);
    expect(stored.projectId).toBeNull();
    expect(stored.messages).toHaveLength(2);
    // The EFFECTIVE project tag is Alpha; the durable owner is the portfolio.
    for (const message of stored.messages) {
      expect(message.projectId).toBe(A);
      expect(message.conversationProjectId).toBeNull();
    }
  });
});

describe('2. the meeting-review handoff persists normally in the owning conversation', () => {
  it('a portfolio handoff turn is written to the portfolio, with its metadata', async () => {
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    const before = ids(PORTFOLIO_ROW);

    const response = await portfolioTurn(
      'Review the latest meeting minutes for Project Alpha and show me the task proposals.'
    );
    expect(response?.metadata?.meetingReview).toBe(true);
    expect(response?.metadata?.notApplied).toBe(true);

    const stored = row(PORTFOLIO_ROW);
    expect(stored.messages).toHaveLength(before.length + 2);
    expect(ids(PORTFOLIO_ROW).slice(0, before.length)).toEqual(before);
    const assistant = stored.messages[stored.messages.length - 1];
    expect(assistant.role).toBe('assistant');
    // The deterministic handoff metadata survives the durable write.
    expect(
      assistant.metadata?.meetingReview === true ||
        assistant.metadata?.meetingReviewHandoff !== undefined ||
        assistant.metadata?.meetingReviewUnavailable !== undefined
    ).toBe(true);
    // No project conversation was created by a portfolio turn.
    expect(row(ALPHA_ROW)).toBeUndefined();
  });

  it('the same handoff from the Alpha page lands in the Alpha conversation', async () => {
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    await projectTurn(
      'Review the latest meeting minutes for Project Alpha and show me the task proposals.',
      A
    );
    expect(row(ALPHA_ROW).messages).toHaveLength(4);
    expect(row(PORTFOLIO_ROW)).toBeUndefined();
    for (const message of row(ALPHA_ROW).messages) {
      expect(message.conversationProjectId).toBe(A);
    }
  });
});

describe('3. Alpha → Bravo → Alpha restores each conversation', () => {
  it('each conversation keeps its own ordered identities', async () => {
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    const alphaIds = ids(ALPHA_ROW);
    await projectTurn('Hvað er staðan í Project Bravo?', B);
    const bravoIds = ids(BRAVO_ROW);
    await projectTurn('Hvað er staðan í Project Alpha?', A);

    expect(ids(ALPHA_ROW).slice(0, alphaIds.length)).toEqual(alphaIds);
    expect(ids(ALPHA_ROW)).toHaveLength(4);
    expect(ids(BRAVO_ROW)).toEqual(bravoIds);
    for (const id of bravoIds) expect(alphaIds).not.toContain(id);

    const reloadedAlpha = await agentController.getContext(CONV, A, A);
    expect(reloadedAlpha.history.map((m) => m.messageId)).toEqual(ids(ALPHA_ROW));
  });
});

describe('4. a portfolio turn mentioning a project does not move the conversation', () => {
  it('the turn is visible in the portfolio and invisible to the project conversation', async () => {
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    const alphaIds = ids(ALPHA_ROW);

    await portfolioTurn('Hvað er staðan í Project Alpha?');
    expect(row(PORTFOLIO_ROW).projectId).toBeNull();
    expect(ids(PORTFOLIO_ROW)).toHaveLength(2);

    const portfolio = await agentController.getContext(CONV, undefined, null);
    expect(portfolio.history).toHaveLength(2);
    const alpha = await agentController.getContext(CONV, A, A);
    expect(alpha.history.map((m) => m.messageId)).toEqual(alphaIds);
  });
});

describe('5. global and notebook identities never share a transcript', () => {
  it('the notebook conversation for a project is a different row from the global one', async () => {
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    await turn('Hvað er staðan í Project Alpha?', {
      conversationId: NOTEBOOK,
      projectId: A,
      conversationProjectId: A,
    });

    expect(ids(ALPHA_ROW)).toHaveLength(2);
    expect(ids(NOTEBOOK_ALPHA_ROW)).toHaveLength(2);
    for (const id of ids(NOTEBOOK_ALPHA_ROW)) expect(ids(ALPHA_ROW)).not.toContain(id);
    expect((await agentController.getContext(NOTEBOOK, A, A)).history).toHaveLength(2);
    expect((await agentController.getContext(CONV, A, A)).history).toHaveLength(2);
  });
});

describe('6. a durable row is the restart truth', () => {
  it('reloading a conversation returns exactly the stored message identities', async () => {
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    await portfolioTurn('Hvað er staðan í Project Bravo?');
    const stored = ids(PORTFOLIO_ROW);

    const reloaded = await agentController.getContext(CONV, undefined, null);
    expect(reloaded.history.map((m) => m.messageId)).toEqual(stored);
    expect(reloaded.history.map((m) => m.content)).toEqual(contents(PORTFOLIO_ROW));
  });
});

describe('7. no message is ever duplicated across conversations', () => {
  it('every stored message id is unique across every row', async () => {
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    await portfolioTurn('Hvað er staðan í Project Bravo?');
    await projectTurn('Hvað er staðan í Project Bravo?', B);
    await projectTurn('Hvað er staðan í Project Charlie?', C);

    const all = [...state.rows.values()].flatMap((r) => r.messages.map((m: any) => m.messageId));
    expect(all.length).toBeGreaterThan(0);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('8. a longer conversation is never truncated on save', () => {
  it('the model-window threshold does not delete durable messages', async () => {
    for (let i = 0; i < 5; i += 1) {
      await portfolioTurn('Hvað er staðan í Project Alpha?');
    }
    const stored = ids(PORTFOLIO_ROW);
    // 5 turns × 2 entries. The pre-fix "compression" cut this to 4 on the
    // fifth turn, which is exactly the reported 8 → 4.
    expect(stored).toHaveLength(10);
    expect(new Set(stored).size).toBe(10);

    await portfolioTurn('Hvað er staðan í Project Alpha?');
    expect(ids(PORTFOLIO_ROW).slice(0, 10)).toEqual(stored);
    expect(ids(PORTFOLIO_ROW)).toHaveLength(12);
  });
});

describe('9. a delayed save cannot replace a newer transcript', () => {
  it('a late write appends to the CURRENT row instead of overwriting it', async () => {
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    await portfolioTurn('Hvað er staðan í Project Bravo?');
    const current = ids(PORTFOLIO_ROW);
    expect(current).toHaveLength(4);

    // A save that belonged to an earlier state of this conversation arrives
    // late, after two turns have already been written.
    await (agentController as any).appendTurnEntries(
      { conversationId: CONV, projectId: undefined },
      [
        {
          role: 'user',
          kind: 'user',
          content: 'STALE DELAYED TURN',
          messageId: 'msg_stale_delayed_turn',
          projectId: undefined,
        },
      ],
      undefined
    );

    const after = row(PORTFOLIO_ROW).messages;
    // Nothing was lost, and the newer turns are still there in order.
    expect(after.map((m: any) => m.messageId).slice(0, 4)).toEqual(current);
    expect(after.map((m: any) => m.messageId)).toContain('msg_stale_delayed_turn');
    expect(after).toHaveLength(5);
    // The late write went to its OWN conversation only.
    expect(row(ALPHA_ROW)?.messages ?? []).toHaveLength(0);
  });

  it('re-saving the same turn is idempotent', async () => {
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    const stored = ids(PORTFOLIO_ROW);
    const entry = row(PORTFOLIO_ROW).messages[0];
    await (agentController as any).appendTurnEntries(
      { conversationId: CONV, projectId: undefined },
      [entry],
      undefined
    );
    expect(ids(PORTFOLIO_ROW)).toEqual(stored);
  });
});

describe('10. an explicit Clear is final for that conversation only', () => {
  it('clearing a project conversation leaves the portfolio and the other project intact', async () => {
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    await projectTurn('Hvað er staðan í Project Bravo?', B);

    await agentController.clearContext(CONV, A);
    expect(row(ALPHA_ROW).messages).toEqual([]);
    expect(row(PORTFOLIO_ROW).messages).toHaveLength(2);
    expect(row(BRAVO_ROW).messages).toHaveLength(2);

    // A turn after the clear starts a clean conversation — nothing resurrected.
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    expect(row(ALPHA_ROW).messages).toHaveLength(2);
    expect((await agentController.getContext(CONV, A, A)).history).toHaveLength(2);
  });

  it('a cleared conversation stays cleared when the portfolio is used next', async () => {
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    await agentController.clearContext(CONV, A);
    await portfolioTurn('Hvað er staðan í Project Alpha?');
    expect(row(ALPHA_ROW).messages).toEqual([]);
  });
});

describe('11. a failed durable clear keeps the history', () => {
  it('the rejection propagates and the transcript is still there', async () => {
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    state.failSave = true;

    await expect(agentController.clearContext(CONV, A)).rejects.toThrow(/could not be cleared/i);
    expect(row(ALPHA_ROW).messages).toHaveLength(2);
    expect((await agentController.getContext(CONV, A, A)).history).toHaveLength(2);
  });

  it('a retry after the failure succeeds and leaves the tombstone', async () => {
    await projectTurn('Hvað er staðan í Project Alpha?', A);
    state.failSave = true;
    await expect(agentController.clearContext(CONV, A)).rejects.toThrow();
    state.failSave = false;

    await agentController.clearContext(CONV, A);
    expect(row(ALPHA_ROW).messages).toEqual([]);
    expect((await agentController.getContext(CONV, A, A)).history).toEqual([]);
  });
});

describe('12. a completed turn persists its response and its message identity', () => {
  it('the durable rows carry the ids the response published', async () => {
    const response = await portfolioTurn('Hvað er staðan í Project Alpha?');
    expect(response?.content).toBeTruthy();

    const stored = row(PORTFOLIO_ROW).messages;
    expect(stored).toHaveLength(2);
    expect(stored[0].role).toBe('user');
    expect(stored[1].role).toBe('assistant');
    expect(String(stored[1].content).trim().length).toBeGreaterThan(0);
    // The response's published ids ARE the durable rows' ids — the contract the
    // mounted surface reconciles its optimistic bubble against.
    expect(response?.metadata?.turnMessageIds?.userMessageId).toBe(stored[0].messageId);
    expect(response?.metadata?.turnMessageIds?.assistantMessageId).toBe(stored[1].messageId);
  });

  it('the deterministic handoff metadata is persisted with the answer', async () => {
    await portfolioTurn(
      'Review the latest meeting minutes for Project Alpha and show me the task proposals.'
    );
    const stored = row(PORTFOLIO_ROW).messages;
    const assistant = stored[stored.length - 1];
    expect(assistant.metadata?.meetingReview).toBe(true);
    expect(assistant.metadata?.notApplied).toBe(true);
  });
});

describe('ownership gate — a legacy (unstamped) row still reads per project', () => {
  it('unowned messages keep the historical tagged rule; owned ones never cross', async () => {
    state.rows.set('legacy', {
      projectId: A,
      messages: [
        { role: 'user', content: 'legacy A', messageId: 'legacy-a', projectId: A },
        { role: 'user', content: 'legacy B', messageId: 'legacy-b', projectId: B },
        { role: 'user', content: 'legacy untagged', messageId: 'legacy-u' },
      ],
    });
    const a = await agentController.getContext('legacy', A, A);
    expect(a.history.map((m) => m.content)).toEqual(['legacy A', 'legacy untagged']);
    const b = await agentController.getContext('legacy', B, B);
    expect(b.history.map((m) => m.content)).toEqual(['legacy B']);

    // A portfolio-owned message in the base row is never offered to a project,
    // even though its effective tag names that project.
    state.rows.set('main', {
      projectId: null,
      messages: [
        {
          role: 'user',
          content: 'PORTFOLIO TURN ABOUT ALPHA',
          messageId: 'owned-portfolio',
          projectId: A,
          conversationProjectId: null,
        },
      ],
    });
    const project = await agentController.getContext('main', A, A);
    expect(project.history).toEqual([]);
  });
});
