/**
 * v3.79.23 checkpoint 2b-2 — the chat write-authority resolver (pure).
 *
 * These tests exercise `resolveChatMutationAuthority` through the REAL
 * candidate extractor (`findExplicitWriteCandidates`), so a rule that only
 * works because a hand-built fixture agreed with it would fail here. The
 * resolver turns the user's own words plus app-resolved rows into narrow,
 * per-operation grants — and returns NOTHING when it cannot be certain.
 */
import { describe, it, expect } from 'vitest';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { matchGrant } from '../lib/atlasRuntime/mutationAuthority';
import { gateWriteGrants, instructionWriteGate } from '../lib/atlasRuntime/instructionWriteGate';
import type { ExplicitWriteBasisCandidate } from '../lib/atlasRuntime/writeBasis';
import type { ResolvedEntity } from '../lib/atlasRuntime/entityPreflight';

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const P2 = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';

const entity = (over: Partial<ResolvedEntity> = {}): ResolvedEntity => ({
  reference: 'RFI-002',
  register: 'rfi',
  id: 'rfi-row-1',
  label: 'Foundation detail clarification',
  status: 'submitted',
  via: 'reference',
  projectId: P1,
  ...over,
});

const resolve = (message: string, entities: ResolvedEntity[] = [], projectId = P1) =>
  resolveChatMutationAuthority({
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId },
    entityResolution: entities,
    turnIdentity: 'turn_test',
  });

const handBuilt = (over: Partial<ExplicitWriteBasisCandidate> = {}): ExplicitWriteBasisCandidate => ({
  kind: 'explicit_candidate',
  provenance: {
    source: 'current_user_message',
    clause: 'change RFI-002',
    instruction: 'change RFI-002',
    start: 0,
    end: 14,
  },
  actionFamily: 'update',
  register: 'rfi',
  reference: 'RFI-002',
  ...over,
});

describe('creates — an explicit request, no existing target required', () => {
  it('authorises one reminder creation (M1)', () => {
    const grants = resolve('Remind me to check the M1 runtime on Friday.');
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      operation: 'create',
      family: 'schedule_reminder',
      register: 'reminder',
      cardinality: 'single',
    });
    // The grant actually matches the chat tool, and only that tool.
    expect(
      matchGrant(grants, 'schedule_reminder', { title: 'Check the runtime', fireDate: '2026-10-31' }, P1)
    ).toEqual({ ok: true });
    expect(matchGrant(grants, 'create_task', { title: 'Check the runtime' }, P1).ok).toBe(false);
  });

  it('authorises one reminder creation in Icelandic too (M1)', () => {
    const grants = resolve('Minntu mig á að ítreka þetta á föstudaginn.');
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'create', family: 'schedule_reminder', register: 'reminder' });
  });

  it('does not authorise a reminder from a question', () => {
    expect(resolve('Hvenær á ég að minna þig á þetta?')).toHaveLength(0);
  });

  it('authorises one RFI create (Icelandic)', () => {
    const grants = resolve('Skráðu nýtt RFI.');
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'create', family: 'rfi', register: 'rfi', cardinality: 'single' });
    expect(grants[0].exactTargetId).toBeUndefined();
  });

  it('authorises one task create (English)', () => {
    const grants = resolve('Create a task for the drainage review.');
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'create', family: 'task', register: 'task' });
  });

  it('authorises one note create', () => {
    const grants = resolve('Add a note.');
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'create', family: 'note', register: 'note' });
  });

  it('authorises one work-product create', () => {
    const grants = resolve('Búðu til framkvæmdaáætlun.');
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'create', family: 'artifact', register: 'artifact' });
  });

  it('carries the originating clause verbatim, and never a model target', () => {
    const grants = resolve('Skráðu nýtt RFI um steypu.');
    expect(grants[0].clauseProvenance.instruction).toContain('RFI');
    expect(grants[0].exactTargetId).toBeUndefined();
  });
});

