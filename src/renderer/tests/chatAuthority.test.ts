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
