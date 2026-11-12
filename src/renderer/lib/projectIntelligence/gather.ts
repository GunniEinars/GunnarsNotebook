/**
 * B2 — the ONE read-only gather for a project overview.
 *
 * Every source is an EXISTING command. No schema change, no new table, no new
 * backend query: the roll-up composes the registers the application already
 * persists.
 *
 * A failed source is a FAILURE, never an empty register. `project:get` and
 * `task:list` are required (an overview without the project or its tasks cannot
 * answer "what is the current status"); the other registers degrade to an
 * explicit UNKNOWN section with its reason.
 */

import { tauriAdapter } from '../tauriAdapter';
import { gatherProjectBriefing } from './briefing';
import { buildProjectOverview } from './overview';
import { gatherProjectReview, reviewAnalysisRuntime } from './reviewGather';
import type { OutputLanguage } from '../outputLanguage';
import type {
  ProjectOverviewMode,
  OverviewChangeOrder,
  OverviewCoordinationInterface,
  OverviewCoordinationMilestone,
  OverviewDeliverable,
  OverviewEntityLink,
  OverviewMeetingMinutes,
  OverviewProject,
  OverviewRisk,
  OverviewRfi,
  OverviewSource,
  OverviewTask,
  ProjectOverview,
  ReviewBaseline,
  SourceReadFailure,
} from './types';

export type ProjectOverviewReadErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_MISMATCH'
  | 'TASKS_UNAVAILABLE';

export class ProjectOverviewReadError extends Error {
  readonly code: ProjectOverviewReadErrorCode;

  constructor(code: ProjectOverviewReadErrorCode, message: string) {
    super(message);
    this.name = 'ProjectOverviewReadError';
    this.code = code;
  }
}

export interface GatherProjectOverviewOptions {
  /** A canonical project id, already resolved by the caller. */
  projectId: string;
  baseline: ReviewBaseline;
  /**
   * `status` (the default) is the existing compact roll-up. `briefing` adds the
   * deterministic commitments and recorded-correspondence extras; it never
   * broadens the project scope or changes how the base roll-up is built.
   * `review` adds the deterministic briefing PLUS recorded meeting-action
   * reconciliation and bounded evidence selection.
   */
  mode?: ProjectOverviewMode;
  /**
   * A broad project ANALYSIS. It reuses the review gather (meeting-action
   * reconciliation + selected evidence) but reads every linked Notebook through
   * the document-led evidence profile and a larger bounded budget.
   */
  analysis?: boolean;
  /** The operator's own instruction. Used ONLY to rank review evidence. */
  requestText?: string;
  now?: number;
  /**
   * Reply language for APPLICATION-AUTHORED deterministic text (limitations,
   * warnings, computed-priority wording). Defaults to English.
   */
  language?: OutputLanguage;
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return Array.from(message).slice(0, 240).join('');
}

interface SettledRows<T> {
  rows: T[];
  failure?: SourceReadFailure;
}

async function readRows<T>(
  source: OverviewSource,
  read: () => Promise<unknown>
): Promise<SettledRows<T>> {
  try {
    const value = await read();
    if (!Array.isArray(value)) {
      return {
        rows: [],
        failure: { source, error: 'the command did not return a list' },
      };
    }
    return { rows: value as T[] };
  } catch (error) {
    return { rows: [], failure: { source, error: shortError(error) } };
  }
}

