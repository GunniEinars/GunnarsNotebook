/**
 * Stage 1F — trust-level enforcement moved to the central boundary.
 *
 * Audited: `aiTrustLevel === 'sandbox'` was checked at exactly 2 of the ~43
 * call sites that reach `toolExecutor.execute()` — agentController's primary
 * chat loop, and the autonomous loop's `executionLayer`. Every other path
 * (the PHASE 3 follow-up loop, hallucination recovery, `rendererToolBridge`
 * — Telegram — `PlaybookEngine`, `EnhancedChatPanel`, CatchUp,
 * ResultPanel, DashboardInsights, `scaffoldService`) had no check at all, and
 * the two that DID check had already drifted apart (executionLayer's list
 * was missing rename_/link_/unlink_/folder_*, so `folder_delete` from the
 * autonomous loop was never actually blocked).
 *
 * These tests call `toolExecutor.execute()` DIRECTLY with no wrapper — the
 * same shape every one of the previously-unguarded call sites uses — proving
 * the boundary itself blocks a write in sandbox mode, not a caller's own
 * courtesy check.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { testAuthority } from './helpers/testAuthority';

const invoke = vi.fn(async (channel: string, _args: any) => {
  if (channel === 'project:list') return [{ id: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Project', updatedAt: 1 }];
  if (channel.endsWith(':list')) return [];
  return { id: 'created-1' };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const originalTrustLevel = useAiSettingsStore.getState().aiTrustLevel;

beforeEach(() => {
  invoke.mockClear();
});

afterEach(() => {
  useAiSettingsStore.setState({ aiTrustLevel: originalTrustLevel } as any);
});

describe('sandbox mode blocks at the executor boundary — no wrapper required', () => {
  it('blocks create_task called directly, as a Telegram/PlaybookEngine/ResultPanel path would', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: 'aaaaaaaa-1111-4111-8111-111111111111' } },
      { sessionId: 's' }
    );
    expect(res.content).toMatch(/sandbox mode/i);
    expect(res.metadata?.notApplied).toBe(true);
    // No create_task IPC call ever reached the backend.
    expect(invoke).not.toHaveBeenCalledWith('task:create', expect.anything());
  });

  it('blocks delete_task the same way', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'delete_task', args: { id: 't1' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('blocks folder_delete — the exact tool executionLayer\'s OLD narrower list let through', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'folder_delete', args: { path: '/tmp/x' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/sandbox mode/i);
  });

  it('blocks send_telegram_message', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'send_telegram_message', args: { message: 'hi' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('does NOT block a read tool — sandbox only blocks writes', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute({ id: 'x', name: 'list_tasks', args: {} }, { sessionId: 's' });
    expect(res.metadata?.notApplied).not.toBe(true);
  });

  it('supervised mode does not block writes', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'supervised' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: 'aaaaaaaa-1111-4111-8111-111111111111' } },
      { sessionId: 's', mutationAuthority: testAuthority(['create_task']) }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(res.content).not.toMatch(/sandbox mode/i);
  });

  it('autonomous mode does not block writes either', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'autonomous' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: 'aaaaaaaa-1111-4111-8111-111111111111' } },
      { sessionId: 's', mutationAuthority: testAuthority(['create_task']) }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
  });
});

describe('isWriteOperationName — the shared predicate both callers now use', () => {
  it('matches every write prefix the two drifted copies covered between them', async () => {
    const { isWriteOperationName } = await import('../lib/toolExecutor');
    for (const name of [
      'create_task', 'update_risk', 'delete_note', 'rename_notebook',
      'link_entities', 'unlink_knowledge_base_from_project', 'send_telegram_message',
      'folder_write_file', 'folder_create_directory', 'folder_delete',
      // v3.67.0 additions. `resolve_open_loop` mutates persistent assistant
      // memory while carrying no write prefix — the exact shape this predicate
      // exists to catch, and the one the review found the sandbox gate missing.
      'add_bidder', 'log_email', 'reschedule_project', 'sync_calendar',
      'resolve_open_loop', 'add_project_alias',
    ]) {
      expect(isWriteOperationName(name), name).toBe(true);
    }
  });

  it('does not match read tools', async () => {
    const { isWriteOperationName } = await import('../lib/toolExecutor');
    for (const name of [
      'list_tasks', 'get_project', 'search_knowledge_base', 'global_search',
      'search_communications', 'list_open_loops',
      // 2b-3B0 — the OTHER generators render content and are still reads; only
      // the three that touch the user's filesystem are writes.
      'generate_data_chart', 'generate_executive_summary', 'generate_slide_deck',
    ]) {
      expect(isWriteOperationName(name), name).toBe(false);
    }
  });

  // v3.79.23 checkpoint 2b-3B0. These three were classified as READS, so the
  // central `authorizeMutation` gate was never reached: a model-selected call
  // wrote or overwrote a real file on the user's filesystem with no trusted
  // authority. They are effectful writes — the file is the change.
  it('classifies the external filesystem writers as writes (2b-3B0)', async () => {
    const { isWriteOperationName } = await import('../lib/toolExecutor');
    for (const name of [
      'export_project_document',
      'generate_document',
      'generate_stakeholder_report',
    ]) {
      expect(isWriteOperationName(name), name).toBe(true);
    }
  });

  /**
   * EVERY reachable tool is classified — write, or a read named here.
   *
   * The prefix rule caught the register verbs and nothing else. The 3.67.1
   * review enumerated every gated tool and found SEVEN mutators every gate read
   * as a read: `analyze_and_create_tasks` (writes task rows straight through
   * `task:create`, so sandbox mode, the review-turn veto AND the lifecycle gate
   * all let it through), `watch_for_event`, `schedule_reminder` (the claim
   * check's private copy knew `schedule_`, the sandbox's did not), both undo
   * tools and the autonomous-goal tools. A prefix-only test cannot see that
   * class, so this one refuses to let a tool stay unclassified.
   */
  it('every gated tool is either a write or a named read — nothing unclassified', async () => {
    const { isWriteOperationName } = await import('../lib/toolExecutor');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, '..', 'lib', 'agentController.ts'), 'utf8');
    const start = src.indexOf('private isValidToolName');
    const end = src.indexOf('return validTools', start);
    const gated = [...new Set([...src.slice(start, end).matchAll(/'([a-z][a-z0-9_]*)'/g)].map((m) => m[1]))];
    expect(gated.length).toBeGreaterThan(100);

    // Reads, each for a reason. Evidence ingestion (`fetch_inbox`,
    // `search_communications`) and analysis (`review_communications`) record
    // into the ledger and may raise APPROVAL-GATED proposals, but never change a
    // project register; the remaining `generate_*` render content shown in-app
    // or into the notebook, they do not write a user file; `run_skill`'s Skills
    // are read-only.
    //
    // 2b-3B0 — `export_project_document`, `generate_document` and
    // `generate_stakeholder_report` USED to be listed here as reads because "a
    // file export goes through a save dialog the user confirms". That was the
    // bug: the dialog confirms a DESTINATION, not authority to initiate an
    // external write, and it is absent entirely for `export_project_document`.
    // They are classified as writes in `writePredicate.ts` now and asserted
    // below.
    const KNOWN_READS = new Set([
      'analyze_file', 'autonomous_list_goals', 'check_calendar', 'check_schedule', 'compare_cost_estimates',
      'fetch_inbox', 'folder_file_exists', 'folder_list', 'folder_read_file',
      'generate_data_chart', 'generate_data_table', 'generate_executive_summary',
      'generate_infographic', 'generate_mind_map', 'generate_research_report', 'generate_slide_deck',
      'generate_template', 'get_dashboard_insights', 'get_knowledge_base',
      // B2 — the canonical project roll-up reads existing registers and the
      // delivery bookmark only; it has no write path or IPC write command.
      'get_project_overview',
      'get_project_context', 'global_search', 'list_atlas_activity', 'list_change_orders', 'list_communications',
      'list_contacts', 'list_coordination', 'list_coordination_readiness', 'list_cost_estimates', 'list_deliverables', 'list_emails',
      'list_events', 'list_finance_rows', 'list_knowledge_bases', 'list_links', 'list_meeting_minutes',
      'list_notes', 'list_open_loops', 'list_photos', 'list_procurement', 'list_projects', 'list_reminders',
      'list_rfis', 'list_risks', 'list_submittals', 'list_tasks', 'list_transmittals', 'reconcile_estimate',
      'review_communications', 'run_skill', 'search_communications', 'search_knowledge_base', 'search_notes',
      'show_result', 'summarize_cost_estimate', 'summarize_project', 'web_search', 'whats_next',
      // Artifacts (3.69.0): reading a work product changes nothing. The write
      // half — create_artifact / edit_artifact / publish_artifact /
      // create_artifact_tasks — is classified by prefix like every other write.
      'list_artifacts', 'read_artifact', 'extract_artifact_actions',
      // Phase 4: reading an email attachment acquires bytes into an app temp
      // file, hashes and extracts them, and deletes the temp file. No register,
      // no artifact, no message is touched â€” the write it could enable
      // (edit_artifact) is separately gated by the envelope and lifecycle.
      'read_attachment',
      // Stage 3: recording a PROPOSAL SET changes no project data â€” it is
      // conversation continuity with app-owned ids. The write it can enable
      // (`apply_workflow_proposals`) is the classified mutator.
      'propose_canonical_records',
      // Stage 6: listing durable user memory reads; promoting and retracting one
      // are writes classified in `writePredicate.ts`.
      'list_memories',
      // v3.79.21: listing image assets and their vision attribution reads only;
      // `reanalyze_image` is the write (writePredicate.ts `reanalyze_`).
      'list_vision_assets',
      // 3.79.27: reading ONE meeting-minutes record or ONE communication is the
      // typed read half of a discovery result. Neither writes anything; the
      // artifact/register writes they might inform are separately classified.
      'read_meeting_minutes', 'read_communication',
      // 2026-11-10 — the professional file READS. They resolve a source through
      // the project's linked Notebooks and produce no file: list, inspect and
      // compare are classification-free. Every file-PRODUCING tool is a write
      // classified in `writePredicate.ts` (create_/edit_/annotate_/merge_/
      // split_/rotate_/export_).
      'list_project_documents', 'inspect_pdf', 'compare_pdf_revisions',
      // 3.79.34: starting a JARVIS workflow creates a durable RUN, then runs
      // read-only workers. It changes no register row, artifact or file at call
      // time. Every action the run later proposes is an ordinary write executed
      // by the same executor, where sandbox mode, the write envelope, lifecycle
      // and human approval all apply. Classifying the starter as a write would
      // require a fabricated mutation grant for a tool that performs none.
      'start_jarvis_workflow',
    ]);

    const unclassified = gated.filter((n) => !isWriteOperationName(n) && !KNOWN_READS.has(n));
    expect(unclassified, 'classify each: a write (writePredicate.ts) or a read (KNOWN_READS, with a reason)').toEqual([]);
    const readsThatWrite = [...KNOWN_READS].filter((n) => isWriteOperationName(n));
    expect(readsThatWrite, 'a tool cannot be both').toEqual([]);

    for (const name of [
      'analyze_and_create_tasks', 'watch_for_event', 'schedule_reminder', 'undo_last', 'undo_operation',
      'autonomous_add_goal', 'autonomous_complete_goal', 'autonomous_enable',
    ]) {
      expect(isWriteOperationName(name), name).toBe(true);
    }
  });

  it('the claim check asks the SAME predicate — no second copy to drift', async () => {
    const { isWriteOperationName } = await import('../lib/toolExecutor');
    const { isWriteTool } = await import('../lib/atlasRuntime/claimCheck');
    for (const name of ['resolve_open_loop', 'schedule_reminder', 'send_telegram_message', 'folder_delete', 'list_rfis', 'watch_for_event']) {
      expect(isWriteTool(name), name).toBe(isWriteOperationName(name));
    }
  });

  it('prefixless project writes check the lifecycle on the RESOLVED project themselves', async () => {
    // The central gate covers register-named tools only. These create
    // project-bound state under other names, so each handler must ask — and the
    // project CONTAINER writes are excluded from the central lifecycle gate
    // (it runs before a name has become an id), so they must ask themselves too.
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, '..', 'lib', 'toolExecutor.ts'), 'utf8');
    for (const name of [
      'analyze_and_create_tasks',
      'create_mission',
      'watch_for_event',
      'update_project',
      'update_project_profile',
      'delete_project',
    ]) {
      const at = src.indexOf(`case '${name}':`);
      expect(at, name).toBeGreaterThan(-1);
      const next = src.indexOf("\n        case '", at + 10);
      expect(src.slice(at, next), name).toContain('blockMutationForProjectId(');
    }
  });
});

