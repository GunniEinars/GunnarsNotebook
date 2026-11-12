/**
 * The ambient pipeline, once per autonomous cycle:
 *
 *   new provider records → project association → bounded analysis →
 *   validated findings → proposals / information
 *
 * It runs AFTER the existing watchers have read Outlook (they own the COM read;
 * this consumes what they fetched) and BEFORE planning, so a cycle reasons about
 * the day's mail with the ledger already updated. Order matters and is the same
 * reason the intent runner runs before the rate-limit gate: a commitment the user
 * asked Atlas to keep must not be skipped because a budget ran out, and evidence
 * that has already been paid for must not be dropped because a plan failed.
 *
 * What it deliberately does NOT do:
 *   - No mutation. Ever. Findings become proposals; the PM approves; the existing
 *     executor writes. `wasApplied()` still decides the truth.
 *   - No analysis of a communication whose project is not `trusted`. An ambiguous
 *     message is a question for a person, and analysing it would invite exactly
 *     the wrong-project inference the association states exist to prevent.
 *   - No re-analysis of an unchanged, already-analysed message (§34).
 *   - No local model. `analyzeCommunication` refuses without a cloud provider, and
 *     the message stays queued rather than being answered by a 4B.
 */

import { appLog, appWarn } from '../../store/useLogStore';
import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { DATA_CHANGED_EVENT } from '../constants';
import { recordAtlasActivity, resolveActivityForSource } from '../atlasActivity';
import { associateCommunication, serializeCandidates } from './association';
import { collectEntityCandidates, resolveReferencesToProjects } from './entityCandidates';
import { validateFindings } from './findings';
import {
  analyzeCommunication,
  buildAnalysisPacket,
  selectAnalysisCandidates,
  type AnalysisInput,
} from './analysis';
import {
  authorizeCloudDispatch,
  authorizeCloudDispatchWithConsent,
  authorizationFromRequest,
  buildCloudDispatchRequest,
  grantBackgroundCloudConsent,
  CLOUD_CONSENT_HEADLESS_NOTICE,
  type TurnCloudAuthorization,
} from '../cloudConsent';
import { cloudDispatchRecipients } from '../cloudDestination';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { raiseCommunicationProposal } from './proposals';
import { ingestCalendarMeetings, ingestInboxMessages } from './sync';
import { ANALYSIS_VERSION, parseStoredAnalysis } from './types';
import { cloudAvailable } from '../aiRouting';
import { isTerminalProjectStatus, manageableProjects } from '../projectLifecycle';
import { loadThreadEntityIds, rememberThreadEntities } from './threadEntityMemory';
import {
  createLoopsFromFindings,
  listOpenLoops,
  reconcileLoopsWithCanonicalState,
  resolveOpenLoop,
  waitingLoopsResolvedBy,
} from '../assistant/openLoops';
import type { AssistantOpenLoop } from '../bindings';
import type { InboxPollResult } from '../inboxWatcher';
import type { CalendarPollResult } from '../calendarWatcher';
import type { ProjectRef } from '../projectTextMatch';
import { loadProjectParticipantTokens, withParticipantTokens } from './participants';
import type { CommunicationFinding, AssociationState, Communication, StoredAnalysis } from './types';

/**
 * Cloud calls per cycle. Flash-Lite is cheap, but "cheap" multiplied by an
 * unbounded backlog on every 35-minute tick is how a feature becomes expensive
 * without anyone deciding it should be. The queue drains oldest-first, so a cap
 * delays work rather than losing it.
 */
export const MAX_ANALYSES_PER_CYCLE = 5;

/** Associations are free (no model call), but still bounded to keep a tick short. */
export const MAX_ASSOCIATIONS_PER_CYCLE = 40;

/** After this many failed attempts a message stops being retried automatically. */
export const MAX_ANALYSIS_ATTEMPTS = 3;

export interface CommunicationIntelligenceResult {
  seen: number;
  created: number;
  examined: number;
  newlyTrusted: number;
  newlyAmbiguous: number;
  analyzed: number;
  analysisFailed: number;
  /**
   * Communications left `pending` because the cloud batch was not authorized.
   * This is not a provider failure: the event that would make it in scope is a
   * human answer, so the row is deliberately untouched.
   */
  analysisNotAuthorized: number;
  /** The authorization result for this run's analysis batch, stated verbatim. */
  analysisAuthorizationOutcome: string;
  analysisAuthorizationNotice: string;
  /** Not-yet-started meetings, left pending by design (analysed after they begin). */
  deferred: number;
  /**
   * Evidence deferred by the project's lifecycle — a Frozen or Closed project
   * records mail but generates no analysis.
   *
   * Kept APART from `deferred` because the two look identical in a count and
   * mean opposite things to the user: one is "wait until the meeting starts",
   * the other is "nothing will happen here until you reactivate the project".
   * A single number made a deliberately deferred item look like unexplained
   * unfinished work, and made the lifecycle case read as "future meeting".
   */
  deferredLifecycle: number;
  /** Distinct projects whose evidence this run deferred by lifecycle. */
  deferredLifecycleProjectIds: string[];
  /** Rows re-queued because they carry an older `ANALYSIS_VERSION`. */
  rearmed: number;
  proposalsCreated: number;
  proposalsSuperseded: number;
  /** Open loops created from validated findings this run (v3.67.0). */
  openLoopsCreated: number;
  /** Open loops resolved by evidence or by their canonical row finishing. */
  openLoopsResolved: number;
  /**
   * Bounded human-readable conclusions from the messages analysed in THIS run.
   * The review surface needs a synthesis it can show even when the chat model
   * does not produce prose; it is still evidence-first (subject + [id:]).
   */
  keyFindings: Array<{
    communicationId: string;
    projectId: string;
    subject: string;
    summary: string;
  }>;
  /**
   * Projects whose correspondence was analysed this run. Open-loop
   * reconciliation reads canonical rows and is therefore scoped to exactly
   * these — running it for the whole portfolio on every cycle was repeat work
   * with nothing to reconcile.
   */
  analysedProjectIds: string[];
  /** Projects the proposals raised in this call belong to (for the one note). */
  proposalProjectIds: string[];
  /**
   * The analysis queue around this call: how many project-scoped messages were
   * awaiting analysis before it ran, and how many still are after it. The
   * assistant surface reports these verbatim ("5 analysed now; 7 remain") —
   * a cap must never be presented as full coverage, so the numbers come from
   * the queue itself rather than from arithmetic on the caller's side.
   */
  analysisQueueBefore: number;
  analysisQueueAfter: number;
  /** True when the queue count hit the listing cap (the real total is higher). */
  analysisQueueCapped: boolean;
  /**
   * True when the user explicitly asked for this run. Affects reporting only.
   */
  manualTrigger: boolean;
  /**
   * Communications whose meaning is now carried by a validated analysis, by
   * ledger id and by PROVIDER id. The planning prompt uses the provider ids to
   * stop re-reading the same mail as raw text — one mail must not be acted on
   * twice by two paths — while the ledger ids are what the surfaces key on.
   */
  interpretedIds: string[];
  interpretedExternalIds: string[];
}

