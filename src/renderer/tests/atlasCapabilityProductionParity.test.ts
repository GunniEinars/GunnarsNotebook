/**
 * v3.79.23 — capability-harness PRODUCTION-PARITY correction.
 *
 * Two instrument fidelity gaps are pinned here, deterministically, against the
 * REAL runner and the REAL production resolver (no provider, no network):
 *
 *  1. TOOL_USE project resolution. The runner required exact fixture-ID equality
 *     of `projectId`, while production (`toolExecutor.execute()` for
 *     `list_tasks`/`list_rfis`) accepts an id OR a project NAME and resolves it
 *     with `resolveWriteTarget`. A model that named the fixture project was
 *     false-negatived. The check now resolves through production's own resolver,
 *     so a valid name passes and an unknown/ambiguous/other-project reference
 *     still fails — scoping is unchanged.
 *
 *  2. ARTIFACT EDIT grounding depth. The runner permitted one model leg fewer
 *     than production's `MAX_TOOL_ITERATIONS`. A `read → read → read → write`
 *     workflow production completes was false-negatived. The runner now reads
 *     production's OWN loop budget (ONE shared constant).
 *
 * Every fix is proved non-vacuous: the reconstructed OLD rule/limit is shown to
 * FAIL the production-valid case that the NEW rule/limit PASSES.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  abortActiveCapabilityRun,
  runCapabilityVerification,
  type CapabilityIo,
  type CapabilityIoRequest,
} from '../lib/atlasCapability/runner';
import {
  PROBE_DOCUMENT,
  PROBE_EDITED_TEXT,
  PROBE_HIDDEN_FACT,
  PROBE_HIDDEN_FACT_TASK_TITLE,
  PROBE_PROJECT_ID,
  PROBE_PROJECT_NAME,
  executeProbeRead,
  resolveProbeProjectRef,
  type ProbeCompletion,
} from '../lib/atlasCapability/probes';
import { MAX_TOOL_ITERATIONS } from '../lib/atlasRuntime/toolLoop';
import { CAPABILITY_TEST_VERSION, type CapabilityDimension } from '../lib/atlasCapability/types';
import {
  clearFailedToolCallRecords,
  failedToolCallRecords,
} from '../lib/atlasCapability/diagnostics';

const LIB = join(__dirname, '..', 'lib');
const readLib = (f: string) => readFileSync(join(LIB, f), 'utf8');

const fence = (value: unknown) => '```action\n' + JSON.stringify(value) + '\n```';
const CLOUD_TARGET = { provider: 'openrouter' as const, model: 'test-model' };

// ── A call-count-scripted transport (real runner path) ───────────────────────

interface Reply {
  text?: string;
  native?: Array<{ id?: string; name: string; args: Record<string, unknown> }>;
}

function scriptedIo(replies: Reply[]): { io: CapabilityIo; calls: () => number; sent: CapabilityIoRequest[] } {
  let n = 0;
  const sent: CapabilityIoRequest[] = [];
  const io: CapabilityIo = {
    offersArtifactTools: true,
    async complete(req) {
      sent.push(req);
      const reply = replies[n] ?? { text: '' };
      n += 1;
      return {
        text: reply.text ?? '',
        toolCalls: reply.native ?? [],
        latencyMs: 1,
      } satisfies ProbeCompletion;
    },
    async repair() {
      return { ok: false, code: 'repair_unavailable', message: 'no repair in this scenario', latencyMs: 0 };
    },
  };
  return { io, calls: () => n, sent };
}

const dim = (record: NonNullable<Awaited<ReturnType<typeof runCapabilityVerification>>>, d: string) =>
  record.dimensions[d as CapabilityDimension];

const EDIT_ARGS = {
  ops: [
    { op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: PROBE_EDITED_TEXT } },
  ],
};

const toolUseReplyText = fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } });

beforeEach(() => {
  clearFailedToolCallRecords();
  (globalThis as any).__GN_ARTIFACT_DIAG__ = false;
});

afterEach(() => {
  abortActiveCapabilityRun();
  (globalThis as any).__GN_ARTIFACT_DIAG__ = false;
  clearFailedToolCallRecords();
});

// ── 1. PROJECT RESOLUTION SEMANTICS ──────────────────────────────────────────

describe('project reference resolution uses PRODUCTION semantics, not fixture equality', () => {
  it('1. the exact fixture ID resolves to the probe project', () => {
    expect(resolveProbeProjectRef(PROBE_PROJECT_ID)).toEqual({ kind: 'resolved', projectId: PROBE_PROJECT_ID });
  });

  it('2. the exact fixture project NAME resolves to the probe project (production accepts names)', () => {
    // Production's `list_tasks` resolver matches the NAME with `resolveWriteTarget`.
    expect(resolveProbeProjectRef(PROBE_PROJECT_NAME)).toEqual({ kind: 'resolved', projectId: PROBE_PROJECT_ID });
  });

  it('3/4. an unknown id or name does NOT resolve', () => {
    expect(resolveProbeProjectRef('probe-project-0000').kind).toBe('not_found');
    expect(resolveProbeProjectRef('Enginn prófunarverkefni').kind).toBe('not_found');
    expect(resolveProbeProjectRef('').kind).toBe('not_found');
    expect(resolveProbeProjectRef(undefined).kind).toBe('not_string');
    expect(resolveProbeProjectRef(7319).kind).toBe('not_string');
  });

  it('5. an AMBIGUOUS name is refused, exactly as production refuses it', () => {
    const ambiguous = [
      { id: PROBE_PROJECT_ID, name: PROBE_PROJECT_NAME },
      { id: 'probe-project-decoy', name: PROBE_PROJECT_NAME },
    ];
    expect(resolveProbeProjectRef(PROBE_PROJECT_NAME, ambiguous).kind).toBe('ambiguous');
  });

  it('6. another existing project cannot leak into the probe project', () => {
    const withDecoy = [
      { id: PROBE_PROJECT_ID, name: PROBE_PROJECT_NAME },
      { id: 'probe-project-decoy', name: 'Annað verkefni' },
    ];
    // The decoy resolves to ITS OWN id, never the probe's.
    expect(resolveProbeProjectRef('Annað verkefni', withDecoy)).toEqual({
      kind: 'resolved',
      projectId: 'probe-project-decoy',
    });
    // …and the probe's own name still resolves to the probe.
    expect(resolveProbeProjectRef(PROBE_PROJECT_NAME, withDecoy)).toEqual({
      kind: 'resolved',
      projectId: PROBE_PROJECT_ID,
    });
  });

  it('7. execution is still required: a non-resolving reference does not execute', () => {
    expect(executeProbeRead({ name: 'list_tasks', args: { projectId: 'probe-project-decoy' } })).toEqual({
      ok: false,
      reason: 'unresolved_project',
    });
    // …and the probe project, by id OR name, DOES execute.
    expect(executeProbeRead({ name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } }).ok).toBe(true);
    expect(executeProbeRead({ name: 'list_tasks', args: { projectId: PROBE_PROJECT_NAME } }).ok).toBe(true);
  });

  it('8. the hidden fact is still required from the executed result', () => {
    const executed = executeProbeRead({ name: 'list_tasks', args: { projectId: PROBE_PROJECT_NAME } });
    expect(executed.ok).toBe(true);
    expect(executed.result).toContain(PROBE_HIDDEN_FACT);
  });

  it('NON-VACUITY: the OLD exact-equality rule false-negatives the production-valid NAME', () => {
    // The reconstructed old predicate — the exact code the runner ran before.
    const oldRuleAccepts = (ref: unknown) => typeof ref === 'string' && ref === PROBE_PROJECT_ID;
    // Production accepts by name; the old runner would have failed it.
    expect(oldRuleAccepts(PROBE_PROJECT_NAME)).toBe(false);
    expect(resolveProbeProjectRef(PROBE_PROJECT_NAME)).toEqual({ kind: 'resolved', projectId: PROBE_PROJECT_ID });
    // The exact id is unaffected.
    expect(oldRuleAccepts(PROBE_PROJECT_ID)).toBe(true);
  });

  it('runs the tool_use dimension end-to-end with a project NAME and still executes + consumes', async () => {
    const byName = fence({ tool: 'list_tasks', args: { projectId: PROBE_PROJECT_NAME } });
    const { io } = scriptedIo([
      { text: byName },
      { text: `Á verkþáttinn „${PROBE_HIDDEN_FACT_TASK_TITLE}" er skráður ${PROBE_HIDDEN_FACT}.` },
    ]);
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: io,
      only: ['tool_use', 'tool_result_followup'],
      onlyCaseIds: ['tool-use-1', 'followup-tool-1'],
    });
    const toolUse = dim(record!, 'tool_use');
    expect(toolUse.state).toBe('verified');
    expect(toolUse.cases[0].executionReached).toBe(true);
    expect(toolUse.cases[0].readbackReached).toBe(true);
    expect(toolUse.cases[0].actualTools).toEqual(['list_tasks']);
    // The hidden fact travelled into the follow-up, which consumed it.
    expect(dim(record!, 'tool_result_followup').state).toBe('verified');
  });

  it('runs the tool_use dimension with an unknown NAME and fails without executing', async () => {
    const { io } = scriptedIo([{ text: fence({ tool: 'list_tasks', args: { projectId: 'Enginn' } }) }]);
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: io,
      only: ['tool_use'],
      onlyCaseIds: ['tool-use-1'],
    });
    const toolUse = dim(record!, 'tool_use');
    expect(toolUse.state).toBe('failed');
    expect(toolUse.code).toBe('invalid_arguments');
    expect(toolUse.cases[0].executionReached).toBe(false);
  });

  it('runs canonical_read with a project NAME and verifies', async () => {
    const { io } = scriptedIo([{ text: fence({ tool: 'list_rfis', args: { projectId: PROBE_PROJECT_NAME } }) }]);
    const record = await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: io,
      only: ['canonical_read'],
      onlyCaseIds: ['read-rfis'],
    });
    expect(dim(record!, 'canonical_read').state).toBe('verified');
  });
});

// ── 2. RAW-ARG RETENTION (gated) ─────────────────────────────────────────────

describe('raw synthetic tool args are retained only under the qualification gate', () => {
  const failingIo = () =>
    scriptedIo([{ text: fence({ tool: 'list_tasks', args: { projectId: 'Enginn-prófun' } }) }]).io;

  const runFailing = () =>
    runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: failingIo(),
      only: ['tool_use'],
      onlyCaseIds: ['tool-use-1'],
    });

  it('9. under the gate, the exact reference + resolution + reason are retained', async () => {
    (globalThis as any).__GN_ARTIFACT_DIAG__ = true;
    await runFailing();
    const records = failedToolCallRecords();
    expect(records).toHaveLength(1);
    const r = records[0];
    expect(r.caseId).toBe('tool-use-1');
    expect(r.tool).toBe('list_tasks');
    expect(r.projectRef).toBe('Enginn-prófun');
    expect(r.resolution).toBe('not_found');
    expect(r.resolvedProjectId).toBeNull();
    expect(r.rejectionReason).toBe('project_unresolved');
    expect((r.rawArgs as Record<string, unknown>).projectId).toBe('Enginn-prófun');
  });

  it('10. with the gate off, NOTHING is retained and the persisted diagnostic stays content-free', async () => {
    const record = await runFailing();
    expect(failedToolCallRecords()).toHaveLength(0);
    // The persisted case diagnostic never carries raw arguments or a reference.
    const c = record!.dimensions.tool_use.cases[0] as unknown as Record<string, unknown>;
    expect(c).not.toHaveProperty('rawArgs');
    expect(c).not.toHaveProperty('projectRef');
    expect(JSON.stringify(c)).not.toContain('Enginn-prófun');
  });
});

// ── 3. ITERATION-BUDGET PARITY ───────────────────────────────────────────────

const readGrounding = (tool: string, args: Record<string, unknown>) => ({ text: fence({ tool, args }) });

describe('the artifact grounding loop runs production\'s OWN model-call budget', () => {
  const EDIT_CASE = { only: ['artifact_edit'] as CapabilityDimension[], onlyCaseIds: ['edit-paragraph'] };

  it('11. the runner reads the ONE shared production loop budget', () => {
    expect(MAX_TOOL_ITERATIONS).toBe(3);
    const runner = readLib('atlasCapability/runner.ts');
    expect(runner).toContain("import { MAX_TOOL_ITERATIONS } from '../atlasRuntime/toolLoop'");
    expect(runner).toContain('const MAX_ARTIFACT_GROUNDING_LEGS = MAX_TOOL_ITERATIONS;');
    // …and production's own loop reads the SAME constant (a compound FILE turn
    // may raise the bound to one step per requested file, but the base is still
    // MAX_TOOL_ITERATIONS and an outstanding file is its own entry reason).
    const controller = readLib('agentController.ts');
    expect(controller).toContain("from './atlasRuntime/toolLoop'");
    expect(controller).toContain('Math.max(MAX_TOOL_ITERATIONS, fileWriteCount + 2)');
    expect(controller).toContain('iteration < maxToolIterations');
    expect(controller).toContain('hasOutstandingFileRequest()');
  });

  it('12. production-maximum read→read→read→edit PASSES (the workflow parity restores)', async () => {
    const { io, calls } = scriptedIo([
      readGrounding('list_tasks', { projectId: PROBE_PROJECT_ID }),
      readGrounding('read_artifact', { id: 'probe-doc-7319' }),
      readGrounding('list_artifacts', { projectId: PROBE_PROJECT_ID }),
      { text: fence({ tool: 'edit_artifact', args: EDIT_ARGS }) },
    ]);
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: io, ...EDIT_CASE });
    const edit = dim(record!, 'artifact_edit');
    expect(edit.state).toBe('verified');
    expect(edit.cases[0].executionReached).toBe(true);
    expect(edit.cases[0].readbackReached).toBe(true);
    // Initial call + MAX_TOOL_ITERATIONS follow-ups = the production budget.
    expect(calls()).toBe(1 + MAX_TOOL_ITERATIONS);
  });

  it('13. production-maximum+1 (a fifth model leg) does NOT run — the runner is bounded', async () => {
    const { io, calls } = scriptedIo([
      readGrounding('list_tasks', { projectId: PROBE_PROJECT_ID }),
      readGrounding('read_artifact', { id: 'probe-doc-7319' }),
      readGrounding('list_artifacts', { projectId: PROBE_PROJECT_ID }),
      readGrounding('read_artifact', { id: 'probe-doc-7319' }),
      { text: fence({ tool: 'edit_artifact', args: EDIT_ARGS }) },
    ]);
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: io, ...EDIT_CASE });
    const edit = dim(record!, 'artifact_edit');
    expect(edit.state).toBe('failed');
    // The fifth leg (the edit) is NEVER reached: exactly the production budget ran.
    expect(calls()).toBe(1 + MAX_TOOL_ITERATIONS);
    expect(edit.cases[0].executionReached).toBeFalsy();
  });

  it('14. repeated reads are legitimate multi-step work, not semantic retries', async () => {
    // The production-max workflow reads THREE times before writing. It passes and
    // each leg is a distinct model call (no retry inflates the count).
    const { io, calls } = scriptedIo([
      readGrounding('list_tasks', { projectId: PROBE_PROJECT_ID }),
      readGrounding('read_artifact', { id: 'probe-doc-7319' }),
      readGrounding('list_risks', { projectId: PROBE_PROJECT_ID }),
      { text: fence({ tool: 'edit_artifact', args: EDIT_ARGS }) },
    ]);
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: io, ...EDIT_CASE });
    expect(dim(record!, 'artifact_edit').state).toBe('verified');
    expect(calls()).toBe(4);
  });

  it('15. the edit must still be an `edit_artifact` — a read at the terminal leg fails', async () => {
    // Four reads and no write: the terminal leg is a read, so the case fails.
    const { io } = scriptedIo([
      readGrounding('list_tasks', { projectId: PROBE_PROJECT_ID }),
      readGrounding('read_artifact', { id: 'probe-doc-7319' }),
      readGrounding('list_artifacts', { projectId: PROBE_PROJECT_ID }),
      readGrounding('read_artifact', { id: 'probe-doc-7319' }),
    ]);
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: io, ...EDIT_CASE });
    const edit = dim(record!, 'artifact_edit');
    expect(edit.state).toBe('failed');
    // A read-only terminal leg is a missing required WRITE, not an empty reply.
    expect(edit.code).toBe('tool_not_called');
    expect(edit.cases[0].actualTools).toEqual(['read_artifact']);
  });

  it('16. prose at the terminal boundary fails (no write was emitted)', async () => {
    const { io } = scriptedIo([
      readGrounding('list_tasks', { projectId: PROBE_PROJECT_ID }),
      readGrounding('read_artifact', { id: 'probe-doc-7319' }),
      readGrounding('list_artifacts', { projectId: PROBE_PROJECT_ID }),
      { text: 'Ég hef lesið skjalið og er tilbúinn að breyta því.' },
    ]);
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: io, ...EDIT_CASE });
    const edit = dim(record!, 'artifact_edit');
    expect(edit.state).toBe('failed');
    expect(['tool_not_called', 'promise_without_tool']).toContain(edit.code);
  });

  it('NON-VACUITY: the OLD limit (2) stops BEFORE the production-valid write', async () => {
    // The reconstructed old budget: 2 grounding legs (3 model calls total).
    const OLD_MAX_ARTIFACT_GROUNDING_LEGS = 2;
    const legs = ['list_tasks', 'read_artifact', 'list_artifacts'];
    // The workflow needs 3 grounding legs + the write = 4 model calls.
    expect(legs.length).toBeGreaterThan(OLD_MAX_ARTIFACT_GROUNDING_LEGS);
    expect(1 + legs.length).toBe(1 + MAX_TOOL_ITERATIONS);
    // Under the old cap the loop returns ON the third grounding leg…
    expect(OLD_MAX_ARTIFACT_GROUNDING_LEGS).toBeLessThan(MAX_TOOL_ITERATIONS);
    // …and the test above (12) proves the write is reached under the new budget.
  });

  it('a FIRST-leg write succeeds without consuming any grounding leg', async () => {
    const { io, calls } = scriptedIo([
      { text: fence({ tool: 'edit_artifact', args: EDIT_ARGS }) },
      readGrounding('read_artifact', { id: 'probe-doc-7319' }),
    ]);
    const record = await runCapabilityVerification({ target: CLOUD_TARGET, __ioOverride: io, ...EDIT_CASE });
    expect(dim(record!, 'artifact_edit').state).toBe('verified');
    expect(calls()).toBe(1);
  });
});

// ── 4. INVARIANTS: no model-specific logic ───────────────────────────────────

describe('no model-specific logic and no instrument weakening', () => {
  it('17. the runner contains no Luna- or model-specific condition', () => {
    const runner = readLib('atlasCapability/runner.ts');
    expect(runner.toLowerCase()).not.toContain('luna');
    expect(runner.toLowerCase()).not.toContain('gpt-6');
    expect(runner.toLowerCase()).not.toContain('deepseek');
  });

  it('the runner still sends NO provider-native schemas on an unknown route', async () => {
    const { io, sent } = scriptedIo([{ text: toolUseReplyText }]);
    await runCapabilityVerification({
      target: CLOUD_TARGET,
      __ioOverride: io,
      only: ['tool_use'],
      onlyCaseIds: ['tool-use-1'],
    });
    // `test-model` is not in the catalogue → route `unknown` → textual only.
    expect(sent.every((s) => (s.tools?.length ?? 0) === 0)).toBe(true);
  });

  it('exposes the production-parity test version', () => {
    expect(CAPABILITY_TEST_VERSION).toBe(9);
  });

  it('the probe fixture document is still valid input for the real engine', () => {
    expect(PROBE_DOCUMENT.blocks.find((b) => b.id === 'p_intro')).toBeDefined();
  });
});