describe('updates/deletes — bind exactly ONE app-resolved existing row', () => {
  it('binds the resolved RFI id, and constrains "close" to status closed', () => {
    const grants = resolve('Lokaðu RFI-002.', [entity()]);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'update', family: 'rfi', exactTargetId: 'rfi-row-1' });
    expect(grants[0].allowedValues?.get('status')).toEqual(['closed']);
    // The permitted FIELD set is bound too, so the gate can refuse a sibling.
    expect(grants[0].allowedFields).toEqual(['status']);
  });

  it('an underspecified update yields NO executable grant (PART E)', () => {
    // "Uppfærðu RFI-002." resolves the row but names no concrete change. A
    // grant here would be an unrestricted update on a row the user merely
    // named, so the resolver refuses rather than widening.
    expect(resolve('Uppfærðu RFI-002.', [entity()])).toEqual([]);
  });

  it('binds a row the user named by its full title', () => {
    const subject = 'Ítrekun: Breytingar á samningi - JAR og BUR';
    const grants = resolve(`Lokaðu RFI — ${subject}`, [
      entity({ reference: subject, label: subject, via: 'title' }),
    ]);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'update', family: 'rfi', exactTargetId: 'rfi-row-1' });
  });

  it('authorises an explicit delete of the resolved row (English)', () => {
    const grants = resolve('Delete RFI-002.', [entity()]);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'delete', family: 'rfi', exactTargetId: 'rfi-row-1' });
    expect(grants[0].allowedValues).toBeUndefined();
  });

  it('binds "done" for a task close', () => {
    const grants = resolve('Lokaðu verkþættinum Steypuvinna.', [
      entity({ register: 'task', reference: 'Steypuvinna', label: 'Steypuvinna', id: 'task-1', via: 'title' }),
    ]);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'update', family: 'task', exactTargetId: 'task-1' });
    expect(grants[0].allowedValues?.get('status')).toEqual(['done']);
  });
});

describe('compound requests — one grant per clause, never a union', () => {
  it('resolves both an update and a create, independently', () => {
    const grants = resolve('Lokaðu RFI-002 og búðu til verkþátt.', [entity()]);
    expect(grants).toHaveLength(2);
    const kinds = grants.map((g) => `${g.operation}:${g.family}`).sort();
    expect(kinds).toEqual(['create:task', 'update:rfi']);
    const update = grants.find((g) => g.operation === 'update')!;
    expect(update.exactTargetId).toBe('rfi-row-1');
    const create = grants.find((g) => g.operation === 'create')!;
    expect(create.exactTargetId).toBeUndefined();
  });

  it('resolves an English compound the same way', () => {
    const grants = resolve('Close RFI-002 and create a task.', [entity()]);
    const kinds = grants.map((g) => `${g.operation}:${g.family}`).sort();
    expect(kinds).toEqual(['create:task', 'update:rfi']);
  });

  it('does not widen one clause because another resolved', () => {
    // The create clause must NOT gain the RFI target, and vice versa.
    const grants = resolve('Lokaðu RFI-002 og búðu til verkþátt.', [entity()]);
    for (const g of grants) {
      if (g.family === 'task') expect(g.exactTargetId).toBeUndefined();
      if (g.family === 'rfi') expect(g.operation).toBe('update');
    }
  });
});

describe('no grant when the request is not an explicit, resolvable write', () => {
  it('a read question yields nothing', () => {
    expect(resolve('Sýndu mér RFI-002.')).toEqual([]);
    expect(resolve('Hvað er staðan á RFI-002?')).toEqual([]);
  });

  it('an Icelandic homograph read yields nothing', () => {
    expect(resolve('Hvað stendur í skránni?')).toEqual([]);
  });

  it('a quoted command is content, not a command', () => {
    expect(resolve('Add the sentence: "Create an RFI."')).toEqual([]);
  });

  it('a state-report candidate is not an explicit write', () => {
    expect(findExplicitWriteCandidates('RFI-004 er enn í vinnslu.')).toEqual([]);
    expect(resolve('RFI-004 er enn í vinnslu.', [entity({ reference: 'RFI-004' })])).toEqual([]);
    expect(resolve('AF-102 samþykkt.', [])).toEqual([]);
  });

  it('an unknown action family is not authorization', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: 'change RFI-002',
      writeBasisCandidates: [handBuilt({ actionFamily: 'unknown' })],
      establishedProjectContext: { projectId: P1 },
      entityResolution: [entity()],
    });
    expect(grants).toEqual([]);
  });

  it('an unresolved target yields no grant', () => {
    expect(resolve('Uppfærðu RFI-002.', [])).toEqual([]);
  });

  it('an ambiguous target yields no grant', () => {
    expect(resolve('Lokaðu RFI-002.', [entity(), entity({ id: 'rfi-row-2' })])).toEqual([]);
  });

  it('a row in another project yields no grant', () => {
    expect(resolve('Lokaðu RFI-002.', [entity({ projectId: P2 })])).toEqual([]);
  });

  it('a resolved row of the wrong register yields no grant', () => {
    expect(resolve('Lokaðu RFI-002.', [entity({ register: 'task' })])).toEqual([]);
  });

  it('an unsupported register yields no grant', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: 'Update the tender package',
      writeBasisCandidates: [handBuilt({ register: 'procurement', reference: undefined })],
      establishedProjectContext: { projectId: P1 },
      entityResolution: [],
    });
    expect(grants).toEqual([]);
  });

  it('an artifact edit with no resolved document yields no grant', () => {
    expect(resolve('Breyttu kaflanum í skjalinu.')).toEqual([]);
  });

  it('a create in a register the language did not settle yields no grant', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: 'Bættu við einhverju',
      writeBasisCandidates: [handBuilt({ actionFamily: 'create', register: undefined })],
      establishedProjectContext: { projectId: P1 },
      entityResolution: [],
    });
    expect(grants).toEqual([]);
  });
});