export type CommunicationsAnalysisSource = 'interactive' | 'background' | 'headless';

/**
 * WHO is asking for this run, and therefore what can authorize a cloud call.
 *
 *  - `interactive` — a real chat surface. The ONE shared consent bar is used.
 *  - `background` — the opt-in watcher. This must be supplied by the watcher
 *    itself; the pipeline then verifies the watcher setting is still on and
 *    mints a bounded, batch-scoped grant. It never prompts.
 *  - `headless` — Telegram/operator and any future caller. No prompt is
 *    possible, so only an ALREADY-LIVE grant for this conversation can
 *    authorize; otherwise the queue is left untouched.
 */
export interface CommunicationsAnalysisAuthorization {
  source: CommunicationsAnalysisSource;
  conversationId?: string;
  signal?: AbortSignal;
}

export interface RunCommunicationIntelligenceInput {
  inbox?: InboxPollResult | null;
  calendar?: CalendarPollResult | null;
  now?: number;
  /**
   * Scope the whole run to ONE project: association updates, the analysis
   * queue, the cloud batch and the reported counts. A portfolio run omits it.
   * A project-scoped cloud grant may then cover the analysis batch, because
   * every message in it is provably in scope.
   */
  projectId?: string;
  /**
   * Analyses allowed in THIS call. Defaults to `MAX_ANALYSES_PER_CYCLE`, which
   * is what the autonomous loop must keep using — bounded cost per tick. A
   * user-invoked review passes its own (still bounded) figure, and whatever it
   * leaves behind is reported as remaining, never silently dropped.
   */
  maxAnalyses?: number;
  /** True when the user explicitly asked for this run (affects reporting only). */
  manualTrigger?: boolean;
  /**
   * Required to analyse anything. Omitted means `headless` (fail closed): a
   * caller that has not thought about authorization gets no cloud call.
   */
  analysisAuthorization?: CommunicationsAnalysisAuthorization;
}

export async function runCommunicationIntelligence(
  input: RunCommunicationIntelligenceInput,
): Promise<CommunicationIntelligenceResult> {
  const result: CommunicationIntelligenceResult = {
    seen: 0,
    created: 0,
    examined: 0,
    newlyTrusted: 0,
    newlyAmbiguous: 0,
    analyzed: 0,
    analysisFailed: 0,
    analysisNotAuthorized: 0,
    analysisAuthorizationOutcome: 'not-requested',
    analysisAuthorizationNotice: '',
    deferred: 0,
    deferredLifecycle: 0,
    deferredLifecycleProjectIds: [],
    rearmed: 0,
    proposalsCreated: 0,
    proposalsSuperseded: 0,
    openLoopsCreated: 0,
    openLoopsResolved: 0,
    keyFindings: [],
    analysedProjectIds: [],
    proposalProjectIds: [],
    analysisQueueBefore: 0,
    analysisQueueAfter: 0,
    analysisQueueCapped: false,
    manualTrigger: input.manualTrigger === true,
    interpretedIds: [],
    interpretedExternalIds: [],
  };

  try {
    if (input.inbox?.ok) {
      // The paged catch-up already persisted every message it fetched, and only
      // it knows whether the whole window was covered — so its own counters are
      // the ingestion accounting. The fallback exists for callers that hand the
      // pipeline a raw list (tests, tools) rather than a completed sync.
      const ingested = input.inbox.sync;
      if (ingested) {
        result.seen += ingested.seen;
        result.created += ingested.created;
      } else {
        const ingest = await ingestInboxMessages(input.inbox.messages ?? []);
        result.seen += ingest.seen;
        result.created += ingest.created;
      }
      if (input.inbox.sync?.catchUpIncomplete) {
        // A wider read is still in progress. Say so once per cycle at log level:
        // it is normal (bounded work), but it must be visible when it persists.
        appLog('[Communications]', 'Inbox catch-up still in progress', {
          reason: input.inbox.sync.catchUpReason,
          batches: input.inbox.sync.batches,
          fetched: input.inbox.sync.fetched,
          gapHours: input.inbox.sync.gapHours,
        });
      }
    }
    if (input.calendar?.ok) {
      const meetings = input.calendar.meetings ?? [];
      // A meeting is only worth recording once its project can be reasoned about;
      // recording every personal calendar entry would turn the ledger into the
      // user's whole calendar, which §11 forbids for mail and would be worse here.
      const relevant = meetings.filter((m) => m.entryId && String(m.subject ?? '').trim().length > 0);
      const ingested = input.calendar.sync;
      if (ingested) {
        result.seen += ingested.seen;
        result.created += ingested.created;
      } else {
        const ingest = await ingestCalendarMeetings(relevant);
        result.seen += ingest.seen;
        result.created += ingest.created;
      }
    }
  } catch (e) {
    appWarn('[Communications]', 'Ingestion failed', { error: String(e) });
  }

  let projects: ProjectRef[] = [];
  let analysisEligible = new Set<string>();
  try {
    const all = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
    // Two pools from one read, and the difference between them is the whole
    // "evidence vs management" distinction:
    //
    //   • `projects` — every project that is not finished with. A Frozen or
    //     Closed project is still IN this pool, so its mail is still associated,
    //     still filed in the ledger and still available to its thread memory.
    //     Excluding it here would blind the record; the release requires the
    //     opposite.
    //   • `analysisEligible` — projects Atlas may MANAGE. Only these get
    //     analysed, and only their findings can become proposals. A deferred
    //     message stays `pending`, so reactivating the project picks it up
    //     through this same idempotent path — nothing is lost, nothing is
    //     duplicated.
    analysisEligible = new Set(manageableProjects(all).map((p) => p.id));
    projects = all
      // The association pool: a Frozen or Closed project still ACCEPTS evidence
      // (its mail is filed, its threads keep their memory) — what it does not
      // accept is management. Excluding it here would blind the ledger; the
      // management gates live in the pipeline's analysis step and in
      // `projectAuthority`, not in whether a message can be placed on a project.
      .filter((p) => !isTerminalProjectStatus(p.status))
      .map((p) => ({ id: p.id, name: p.name, projectNr: p.projectNr }));
  } catch {
    // No projects means no association is possible; everything stays unresolved
    // rather than being attributed to a project by accident.
    projects = [];
  }

  const knownContacts = await loadKnownContacts(projects);

  // Participant tokens from the project's OWN contacts and observed
  // correspondence. `G9b`, `G9/G11` and a Krones message are the same project's
  // work even when the code is absent or carries a scope suffix; the matcher
  // resolves a participant only when exactly one candidate project claims it.
  try {
    projects = withParticipantTokens(projects, await loadProjectParticipantTokens(projects));
  } catch (e) {
    appWarn('[Communications]', 'Could not load project participants for association', {
      error: String(e),
    });
  }

  const projectScopeId = input.projectId?.trim() || undefined;
  await associatePending(result, projects, knownContacts, projectScopeId);
  await analyzePending(result, projects, {
    maxAnalyses: input.maxAnalyses,
    analysisEligible,
    projectId: projectScopeId,
    authorization: input.analysisAuthorization ?? { source: 'headless' },
  });

  // Open loops whose canonical row has finished. Two bounds, both deliberate:
  // only projects whose correspondence was ANALYSED this run (a project with no
  // new evidence has nothing that could have completed), and only those Atlas
  // may MANAGE — for a Frozen or Closed project the loops are deferred, not
  // resolved (release Part N — evidence is preserved, management is deferred).
  const reconcileTargets = result.analysedProjectIds.filter((id) => analysisEligible.has(id));
  for (const projectId of reconcileTargets) {
    try {
      result.openLoopsResolved += await reconcileLoopsWithCanonicalState(projectId);
    } catch (e) {
      appWarn('[Communications]', 'Open-loop reconciliation failed for one project', {
        projectId,
        error: String(e),
      });
    }
  }

  if (result.proposalsCreated > 0 && result.manualTrigger) {
    // ONE low-noise note per batch, and only when the user actually asked for
    // this review. The autonomous loop's own alerts are unchanged: it already
    // has `send_telegram_message`, the daily digest and routine narration, and
    // a second notification path firing on every cycle is exactly the chatter
    // this must not become. Fire-and-forget, dynamically imported so this
    // module keeps no static dependency on the messenger (and therefore on the
    // chat controller) at import time.
    const projectsInvolved = new Set(result.proposalProjectIds).size;
    const text =
      projectsInvolved > 1
        ? `New project information: ${result.proposalsCreated} possible updates across ${projectsInvolved} projects are waiting for your approval in Atlas.`
        : `New project information: ${result.proposalsCreated} possible update${result.proposalsCreated === 1 ? '' : 's'} waiting for your approval in Atlas.`;
    void import('../autonomousAgent/atlasMessenger')
      .then((m) => m.deliverAtlasMessage({ text }))
      .catch(() => {
        /* the proposal itself is durable; a failed note is not worth an error */
      });
  }

  if (result.newlyAmbiguous > 0 || result.analyzed > 0 || result.proposalsCreated > 0) {
    appLog('[Communications]', 'Communications processed', {
      examined: result.examined,
      newlyTrusted: result.newlyTrusted,
      newlyAmbiguous: result.newlyAmbiguous,
      analyzed: result.analyzed,
      proposals: result.proposalsCreated,
    });
  }

  return result;
}

