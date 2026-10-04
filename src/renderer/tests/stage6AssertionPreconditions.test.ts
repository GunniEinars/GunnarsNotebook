/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0J: ASSERTION FEATURE PRECONDITION PROBES.
 *
 * These are GREEN on the v3.79.18 baseline: they deterministically RECORD that
 * the Stage-6 durable-assertion feature is absent. They are the baseline the
 * Phase-3 regression tests will replace with real (RED-then-GREEN) tests:
 *
 *   • no `project_memory_assertions` table
 *   • no v41 migration
 *   • no `assertion` member on `EvidenceSourceType`
 *   • no `promote_memory` / `list_memories` / `retract_memory` tools
 *
 * No production stubs are created for these probes.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TAURI_SRC } from './stage6SourceTree';
import { EVIDENCE_SOURCE_TYPES } from '../lib/evidence/types';

const DATABASE_RS = join(TAURI_SRC, 'database.rs');
const TOOL_SCHEMAS = join(
  process.cwd(),
  'src',
  'renderer',
  'lib',
  'toolSchemas.ts'
);

describe('Stage-6 assertion feature is ABSENT on the v3.79.18 baseline (GREEN)', () => {
  it('no project_memory_assertions table exists', () => {
    expect(readFileSync(DATABASE_RS, 'utf8')).not.toContain('project_memory_assertions');
  });

  it('schema version is still v40 — no v41 migration', () => {
    const db = readFileSync(DATABASE_RS, 'utf8');
    expect(db).not.toContain('user_version = 41');
    expect(db).toContain('user_version = 40');
  });

  it('EvidenceSourceType has no `assertion` member yet', () => {
    expect(EVIDENCE_SOURCE_TYPES as readonly string[]).not.toContain('assertion');
  });

  it('no assertion memory tools are advertised', () => {
    const schemas = readFileSync(TOOL_SCHEMAS, 'utf8');
    for (const name of ['promote_memory', 'list_memories', 'retract_memory']) {
      expect(schemas, `tool ${name} already exists`).not.toContain(name);
    }
  });
});
