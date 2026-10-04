/**
 * ATLAS RUNTIME STAGE 6 — PHASE 3: THE ASSERTION REPOSITORY.
 *
 * Two halves:
 *   1. PURE logic — the deterministic dedupe key and the promotion axes.
 *   2. ORCHESTRATION — the real `promoteAssertion` / `createManualAssertion` /
 *      `listAssertions` / `retractAssertion` driven through a mock that MIRRORS
 *      the Rust command (`assertion_create` applies the manual fail-closed
 *      defaults, enforces scope/provenance/lineage and is idempotent by
 *      `dedupe_key`). The DB behaviours themselves are proven against a real
 *      SQLite in `src-tauri/src/commands/assertions.rs`; this proves the
 *      renderer half — resolution, payload shape and refusal paths.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  assertionDedupeKey,
  assertionContentIdentity,
  normalizeAssertionContent,
  GLOBAL_DEDUPE_SENTINEL,
  MANUAL_DEDUPE_SENTINEL,
  NONE_DEDUPE_SENTINEL,
} from '../lib/assertions/dedupe';
import { MANUAL_ASSERTION_DEFAULTS } from '../lib/assertions/vocabulary';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

/** The mock store + commands, hoisted so the `vi.mock` factory can see them. */
const h = vi.hoisted(() => {
  const SOURCE_CLASSES = [
    'application_state', 'project_evidence', 'reference_material', 'work_product',
    'conversation', 'model_narrative', 'unknown',
  ];
  const EVIDENCE_BASES = [
    'canonical_application_state', 'direct_visual_record', 'direct_site_observation',
    'design_intent', 'regulatory_requirement', 'technical_reference',
    'reported_information', 'user_confirmation', 'authored_work_product',
    'model_interpretation', 'historical_precedent', 'unknown',
  ];
  const EPISTEMIC = ['confirmed', 'observed', 'inferred', 'tentative', 'unknown'];
  const CURRENTNESS = ['current', 'superseded', 'unknown'];
  const MANUAL = {
    sourceClass: 'unknown',
    evidenceBasis: 'reported_information',
    epistemic: 'unknown',
    currentness: 'unknown',
  };
  const rows = new Map<string, any>();
  const conversations = new Map<string, any>();
  const communications = new Map<string, any>();
  let seq = 0;

  const member = (list: string[], value: unknown): string =>
    typeof value === 'string' && list.includes(value) ? value : 'unknown';

  function assertionCreate(data: Record<string, any>): any {
    const scope = String(data.scope ?? 'project');
    const projectId = scope === 'global' ? null : (data.projectId ?? null);
    if (scope === 'project' && !projectId) throw new Error('a project assertion requires a projectId');
    if (scope === 'global' && data.projectId) throw new Error('a global assertion must not carry a projectId');
    const origin = String(data.origin ?? '');
    if (origin !== 'user_manual' && origin !== 'user_promoted') throw new Error('invalid origin');

    const existing = [...rows.values()].find((r) => r.dedupeKey === data.dedupeKey);
    if (existing) return { ...existing };

    const axes =
      origin === 'user_manual'
        ? MANUAL
        : {
            sourceClass: member(SOURCE_CLASSES, data.sourceClass),
            evidenceBasis: member(EVIDENCE_BASES, data.evidenceBasis),
            epistemic: member(EPISTEMIC, data.epistemic),
            currentness: member(CURRENTNESS, data.currentness),
          };

    if (origin === 'user_promoted' && (!data.originSourceType || !data.originSourceId || !data.originExcerpt)) {
      throw new Error('a promoted assertion requires provenance');
    }

    const replacesId = data.replacesId ?? null;
    if (replacesId) {
      const prior = rows.get(replacesId);
      if (!prior) throw new Error('the assertion to replace does not exist');
      if (prior.scope !== scope) throw new Error('incompatible scope');
      if (scope === 'project' && prior.projectId !== projectId) throw new Error('different project');
      const seen = new Set<string>();
      let cursor: string | null = prior.id;
      while (cursor) {
        if (seen.has(cursor)) throw new Error('cycle');
        seen.add(cursor);
        cursor = rows.get(cursor)?.replacesId ?? null;
      }
    }

    const now = Date.now();
    seq += 1;
    const row = {
      id: `asm-${seq}`,
      scope,
      projectId,
      content: String(data.content ?? ''),
      origin,
      ...axes,
      status: String(data.status ?? 'active'),
      replacesId,
      dedupeKey: String(data.dedupeKey ?? ''),
      originSourceType: data.originSourceType ?? null,
      originSourceId: data.originSourceId ?? null,
      originSourceRevision: data.originSourceRevision ?? null,
      originExcerpt: data.originExcerpt ?? null,
      promotedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    rows.set(row.id, row);
    if (replacesId) rows.get(replacesId)!.currentness = 'superseded';
    return { ...row };
  }

  const invoke = vi.fn(async (command: string, args: any): Promise<unknown> => {
    switch (command) {
      case 'assertion_create':
        return assertionCreate(args?.data ?? {});
      case 'assertion_get':
        return rows.get(args?.id) ? { ...rows.get(args.id) } : null;
      case 'assertion_get_by_dedupe':
        return [...rows.values()].find((r) => r.dedupeKey === args?.dedupeKey) ?? null;
      case 'assertion_retract': {
        const row = rows.get(args?.id);
        if (!row) throw new Error('no assertion with that id');
        row.status = 'retracted';
        row.currentness = 'unknown';
        row.updatedAt = Date.now();
        return { ...row };
      }
      case 'assertion_list': {
        let list = [...rows.values()];
        if (args?.scope === 'global') list = list.filter((r) => r.scope === 'global');
        else if (args?.projectId) {
          list = list.filter(
            (r) => r.projectId === args.projectId || (args.includeGlobal === true && r.scope === 'global'),
          );
        } else list = [];
        if (args?.includeRetracted !== true) list = list.filter((r) => r.status === 'active');
        if (args?.includeSuperseded !== true) list = list.filter((r) => r.currentness !== 'superseded');
        return list.sort((a, b) => b.promotedAt - a.promotedAt);
      }
      case 'ai:getConversation':
        return conversations.get(args);
      case 'communication_get':
        return communications.get(args?.id) ?? null;
      default:
        return null;
    }
  });

  return { rows, conversations, communications, invoke, reset: () => { rows.clear(); seq = 0; } };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => h.invoke(command, args),
    listen: async () => () => {},
  },
}));