/**
 * Senders already on record per project — the thread-continuation signal.
 *
 * Cached for the session: this is a WEAK signal by design (it is never decisive on
 * its own), it changes only when someone logs a new correspondent, and re-reading
 * every project's correspondence on every tick was one IPC call per project for a
 * list that almost never moves. `clearKnownContactCache()` exists for the manual
 * re-association path.
 */
const CONTACTS_TTL_MS = 30 * 60 * 1000;
let knownContactsCache: { at: number; map: Map<string, string[]> } | null = null;

export function clearKnownContactCache(): void {
  knownContactsCache = null;
}

// CANONICAL TRUTH OUTRANKS THE CACHE. Membership comes from the contact rows
// and the correspondence register, so a change to either must be seen at once —
// a person removed from a project kept counting as a member for up to thirty
// minutes, because nothing but the tests ever called the invalidator above
// (found in the 3.67.1 review).
if (typeof window !== 'undefined') {
  window.addEventListener(DATA_CHANGED_EVENT, (event: Event) => {
    const type = (event as CustomEvent<{ type?: string }>).detail?.type;
    if (type === 'contact' || type === 'project' || type === 'email_intel' || type === 'all') {
      clearKnownContactCache();
    }
  });
}

async function loadKnownContacts(projects: ProjectRef[]): Promise<Map<string, string[]>> {
  if (knownContactsCache && Date.now() - knownContactsCache.at < CONTACTS_TTL_MS) {
    return knownContactsCache.map;
  }
  const knownContacts = new Map<string, string[]>();
  const add = (projectId: string, who: string) => {
    const value = who.trim();
    if (!projectId || !value) return;
    const list = knownContacts.get(projectId) ?? [];
    if (!list.includes(value)) list.push(value);
    knownContacts.set(projectId, list);
  };
  try {
    for (const p of projects) {
      const emails =
        (await tauriAdapter.invoke<any[]>('emailIntel:list', { projectId: p.id }).catch(() => [])) || [];
      for (const e of emails) {
        add(p.id, String(e.senderEmail || ''));
        add(p.id, String(e.senderName || ''));
      }
    }
  } catch {
    /* correspondence history is a bonus signal, not a requirement */
  }
  // CANONICAL CONTACT MEMBERSHIP, like the correspondence history above: a
  // person linked to a project is a real signal for mail they send. It is a
  // `contact` tier signal and never an identification on its own (see
  // `association.ts`) — people work on several projects at once — so the
  // rule the release forbids ("sender belongs to X, therefore this mail is X")
  // is not what this adds.
  try {
    const contacts = (await tauriAdapter.invoke<any[]>('contact:list', {}).catch(() => [])) || [];
    for (const c of contacts) {
      const projectsJson = (() => {
        try {
          const parsed = JSON.parse(String(c.projects ?? '[]'));
          return Array.isArray(parsed) ? parsed.filter((x: unknown) => typeof x === 'string') : [];
        } catch {
          return [] as string[];
        }
      })();
      for (const projectId of projectsJson) {
        add(String(projectId), String(c.email ?? ''));
        add(String(projectId), String(c.name ?? ''));
      }
    }
  } catch {
    /* contact membership is a bonus signal, not a requirement */
  }
  knownContactsCache = { at: Date.now(), map: knownContacts };
  return knownContacts;
}

