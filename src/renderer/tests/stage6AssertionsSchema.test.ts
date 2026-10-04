/**
 * ATLAS RUNTIME STAGE 6 — PHASE 3: v41 SCHEMA + VOCABULARY PARITY.
 *
 * This replaced the Phase-0 `stage6AssertionPreconditions` absence probe. There
 * is no longer a "the feature is absent" assertion anywhere — the feature
 * exists, and these tests pin it:
 *
 *   • schema v41 exists, creates `project_memory_assertions`, and its CHECK
 *     vocabularies are the FROZEN Stage-5 arrays (parsed, not retyped);
 *   • the Rust command module and its registrations exist;
 *   • the application-level rules SQLite cannot express are enforced in TS.
 *
 * The DB behaviours themselves (cascade, SET NULL, UNIQUE, CHECKs) are proven
 * against a real on-disk SQLite in `src-tauri/src/commands/assertions.rs`.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TAURI_SRC } from './stage6SourceTree';
import { EVIDENCE_SOURCE_TYPES } from '../lib/evidence/types';
import {
  ASSERTION_SCOPES,
  ASSERTION_ORIGINS,
  ASSERTION_STATUSES,
  ASSERTION_SOURCE_CLASSES,
  ASSERTION_EVIDENCE_BASES,
  ASSERTION_EPISTEMIC_STATES,
  ASSERTION_CURRENTNESS_STATES,
} from '../lib/assertions/vocabulary';
import {
  validateScope,
  validateOriginProvenance,
  validateRetractedCurrent,
  validateReplacementLineage,
  walkLineage,
} from '../lib/assertions/validate';
import type { ProjectMemoryAssertion } from '../lib/assertions/types';

const DATABASE_RS = join(TAURI_SRC, 'database.rs');
const MAIN_RS = join(TAURI_SRC, 'main.rs');
const ASSERTIONS_RS = join(TAURI_SRC, 'commands', 'assertions.rs');

const db = readFileSync(DATABASE_RS, 'utf8');

/** The v41 migration block, as shipped. */
function v41Block(): string {
  const start = db.indexOf('if schema_version < 41');
  expect(start, 'v41 migration block not found in database.rs').toBeGreaterThan(-1);
  return db.slice(start, db.indexOf('// One-time data normalisation', start));
}