import {
  createManualAssertion,
  promoteAssertion,
  resolvePromotionSource,
  listAssertions,
  retractAssertion,
} from '../lib/assertions/repository';

const store = h.rows;
const conversations = h.conversations;
const communications = h.communications;

beforeEach(() => {
  h.invoke.mockClear();
  h.reset();
  conversations.clear();
  communications.clear();
  conversations.set('conv-1', {
    projectId: PROJECT_A,
    messages: [
      { messageId: 'm0', role: 'user', content: 'All four V02 openings are new.' },
      { messageId: 'm1', role: 'assistant', content: 'Understood.' },
      { messageId: 'm2', role: 'user', content: 'Ég ætla að skoða þetta á morgun.' },
    ],
  });
  communications.set('comm-1', {
    id: 'comm-1',
    projectId: PROJECT_A,
    subject: 'Burðarveggur',
    analysis: { summary: 'Staðfest að burðarveggur sé óbreyttur.' },
    bodyText: 'Sjá viðhengi.',
  });
  communications.set('comm-summary-only', {
    id: 'comm-summary-only',
    projectId: PROJECT_A,
    subject: 'Loftræsing',
    analysis: { summary: 'Ráðgjafi telur að rásin þurfi að stækka.' },
    bodyText: '',
  });
  // M2 — a raw body carrying a hedge the canonical `containsHedging` knows
  // ("gæti"), so the promoted axes must be tentative, never observed.
  communications.set('comm-hedged', {
    id: 'comm-hedged',
    projectId: PROJECT_A,
    subject: 'Rás',
    analysis: { summary: '' },
    bodyText: 'Ráðgjafi telur að rásin gæti þurft að stækka.',
  });
  // M3 — a subject with no body and no model summary: the subject alone is not
  // evidence, so promotion must fail closed rather than manufacture a source.
  communications.set('comm-subject-only', {
    id: 'comm-subject-only',
    projectId: PROJECT_A,
    subject: 'Aðeins viðfangsefni',
    analysis: {},
    bodyText: '',
  });
});