/**
 * Resolve the project for everything still unresolved.
 *
 * Only `unresolved` rows are re-examined: `ambiguous` is waiting for a PERSON
 * (§10), and `trusted`/`none` are already decided. Re-running an ambiguous message
 * through the same logic every cycle would produce the same answer and, worse,
 * would eventually look like progress when nothing had changed.
 */
async function associatePending(
  result: CommunicationIntelligenceResult,
  projects: ProjectRef[],
  knownContacts: Map<string, string[]>,
  projectScopeId?: string,
): Promise<void> {
  let pending: Communication[] = [];
  try {
    // A scoped review must be ABLE to reach the project's older unresolved rows.
    // At the old 40-row page the newest mail from other projects filled the page
    // and the 57 real G9 messages were never examined. 500 is the command's own
    // bound; the per-run write cap below still applies.
    pending =
      (await ipc.communication.list(
        undefined,
        'unresolved',
        undefined,
        undefined,
        projectScopeId ? 500 : MAX_ASSOCIATIONS_PER_CYCLE,
      )) ?? [];
  } catch (e) {
    appWarn('[Communications]', 'Could not load unresolved communications', { error: String(e) });
    return;
  }

  let processed = 0;
  for (const communication of pending) {
    if (processed >= MAX_ASSOCIATIONS_PER_CYCLE) break;
    try {
      const text = `${communication.subject}\n${communication.bodyText}`;
      const [entityProjects, threadProjects] = await Promise.all([
        resolveReferencesToProjects(text, projects),
        loadThreadProjects(communication),
      ]);

      const association = associateCommunication({
        subject: communication.subject,
        body: communication.bodyText,
        senderEmail: communication.senderEmail,
        senderName: communication.senderName,
        threadId: communication.threadId,
        projects,
        knownContacts,
        threadProjects,
        entityProjects,
      });

      const state: AssociationState =
        association.state === 'trusted' && association.projectId ? 'trusted' : association.state;

      // A project-scoped review touches only evidence that can belong to THAT
      // project. A message the engine places on another project is left exactly
      // as it was; a portfolio review would handle it in its own turn.
      if (projectScopeId) {
        if (association.projectId && association.projectId !== projectScopeId) continue;
        if (
          !association.projectId &&
          !association.candidates.some((c) => c.projectId === projectScopeId)
        ) {
          continue;
        }
      }
      result.examined += 1;
      processed += 1;

      await ipc.communication.update(communication.id, {
        projectId: state === 'trusted' ? association.projectId : null,
        associationState: state,
        associationEvidence: association.evidence,
        associationSource: association.source,
        associationCandidates: serializeCandidates(association.candidates),
      });

      if (state === 'trusted' && association.projectId) {
        result.newlyTrusted += 1;
        recordAtlasActivity({
          eventType: 'communication.associated',
          projectId: association.projectId,
          title: communication.kind === 'meeting' ? 'A meeting was linked to this project' : 'An email was linked to this project',
          summary: communication.subject,
          sourceType: 'communication',
          sourceId: communication.id,
          occurrenceId: 'associated',
          metadata: { matchedOn: association.evidence, source: association.source, kind: communication.kind },
        });
      } else if (state === 'ambiguous') {
        result.newlyAmbiguous += 1;
        // §43: an ambiguous association is one of the few things that genuinely
        // belongs in the Inbox. It is auto-resolved the moment the PM answers,
        // through the same mechanism every other attention item uses.
        recordAtlasActivity({
          eventType: 'communication.association_ambiguous',
          projectId: null,
          title: 'This message could belong to more than one project',
          summary: communication.subject,
          sourceType: 'communication',
          sourceId: communication.id,
          occurrenceId: 'ambiguous',
          metadata: {
            candidates: association.candidates.map((c) => ({ projectId: c.projectId, projectName: c.projectName })),
          },
        });
      }
    } catch (e) {
      appWarn('[Communications]', 'Association failed for one communication', {
        id: communication.id,
        error: String(e),
      });
    }
  }
}

/**
 * Thread memory, read from the ledger itself.
 *
 * A thread's project is whatever a PREVIOUS message in the same provider thread
 * was confirmed to be — no second table, and it self-heals: correct a message's
 * project and the rest of the thread follows from then on.
 */
async function loadThreadProjects(communication: Communication): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!communication.threadId) return map;
  try {
    const siblings =
      (await ipc.communication.thread(communication.provider, communication.threadId, communication.id, 6)) ?? [];
    for (const sibling of siblings) {
      if (sibling.associationState === 'trusted' && sibling.projectId) {
        map.set(communication.threadId, sibling.projectId);
        break;
      }
    }
  } catch {
    /* thread memory is an optimisation; its absence changes nothing about safety */
  }
  return map;
}

/**
 * The version contract, implemented.
 *
 * `ANALYSIS_VERSION` was stamped on every stored analysis and never compared, so
 * bumping it — the ONE documented way to invalidate stale conclusions after a
 * prompt, vocabulary or validation change — did nothing: a row kept the reading
 * of the older contract for ever, and the comment above the constant claimed
 * otherwise.
 *
 * Bounded, and safe to repeat: a re-analysis of an unchanged message produces the
 * same dedupe key, so an already-decided proposal is not raised again
 * (`proposals.ts` returns or supersedes the existing row) — and a CHANGED reading
 * supersedes the pending one, which is what the caller already expects.
 *
 * Only runs when a cloud provider is configured: re-arming without one would
 * spend the three attempts and mark the rows failed, which is the opposite of
 * recovering them.
 */
async function rearmStaleAnalyses(result: CommunicationIntelligenceResult): Promise<void> {
  const REARM_LIMIT = 25;
  if (!cloudAvailable()) return;

  let analysed: Communication[] = [];
  try {
    analysed = (await ipc.communication.list(undefined, undefined, 'analyzed', undefined, 200)) ?? [];
  } catch (e) {
    appWarn('[Communications]', 'Could not check for out-of-date analyses', { error: String(e) });
    return;
  }

  const stale = analysed
    .filter((c) => {
      const stored = parseStoredAnalysis(c.analysisJson);
      return !!stored && stored.version !== ANALYSIS_VERSION;
    })
    .slice(0, REARM_LIMIT);

  for (const row of stale) {
    try {
      await ipc.communication.update(row.id, { analysisState: 'pending', analysisAttempts: 0 });
      result.rearmed += 1;
    } catch (e) {
      appWarn('[Communications]', 'Could not queue an out-of-date analysis', { id: row.id, error: String(e) });
    }
  }
}

