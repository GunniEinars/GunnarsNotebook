/**
 * The turn-level mutation veto and the derived project-scope predicate.
 *
 * Two live defects, one missing concept:
 *
 *   1. The message named two real projects, `preflightProject` returned
 *      `ambiguous`, the prompt told the model to ask — and the model called
 *      `create_task` with no project on it. The call carried no project
 *      reference, so the ACTIVE project became the scope and a spurious task
 *      landed in the project the user was merely looking at.
 *
 *   2. Asked to review deadlines or RFI impact, the model logged an
 *      unrequested `create_risk` and skipped the requested analysis.
 *
 * The rule is one line — a turn that did not ask for a change may not make one
 * — and it is enforced BELOW the model, at `withAuth(toolExecutor, )`, so no
 * other model and no other register write can reproduce it.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/** UUID-shaped: the executor treats a non-UUID `projectId` as a project NAME. */
const ACTIVE_ID = '11111111-1111-4111-8111-111111111111';

const invocations: Array<{ cmd: string; args: any }> = [];

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, {
    mutationAuthority: testAuthority([
      'add_bidder',
      'create_change_order',
      'create_coordination_milestone',
      'create_deliverable',
      'create_document',
      'create_event',
      'create_interface',
      'create_note',
      'create_rfi',
      'create_risk',
      'create_submittal',
      'create_task',
      'create_transmittal',
      'link_entities',
      'log_email',
      'schedule_reminder',
      'update_bidder',
      'update_change_order',
      'update_deliverable',
      'update_document_classification',
      'update_email',
      'update_event',
      'update_interface',
      'update_note',
      'update_rfi',
      'update_risk',
      'update_submittal',
      'update_task',
      'update_tasks',
      'update_transmittal',
    ]),
    ...(ctx ?? {}),
  });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      invocations.push({ cmd: command, args });
      // A real project list, so the "ordinary active-project write" case can
      // actually complete — otherwise the handler would fail for an unrelated
      // reason and the test would prove nothing about the veto.
      if (command === 'project:list') {
        return [{ id: ACTIVE_ID, name: 'Cloud Cert Main', status: 'active' }];
      }
      if (command === 'task:create') {
        return { id: 'new-1', title: args?.data?.title, projectId: args?.data?.projectId };
      }
      return [];
    },
    listen: async () => () => {},
  },
}));

const AMBIGUOUS = {
  kind: 'ambiguous' as const,
  candidates: [
    { id: 'p-b', name: 'Cloud Cert Alfa' },
    { id: 'p-c', name: 'Cloud Cert Alfa Two' },
  ],
};

function writesTo(commands: string[]): string[] {
  return invocations.map((i) => i.cmd).filter((c) => commands.some((w) => c.startsWith(w)));
}

