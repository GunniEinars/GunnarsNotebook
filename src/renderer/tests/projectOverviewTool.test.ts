/**
 * B2 — Atlas tool integration for `get_project_overview`.
 *
 * This is not a helper test. It drives:
 *
 *   the REAL `preflightProject` (the controller's project binding)
 *     → the REAL `toolExecutor.execute`
 *       → the REAL handler → the REAL gather (mocked IPC transport only)
 *         → the REAL pure roll-up
 *
 * and asserts the tool's actual result text and metadata. The mocked IPC
 * returns BOTH projects' rows for every list command, so the cross-project
 * filter is exercised at the boundary where a real backend bug would matter.
 *
 * It also proves the tool is READ-ONLY: no IPC write command is ever reached,
 * and an invalid `since` boundary refuses before any register is read.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyTurn, preflightProject } from '../lib/atlasRuntime';
import {
  ALPHA_ID,
  BETA_ID,
  betaProject,
  makeOverviewInput,
} from './fixtures/projectOverviewFixture';

const fixture = makeOverviewInput();

const alphaProjectRow = {
  ...fixture.project,
  name: 'Alpha Project',
};
const betaProjectRow = {
  ...betaProject,
  name: 'Beta Project',
};

/** Commands a read-only overview may legitimately call. */
const READ_COMMANDS = new Set([
  'project:list',
  'project:get',
  'task:list',
  'deliverable_list',
  'risk:list',
  'rfi:list',
  'co:list',
  'meetingMinutes:list',
  'coordinationMilestone:list',
  'coordinationInterface:list',
  'entity_link_list',
  'appState:get',
]);

let reviewState: Record<string, { at: number; id: string }> = {};
let failRisk = false;
let failTasks = false;
let calls: Array<{ command: string; args: any }> = [];

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push({ command, args });
  const projectId =
    typeof args === 'string' ? args : typeof args?.projectId === 'string' ? args.projectId : '';

  switch (command) {
    case 'project:list':
      return [alphaProjectRow, betaProjectRow];
    case 'project:get':
      if (projectId === ALPHA_ID) return alphaProjectRow;
      if (projectId === BETA_ID) return betaProjectRow;
      return null;
    case 'task:list':
      if (failTasks) throw new Error('tasks unavailable in this test');
      return [...fixture.tasks];
    case 'deliverable_list':
      return [...fixture.deliverables];
    case 'risk:list':
      if (failRisk) throw new Error('database is locked');
      return [...fixture.risks];
    case 'rfi:list':
      return [...fixture.rfis];
    case 'co:list':
      return [...fixture.changeOrders];
    case 'meetingMinutes:list':
      return [...fixture.meetingMinutes];
    case 'coordinationMilestone:list':
      return [...fixture.coordinationMilestones];
    case 'coordinationInterface:list':
      return [...fixture.coordinationInterfaces];
    case 'entity_link_list':
      return [...(fixture.entityLinks ?? [])];
    case 'appState:get':
      return args?.key === 'project_overview_review_state'
        ? JSON.stringify({ projects: reviewState })
        : null;
    case 'appState:set':
      if (args?.key === 'project_overview_review_state') {
        reviewState = JSON.parse(args.value).projects ?? {};
        return undefined;
      }
      return undefined;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  reviewState = {};
  failRisk = false;
  failTasks = false;
  calls = [];
  invoke.mockClear();
});

async function contextFor(message: string, activeProjectId?: string) {
  const intent = classifyTurn(message);
  const scope = await preflightProject(message, intent);
  return {
    sessionId: 'b2-tool-test',
    rawUserMessage: message,
    projectScope: scope,
    namedProjectId: scope.kind === 'trusted' ? scope.projectId : undefined,
    namedProjectName: scope.kind === 'trusted' ? scope.projectName : undefined,
    projectId: activeProjectId,
  };
}

async function run(name: string, args: Record<string, unknown>, context: any) {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ id: 'b2-call', name, args } as any, context);
}

function unexpectedCommands(): string[] {
  return calls
    .map((call) => call.command)
    .filter((command) => !READ_COMMANDS.has(command));
}

