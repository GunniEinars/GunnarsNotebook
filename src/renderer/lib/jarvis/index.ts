/**
 * JARVIS facade. This is the ONE entry point the rest of the app uses:
 * boot recovery/supervision, the tool bridge, and the chat trigger.
 */

import type { ExecutionContext, ToolResult } from '../toolExecutor';
import { jarvisEngine } from './engine';
import { setJarvisStartHandler, type JarvisToolStartArgs } from './startBridge';
import { authorizeJarvisToolStart } from './toolAuthority';
import type { JarvisStartResult, StartJarvisWorkflowInput } from './types';

export { JarvisEngine, jarvisEngine } from './engine';
export type { JarvisEngineDeps } from './engine';
export * from './types';
export {
  isJarvisWorkflowRequest,
  isExplicitOfflineRequest,
  resolveRequestedWorkerRuntime,
  describeJarvisRequest,
  buildJarvisPlan,
  validateJarvisPlan,
  planProgress,
} from './plan';
export { splitInstructionAndContent } from './instructionBoundary';
export { jarvisWriteAuthority } from './writeInstructionLead';
export type { JarvisWriteAuthorityDecision } from './writeInstructionLead';
export { issueJarvisTurnAuthority, isJarvisTurnAuthority } from './turnAuthority';
export type { JarvisTurnAuthority } from './turnAuthority';
export { planIntegrityDigest, reconcilePlanAndSteps, revalidateStoredRun } from './runIntegrity';
export { runAnalysisWorker, parseWorkerReply, validateWorkerFindings, buildWorkerPrompt } from './worker';
export {
  createCloudWorkerTransport,
  createLocalWorkerTransport,
  resolveWorkerTransport,
  localModelIdMatches,
  localModelPathMatches,
  JarvisTransportError,
} from './transport';
export type {
  JarvisWorkerTransport,
  JarvisTransportPreflight,
  JarvisTransportRequest,
  JarvisTransportResponse,
  JarvisLocalIdentity,
  JarvisLocalPrerequisites,
} from './transport';
export { parseSynthesisReply, buildSynthesisPrompt, sanitizeSynthesisArgs, verifyAnswerReferences } from './synthesis';
export { recoverJarvisRunsOnBoot, serializeJarvisRuns, parseJarvisRuns } from './store';
export { authorizeJarvisToolStart } from './toolAuthority';

let initialized: Promise<void> | null = null;

/**
 * The ONE production handler for a MODEL-originated `start_jarvis_workflow`.
 *
 * Exported so the trust contract can be exercised directly in tests with the
 * real controller context, in addition to being registered with the executor
 * bridge. It reads authority ONLY from the app-minted turn grant: tool arguments,
 * the model's goal, retrieved text and prior turns can never create it.
 */