describe('turn veto — an ambiguous or unresolved project reference cannot become a write', () => {
  beforeEach(() => {
    invocations.length = 0;
  });

  /** Every project-scoped write shape from the brief, not just create_task. */
  const PROJECT_WRITES: Array<[string, any]> = [
    ['create_task', { title: 'Should not exist' }],
    ['update_task', { id: 'x', status: 'done' }],
    ['update_tasks', { tasks: [] }],
    ['create_note', { title: 'n' }],
    ['create_event', { title: 'e' }],
    ['create_rfi', { subject: 's' }],
    ['update_rfi', { targetName: 'RFI-1', status: 'closed' }],
    ['create_risk', { title: 'r', likelihood: 3, impact: 3 }],
    ['update_risk', { targetName: 'R1', status: 'mitigated' }],
    ['create_change_order', { title: 'co' }],
    ['create_submittal', { title: 'sub' }],
    ['update_submittal', { targetName: 'S1', status: 'approved' }],
    ['create_transmittal', { title: 't' }],
    ['create_deliverable', { title: 'd' }],
    ['update_deliverable', { targetName: 'D1', status: 'delivered' }],
    ['update_note', { _noteTitle: 'n', content: 'c' }],
    ['create_coordination_milestone', { title: 'm' }],
    ['create_interface', { title: 'i' }],
    ['add_bidder', { packageId: 'p', name: 'b' }],
    ['log_email', { subject: 's' }],
  ];

  for (const [name, args] of PROJECT_WRITES) {
    it(`refuses ${name} instead of falling back to the active project`, async () => {
      const { toolExecutor } = await import('../lib/toolExecutor');

      const res = await withAuth(toolExecutor, 
        { name, args } as any,
        { projectId: 'p-a-active', projectScope: AMBIGUOUS } as any
      );

      expect(res.content).toMatch(/more than one project/i);
      expect(res.content).toContain('Nothing was changed');
      // The critical half: the handler never ran, so nothing reached Rust.
      expect(writesTo(['task:', 'rfi:', 'risk:', 'co:', 'submittal:', 'transmittal:', 'deliverable:', 'contact:'])).toEqual([]);
    });
  }

  it('refuses when the message named a project that does not exist', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');

    const res = await withAuth(toolExecutor, 
      { name: 'create_task', args: { title: 'x' } } as any,
      { projectId: 'p-a-active', projectScope: { kind: 'explicit_unresolved', reference: 'Hverfisgata 9' } } as any
    );

    expect(res.content).toMatch(/Hverfisgata 9/);
    expect(res.content).toContain('Nothing was changed');
  });

  it('does NOT block a write that is not project-scoped', async () => {
    // `create_document` writes a file into the notebook library — a real write
    // with no project row behind it, so an ambiguous project reference in the
    // message is irrelevant to it. The veto must be precise, not a blanket
    // freeze on the turn.
    const { toolExecutor } = await import('../lib/toolExecutor');

    const res = await withAuth(toolExecutor, 
      { name: 'create_document', args: { title: 'Skýrsla', content: 'x', format: 'md' } } as any,
      { projectScope: AMBIGUOUS } as any
    );

    // It may fail for its own reasons, but NOT with the project-scope refusal.
    expect(res.content).not.toMatch(/more than one project/i);
  });

  it('notes that schedule_reminder is NOT project-scoped, so this veto is not what refuses it', async () => {
    // A reminder is a global intent. When it IS refused on an ambiguous turn
    // that is R-1's own scope check inside its handler — a narrower, older rule
    // — and asserting otherwise here would misdescribe which guard fired.
    const { isProjectScopedTool } = await import('../lib/atlasRuntime/turnPolicy');
    expect(isProjectScopedTool('schedule_reminder')).toBe(false);
  });

  it('PRESERVES the ordinary active-project write when no project was named', async () => {
    // The load-bearing distinction: "no explicit project reference" is not the
    // same as "an explicit reference we could not resolve". Inside Project A,
    // "create a task for tomorrow" must still land in Project A.
    const { toolExecutor } = await import('../lib/toolExecutor');

    const res = await withAuth(toolExecutor, 
      { name: 'create_task', args: { title: 'Skylduverk', projectId: ACTIVE_ID } } as any,
      {
        projectId: ACTIVE_ID,
        projectScope: { kind: 'none' },
        mutationPolicy: { projectWritesAllowed: true },
      } as any
    );

    expect(res.content).not.toMatch(/more than one project/i);
    expect(writesTo(['task:']).length).toBeGreaterThan(0);
  });
});