describe('Stage 6 — the dedupe key is deterministic and identity-oriented (§17)', () => {
  it('normalises NFC, case and whitespace, never semantics', () => {
    expect(normalizeAssertionContent('  All   FOUR\nV02  ')).toBe('all four v02');
    expect(assertionContentIdentity('A  b')).toBe(assertionContentIdentity('a b'));
  });

  it('is stable under absent fields via sentinels', () => {
    const key = assertionDedupeKey({ scope: 'global', origin: 'user_manual', content: 'X' });
    expect(key).toContain(GLOBAL_DEDUPE_SENTINEL);
    expect(key).toContain(MANUAL_DEDUPE_SENTINEL);
    expect(key).toContain(NONE_DEDUPE_SENTINEL);
  });

  it('F3: the demonstrated FNV-1a collision pair has DIFFERENT identities', () => {
    // These two strings collided under the old 32-bit FNV-1a content hash, so
    // the second promotion could be reported as "already remembered" when it had
    // never been stored. Exact identity must not rely on a short hash.
    const base = {
      scope: 'project' as const,
      projectId: PROJECT_A,
      origin: 'user_manual' as const,
    };
    const first = assertionDedupeKey({ ...base, content: 'vziaicty' });
    const second = assertionDedupeKey({ ...base, content: 'ikzbtlfa' });
    expect(first).not.toBe(second);
    expect(assertionContentIdentity('vziaicty')).not.toBe(assertionContentIdentity('ikzbtlfa'));
  });

  it('F3: still idempotent for the exact same normalized content', () => {
    const base = {
      scope: 'project' as const,
      projectId: PROJECT_A,
      origin: 'user_promoted' as const,
      originSourceType: 'conversation',
      originSourceId: 'conv-1',
    };
    expect(assertionDedupeKey({ ...base, content: '  Claim  ' })).toBe(
      assertionDedupeKey({ ...base, content: 'claim' }),
    );
  });

  it('gives the same content from the same source the same key, and a different key otherwise', () => {
    const base = {
      scope: 'project' as const,
      projectId: PROJECT_A,
      origin: 'user_promoted' as const,
      originSourceType: 'conversation',
      originSourceId: 'conv-1',
    };
    expect(assertionDedupeKey({ ...base, content: 'Claim' })).toBe(
      assertionDedupeKey({ ...base, content: '  claim  ' }),
    );
    expect(assertionDedupeKey({ ...base, content: 'Claim' })).not.toBe(
      assertionDedupeKey({ ...base, content: 'Other' }),
    );
    expect(assertionDedupeKey({ ...base, content: 'Claim' })).not.toBe(
      assertionDedupeKey({ ...base, projectId: PROJECT_B, content: 'Claim' }),
    );
  });
});