/**
 * Authorize ONE communications-analysis batch.
 *
 * The content is the exact packet for every message in this batch — bodies AND
 * the project candidate rows the model will be offered. A per-message prompt
 * would be both noisy and unsafe (twelve messages would supersede each other),
 * so the batch is one decision. `projectId` is deliberately `null`: a mailbox
 * review spans projects, and a Project-A chat grant must not silently cover
 * Project B's mail.
 */
async function authorizeAnalysisBatch(
  prepared: Array<{
    communication: Communication;
    projectId: string;
    project?: ProjectRef;
    input: AnalysisInput;
  }>,
  auth: CommunicationsAnalysisAuthorization,
  projectScopeId?: string,
): Promise<{
  authorization: TurnCloudAuthorization | null;
  outcome: string;
  notice: string;
}> {
  const packets = prepared.map((item) =>
    buildAnalysisPacket(selectAnalysisCandidates(item.input))
  );
  const content = JSON.stringify({ v: 1, messages: packets });
  const projectNames = [
    ...new Set(prepared.map((item) => item.project?.name).filter((n): n is string => !!n)),
  ];
  const primaryRecipient = cloudDispatchRecipients()[0];
  if (!primaryRecipient) {
    return {
      authorization: null,
      outcome: 'no-cloud-destination',
      notice: 'No cloud destination is configured, so no message was sent. Nothing was changed.',
    };
  }
  const req = buildCloudDispatchRequest({
    provider: useAiSettingsStore.getState().aiProvider,
    cloudProvider: primaryRecipient.provider,
    cloudModel: primaryRecipient.model,
    recipients: cloudDispatchRecipients(),
    conversationId: auth.conversationId ?? 'communications-review',
    // A portfolio review spans projects and is deliberately `null` here: a
    // Project-A grant must not cover Project B's mail. A project-scoped review
    // binds the batch to THAT project, which is what lets its consent cover it.
    projectId: projectScopeId ?? null,
    projectName:
      projectScopeId && projectNames.length > 0
        ? `${prepared.length} message(s) — ${projectNames[0]}`
        : projectNames.length > 0
          ? `${prepared.length} message(s) across ${projectNames.slice(0, 4).join(', ')}${projectNames.length > 4 ? '…' : ''}`
          : `${prepared.length} message(s)`,
    trigger: 'communications_analysis',
    surface:
      auth.source === 'interactive'
        ? 'interactive'
        : auth.source === 'background'
          ? 'background'
          : 'headless',
    content,
    payload: [{ role: 'user', content }],
    messageCount: prepared.length,
  });

  if (auth.source === 'background') {
    // The watcher opt-in is the independent authorization for the watcher's
    // OWN analysis — and it is PER SOURCE. A calendar-only opt-in must not
    // authorize mailbox analysis, and vice versa. Checked again at dispatch, so
    // turning the watcher off stops the next batch even if a cycle was already
    // scheduled.
    const settings = useAiSettingsStore.getState();
    const hasEmail = prepared.some((item) => item.input.kind === 'email');
    const hasMeeting = prepared.some((item) => item.input.kind === 'meeting');
    const missingEmail = hasEmail && !settings.inboxWatchEnabled;
    const missingCalendar = hasMeeting && !settings.calendarWatchEnabled;
    if (missingEmail || missingCalendar) {
      const which = [missingEmail ? 'mailbox' : '', missingCalendar ? 'calendar' : '']
        .filter(Boolean)
        .join(' and ');
      return {
        authorization: null,
        outcome: 'background-disabled',
        notice:
          `Background ${which} analysis is switched off, so no message was sent to the cloud model. ` +
          'Nothing was changed.',
      };
    }
    const authorization = grantBackgroundCloudConsent(req);
    return authorization
      ? { authorization, outcome: 'background-grant', notice: '' }
      : {
          authorization: null,
          outcome: 'background-unavailable',
          notice:
            'No cloud destination is configured for background analysis, so no message was sent. Nothing was changed.',
        };
  }

  if (auth.source === 'headless') {
    const decision = authorizeCloudDispatch(req);
    if (decision.allowed) {
      return {
        authorization: authorizationFromRequest(req, decision),
        outcome: decision.reason,
        notice: '',
      };
    }
    return {
      authorization: null,
      outcome: 'headless',
      notice: CLOUD_CONSENT_HEADLESS_NOTICE,
    };
  }

  const result = await authorizeCloudDispatchWithConsent(req, auth.signal);
  if (result.allowed && result.authorization) {
    return { authorization: result.authorization, outcome: result.outcome, notice: '' };
  }
  return {
    authorization: null,
    outcome: result.outcome,
    notice:
      result.notice ??
      'No cloud authorization was granted, so no message was analysed. Nothing was changed.',
  };
}

/**
 * Analyse everything trusted and awaiting analysis, bounded per cycle.
 *
 * A provider failure leaves the row `pending` (up to `MAX_ANALYSIS_ATTEMPTS`), so
 * a closed laptop lid or a rate-limited minute resolves itself later rather than
 * producing a finding or an error the user has to dismiss.
 */
