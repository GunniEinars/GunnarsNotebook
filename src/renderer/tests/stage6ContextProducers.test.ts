/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2: CROSS-CONTEXT IS REMOVED, NOT RENAMED.
 *
 * FROZEN CONTRACT (architecture §6 "H", §13, §27, Correction 18):
 *   Raw global cross-conversation prose (`sharedContext` for message text /
 *   `getContextSummary` / global `getRecentMessages`) is NOT an ambient prompt
 *   producer. Continuity is scoped to the current conversation and the effective
 *   project; there is no global recent-conversation injection.
 *
 * The distinction that matters:
 *   • the user's CURRENT visible conversation history (and its rolling summary)
 *     remains available through the normal history path — removing cross-context
 *     does NOT delete the transcript;
 *   • raw prose from OTHER conversations/projects must never reach the prompt.
 *
 * Before Phase 2 (v3.79.18) `agentController` read `getContextSummary()` and
 * `getRecentMessages(3)` and `atlasPrompt` rendered a raw `## Cross-context`
 * section. These tests were RED and are now GREEN for the right reason.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAtlasChatPrompt } from '../lib/atlasPrompt';
import { useAiConversationStore } from '../store/useAiConversationStore';

const AGENT_CONTROLLER = join(
  process.cwd(),
  'src',
  'renderer',
  'lib',
  'agentController.ts'
);

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

const baseCtx = {
  today: '2026-10-04',
  dayOfWeek: 'Sunday',
  tomorrow: '2026-10-05',
  time: '13:00',
  nextDays: 'Mon 5, Tue 6',
};

beforeEach(() => {
  useAiConversationStore.setState({ conversations: {}, activeConversationId: null });
});

describe('cross-context producer is REMOVED (Phase 2, GREEN)', () => {
  it('buildAtlasChatPrompt does not render a raw `## Cross-context` section', () => {
    const prompt = buildAtlasChatPrompt({
      mode: 'cloud',
      context: {
        ...baseCtx,
        crossContext: 'RAW GLOBAL PROSE FROM A DIFFERENT CONVERSATION',
      },
    } as any);

    expect(prompt).not.toContain('## Cross-context');
    expect(prompt).not.toContain('RAW GLOBAL PROSE FROM A DIFFERENT CONVERSATION');
  });

  it('does not replace it with an equivalent renamed ambient block', () => {
    // A rename would be a new heading carrying other-conversation prose. None of
    // the forbidden shapes may exist in the composed prompt.
    const prompt = buildAtlasChatPrompt({
      mode: 'cloud',
      context: {
        ...baseCtx,
        crossContext: 'RAW GLOBAL PROSE',
      },
    } as any);

    const lower = prompt.toLowerCase();
    for (const forbidden of [
      '## cross-context',
      '## cross context',
      '## recent conversations',
      '## global conversation',
      'recent cross-context messages:',
    ]) {
      expect(lower).not.toContain(forbidden);
    }
  });

  it('PRESERVES the current conversation history path (the transcript is not deleted)', () => {
    const prompt = buildAtlasChatPrompt({
      mode: 'cloud',
      context: {
        ...baseCtx,
        historySummary: 'Earlier: the user asked about V02 openings; all four are new.',
      },
    } as any);

    expect(prompt).toContain('## Earlier in this conversation');
    expect(prompt).toContain('the user asked about V02 openings');
  });

  it('project-aware retrieval returns SAME-project messages only', () => {
    useAiConversationStore.setState({
      conversations: {
        a: {
          id: 'a',
          title: 'A',
          projectId: PROJECT_A,
          lastActivity: 10,
          source: 'chat',
          messages: [{ role: 'user', content: 'Project A secret', timestamp: 10 }],
        },
        b: {
          id: 'b',
          title: 'B',
          projectId: PROJECT_B,
          lastActivity: 20,
          source: 'chat',
          messages: [{ role: 'user', content: 'Project B note', timestamp: 20 }],
        },
      },
    });

    const forA = useAiConversationStore.getState().getRecentMessages(PROJECT_A, { limit: 5 });
    expect(forA.map((m) => m.content)).toEqual(['Project A secret']);
    expect(forA.map((m) => m.content)).not.toContain('Project B note');
  });

  it('no-project retrieval returns NO project histories (no global aggregation)', () => {
    useAiConversationStore.setState({
      conversations: {
        a: {
          id: 'a',
          title: 'A',
          projectId: PROJECT_A,
          lastActivity: 10,
          source: 'chat',
          messages: [{ role: 'user', content: 'Project A secret', timestamp: 10 }],
        },
      },
    });

    expect(useAiConversationStore.getState().getRecentMessages(undefined)).toEqual([]);
    expect(useAiConversationStore.getState().getRecentMessages(null)).toEqual([]);
    expect(useAiConversationStore.getState().getRecentMessages('')).toEqual([]);
  });

  it('the store no longer exposes a global cross-context prose summary', () => {
    expect(
      (useAiConversationStore.getState() as any).getContextSummary
    ).toBeUndefined();
  });

  it('agentController no longer reads the cross-conversation summary for ambient injection', () => {
    const src = readFileSync(AGENT_CONTROLLER, 'utf8');
    expect(
      src,
      'agentController still calls getContextSummary() for ambient cross-context'
    ).not.toContain('getContextSummary()');
    expect(
      src,
      'agentController still calls getRecentMessages(3) for ambient cross-context'
    ).not.toContain('getRecentMessages(3)');
    expect(
      src,
      'agentController still assembles the raw `Recent cross-context messages:` producer'
    ).not.toContain('Recent cross-context messages:');
  });
});