/** Pull the quoted members out of a `column IN (...)` CHECK list. */
function checkList(sql: string, column: string): string[] {
  const match = sql.match(new RegExp(`${column} IN\\s*\\(([^)]*)\\)`, 's'));
  if (!match) return [];
  return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

describe('Stage 6 — v41 migration and the assertion table', () => {
  it('is v41, idempotent, and does not stamp on failure', () => {
    const block = v41Block();
    expect(block).toContain('CREATE TABLE IF NOT EXISTS project_memory_assertions');
    // The failure arm retries rather than recording a failed migration as done.
    expect(block).toContain('advance_or_retry(conn, 41');
    // No project_briefs ALTER anywhere in Stage 6 (Correction 9).
    expect(db).not.toContain('ALTER TABLE project_briefs');
  });

  it('carries every required logical field', () => {
    const block = v41Block();
    for (const column of [
      'id',
      'scope',
      'project_id',
      'content',
      'origin',
      'source_class',
      'evidence_basis',
      'epistemic',
      'currentness',
      'status',
      'replaces_id',
      'dedupe_key',
      'origin_source_type',
      'origin_source_id',
      'origin_source_revision',
      'origin_excerpt',
      'promoted_at',
      'created_at',
      'updated_at',
    ]) {
      expect(block, `column ${column} missing from the v41 table`).toContain(column);
    }
    // The indexes named by the frozen schema.
    expect(block).toContain('idx_assertions_project');
    expect(block).toContain('idx_assertions_scope');
    expect(block).toContain('idx_assertions_replaces');
    // FK delete behaviours.
    expect(block).toContain('ON DELETE CASCADE');
    expect(block).toContain('ON DELETE SET NULL');
  });

  it('CHECK vocabularies are exactly the frozen Stage-5 vocabularies', () => {
    const block = v41Block();
    expect(checkList(block, 'source_class')).toEqual([...ASSERTION_SOURCE_CLASSES]);
    expect(checkList(block, 'evidence_basis')).toEqual([...ASSERTION_EVIDENCE_BASES]);
    expect(checkList(block, 'epistemic')).toEqual([...ASSERTION_EPISTEMIC_STATES]);
    expect(checkList(block, 'currentness')).toEqual([...ASSERTION_CURRENTNESS_STATES]);
    expect(checkList(block, 'scope')).toEqual([...ASSERTION_SCOPES]);
    expect(checkList(block, 'origin')).toEqual([...ASSERTION_ORIGINS]);
    expect(checkList(block, 'status')).toEqual([...ASSERTION_STATUSES]);
  });

  it('SourceClass is untouched, and EvidenceSourceType gained `assertion` additively (Correction 1)', () => {
    expect(ASSERTION_SOURCE_CLASSES as readonly string[]).not.toContain('user_assertion');
    expect(EVIDENCE_SOURCE_TYPES as readonly string[]).toContain('assertion');
    // `assertion` is a candidate kind, not a class.
    expect(ASSERTION_SOURCE_CLASSES as readonly string[]).not.toContain('assertion');
  });
});

describe('Stage 6 — the Rust assertion commands exist and are registered', () => {
  it('the command module exists with the four commands', () => {
    expect(existsSync(ASSERTIONS_RS), 'commands/assertions.rs must exist').toBe(true);
    const src = readFileSync(ASSERTIONS_RS, 'utf8');
    for (const command of [
      'fn assertion_create',
      'fn assertion_get',
      'fn assertion_list',
      'fn assertion_retract',
    ]) {
      expect(src, `${command} missing`).toContain(command);
    }
  });

  it('every command is in generate_handler!', () => {
    const main = readFileSync(MAIN_RS, 'utf8');
    for (const command of ['assertion_create', 'assertion_get', 'assertion_list', 'assertion_retract']) {
      expect(main, `${command} not registered`).toContain(`commands::${command}`);
    }
  });
});

describe('Stage 6 — application validation beyond the schema (§7.1)', () => {
  function assertion(over: Partial<ProjectMemoryAssertion>): ProjectMemoryAssertion {
    return {
      id: 'a',
      scope: 'project',
      projectId: 'p1',
      content: 'x',
      origin: 'user_manual',
      sourceClass: 'unknown',
      evidenceBasis: 'reported_information',
      epistemic: 'unknown',
      currentness: 'unknown',
      status: 'active',
      replacesId: null,
      dedupeKey: 'k',
      originSourceType: null,
      originSourceId: null,
      originSourceRevision: null,
      originExcerpt: null,
      promotedAt: 1,
      createdAt: 1,
      updatedAt: 1,
      ...over,
    };
  }

  it('refuses a project scope without a project and a global scope with one', () => {
    expect(validateScope('project', null).ok).toBe(false);
    expect(validateScope('project', 'p1').ok).toBe(true);
    expect(validateScope('global', 'p1').ok).toBe(false);
    expect(validateScope('global', null).ok).toBe(true);
  });

  it('refuses promoted provenance that is incomplete', () => {
    expect(validateOriginProvenance('user_promoted', { sourceType: 'conversation', sourceId: 'c1' }).ok).toBe(false);
    expect(
      validateOriginProvenance('user_promoted', {
        sourceType: 'conversation',
        sourceId: 'c1',
        excerpt: 'All four V02 openings are new.',
      }).ok,
    ).toBe(true);
    expect(validateOriginProvenance('user_manual', {}).ok).toBe(true);
  });

  it('refuses retracted + current', () => {
    expect(validateRetractedCurrent('retracted', 'current').ok).toBe(false);
    expect(validateRetractedCurrent('active', 'current').ok).toBe(true);
  });

  it('refuses cross-project, cross-scope and self replacement', () => {
    const prior = assertion({ id: 'old', scope: 'project', projectId: 'p1' });
    expect(validateReplacementLineage([prior], { replacesId: 'old', scope: 'project', projectId: 'p2' }).ok).toBe(false);
    expect(validateReplacementLineage([prior], { replacesId: 'old', scope: 'global', projectId: null }).ok).toBe(false);
    expect(validateReplacementLineage([prior], { replacesId: 'old', newId: 'old', scope: 'project', projectId: 'p1' }).ok).toBe(false);
    expect(validateReplacementLineage([prior], { replacesId: 'old', newId: 'new', scope: 'project', projectId: 'p1' }).ok).toBe(true);
  });

  it('detects a lineage cycle and a missing link', () => {
    const a = assertion({ id: 'a', replacesId: 'b' });
    const b = assertion({ id: 'b', replacesId: 'a' });
    expect(walkLineage([a, b], 'a')).toBe('cycle');
    expect(validateReplacementLineage([a, b], { replacesId: 'a', scope: 'project', projectId: 'p1' }).ok).toBe(false);

    const dangling = assertion({ id: 'd', replacesId: 'ghost' });
    expect(walkLineage([dangling], 'd')).toBe('missing');
  });
});