// ── M2-A — the Outlook → Dagatal sync is authorised by the request ──────────
//
// `sync_calendar` is a group key of its own, so a calendar `event` grant can
// never match it. Before M2-A the chat route refused the tool outright, which
// meant the deterministic sync (and its preview) was unreachable while the
// lifecycle gate's optional route project was the only thing "deciding" where a
// multi-project write went.

describe('calendar sync — one narrow grant, only for a MISSING-meetings request', () => {
  it('authorises sync_calendar when the user asks to fill in missing calendar entries', () => {
    const grants = resolve('Bættu fundunum sem vantar í Dagatal fyrir Menningarhús.');
    const sync = grants.filter((g) => g.family === 'sync_calendar');
    expect(sync).toHaveLength(1);
    expect(sync[0]).toMatchObject({ operation: 'create', register: 'calendar', cardinality: 'single' });
  });

  it('accepts the English and the explicit-Outlook form', () => {
    for (const message of [
      'Add the missing meetings to my calendar.',
      'Bættu þeim fundum sem vantar í Dagatal úr Outlook.',
    ]) {
      const grants = resolve(message);
      expect(grants.some((g) => g.family === 'sync_calendar'), message).toBe(true);
    }
  });

  it('does NOT widen an ordinary calendar create into an Outlook sync', () => {
    const grants = resolve('Búðu til fund í Dagatal á morgun.');
    expect(grants.some((g) => g.family === 'sync_calendar')).toBe(false);
    expect(grants.some((g) => g.family === 'event')).toBe(true);
  });

  it('a read question authorises nothing at all', () => {
    expect(resolve('Hvaða fundi vantar í Dagatal?')).toEqual([]);
  });

  it('the grant can only be matched by sync_calendar, and only for the bound project', () => {
    const grants = resolve('Bættu fundunum sem vantar í Dagatal fyrir Menningarhús.');
    expect(matchGrant(grants, 'sync_calendar', { range: 'today', preview: false, projectId: P1 }, P1).ok).toBe(true);
    expect(matchGrant(grants, 'sync_calendar', { range: 'today', preview: false, projectId: P2 }, P1).ok).toBe(false);
    expect(matchGrant(grants, 'create_task', { title: 'x', projectId: P1 }, P1).ok).toBe(false);
  });
});

// ── M2-A D1 — exact user-instruction authority ───────────────────────────────
//
// The sync grant is derived from the user's OWN actionable instruction, not the
// raw clause (which may contain a quoted command) and not merely from the
// presence of the word "missing". A delete, an update, a question, a read-only
// request and a quoted sync inside another request authorise NOTHING here.

