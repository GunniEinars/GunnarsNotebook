/**
 * Communication-originated proposals — dedupe, supersede and revalidation.
 *
 * The stateful fake mirrors the REAL contracts proposals.ts depends on:
 *   - `atlas_proposal_create` is `INSERT OR IGNORE` on the UNIQUE dedupe key, so
 *     a repeated key returns the row already holding it (never a second row);
 *   - `atlas_proposal_expire` only moves a pending/approved row;
 *   - entity rows come from the real register channels (`rfi:list`, `task:list`,
 *     `deliverable_list`, `risk:list`) in the shape Rust returns.
 *
 * `diffUpdate` and the register predicates (`rfiStatus` / `taskStatus`) are the
 * REAL modules — the rules being pinned here are exactly theirs.
 *
 * KNOWN BLOCKER on the current working tree (uncommitted WIP, reported rather
 * than worked around): `proposals.ts:26` imports `"../store/useLogStore"`, which
 * resolves to the non-existent `lib/store/useLogStore` — every sibling file in
 * `communications/` uses `"../../store/useLogStore"`. Vite cannot resolve it, so
 * this suite does not load at all. The mock below deliberately mirrors the path
 * AS WRITTEN in the source.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { AtlasActionProposal } from '../lib/bindings';
import type { RaiseProposalInput } from '../lib/communications/proposals';

/** In-memory stand-in for the proposal table + the registers it reads. */
const state = vi.hoisted(() => ({
  proposals: [] as any[],
  listCalls: [] as Array<{
    projectId?: string;
    status?: string;
    limit?: number;
    sourceKind?: string;
    dedupePrefix?: string;
  }>,
  projects: new Map<string, any>(),
  rfis: [] as any[],
  tasks: [] as any[],
  deliverables: [] as any[],
  risks: [] as any[],
  seq: 0,
}));

const activity = vi.hoisted(() => ({ recordAtlasActivity: vi.fn() }));

vi.mock('../lib/ipc', () => ({
  ipc: {
    atlasProposal: {
      create: async (data: any) => {
        // UNIQUE(dedupeKey) + INSERT OR IGNORE: the existing row wins.
        const existing = state.proposals.find((p) => p.dedupeKey === data.dedupeKey);
        if (existing) return existing;
        const row = {
          id: `prop-${++state.seq}`,
          projectId: data.projectId ?? null,
          sourceKind: data.sourceKind ?? '',
          sourceCommunicationId: data.sourceCommunicationId ?? '',
          actionType: data.actionType ?? '',
          toolName: data.toolName ?? '',
          toolArgs:
            typeof data.toolArgs === 'string'
              ? data.toolArgs
              : JSON.stringify(data.toolArgs ?? {}),
          reason: data.reason ?? '',
          evidenceText: data.evidenceText ?? '',
          targetType: data.targetType ?? '',
          targetId: data.targetId ?? '',
          sourceActivityId: data.sourceActivityId ?? '',
          status: 'pending',
          dedupeKey: String(data.dedupeKey ?? ''),
          createdAt: Date.now(),
          approvedAt: null,
          appliedAt: null,
          failedAt: null,
          failureReason: '',
        };
        state.proposals.push(row);
        return row;
      },
      get: async (id: string) => state.proposals.find((p) => p.id === id) ?? null,
      list: async (
        projectId?: string,
        status?: string,
        limit?: number,
        sourceKind?: string,
        dedupePrefix?: string,
      ) => {
        state.listCalls.push({ projectId, status, limit, sourceKind, dedupePrefix });
        let rows = [...state.proposals];
        if (projectId) rows = rows.filter((p) => p.projectId === projectId);
        if (status) rows = rows.filter((p) => p.status === status);
        if (sourceKind) rows = rows.filter((p) => p.sourceKind === sourceKind);
        if (dedupePrefix) rows = rows.filter((p) => p.dedupeKey.startsWith(dedupePrefix));
        return rows.slice(0, limit ?? rows.length);
      },
      expire: async (id: string, reason: string) => {
        const p = state.proposals.find((x) => x.id === id);
        if (!p || !['pending', 'approved'].includes(p.status)) return false;
        p.status = 'expired';
        p.failureReason = reason;
        return true;
      },
    },
    communication: {
      get: async (id: string) => ({ id, analysisJson: null }),
    },
  },
}));

// Mirrors the path proposals.ts actually imports (see the header note).
vi.mock('../lib/store/useLogStore', () => ({
  appError: () => {},
  appWarn: () => {},
  appLog: () => {},
}));