async function analyzePending(
  result: CommunicationIntelligenceResult,
  projects: ProjectRef[],
  options: {
    maxAnalyses?: number;
    analysisEligible?: Set<string>;
    /** ONE project for a project-scoped review; omitted for a portfolio run. */
    projectId?: string;
    authorization: CommunicationsAnalysisAuthorization;
  },
): Promise<void> {
  const cap = Math.max(1, Math.min(options.maxAnalyses ?? MAX_ANALYSES_PER_CYCLE, 50));
  const QUEUE_LIST_LIMIT = 50;
  // One set of caches per RUN: the waiting-loop listing and each loop's source
  // thread are otherwise re-fetched for every message in the batch.
  const waitingCaches = newWaitingLoopCaches();
  let queue: Communication[] = [];
  try {
    // Listed at the cap, not at the per-call analysis cap: the extra rows are
    // what "N remain" is counted from. The old query asked for exactly the
    // batch size, so a caller could never tell whether the queue had drained.
    queue = (await ipc.communication.pendingAnalysis(QUEUE_LIST_LIMIT, options.projectId)) ?? [];
  } catch (e) {
    appWarn('[Communications]', 'Could not load the analysis queue', { error: String(e) });
    return;
  }
  result.analysisQueueBefore = queue.length;
  result.analysisQueueCapped = queue.length >= QUEUE_LIST_LIMIT;

  // ── Local mode: no cloud, no analysis, and no damage to the queue ─────────
  //
  // `analyzeCommunication` refuses without a cloud provider, but the queue loop
  // used to attempt every row anyway: each no-op attempt incremented
  // `analysisAttempts`, and after three cycles the row was marked `failed` and
  // never analysed again — a local install permanently lost correspondence it
  // was only supposed to defer (§47). The queue is left exactly where it is and
  // the surfaces say it is pending, which is the truth. The queue is listed
  // FIRST so that "M await analysis" is still reported honestly offline.
  if (!cloudAvailable()) {
    result.analysisQueueAfter = queue.length;
    return;
  }

  await rearmStaleAnalyses(result);

  const nameOf = new Map(projects.map((p) => [p.id, p]));
  const now = Date.now();

  // ── Prepare the batch BEFORE authorizing it ──────────────────────────────
  //
  // The grant must bind the exact content that will leave: every message body
  // AND the project rows the model is offered as candidates. That means the
  // candidates have to be collected first. Preparing is side-effect free; the
  // handlers below are where a row changes.
  type Prepared = {
    communication: Communication;
    projectId: string;
    project?: ProjectRef;
    input: AnalysisInput;
  };
  const prepared: Prepared[] = [];
  for (const communication of queue.slice(0, cap)) {
    const projectId = communication.projectId;
    if (!projectId) continue;

    // A meeting is analysed AFTER it has started. Its `timestamp` is the start
    // time, and the analysis prompt assumes content that has happened ("what was
    // decided", "who owes what") — running it on a future meeting reads the
    // AGENDA as if it were minutes, and a finding drawn from "agenda item 3:
    // discuss groundwater" would be presented as something the meeting produced.
    // This row is re-offered on a later cycle (it stays `pending`), so nothing is
    // lost by waiting.
    if (communication.kind === 'meeting' && communication.timestamp > now) {
      result.deferred += 1;
      continue;
    }

    // A Frozen or Closed project records evidence but generates no analysis and
    // therefore no proposal (a finding that cannot become an action is still
    // interpreted meaning, and interpreting it here would spend a cloud call to
    // produce something the authority layer then refuses). The row stays
    // `pending`, and reactivating the project re-enters through this same
    // idempotent path — the release's "missed evidence is processed on
    // reactivation, exactly once".
    if (options.analysisEligible && !options.analysisEligible.has(projectId)) {
      result.deferredLifecycle += 1;
      if (!result.deferredLifecycleProjectIds.includes(projectId)) {
        result.deferredLifecycleProjectIds.push(projectId);
      }
      continue;
    }

    const project = nameOf.get(projectId);
    try {
      const text = `${communication.subject}\n${communication.bodyText}`;
      // ── The grounding chain, in order ─────────────────────────────────────
      //
      //   known project  →  thread memory  →  bounded candidate retrieval
      //                  →  model reasoning →  evidence validation
      //
      // The project is already trusted (only `trusted` rows are analysed), so
      // both retrieval steps are scoped to it and neither can reach another
      // project's rows. Thread memory is a HINT and is merged INTO the ranked
      // list rather than replacing it, so a thread that was once grounded to
      // RFI-031 can never exclude the RFI this message is actually about.
      const threadEntityIds = await loadThreadEntityIds(communication, projectId);
      const candidates = await collectEntityCandidates(projectId, text, {
        threadLinkedIds: threadEntityIds,
      });
      const thread = await loadThreadContext(communication);
      prepared.push({
        communication,
        projectId,
        project,
        input: {
          kind: communication.kind === 'meeting' ? 'meeting' : 'email',
          subject: communication.subject,
          body: communication.bodyText,
          senderName: communication.senderName,
          senderEmail: communication.senderEmail,
          timestamp: communication.timestamp,
          projectId,
          projectName: project?.name ?? '',
          projectNr: String(project?.projectNr ?? ''),
          candidates,
          thread,
        },
      });
    } catch (e) {
      appWarn('[Communications]', 'Could not prepare one communication for analysis', {
        id: communication.id,
        error: String(e),
      });
      result.analysisFailed += 1;
    }
  }

  if (prepared.length === 0) {
    result.analysisQueueAfter = Math.max(0, queue.length - result.analyzed);
    return;
  }

  const gate = await authorizeAnalysisBatch(prepared, options.authorization, options.projectId);
  result.analysisAuthorizationOutcome = gate.outcome;
  result.analysisAuthorizationNotice = gate.notice;
  if (!gate.authorization) {
    // The rows are deliberately left `pending`: no provider request was made,
    // no attempt was spent, and a later authorized review or cycle can read
    // exactly the same queue.
    result.analysisNotAuthorized = prepared.length;
    result.analysisQueueAfter = queue.length;
    appLog('[Communications]', 'Analysis deferred — cloud content is not authorized', {
      source: options.authorization.source,
      outcome: gate.outcome,
      messages: prepared.length,
    });
    return;
  }
  const authorization = gate.authorization;

  for (const preparedItem of prepared) {
    const { communication, projectId, input } = preparedItem;
    const candidates = input.candidates;
    try {
      const text = `${communication.subject}\n${communication.bodyText}`;

      const outcome = await analyzeCommunication(input, authorization);

      if (!outcome.ok) {
        result.analysisFailed += 1;
        const attempts = (communication.analysisAttempts ?? 0) + 1;
        const exhausted = attempts >= MAX_ANALYSIS_ATTEMPTS;
        await ipc.communication.update(communication.id, {
          analysisAttempts: attempts,
          analysisError: outcome.error,
          // Failed for good: stop paying for it. Still visible as evidence.
          ...(exhausted ? { analysisState: 'failed' } : {}),
        });
        if (exhausted) {
          recordAtlasActivity({
            eventType: 'communication.analysis_failed',
            projectId,
            title: 'Atlas could not read one message',
            summary: communication.subject,
            sourceType: 'communication',
            sourceId: communication.id,
            occurrenceId: 'analysis_failed',
          });
        }
        continue;
      }

      // Validate FIRST, store SECOND, raise THIRD.
      //
      // Storing before validation would put raw model text in front of the PM,
      // and raising before storing would leave a proposal pointing at evidence
      // that does not exist. What is stored is what survived validation.
      const { validated, rejected } = validateFindings({
        findings: outcome.analysis.findings,
        candidates,
        projectId,
        text,
        timestamp: communication.timestamp,
      });
      if (rejected > 0) {
        appWarn('[Communications]', 'Findings rejected by validation', {
          communicationId: communication.id,
          rejected,
          kept: validated.length,
        });
      }

      // ── Open loops: the obligation no register already represents ─────────
      //
      // Created from the VALIDATED findings only, never the model's raw output,
      // and only for findings that earned no action — a finding that raised a
      // proposal is represented by the row that proposal will write (release
      // Part AD: no parallel task systems). Creation is idempotent on
      // (project, kind, communication), so re-analysis re-asserts one row.
      const findingRows = validated.map((f) => ({
        finding: {
          kind: f.kind,
          entityType: f.entityType,
          entityId: f.entityId,
          evidence: f.evidence,
          certainty: f.certainty,
          ...(f.loop
            ? { loop: { kind: f.loop.kind, owner: f.loop.owner, dueText: f.loop.dueText } }
            : {}),
        } as CommunicationFinding,
        certainty: f.certainty,
        evidence: f.evidence,
        entityType: f.entityType,
        entityId: f.entityId,
        hasAction: !!f.action,
        loop: f.loop,
      }));
      let createdLoops: Awaited<ReturnType<typeof createLoopsFromFindings>> = [];
      try {
        createdLoops = await createLoopsFromFindings({
          communication: {
            id: communication.id,
            projectId,
            timestamp: communication.timestamp,
            senderName: communication.senderName,
            senderEmail: communication.senderEmail,
            threadId: communication.threadId,
          },
          findings: findingRows,
        });
      } catch (e) {
        appWarn('[Communications]', 'Open-loop creation failed for one communication', {
          id: communication.id,
          error: String(e),
        });
      }
      const loopIdByKey = new Map(createdLoops.map((l) => [`${l.kind}|${l.sourceId}`, l.id]));
      result.openLoopsCreated += createdLoops.length;
      if (projectId && !result.analysedProjectIds.includes(projectId)) {
        result.analysedProjectIds.push(projectId);
      }

      // A reply in a thread Atlas was WAITING on ends the wait — deterministic,
      // evidence-backed, and exactly what "waiting" meant. Every other kind
      // resolves through a person or through its canonical row (release Part M:
      // nothing is silently closed because a model thinks it is probably done).
      try {
        result.openLoopsResolved += await resolveWaitingLoopsForCommunication(communication, projectId, waitingCaches);
      } catch (e) {
        appWarn('[Communications]', 'Waiting-loop resolution failed for one communication', {
          id: communication.id,
          error: String(e),
        });
      }

      const stored: StoredAnalysis = {
        summary: outcome.analysis.summary,
        analyzedAt: outcome.analysis.analyzedAt,
        version: ANALYSIS_VERSION,
        findings: validated.map((f) => ({
          kind: f.kind,
          entityType: f.entityType,
          entityId: f.entityId,
          entityLabel: f.entityLabel,
          evidence: f.evidence,
          certainty: f.certainty,
          relation: f.relation,
          dateText: f.dateText,
          resolvedDateIso: f.date?.iso,
          status: f.status ?? undefined,
          title: f.title,
          description: f.description,
          infoReason: f.infoReason,
          proposed: !!f.action,
          ...(f.loop
            ? {
                loopKind: f.loop.kind,
                loopOwner: f.loop.owner,
                loopDueIso: f.loop.dueDate?.iso,
                loopId: loopIdByKey.get(`${f.loop.kind}|${communication.id}`),
              }
            : {}),
        })),
      };

      await ipc.communication.update(communication.id, {
        analysisState: 'analyzed',
        analysisVersion: ANALYSIS_VERSION,
        analysisJson: JSON.stringify(stored),
        analysisError: '',
        analysisAttempts: (communication.analysisAttempts ?? 0) + 1,
        analysisAt: outcome.analysis.analyzedAt,
      });
      result.analyzed += 1;
      if (outcome.analysis.summary && result.keyFindings.length < 12) {
        result.keyFindings.push({
          communicationId: communication.id,
          projectId,
          subject: communication.subject,
          summary: outcome.analysis.summary,
        });
      }

      // Thread → entity memory: what this conversation has now been GROUNDED to.
      //
      // Written from the VALIDATED findings, never from the model's raw choices
      // — the id has already been proved to come from this project's candidate
      // list, and the excerpt has already been proved to be in the message. That
      // ordering is the whole safety property: memory can only ever carry
      // forward something the evidence check accepted.
      //
      // A merely-related finding links too (it still tells a later message in
      // the same thread what the conversation is about), which is why this is
      // `entityId`, not `action` — resolution evidence and topical context are
      // different things and both belong in the thread's memory.
      const grounded = validated
        .filter((f) => f.entityId && f.entityType)
        .map((f) => ({ entityType: String(f.entityType), entityId: String(f.entityId), label: f.entityLabel }));
      if (grounded.length > 0) {
        await rememberThreadEntities(communication, projectId, grounded);
      }

      for (const finding of validated.filter((f) => f.action)) {
        const action = finding.action!;
        const label = finding.entityLabel || finding.title || '';
        const raise = await raiseCommunicationProposal({
          actionType: action.actionType,
          projectId,
          communicationId: communication.id,
          toolName: action.toolName,
          args: action.args,
          targetType: finding.entityType ?? '',
          targetId: finding.entityId ?? '',
          field: action.field,
          valueKey: action.valueKey,
          evidence: finding.evidence,
          // DATA, not prose: the surface is bilingual and the sentence a PM reads
          // is composed by the UI from its own i18n keys.
          reason: `${label} → ${describeValue(action.actionType, action.args)}`.trim(),
        });
        if (raise.created) result.proposalsCreated += 1;
        if (raise.created) result.proposalProjectIds.push(projectId);
        result.proposalsSuperseded += raise.superseded;
      }

      // The meaning of this message is now carried by a validated analysis, so the
      // raw text no longer needs to be re-read by the planner as prose.
      result.interpretedIds.push(communication.id);
      if (communication.externalId) result.interpretedExternalIds.push(communication.externalId);
    } catch (e) {
      appWarn('[Communications]', 'Analysis threw for one communication', {
        id: communication.id,
        error: String(e),
      });
      result.analysisFailed += 1;
    }
  }

  // The queue as it stands AFTER the batch — the number a manual review must
  // report ("7 remain") instead of implying the whole backlog was covered. A
  // PROJECT review must count its OWN queue: the old unscoped call reported the
  // portfolio remainder, so "24 of 47, 24 remain" could silently describe a
  // different project's backlog.
  try {
    const after = (await ipc.communication.pendingAnalysis(QUEUE_LIST_LIMIT, options.projectId)) ?? [];
    result.analysisQueueAfter = after.length;
    result.analysisQueueCapped = after.length >= QUEUE_LIST_LIMIT;
  } catch {
    // Counting is a nicety; the batch result above is the substance.
    result.analysisQueueAfter = Math.max(0, queue.length - result.analyzed);
  }
}