describe('Stage 6 — manual entry fails closed (§11.2)', () => {
  it('defaults are exactly unknown / reported_information / unknown / unknown (14)', () => {
    expect(MANUAL_ASSERTION_DEFAULTS).toEqual({
      sourceClass: 'unknown',
      evidenceBasis: 'reported_information',
      epistemic: 'unknown',
      currentness: 'unknown',
    });
  });

  it('a manual assertion stores the defaults and never model-supplied axes', async () => {
    const result = await createManualAssertion({
      content: 'Gunnar believes 150mm slabs',
      scope: 'project',
      projectId: PROJECT_A,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assertion.sourceClass).toBe('unknown');
    expect(result.assertion.evidenceBasis).toBe('reported_information');
    expect(result.assertion.epistemic).toBe('unknown');
    expect(result.assertion.currentness).toBe('unknown');
    const payload = h.invoke.mock.calls.find(([c]) => c === 'assertion_create')?.[1] as any;
    expect(payload.data.sourceClass).toBeUndefined();
    expect(payload.data.evidenceBasis).toBeUndefined();
    expect(payload.data.epistemic).toBeUndefined();
    expect(payload.data.currentness).toBeUndefined();
  });
});

describe('Stage 6 — promotion source resolution (§15/§16)', () => {
  it('resolves a confirmed conversation turn as conversation/user_confirmation/confirmed', async () => {
    const source = await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'm0' });
    expect(source?.sourceClass).toBe('conversation');
    expect(source?.evidenceBasis).toBe('user_confirmation');
    expect(source?.epistemic).toBe('confirmed');
    expect(source?.currentness).toBe('unknown');
    expect(source?.content).toBe('All four V02 openings are new');
    expect(source?.provenance.sourceId).toBe('conv-1');
    expect(source?.provenance.revision).toBe('m0');
  });

  it('does not upgrade a plain user statement to confirmed', async () => {
    const source = await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'm2' });
    expect(source?.sourceClass).toBe('conversation');
    expect(source?.evidenceBasis).toBe('reported_information');
    expect(source?.epistemic).toBe('unknown');
  });

  it('refuses an assistant message, a missing message id, an unknown type and a missing row', async () => {
    // Assistant message id — resolution requires role = user.
    expect(
      await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'm1' }),
    ).toBeNull();
    // A message id that is not in the conversation (removed or never existed).
    expect(
      await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'm9' }),
    ).toBeNull();
    // No message id at all — never an index fallback.
    expect(await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1' })).toBeNull();
    expect(await resolvePromotionSource({ sourceType: 'open_loop', sourceId: 'loop-1' })).toBeNull();
    expect(await resolvePromotionSource({ sourceType: 'communication', sourceId: 'ghost' })).toBeNull();
  });

  it('B2: refuses when a supplied anchor does not match the resolved message', async () => {
    expect(
      await resolvePromotionSource({
        sourceType: 'conversation',
        sourceId: 'conv-1',
        messageId: 'm0',
        anchor: 'this text is not in the message',
      }),
    ).toBeNull();
    // A matching anchor (normalised) resolves.
    const ok = await resolvePromotionSource({
      sourceType: 'conversation',
      sourceId: 'conv-1',
      messageId: 'm0',
      anchor: 'all FOUR v02 OPENINGS',
    });
    expect(ok?.content).toBe('All four V02 openings are new');
  });

  it('F2: the raw communication body beats the stored model summary', async () => {
    const source = await resolvePromotionSource({ sourceType: 'communication', sourceId: 'comm-1' });
    expect(source?.sourceClass).toBe('project_evidence');
    expect(source?.epistemic).toBe('observed');
    expect(source?.content).toContain('Sjá viðhengi.');
    expect(source?.content).not.toContain('Staðfest');
    expect(source?.provenance.excerpt).toBe('Sjá viðhengi.');
  });

  it('F2: a model-summary-only communication is labelled model interpretation, never project evidence', async () => {
    const source = await resolvePromotionSource({ sourceType: 'communication', sourceId: 'comm-summary-only' });
    expect(source?.sourceClass).toBe('model_narrative');
    expect(source?.evidenceBasis).toBe('model_interpretation');
    expect(source?.epistemic).toBe('inferred');
    expect(source?.currentness).toBe('unknown');
    expect(source?.content).toContain('Ráðgjafi telur');
  });

  it('M2: a hedged raw body promotes as tentative project evidence', async () => {
    // The hedge is recognised by the EXISTING `containsHedging` classifier
    // ("gæti"); the resolver must not upgrade a guarded report to observed.
    const source = await resolvePromotionSource({ sourceType: 'communication', sourceId: 'comm-hedged' });
    expect(source?.sourceClass).toBe('project_evidence');
    expect(source?.evidenceBasis).toBe('reported_information');
    expect(source?.epistemic).toBe('tentative');
    expect(source?.currentness).toBe('unknown');
    expect(source?.content).toContain('gæti');

    // The same axes survive the real promotion write.
    const promoted = await promoteAssertion({
      sourceType: 'communication',
      sourceId: 'comm-hedged',
      scope: 'project',
      projectId: PROJECT_A,
    });
    expect(promoted.ok).toBe(true);
    if (!promoted.ok) return;
    expect(promoted.assertion.sourceClass).toBe('project_evidence');
    expect(promoted.assertion.evidenceBasis).toBe('reported_information');
    expect(promoted.assertion.epistemic).toBe('tentative');
    expect(promoted.assertion.currentness).toBe('unknown');
  });

  it('M3: a subject-only communication (no body, no summary) refuses as source_unresolved', async () => {
    // A subject is a label, not the message's evidence; with no body and no
    // model summary there is nothing to remember from.
    const source = await resolvePromotionSource({ sourceType: 'communication', sourceId: 'comm-subject-only' });
    expect(source).toBeNull();

    const result = await promoteAssertion({
      sourceType: 'communication',
      sourceId: 'comm-subject-only',
      scope: 'project',
      projectId: PROJECT_A,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('source_unresolved');
    expect(store.size).toBe(0);
  });
});