describe('calendar sync — D1 exact instruction authority', () => {
  const families = (message: string) => resolve(message).map((g) => g.family);

  it('a delete request never authorises a calendar create/sync', () => {
    for (const message of ['Eyða fundi sem vantar í Dagatal.', 'Delete the meeting missing from the calendar.']) {
      expect(families(message), message).not.toContain('sync_calendar');
    }
  });

  it('an update request never authorises a calendar create/sync', () => {
    for (const message of [
      'Uppfærðu fundinn sem vantar í Dagatal.',
      'Update the meeting that is missing from the calendar.',
    ]) {
      expect(families(message), message).not.toContain('sync_calendar');
    }
  });

  it('a quoted sync instruction inside a task request does not authorise a calendar sync', () => {
    const isGrants = resolve('Bættu við verkþætti („Bættu fundunum sem vantar í Dagatal“).');
    expect(isGrants.map((g) => g.family)).toEqual(['task']);
    expect(isGrants.some((g) => g.family === 'sync_calendar')).toBe(false);

    const enGrants = resolve('Add a task ("Add the missing meetings to my calendar").');
    expect(enGrants.map((g) => g.family)).toEqual(['task']);
    expect(enGrants.some((g) => g.family === 'sync_calendar')).toBe(false);
  });

  it('a question or read-only request authorises nothing', () => {
    for (const message of [
      'Hvað vantar í Dagatal?',
      'Hvaða fundi vantar í Dagatal?',
      'What is missing from the calendar?',
      'Which meetings are missing from the calendar?',
    ]) {
      expect(resolve(message), message).toEqual([]);
    }
  });

  it('a genuine add/sync request authorises exactly one sync grant, and no unrelated write', () => {
    for (const message of [
      'Bættu fundunum sem vantar í Dagatal fyrir Menningarhús.',
      'Add the meetings that are missing from the calendar for project X.',
    ]) {
      const grants = resolve(message);
      expect(grants.filter((g) => g.family === 'sync_calendar'), message).toHaveLength(1);
      expect(matchGrant(grants, 'create_event', { title: 'x', projectId: P1 }, P1).ok, message).toBe(false);
      expect(matchGrant(grants, 'create_task', { title: 'x', projectId: P1 }, P1).ok, message).toBe(false);
      expect(matchGrant(grants, 'sync_calendar', { preview: false, projectId: P1 }, P1).ok).toBe(true);
    }
  });

  it('a genuinely mixed request keeps ONLY the operations it explicitly asks for', () => {
    // "Add the missing meetings … and add a task" = two independent clauses.
    const grants = resolve(
      'Bættu fundunum sem vantar í Dagatal fyrir Menningarhús og búðu til verkþátt sem heitir Steypa.',
    );
    expect(grants.filter((g) => g.family === 'sync_calendar')).toHaveLength(1);
    expect(grants.filter((g) => g.family === 'task' && g.operation === 'create')).toHaveLength(1);
    expect(grants.filter((g) => g.family === 'event')).toHaveLength(0);
  });
});

// ── M2-A D1 — the calendar must be the requested OBJECT ─────────────────────
//
// The reproduced defect (independent acceptance): the real resolver granted BOTH
// task creation and `sync_calendar` for
//
//   "Bættu við verkþætti fyrir fundina sem vantar í Dagatal."
//   "Add a task for the meetings missing from the calendar."
//
// because the detector required a calendar noun, a missing marker and an
// add/sync verb — all three of which those sentences carry — but never asked
// whether the calendar was the OBJECT of the requested operation. These tests
// exercise the REAL extractor, the REAL resolver and the REAL grant matcher, and
// assert EXACT grant sets.

