/**
 * Stage 1E — the notebook chat panel executed every tool call a SECOND time.
 *
 * Chain: agentController.processMessageStream already runs every tool call
 * through withAuth(toolExecutor, ) and yields the finished AgentResponse, whose
 * `toolCalls` field is a REPORT of what ran — not a request. EnhancedChatPanel
 * then looped that same array and called withAuth(toolExecutor, ) again for
 * each entry. Proven live: one "create a project called X" chat message
 * produced two project rows.
 *
 * There is no React component-test harness in this repo (no
 * @testing-library/react dependency), so the double-execution mechanism
 * itself — the only thing that actually matters — is pinned two ways:
 *
 *   1. A structural check that the panel's tool-reaction block contains no
 *      call to toolExecutor.execute at all. This is narrowly scoped to the
 *      exact removed call, not a vague "the code mentions X" assertion, so
 *      re-introducing the double-execution (the only way to regress this)
 *      necessarily fails it.
 *   2. A REAL withAuth(toolExecutor, ) call proving the data contract the fix
 *      depends on: create_project_from_documents' success metadata shape
 *      (sessionId/projectId/isCreateProjectFromDocs) is exactly what the
 *      panel now reads from `resultMetadata` INSTEAD of re-executing to find
 *      out. If that shape ever drifts, this fails before the panel silently
 *      stops opening the scaffold review modal.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('EnhancedChatPanel no longer re-executes tool calls it already reported', () => {
  const src = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'components', 'notebook', 'EnhancedChatPanel.tsx'),
    'utf8'
  );

  it('does not import toolExecutor at all — nothing in this file can call it', () => {
    // The strongest possible version of "never re-executes": the capability
    // to call withAuth(toolExecutor, ) has been removed from the file, not
    // merely unused in one spot.
    expect(src).not.toMatch(/import\s*\{[^}]*toolExecutor[^}]*\}\s*from\s*['"].*toolExecutor['"]/);
  });

  it('reacts to finalResponse.toolCalls by reading resultMetadata, not by executing', () => {
    const idx = src.indexOf('finalResponse.toolCalls && finalResponse.toolCalls.length > 0');
    expect(idx, 'the tool-reaction block was not found — check it was not silently deleted').toBeGreaterThan(-1);
    // Read the whole reactive block, not just one line, to catch execute()
    // called two or three statements below the initial check too.
    const block = src.slice(idx, idx + 900);
    expect(block).not.toMatch(/toolExecutor\.execute\(/);
    expect(block).toContain('resultMetadata');
    expect(block).toContain('onScaffoldSessionCreated');
  });
});

// ── The data contract the fix depends on ────────────────────────────────────

const rows: Record<string, any[]> = {};
const invoke = vi.fn(async (channel: string, args: any) => {
  if (channel === 'project:create') {
    const p = { id: 'proj-1', name: args?.data?.name ?? args?.name, updatedAt: 1 };
    (rows.project ??= []).push(p);
    return p;
  }
  if (channel === 'knowledgebase:create') return { id: 'kb-1', name: 'notebook' };
  if (channel === 'project:linkKnowledgeBase') return true;
  if (channel === 'project:list') return rows.project ?? [];
  return null;
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, {
    mutationAuthority: testAuthority(['create_project_from_documents', 'create_project', 'create_task']),
    ...(ctx ?? {}),
  });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

// scaffoldSessionService does real document extraction — out of scope for
// this test, which only needs to prove the RETURNED METADATA SHAPE. Mocked
// to a deterministic session rather than driving the real extraction pipeline.
vi.mock('../lib/scaffoldSessionService', () => ({
  createAndExtractSession: vi.fn(async () => ({
    id: 'session-1',
    error: null,
    synthesisResult: { synthesis: { phases: [], allItems: [], unifiedStakeholders: [] } },
  })),
}));

beforeEach(() => {
  rows.project = [];
  invoke.mockClear();
});

describe('create_project_from_documents — the metadata shape EnhancedChatPanel reads', () => {
  it('returns sessionId/projectId/isCreateProjectFromDocs on success — exactly what resultMetadata must carry', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 'x',
        name: 'create_project_from_documents',
        args: { projectName: 'New Project', knowledgeBaseId: 'kb-existing' },
      },
      { sessionId: 's' }
    );
    // The exact fields EnhancedChatPanel's scaffold-detection reads.
    expect(res.metadata?.sessionId).toBeTruthy();
    expect(res.metadata?.projectId).toBeTruthy();
    expect(res.metadata?.isCreateProjectFromDocs).toBe(true);
  });
});