vi.mock('../lib/atlasActivity', () => ({
  recordAtlasActivity: activity.recordAtlasActivity,
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    listen: async () => () => {},
    invoke: async (channel: string, args: any) => {
      switch (channel) {
        case 'project:get':
          return state.projects.get(args?.id) ?? null;
        case 'rfi:list':
          return state.rfis.filter((r) => r.projectId === args?.projectId);
        case 'task:list':
          return state.tasks.filter((r) => r.projectId === args?.projectId);
        case 'deliverable_list':
          return state.deliverables.filter((r) => r.projectId === args?.projectId);
        case 'risk:list':
          return state.risks.filter((r) => r.projectId === args?.projectId);
        default:
          return null;
      }
    },
  },
}));

import {
  communicationDedupeKey,
  loadCommunicationProposals,
  raiseCommunicationProposal,
  revalidateCommunicationProposal,
} from '../lib/communications/proposals';

const PROJECT = 'proj-1';
const DELIVERABLE = 'del-1';
const DUE_A = new Date(2026, 8, 24).getTime();
const DUE_B = new Date(2026, 8, 25).getTime();

function input(over: Partial<RaiseProposalInput> = {}): RaiseProposalInput {
  return {
    actionType: 'update_deliverable_date',
    projectId: PROJECT,
    communicationId: 'comm-1',
    toolName: 'update_deliverable',
    args: { id: DELIVERABLE, plannedDue: DUE_A },
    targetType: 'deliverable',
    targetId: DELIVERABLE,
    field: 'plannedDue',
    valueKey: '2026-09-24',
    evidence: 'Við eigum að skila burðarþolshönnun á fimmtudag.',
    reason: 'the email moves the planned delivery date',
    ...over,
  };
}

function proposalFixture(over: Partial<AtlasActionProposal> = {}): AtlasActionProposal {
  return {
    id: 'prop-1',
    projectId: PROJECT,
    commitmentId: '',
    missionKind: '',
    sourceActivityId: '',
    actionType: 'mark_rfi_answered',
    toolName: 'update_rfi',
    toolArgs: JSON.stringify({ id: 'rfi-1', status: 'answered' }),
    reason: 'the consultant answered',
    targetType: 'rfi',
    targetId: 'rfi-1',
    status: 'pending',
    dedupeKey: 'communication|update_rfi|rfi:rfi-1|status|answered',
    createdAt: 0,
    approvedAt: null,
    appliedAt: null,
    failedAt: null,
    failureReason: '',
    ...over,
  };
}

const seedProject = () => state.projects.set(PROJECT, { id: PROJECT, name: 'Menningarhúsið' });
const seedRfi = (status: string, id = 'rfi-1') =>
  state.rfis.push({ id, projectId: PROJECT, status });

const reasonOf = (verdict: { ok: true } | { ok: false; reason: string }): string =>
  verdict.ok ? '' : verdict.reason;

beforeEach(() => {
  state.proposals.length = 0;
  state.listCalls.length = 0;
  state.projects.clear();
  state.rfis.length = 0;
  state.tasks.length = 0;
  state.deliverables.length = 0;
  state.risks.length = 0;
  state.seq = 0;
  activity.recordAtlasActivity.mockClear();
});

describe('the dedupe key is the structural identity of one decision', () => {
  const keyOf = (over: Record<string, unknown> = {}) =>
    communicationDedupeKey({
      toolName: 'update_deliverable',
      targetType: 'deliverable',
      targetId: 'DEL-1',
      projectId: 'PROJ-1',
      field: 'plannedDue',
      valueKey: '2026-09-24',
      ...over,
    } as any);

  it('is stable and lower-cased', () => {
    expect(keyOf()).toBe(keyOf());
    expect(keyOf()).toBe(
      'communication|update_deliverable|deliverable:del-1|planneddue|2026-09-24',
    );
  });

  it('a different field is a different decision', () => {
    expect(keyOf({ field: 'plannedStart' })).not.toBe(keyOf());
  });

  it('a different value is a different decision', () => {
    expect(keyOf({ valueKey: '2026-09-25' })).not.toBe(keyOf());
  });
});

