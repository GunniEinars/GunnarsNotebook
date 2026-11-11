/**
 * Live Communications Intelligence — end to end, through the real pipeline.
 *
 * A stateful fake backend (one in-memory table per register) and a scripted cloud
 * reply stand in for the two things the test cannot own: SQLite and a model. The
 * LOGIC under test is the real thing — `runCommunicationIntelligence` →
 * association → validation → the ONE proposal subsystem → `toolExecutor.execute`
 * for approval — because every failure this feature can produce is a wiring
 * failure between those pieces, not a local one.
 *
 * The scenarios are the release's acceptance criteria:
 *   1. ingestion is exactly-once across a restart, and one mail is analysed once
 *   2. an ambiguous association produces a QUESTION, never a proposal
 *   3. approval writes through the existing executor, exactly once
 *   4. a stale proposal refuses instead of applying a regression
 *   5. a correction supersedes a pending proposal and only the newest is approvable
 *   6. a meeting produces decisions as information and actions as proposals
 *   7. the briefing reports only what is in its window
 *   8. noise stays noise
 *   9. project A can never propose an update to project B
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── The fake backend ─────────────────────────────────────────────────────────

const backend = vi.hoisted(() => {
  interface Anything {
    [key: string]: any;
  }

  const state = {
    projects: [] as Anything[],
    communications: [] as Anything[],
    proposals: [] as Anything[],
    activities: [] as Anything[],
    rfis: [] as Anything[],
    deliverables: [] as Anything[],
    tasks: [] as Anything[],
    risks: [] as Anything[],
    events: [] as Anything[],
    intents: [] as Anything[],
    entityLinks: [] as Anything[],
    openLoops: [] as Anything[],
    contacts: [] as Anything[],
    emailIntel: [] as Anything[],
    inbox: [] as Anything[],
    appState: {} as Record<string, string>,
    calls: [] as Array<{ command: string; args: any }>,
    writes: 0,
  };

  const now = () => Date.now();
  const matches = (row: Anything, key: string, value: any) => value === undefined || value === null || row[key] === value;

  async function invoke(command: string, args: any): Promise<any> {
    const a: Anything = args ?? {};
    state.calls.push({ command, args: a });

    switch (command) {
      // ── The communications ledger ────────────────────────────────────────
      case 'communication_upsert': {
        const incoming = a.data ?? a;
        const existing = state.communications.find(
          (c) => c.provider === (incoming.provider ?? 'outlook') && c.externalId === incoming.externalId,
        );
        if (existing) {
          // The provider-edited-content rule, as Rust implements it.
          const changed = existing.subject !== (incoming.subject ?? '') || existing.bodyText !== (incoming.bodyText ?? '');
          if (changed) {
            existing.subject = incoming.subject ?? existing.subject;
            existing.bodyText = incoming.bodyText ?? existing.bodyText;
            existing.analysisState = 'pending';
            existing.analysisAttempts = 0;
          }
          return { record: { ...existing }, created: false };
        }
        const row: Anything = {
          id: `comm_${state.communications.length + 1}`,
          provider: incoming.provider ?? 'outlook',
          account: '',
          externalId: incoming.externalId,
          threadId: incoming.threadId ?? '',
          kind: incoming.kind ?? 'email',
          subject: incoming.subject ?? '',
          bodyText: incoming.bodyText ?? '',
          timestamp: incoming.timestamp ?? now(),
          endTimestamp: incoming.endTimestamp ?? null,
          senderName: incoming.senderName ?? '',
          senderEmail: incoming.senderEmail ?? '',
          participants: JSON.stringify(incoming.participants ?? []),
          projectId: null,
          associationState: 'unresolved',
          associationEvidence: '',
          associationSource: '',
          associationCandidates: '[]',
          analysisState: 'pending',
          analysisVersion: '',
          analysisJson: '',
          analysisError: '',
          analysisAttempts: 0,
          analysisAt: null,
          dismissed: false,
          rawMetadata: '{}',
          createdAt: now(),
          updatedAt: now(),
        };
        state.communications.push(row);
        return { record: { ...row }, created: true };
      }
      case 'communication_get':
        return state.communications.find((c) => c.id === a.id) ?? null;
      case 'communication_list': {
        let rows = [...state.communications];
        rows = rows.filter((c) => matches(c, 'projectId', a.projectId));
        rows = rows.filter((c) => matches(c, 'associationState', a.associationState));
        rows = rows.filter((c) => matches(c, 'analysisState', a.analysisState));
        rows = rows.filter((c) => matches(c, 'kind', a.kind));
        rows.sort((x, y) => y.timestamp - x.timestamp);
        return rows.slice(0, a.limit ?? 50).map((c) => ({ ...c }));
      }
      case 'communication_pending_analysis': {
        const rows = state.communications
          .filter((c) => c.analysisState === 'pending' && c.associationState === 'trusted' && c.projectId && !c.dismissed)
          .sort((x, y) => x.timestamp - y.timestamp);
        return rows.slice(0, a.limit ?? 10).map((c) => ({ ...c }));
      }
      case 'communication_thread':
        return state.communications
          .filter((c) => c.provider === a.provider && c.threadId === a.threadId && c.threadId && c.id !== a.excludeId)
          .sort((x, y) => y.timestamp - x.timestamp)
          .slice(0, a.limit ?? 3)
          .map((c) => ({ ...c }));
      // ── The Outlook reader the manual review drives ──────────────────────
      //
      // Mirrors the Rust command's paging contract: a page, and `complete` only
      // when the page reached the end of the window. The review-now path reads
      // through the SAME `runInboxSync` the autonomous watcher uses, so this is
      // the one seam that proves the two share a memory.
      case 'outlook_fetch_inbox': {
        if ((state as any).inboxFailure) {
          return { ok: false, reason: 'Outlook is not running', messages: [], complete: false };
        }
        const all: Anything[] = (state as any).inbox ?? [];
        const since = Number(a.sinceMs) || 0;
        const until = Number(a.untilMs) || Number.MAX_SAFE_INTEGER;
        // PROVIDER-SIDE SEARCH, mirrored from scripts/outlook_inbox.ps1: every
        // whitespace-separated word of each given phrase must appear in the
        // relevant fields (case-insensitive). A mock that ignored these would
        // certify a search that filters nothing.
        const tokenMatch = (haystack: string, query: unknown): boolean => {
          const q = String(query ?? '').trim().toLowerCase();
          if (!q) return true;
          const text = String(haystack ?? '').toLowerCase();
          return q.split(/\s+/).every((token) => text.includes(token));
        };
        const filtered = all.filter((m) => {
          if (!tokenMatch(`${m.subject ?? ''} ${m.senderName ?? ''} ${m.senderEmail ?? ''} ${m.body ?? ''}`, a.searchText)) return false;
          if (!tokenMatch(`${m.senderName ?? ''} ${m.senderEmail ?? ''}`, a.fromText)) return false;
          if (!tokenMatch(String(m.subject ?? ''), a.subjectText)) return false;
          return true;
        });
        const eligible = filtered
          .filter((m) => Number(m.receivedAt) >= since && Number(m.receivedAt) <= until)
          .sort((x, y) => y.receivedAt - x.receivedAt || String(y.entryId).localeCompare(String(x.entryId)));
        const max = Number(a.maxItems) || 25;
        const page = eligible.slice(0, max);
        const complete = page.length >= eligible.length;
        return {
          ok: true,
          messages: page.map((m) => ({ ...m })),
          scanned: eligible.length,
          truncated: !complete,
          incomplete: false,
          complete,
          cursorTimeMs: page.length ? page[page.length - 1].receivedAt : 0,
          cursorEntryId: page.length ? page[page.length - 1].entryId : '',
          hoursBack: 24,
        };
      }
      // The ledger search, mirrored from Rust `communication_search`: criteria
      // are conjunctive, LIKE-style substring matching, ordered newest-first.
      case 'communication_search': {
        const has = (haystack: unknown, needle: unknown) => {
          const q = String(needle ?? '').trim().toLowerCase();
          if (!q) return true;
          return String(haystack ?? '').toLowerCase().includes(q);
        };
        let rows = [...state.communications];
        if (a.text) rows = rows.filter((c) => has(c.subject, a.text) || has(c.bodyText, a.text) || has(c.senderName, a.text) || has(c.senderEmail, a.text));
        if (a.subject) rows = rows.filter((c) => has(c.subject, a.subject));
        if (a.sender) rows = rows.filter((c) => has(c.senderName, a.sender) || has(c.senderEmail, a.sender));
        if (a.projectId) rows = rows.filter((c) => c.projectId === a.projectId);
        if (a.threadId) rows = rows.filter((c) => c.threadId === a.threadId);
        if (a.kind) rows = rows.filter((c) => c.kind === a.kind);
        if (Number(a.sinceMs) > 0) rows = rows.filter((c) => Number(c.timestamp) >= Number(a.sinceMs));
        if (Number(a.untilMs) > 0) rows = rows.filter((c) => Number(c.timestamp) <= Number(a.untilMs));
        rows.sort((x, y) => Number(y.timestamp) - Number(x.timestamp) || String(y.id).localeCompare(String(x.id)));
        return rows.slice(0, Number(a.limit) || 20).map((c) => ({ ...c }));
      }
      case 'communication_update': {
        const row = state.communications.find((c) => c.id === a.id);
        if (!row) throw new Error('no such communication');
        const patch = a.data ?? {};
        const projectChanged = 'projectId' in patch && patch.projectId !== row.projectId;
        Object.assign(row, patch);
        if (projectChanged && row.analysisState === 'analyzed') {
          row.analysisState = 'pending';
          row.analysisAttempts = 0;
        }
        state.writes += 1;
        return { ...row };
      }

      // ── Projects ─────────────────────────────────────────────────────────
      case 'project:list':
        return state.projects.map((p) => ({ ...p }));
      case 'project:get':
        return state.projects.find((p) => p.id === a.id) ?? null;

      // ── Registers ────────────────────────────────────────────────────────
      case 'rfi:list':
        return state.rfis
          .filter((r) => matches(r, 'projectId', a.projectId))
          .map((r) => ({ ...r }));
      case 'rfi:update': {
        const row = state.rfis.find((r) => r.id === a.id);
        if (!row) return null;
        Object.assign(row, a.data);
        state.writes += 1;
        return { ...row };
      }
      case 'deliverable_list':
        return state.deliverables.filter((d) => matches(d, 'projectId', a.projectId)).map((d) => ({ ...d }));
      case 'deliverable_update': {
        const row = state.deliverables.find((d) => d.id === a.id);
        if (!row) return null;
        Object.assign(row, a.data);
        state.writes += 1;
        return { ...row };
      }
      case 'task:list':
        return state.tasks.filter((t) => matches(t, 'projectId', a.projectId)).map((t) => ({ ...t }));
      case 'task:create': {
        const payload = a.data ?? a;
        const row = {
          id: `task_new_${state.tasks.length + 1}`,
          status: 'todo',
          dueDate: null,
          ...payload,
        };
        state.tasks.push(row);
        state.writes += 1;
        return { ...row };
      }
      case 'task:update': {
        const row = state.tasks.find((t) => t.id === a.id);
        if (!row) return null;
        Object.assign(row, a.data);
        state.writes += 1;
        return { ...row };
      }
      case 'risk:list':
        return state.risks.filter((r) => matches(r, 'projectId', a.projectId)).map((r) => ({ ...r }));
      case 'risk:create': {
        const payload = a.data ?? a;
        const row = { id: `risk_new_${state.risks.length + 1}`, status: 'open', ...payload };
        state.risks.push(row);
        state.writes += 1;
        return { ...row };
      }

      // ── The ONE proposal subsystem ───────────────────────────────────────
      case 'atlas_proposal_create': {
        const data = a.data ?? {};
        const existing = state.proposals.find((p) => p.dedupeKey === data.dedupeKey);
        if (existing) return { ...existing };
        const row: Anything = {
          id: `prop_${state.proposals.length + 1}`,
          projectId: data.projectId ?? null,
          sourceKind: data.sourceKind ?? 'mission',
          commitmentId: data.commitmentId ?? '',
          missionKind: data.missionKind ?? '',
          sourceActivityId: data.sourceActivityId ?? '',
          sourceCommunicationId: data.sourceCommunicationId ?? '',
          actionType: data.actionType,
          toolName: data.toolName,
          toolArgs: typeof data.toolArgs === 'string' ? data.toolArgs : JSON.stringify(data.toolArgs ?? {}),
          reason: data.reason ?? '',
          evidenceText: data.evidenceText ?? '',
          targetType: data.targetType ?? '',
          targetId: data.targetId ?? '',
          status: 'pending',
          dedupeKey: data.dedupeKey,
          createdAt: now(),
          approvedAt: null,
          appliedAt: null,
          failedAt: null,
          failureReason: '',
        };
        state.proposals.push(row);
        state.writes += 1;
        return { ...row };
      }
      case 'atlas_proposal_get':
        return state.proposals.find((p) => p.id === a.id) ?? null;
      // ── Thread → entity memory (schema v25 `entity_links`) ────────────────
      //
      // Modelled exactly as Rust does it: UNIQUE on the edge, so re-asserting a
      // link is a no-op. That idempotence is what lets the pipeline remember on
      // every analysis without accumulating rows, and it is the half of
      // exactly-once that a thread-scoped test has to be able to prove.
      case 'entity_link_create': {
        const data = a.data ?? {};
        const existing = state.entityLinks.find(
          (l) =>
            l.fromType === data.fromType &&
            l.fromId === data.fromId &&
            l.toType === data.toType &&
            l.toId === data.toId &&
            l.relation === data.relation,
        );
        if (existing) return { ...existing };
        const row: Anything = {
          id: `link_${state.entityLinks.length + 1}`,
          projectId: data.projectId ?? null,
          fromType: data.fromType ?? '',
          fromId: data.fromId ?? '',
          toType: data.toType ?? '',
          toId: data.toId ?? '',
          relation: data.relation ?? 'affects',
          note: data.note ?? '',
          createdAt: now(),
        };
        state.entityLinks.push(row);
        state.writes += 1;
        return { ...row };
      }
      case 'entity_link_list':
        return state.entityLinks
          .filter((l) => matches(l, 'projectId', a.projectId))
          .filter(
            (l) =>
              (a.entityType === undefined || l.fromType === a.entityType || l.toType === a.entityType) &&
              (a.entityId === undefined || l.fromId === a.entityId || l.toId === a.entityId),
          )
          .map((l) => ({ ...l }));
      // ── Assistant memory (schema v39) — open loops ───────────────────────
      //
      // Modelled exactly as Rust does it: UNIQUE `dedupe_key`, so re-analysing
      // the same message re-asserts one row, and a terminal state is never
      // reopened by an evidence refresh. That is the exactly-once property the
      // loop tests exist to prove.
      case 'assistant_open_loop_upsert': {
        const data = a.data ?? {};
        if (!data.sourceId || !data.summary) throw new Error('evidence is required');
        const existing = state.openLoops.find((l) => l.dedupeKey === data.dedupeKey);
        if (existing) {
          existing.lastEvidenceAt = now();
          existing.updatedAt = now();
          return { ...existing };
        }
        const row: Anything = {
          id: `loop_${state.openLoops.length + 1}`,
          projectId: data.projectId ?? null,
          kind: data.kind,
          state: data.state ?? 'open',
          summary: data.summary,
          detail: data.detail ?? '',
          ownerKind: data.ownerKind ?? 'unknown',
          ownerContactId: data.ownerContactId ?? null,
          ownerName: data.ownerName ?? '',
          waitingOnContactId: data.waitingOnContactId ?? null,
          waitingOnName: data.waitingOnName ?? '',
          dueAt: data.dueAt ?? null,
          canonicalEntityType: data.canonicalEntityType ?? '',
          canonicalEntityId: data.canonicalEntityId ?? '',
          sourceKind: data.sourceKind ?? 'communication',
          sourceId: data.sourceId,
          sourceQuote: data.sourceQuote ?? '',
          sourceAt: data.sourceAt ?? null,
          dedupeKey: data.dedupeKey,
          createdAt: now(),
          updatedAt: now(),
          lastEvidenceAt: now(),
          resolvedAt: null,
          resolutionSourceId: null,
          resolutionNote: '',
        };
        state.openLoops.push(row);
        state.writes += 1;
        return { ...row };
      }
      case 'assistant_open_loop_list': {
        let rows = [...state.openLoops];
        if (a.projectId) rows = rows.filter((l) => l.projectId === a.projectId);
        if (a.state) rows = rows.filter((l) => l.state === a.state);
        if (a.includeTerminal !== true) {
          rows = rows.filter((l) => l.state !== 'resolved' && l.state !== 'superseded');
        }
        return rows.slice(0, a.limit ?? 50).map((l) => ({ ...l }));
      }
      case 'assistant_open_loop_get':
        return state.openLoops.find((l) => l.id === a.id) ?? null;
      case 'assistant_open_loop_update': {
        const row = state.openLoops.find((l) => l.id === a.id);
        if (!row) throw new Error('no open loop with that id');
        const data = a.data ?? {};
        if (data.state) {
          row.state = data.state;
          if (data.state === 'resolved' || data.state === 'superseded') row.resolvedAt = now();
        }
        if (data.resolutionNote !== undefined) row.resolutionNote = data.resolutionNote;
        if (data.resolutionSourceId !== undefined) row.resolutionSourceId = data.resolutionSourceId;
        row.updatedAt = now();
        state.writes += 1;
        return { ...row };
      }
      case 'assistant_alias_upsert':
        return { id: 'alias_1', ...(a.data ?? {}) };
      case 'assistant_alias_list':
        return [];
      // Canonical contact membership (v3.67.0): the association pipeline reads
      // it as a SIGNAL — who a person works with is real, and people work on
      // several projects, so it never identifies a project on its own.
      case 'contact:list':
        return state.contacts.map((c) => ({ ...c }));
      case 'atlas_proposal_list': {
        let rows = [...state.proposals];
        rows = rows.filter((p) => matches(p, 'projectId', a.projectId));
        rows = rows.filter((p) => matches(p, 'status', a.status));
        rows = rows.filter((p) => matches(p, 'sourceKind', a.sourceKind));
        if (a.dedupePrefix) rows = rows.filter((p) => p.dedupeKey.startsWith(a.dedupePrefix));
        rows.sort((x, y) => y.createdAt - x.createdAt);
        return rows.slice(0, a.limit ?? 50).map((p) => ({ ...p }));
      }
      case 'atlas_proposal_claim': {
        const row = state.proposals.find((p) => p.id === a.id);
        if (!row || row.status !== 'pending') return false;
        row.status = 'approved';
        row.approvedAt = now();
        return true;
      }
      case 'atlas_proposal_mark_applied': {
        const row = state.proposals.find((p) => p.id === a.id);
        if (!row) return false;
        row.status = 'applied';
        row.appliedAt = now();
        return true;
      }
      case 'atlas_proposal_mark_failed': {
        const row = state.proposals.find((p) => p.id === a.id);
        if (!row) return false;
        row.status = 'failed';
        row.failureReason = a.reason ?? '';
        return true;
      }
      case 'atlas_proposal_deny': {
        const row = state.proposals.find((p) => p.id === a.id);
        if (!row) return false;
        row.status = 'denied';
        return true;
      }
      case 'atlas_proposal_expire': {
        const row = state.proposals.find((p) => p.id === a.id);
        if (!row || (row.status !== 'pending' && row.status !== 'approved')) return false;
        row.status = 'expired';
        row.failureReason = a.reason ?? '';
        return true;
      }

      // ── Activity / state / misc ──────────────────────────────────────────
      case 'atlas_activity_create': {
        const data = a.data ?? {};
        const row = { id: `act_${state.activities.length + 1}`, resolvedAt: null, ...data };
        state.activities.push(row);
        state.writes += 1;
        return { ...row };
      }
      case 'atlas_activity_list':
        return state.activities.map((x) => ({ ...x }));
      case 'atlas_activity_resolve_by_source': {
        let n = 0;
        for (const row of state.activities) {
          if (row.sourceId === a.sourceId && (!a.eventType || row.eventType === a.eventType)) {
            row.resolvedAt = now();
            n += 1;
          }
        }
        return n;
      }
      case 'appState:get':
        return state.appState[a.key] ?? null;
      case 'appState:set':
        state.appState[a.key] = a.value;
        return true;
      case 'emailIntel:list':
        return state.emailIntel.filter((e) => matches(e, 'projectId', a.projectId)).map((e) => ({ ...e }));
      case 'event:list':
        return state.events.map((e) => ({ ...e }));
      case 'scheduled_intent_list':
        return state.intents.map((i) => ({ ...i }));
      case 'project_health_history_get':
        return null;
      default:
        // Tolerant by design: an uninteresting read is `[]`, and every call is
        // recorded so a test can assert on it.
        return command.includes('list') || command.includes(':list') ? [] : null;
    }
  }

  function reset() {
    state.projects = [];
    state.communications = [];
    state.proposals = [];
    state.activities = [];
    state.rfis = [];
    state.deliverables = [];
    state.tasks = [];
    state.risks = [];
    state.events = [];
    state.intents = [];
    state.entityLinks = [];
    state.openLoops = [];
    state.contacts = [];
    state.emailIntel = [];
    state.appState = {};
    state.calls = [];
    state.writes = 0;
  }

  return { state, invoke, reset };
});

const cloud = vi.hoisted(() => ({
  replies: [] as string[],
  chatCalls: 0,
  prompts: [] as string[],
  /** The offline switch the E2E drives, so no spying on a frozen namespace. */
  available: true,
  reset() {
    cloud.replies = [];
    cloud.chatCalls = 0;
    cloud.prompts = [];
    cloud.available = true;
  },
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => backend.invoke(command, args),
    listen: async () => () => {},
  },
}));

