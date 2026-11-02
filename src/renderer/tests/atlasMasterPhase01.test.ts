/**
 * Atlas Master Capability — Phase 0 (human approval) + Phase 1 (meeting-minutes
 * editing, coordination readiness).
 *
 * These are the deterministic proofs. The native harness
 * (`.e2e-tauri/atlas-master-acceptance.mjs`) proves the same contracts through
 * the real WebView2 UI, real Tauri IPC and real SQLite; this file proves the
 * rules and the refusal paths that would be slow and awkward to drive through a
 * browser, and it is what a reviewer can read to see exactly what is enforced.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d1';
const P3 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d2';
const M1 = '11111111-1111-4111-8111-111111111111';
const M2 = '22222222-2222-4222-8222-222222222222';
const M3 = '33333333-3333-4333-8333-333333333333';
const T1 = '44444444-4444-4444-8444-444444444444';
const GATE1 = '55555555-5555-4555-8555-555555555555';
const GATE2 = '66666666-6666-4666-8666-666666666666';

type Row = Record<string, any>;

const db: {
  projects: Row[];
  tasks: Row[];
  minutes: Row[];
  gates: Row[];
  readiness: Row[];
  calls: Array<{ channel: string; args: any }>;
  failUpdate: boolean;
  loseUpdate: boolean;
  dropBlockerOnUpdate: boolean;
} = {
  projects: [],
  tasks: [],
  minutes: [],
  gates: [],
  readiness: [],
  calls: [],
  failUpdate: false,
  loseUpdate: false,
  dropBlockerOnUpdate: false,
};

let clock = 1000;

function newMinutes(id: string, projectId: string, title: string, extra: Row = {}): Row {
  return {
    id,
    projectId,
    title,
    summary: extra.summary ?? 'Farið yfir burðarvegg.',
    meetingTitle: extra.meetingTitle ?? title,
    meetingNo: extra.meetingNo ?? '01',
    meetingDate: extra.meetingDate ?? '2026-10-15',
    language: 'is',
    createdAt: 100,
    updatedAt: extra.updatedAt ?? 100,
    data: extra.data ?? {
      subtype: 'meeting_minutes',
      language: 'is',
      projectNo: 'G9',
      projectName: 'G9 - Ölgerðin',
      meetingTitle: title,
      meetingNo: '01',
      date: '2026-10-15',
      package: 'Almennt',
      nr: '01',
      location: 'Fundarherbergi',
      timeStart: '13:00',
      timeEnd: '14:30',
      attendees: [{ id: 'a-0', name: 'Jón Jónsson', company: 'Verkís', email: '', phone: '', present: true }],
      copiesTo: 'Boðaðir',
      items: [
        { id: 'itm_1', itemNo: '2.1', topic: 'Burðarveggur', content: 'Samþykkt að halda áfram.', actionBy: 'Jón', dateRequired: '2026-10-20', isNew: true },
        { id: 'itm_2', itemNo: '2.2', topic: 'Lagnir', content: 'Engar athugasemdir.', actionBy: '', dateRequired: '', isNew: false },
      ],
      attachments: '',
      meetingEnded: '14:30',
      nextMeeting: '2026-10-29',
      minutedBy: 'Jón Jónsson',
    },
  };
}

const invoke = vi.fn(async (channel: string, args: any) => {
  db.calls.push({ channel, args });
  switch (channel) {
    case 'project:list':
      return [...db.projects];
    case 'project:get':
      return db.projects.find((p) => p.id === (typeof args === 'string' ? args : args?.id)) ?? null;
    case 'outlook_fetch_calendar': {
      const d = new Date();
      const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0).getTime();
      return {
        ok: true,
        meetings: [
          {
            entryId: 'OUT-APPROVAL-1',
            globalId: 'OUT-SERIES-1',
            subject: 'G9 - Ölgerðin hönnunarfundur',
            startAt: start,
            endAt: start + 3_600_000,
            startText: '',
            location: 'Verkís',
            organizerName: 'Gunnar',
            requiredAttendees: 'Jón',
            body: '',
            isRecurring: false,
          },
        ],
        scanned: 1,
        truncated: false,
        incomplete: false,
        complete: true,
        cursorStartMs: 0,
        cursorEntryId: '',
      };
    }
    case 'event_list':
      return [];
    case 'communication_list':
      return [];
    case 'task:list':
      return [...db.tasks];
    case 'task:get': {
      const id = typeof args === 'string' ? args : args?.id;
      return db.tasks.find((t) => t.id === id) ?? null;
    }
    case 'task:delete': {
      const id = typeof args === 'string' ? args : args?.id;
      const idx = db.tasks.findIndex((t) => t.id === id);
      if (idx < 0) return 0;
      db.tasks.splice(idx, 1);
      return 1;
    }
    case 'meetingMinutes:list':
      return db.minutes
        .filter((m) => !args?.projectId || m.projectId === args.projectId)
        .map((m) => ({ ...m }));
    case 'meetingMinutes:get': {
      const row = db.minutes.find((m) => m.id === args?.id);
      return row ? JSON.parse(JSON.stringify(row)) : null;
    }
    case 'meetingMinutes:update': {
      if (db.failUpdate) throw new Error('write failed');
      const row = db.minutes.find((m) => m.id === args?.id);
      if (!row) return null;
      if (db.loseUpdate) return JSON.parse(JSON.stringify(row));
      const payload = args?.data ?? {};
      if (payload.title !== undefined) row.title = payload.title;
      if (payload.summary !== undefined) row.summary = payload.summary;
      if (payload.data !== undefined) {
        const next = JSON.parse(JSON.stringify(payload.data));
        if (db.dropBlockerOnUpdate) next.items = [];
        row.data = next;
        row.meetingTitle = next.meetingTitle ?? row.meetingTitle;
        row.meetingNo = next.meetingNo ?? row.meetingNo;
        row.meetingDate = next.date ?? row.meetingDate;
      }
      row.updatedAt = ++clock;
      return JSON.parse(JSON.stringify(row));
    }
    case 'coordinationMilestone:list':
      return db.gates
        .filter((g) => !args?.projectId || g.projectId === args.projectId)
        .map((g) => ({ ...g }));
    case 'coordinationReadiness:list':
      return db.readiness
        .filter((r) => !args?.projectId || r.projectId === args.projectId)
        .map((r) => ({ ...r }));
    case 'coordinationReadiness:upsert': {
      const data = args?.data ?? args ?? {};
      const key = [data.projectId, data.disciplineLabel, data.milestoneId, data.recordedDate].join('|');
      const existing = db.readiness.find(
        (r) => [r.projectId, r.disciplineLabel, r.milestoneId, r.recordedDate].join('|') === key
      );
      if (existing) {
        if (data.percent !== undefined) existing.percent = Number(data.percent);
        if (data.status !== undefined) existing.status = String(data.status);
        if (data.blockers !== undefined) existing.blockers = String(data.blockers);
        existing.updatedAt = ++clock;
        return { ...existing };
      }
      const row = {
        id: `rd-${db.readiness.length + 1}`,
        projectId: String(data.projectId ?? ''),
        disciplineLabel: String(data.disciplineLabel ?? ''),
        milestoneId: String(data.milestoneId ?? ''),
        percent: Number(data.percent ?? 0),
        status: String(data.status ?? 'on_track'),
        blockers: String(data.blockers ?? ''),
        recordedDate: String(data.recordedDate ?? ''),
        updatedAt: ++clock,
      };
      db.readiness.push(row);
      return { ...row };
    }
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (channel: string, args: any) => invoke(channel, args),
    listen: async () => () => {},
    on: () => () => {},
    off: () => {},
    platform: 'tauri',
  },
}));

beforeEach(async () => {
  clock = 1000;
  const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
  useAiSettingsStore.setState({ aiTrustLevel: 'supervised' } as any);
  db.projects = [
    { id: P1, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' },
    { id: P2, name: 'Menningarhúsið', lifecycle: 'active', status: 'active' },
    { id: P3, name: 'Fryst verkefni', lifecycle: 'frozen', status: 'active' },
  ];
  db.tasks = [{ id: T1, projectId: P1, title: 'E2E-APPROVAL — Steypa', status: 'todo' }];
  db.minutes = [
    newMinutes(M1, P1, 'Hönnunarfundur'),
    newMinutes(M2, P2, 'Hönnunarfundur'),
    newMinutes(M3, P1, 'Fundur um brunahólfun', { meetingDate: '2026-09-01' }),
  ];
  db.gates = [
    { id: GATE1, projectId: P1, name: 'Verkhönnun', sequence: 1, targetDate: null, status: 'active' },
    { id: GATE2, projectId: P2, name: 'Verkhönnun', sequence: 1, targetDate: null, status: 'active' },
  ];
  db.readiness = [];
  db.calls = [];
  db.failUpdate = false;
  db.loseUpdate = false;
  db.dropBlockerOnUpdate = false;
  invoke.mockClear();
});

const writeCalls = (channel: string) => db.calls.filter((c) => c.channel === channel);

// ════════════════════════════════════════════════════════════════════════════
// PHASE 0 — the policy
// ════════════════════════════════════════════════════════════════════════════

describe('Phase 0 — which operations need a person’s approval', () => {
  it('gates every destructive, filesystem and publication operation', async () => {
    const { requiresHumanApproval } = await import('../lib/humanApproval');
    for (const name of [
      'delete_task', 'delete_rfi', 'delete_risk', 'delete_note', 'delete_event',
      'delete_project', 'delete_change_order', 'delete_submittal', 'delete_deliverable',
      'folder_delete', 'folder_write_file', 'folder_create_directory', 'publish_artifact',
    ]) {
      expect(requiresHumanApproval(name, {}), name).toBe(true);
    }
  });

  it('gates sync_calendar ONLY when it writes', async () => {
    const { requiresHumanApproval } = await import('../lib/humanApproval');
    expect(requiresHumanApproval('sync_calendar', {})).toBe(false);
    expect(requiresHumanApproval('sync_calendar', { preview: true })).toBe(false);
    expect(requiresHumanApproval('sync_calendar', { preview: false })).toBe(true);
  });

  it('does not gate an ordinary write or a read', async () => {
    const { requiresHumanApproval } = await import('../lib/humanApproval');
    for (const name of ['create_task', 'update_rfi', 'create_risk', 'update_meeting_minutes', 'list_tasks', 'update_project']) {
      expect(requiresHumanApproval(name, {}), name).toBe(false);
    }
  });

  it('binds an approval to the exact tool and canonical arguments', async () => {
    const { approvalFingerprint, createHumanApprovalGrant, consumeHumanApprovalGrant, __humanApprovalGrantState } =
      await import('../lib/humanApproval');
    expect(approvalFingerprint('delete_task', { id: 'x', projectId: 'p' })).toBe(
      approvalFingerprint('delete_task', { projectId: 'p', id: 'x' })
    );
    const grant = createHumanApprovalGrant({ approvalId: 'a1', toolName: 'delete_task', args: { id: 'x' } });
    expect(consumeHumanApprovalGrant(grant, 'delete_task', { id: 'y' })).toBe(false);
    expect(__humanApprovalGrantState(grant)?.consumed).toBe(false);
    expect(consumeHumanApprovalGrant(grant, 'delete_task', { id: 'x' })).toBe(true);
    // one-shot: the same grant can never authorise a second execution
    expect(consumeHumanApprovalGrant(grant, 'delete_task', { id: 'x' })).toBe(false);
  });

  it('rejects a forged or cloned grant', async () => {
    const { createHumanApprovalGrant, consumeHumanApprovalGrant } = await import('../lib/humanApproval');
    const grant = createHumanApprovalGrant({ approvalId: 'a1', toolName: 'delete_task', args: { id: 'x' } });
    const clone = JSON.parse(JSON.stringify(grant));
    const spread = { ...grant };
    expect(consumeHumanApprovalGrant(clone, 'delete_task', { id: 'x' })).toBe(false);
    expect(consumeHumanApprovalGrant(spread, 'delete_task', { id: 'x' })).toBe(false);
    expect(consumeHumanApprovalGrant({ approvalId: 'a1' }, 'delete_task', { id: 'x' })).toBe(false);
  });
});

describe('Phase 0 — the executor refuses to run a gated call without approval', () => {
  const deleteGrant = (targetId: string) => ({
    operation: 'delete' as const,
    family: 'task',
    register: 'task' as const,
    exactTargetId: targetId,
    cardinality: 'single' as const,
    clauseProvenance: { clause: 'delete it', instruction: 'delete it', start: 0, end: 9 },
  });

  it('does not delete, and raises a request bound to the resolved target', async () => {
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { toolExecutor } = await import('../lib/toolExecutor');
    const { eventBus } = await import('../lib/eventBus');

    const seen: any[] = [];
    const off = eventBus.on('agent:approval_required' as any, (evt: any) => seen.push(evt?.data?.approvalRequest));

    const res = await toolExecutor.execute(
      { id: 'c1', name: 'delete_task', args: { id: T1 } },
      {
        mutationAuthority: createChatMutationAuthority({ projectBinding: P1, grants: [deleteGrant(T1)] }),
        projectId: P1,
        rawUserMessage: 'Delete E2E-APPROVAL — Steypa.',
      }
    );
    off();

    expect(res.metadata?.requiresApproval).toBe(true);
    expect(res.metadata?.notApplied).toBe(true);
    expect(typeof res.metadata?.approvalId).toBe('string');
    expect(res.content).toMatch(/Nothing was changed/);
    // The target the card names is the RESOLVED row, not what the model said.
    expect(res.metadata?.approvalTarget).toContain('E2E-APPROVAL');
    // Nothing reached the database.
    expect(writeCalls('task:delete')).toHaveLength(0);
    expect(db.tasks.some((t) => t.id === T1)).toBe(true);
    // A durable request was raised (the store persists it; here we assert the event).
    expect(seen).toHaveLength(1);
    expect(seen[0].toolName).toBe('delete_task');
    expect(seen[0].id).toBe(res.metadata?.approvalId);
  });

  it('refuses an unresolvable delete instead of asking for approval of nothing', async () => {
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'c1', name: 'delete_task', args: { id: '99999999-9999-4999-8999-999999999999' } },
      {
        mutationAuthority: createChatMutationAuthority({
          projectBinding: P1,
          grants: [{ ...deleteGrant('99999999-9999-4999-8999-999999999999') }],
        }),
        projectId: P1,
      }
    );
    expect(res.metadata?.requiresApproval).toBeUndefined();
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/No task|not found|Nothing was changed/i);
    expect(writeCalls('task:delete')).toHaveLength(0);
  });

  it('executes when the SAME call carries the valid one-shot grant, and only then', async () => {
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { createHumanApprovalGrant } = await import('../lib/humanApproval');
    const { toolExecutor } = await import('../lib/toolExecutor');
    const grant = createHumanApprovalGrant({ approvalId: 'ap-1', toolName: 'delete_task', args: { id: T1 } });

    const res = await toolExecutor.execute(
      { id: 'c2', name: 'delete_task', args: { id: T1 } },
      {
        mutationAuthority: createChatMutationAuthority({ projectBinding: P1, grants: [deleteGrant(T1)] }),
        humanApproval: grant,
        projectId: P1,
      }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(res.content).not.toMatch(/approval required/i);
    expect(db.tasks.some((t) => t.id === T1)).toBe(false);
    expect(writeCalls('task:delete')).toHaveLength(1);
  });

  it('refuses a grant for a DIFFERENT target on the same tool', async () => {
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { createHumanApprovalGrant } = await import('../lib/humanApproval');
    const { toolExecutor } = await import('../lib/toolExecutor');
    const grant = createHumanApprovalGrant({
      approvalId: 'ap-2',
      toolName: 'delete_task',
      args: { id: '88888888-8888-4888-8888-888888888888' },
    });
    const res = await toolExecutor.execute(
      { id: 'c3', name: 'delete_task', args: { id: T1 } },
      {
        mutationAuthority: createChatMutationAuthority({ projectBinding: P1, grants: [deleteGrant(T1)] }),
        humanApproval: grant,
        projectId: P1,
      }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(writeCalls('task:delete')).toHaveLength(0);
    expect(db.tasks.some((t) => t.id === T1)).toBe(true);
  });

  it('does not gate a non-destructive write (create/update still work normally)', async () => {
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'c4', name: 'update_task', args: { id: T1, status: 'done' } },
      {
        mutationAuthority: createChatMutationAuthority({
          projectBinding: P1,
          grants: [
            {
              operation: 'update',
              family: 'task',
              register: 'task',
              exactTargetId: T1,
              cardinality: 'single',
              allowedFields: ['status'],
              allowedValues: new Map([['status', ['done']]]),
              clauseProvenance: { clause: 'close it', instruction: 'close it', start: 0, end: 8 },
            },
          ],
        }),
        projectId: P1,
      }
    );
    expect(res.metadata?.requiresApproval).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════════════
// PHASE 1a — meeting-minutes editing (pure rules)
// ════════════════════════════════════════════════════════════════════════════

describe('Phase 1a — resolving the ONE minutes record a write addresses', () => {
  it('resolves by exact title within the scoped rows', async () => {
    const { resolveMinutesTarget } = await import('../lib/meetingMinutesEdit');
    const res = resolveMinutesTarget(db.minutes as any, { targetName: 'Hönnunarfundur' });
    expect(res.kind).toBe('ambiguous'); // two in the fixture, deliberately
  });

  it('refuses an ambiguous match rather than choosing', async () => {
    const { resolveMinutesTarget, ambiguousMinutesMessage } = await import('../lib/meetingMinutesEdit');
    const rows = [db.minutes[0], { ...newMinutes('other', P1, 'Hönnunarfundur'), id: 'other' }];
    const res = resolveMinutesTarget(rows as any, { targetName: 'Hönnunarfundur' });
    expect(res.kind).toBe('ambiguous');
    if (res.kind === 'ambiguous') {
      const message = ambiguousMinutesMessage(res.candidates);
      expect(message).toMatch(/will not choose/);
      expect(message).toMatch(/Nothing was changed/);
    }
  });

  it('disambiguates a repeated title by date', async () => {
    const { resolveMinutesTarget } = await import('../lib/meetingMinutesEdit');
    const rows = [db.minutes[0], { ...newMinutes('other', P1, 'Hönnunarfundur', { meetingDate: '2026-01-05' }), id: 'other' }];
    const res = resolveMinutesTarget(rows as any, { targetName: 'Hönnunarfundur', meetingDate: '2026-01-05' });
    expect(res.kind).toBe('resolved');
    if (res.kind === 'resolved') expect(res.record.id).toBe('other');
  });

  it('never falls back to "the latest" for a write', async () => {
    const { resolveMinutesTarget } = await import('../lib/meetingMinutesEdit');
    const res = resolveMinutesTarget(db.minutes as any, {});
    expect(res.kind).toBe('missing-reference');
    if (res.kind === 'missing-reference') expect(res.reason).toMatch(/will not guess/);
  });

  it('reports an unknown id as not found', async () => {
    const { resolveMinutesTarget } = await import('../lib/meetingMinutesEdit');
    const res = resolveMinutesTarget(db.minutes as any, { id: 'nope' });
    expect(res.kind).toBe('not-found');
  });
});

describe('Phase 1a — patching only what was supplied', () => {
  const raw = () => JSON.parse(JSON.stringify(db.minutes[0].data));

  it('changes one header field and leaves every other field byte-identical', async () => {
    const { applyMinutesPatch } = await import('../lib/meetingMinutesEdit');
    const before = raw();
    const res = applyMinutesPatch(before, { location: 'Fundarherbergi 2' });
    expect(res.ok).toBe(true);
    expect(res.changes.map((c) => c.path)).toEqual(['location']);
    expect(res.next!.location).toBe('Fundarherbergi 2');
    expect(res.next!.items).toEqual(before.items);
    expect(res.next!.attendees).toEqual(before.attendees);
    expect(res.next!.minutedBy).toBe(before.minutedBy);
  });

  it('patches ONE existing item by id without replacing the array', async () => {
    const { applyMinutesPatch } = await import('../lib/meetingMinutesEdit');
    const res = applyMinutesPatch(raw(), { items: [{ id: 'itm_2', content: 'Lagnir samþykktar án athugasemda.' }] });
    expect(res.ok).toBe(true);
    expect(res.changes[0].path).toBe('items[1].content');
    expect(res.next!.items).toHaveLength(2);
    expect(res.next!.items[0]).toEqual(raw().items[0]);
    expect(res.next!.items[1].topic).toBe('Lagnir');
    expect(res.next!.items[1].actionBy).toBe('');
  });

  it('patches by itemNo and by 1-based index; refuses an unknown id', async () => {
    const { applyMinutesPatch } = await import('../lib/meetingMinutesEdit');
    const byNo = applyMinutesPatch(raw(), { items: [{ itemNo: '2.1', actionBy: 'Guðrún' }] });
    expect(byNo.ok).toBe(true);
    expect(byNo.next!.items[0].actionBy).toBe('Guðrún');

    const byIndex = applyMinutesPatch(raw(), { items: [{ index: 2, topic: 'Lagnir og loftræsing' }] });
    expect(byIndex.ok).toBe(true);
    expect(byIndex.next!.items[1].topic).toBe('Lagnir og loftræsing');

    const bad = applyMinutesPatch(raw(), { items: [{ id: 'itm_nope', content: 'x' }] });
    expect(bad.ok).toBe(false);
    expect(bad.errors.join(' ')).toMatch(/matched 0 item/);
  });

  it('patches a LEGACY decisions array by index and refuses an id selector there', async () => {
    const { applyMinutesPatch } = await import('../lib/meetingMinutesEdit');
    const legacy = { subtype: 'meeting_minutes', language: 'is', decisions: ['Fyrri ákvörðun', 'Önnur ákvörðun'] };
    const ok = applyMinutesPatch(legacy, { items: [{ index: 2, content: 'Leiðrétt ákvörðun' }] });
    expect(ok.ok).toBe(true);
    expect(ok.next!.decisions[1]).toBe('Leiðrétt ákvörðun');
    expect(ok.next!.decisions[0]).toBe('Fyrri ákvörðun');

    const refused = applyMinutesPatch(legacy, { items: [{ id: 'itm_1', content: 'x' }] });
    expect(refused.ok).toBe(false);
    expect(refused.errors.join(' ')).toMatch(/plain text with no ids/);
  });

  it('appends new items without disturbing existing ones', async () => {
    const { applyMinutesPatch } = await import('../lib/meetingMinutesEdit');
    const res = applyMinutesPatch(raw(), { addItems: [{ itemNo: '2.3', topic: 'Næsti fundur', content: 'Haldið áfram.' }] });
    expect(res.ok).toBe(true);
    expect(res.next!.items).toHaveLength(3);
    expect(res.next!.items[2].topic).toBe('Næsti fundur');
    expect(res.next!.items[2].isNew).toBe(true);
  });

  it('reports a no-op as no change, not as a change', async () => {
    const { applyMinutesPatch } = await import('../lib/meetingMinutesEdit');
    const res = applyMinutesPatch(raw(), { location: 'Fundarherbergi', items: [{ id: 'itm_1', topic: 'Burðarveggur' }] });
    expect(res.ok).toBe(true);
    expect(res.changes).toHaveLength(0);
  });

  it('treats a substantial edit as substantial and requires confirmation', async () => {
    const { applyMinutesPatch, isSubstantialMinutesEdit } = await import('../lib/meetingMinutesEdit');
    const res = applyMinutesPatch(raw(), {
      items: [
        { id: 'itm_1', content: 'Nýr texti 1' },
        { id: 'itm_2', content: 'Nýr texti 2' },
      ],
      location: 'Annað',
      nextMeeting: '2026-11-05',
      minutedBy: 'Guðrún',
    });
    expect(isSubstantialMinutesEdit(res.changes)).toBe(true);
    const small = applyMinutesPatch(raw(), { location: 'Annað' });
    expect(isSubstantialMinutesEdit(small.changes)).toBe(false);
  });

  it('verifies a read-back and names every path that did not persist', async () => {
    const { applyMinutesPatch, verifyMinutesPatch } = await import('../lib/meetingMinutesEdit');
    const res = applyMinutesPatch(raw(), { items: [{ id: 'itm_1', content: 'Nýr texti' }] });
    const stored = JSON.parse(JSON.stringify(res.next));
    expect(verifyMinutesPatch({ data: stored }, stored, res.changes)).toEqual([]);
    stored.items[0].content = 'Eitthvað annað';
    expect(verifyMinutesPatch({ data: stored }, stored, res.changes)).toEqual(['items[0].content']);
  });
});

describe('Phase 1a — the update_meeting_minutes handler', () => {
  const authority = async () => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    return createSystemAuthority({ subsystem: 'dev-seed', tools: ['update_meeting_minutes'] });
  };
  const run = async (args: Record<string, unknown>, ctx: Record<string, unknown> = {}) => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    return toolExecutor.execute({ id: 'u1', name: 'update_meeting_minutes', args } as any, {
      mutationAuthority: await authority(),
      ...ctx,
    } as any);
  };

  it('corrects ONE field and reads the exact changed content back', async () => {
    const res = await run({ id: M3, location: 'Fundarherbergi 2' });
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(res.metadata?.changedPaths).toEqual(['location']);
    expect(writeCalls('meetingMinutes:update')).toHaveLength(1);
    const stored = db.minutes.find((m) => m.id === M3)!;
    expect(stored.data.location).toBe('Fundarherbergi 2');
    // Unrelated content is intact.
    expect(stored.data.items).toEqual(db.minutes[0].data.items);
    expect(stored.data.attendees).toEqual(db.minutes[0].data.attendees);
    expect(res.content).toMatch(/read back from the database/);
  });

  it('updates ONE agenda item and preserves the action owner it did not touch', async () => {
    const res = await run({ id: M3, items: [{ id: 'itm_2', content: 'Lagnir samþykktar.' }] });
    expect(res.metadata?.changedPaths).toEqual(['items[1].content']);
    const stored = db.minutes.find((m) => m.id === M3)!;
    expect(stored.data.items[1].content).toBe('Lagnir samþykktar.');
    expect(stored.data.items[0].actionBy).toBe('Jón');
    expect(stored.data.items[1].topic).toBe('Lagnir');
  });

  it('updates an existing action item (owner and required date)', async () => {
    const res = await run({ id: M3, items: [{ id: 'itm_1', actionBy: 'Guðrún', dateRequired: '2026-10-27' }] });
    expect(res.metadata?.notApplied).not.toBe(true);
    const stored = db.minutes.find((m) => m.id === M3)!;
    expect(stored.data.items[0].actionBy).toBe('Guðrún');
    expect(stored.data.items[0].dateRequired).toBe('2026-10-27');
    expect(stored.data.items[0].content).toBe('Samþykkt að halda áfram.');
  });

  it('refuses an ambiguous title and writes nothing', async () => {
    // Both M1 and a same-titled row in P1.
    db.minutes.push({ ...newMinutes('dup', P1, 'Hönnunarfundur'), id: 'dup' });
    const res = await run({ targetName: 'Hönnunarfundur', projectId: P1, location: 'X' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('TARGET_AMBIGUOUS');
    expect(res.content).toMatch(/Nothing was changed/);
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);
  });

  it('refuses an unknown record', async () => {
    const res = await run({ id: 'no-such-record', location: 'X' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed/);
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);
  });

  it('refuses a record that belongs to another project', async () => {
    const res = await run({ id: M2, projectId: P1, location: 'X' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('PROJECT_MISMATCH');
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);
  });

  it('refuses a stale base revision', async () => {
    const res = await run({ id: M3, baseUpdatedAt: 5, location: 'X' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('STALE_REVISION');
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);
  });

  it('refuses a write when the record changes between read and write', async () => {
    // Simulate: the first get returns updatedAt 100, the second returns 200.
    let reads = 0;
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (channel: string, args: any) => {
      if (channel === 'meetingMinutes:get') {
        reads += 1;
        const row = db.minutes.find((m) => m.id === args?.id);
        return row ? JSON.parse(JSON.stringify({ ...row, updatedAt: reads === 1 ? 100 : 200 })) : null;
      }
      return original(channel, args);
    });
    const res = await run({ id: M3, location: 'X' });
    invoke.mockImplementation(original);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('STALE_REVISION');
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);
  });

  it('does not report success when the read-back does not show the change', async () => {
    db.loseUpdate = true; // update returns but nothing persists
    const res = await run({ id: M3, location: 'X' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.isError).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('READBACK_MISMATCH');
    expect(res.content).not.toMatch(/Updated \d+ field/);
  });

  it('refuses a no-op instead of claiming an update', async () => {
    const res = await run({ id: M3, location: 'Fundarherbergi' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('NO_OP');
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);
  });

  it('previews a substantial edit and writes nothing until it is confirmed', async () => {
    db.minutes[2].data.items = Array.from({ length: 5 }, (_, i) => ({
      id: `itm_${i + 10}`, itemNo: `${i + 1}`, topic: `Liður ${i + 1}`, content: 'Efni', actionBy: '', dateRequired: '', isNew: true,
    }));
    const preview = await run({ id: M3, items: [0, 1, 2, 3, 4].map((i) => ({ id: `itm_${i + 10}`, content: `Nýtt efni ${i}` })) });
    expect(preview.metadata?.notApplied).toBe(true);
    expect(preview.metadata?.outcomeCode).toBe('PREVIEW_REQUIRED');
    expect(preview.content).toMatch(/BEFORE/);
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);

    const confirmed = await run({
      id: M3,
      confirmSubstantial: true,
      items: [0, 1, 2, 3, 4].map((i) => ({ id: `itm_${i + 10}`, content: `Nýtt efni ${i}` })),
    });
    expect(confirmed.metadata?.notApplied).not.toBe(true);
    expect(writeCalls('meetingMinutes:update')).toHaveLength(1);
  });

  it('refuses to edit a frozen project’s minutes', async () => {
    db.minutes.push(newMinutes('frozen-minute', P3, 'Fundur í frystu verkefni'));
    const res = await run({ id: 'frozen-minute', location: 'X' });
    expect(res.metadata?.notApplied).toBe(true);
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// PHASE 1b — coordination readiness
// ════════════════════════════════════════════════════════════════════════════

describe('Phase 1b — coordination readiness', () => {
  const authority = async (tools = ['list_coordination_readiness', 'upsert_coordination_readiness']) => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    return createSystemAuthority({ subsystem: 'dev-seed', projectId: P1, tools });
  };
  const run = async (name: string, args: Record<string, unknown>, ctx: Record<string, unknown> = {}) => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    return toolExecutor.execute({ id: 'r1', name, args } as any, {
      mutationAuthority: await authority(),
      projectId: P1,
      ...ctx,
    } as any);
  };

  it('reads existing readiness and filters by discipline', async () => {
    db.readiness = [
      { id: 'rd-old', projectId: P1, disciplineLabel: 'Burður', milestoneId: GATE1, percent: 60, status: 'on_track', blockers: '', recordedDate: '2026-10-01', updatedAt: 1 },
      { id: 'rd-new', projectId: P1, disciplineLabel: 'Lagnir', milestoneId: GATE1, percent: 20, status: 'behind', blockers: 'Vantar göt', recordedDate: '2026-10-01', updatedAt: 2 },
    ];
    const res = await run('list_coordination_readiness', { projectId: P1, disciplineLabel: 'Burður' });
    expect(res.content).toMatch(/Found 1 readiness record/);
    expect(res.content).toMatch(/Burður @ Verkhönnun: 60%/);
    expect(res.metadata?.readinessIds).toEqual(['rd-old']);
  });

  it('says a genuine empty result instead of implying a failure', async () => {
    const res = await run('list_coordination_readiness', { projectId: P1 });
    expect(res.content).toMatch(/genuine empty result/);
  });

  it('creates a new readiness row and verifies the persisted values', async () => {
    const res = await run('upsert_coordination_readiness', {
      projectId: P1,
      disciplineLabel: 'Burður',
      milestoneId: GATE1,
      percent: 75,
      status: 'on_track',
      blockers: '',
      recordedDate: '2026-10-21',
    });
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(res.content).toMatch(/Verified by reading the persisted row back/);
    expect(db.readiness).toHaveLength(1);
    expect(db.readiness[0]).toMatchObject({ percent: 75, status: 'on_track', recordedDate: '2026-10-21' });
  });

  it('preserves an omitted field from the existing row for that day', async () => {
    db.readiness = [
      { id: 'rd-1', projectId: P1, disciplineLabel: 'Burður', milestoneId: GATE1, percent: 40, status: 'at_risk', blockers: 'Vantar steypu', recordedDate: '2026-10-21', updatedAt: 5 },
    ];
    const res = await run('upsert_coordination_readiness', {
      projectId: P1,
      disciplineLabel: 'Burður',
      milestoneId: GATE1,
      percent: 70,
      recordedDate: '2026-10-21',
    });
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(db.readiness[0].percent).toBe(70);
    expect(db.readiness[0].status).toBe('at_risk');
    expect(db.readiness[0].blockers).toBe('Vantar steypu');
  });

  it('refuses an unsupported status and writes nothing', async () => {
    const res = await run('upsert_coordination_readiness', {
      projectId: P1,
      disciplineLabel: 'Burður',
      milestoneId: GATE1,
      percent: 50,
      status: 'excellent',
    });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/is not a coordination readiness status/);
    expect(res.content).toMatch(/on_track, at_risk, behind/);
    expect(writeCalls('coordinationReadiness:upsert')).toHaveLength(0);
  });

  it('refuses a percent outside 0-100', async () => {
    const res = await run('upsert_coordination_readiness', {
      projectId: P1, disciplineLabel: 'Burður', milestoneId: GATE1, percent: 150, status: 'on_track',
    });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('INVALID_VALUE');
    expect(writeCalls('coordinationReadiness:upsert')).toHaveLength(0);
  });

  it('refuses a gate that belongs to another project (cross-project isolation)', async () => {
    const res = await run('upsert_coordination_readiness', {
      projectId: P1, disciplineLabel: 'Burður', milestoneId: GATE2, percent: 50, status: 'on_track',
    });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/No coordination gate/);
    expect(writeCalls('coordinationReadiness:upsert')).toHaveLength(0);
  });

  it('refuses a frozen project', async () => {
    db.gates.push({ id: 'gate-frozen', projectId: P3, name: 'Gátt', status: 'active' });
    const res = await run(
      'upsert_coordination_readiness',
      { projectId: P3, disciplineLabel: 'Burður', milestoneId: 'gate-frozen', percent: 50, status: 'on_track' },
      { projectId: P3 }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(writeCalls('coordinationReadiness:upsert')).toHaveLength(0);
  });

  it('refuses an identical repeat as a no-op', async () => {
    const args = { projectId: P1, disciplineLabel: 'Burður', milestoneId: GATE1, percent: 50, status: 'on_track', recordedDate: '2026-10-21' };
    const first = await run('upsert_coordination_readiness', args);
    expect(first.metadata?.notApplied).not.toBe(true);
    const second = await run('upsert_coordination_readiness', args);
    expect(second.metadata?.notApplied).toBe(true);
    expect(second.metadata?.outcomeCode).toBe('NO_OP');
    expect(writeCalls('coordinationReadiness:upsert')).toHaveLength(1);
  });

  it('refuses a stale base revision', async () => {
    db.readiness = [
      { id: 'rd-1', projectId: P1, disciplineLabel: 'Burður', milestoneId: GATE1, percent: 40, status: 'on_track', blockers: '', recordedDate: '2026-10-21', updatedAt: 9 },
    ];
    const res = await run('upsert_coordination_readiness', {
      projectId: P1, disciplineLabel: 'Burður', milestoneId: GATE1, percent: 60, recordedDate: '2026-10-21', baseUpdatedAt: 5,
    });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('STALE_REVISION');
    expect(writeCalls('coordinationReadiness:upsert')).toHaveLength(0);
  });

  it('does not report success when the read-back disagrees', async () => {
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (channel: string, args: any) => {
      const out = await original(channel, args);
      if (channel === 'coordinationReadiness:upsert') return { ...out, percent: 1 };
      return out;
    });
    const res = await run('upsert_coordination_readiness', {
      projectId: P1, disciplineLabel: 'Burður', milestoneId: GATE1, percent: 60, status: 'on_track',
    });
    invoke.mockImplementation(original);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('READBACK_MISMATCH');
  });
});

// ════════════════════════════════════════════════════════════════════════════
// Chat authority for the new capabilities
// ════════════════════════════════════════════════════════════════════════════

describe('the new capabilities are reachable from the chat authority boundary', () => {
  it('issues a minutes-edit grant for one resolved record', async () => {
    const { isMeetingMinutesEditRequest, resolveChatMutationAuthority } = await import('../lib/atlasRuntime/chatAuthority');
    expect(isMeetingMinutesEditRequest('Leiðréttu fundargerðina Hönnunarfundur: dagsetning á að vera 16. október.')).toBe(true);
    expect(isMeetingMinutesEditRequest('Hvað stendur í fundargerðinni?')).toBe(false);
    expect(isMeetingMinutesEditRequest('Ekki breyta fundargerðinni.')).toBe(false);
    const grants = resolveChatMutationAuthority({
      userMessage: 'Leiðréttu fundargerðina Hönnunarfundur: dagsetning á að vera 16. október.',
      writeBasisCandidates: [],
      entityResolution: [
        { register: 'meeting', id: M1, label: 'Hönnunarfundur', reference: 'Hönnunarfundur', via: 'title', projectId: P1 },
      ],
      establishedProjectContext: { projectId: P1 },
    });
    const minutes = grants.filter((g) => g.family === 'meeting_minute' && g.operation === 'update');
    expect(minutes).toHaveLength(1);
    expect(minutes[0].exactTargetId).toBe(M1);
    expect(minutes[0].allowedFields).toContain('items');
    expect(minutes[0].cardinality).toBe('single');
  });

  it('issues NO update grant when the minutes match is ambiguous or absent', async () => {
    const { resolveChatMutationAuthority } = await import('../lib/atlasRuntime/chatAuthority');
    const msg = 'Leiðréttu fundargerðina Hönnunarfundur.';
    const none = resolveChatMutationAuthority({ userMessage: msg, writeBasisCandidates: [], entityResolution: [] });
    expect(none.filter((g) => g.family === 'meeting_minute' && g.operation === 'update')).toHaveLength(0);
    const two = resolveChatMutationAuthority({
      userMessage: msg,
      writeBasisCandidates: [],
      entityResolution: [
        { register: 'meeting', id: M1, label: 'A', reference: 'A', via: 'title', projectId: P1 },
        { register: 'meeting', id: M2, label: 'B', reference: 'B', via: 'title', projectId: P1 },
      ],
    });
    expect(two.filter((g) => g.family === 'meeting_minute' && g.operation === 'update')).toHaveLength(0);
  });

  it('issues a readiness grant only with a trusted project and a write request', async () => {
    const { isCoordinationReadinessRequest, resolveChatMutationAuthority } = await import('../lib/atlasRuntime/chatAuthority');
    expect(isCoordinationReadinessRequest('Skráðu viðbúnað Burðar 70% fyrir Verkhönnun.')).toBe(true);
    expect(isCoordinationReadinessRequest('Hvað er viðbúnaður Burðar?')).toBe(false);
    const withProject = resolveChatMutationAuthority({
      userMessage: 'Skráðu viðbúnað Burðar 70% fyrir Verkhönnun.',
      writeBasisCandidates: [],
      establishedProjectContext: { projectId: P1 },
    });
    const grants = withProject.filter((g) => g.family === 'upsert_coordination_readiness');
    expect(grants).toHaveLength(1);
    expect(grants[0].operation).toBe('update');
    expect(grants[0].allowedFields).toContain('status');
    const noProject = resolveChatMutationAuthority({
      userMessage: 'Skráðu viðbúnað Burðar 70% fyrir Verkhönnun.',
      writeBasisCandidates: [],
    });
    expect(noProject.filter((g) => g.family === 'upsert_coordination_readiness')).toHaveLength(0);
  });
});

describe('the tools are advertised, gated and implemented', () => {
  it('advertises all three and gates them in agentController', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const lib = path.join(process.cwd(), 'src', 'renderer', 'lib');
    const schemas = fs.readFileSync(path.join(lib, 'toolSchemas.ts'), 'utf8');
    const controller = fs.readFileSync(path.join(lib, 'agentController.ts'), 'utf8');
    const executor = fs.readFileSync(path.join(lib, 'toolExecutor.ts'), 'utf8');
    for (const name of ['update_meeting_minutes', 'list_coordination_readiness', 'upsert_coordination_readiness']) {
      expect(schemas).toContain(`name: '${name}'`);
      expect(controller).toContain(`'${name}'`);
      expect(executor).toContain(`case '${name}'`);
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════
// Phase 0 — the other gated surfaces (filesystem + publication)
// ════════════════════════════════════════════════════════════════════════════

describe('Phase 0 — filesystem and publication gates', () => {
  it('folder_delete does not run without approval, and runs with the exact grant', async () => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { createHumanApprovalGrant } = await import('../lib/humanApproval');
    const { toolExecutor } = await import('../lib/toolExecutor');
    // folder_* tools are not in the chat single-record set, so a provenance
    // grant can never cover them; the autonomous scope CAN name them. Using it
    // here exercises the gate on the real authority shape a whitelisted
    // filesystem tool would run under.
    const authority = createSystemAuthority({ subsystem: 'autonomous', projectId: P1, tools: ['folder_delete'] });
    const args = { path: 'C:/data/project/old-drawings' };
    db.projects = [
      {
        id: P1,
        name: 'G9 - Ölgerðin',
        lifecycle: 'active',
        status: 'active',
        metadata: { attachedFolder: 'C:/data/project' },
      },
    ];

    const blocked = await toolExecutor.execute({ id: 'f1', name: 'folder_delete', args }, {
      mutationAuthority: authority,
      projectId: P1,
    });
    expect(blocked.metadata?.requiresApproval).toBe(true);
    expect(blocked.metadata?.notApplied).toBe(true);
    expect(writeCalls('system_fs_delete')).toHaveLength(0);
    expect(blocked.metadata?.approvalTarget).toBe('C:/data/project/old-drawings');

    const grant = createHumanApprovalGrant({ approvalId: 'ap-f', toolName: 'folder_delete', args });
    const allowed = await toolExecutor.execute({ id: 'f2', name: 'folder_delete', args }, {
      mutationAuthority: authority,
      humanApproval: grant,
      projectId: P1,
    });
    expect(allowed.metadata?.requiresApproval).toBeUndefined();
    expect(writeCalls('system_fs_delete')).toHaveLength(1);
  });

  it('a CHAT-origin folder operation reaches the human gate without a register grant', async () => {
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { toolExecutor } = await import('../lib/toolExecutor');
    const args = { path: 'C:/data/project/old-drawings' };

    // The file-authority resolver has no row to bind for a filesystem path, so
    // the chat authority carries no grant. Before the approval-gate exception
    // this returned "not covered by the request's authority" and the card was
    // unreachable; the human step is the authority for this class of write.
    const res = await toolExecutor.execute({ id: 'f-chat', name: 'folder_delete', args }, {
      mutationAuthority: createChatMutationAuthority({ projectBinding: P1, grants: [] }),
      projectId: P1,
      rawUserMessage: 'Delete the folder C:/data/project/old-drawings.',
    });

    expect(res.metadata?.requiresApproval).toBe(true);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.approvalTarget).toBe(args.path);
    expect(res.content).toMatch(/Nothing was changed/);
    expect(writeCalls('system_fs_delete')).toHaveLength(0);
  });

  it('an APPROVED folder execution resolves the attached folder from the execution project', async () => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { createHumanApprovalGrant } = await import('../lib/humanApproval');
    const { toolExecutor } = await import('../lib/toolExecutor');
    db.projects = [
      {
        id: P1,
        name: 'G9 - Ölgerðin',
        lifecycle: 'active',
        status: 'active',
        metadata: { attachedFolder: 'C:/data/project' },
      },
    ];
    const args = { path: 'C:/data/project/old-drawings' };
    const grant = createHumanApprovalGrant({ approvalId: 'ap-f2', toolName: 'folder_delete', args });

    const res = await toolExecutor.execute({ id: 'f3', name: 'folder_delete', args }, {
      mutationAuthority: createSystemAuthority({
        subsystem: 'approved-proposal',
        projectId: P1,
        tools: ['folder_delete'],
        oneShot: true,
        boundArgs: args,
      }),
      humanApproval: grant,
      // The approved/autonomous executor sets the execution project, NOT the
      // chat `projectId`; the folder must still be confined to P1's folder.
      executionProjectId: P1,
      isolateWorkingSet: true,
      aiSource: 'autonomous_agent',
    });

    expect(res.metadata?.requiresApproval).toBeUndefined();
    expect(writeCalls('system_fs_delete')).toHaveLength(1);
    expect(writeCalls('system_fs_delete')[0].args.rootFolder).toBe('C:/data/project');
  });

  it('publish_artifact does not run without approval, and runs with the exact grant', async () => {
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { createHumanApprovalGrant } = await import('../lib/humanApproval');
    const { toolExecutor } = await import('../lib/toolExecutor');

    db.projects = [{ id: P1, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' }];
    const artifact = {
      id: 'art_abc12345-1111-4111-8111-111111111111',
      projectId: P1,
      title: 'Framkvæmdaáætlun',
      artifactType: 'execution_plan',
      status: 'draft',
      currentRevisionId: 'rev-1',
      updatedAt: 1,
      createdAt: 1,
    };
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (channel: string, args: any) => {
      if (channel === 'artifact_list') return [artifact];
      if (channel === 'artifact_get') return { summary: artifact, blocks: [] };
      if (channel === 'artifact_publish_commit') return { ok: true };
      return original(channel, args);
    });

    const authority = createChatMutationAuthority({
      projectBinding: P1,
      grants: [
        {
          operation: 'update',
          family: 'publish_artifact',
          register: 'artifact',
          exactTargetId: artifact.id,
          cardinality: 'single',
          clauseProvenance: { clause: 'publish it', instruction: 'publish it', start: 0, end: 10 },
        },
      ],
    });
    const args = { id: artifact.id };

    const blocked = await toolExecutor.execute({ id: 'p1', name: 'publish_artifact', args }, {
      mutationAuthority: authority,
      projectId: P1,
    });
    expect(blocked.metadata?.requiresApproval).toBe(true);
    expect(writeCalls('artifact_publish_commit')).toHaveLength(0);
    expect(blocked.metadata?.approvalTarget).toContain('Framkvæmdaáætlun');

    const grant = createHumanApprovalGrant({ approvalId: 'ap-p', toolName: 'publish_artifact', args });
    const allowed = await toolExecutor.execute({ id: 'p2', name: 'publish_artifact', args }, {
      mutationAuthority: authority,
      humanApproval: grant,
      projectId: P1,
    });
    // The gate opened: the call reached the PUBLISHER, not the approval layer.
    // (The publisher's own document/quality requirements are proved by the
    // artifact-journey harness; here the contract under test is that no
    // publication is attempted before a human approves.)
    expect(allowed.metadata?.requiresApproval).toBeUndefined();
    expect(allowed.content).not.toMatch(/approval/i);
    invoke.mockImplementation(original);
  });

  it('sync_calendar previews without approval and refuses to write without it', async () => {
    const { createSystemAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const { toolExecutor } = await import('../lib/toolExecutor');
    const authority = createSystemAuthority({ subsystem: 'autonomous', projectId: P1, tools: ['sync_calendar'] });
    const res = await toolExecutor.execute(
      { id: 's1', name: 'sync_calendar', args: { preview: false, projectId: P1 } },
      {
        mutationAuthority: authority,
        projectId: P1,
      },
    );
    expect(res.metadata?.requiresApproval).toBe(true);
    expect(res.metadata?.notApplied).toBe(true);
    // The card names the ONE project and the number of eligible meetings the
    // app computed — not "the Outlook window named in the request".
    expect(res.metadata?.approvalTarget).toContain('G9 - Ölgerðin');
    expect(res.metadata?.approvalAction).toMatch(/1 calendar entr/);
  });
});

describe('Phase 0 — the approval execution path refuses a re-aimed approval', () => {
  it('refuses changed arguments, a different tool, and a missing approval', async () => {
    const { executeApprovedAction } = await import('../lib/autonomousAgent/executionLayer');
    const plan = (args: Record<string, unknown>, toolName = 'delete_task') =>
      ({
        goalId: '',
        reasoning: 'test',
        priority: 10,
        steps: [{ id: 's1', toolName, args, status: 'pending' as const }],
      }) as any;

    const missing = await executeApprovedAction(plan({ id: T1 }), P1);
    expect(missing.success).toBe(false);
    expect(missing.content).toMatch(/no approval was presented/);

    const wrongTool = await executeApprovedAction(plan({ id: T1 }), P1, {
      approvalId: 'x1',
      toolName: 'delete_note',
      args: { id: T1 },
    });
    expect(wrongTool.success).toBe(false);
    expect(wrongTool.content).toMatch(/different action/);

    const changed = await executeApprovedAction(plan({ id: T1 }), P1, {
      approvalId: 'x2',
      toolName: 'delete_task',
      args: { id: '88888888-8888-4888-8888-888888888888' },
    });
    expect(changed.success).toBe(false);
    expect(changed.content).toMatch(/arguments changed/);

    expect(writeCalls('task:delete')).toHaveLength(0);
    expect(db.tasks.some((t) => t.id === T1)).toBe(true);
  });
});
// ════════════════════════════════════════════════════════════════════════════
// Phase 0 — a delete request resolves its target BEFORE inference
// ════════════════════════════════════════════════════════════════════════════

describe('Phase 0 — delete authority binds the named row before the model runs', () => {
  it('preflights a TASK title on a delete turn and on an update turn, never on a create', async () => {
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const { preflightEntities } = await import('../lib/atlasRuntime/entityPreflight');
    const msg = 'Delete the task E2E-APPROVAL — Steypa.';
    const intent = classifyTurn(msg);
    expect(intent.writeKind).toBe('delete');
    const resolved = await preflightEntities(msg, intent, { projectId: P1 });
    const task = resolved.find((e) => e.register === 'task');
    expect(task?.id).toBe(T1);

    // An UPDATE turn resolves a task the user named by its full title, so the
    // chat authority can bind the canonical row before inference. This is the
    // bounded correction: before it, the resolver had no entity and issued no
    // grant, even though `resolveWriteTarget` could resolve the name.
    const updateMsg = 'Change the task E2E-APPROVAL — Steypa to done.';
    const updateIntent = classifyTurn(updateMsg);
    expect(updateIntent.writeKind).toBe('update');
    const updateResolved = await preflightEntities(updateMsg, updateIntent, { projectId: P1 });
    const updatedTask = updateResolved.find((e) => e.register === 'task');
    expect(updatedTask?.id).toBe(T1);
    expect(updatedTask?.via).toBe('title');

    // A CREATE turn needs no existing row, so it must not pay a task listing.
    const createMsg = 'Create a task E2E-APPROVAL — Steypa.';
    const createIntent = classifyTurn(createMsg);
    expect(createIntent.writeKind).toBe('create');
    const createResolution = await preflightEntities(createMsg, createIntent, { projectId: P1 });
    expect(createResolution.some((e) => e.register === 'task')).toBe(false);
  });

  it('turns that preflight into a single delete grant', async () => {
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const { preflightEntities } = await import('../lib/atlasRuntime/entityPreflight');
    const { findExplicitWriteCandidates } = await import('../lib/atlasRuntime/writeBasis');
    const { resolveChatMutationAuthority } = await import('../lib/atlasRuntime/chatAuthority');
    const msg = 'Delete the task E2E-APPROVAL — Steypa.';
    const intent = classifyTurn(msg);
    const entities = await preflightEntities(msg, intent, { projectId: P1 });
    const grants = resolveChatMutationAuthority({
      userMessage: msg,
      writeBasisCandidates: findExplicitWriteCandidates(msg),
      establishedProjectContext: { projectId: P1 },
      entityResolution: entities,
    });
    const del = grants.find((g) => g.operation === 'delete' && g.family === 'task');
    expect(del?.exactTargetId).toBe(T1);
    expect(del?.cardinality).toBe('single');
  });

  it('an ambiguous task title yields NO delete grant', async () => {
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const { preflightEntities } = await import('../lib/atlasRuntime/entityPreflight');
    db.tasks.push({ id: 'task-dup', projectId: P1, title: 'E2E-APPROVAL — Steypa', status: 'todo' });
    const msg = 'Delete the task E2E-APPROVAL — Steypa.';
    const intent = classifyTurn(msg);
    const entities = await preflightEntities(msg, intent, { projectId: P1 });
    expect(entities.filter((e) => e.register === 'task')).toHaveLength(0);
  });
});
// ════════════════════════════════════════════════════════════════════════════
// Capability routing — a canonical register's own noun is not a document
// ════════════════════════════════════════════════════════════════════════════

describe('canonical register nouns route to canonical records, not to artifacts', () => {
  it('a readiness self-report mentioning "áætlun" stays a canonical write', async () => {
    const { routeCapability } = await import('../lib/atlasRuntime/capability');
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const msg = 'Skráðu viðbúnað Burðar 70% á áætlun fyrir Verkhönnun.';
    const decision = routeCapability(msg, classifyTurn(msg));
    expect(decision.target).toBe('create_canonical_records');
  });

  it('correcting an existing minutes record stays a canonical write', async () => {
    const { routeCapability } = await import('../lib/atlasRuntime/capability');
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const msg = 'Breyttu fundargerðinni Fundur um brunahólfun: staðsetning á að vera Fundarherbergi 2.';
    const decision = routeCapability(msg, classifyTurn(msg));
    expect(decision.target).toBe('update_canonical_records');
  });

  it('CREATING minutes still routes to the document workspace', async () => {
    const { routeCapability } = await import('../lib/atlasRuntime/capability');
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const msg = 'Búðu til fundargerð fyrir hönnunarfundinn í dag.';
    const decision = routeCapability(msg, classifyTurn(msg));
    expect(decision.target).toBe('create_artifact');
  });
});

describe('readiness and minutes reach the executor through a real chat grant', () => {
  const chatAuthorityFor = async (message: string, entities: any[] = []) => {
    const { resolveChatMutationAuthority } = await import('../lib/atlasRuntime/chatAuthority');
    const { findExplicitWriteCandidates } = await import('../lib/atlasRuntime/writeBasis');
    const { createChatMutationAuthority } = await import('../lib/atlasRuntime/mutationAuthority');
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: P1 },
      entityResolution: entities,
    });
    return createChatMutationAuthority({ projectBinding: P1, grants });
  };

  it('upsert_coordination_readiness executes under a readiness grant', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const authority = await chatAuthorityFor('Skráðu viðbúnað Burðar 70% á áætlun fyrir Verkhönnun.');
    const res = await toolExecutor.execute(
      { id: 'rq1', name: 'upsert_coordination_readiness', args: {
        disciplineLabel: 'Burður', milestoneId: GATE1, percent: 70, status: 'on_track', blockers: '',
      } } as any,
      { mutationAuthority: authority, projectId: P1 } as any
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(db.readiness.some((r) => r.percent === 70)).toBe(true);
  });

  it('update_meeting_minutes executes when the call addresses the row by the NAME the grant bound', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const authority = await chatAuthorityFor(
      'Breyttu fundargerðinni Fundur um brunahólfun: staðsetning á að vera Fundarherbergi 2.',
      [{ register: 'meeting', id: M3, label: 'Fundur um brunahólfun', reference: 'Fundur um brunahólfun', via: 'title', projectId: P1 }]
    );
    const res = await toolExecutor.execute(
      { id: 'mq1', name: 'update_meeting_minutes', args: { targetName: 'Fundur um brunahólfun', location: 'Fundarherbergi 2' } } as any,
      { mutationAuthority: authority, projectId: P1 } as any
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(db.minutes.find((m) => m.id === M3)!.data.location).toBe('Fundarherbergi 2');
  });

  it('refuses the same minutes call under a DIFFERENT row name', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const authority = await chatAuthorityFor(
      'Breyttu fundargerðinni Fundur um brunahólfun: staðsetning á að vera Fundarherbergi 2.',
      [{ register: 'meeting', id: M3, label: 'Fundur um brunahólfun', reference: 'Fundur um brunahólfun', via: 'title', projectId: P1 }]
    );
    const res = await toolExecutor.execute(
      { id: 'mq2', name: 'update_meeting_minutes', args: { targetName: 'Hönnunarfundur', location: 'X' } } as any,
      { mutationAuthority: authority, projectId: P1 } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(writeCalls('meetingMinutes:update')).toHaveLength(0);
  });
});
// ════════════════════════════════════════════════════════════════════════════
// The durable approval queue actually persists (the restart guarantee)
// ════════════════════════════════════════════════════════════════════════════

describe('a pending approval is persisted in the shape the Rust command accepts', () => {
  it('nests the request under `approval` and ships every field the command needs', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const store = fs.readFileSync(
      path.join(process.cwd(), 'src', 'renderer', 'store', 'useAutonomousAgentStore.ts'),
      'utf8'
    );
    // Rust: `agent_approval_save(approval: AgentApprovalInput)`. A flat payload
    // is rejected by Tauri on every call, silently — which is why the queue was
    // never durable before 3.79.30.
    expect(store).toContain("invoke('agent_approval_save', {\n      approval: {");
    for (const key of [
      'id:', 'goalId:', 'projectId:', 'projectName:', 'toolName:',
      'args:', 'reasoning:', 'requestedAt:', 'plan:',
    ]) {
      expect(store).toContain(key);
    }
    // The list side returns the camelCase shape the card consumes.
    const rust = fs.readFileSync(
      path.join(process.cwd(), 'src-tauri', 'src', 'commands', 'knowledge.rs'),
      'utf8'
    );
    for (const key of ['"goalId"', '"projectId"', '"projectName"', '"toolName"', '"requestedAt"']) {
      expect(rust).toContain(key);
    }
  });
});