describe('turn veto — a review-only turn cannot mutate the project', () => {
  beforeEach(() => {
    invocations.length = 0;
  });

  it('blocks create_risk on a review turn', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');

    const res = await withAuth(toolExecutor, 
      { name: 'create_risk', args: { title: 'Seinkun', likelihood: 3, impact: 4 } } as any,
      {
        projectId: 'p-a',
        projectScope: { kind: 'none' },
        mutationPolicy: { projectWritesAllowed: false, reason: 'review-turn' },
      } as any
    );

    expect(res.content).toMatch(/read\/review request/i);
    expect(res.content).toContain('Nothing was changed');
    expect(writesTo(['risk:'])).toEqual([]);
  });

  it('allows the write when the message also asked for it', async () => {
    // "Review AF-202 and create a follow-up task if necessary." contains an
    // explicit write request, so the turn is NOT review-only.
    const { deriveTurnMutationPolicy, classifyTurn } = await import('../lib/atlasRuntime');
    const msg = 'Review AF-202 and create a follow-up task if necessary.';
    expect(deriveTurnMutationPolicy(msg, classifyTurn(msg)).projectWritesAllowed).toBe(true);
  });

  it('allows a re-baseline, which the classifier labels multi-step rather than write', async () => {
    // `endurskipuleggðu` is a WRITE whose routing signal is multi-step, so
    // `classifyTurn` does not call it a write. Treating it as a review would
    // refuse the exact F-30 case.
    const { deriveTurnMutationPolicy, classifyTurn } = await import('../lib/atlasRuntime');
    const msg = 'Endurskipuleggðu verkefnið út frá nýjum forsendum.';
    expect(deriveTurnMutationPolicy(msg, classifyTurn(msg)).projectWritesAllowed).toBe(true);
  });

  it('treats the canonical review requests as non-mutating', async () => {
    const { deriveTurnMutationPolicy, classifyTurn } = await import('../lib/atlasRuntime');
    for (const msg of [
      'Review the deadlines on this project.',
      'Review the unresolved RFIs on this project and tell me which ones could affect upcoming work.',
      'Tell me what needs attention on this project.',
      'Analyse this register.',
      'Yfirferð fresta á þessu verkefni.',
      'What is overdue on this project?',
      'Do an RFI impact review.',
      'Which RFIs could affect upcoming work?',
      'Hvað er komið fram yfir tíma?',
      'Áhrif fyrirspurna — hvaða fyrirspurnir skipta máli?',
      // An interrogative is informational even when it is casual.
      'hvað segirðu?',
    ]) {
      expect(deriveTurnMutationPolicy(msg, classifyTurn(msg)).projectWritesAllowed, msg).toBe(false);
    }
  });

  it('ALLOWS a status report with no imperative — the end-to-end suite caught this', async () => {
    // These four are the exact messages the native Atlas E2E drives a Mission
    // with. A rule of "no write verb ⇒ no writes" refused every one of them, so
    // the RFI status never changed, the Mission never re-evaluated, and Part20
    // failed. Icelandic reports state far more often than it commands.
    const { deriveTurnMutationPolicy, classifyTurn } = await import('../lib/atlasRuntime');
    for (const msg of [
      'RFI-ASH er enn í vinnslu',
      'RFI-ASH er svarað',
      'AF-102 er í vinnslu',
      'AF-102 hefur verið gefin út',
      'AF-102 samþykkt',
      'Fylgdu RFI-ASH eftir',
      'takk',
      'gott hjá þér',
    ]) {
      expect(deriveTurnMutationPolicy(msg, classifyTurn(msg)).projectWritesAllowed, msg).toBe(true);
    }
  });

  it('is absent by default, so the autonomous loop and Telegram are untouched', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');

    const res = await withAuth(toolExecutor, 
      { name: 'create_task', args: { title: 'From the loop', projectId: ACTIVE_ID } } as any,
      { projectId: ACTIVE_ID } as any
    );

    expect(res.content).not.toMatch(/read\/review request/i);
    expect(writesTo(['task:']).length).toBeGreaterThan(0);
  });
});

/**
 * The ACTUAL root cause of the ambiguous-project defect.
 *
 * The turn that created the junk row never reached a model: the regex
 * `checkDirectCRUD` fast path matched "Create a task titled …", captured the
 * entire REMAINDER of the sentence as the title, and wrote it to the active
 * project in under 100 ms. Reading the symptom as "the model ignores the
 * ambiguity hint" was wrong about the mechanism.
 */