export async function gatherProjectOverview(
  options: GatherProjectOverviewOptions
): Promise<ProjectOverview> {
  const projectId = String(options.projectId ?? '').trim();
  if (!projectId) {
    throw new ProjectOverviewReadError(
      'PROJECT_NOT_FOUND',
      'A project id is required to build a project overview.'
    );
  }

  let project: OverviewProject | null = null;
  try {
    project = (await tauriAdapter.invoke<OverviewProject | null>(
      'project:get',
      projectId
    )) as OverviewProject | null;
  } catch (error) {
    throw new ProjectOverviewReadError(
      'PROJECT_NOT_FOUND',
      `The project could not be read (${shortError(error)}), so no overview was produced.`
    );
  }
  if (!project || !String(project.id ?? '').trim()) {
    throw new ProjectOverviewReadError(
      'PROJECT_NOT_FOUND',
      `Project ${projectId} was not found, so no overview was produced.`
    );
  }
  if (String(project.id) !== projectId) {
    // The command answered for a different row. Never build an overview whose
    // header and body could silently disagree about which project it describes.
    throw new ProjectOverviewReadError(
      'PROJECT_MISMATCH',
      `The project read did not match the requested project id (${projectId}), so no overview was produced.`
    );
  }

  const projectArg = { projectId };
  const [
    taskResult,
    deliverableResult,
    riskResult,
    rfiResult,
    coResult,
    minutesResult,
    milestoneResult,
    interfaceResult,
    linkResult,
  ] = await Promise.all([
    readRows<OverviewTask>('tasks', () => tauriAdapter.invoke('task:list', projectArg)),
    readRows<OverviewDeliverable>('deliverables', () =>
      tauriAdapter.invoke('deliverable_list', projectArg)
    ),
    readRows<OverviewRisk>('risks', () => tauriAdapter.invoke('risk:list', projectArg)),
    readRows<OverviewRfi>('rfis', () => tauriAdapter.invoke('rfi:list', projectArg)),
    readRows<OverviewChangeOrder>('change_orders', () => tauriAdapter.invoke('co:list', projectArg)),
    readRows<OverviewMeetingMinutes>('meeting_minutes', () =>
      tauriAdapter.invoke('meetingMinutes:list', projectArg)
    ),
    readRows<OverviewCoordinationMilestone>('coordination_milestones', () =>
      tauriAdapter.invoke('coordinationMilestone:list', projectArg)
    ),
    readRows<OverviewCoordinationInterface>('coordination_interfaces', () =>
      tauriAdapter.invoke('coordinationInterface:list', projectArg)
    ),
    readRows<OverviewEntityLink>('entity_links', () =>
      tauriAdapter.invoke('entity_link_list', projectArg)
    ),
  ]);

  if (taskResult.failure) {
    throw new ProjectOverviewReadError(
      'TASKS_UNAVAILABLE',
      `The tasks could not be read (${taskResult.failure.error}), so no overview was produced. ` +
        'This is NOT an empty project.'
    );
  }

  const sourceFailures: SourceReadFailure[] = [
    deliverableResult.failure,
    riskResult.failure,
    rfiResult.failure,
    coResult.failure,
    minutesResult.failure,
    milestoneResult.failure,
    interfaceResult.failure,
    linkResult.failure,
  ].filter((failure): failure is SourceReadFailure => Boolean(failure));

  const now = options.now ?? Date.now();
  const overview = buildProjectOverview(
    {
      project,
      tasks: taskResult.rows,
      deliverables: deliverableResult.rows,
      risks: riskResult.rows,
      rfis: rfiResult.rows,
      changeOrders: coResult.rows,
      meetingMinutes: minutesResult.rows,
      coordinationMilestones: milestoneResult.rows,
      coordinationInterfaces: interfaceResult.rows,
      entityLinks: linkResult.rows,
      now,
      baseline: options.baseline,
      sourceFailures,
    },
    options.language ?? 'en'
  );

  if (options.mode !== 'briefing' && options.mode !== 'review') return overview;

  // The briefing extras are attached AFTER the canonical roll-up is built, so
  // `buildProjectOverview` and every status-mode answer remain untouched. A
  // failed commitment/communication read is carried as an explicit failed
  // source inside the extras — never as an empty register.
  const briefing = await gatherProjectBriefing({
    projectId,
    project,
    tasks: taskResult.rows,
    deliverables: deliverableResult.rows,
    risks: riskResult.rows,
    rfis: rfiResult.rows,
    changeOrders: coResult.rows,
    meetingMinutes: minutesResult.rows,
    coordinationMilestones: milestoneResult.rows,
    coordinationInterfaces: interfaceResult.rows,
    baseline: options.baseline,
    changesSince: overview.changesSince,
    now,
    language: options.language ?? 'en',
  });

  if (options.mode === 'briefing') return { ...overview, briefing };

  // ── Increment 1C — the review extension ────────────────────────────────────
  //
  // The review reads the SAME rows the roll-up already read (no second project
  // read), reconciles recorded meeting actions against THIS project's tasks and
  // selects a bounded evidence bundle through the ONE evidence builder. A failed
  // meeting-minutes read is passed through as a failed source, never as "no
  // actions".
  const reviewBundle = await gatherProjectReview({
    projectId,
    projectName: String(project.name ?? '').trim() || projectId,
    tasks: taskResult.rows,
    meetingMinutes: minutesResult.rows,
    minutesFailed: Boolean(minutesResult.failure),
    ...(minutesResult.failure ? { minutesError: minutesResult.failure.error } : {}),
    requestText: String(options.requestText ?? ''),
    now,
    runtime: reviewAnalysisRuntime(),
    language: options.language ?? 'en',
    analysis: options.analysis === true,
  });

  return {
    ...overview,
    briefing,
    review: reviewBundle.review,
    reviewAnalysisInput: {
      evidenceText: reviewBundle.evidenceText,
      factsDigest: reviewBundle.factsDigest,
      sources: reviewBundle.sources,
      notebooks: reviewBundle.notebooks,
      coverageSources: reviewBundle.coverageSources,
      ...(reviewBundle.latestMeetingDocument
        ? { latestMeetingDocument: reviewBundle.latestMeetingDocument }
        : {}),
      ...(reviewBundle.meetingDocumentsNotInRegister
        ? { meetingDocumentsNotInRegister: reviewBundle.meetingDocumentsNotInRegister }
        : {}),
      ...(reviewBundle.newestRegisterMeetingDateIso
        ? { newestRegisterMeetingDateIso: reviewBundle.newestRegisterMeetingDateIso }
        : {}),
      reconciliationScope: reviewBundle.reconciliationScope,
      ...(reviewBundle.sourceFreshness ? { sourceFreshness: reviewBundle.sourceFreshness } : {}),
      deterministicSummary: reviewBundle.deterministicSummary,
      deterministicPriorities: reviewBundle.deterministicPriorities,
    },
  };
}
