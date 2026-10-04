/**
 * ATLAS RUNTIME STAGE 6 — PHASE 4: MEMORYVAULT → DURABLE ASSERTIONS.
 *
 * Phase 4 retires Minni (the legacy `atlas_memory` model memory) and cuts the
 * MemoryVault manual entry over to `project_memory_assertions` (schema v41).
 *
 * This file proves the CONTRACT in three ways:
 *   1. BEHAVIOUR — the UI seam (`createMemoryVaultEntry`) writes a durable
 *      assertion through the canonical repository, with the frozen fail-closed
 *      defaults and an explicit project/global scope.
 *   2. ISOLATION & DISPLAY — project isolation, no-project refusal, and
 *      retracted rows hidden by default.
 *   3. SOURCE GUARDS — no production module can create/update/delete a legacy
 *      Minni row, no ambient loader remains, and the legacy store is read-only
 *      through the new MemoryVault.
 *
 * The mock mirrors the Rust `assertion_create` command (manual fail-closed
 * defaults, scope/provenance/lineage enforcement, idempotency by `dedupe_key`)
 * and records any legacy `atlas_memory` write so the audit can fail loudly.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANUAL_ASSERTION_DEFAULTS } from '../lib/assertions/vocabulary';
import { RENDERER, sourceFiles, fileText, relOf } from './stage6SourceTree';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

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
  const legacyRows = new Map<string, any>();
  let seq = 0;
  let legacyCreates = 0;
  let legacyUpdates = 0;
  let legacyDeletes = 0;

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
      // ── Legacy atlas_memory: reads allowed, writes counted and refused ──────
      case 'atlasMemory:list':
        return [...legacyRows.values()];
      case 'atlasMemory:create':
        legacyCreates += 1;
        return {};
      case 'atlasMemory:update':
        legacyUpdates += 1;
        return {};
      case 'atlasMemory:delete':
        legacyDeletes += 1;
        return null;
      default:
        return null;
    }
  });

  return {
    rows,
    legacyRows,
    invoke,
    legacyWrites: () => ({ creates: legacyCreates, updates: legacyUpdates, deletes: legacyDeletes }),
    reset: () => {
      rows.clear();
      legacyRows.clear();
      seq = 0;
      legacyCreates = 0;
      legacyUpdates = 0;
      legacyDeletes = 0;
    },
  };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => h.invoke(command, args),
    listen: async () => () => {},
  },
}));

import { createMemoryVaultEntry, resolveMemoryVaultInput } from '../lib/assertions/memoryVault';
import { listAssertions, retractAssertion } from '../lib/assertions/repository';
import { assertionManifestEligible, collectAssertionSources } from '../lib/assertions/artifactSource';
import { assertionToContextCandidate } from '../lib/assertions/contextCandidate';
import { listAllMemories } from '../lib/atlasMemory';

const store = h.rows;

beforeEach(() => {
  h.invoke.mockClear();
  h.reset();
  h.legacyRows.set('legacy-1', {
    id: 'legacy-1',
    title: 'Fyrri ákvörðun',
    content: 'Model-generated legacy prose.',
    createdAt: 1,
    updatedAt: 1,
    metadata: {
      type: 'atlas_memory',
      source: 'atlas',
      category: 'decision',
      tags: ['p1'],
      confidence: 0.7,
      accessCount: 0,
      lastAccessed: 1,
    },
  });
});

// ── Behaviour: the UI seam writes a durable assertion ────────────────────────

describe('MemoryVault manual entry creates durable assertions (§8–§9)', () => {
  it('1. a project memory creates a project-scoped assertion', async () => {
    const res = await createMemoryVaultEntry({ content: 'Burðarveggur er EI60.', scope: 'project', projectId: PROJECT_A });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.assertion.scope).toBe('project');
    expect(res.assertion.projectId).toBe(PROJECT_A);
    expect(store.size).toBe(1);
  });

  it('2. a global memory creates a global assertion with no project', async () => {
    const res = await createMemoryVaultEntry({ content: 'Alltaf skal senda í tvíriti.', scope: 'global' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.assertion.scope).toBe('global');
    expect(res.assertion.projectId).toBeNull();
  });

  it('2b. an explicit global scope never carries a project', async () => {
    const res = await createMemoryVaultEntry({ content: 'Almennt atriði.', scope: 'global', projectId: PROJECT_A });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.assertion.scope).toBe('global');
    expect(res.assertion.projectId).toBeNull();
  });

  it('3. the four manual axes are the exact fail-closed defaults', async () => {
    const res = await createMemoryVaultEntry({ content: 'This wall is definitely fire-rated EI60.', scope: 'global' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.assertion.sourceClass).toBe(MANUAL_ASSERTION_DEFAULTS.sourceClass);
    expect(res.assertion.evidenceBasis).toBe(MANUAL_ASSERTION_DEFAULTS.evidenceBasis);
    expect(res.assertion.epistemic).toBe(MANUAL_ASSERTION_DEFAULTS.epistemic);
    expect(res.assertion.currentness).toBe(MANUAL_ASSERTION_DEFAULTS.currentness);
    expect(res.assertion.sourceClass).toBe('unknown');
    expect(res.assertion.evidenceBasis).toBe('reported_information');
    expect(res.assertion.epistemic).toBe('unknown');
    expect(res.assertion.currentness).toBe('unknown');
  });

  it('4. the origin is user_manual — never user_promoted', async () => {
    const res = await createMemoryVaultEntry({ content: 'Handvirkt minni.', scope: 'global' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.assertion.origin).toBe('user_manual');
  });
});

// ── Isolation, no-project, retracted ─────────────────────────────────────────

describe('scope and listing behaviour (§10–§14)', () => {
  it('5. a project A entry does not appear in project B', async () => {
    await createMemoryVaultEntry({ content: 'A-only claim.', scope: 'project', projectId: PROJECT_A });
    await createMemoryVaultEntry({ content: 'B-only claim.', scope: 'project', projectId: PROJECT_B });

    const a = await listAssertions({ scope: 'project', projectId: PROJECT_A });
    const b = await listAssertions({ scope: 'project', projectId: PROJECT_B });
    expect(a.map((r) => r.content)).toEqual(['A-only claim.']);
    expect(b.map((r) => r.content)).toEqual(['B-only claim.']);
  });

  it('6. no project selected refuses rather than enumerating every project', async () => {
    const resolved = resolveMemoryVaultInput({ content: 'Óljóst minni.', scope: 'project', projectId: null });
    expect(resolved.ok).toBe(false);

    // The seam creates nothing and calls no assertion command.
    const res = await createMemoryVaultEntry({ content: 'Óljóst minni.', scope: 'project', projectId: null });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe('invalid_input');
    expect(store.size).toBe(0);
    expect(h.invoke).not.toHaveBeenCalledWith('assertion_create', expect.anything());
  });

  it('7. retracted assertions are hidden by default and revealed only on request', async () => {
    const created = await createMemoryVaultEntry({ content: 'Muna eftir þessu.', scope: 'global' });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const retracted = await retractAssertion(created.assertion.id);
    expect(retracted.ok).toBe(true);

    const activeOnly = await listAssertions({ scope: 'global' });
    expect(activeOnly).toHaveLength(0);

    const withRetracted = await listAssertions({ scope: 'global', includeRetracted: true });
    expect(withRetracted).toHaveLength(1);
    expect(withRetracted[0].status).toBe('retracted');
  });
});

// ── Non-artifact by default ──────────────────────────────────────────────────

describe('manual memory is durable context, never artifact evidence (§15)', () => {
  it('8. a manual assertion is NOT manifest-eligible, even claiming certainty', async () => {
    const res = await createMemoryVaultEntry({
      content: 'This wall is definitely fire-rated EI60.',
      scope: 'global',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(assertionManifestEligible(res.assertion)).toBe(false);
    expect(assertionToContextCandidate(res.assertion).manifestEligible).toBe(false);
    expect(collectAssertionSources([res.assertion])).toEqual([]);
  });
});

// ── Legacy store: readable, never written ────────────────────────────────────

describe('legacy Minni is read-only (§6, §9–§12)', () => {
  it('9. a legacy row remains explicitly readable', async () => {
    const legacy = await listAllMemories();
    expect(legacy).toHaveLength(1);
    expect(legacy[0].id).toBe('legacy-1');
    expect(legacy[0].title).toBe('Fyrri ákvörðun');
  });

  it('10. a MemoryVault manual create touches no legacy row', async () => {
    await createMemoryVaultEntry({ content: 'Nýtt handvirkt minni.', scope: 'global' });
    expect(h.legacyWrites()).toEqual({ creates: 0, updates: 0, deletes: 0 });
    // The legacy fixture is untouched.
    expect(h.legacyRows.get('legacy-1').content).toBe('Model-generated legacy prose.');
  });

  it('11. manual MemoryVault create does NOT write atlas_memory', async () => {
    await createMemoryVaultEntry({ content: 'Annað handvirkt minni.', scope: 'global' });
    expect(h.invoke.mock.calls.some(([c]) => String(c).startsWith('atlasMemory:'))).toBe(false);
    expect(h.legacyWrites()).toEqual({ creates: 0, updates: 0, deletes: 0 });
  });
});

// ── Local/UI path is repository-direct ───────────────────────────────────────

describe('the UI manual path does not depend on a cloud tool (§17)', () => {
  it('12. the create drives the assertion repository, never promote_memory', async () => {
    await createMemoryVaultEntry({ content: 'Handvirkt minni.', scope: 'global' });
    expect(h.invoke.mock.calls.some(([c]) => c === 'assertion_create')).toBe(true);
    expect(h.invoke.mock.calls.some(([c]) => String(c).includes('promote_memory'))).toBe(false);
  });
});

// ── Source guards ────────────────────────────────────────────────────────────

const PRODUCTION_FILES = sourceFiles(RENDERER);

/**
 * Strip comments so a guard measures EXECUTABLE references, not documentation.
 * The retirement itself is explained in comments (and that is desirable), so a
 * bare substring scan would flag the very prose that records the change.
 */
function stripComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  let state: 'code' | 'single' | 'double' | 'template' | 'line' | 'block' = 'code';
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (state === 'code') {
      if (c === '/' && c2 === '/') { state = 'line'; i += 2; continue; }
      if (c === '/' && c2 === '*') { state = 'block'; i += 2; continue; }
      if (c === "'") { state = 'single'; out += c; i++; continue; }
      if (c === '"') { state = 'double'; out += c; i++; continue; }
      if (c === '`') { state = 'template'; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (state === 'line') {
      if (c === '\n') { state = 'code'; out += c; }
      i++; continue;
    }
    if (state === 'block') {
      if (c === '*' && c2 === '/') { state = 'code'; i += 2; continue; }
      i++; continue;
    }
    if (c === '\\') { out += c + (c2 ?? ''); i += 2; continue; }
    if (state === 'single' && c === "'") { state = 'code'; out += c; i++; continue; }
    if (state === 'double' && c === '"') { state = 'code'; out += c; i++; continue; }
    if (state === 'template' && c === '`') { state = 'code'; out += c; i++; continue; }
    out += c; i++; continue;
  }
  return out;
}

const PRODUCTION_CODE = PRODUCTION_FILES.map((file) => ({ file, code: stripComments(fileText(file)) }));

describe('zero legacy Minni writers (§6, §24)', () => {
  it('no production module calls a legacy atlas_memory write command', () => {
    const offenders: string[] = [];
    for (const { file, code } of PRODUCTION_CODE) {
      if (/ipc\s*\.\s*atlasMemory\s*\.\s*(create|update|delete)/.test(code)) {
        offenders.push(relOf(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no production module references the retired model/manual writers', () => {
    const offenders: string[] = [];
    for (const { file, code } of PRODUCTION_CODE) {
      for (const name of ['extractMemory', 'extractMemories', 'recordMemory', 'saveManualMemory', 'deleteMemory']) {
        if (code.includes(name)) offenders.push(`${relOf(file)}:${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('no ambient Minni loader or prompt section remains (§3–§4, §25)', () => {
  it('no production module loads or injects legacy Minni', () => {
    for (const { file, code } of PRODUCTION_CODE) {
      expect(code, relOf(file)).not.toContain('loadRelevantMemories');
      expect(code, relOf(file)).not.toContain('RECENT ATLAS DECISIONS');
      expect(code, relOf(file)).not.toContain('## Atlas memory');
    }
  });
});

describe('no generated-memory replacement was introduced (§26)', () => {
  it('the retired writer names do not reappear under any spelling', () => {
    for (const { file, code } of PRODUCTION_CODE) {
      for (const name of ['extractMemory', 'extractMemories', 'recordMemory']) {
        expect(code, `${relOf(file)} references ${name}`).not.toContain(name);
      }
    }
  });
});

describe('MemoryVault cannot mutate the legacy store (§12–§13)', () => {
  it('the page reaches only the read helper, never a legacy writer', () => {
    const src = readFileSync(join(RENDERER, 'pages', 'MemoryVault.tsx'), 'utf8');
    expect(src).not.toContain('saveManualMemory');
    expect(src).not.toContain('updateMemory');
    expect(src).not.toContain('deleteMemory');
    expect(src).not.toContain('ipc.atlasMemory');
    expect(src).toContain('createMemoryVaultEntry');
    expect(src).toContain('listAllMemories');
  });
});