/** The value a proposal would write, in words, for the reason string. */
function describeValue(actionType: string, args: Record<string, unknown>): string {
  if (typeof args.status === 'string') return args.status;
  const date = args.plannedDue ?? args.dueDate ?? args.plannedStart ?? args.startDate;
  if (typeof date === 'number' && date > 0) {
    // Deliberately ISO (a sort key), not a display format: this string is stored,
    // and stored display text is how a format becomes a contract by accident.
    const d = new Date(date);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return iso;
  }
  if (actionType === 'create_task' || actionType === 'create_risk') return 'new item';
  return '';
}

/**
 * End the waits this communication answers.
 *
 * "Waiting for Hekla" is resolved by a LATER message in the same thread from
 * Hekla — a fact, not an opinion. The loop's source message is loaded so the
 * thread identity can be compared, which is what keeps an unrelated message
 * from closing an obligation it never touched.
 *
 * The two caches are per-BATCH, not per-message: without them a run analysing
 * twelve communications re-listed the project's loops twelve times and issued
 * one full-row read per waiting loop per message (hundreds of sequential IPC
 * calls of pure repeat work, on every cycle).
 */
interface WaitingLoopCaches {
  /** projectId → the project's live waiting_on loops, enriched with their source thread. */
  waitingByProject: Map<string, Array<AssistantOpenLoop & { sourceThreadId?: string }>>;
  /** communication id → its thread id. */
  threadByCommunication: Map<string, string>;
}