describe('get_project_overview — real executor, real project binding', () => {
  it('reads the project the user NAMED, not the page they are on', async () => {
    const message = 'Hvað er staðan á verkefninu Alpha Project?';
    const context = await contextFor(message, BETA_ID); // user is on Beta's page
    expect(context.projectScope).toMatchObject({ kind: 'trusted', projectId: ALPHA_ID });

    const result = await run('get_project_overview', {}, context);

    expect(result.metadata?.projectId).toBe(ALPHA_ID);
    expect(result.metadata?.readOnly).toBe(true);
    expect(result.content).toContain('Alpha Project');
    expect(result.content).toContain(ALPHA_ID);
    expect(result.content).toContain('(ID: task-a4)');
    // The request is Icelandic, so the application-authored answer is Icelandic.
    expect(result.content).toContain('STOPP');
    expect(result.content).not.toContain('BETA-ONLY');
    expect(result.content).not.toContain(BETA_ID);

    // Every project-scoped read was issued for Alpha, never for the page.
    const listCalls = calls.filter((call) =>
      [
        'task:list',
        'deliverable_list',
        'risk:list',
        'rfi:list',
        'co:list',
        'meetingMinutes:list',
        'coordinationMilestone:list',
        'coordinationInterface:list',
        'entity_link_list',
      ].includes(call.command)
    );
    expect(listCalls.length).toBeGreaterThanOrEqual(9);
    for (const call of listCalls) {
      expect(call.args?.projectId).toBe(ALPHA_ID);
    }
    // READ-ONLY: nothing outside the read allowlist was reached.
    expect(unexpectedCommands()).toEqual([]);
  });

  it('uses the on-screen project when the message names none, and stays scoped to it', async () => {
    const context = await contextFor('Hvað er staðan?', BETA_ID);
    const result = await run('get_project_overview', {}, context);

    expect(result.metadata?.projectId).toBe(BETA_ID);
    expect(result.content).toContain('Beta Project');
    expect(result.content).toContain('BETA-ONLY-TASK');
    expect(result.content).not.toContain('task-a4');
    expect(unexpectedCommands()).toEqual([]);
  });

  it('REFUSES an ambiguous project in the user message instead of choosing one', async () => {
    const message = 'Berðu saman Alpha Project og Beta Project';
    const context = await contextFor(message);
    expect(context.projectScope.kind).toBe('ambiguous');

    const result = await run('get_project_overview', {}, context);

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('Could not identify which project');
    expect(result.content).toContain('NOT a zero result');
    expect(calls.some((call) => call.command === 'task:list')).toBe(false);
  });

  it('REFUSES a model id that disagrees with the project the user just named', async () => {
    const message = 'Hvað er staðan á verkefninu Alpha Project?';
    const context = await contextFor(message);
    const result = await run('get_project_overview', { projectId: BETA_ID }, context);

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.outcomeCode).toBe('CROSS_PROJECT_REFUSED');
    expect(result.content).toContain('names "Alpha Project"');
    expect(result.content).toContain('no other project\'s records were exposed');
    // It refused BEFORE any register was read.
    expect(calls.some((call) => call.command === 'task:list')).toBe(false);
  });

  it('REFUSES an unknown project name — never widens to the portfolio', async () => {
    const context = await contextFor('Hvað er staðan?');
    const result = await run('get_project_overview', { projectId: 'Nonexistent Project' }, context);

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('Could not identify the project');
    expect(result.content).toContain('NOT a zero result');
    // LOW 4: no doubled article ("any a project overview").
    expect(result.content).toContain('I did not read any project overview');
    expect(result.content).not.toContain('any a project overview');
    expect(calls.some((call) => call.command === 'task:list')).toBe(false);
  });

  it('asks which project when none is named and there is no active project', async () => {
    const context = await contextFor('Hvað er staðan?');
    const result = await run('get_project_overview', {}, context);

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.content).toContain('Which project should I summarise?');
    expect(result.content).toContain('Alpha Project');
    expect(result.content).toContain('Beta Project');
    expect(calls.some((call) => call.command === 'task:list')).toBe(false);
  });

  it('resolves a project by exact name supplied by the model', async () => {
    const context = await contextFor('Hvað er staðan?');
    const result = await run('get_project_overview', { projectId: 'Alpha Project' }, context);
    expect(result.metadata?.projectId).toBe(ALPHA_ID);
    expect(result.content).toContain('Alpha Project');
    expect(result.content).not.toContain('BETA-ONLY');
  });

  it('REFUSES an unparseable `since` before reading any register', async () => {
    const context = await contextFor('Hvað er staðan?', ALPHA_ID);
    for (const since of ['2026-02-31', '1700000000', 'not-a-date']) {
      calls = [];
      const result = await run('get_project_overview', { since }, context);
      expect(result.metadata?.notApplied).toBe(true);
      expect(result.metadata?.outcomeCode).toBe('INVALID_ARGUMENT');
      expect(result.content).toContain('"since" must be');
      expect(calls.some((call) => call.command === 'task:list')).toBe(false);
    }
  });

  it('uses a recorded review baseline when no `since` is supplied', async () => {
    // Commit through the production path so the module's session cache and the
    // durable `app_state` value agree — exactly what delivery does.
    const { commitCompletedProjectReview } = await import('../lib/projectIntelligence');
    await commitCompletedProjectReview(ALPHA_ID, {
      at: fixture.now - 2 * 86_400_000,
      id: 'task-a4',
    });
    calls = [];
    const context = await contextFor('Hvað er staðan?', ALPHA_ID);
    const result = await run('get_project_overview', {}, context);

    expect(result.content).toContain('BREYTINGAR SÍÐAN FYRRI YFIRFERÐ');
    expect(result.content).toContain('skráða yfirferðin');
    expect(result.metadata?.reviewMark).toMatchObject({ at: expect.any(Number), id: expect.any(String) });
  });

  it('reports a failed register as UNKNOWN, not as empty', async () => {
    failRisk = true;
    const context = await contextFor('Hvað er staðan?', ALPHA_ID);
    const result = await run('get_project_overview', {}, context);

    expect(result.metadata?.partial).toBe(true);
    // A partial read must not advance the delivery bookmark: the failed
    // register's rows were never seen.
    expect(result.metadata?.reviewMark).toBeUndefined();
    expect(result.content).toContain('Áhættur: ÓÞEKKT');
    expect(result.content).toContain('database is locked');
    expect(result.content).not.toContain('Engin opin áhætta er skráð');
    expect(unexpectedCommands()).toEqual([]);
  });

  it('fails the whole overview when the tasks cannot be read — never an empty project', async () => {
    failTasks = true;
    const context = await contextFor('Hvað er staðan?', ALPHA_ID);
    const result = await run('get_project_overview', {}, context);

    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.isError).toBe(true);
    expect(result.metadata?.outcomeCode).toBe('TASKS_UNAVAILABLE');
    expect(result.content).toContain('NOT an empty project');
    expect(unexpectedCommands()).toEqual([]);
  });
});

