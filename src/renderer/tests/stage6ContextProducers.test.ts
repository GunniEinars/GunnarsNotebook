/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0C: CROSS-CONTEXT IS NOT AN AMBIENT PRODUCER.
 *
 * FROZEN FUTURE CONTRACT (architecture §6 "H", §13, Correction 18):
 *   Raw global cross-conversation prose (`sharedContext` /
 *   `getContextSummary` / `getRecentMessages`) must NOT be an ambient prompt
 *   producer. Continuity is scoped to the current conversation and to the
 *   effective project; there is no global recent-conversation injection.
 *
 * CURRENT v3.79.18 BEHAVIOUR (the defect):
 *   `agentController` reads `useAiConversationStore.getContextSummary()` and
 *   `getRecentMessages(3)`, joins them, and `atlasPrompt.buildLiveSection`
 *   renders them as a raw `## Cross-context` section.
 *
 * The assertions below encode the FUTURE contract, so they are RED today.
 * Expected green phase: Phase 2 (architecture §31).
 *
 * Two proofs are used deliberately:
 *   • a BEHAVIOURAL one against the real prompt builder (the section renders);
 *   • a bounded SOURCE-CONTRACT probe that the producer still exists — the
 *     producer is a call site inside a 6,500-line controller whose ambient
 *     wiring cannot be exercised without driving a whole model turn, and the
 *     contract is precisely that the WIRING is removed.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAtlasChatPrompt } from '../lib/atlasPrompt';

const AGENT_CONTROLLER = join(
  process.cwd(),
  'src',
  'renderer',
  'lib',
  'agentController.ts'
);

const baseCtx = {
  today: '2026-10-04',
  dayOfWeek: 'Sunday',
  tomorrow: '2026-10-05',
  time: '13:00',
  nextDays: 'Mon 5, Tue 6',
};

describe('cross-context producer (RED — Phase 2 removes it)', () => {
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
    // Rename-brittle: the two names above can both disappear from a harmless
    // function rename while the unsafe raw cross-conversation producer still
    // exists. Anchor on the producer LITERAL actually assembled into the prompt
    // (agentController.ts) so a rename cannot make this probe GREEN alone.
    expect(
      src,
      'agentController still assembles the raw `Recent cross-context messages:` producer'
    ).not.toContain('Recent cross-context messages:');
  });
});