describe('raiseCommunicationProposal — one proposal per decision', () => {
  it('raising the same mutation twice creates no second pending proposal (§27)', async () => {
    const first = await raiseCommunicationProposal(input({ communicationId: 'comm-1' }));
    expect(first.created).toBe(true);
    expect(first.proposalId).toBeTruthy();

    const second = await raiseCommunicationProposal(input({ communicationId: 'comm-2' }));
    expect(second.created).toBe(false);
    expect(second.proposalId).toBe(first.proposalId);
    expect(second.superseded).toBe(0);
    expect(state.proposals).toHaveLength(1);
    expect(state.proposals.filter((p) => p.status === 'pending')).toHaveLength(1);
  });

  it('a different value supersedes the pending proposal rather than sitting beside it (§28)', async () => {
    const first = await raiseCommunicationProposal(input({ communicationId: 'comm-1' }));

    const second = await raiseCommunicationProposal(
      input({
        communicationId: 'comm-2',
        args: { id: DELIVERABLE, plannedDue: DUE_B },
        valueKey: '2026-09-25',
      }),
    );

    expect(second.created).toBe(true);
    expect(second.superseded).toBe(1);
    const superseded = state.proposals.find((p) => p.id === first.proposalId)!;
    expect(superseded.status).toBe('expired');
    expect(superseded.failureReason).toContain('superseded');
    expect(state.proposals.filter((p) => p.status === 'pending')).toHaveLength(1);
    expect(activity.recordAtlasActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'communication.proposal_superseded',
        entityId: DELIVERABLE,
      }),
    );
  });

  it('a TERMINAL proposal with the same key does not swallow a new decision point', async () => {
    const first = await raiseCommunicationProposal(input({ communicationId: 'comm-1' }));
    const applied = state.proposals.find((p) => p.id === first.proposalId)!;
    applied.status = 'applied';
    applied.appliedAt = Date.now();

    const second = await raiseCommunicationProposal(input({ communicationId: 'comm-2' }));

    expect(second.created).toBe(true);
    const base = communicationDedupeKey(input());
    const created = state.proposals.find((p) => p.id === second.proposalId)!;
    expect(created.dedupeKey).not.toBe(base);
    expect(created.dedupeKey).toBe(`${base}|comm-2`);
    expect(created.status).toBe('pending');
    expect(state.proposals).toHaveLength(2);
  });
});

describe('revalidateCommunicationProposal — the item may have moved since', () => {
  it('refuses when the row it was about no longer exists', async () => {
    seedProject();
    const verdict = await revalidateCommunicationProposal(proposalFixture());
    expect(verdict.ok).toBe(false);
    expect(reasonOf(verdict)).toMatch(/no longer exists/i);
  });

  it('refuses a change already in effect (a no-op through diffUpdate)', async () => {
    seedProject();
    seedRfi('answered');
    const verdict = await revalidateCommunicationProposal(proposalFixture());
    expect(verdict.ok).toBe(false);
    expect(reasonOf(verdict)).toContain('Nothing was changed');
  });

  it('refuses to "answer" an RFI that is already closed (§54 semantic staleness)', async () => {
    seedProject();
    seedRfi('closed');
    const verdict = await revalidateCommunicationProposal(proposalFixture());
    expect(verdict.ok).toBe(false);
    expect(reasonOf(verdict)).toContain('already closed');
  });

  // FAILS today: `semanticStaleness` (proposals.ts:275) calls
  // `isAwaitingResponse(status)` with the status STRING, but the predicate takes
  // the row and reads `rfi?.status` — so it sees `undefined` and refuses EVERY
  // mark_rfi_answered proposal as stale. Note this also makes the `closed` case
  // above pass for the wrong reason.
  it('passes while the RFI is still awaiting an answer', async () => {
    seedProject();
    seedRfi('under_review');
    const verdict = await revalidateCommunicationProposal(proposalFixture());
    expect(verdict).toEqual({ ok: true });
  });

  it('refuses when its project no longer exists', async () => {
    const verdict = await revalidateCommunicationProposal(proposalFixture());
    expect(verdict.ok).toBe(false);
    expect(reasonOf(verdict)).toMatch(/project no longer exists/i);
  });
});

describe('loadCommunicationProposals', () => {
  it('passes sourceKind=communication and the requested status through', async () => {
    await loadCommunicationProposals({ projectId: PROJECT, status: 'expired', limit: 7 });
    expect(state.listCalls.at(-1)).toEqual({
      projectId: PROJECT,
      status: 'expired',
      limit: 7,
      sourceKind: 'communication',
      dedupePrefix: undefined,
    });

    await loadCommunicationProposals();
    expect(state.listCalls.at(-1)).toEqual({
      projectId: undefined,
      status: 'pending',
      limit: 100,
      sourceKind: 'communication',
      dedupePrefix: undefined,
    });
  });
});