// Partial mock: everything else the provider factory exports stays real, because
// the module graph reaches it from several directions (toolExecutor → atlasMessenger
// → agentController → setCachedCloudProvider).
vi.mock('../lib/cloudProviderFactory', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  getCloudServiceWithFallback: () => ({
    chat: async (prompt: string) => {
      cloud.chatCalls += 1;
      cloud.prompts.push(prompt);
      const reply = cloud.replies.shift() ?? '{"summary":"nothing","findings":[]}';
      return { response: reply, model: 'fake-flash-lite' };
    },
  }),
}));

vi.mock('../lib/aiRouting', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  cloudAvailable: () => cloud.available,
}));

// ── Imports (after the mocks) ────────────────────────────────────────────────

import { runCommunicationIntelligence, resolveCommunicationProject, clearKnownContactCache } from '../lib/communications/pipeline';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import {
  getPendingCloudConsent,
  resolvePendingCloudConsent,
} from '../lib/cloudConsent';
import { reviewCommunicationsNow, renderReviewNow } from '../lib/communications/reviewNow';
import { approveAndApplyProposal, denyProposal } from '../lib/actionProposals';
import { buildMorningBriefing } from '../lib/communications/briefing';
import type { InboxPollResult } from '../lib/inboxWatcher';
import type { CalendarPollResult } from '../lib/calendarWatcher';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const PROJECT_A = { id: 'aaaaaaaa-0000-4000-8000-00000000000a', name: 'Menningarhús', projectNr: '24017', status: 'active' };
const PROJECT_B = { id: 'bbbbbbbb-0000-4000-8000-00000000000b', name: 'Borgartún 12', projectNr: '22104', status: 'active' };