describe('calendar sync — D1 principal-object authority', () => {
  const reviewedScope = { projectId: P1, outlookEntryIds: ['E-1'] };
  const syncCall = { range: 'today', preview: false, projectId: P1, _reviewedSyncScope: reviewedScope };
  const taskCall = { title: 'x', projectId: P1 };
  const families = (message: string) => resolve(message).map((g) => g.family);

  it('A. a task instruction that mentions meetings/calendar as CONTEXT grants only the task', () => {
    const message = 'Bættu við verkþætti fyrir fundina sem vantar í Dagatal.';
    // Non-vacuity: every signal the OLD detector required is present, so this
    // refusal is the principal-object rule, not a phrase that never matched.
    expect(message).toMatch(/dagatal/i);
    expect(message).toMatch(/vantar/i);
    expect(message).toMatch(/bættu/i);

    const grants = resolve(message);
    expect(families(message)).toEqual(['task']);
    expect(matchGrant(grants, 'create_task', taskCall, P1).ok).toBe(true);
    // A wrongly proposed sync is refused even with a valid project AND the
    // reviewed scope the real handler would accept.
    expect(matchGrant(grants, 'sync_calendar', syncCall, P1).ok).toBe(false);
  });

  it('B. the English equivalent grants only the task', () => {
    const message = 'Add a task for the meetings missing from the calendar.';
    expect(message).toMatch(/calendar/i);
    expect(message).toMatch(/missing/i);
    expect(message).toMatch(/add/i);

    const grants = resolve(message);
    expect(families(message)).toEqual(['task']);
    expect(matchGrant(grants, 'create_task', taskCall, P1).ok).toBe(true);
    expect(matchGrant(grants, 'sync_calendar', syncCall, P1).ok).toBe(false);
  });

  it('C. a sync whose project is a DESTINATION grants only sync_calendar', () => {
    const message = 'Bættu fundunum sem vantar í Dagatal fyrir verkefni X.';
    const grants = resolve(message);
    expect(families(message)).toEqual(['sync_calendar']);
    expect(matchGrant(grants, 'sync_calendar', syncCall, P1).ok).toBe(true);
    expect(matchGrant(grants, 'create_task', taskCall, P1).ok).toBe(false);
    expect(matchGrant(grants, 'create_event', taskCall, P1).ok).toBe(false);
  });

  it('D. an explicit English sync grants only sync_calendar', () => {
    const message = 'Sync the missing Outlook meetings into the calendar for project X.';
    const grants = resolve(message);
    expect(families(message)).toEqual(['sync_calendar']);
    expect(matchGrant(grants, 'sync_calendar', syncCall, P1).ok).toBe(true);
    expect(matchGrant(grants, 'create_task', taskCall, P1).ok).toBe(false);
    expect(matchGrant(grants, 'create_event', taskCall, P1).ok).toBe(false);
  });

  it('E. two independent commands each keep their own grant', () => {
    // A project creation IS an established command: the owner's new-project
    // workflow starts with "stofnaðu verkefni", and the resolver now issues a
    // single-use `project` create grant for it (the project noun is the OBJECT
    // of the create verb, not a destination). The sync keeps its own grant, so
    // neither clause suppresses the other.
    expect(families('Stofnaðu verkefni og samstilltu fundina í Dagatal fyrir verkefni X.')).toEqual([
      'project',
      'sync_calendar',
    ]);

    const grants = resolve('Stofnaðu verkþátt og samstilltu fundina í Dagatal fyrir verkefni X.');
    expect(grants.map((g) => g.family)).toEqual(['task', 'sync_calendar']);
    expect(matchGrant(grants, 'create_task', taskCall, P1).ok).toBe(true);
    expect(matchGrant(grants, 'sync_calendar', syncCall, P1).ok).toBe(true);
  });

  it('F. one ambiguous calendar instruction never grants BOTH create_event and sync_calendar', () => {
    const grants = resolve('Bættu við fundi í Dagatal sem vantar.');
    expect(grants.map((g) => g.family)).toEqual(['sync_calendar']);
    expect(grants.some((g) => g.family === 'event')).toBe(false);
    expect(matchGrant(grants, 'sync_calendar', syncCall, P1).ok).toBe(true);
    expect(matchGrant(grants, 'create_event', taskCall, P1).ok).toBe(false);
  });

  it('a non-calendar write instruction that mentions the calendar as context never grants sync', () => {
    for (const message of [
      'Add a note about the meetings missing from the calendar.',
      'Skráðu áhættu vegna funda sem vantar í Dagatal.',
      'Búðu til verkefni fyrir fundina sem vantar í Dagatal.',
    ]) {
      expect(resolve(message).some((g) => g.family === 'sync_calendar'), message).toBe(false);
    }
  });

  it('G. a quoted or pasted sync instruction never mints a sync grant', () => {
    // Quoted content is already excluded by the extractor's provenance…
    expect(resolve('Bættu við verkþætti („Bættu fundunum sem vantar í Dagatal“).')).toEqual([
      expect.objectContaining({ family: 'task' }),
    ]);
    // …and pasted content is excluded by the instruction/content boundary the
    // chat route applies to the resolver's output.
    const message = 'Bættu fundunum sem vantar í Dagatal fyrir verkefni X.';
    const grants = resolve(message);
    expect(grants.some((g) => g.family === 'sync_calendar')).toBe(true);
    const pastedOnly = gateWriteGrants(
      grants,
      instructionWriteGate({
        instruction: '',
        reliable: false,
        writesAllowed: false,
        reason: 'pasted content only',
      })
    );
    expect(pastedOnly).toEqual([]);
  });
});