describe('project review baseline — durable, monotonic, completed-and-persisted', () => {
  it('the interactive controller commits the mark only after a persisted answer', () => {
    const controller = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'),
      'utf8'
    );

    // commit must sit behind the completed-and-persisted guard, not on analysis.
    expect(controller).toContain("if (call.name !== 'get_project_overview') continue;");
    expect(controller).toContain('call.resultMetadata?.reviewMark');
    expect(controller).toContain('commitCompletedProjectReview(projectId');
    expect(controller).toContain('if (!signal?.aborted && fullContent.trim()) {');
    // A `project_pulse` execution claim has no chat tool that could prove it.
    expect(controller).toContain('claimsProjectPulseExecution(modelOwnedText)');

    // The deterministic route persists first and commits second. This is the
    // completed-and-persisted checkpoint; it is NOT a read receipt.
    const persistIndex = controller.indexOf(
      'await this.updateContext(context, cleanMessage, response);'
    );
    const markIndex = controller.indexOf('await commitCompletedProjectReview(completedProjectId');
    expect(persistIndex).toBeGreaterThanOrEqual(0);
    expect(markIndex).toBeGreaterThanOrEqual(0);
    expect(persistIndex).toBeLessThan(markIndex);
  });

  it('advances only forward and persists through app_state', async () => {
    const {
      loadProjectReviewMark,
      commitCompletedProjectReview,
    } = await import('../lib/projectIntelligence');
    const projectId = 'cccccccc-3333-4333-8333-333333333333';

    expect(await loadProjectReviewMark(projectId)).toBeNull();

    await commitCompletedProjectReview(projectId, { at: 2_000, id: 'row-b' });
    expect(await loadProjectReviewMark(projectId)).toEqual({ at: 2_000, id: 'row-b' });
    expect(reviewState[projectId]).toEqual({ at: 2_000, id: 'row-b' });

    // Older delivery is ignored; equal mark with a lower id is ignored.
    await commitCompletedProjectReview(projectId, { at: 1_000, id: 'row-z' });
    await commitCompletedProjectReview(projectId, { at: 2_000, id: 'row-a' });
    expect(await loadProjectReviewMark(projectId)).toEqual({ at: 2_000, id: 'row-b' });

    // A later mark advances.
    await commitCompletedProjectReview(projectId, { at: 3_000, id: 'row-c' });
    expect(await loadProjectReviewMark(projectId)).toEqual({ at: 3_000, id: 'row-c' });
    expect(reviewState[projectId]).toEqual({ at: 3_000, id: 'row-c' });
  });

  it('a mark for one project never advances another project', async () => {
    const { loadProjectReviewMark, commitCompletedProjectReview } = await import(
      '../lib/projectIntelligence'
    );
    const alpha = 'dddddddd-4444-4444-8444-444444444444';
    const beta = 'eeeeeeee-5555-4555-8555-555555555555';
    await commitCompletedProjectReview(alpha, { at: 9_000, id: 'alpha-row' });
    expect(await loadProjectReviewMark(alpha)).toEqual({ at: 9_000, id: 'alpha-row' });
    expect(await loadProjectReviewMark(beta)).toBeNull();
  });
});