describe('the deterministic create fast path cannot swallow a sentence', () => {
  const AMBIGUOUS_SENTENCE =
    "Create a task titled 'Should not exist' in either the Cloud Cert B project or the Cloud Cert C project — I have not decided which.";

  it('does NOT match a sentence it cannot parse', async () => {
    const { checkDirectCRUD } = await import('../lib/smartRouter');
    // It used to return CREATE_TASK with the whole remainder as the title.
    expect(checkDirectCRUD(AMBIGUOUS_SENTENCE)).toBeNull();
  });

  it('still matches a simple, bounded title', async () => {
    const { checkDirectCRUD } = await import('../lib/smartRouter');
    for (const [input, title] of [
      ['Create a task titled OrdinaryWrite', 'OrdinaryWrite'],
      ["Create a task titled 'OrdinaryWrite'", 'OrdinaryWrite'],
      ['Create a task called Inspect foundation', 'Inspect foundation'],
    ] as const) {
      const m = checkDirectCRUD(input);
      expect(m?.action, input).toBe('CREATE_TASK');
      expect(m?.parameters?.title, input).toBe(title);
    }
  });

  it('the "task for project … called …" variant is bounded the same way', async () => {
    const { checkDirectCRUD } = await import('../lib/smartRouter');
    const m = checkDirectCRUD("Create a task for project Alfa called 'Inspect foundation'");
    expect(m?.action).toBe('CREATE_TASK');
    expect(m?.parameters?.title).toBe('Inspect foundation');
    expect(m?.parameters?._projectName).toBe('Alfa');
  });

  it('the deterministic write paths carry the SAME turn authority as the model path', () => {
    const src = readFileSync(join(__dirname, '..', 'lib', 'agentController.ts'), 'utf8');
    // One helper, derived from the user's message exactly once per turn…
    expect(src).toMatch(/private async deriveTurnWriteAuthority\(/);
    // …and used by every deterministic write path, not just the LLM one.
    // `userInput` inside executeAction, `authorityInput` on the deterministic
    // processRequest paths. Both are the OPERATOR message; the composed prompt
    // is never passed here.
    const uses = src.match(/deriveTurnWriteAuthority\(\s*(?:userInput|authorityInput)/g) ?? [];
    expect(uses.length).toBeGreaterThanOrEqual(3); // executeAction + proactive + directTool
    // v3.79.23 2b-1 — each deterministic path also threads the SAME chat
    // mutation authority (empty grants) as the model path, so no deterministic
    // write silently reverts to permissive execution.
    const authThreads =
      src.match(/mutationAuthority: (authority|proactiveAuthority|directAuthority)\.mutationAuthority/g) ?? [];
    expect(authThreads.length).toBeGreaterThanOrEqual(3);
    const policy = src.match(/mutationPolicy: (authority|proactiveAuthority|directAuthority)\.mutationPolicy/g) ?? [];
    expect(policy.length).toBeGreaterThanOrEqual(3);
    const scopes = src.match(/projectScope: (authority|proactiveAuthority|directAuthority)\.projectScope/g) ?? [];
    expect(scopes.length).toBeGreaterThanOrEqual(3);
  });
});

describe('isProjectScopedTool — derived from the register vocabulary', () => {
  it('covers every register the brief names, single and batch', async () => {
    const { isProjectScopedTool } = await import('../lib/atlasRuntime/turnPolicy');
    for (const t of [
      'create_task',
      'update_task',
      'update_tasks',
      'create_rfi',
      'update_rfi',
      'create_risk',
      'update_risk',
      'create_submittal',
      'update_submittal',
      'create_transmittal',
      'update_transmittal',
      'create_deliverable',
      'update_deliverable',
      'create_note',
      'update_note',
      'create_event',
      'update_event',
      'create_change_order',
      'update_change_order',
      'create_interface',
      'update_interface',
      'add_bidder',
      'update_bidder',
      'log_email',
      'update_email',
      'reschedule_project',
    ]) {
      expect(isProjectScopedTool(t), t).toBe(true);
    }
  });

  it('does not claim reads or genuinely global tools', async () => {
    const { isProjectScopedTool } = await import('../lib/atlasRuntime/turnPolicy');
    for (const t of [
      'list_tasks',
      'list_rfis',
      'get_project_context',
      'summarize_project',
      'search_knowledge_base',
      'run_skill',
      'schedule_reminder',
      'link_entities',
      'global_search',
    ]) {
      expect(isProjectScopedTool(t), t).toBe(false);
    }
  });

  it('never narrows the catalogue on a normal turn', async () => {
    const { selectTools } = await import('../lib/atlasRuntime/toolSelection');
    const { getChatTools } = await import('../lib/toolSchemas');
    const { classifyTurn } = await import('../lib/atlasRuntime');

    // A turn that is neither a write nor a review: nothing may be removed.
    const msg = 'Hvað er að frétta af þessu verkefni?';
    const available = getChatTools();
    const withPolicy = selectTools({
      target: 'cloud',
      intent: classifyTurn(msg),
      available,
      mutationPolicy: { projectWritesAllowed: true },
    });
    expect(withPolicy.full).toBe(true);
    expect(withPolicy.tools.length).toBe(available.length);
  });

  it('does narrow it on a review turn, and says why', async () => {
    const { selectTools } = await import('../lib/atlasRuntime/toolSelection');
    const { getChatTools } = await import('../lib/toolSchemas');
    const { classifyTurn, deriveTurnMutationPolicy } = await import('../lib/atlasRuntime');

    const msg =
      'Review the unresolved RFIs on this project and tell me which ones could affect upcoming work.';
    const policy = deriveTurnMutationPolicy(msg, classifyTurn(msg));
    expect(policy.projectWritesAllowed).toBe(false);

    const available = getChatTools();
    const sel = selectTools({
      target: 'cloud',
      intent: classifyTurn(msg),
      available,
      mutationPolicy: policy,
    });
    const names = sel.tools.map((t: any) => t.function.name);
    expect(names).not.toContain('create_risk');
    expect(names).not.toContain('create_task');
    // Reads survive — the turn still has to be able to do its job.
    expect(names.some((n: string) => n.startsWith('list_'))).toBe(true);
    expect(sel.tools.length).toBeLessThan(available.length);
    expect(sel.full).toBe(false);
    expect(sel.reason).toMatch(/review-only turn/);
  });
});