/** Monday 21 September 2026, 10:00 local — the reference for every date below. */
const RECEIVED = new Date(2026, 8, 21, 10, 14, 0, 0).getTime();

/** Both projects hold an RFI-031 and an AF-102: the isolation fixture. */
function seedProjects() {
  backend.reset();
  backend.state.projects = [{ ...PROJECT_A }, { ...PROJECT_B }];
  backend.state.rfis = [
    {
      id: 'aaaaaaaa-0000-4000-8000-000000000031',
      projectId: PROJECT_A.id,
      rfiNo: 'RFI-031',
      subject: 'Stoðnun á steypu',
      status: 'under_review',
      responseDue: RECEIVED + 86_400_000,
    },
    {
      id: 'bbbbbbbb-0000-4000-8000-000000000031',
      projectId: PROJECT_B.id,
      rfiNo: 'RFI-031',
      subject: 'Steypa — svar',
      status: 'under_review',
      responseDue: RECEIVED + 86_400_000,
    },
  ];
  backend.state.deliverables = [
    { id: 'aaaaaaaa-0000-4000-8000-000000000102', projectId: PROJECT_A.id, code: 'AF-102', title: 'Burðarveggir', status: 'in_progress', plannedDue: RECEIVED + 86_400_000 },
    { id: 'bbbbbbbb-0000-4000-8000-000000000102', projectId: PROJECT_B.id, code: 'AF-102', title: 'Burðarveggir', status: 'in_progress', plannedDue: RECEIVED + 86_400_000 },
  ];
  backend.state.tasks = [
    { id: 'aaaaaaaa-0000-4000-8000-000000000201', projectId: PROJECT_A.id, title: 'Uppgraftarsvæði', status: 'todo', dueDate: RECEIVED + 2 * 86_400_000, assignee: 'Gunnar' },
    { id: 'bbbbbbbb-0000-4000-8000-000000000201', projectId: PROJECT_B.id, title: 'Uppgraftarsvæði', status: 'todo', dueDate: RECEIVED + 2 * 86_400_000, assignee: 'Gunnar' },
  ];
}

function inboxWith(message: Partial<InboxPollResult['messages'][number]> & { entryId: string }): InboxPollResult {
  const full = {
    conversationId: '',
    receivedAt: RECEIVED,
    receivedText: '21.09.2026 10:14',
    senderName: 'Jón Jónsson',
    senderEmail: 'jon@verkis.is',
    toRecipients: 'gunnar@verkis.is',
    subject: '',
    body: '',
    unread: true,
    hasAttachments: false,
    attachments: [],
    ...message,
  };
  return { ok: true, scanned: 1, newMessages: 1, matches: [], messages: [full] };
}

const runPipeline = (
  input: Parameters<typeof runCommunicationIntelligence>[0] = {}
) =>
  runCommunicationIntelligence({
    // The watcher's own explicit opt-in is the background authorization.
    // Analysis itself is content-gated in the pipeline; this suite exercises
    // the logic above that gate.
    analysisAuthorization: { source: 'background' },
    ...input,
  });

/** Run one pipeline pass over a single message. */
async function ingest(message: Parameters<typeof inboxWith>[0]) {
  return runPipeline({ inbox: inboxWith(message) });
}

const findingJson = (findings: unknown[], summary = 'Atlas read it') =>
  JSON.stringify({ summary, findings });

// ── Scenarios ────────────────────────────────────────────────────────────────