function newWaitingLoopCaches(): WaitingLoopCaches {
  return { waitingByProject: new Map(), threadByCommunication: new Map() };
}

async function resolveWaitingLoopsForCommunication(
  communication: Communication,
  projectId: string,
  caches: WaitingLoopCaches,
): Promise<number> {
  if (!communication.threadId) return 0;

  let enriched = caches.waitingByProject.get(projectId);
  if (!enriched) {
    const loops = await listOpenLoops({ projectId, limit: 50 });
    const waiting = loops.filter((l) => l.kind === 'waiting_on');
    enriched = [];
    for (const loop of waiting) {
      let sourceThreadId = '';
      if (loop.sourceId) {
        if (!caches.threadByCommunication.has(loop.sourceId)) {
          let thread = '';
          try {
            const source = await ipc.communication.get(loop.sourceId);
            thread = String(source?.threadId ?? '');
          } catch {
            thread = '';
          }
          // A source that cannot be read is remembered as '' so the failure is
          // not re-paid for every message in the batch.
          caches.threadByCommunication.set(loop.sourceId, thread);
        }
        sourceThreadId = caches.threadByCommunication.get(loop.sourceId) ?? '';
      }
      enriched.push({ ...loop, sourceThreadId });
    }
    caches.waitingByProject.set(projectId, enriched);
  }
  if (enriched.length === 0) return 0;

  const hits = waitingLoopsResolvedBy(enriched, {
    threadId: String(communication.threadId ?? ''),
    senderName: communication.senderName,
    senderEmail: communication.senderEmail,
    timestamp: communication.timestamp,
    communicationId: communication.id,
  });
  let resolved = 0;
  for (const hit of hits) {
    const updated = await resolveOpenLoop(hit.loop.id, {
      state: 'resolved',
      note: `answered in the same conversation by ${communication.senderName || communication.senderEmail}`,
      sourceId: hit.evidenceId,
    });
    if (updated) {
      resolved += 1;
      // A resolved loop must not be offered to the next message in the batch.
      const list = caches.waitingByProject.get(projectId) ?? [];
      caches.waitingByProject.set(
        projectId,
        list.filter((l) => l.id !== hit.loop.id),
      );
    }
  }
  return resolved;
}

/**
 * Sibling messages in the same thread, for context only.
 *
 * `relation` is what makes a stale question preventable: the newest siblings
 * are often LATER than the message being read, and one of them may already
 * answer it. The prompt is told not to create an action from a superseded
 * message, and the application still validates every finding. Bounded at four;
 * this is context, never a second analysis of the thread.
 */
async function loadThreadContext(
  communication: Communication,
): Promise<Array<{ timestamp: number; sender: string; body: string; relation: 'earlier' | 'later' }>> {
  if (!communication.threadId) return [];
  try {
    const siblings =
      (await ipc.communication.thread(communication.provider, communication.threadId, communication.id, 4)) ?? [];
    return siblings
      .slice()
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((s) => ({
        timestamp: s.timestamp,
        sender: s.senderEmail || s.senderName,
        body: s.bodyText,
        relation: s.timestamp > communication.timestamp ? 'later' : 'earlier',
      }));
  } catch {
    return [];
  }
}

/**
 * The PM resolved an ambiguous association. Persist the decision, clear the
 * attention item, and let the next cycle analyse it — the association step's
 * pending queue picks it up because the row returns to `unresolved` until it is
 * re-associated... which it will be, immediately and deterministically, from the
 * decision itself.
 */
export async function resolveCommunicationProject(
  communicationId: string,
  projectId: string | null,
): Promise<{ ok: boolean }> {
  try {
    const communication = await ipc.communication.get(communicationId);
    if (!communication) return { ok: false };

    if (!projectId) {
      await ipc.communication.update(communicationId, {
        projectId: null,
        associationState: 'none',
        associationEvidence: 'Not project-related',
        associationSource: 'user',
        associationCandidates: '[]',
        dismissed: true,
      });
    } else {
      await ipc.communication.update(communicationId, {
        projectId,
        associationState: 'trusted',
        associationEvidence: 'Confirmed by the user',
        associationSource: 'user',
        associationCandidates: '[]',
      });
      recordAtlasActivity({
        eventType: 'communication.associated',
        projectId,
        title: 'An email was linked to this project',
        summary: communication.subject,
        sourceType: 'communication',
        sourceId: communicationId,
        occurrenceId: 'user_confirmed',
        metadata: { source: 'user' },
      });
    }

    // The question is answered, so the attention item goes away — deterministically,
    // through the same auto-resolution every other cleared issue uses.
    await resolveActivityForSource(communicationId, 'communication.association_ambiguous');
    return { ok: true };
  } catch (e) {
    appWarn('[Communications]', 'Could not resolve a communication association', {
      communicationId,
      error: String(e),
    });
    return { ok: false };
  }
}