export async function handleJarvisToolStart(
  args: JarvisToolStartArgs,
  context?: ExecutionContext
): Promise<ToolResult> {
  try {
    const authority = authorizeJarvisToolStart({
      goal: args.goal,
      projectId: args.projectId,
      workerRuntime: args.workerRuntime,
      offline: args.offline,
      // The immutable full-message decision minted by the interactive turn.
      // Absent for every non-chat caller (Telegram/renderer bridge/loop), which
      // therefore fails closed — exactly as before.
      turnAuthority: context?.jarvisTurnAuthority,
      // NEVER `rawUserMessage`: on the Notebook surface that is the composed
      // model prompt (documents + instruction). This is a cross-check against
      // the grant, not the authority itself.
      userMessage: String(context?.trustedUserMessage ?? ''),
      userMessageTrusted: Boolean(context?.trustedUserMessage?.trim()),
      contextProjectId: context?.projectId,
    });
    if (!authority.ok) {
      return {
        content: authority.reason,
        metadata: { notApplied: true },
      };
    }
    const sources = readToolSources(args.sources);
    const result = await jarvisEngine.start({
      userMessage: authority.userMessage,
      goal: authority.goal,
      instructionText: authority.instructionText,
      writesAuthorized: authority.writesAuthorized,
      userMessageTrusted: true,
      conversationId: String(context?.sessionId || 'default-main-chat'),
      // P1-02a — the tool path may prompt only on a real interactive surface.
      // Anything else is headless and fails closed for cloud. JARVIS obtains
      // its OWN per-run feature grant; it does not reuse the chat turn's.
      surface: context?.cloudConsentSurface === 'interactive' ? 'interactive' : 'headless',
      ...(authority.projectId ? { projectId: authority.projectId } : {}),
      ...(authority.workerRuntime ? { workerRuntime: authority.workerRuntime } : {}),
      sources,
      surfaceArtifactId: String(args.artifactId ?? '') || undefined,
      surfaceArtifactTitle: String(args.artifactTitle ?? '') || undefined,
    });
    return {
      content: result.message,
      metadata: {
        jarvisRunId: result.runId,
        jarvisStarted: true,
        jarvisMode: result.plan.mode,
        jarvisSteps: result.plan.steps.length,
      },
    };
  } catch (e) {
    return {
      content: `${e instanceof Error ? e.message : String(e)} Nothing was changed.`,
      metadata: { notApplied: true },
    };
  }
}

function registerToolBridge(): void {
  setJarvisStartHandler(handleJarvisToolStart);
}

function readToolSources(raw: unknown): Array<{ id: string; label?: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ id: string; label?: string }> = [];
  for (const item of raw.slice(0, 3)) {
    if (typeof item === 'string' && item.trim()) {
      out.push({ id: item.trim() });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = String(record.id ?? record.docId ?? record.sourceId ?? '').trim();
    if (!id) continue;
    const label = String(record.label ?? record.name ?? '').trim();
    out.push({ id, ...(label ? { label } : {}) });
  }
  return out;
}

/**
 * Boot wiring. Idempotent; safe to call from the boot effect and again from a
 * lazily-mounted surface. It NEVER starts proactive monitoring — JARVIS is
 * independent of `autonomousAgentEnabled`.
 */
export function initializeJarvis(): Promise<void> {
  if (initialized) return initialized;
  initialized = (async () => {
    try {
      registerToolBridge();
      await jarvisEngine.ensureLoaded();
      jarvisEngine.startSupervisor();
    } catch (e) {
      // A failed initialization leaves the tool bridge registered; starting a
      // workflow will then report the real failure instead of doing nothing.
      console.warn('[Jarvis] Initialization failed:', e);
    }
  })();
  return initialized;
}

/**
 * Every production entry point must state that its `userMessage` really is the
 * operator's own turn. A composed prompt (documents + instruction) cannot be
 * accepted merely because the caller did not pass `false`.
 */
function requireTrustedUserMessage(input: StartJarvisWorkflowInput): void {
  if (input.userMessageTrusted !== true) {
    throw new Error(
      'This workflow request could not be tied to the operator’s own message, so none was started. ' +
        'Nothing was changed.'
    );
  }
}

/** Start a workflow from the chat surface. */
export async function startJarvisFromChat(input: StartJarvisWorkflowInput): Promise<JarvisStartResult> {
  requireTrustedUserMessage(input);
  await initializeJarvis();
  // The chat surface is interactive: the ONE global consent host can render the
  // feature prompt. A caller may narrow this, never widen it.
  return jarvisEngine.start({ surface: 'interactive', ...input });
}

/**
 * The ONLY way a proactive trigger may involve JARVIS: propose a paused run.
 * It executes nothing until the operator resumes it.
 */
export async function proposeJarvisWorkflow(input: StartJarvisWorkflowInput): Promise<JarvisStartResult> {
  requireTrustedUserMessage(input);
  await initializeJarvis();
  return jarvisEngine.proposeWorkflow(input);
}

/** The tool path (advertised to the model). */
export { executeJarvisToolStart } from './startBridge';