describe('Stage 6 — promotion preserves, never upgrades (§8.2)', () => {
  it('copies the source axes exactly (15)', async () => {
    const result = await promoteAssertion({
      sourceType: 'conversation',
      sourceId: 'conv-1',
      messageId: 'm0',
      scope: 'project',
      projectId: PROJECT_A,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assertion.sourceClass).toBe('conversation');
    expect(result.assertion.evidenceBasis).toBe('user_confirmation');
    expect(result.assertion.epistemic).toBe('confirmed');
    expect(result.assertion.currentness).toBe('unknown');
    expect(result.assertion.origin).toBe('user_promoted');
    expect(result.assertion.originSourceId).toBe('conv-1');
    expect(result.created).toBe(true);
  });

  it('refuses an unresolved source (28)', async () => {
    const result = await promoteAssertion({
      sourceType: 'conversation',
      sourceId: 'conv-missing',
      messageId: 'm0',
      scope: 'project',
      projectId: PROJECT_A,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('source_unresolved');
  });

  it('refuses a foreign-project source (29)', async () => {
    const result = await promoteAssertion({
      sourceType: 'conversation',
      sourceId: 'conv-1',
      messageId: 'm0',
      scope: 'project',
      projectId: PROJECT_B,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('project_mismatch');
  });

  it('refuses promoting a project source as global', async () => {
    const result = await promoteAssertion({
      sourceType: 'conversation',
      sourceId: 'conv-1',
      messageId: 'm0',
      scope: 'global',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('scope_mismatch');
  });

  it('is idempotent for an exact re-promotion (31)', async () => {
    const first = await promoteAssertion({
      sourceType: 'communication',
      sourceId: 'comm-1',
      scope: 'project',
      projectId: PROJECT_A,
    });
    const second = await promoteAssertion({
      sourceType: 'communication',
      sourceId: 'comm-1',
      scope: 'project',
      projectId: PROJECT_A,
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.assertion.id).toBe(first.assertion.id);
    expect(second.created).toBe(false);
    expect(store.size).toBe(1);
  });
});

describe('Stage 6 — listing and retraction (§17/§11)', () => {
  it('lists a project only, never another project (24, 25)', async () => {
    await createManualAssertion({ content: 'A', scope: 'project', projectId: PROJECT_A });
    await createManualAssertion({ content: 'B', scope: 'project', projectId: PROJECT_B });
    await createManualAssertion({ content: 'G', scope: 'global' });

    const a = await listAssertions({ scope: 'project', projectId: PROJECT_A });
    expect(a.map((r) => r.content)).toEqual(['A']);
    expect(await listAssertions({ scope: 'project' })).toEqual([]);
    const aWithGlobal = await listAssertions({ scope: 'project', projectId: PROJECT_A, includeGlobal: true });
    expect(aWithGlobal.map((r) => r.content).sort()).toEqual(['A', 'G']);
  });

  it('retracts on the same row and excludes it from the active listing (21–23)', async () => {
    const created = await createManualAssertion({ content: 'Forget me', scope: 'project', projectId: PROJECT_A });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const retracted = await retractAssertion(created.assertion.id);
    expect(retracted.ok).toBe(true);
    if (!retracted.ok) return;
    expect(retracted.assertion.id).toBe(created.assertion.id);
    expect(retracted.assertion.status).toBe('retracted');
    expect(retracted.assertion.currentness).toBe('unknown');

    expect(await listAssertions({ scope: 'project', projectId: PROJECT_A })).toEqual([]);
    expect(await listAssertions({ scope: 'project', projectId: PROJECT_A, includeRetracted: true })).toHaveLength(1);
    expect((await retractAssertion('nope')).ok).toBe(false);
  });

  it('corrects by appending a new row and superseding the prior (20)', async () => {
    const prior = await createManualAssertion({ content: 'Opening 4 is new', scope: 'project', projectId: PROJECT_A });
    expect(prior.ok).toBe(true);
    if (!prior.ok) return;
    const correction = await createManualAssertion({
      content: 'Opening 4 already existed',
      scope: 'project',
      projectId: PROJECT_A,
      replacesId: prior.assertion.id,
    });
    expect(correction.ok).toBe(true);
    if (!correction.ok) return;
    expect(correction.assertion.replacesId).toBe(prior.assertion.id);
    expect(store.get(prior.assertion.id)?.currentness).toBe('superseded');
    const active = await listAssertions({ scope: 'project', projectId: PROJECT_A });
    expect(active.map((r) => r.content)).toEqual(['Opening 4 already existed']);
  });

  it('allows a correction of a correction (Rust walks the whole chain)', async () => {
    const a = await createManualAssertion({ content: 'A', scope: 'project', projectId: PROJECT_A });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    const b = await createManualAssertion({ content: 'B', scope: 'project', projectId: PROJECT_A, replacesId: a.assertion.id });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    // The prior of THIS correction is itself a correction (its replacesId points
    // at `a`). A pre-check that fetched only `b` and walked from it would see a
    // dangling link and wrongly refuse; the command holds the whole chain.
    const c = await createManualAssertion({ content: 'C', scope: 'project', projectId: PROJECT_A, replacesId: b.assertion.id });
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(store.get(b.assertion.id)?.currentness).toBe('superseded');
  });

  it('refuses a cross-project correction before writing', async () => {
    const prior = await createManualAssertion({ content: 'P1 claim', scope: 'project', projectId: PROJECT_A });
    expect(prior.ok).toBe(true);
    if (!prior.ok) return;
    const cross = await createManualAssertion({
      content: 'Corrected',
      scope: 'project',
      projectId: PROJECT_B,
      replacesId: prior.assertion.id,
    });
    expect(cross.ok).toBe(false);
    // The prior was not touched.
    expect(store.get(prior.assertion.id)?.currentness).toBe('unknown');
  });
});
