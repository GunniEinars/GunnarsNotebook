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
import { TAURI_SRC, RENDERER, sourceFiles, readAll, relOf } from './stage6SourceTree';
import { EVIDENCE_SOURCE_TYPES } from '../lib/evidence/types';

const DATABASE_RS = join(TAURI_SRC, 'database.rs');

/** Every production Rust source file, read as data (the absence is repo-wide). */
const RUST_PRODUCTION = readAll(sourceFiles(TAURI_SRC, /\.rs$/));

/**
 * The TypeScript runtime surfaces a memory tool would have to touch. Reading
 * all four catches both halves of the known failure class: "implemented but
 * advertised to nobody" (toolExecutor has it, toolSchemas does not) and
 * "advertised but not implemented" / "advertised but not gated".
 */
const TS_RUNTIME_SURFACES = [
  'lib/toolSchemas.ts', // advertised tool catalogue
  'lib/toolCatalog.ts', // rendered catalogue (derived advertisement)
  'lib/toolExecutor.ts', // implemented handlers
  'lib/agentController.ts', // isValidToolName dispatch gate
].map((rel) => join(RENDERER, rel));

describe('Stage-6 assertion feature is ABSENT on the v3.79.18 baseline (GREEN)', () => {
  it('no project_memory_assertions table exists in any production Rust source', () => {
    expect(
      RUST_PRODUCTION,
      'project_memory_assertions already exists somewhere in src-tauri/src'
    ).not.toContain('project_memory_assertions');
  });

  it('schema version is still v40 — no v41 migration', () => {
    const db = readFileSync(DATABASE_RS, 'utf8');
    expect(db).not.toContain('user_version = 41');
    expect(db).toContain('user_version = 40');
  });

  it('EvidenceSourceType has no `assertion` member yet', () => {
    expect(EVIDENCE_SOURCE_TYPES as readonly string[]).not.toContain('assertion');
  });

  it('no assertion memory tools are advertised, rendered, implemented or gated', () => {
    for (const file of TS_RUNTIME_SURFACES) {
      const src = readFileSync(file, 'utf8');
      for (const name of ['promote_memory', 'list_memories', 'retract_memory']) {
        expect(src, `tool ${name} already exists in ${relOf(file)}`).not.toContain(name);
      }
    }
  });
});