describe('Live Communications Intelligence — end to end', () => {
  beforeEach(() => {
    seedProjects();
    cloud.reset();
    // Background analysis is authorized by the watcher's explicit opt-in;
    // these scenarios exercise the pipeline above that permission gate.
    useAiSettingsStore.setState({ inboxWatchEnabled: true, calendarWatchEnabled: true });
    // The known-contacts map is cached per TTL in the pipeline (it rarely
    // moves); a test that seeds contacts must not inherit another test's map.
    clearKnownContactCache();
  });

  it('§51/E2E-1 — the same message ingested twice is ONE record, analysed once, with one proposal (§5, §33)', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Regarding RFI-031, this answers the question.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );

    const first = await ingest({
      entryId: 'ENTRY-A',
      conversationId: 'THREAD-A',
      subject: 'RE: 24017 Menningarhús — RFI-031',
      body: 'Regarding RFI-031, this answers the question.',
    });

    expect(backend.state.communications).toHaveLength(1);
    expect(first.newlyTrusted).toBe(1);
    expect(first.analyzed).toBe(1);
    expect(first.proposalsCreated).toBe(1);
    expect(cloud.chatCalls).toBe(1);
    expect(backend.state.proposals).toHaveLength(1);

    const proposalsAfterFirst = backend.state.proposals.length;

    // The RESTART: the same provider window is read again, byte for byte.
    const second = await runPipeline({
      inbox: inboxWith({
        entryId: 'ENTRY-A',
        conversationId: 'THREAD-A',
        subject: 'RE: 24017 Menningarhús — RFI-031',
        body: 'Regarding RFI-031, this answers the question.',
      }),
    });

    expect(backend.state.communications).toHaveLength(1);
    expect(second.created).toBe(0);
    expect(cloud.chatCalls).toBe(1);
    expect(backend.state.proposals).toHaveLength(proposalsAfterFirst);

    // Source evidence is displayed: the stored analysis is the VALIDATED one.
    const stored = backend.state.communications[0];
    expect(stored.analysisState).toBe('analyzed');
    expect(stored.analysisJson).toContain('this answers the question');
    expect(stored.analysisJson).toContain('"proposed":true');
  });

  it('§52/E2E-2 — an ambiguous project is a QUESTION, never a proposal, and the answer is remembered for the thread', async () => {
    // Only the reference number identifies the project, and both projects hold it.
    const message = {
      entryId: 'ENTRY-B',
      conversationId: 'THREAD-B',
      subject: 'RFI-031',
      body: 'Svar við RFI-031 liggur fyrir.',
    };

    const result = await ingest(message);

    expect(result.newlyAmbiguous).toBe(1);
    expect(result.analyzed).toBe(0);
    expect(cloud.chatCalls).toBe(0);
    expect(backend.state.proposals).toHaveLength(0);
    expect(backend.state.rfis.find((r) => r.id === 'aaaaaaaa-0000-4000-8000-000000000031')!.status).toBe('under_review');

    const communication = backend.state.communications[0];
    expect(communication.associationState).toBe('ambiguous');
    expect(communication.projectId).toBeNull();
    const candidates = JSON.parse(communication.associationCandidates);
    expect(candidates.map((c: any) => c.projectId).sort()).toEqual(['aaaaaaaa-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-00000000000b']);

    // It asks in the Inbox, because this is one of the few things that warrants it.
    const question = backend.state.activities.find((x) => x.eventType === 'communication.association_ambiguous');
    expect(question).toBeTruthy();
    expect(question.requiresAttention).toBe(true);

    // The PM answers.
    const resolved = await resolveCommunicationProject(communication.id, PROJECT_A.id);
    expect(resolved.ok).toBe(true);
    expect(backend.state.activities.find((x) => x.eventType === 'communication.association_ambiguous')!.resolvedAt).toBeTruthy();

    // Now it can be analysed, and the proposal is about A.
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Svar við RFI-031 liggur fyrir.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );
    const after = await runPipeline({});
    expect(after.analyzed).toBe(1);
    expect(after.proposalsCreated).toBe(1);
    expect(backend.state.proposals[0].projectId).toBe(PROJECT_A.id);
    expect(backend.state.proposals[0].targetId).toBe('aaaaaaaa-0000-4000-8000-000000000031');

    // A later message in the SAME thread inherits the confirmed project.
    const inherited = await ingest({
      entryId: 'ENTRY-B2',
      conversationId: 'THREAD-B',
      subject: 'RE: RFI-031',
      body: 'Ekkert nýtt, bara staðfesting.',
      receivedAt: RECEIVED + 3_600_000,
    });
    expect(inherited.newlyTrusted).toBe(1);
    const second = backend.state.communications.find((c) => c.externalId === 'ENTRY-B2')!;
    expect(second.projectId).toBe(PROJECT_A.id);
    expect(second.associationSource).toBe('thread');
  });

  it('§53/E2E-3 — approval runs the existing executor exactly once, and records the source', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Regarding RFI-031, this answers the question.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );
    await ingest({
      entryId: 'ENTRY-C',
      subject: 'RE: 24017 Menningarhús — RFI-031',
      body: 'Regarding RFI-031, this answers the question.',
    });

    const proposal = backend.state.proposals[0];
    expect(proposal.status).toBe('pending');
    // The register is untouched until the PM says so.
    expect(backend.state.rfis.find((r) => r.id === 'aaaaaaaa-0000-4000-8000-000000000031')!.status).toBe('under_review');

    const result = await approveAndApplyProposal(proposal.id);

    expect(result.ok).toBe(true);
    expect(backend.state.rfis.find((r) => r.id === 'aaaaaaaa-0000-4000-8000-000000000031')!.status).toBe('answered');
    expect(backend.state.proposals[0].status).toBe('applied');

    // Exactly one write to the register, and it named the source in the ledger.
    const rfiUpdates = backend.state.calls.filter((c) => c.command === 'rfi:update');
    expect(rfiUpdates).toHaveLength(1);

    const applied = backend.state.activities.find((x) => x.eventType === 'communication.proposal_applied');
    expect(applied).toBeTruthy();
    expect(applied.correlationId).toBe(`communication:${proposal.sourceCommunicationId}`);
  });

  it('§54/E2E-4 — a proposal the PM already did by hand refuses, and does NOT apply a regression', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Regarding RFI-031, this answers the question.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );
    await ingest({
      entryId: 'ENTRY-D',
      subject: '24017 RFI-031',
      body: 'Regarding RFI-031, this answers the question.',
    });
    const proposal = backend.state.proposals[0];

    // Between ingestion and approval the PM closed it themselves.
    backend.state.rfis.find((r) => r.id === 'aaaaaaaa-0000-4000-8000-000000000031')!.status = 'closed';

    const result = await approveAndApplyProposal(proposal.id);

    expect(result.ok).toBe(false);
    expect(result.status).toBe('expired');
    expect(backend.state.rfis.find((r) => r.id === 'aaaaaaaa-0000-4000-8000-000000000031')!.status).toBe('closed');
    expect(backend.state.calls.filter((c) => c.command === 'rfi:update')).toHaveLength(0);
    expect(backend.state.proposals[0].status).toBe('expired');
  });

  it('§55/E2E-5 — a correction supersedes the pending proposal, and only the newest can be approved', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'deliverable_date_change',
          entityType: 'deliverable',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000102',
          evidence: 'The revised foundation detail will be ready Thursday.',
          certainty: 'likely',
          dateText: 'Thursday',
        },
      ]),
    );
    await ingest({
      entryId: 'ENTRY-E1',
      conversationId: 'THREAD-E',
      subject: '24017 AF-102',
      body: 'The revised foundation detail will be ready Thursday.',
    });

    const thursday = backend.state.proposals[0];
    expect(thursday.status).toBe('pending');
    expect(JSON.parse(thursday.toolArgs).plannedDue).toBe(new Date(2026, 8, 24).getTime());

    cloud.replies.push(
      findingJson([
        {
          kind: 'deliverable_date_change',
          entityType: 'deliverable',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000102',
          evidence: 'Correction — Friday.',
          certainty: 'confirmed',
          dateText: 'Friday',
        },
      ]),
    );
    await ingest({
      entryId: 'ENTRY-E2',
      conversationId: 'THREAD-E',
      subject: 'RE: 24017 AF-102',
      body: 'Correction — Friday.',
      receivedAt: RECEIVED + 3_600_000,
    });

    const pending = backend.state.proposals.filter((p) => p.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(JSON.parse(pending[0].toolArgs).plannedDue).toBe(new Date(2026, 8, 25).getTime());
    expect(backend.state.proposals.find((p) => p.id === thursday.id)!.status).toBe('expired');
    expect(backend.state.activities.some((x) => x.eventType === 'communication.proposal_superseded')).toBe(true);

    const approved = await approveAndApplyProposal(pending[0].id);
    expect(approved.ok, `approval said: ${approved.status} — ${approved.message}`).toBe(true);
    expect(backend.state.deliverables.find((d) => d.id === 'aaaaaaaa-0000-4000-8000-000000000102')!.plannedDue).toBe(
      new Date(2026, 8, 25).getTime(),
    );
  });

  it('§56/E2E-6 — a meeting yields information for decisions and proposals for actions, and invents nothing', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'decision',
          evidence: 'Option B was approved for the foundation.',
          certainty: 'confirmed',
        },
        {
          kind: 'task_date_change',
          entityType: 'task',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000201',
          evidence: 'Uppgraftarsvæði is pushed to Friday.',
          certainty: 'likely',
          dateText: 'Friday',
        },
        {
          kind: 'new_action',
          evidence: 'Gunnar to issue the revised drawing on Friday.',
          certainty: 'confirmed',
          dateText: 'Friday',
          title: 'Gefa út endurskoðaða teikningu',
        },
        {
          kind: 'commitment',
          evidence: 'The contractor will confirm dimensions Thursday.',
          certainty: 'likely',
        },
      ]),
    );

    const meeting = {
      entryId: 'MEET-1',
      globalId: 'GLOBAL-1',
      subject: '24017 Menningarhús — hönnunarfundur',
      startAt: RECEIVED,
      endAt: RECEIVED + 3_600_000,
      startText: '21.09.2026 10:14',
      location: 'Verkís',
      organizerName: 'Gunnar',
      requiredAttendees: 'Jón; Anna',
      body: 'Option B was approved for the foundation. Uppgraftarsvæði is pushed to Friday. Gunnar to issue the revised drawing on Friday. The contractor will confirm dimensions Thursday.',
      isRecurring: false,
    };
    const calendar: CalendarPollResult = {
      ok: true,
      scanned: 1,
      newMeetings: 1,
      matches: [],
      meetings: [meeting],
    };

    const result = await runPipeline({ calendar });

    expect(result.created).toBe(1);
    expect(result.analyzed).toBe(1);
    // Two updates proposed: the task's date and ONE new task. The decision and the
    // commitment stay information.
    expect(backend.state.proposals).toHaveLength(2);
    const actionTypes = backend.state.proposals.map((p) => p.actionType).sort();
    expect(actionTypes).toEqual(['create_task', 'update_task_date']);

    const stored = JSON.parse(backend.state.communications[0].analysisJson);
    const kinds = stored.findings.map((f: any) => f.kind);
    expect(kinds).toContain('decision');
    expect(kinds).toContain('commitment');
    expect(stored.findings.find((f: any) => f.kind === 'decision').proposed).toBe(false);
    // No invented records: no risk was raised, no second task created.
    expect(backend.state.risks).toHaveLength(0);
    expect(backend.state.tasks.filter((t) => t.id.startsWith('task_new'))).toHaveLength(0);
  });

  it('§56b/E2E-6b — a meeting that has NOT started is deferred, never read as minutes', async () => {
    // The analysis prompt assumes content that has happened ("what was decided",
    // "who owes what"). Running it on a future meeting turns the AGENDA into
    // findings — "discuss groundwater" becomes a decision the meeting made. The
    // row is created and associated (so it is visible and deduped), and stays
    // `pending` until it begins.
    cloud.replies.push(
      findingJson([
        { kind: 'decision', evidence: 'Option B was approved for the foundation.', certainty: 'confirmed' },
      ]),
    );

    const futureStart = Date.now() + 3 * 3_600_000;
    const calendar: CalendarPollResult = {
      ok: true,
      scanned: 1,
      newMeetings: 1,
      matches: [],
      meetings: [
        {
          entryId: 'MEET-FUTURE',
          globalId: 'GLOBAL-FUTURE',
          subject: '24017 Menningarhús — hönnunarfundur síðar í dag',
          startAt: futureStart,
          endAt: futureStart + 3_600_000,
          startText: '21.09.2026 16:00',
          location: 'Verkís',
          organizerName: 'Gunnar',
          requiredAttendees: 'Jón; Anna',
          body: 'Dagskrá: 1. Staða uppgraftar. 2. Grunnvatn við norðurhlið.',
          isRecurring: false,
        } as any,
      ],
    };

    const result = await runPipeline({ calendar });

    expect(result.created).toBe(1);
    expect(result.deferred).toBe(1);
    expect(result.analyzed).toBe(0);
    expect(backend.state.communications[0].analysisState).toBe('pending');
    // Nothing was read into it, so nothing can be proposed from it.
    expect(backend.state.proposals).toHaveLength(0);
  });

  it('§57/E2E-7 — the briefing reports what is in its window and mutates nothing', async () => {
    // A message from today, with a proposal.
    //
    // The timestamps are RELATIVE to now on purpose. This fixture used to pin
    // them to `RECEIVED` (21 Sep 2026), and the briefing's window starts
    // yesterday — so from 23 Sep onward the "today" message fell outside its
    // own window and the test failed against unmodified code. A fixture that
    // expires is not testing the window; it is testing the calendar.
    const now = Date.now();
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Regarding RFI-031, this answers the question.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );
    await ingest({
      entryId: 'ENTRY-F',
      subject: '24017 RFI-031',
      body: 'Regarding RFI-031, this answers the question.',
      receivedAt: now - 3_600_000,
      receivedText: 'í morgun',
    });

    // A message from a WEEK ago — analysed, but outside the briefing window.
    const old = backend.state.communications[0];
    backend.state.communications.push({
      ...old,
      id: 'comm_old',
      externalId: 'ENTRY-OLD',
      subject: 'Gamalt mál',
      timestamp: now - 8 * 86_400_000,
      analysisJson: findingJson([], 'Old news'),
    });

    backend.state.intents = [
      { id: 'm1', projectId: PROJECT_A.id, commitmentKind: 'mission', missionStatus: 'needs_attention', status: 'pending' },
      { id: 'm2', projectId: PROJECT_A.id, commitmentKind: 'mission', missionStatus: 'active', status: 'pending' },
    ];
    const today = new Date();
    today.setHours(10, 0, 0, 0);
    backend.state.events = [
      { id: 'e1', projectId: PROJECT_A.id, title: 'Hönnunarfundur', startDate: today.getTime(), endDate: today.getTime() + 3_600_000 },
      { id: 'e2', projectId: PROJECT_B.id, title: 'Samráðsfundur', startDate: today.getTime() + 7_200_000, endDate: today.getTime() + 10_800_000 },
    ];

    // The portfolio snapshot is part of the SAME briefing read. Counts use
    // `isOpenTask` for "open" and a narrower status count for "in progress", so
    // the card can show both without either pretending to be the other.
    const portfolioNow = Date.now();
    backend.state.tasks = [
      { id: 'task-overdue-a', projectId: PROJECT_A.id, title: 'Steypa', status: 'in-progress', dueDate: portfolioNow - 86_400_000 },
      { id: 'task-overdue-b', projectId: PROJECT_B.id, title: 'Málun', status: 'todo', dueDate: portfolioNow - 2 * 86_400_000 },
      { id: 'task-upcoming', projectId: PROJECT_A.id, title: 'Frágangur', status: 'todo', dueDate: portfolioNow + 86_400_000 },
      { id: 'task-done', projectId: PROJECT_A.id, title: 'Lokið', status: 'done', dueDate: portfolioNow - 5 * 86_400_000 },
      { id: 'task-archived', projectId: PROJECT_B.id, title: 'Geymt', status: 'archived', dueDate: portfolioNow - 5 * 86_400_000 },
    ];

    const writesBefore = backend.state.writes;
    const briefing = await buildMorningBriefing(Date.now());

    expect(briefing.proposedChanges).toHaveLength(1);
    expect(briefing.proposedChanges[0].projectId).toBe(PROJECT_A.id);
    expect(briefing.communicationsProcessed).toBe(1); // the old one is out of window
    expect(briefing.todayMeetings.map((m) => m.title)).toEqual(['Hönnunarfundur', 'Samráðsfundur']);
    expect(briefing.responsibilities).toEqual({ needsAttention: 1, monitoring: 1 });
    expect(briefing.portfolio.activeProjects).toBe(2);
    expect(briefing.portfolio.openTasks).toBe(3); // done + archived are not open
    expect(briefing.portfolio.overdueTasks).toBe(2);
    expect(briefing.portfolio.overdueTaskTitles).toEqual(['Steypa', 'Málun']);
    expect(briefing.portfolio.inProgressTasks).toBe(1);
    expect(briefing.degraded).toEqual([]);
    expect(backend.state.writes).toBe(writesBefore);
  });

  it('§57b — the briefing counts what HAPPENED: a meeting later today is not "reviewed"', async () => {
    await ingest({
      entryId: 'ENTRY-PAST',
      subject: '24017 fundur',
      body: 'Fundur haldinn í morgun.',
    });
    const base = backend.state.communications[0];
    // The communication's timestamp for a meeting IS its start time, so a
    // meeting later today used to be counted under "meetings reviewed" — a
    // briefing claiming Atlas had read a meeting that has not happened.
    backend.state.communications.push({
      ...base,
      id: 'comm_meeting_future',
      externalId: 'ENTRY-MEETING-FUTURE',
      kind: 'meeting',
      subject: 'Hönnunarfundur síðar í dag',
      timestamp: Date.now() + 3_600_000,
    });
    backend.state.communications.push({
      ...base,
      id: 'comm_meeting_past',
      externalId: 'ENTRY-MEETING-PAST',
      kind: 'meeting',
      subject: 'Samráðsfundur í morgun',
      timestamp: Date.now() - 3_600_000,
    });

    const briefing = await buildMorningBriefing(Date.now());
    expect(briefing.meetingsProcessed).toBe(1);

    // "Changes detected" counts SUPPORTED changes only. This message has no
    // proposal, so the number must not be padded by its existence.
    expect(briefing.changesDetected).toBe(briefing.proposedChanges.length);
  });

  it('E2E-8 — noise produces no noise: an unrelated message is recorded and never surfaced', async () => {
    const result = await ingest({
      entryId: 'ENTRY-G',
      subject: 'Hádegisverður á morgun?',
      body: 'Við borðum saman klukkan 12.',
    });

    expect(result.created).toBe(1);
    expect(result.newlyTrusted).toBe(0);
    expect(result.analyzed).toBe(0);
    expect(cloud.chatCalls).toBe(0);
    expect(backend.state.proposals).toHaveLength(0);
    expect(
      backend.state.activities.filter((x) => x.eventType === 'communication.association_ambiguous'),
    ).toHaveLength(0);
    expect(backend.state.communications[0].associationState).toBe('unresolved');

    const briefing = await buildMorningBriefing(Date.now());
    expect(briefing.changesDetected).toBe(0);
    expect(briefing.communicationsProcessed).toBe(0);
  });

  it('§50/E2E-9 — never project B: a finding naming B’s row is refused, and A’s message cannot write to B', async () => {
    // The message names AF-102, and BOTH projects hold one — so the reference is
    // only resolvable because the message also names project A. The model is
    // handed A's candidates and tries to name B's deliverable anyway.
    cloud.replies.push(
      findingJson([
        {
          kind: 'deliverable_date_change',
          entityType: 'deliverable',
          entityId: 'bbbbbbbb-0000-4000-8000-000000000102',
          evidence: 'AF-102 verður tilbúin á fimmtudag.',
          certainty: 'confirmed',
          dateText: 'fimmtudag',
        },
      ]),
    );

    await ingest({
      entryId: 'ENTRY-H',
      subject: '24017 Menningarhús — AF-102',
      body: 'AF-102 verður tilbúin á fimmtudag.',
    });

    expect(backend.state.proposals).toHaveLength(0);
    expect(backend.state.deliverables.find((d) => d.id === 'bbbbbbbb-0000-4000-8000-000000000102')!.plannedDue).toBe(
      RECEIVED + 86_400_000,
    );

    // And the candidate list handed to the model never mentioned project B.
    const prompt = cloud.prompts[0] ?? '';
    expect(prompt).toContain('aaaaaaaa-0000-4000-8000-000000000102');
    expect(prompt).not.toContain('bbbbbbbb-0000-4000-8000-000000000102');
  });

  it('E2E-10 — a provider outage leaves the message queued, not mis-read (§46, §47)', async () => {
    // No cloud at all: the message must stay `pending` with nothing stored, so the
    // next cycle retries it instead of the app inventing a reading of it.
    cloud.available = false;

    const result = await ingest({
      entryId: 'ENTRY-I',
      subject: '24017 Menningarhús — RFI-031',
      body: 'Nýtt svar liggur fyrir.',
    });

    expect(result.analyzed).toBe(0);
    expect(cloud.chatCalls).toBe(0);
    expect(backend.state.proposals).toHaveLength(0);
    const communication = backend.state.communications[0];
    expect(communication.analysisState).toBe('pending');
    expect(communication.analysisJson).toBe('');
  });

  it('E2E-11 — declining a proposal writes the ledger and changes nothing (§22)', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'task_status_change',
          entityType: 'task',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000201',
          evidence: 'Uppgraftarsvæði er búið.',
          certainty: 'confirmed',
          statusText: 'done',
        },
      ]),
    );
    await ingest({
      entryId: 'ENTRY-J',
      subject: '24017 Menningarhús',
      body: 'Uppgraftarsvæði er búið.',
    });

    const proposal = backend.state.proposals[0];
    expect(proposal).toBeTruthy();
    const statusBefore = backend.state.tasks.find((t) => t.id === 'aaaaaaaa-0000-4000-8000-000000000201')!.status;

    const denied = await denyProposal(proposal.id);

    expect(denied).toBe(true);
    expect(backend.state.tasks.find((t) => t.id === 'aaaaaaaa-0000-4000-8000-000000000201')!.status).toBe(statusBefore);
    expect(backend.state.proposals[0].status).toBe('denied');
    expect(backend.state.activities.some((x) => x.eventType === 'communication.proposal_declined')).toBe(true);
  });

  // ── The assistant senses: manual review and loop share ONE memory ─────────

  const manualMessage = (entryId: string, subject = '24017 Menningarhús — RFI-031') => ({
    entryId,
    conversationId: `THREAD-${entryId}`,
    receivedAt: Date.now() - 30 * 60_000,
    receivedText: '',
    senderName: 'Jón Jónsson',
    senderEmail: 'jon@verkis.is',
    toRecipients: 'gunnar@verkis.is',
    subject,
    body: 'Regarding RFI-031, this answers the question.',
    unread: true,
    hasAttachments: false,
    attachments: [],
  });

  it('E2E-12 — a manual review is durable, and the loop sees ONE record (§A41: manual → loop)', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Regarding RFI-031, this answers the question.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );
    const message = manualMessage('ENTRY-MANUAL');
    (backend.state as any).inbox = [message];

    const review = await reviewCommunicationsNow({
      intervalMinutes: 30,
      // The watcher opt-in authorizes this review's own cloud batch. The
      // interactive/headless gates are exercised by the dedicated consent
      // suites; this scenario is the durability contract.
      analysisAuthorization: { source: 'background', conversationId: 'e2e-review' },
    });

    expect(review.readOk).toBe(true);
    expect(review.newCommunications).toBe(1);
    expect(review.analyzed).toBe(1);
    expect(review.proposalsCreated).toBe(1);
    expect(backend.state.communications).toHaveLength(1);

    // The loop now runs over the same provider window (the catch-up always
    // re-reads an overlap). It must reuse the record — one row, one analysis,
    // one proposal — not start a second reality.
    await runPipeline({
      inbox: { ok: true, scanned: 1, newMessages: 1, matches: [], messages: [message] } as any,
    });

    expect(backend.state.communications).toHaveLength(1);
    expect(cloud.chatCalls).toBe(1);
    expect(backend.state.proposals).toHaveLength(1);
  });

  it('E2E-12b — the loop ingested first, and the manual read reuses its provider identity (§A41: loop → manual)', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Regarding RFI-031, this answers the question.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );
    const message = manualMessage('ENTRY-LOOP-FIRST');
    await runPipeline({
      inbox: { ok: true, scanned: 1, newMessages: 1, matches: [], messages: [message] } as any,
    });
    expect(backend.state.communications).toHaveLength(1);
    expect(cloud.chatCalls).toBe(1);

    // The user asks Atlas to check the mailbox: the same message is read again.
    (backend.state as any).inbox = [message];
    const review = await reviewCommunicationsNow({ intervalMinutes: 30 });

    expect(review.newCommunications).toBe(0); // already on record
    expect(backend.state.communications).toHaveLength(1);
    expect(cloud.chatCalls).toBe(1); // and not analysed twice
    expect(backend.state.proposals).toHaveLength(1);
  });

  it('E2E-13 — the review cap is disclosed, never presented as full coverage (§48)', async () => {
    (backend.state as any).inbox = [
      manualMessage('ENTRY-C1'),
      manualMessage('ENTRY-C2'),
      manualMessage('ENTRY-C3'),
    ];
    cloud.replies.push(findingJson([]), findingJson([]), findingJson([]));

    const review = await reviewCommunicationsNow({ intervalMinutes: 30, maxAnalyses: 1 });

    expect(review.newCommunications).toBe(3);
    expect(review.relevantPending).toBe(3);
    expect(review.analyzed).toBe(1);
    expect(review.remaining).toBe(2);

    const text = renderReviewNow(review);
    expect(text).toContain('2 message(s) still queued');
    expect(text).toContain('NOT all queued messages were covered');
  });

  it('E2E-14 — Local mode leaves the queue pending, and nothing is lost when cloud returns (§47)', async () => {
    cloud.available = false;
    await ingest({ entryId: 'ENTRY-LOCAL', subject: '24017 Menningarhús — RFI-031', body: 'Nýtt svar.' });
    expect(backend.state.communications[0].analysisState).toBe('pending');

    // Four cycles without cloud: the old code attempted every row, incremented
    // `analysisAttempts` and marked it `failed` after three — correspondence the
    // install was only supposed to defer, permanently lost.
    for (let i = 0; i < 4; i++) {
      const cycle = await runPipeline({});
      expect(cycle.analyzed).toBe(0);
      expect(cycle.analysisQueueBefore).toBe(1);
      expect(cycle.analysisQueueAfter).toBe(1);
    }
    const row = backend.state.communications[0];
    expect(row.analysisState).toBe('pending');
    expect(row.analysisAttempts ?? 0).toBe(0);
    expect(cloud.chatCalls).toBe(0);

    // Cloud returns: the same message is analysed — the deferral cost nothing.
    cloud.available = true;
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Nýtt svar.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );
    const after = await runPipeline({});
    expect(after.analyzed).toBe(1);
    expect(backend.state.communications[0].analysisState).toBe('analyzed');
  });

  // ═══ Project lifecycle ═══════════════════════════════════════════════════
  //
  // The distinction the release turns on: RECORDING EVIDENCE is not MANAGING A
  // PROJECT. A Frozen project's mail is still read and still filed — that is the
  // audit record, and losing it would blind the ledger — but it produces no
  // analysis and no proposal until the project is reactivated, whereupon the
  // SAME idempotent path processes it exactly once.

  it('E2E-15 — a frozen project records evidence but produces no proposal; reactivating analyses it once', async () => {
    backend.state.projects = [{ ...PROJECT_A, lifecycle: 'frozen' }];
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Á fullu svarað.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );

    const whileFrozen = await ingest({
      entryId: 'frozen-1',
      subject: 'RE: RFI-031 — Menningarhús',
      body: 'Á fullu svarað.',
    });

    // Ingested and associated: the evidence exists.
    expect(backend.state.communications).toHaveLength(1);
    expect(backend.state.communications[0].projectId).toBe(PROJECT_A.id);
    // NOT analysed, NOT proposed — and no cloud call was spent. The deferral is
    // LIFECYCLE-deferred: counted apart from a not-yet-started meeting, because
    // the two mean opposite things to the user (wait for the meeting vs. wait
    // for a human to reactivate a project).
    expect(backend.state.communications[0].analysisState).toBe('pending');
    expect(whileFrozen.deferredLifecycle).toBeGreaterThanOrEqual(1);
    expect(whileFrozen.deferredLifecycleProjectIds).toContain(PROJECT_A.id);
    expect(whileFrozen.deferred).toBe(0);
    expect(backend.state.proposals).toHaveLength(0);
    expect(cloud.chatCalls).toBe(0);

    // The unified briefing's portfolio half follows the same proactive rule:
    // a frozen project contributes no active project, open task or overdue task.
    backend.state.tasks = [
      { id: 'frozen-task', projectId: PROJECT_A.id, title: 'Frosið verk', status: 'in-progress', dueDate: Date.now() - 86_400_000 },
    ];
    const frozenBriefing = await buildMorningBriefing(Date.now());
    expect(frozenBriefing.portfolio.activeProjects).toBe(0);
    expect(frozenBriefing.portfolio.openTasks).toBe(0);
    expect(frozenBriefing.portfolio.overdueTasks).toBe(0);

    // Reactivated: the backlog drains through the SAME path.
    backend.state.projects = [{ ...PROJECT_A, lifecycle: 'active' }];
    const after = await runPipeline({});
    expect(after.analyzed).toBe(1);
    expect(backend.state.communications[0].analysisState).toBe('analyzed');
    expect(backend.state.proposals).toHaveLength(1);

    // Exactly once: another cycle changes nothing.
    const again = await runPipeline({});
    expect(again.analyzed).toBe(0);
    expect(backend.state.proposals).toHaveLength(1);
  });

  it('E2E-15b — a closed project behaves the same way', async () => {
    backend.state.projects = [{ ...PROJECT_A, lifecycle: 'closed' }];
    cloud.replies.push(findingJson([]));

    await ingest({ entryId: 'closed-1', subject: 'Menningarhús — uppgjör', body: 'Hér er yfirferðin.' });

    expect(backend.state.communications).toHaveLength(1);
    expect(backend.state.communications[0].analysisState).toBe('pending');
    expect(cloud.chatCalls).toBe(0);
    expect(backend.state.proposals).toHaveLength(0);
  });

  it('E2E-16 — a proposal raised while Active cannot be applied after the project is frozen', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Á fullu svarað.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
    );
    await ingest({ entryId: 'freeze-mid', subject: 'RE: RFI-031 — Menningarhús', body: 'Á fullu svarað.' });
    expect(backend.state.proposals).toHaveLength(1);
    const proposal = backend.state.proposals[0];
    expect(proposal.status).toBe('pending');

    // The race the release names: the state was Active when the analysis ran.
    backend.state.projects = [{ ...PROJECT_A, lifecycle: 'frozen' }];
    const before = backend.state.rfis[0].status;

    const outcome = await approveAndApplyProposal(proposal.id);

    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe('expired');
    expect(outcome.message).toMatch(/frozen/);
    // The register is untouched — the refusal is a refusal, not a partial write.
    expect(backend.state.rfis[0].status).toBe(before);
    // And the proposal is EXPIRED, not deleted: history is preserved, and the
    // reason is the lifecycle transition rather than a vague "no longer applies".
    expect(backend.state.proposals[0].status).toBe('expired');
    expect(backend.state.communications[0].analysisState).toBe('analyzed');
  });

  // ═══ Provider-backed mailbox search ══════════════════════════════════════
  //
  // The acceptance case the release names: the provider holds an older email
  // that was NEVER ingested, so no stored row can match it, and the ledger-only
  // search could only answer "nothing matched" — indistinguishable from "there
  // is no such email". The search drives the SAME reader and the SAME ingestion
  // path, so the message gets the same canonical identity as any other read.

  it('E2E-18 — a mailbox search finds mail the ledger never had, stores it ONCE, and stays inspectable', async () => {
    // Older than any recent read: 80 days back, inside the 90-day search window.
    const older = {
      entryId: 'ENTRY-DRAIN-OLD',
      conversationId: 'THREAD-DRAIN',
      receivedAt: RECEIVED - 80 * 86_400_000,
      subject: 'Frárennsli vid sudurhlid',
      senderName: 'Arkís ehf',
      senderEmail: 'arkis@arkis.is',
      body: 'Vid skodudum frárennsli vid sudurhlid. Engar vidbotar endurbætur þarf.',
    };
    (backend.state as any).inbox = [older];
    expect(backend.state.communications).toHaveLength(0);
    const writesBefore = backend.state.writes;

    const { toolExecutor } = await import('../lib/toolExecutor');
    const first = await toolExecutor.execute({
      name: 'search_communications',
      args: { text: 'sudurhlid' },
    } as any);

    // 1. The provider was actually searched (the ledger could not answer)…
    //    3.67.0 states the COVERAGE rather than a "MAILBOX was searched" flag:
    //    the walk's pages, items and window are the honest version of that.
    expect(first.content).toMatch(/Mailbox walked: \d+ page\(s\)/);
    // 2. …and the found message is now on the ledger, exactly once, with a
    //    canonical id the answer can be cited by.
    expect(backend.state.communications).toHaveLength(1);
    const stored = backend.state.communications[0];
    expect(stored.provider).toBe('outlook');
    expect(stored.externalId).toBe('ENTRY-DRAIN-OLD');
    expect(first.content).toContain(`[id:${stored.id}]`);
    expect(first.content).toContain('Engar vidbotar endurbætur');
    // 3. READ, never interpreted: nothing was analysed, nothing was applied.
    expect(stored.analysisState).toBe('pending');
    expect(cloud.chatCalls).toBe(0);
    expect(backend.state.proposals).toHaveLength(0);
    expect(backend.state.writes).toBe(writesBefore);
    expect(first.content).toContain('not yet interpreted');
    // The search STORES what it found in the exactly-once ledger. That is a
    // real durable side effect and must not be reported as "nothing changed";
    // the project registers, however, are untouched.
    expect(first.content).toContain('No project register was changed.');
    expect(first.content).toContain('local communications ledger');
    expect(first.content).not.toContain('Nothing was changed.');

    // 4. Repeating the search duplicates NOTHING. The row is re-found (the
    //    record's evidence is topic-only, which the search deliberately treats
    //    as weak enough to confirm against the provider) and the canonical id
    //    is the same one — exactly-once is what this asserts.
    const second = await toolExecutor.execute({
      name: 'search_communications',
      args: { text: 'sudurhlid' },
    } as any);
    expect(backend.state.communications).toHaveLength(1);
    expect(second.content).toContain(`[id:${stored.id}]`);
    expect(second.content).toContain('Nothing was changed.');

    // 5. A later ordinary reader read of the same message still sees ONE row.
    cloud.replies.push(findingJson([]));
    const cycle = await runPipeline({
      inbox: inboxWith({
        entryId: 'ENTRY-DRAIN-OLD',
        conversationId: 'THREAD-DRAIN',
        receivedAt: older.receivedAt,
        subject: older.subject,
        senderName: older.senderName,
        senderEmail: older.senderEmail,
        body: older.body,
      }),
    });
    expect(cycle.created).toBe(0);
    expect(backend.state.communications).toHaveLength(1);
    // The canonical row survived, with its source text intact — which is what
    // the evidence dialog opens and what a proposal would cite.
    expect(backend.state.communications[0].id).toBe(stored.id);
    expect(backend.state.communications[0].bodyText).toContain('Engar vidbotar endurbætur');
  });

  it('E2E-19 — a mailbox search that finds nothing says so honestly, and a failed read never reads as absence', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');

    // The mailbox answers, and genuinely holds nothing matching.
    (backend.state as any).inbox = [];
    const empty = await toolExecutor.execute({
      name: 'search_communications',
      args: { text: 'hljóđeinangrun' },
    } as any);
    expect(empty.content).toMatch(/No communication matched/);
    expect(empty.content).toContain('complete result');
    expect(empty.content).toContain('Nothing was changed.');

    // The provider FAILS. That is a failed read, never "there is no such mail".
    (backend.state as any).inboxFailure = true;
    const failed = await toolExecutor.execute({
      name: 'search_communications',
      args: { text: 'hljóđeinangrun' },
    } as any);
    expect(failed.content).toContain('could NOT be searched');
    expect(failed.content).not.toContain('complete result');
    expect(failed.content).toContain('Nothing was changed.');
    (backend.state as any).inboxFailure = false;
  });

  it('E2E-20 — a validated finding raises an open loop with its hedge intact, and a later reply in the thread closes it', async () => {
    // The commitment is HEDGED ("we aim to send it Friday") and must stay that
    // way: the excerpt is the evidence, and nothing may upgrade it to a firm
    // promise. The loop records WHO we are waiting on and WHY.
    cloud.replies.push(
      findingJson([
        {
          kind: 'commitment',
          evidence: 'Við stefnum á að senda uppfærða skýrslu á föstudag.',
          certainty: 'likely',
          loop: { kind: 'waiting_on', owner: 'them' },
        },
      ]),
    );

    const first = await ingest({
      entryId: 'ENTRY-LOOP-1',
      conversationId: 'THREAD-LOOP',
      subject: 'RE: 24017 Menningarhús — brunahólfun',
      body: 'Við stefnum á að senda uppfærða skýrslu á föstudag.',
    });

    expect(first.openLoopsCreated).toBe(1);
    expect(backend.state.openLoops).toHaveLength(1);
    const loop = backend.state.openLoops[0];
    expect(loop.kind).toBe('waiting_on');
    expect(loop.state).toBe('waiting');
    expect(loop.projectId).toBe(PROJECT_A.id);
    expect(loop.waitingOnName).toBe('Jón Jónsson');
    // The hedge survives, word for word — the release's fidelity rule.
    expect(loop.sourceQuote).toContain('stefnum');
    expect(loop.sourceId).toBe(backend.state.communications[0].id);

    // Exactly once: the same message seen again creates no second loop.
    const again = await ingest({
      entryId: 'ENTRY-LOOP-1',
      conversationId: 'THREAD-LOOP',
      subject: 'RE: 24017 Menningarhús — brunahólfun',
      body: 'Við stefnum á að senda uppfærða skýrslu á föstudag.',
    });
    expect(again.created).toBe(0);
    expect(again.openLoopsCreated).toBe(0);
    expect(backend.state.openLoops).toHaveLength(1);

    // The answer arrives: a LATER message in the SAME conversation from the
    // party we were waiting on. That is a fact, not an opinion — the wait is
    // over, and the loop records WHAT closed it.
    cloud.replies.push(findingJson([{ kind: 'information_only', evidence: 'Hér er skýrslan.' }]));
    const second = await ingest({
      entryId: 'ENTRY-LOOP-2',
      conversationId: 'THREAD-LOOP',
      receivedAt: RECEIVED + 3_600_000,
      subject: 'RE: 24017 Menningarhús — brunahólfun',
      body: 'Hér er uppfærða skýrslan.',
    });

    expect(second.openLoopsResolved).toBeGreaterThanOrEqual(1);
    const resolved = backend.state.openLoops[0];
    expect(resolved.state).toBe('resolved');
    expect(resolved.resolvedAt).toBeTruthy();
    expect(resolved.resolutionSourceId).toBe(backend.state.communications[1].id);
    expect(resolved.resolutionNote).toContain('Jón Jónsson');
  });

  it('E2E-21 — a finding that raised a PROPOSAL creates no loop: the register row is the obligation', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'new_action',
          title: 'Senda uppfærða skýrslu',
          evidence: 'Geturðu sent uppfærðu skýrsluna?',
          certainty: 'confirmed',
          // Even with a loop attached, the proposal is the representation.
          loop: { kind: 'needs_response', owner: 'user' },
        },
      ]),
    );
    const result = await ingest({
      entryId: 'ENTRY-LOOP-3',
      conversationId: 'THREAD-LOOP-3',
      subject: 'RE: 24017 Menningarhús — skýrsla',
      body: 'Geturðu sent uppfærðu skýrsluna?',
    });
    expect(result.proposalsCreated).toBeGreaterThanOrEqual(1);
    expect(result.openLoopsCreated).toBe(0);
    expect(backend.state.openLoops).toHaveLength(0);
  });

  it('E2E-22 — canonical contact membership is a SIGNAL, never an identification', async () => {
    // A person linked to exactly one project writes a mail that names NO
    // project: no number, no name, no abbreviation, no reference. Membership is
    // real evidence about who this is — and it must not be enough to start
    // proposing changes to that project's records, because people work on
    // several projects at once (release Part I).
    backend.state.contacts = [
      {
        id: 'contact-1',
        name: 'Jón Jónsson',
        // The SAME address the message carries — an address is an identity,
        // and a name-only match would be the fuzzier claim.
        email: 'jon@verkis.is',
        company: 'Arkís',
        isInternal: false,
        projects: JSON.stringify([PROJECT_A.id]),
      },
    ];

    cloud.replies.push(findingJson([{ kind: 'information_only', evidence: 'Skýrslan er komin.' }]));
    const result = await ingest({
      entryId: 'ENTRY-CONTACT-1',
      conversationId: 'THREAD-CONTACT',
      subject: 'Skýrslan',
      body: 'Hér er skýrslan sem þú baðst um.',
    });

    const row = backend.state.communications.find((c) => c.externalId === 'ENTRY-CONTACT-1');
    expect(row).toBeTruthy();
    expect(result.examined).toBeGreaterThanOrEqual(1);
    // Recorded, with the reason, and NOT trusted.
    expect(row!.associationState).toBe('unresolved');
    expect(row!.associationEvidence).toContain('Jón Jónsson');
    expect(row!.projectId).toBeNull();

    // The very same sender, when the mail NAMES the project, is trusted — the
    // text is the identification, the membership was the hint.
    cloud.replies.push(findingJson([{ kind: 'information_only', evidence: 'Framvinda.' }]));
    await ingest({
      entryId: 'ENTRY-CONTACT-2',
      conversationId: 'THREAD-CONTACT-2',
      subject: `RE: ${PROJECT_A.projectNr} Menningarhús — framvinda`,
      body: 'Staðan á verkinu.',
    });
    const named = backend.state.communications.find((c) => c.externalId === 'ENTRY-CONTACT-2');
    expect(named!.associationState).toBe('trusted');
    expect(named!.projectId).toBe(PROJECT_A.id);
  });

  it('E2E-22b — a person REMOVED from a project stops counting as a member at once (no stale memory)', async () => {
    // The membership signal is cached (it walks every project's correspondence),
    // and the cache outlived the truth: nothing but the tests invalidated it, so
    // a person taken off a project kept "belonging" to it for thirty minutes.
    backend.state.contacts = [
      { id: 'contact-9', name: 'Jón Jónsson', email: 'jon@verkis.is', company: 'Arkís', isInternal: false, projects: JSON.stringify([PROJECT_A.id]) },
    ];
    cloud.replies.push(findingJson([{ kind: 'information_only', evidence: 'Skýrslan er komin.' }]));
    await ingest({ entryId: 'ENTRY-MEMBER-1', conversationId: 'THREAD-M1', subject: 'Skýrslan', body: 'Hér er skýrslan.' });
    expect(backend.state.communications.find((c) => c.externalId === 'ENTRY-MEMBER-1')!.associationEvidence).toContain('Jón Jónsson');

    // The canonical change, and the event the Contacts page now emits for it.
    backend.state.contacts = [{ ...backend.state.contacts[0], projects: JSON.stringify([]) }];
    window.dispatchEvent(new CustomEvent('gunnars:data-changed', { detail: { type: 'contact', action: 'update', id: 'contact-9' } }));

    cloud.replies.push(findingJson([{ kind: 'information_only', evidence: 'Önnur skýrsla.' }]));
    await ingest({ entryId: 'ENTRY-MEMBER-2', conversationId: 'THREAD-M2', subject: 'Önnur skýrsla', body: 'Hér er önnur.' });
    const after = backend.state.communications.find((c) => c.externalId === 'ENTRY-MEMBER-2');
    expect(after!.associationEvidence ?? '').not.toContain('Jón Jónsson');
  });

  it('E2E-17 — thread memory carries the grounded entity into a follow-up that never names it', async () => {
    cloud.replies.push(
      findingJson([
        {
          kind: 'rfi_answer',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Stoðnun á steypu — svarað.',
          certainty: 'likely',
          statusText: 'answered',
        },
      ]),
      // The follow-up: no reference, no subject, two content words that only
      // make sense next to the first message.
      findingJson([
        {
          kind: 'information_only',
          entityType: 'rfi',
          entityId: 'aaaaaaaa-0000-4000-8000-000000000031',
          evidence: 'Structural engineer confirmed.',
          certainty: 'confirmed',
        },
      ]),
    );

    await ingest({
      entryId: 'thread-1',
      conversationId: 'conv-77',
      subject: 'Stoðnun á steypu — Menningarhús',
      body: 'Stoðnun á steypu — svarað.',
    });

    // The link was written from the VALIDATED finding, not from the model's raw
    // choice — and it is idempotent.
    expect(backend.state.entityLinks).toHaveLength(1);
    expect(backend.state.entityLinks[0]).toMatchObject({
      fromType: 'communication_thread',
      fromId: 'outlook:conv-77',
      toType: 'rfi',
      toId: 'aaaaaaaa-0000-4000-8000-000000000031',
      projectId: PROJECT_A.id,
    });

    await runPipeline({
      inbox: inboxWith({
        entryId: 'thread-2',
        conversationId: 'conv-77',
        subject: 'Svörun',
        body: 'Structural engineer confirmed.',
      }),
    });

    expect(backend.state.communications).toHaveLength(2);
    // The second message was grounded — the id travelled through thread memory
    // rather than being invented or dropped.
    const second = JSON.parse(backend.state.communications[1].analysisJson);
    expect(second.findings[0].entityId).toBe('aaaaaaaa-0000-4000-8000-000000000031');
    // Still exactly one link: re-asserting the same edge is a no-op.
    expect(backend.state.entityLinks).toHaveLength(1);
  });

  it('E2E-23 — an interactive review sends NOTHING before the user answers, then analyses the authorized batch', async () => {
    useAiSettingsStore.setState({ aiProvider: 'hybrid' });
    backend.state.inbox = [manualMessage('ENTRY-INTERACTIVE')];
    cloud.replies.push(findingJson([]));

    const reviewPromise = reviewCommunicationsNow({
      intervalMinutes: 30,
      analysisAuthorization: { source: 'interactive', conversationId: 'e2e-interactive' },
    });

    let pending = getPendingCloudConsent('e2e-interactive');
    for (let i = 0; i < 100 && !pending; i++) {
      await new Promise((r) => setTimeout(r, 5));
      pending = getPendingCloudConsent('e2e-interactive');
    }
    expect(pending).not.toBeNull();
    // The load-bearing assertion: the provider has NOT been called yet.
    expect(cloud.chatCalls).toBe(0);
    expect(pending!.request.trigger).toBe('communications_analysis');
    // A mailbox batch is deliberately portfolio-scoped; a Project-A grant can
    // never cover Project B's mail.
    expect(pending!.request.projectId).toBeNull();
    expect(pending!.request.messageCount).toBe(1);

    resolvePendingCloudConsent('e2e-interactive', 'request');
    const review = await reviewPromise;
    expect(review.analyzed).toBe(1);
    expect(review.analysisNotAuthorized).toBe(0);
    expect(cloud.chatCalls).toBe(1);
  });

  it('E2E-24 — a headless review with no live grant fails closed and leaves the queue pending', async () => {
    useAiSettingsStore.setState({ aiProvider: 'hybrid' });
    backend.state.inbox = [manualMessage('ENTRY-HEADLESS')];

    const review = await reviewCommunicationsNow({
      intervalMinutes: 30,
      analysisAuthorization: { source: 'headless', conversationId: 'e2e-headless' },
    });

    expect(review.analyzed).toBe(0);
    expect(review.analysisNotAuthorized).toBe(1);
    expect(cloud.chatCalls).toBe(0);
    expect(backend.state.communications).toHaveLength(1);
    expect(backend.state.communications[0].analysisState).toBe('pending');
    expect(review.analysisAuthorizationOutcome).toBe('headless');
  });

  it('E2E-25 — turning the watcher OFF withdraws background analysis authorization at dispatch time', async () => {
    useAiSettingsStore.setState({ aiProvider: 'hybrid', inboxWatchEnabled: false, calendarWatchEnabled: false });
    backend.state.inbox = [manualMessage('ENTRY-BACKGROUND-OFF')];

    const review = await reviewCommunicationsNow({
      intervalMinutes: 30,
      analysisAuthorization: { source: 'background', conversationId: 'e2e-background-off' },
    });

    expect(review.analyzed).toBe(0);
    expect(review.analysisNotAuthorized).toBe(1);
    expect(cloud.chatCalls).toBe(0);
    expect(review.analysisAuthorizationOutcome).toBe('background-disabled');
  });
});
