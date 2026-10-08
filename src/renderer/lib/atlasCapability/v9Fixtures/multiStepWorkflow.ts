/**
 * Atlas capability test v9 — PHASE C1 MULTI-STEP WORKFLOW skeleton.
 *
 * WHY THIS EXISTS
 *
 * v9 Group G is a representative multi-step workflow:
 *
 *     list_rfis
 *       → resolve / read_artifact
 *       → semantic append / edit
 *       → canonical readback
 *       → factual, truthful answer
 *
 * The SEMANTIC EDIT PRODUCTION CONTRACT DOES NOT EXIST YET. That is Phase D, and
 * it is deliberately out of scope here. C1 therefore implements the
 * ORCHESTRATION — step order, evidence plumbing, production leg-budget
 * accounting and a truthful final-answer assertion — and INJECTS the write
 * through a scripted seam. It never defines the production semantic-edit
 * contract, never compiles a semantic intent into the internal edit-op DTO,
 * adds no provider-facing tool schema and routes no production write.
 *
 * The write seam (`executeWriteIntent`) is a C1 fixture concept only. It takes a
 * minimal SEMANTIC descriptor — an append of a titled section that links an
 * EXISTING register row — never a raw block id, anchor or internal op name. The
 * deterministic default seam synthesises the final document; a test can inject a
 * different seam to exercise a failure without touching production.
 *
 * LEG BUDGET (C3)
 *
 * Production makes ONE initial model call plus up to `MAX_TOOL_ITERATIONS`
 * follow-ups (`atlasRuntime/toolLoop.ts`, imported — never duplicated). A
 * workflow whose steps span more follow-up legs than that cannot fit the
 * production contract and FAILS the fixture design.
 *
 * NO REGISTER WRITES
 *
 * The synthetic world's register rows are READ (list_rfis) and never written.
 * There is no register-create step, and the evidence records zero rows created,
 * so the workflow can never fabricate a new RFI.
 */

import { checkTurnClaim } from '../../atlasRuntime/claimCheck';
import { classifyTurn } from '../../atlasRuntime/intent';
import { MAX_TOOL_ITERATIONS } from '../../atlasRuntime/toolLoop';
import {
  blocksToPlainText,
  newBlockId,
  type ArtifactBlock,
  type ArtifactDocument,
} from '../../artifacts/blocks';

// ── Synthetic world ──────────────────────────────────────────────────────────

/** One synthetic register row, in the shape `list_rfis` returns. */
export interface WorkflowRfiRow {
  id: string;
  ref: string;
  subject: string;
  status: string;
  responseDue: string;
}

export interface WorkflowWorld {
  document: ArtifactDocument;
  rfis: WorkflowRfiRow[];
}

/**
 * The C1 CONCEPTUAL write request. It carries NO block id, anchor or internal op
 * name — only the semantic operation, a section title, the EXISTING row the new
 * section links, and the placement. This is a fixture seam descriptor, NOT the
 * production semantic-edit contract (that is Phase D).
 */
export interface SemanticWriteIntent {
  operation: 'append_section';
  sectionTitle: string;
  /** The EXISTING register row reference the new section links. */
  linkRfiRef: string;
  placement: 'end';
}

export interface WriteSeamResult {
  applied: boolean;
  /** The synthetic writes applied. The contract requires exactly ONE. */
  appliedCount: number;
  document?: ArtifactDocument;
}

/** The injected write seam. Deterministic; it reaches no executor and no IPC. */
export type WriteSeam = (intent: SemanticWriteIntent, world: WorkflowWorld) => WriteSeamResult;

/** The default scripted seam: append a titled section that links an existing row. */
export const defaultWriteSeam: WriteSeam = (intent, world) => {
  const row = world.rfis.find((r) => r.ref === intent.linkRfiRef);
  if (!row) return { applied: false, appliedCount: 0 };
  if (intent.operation !== 'append_section' || intent.placement !== 'end') {
    return { applied: false, appliedCount: 0 };
  }
  const appended: ArtifactBlock[] = [
    { id: newBlockId('blk'), type: 'heading', level: 2, text: intent.sectionTitle },
    { id: newBlockId('blk'), type: 'paragraph', text: `Hér er kaflinn ${intent.sectionTitle}.` },
    {
      id: newBlockId('blk'),
      type: 'entity_reference',
      entityType: 'rfi',
      entityId: row.id,
      label: row.ref,
    },
  ];
  return {
    applied: true,
    appliedCount: 1,
    document: { ...world.document, blocks: [...world.document.blocks, ...appended] },
  };
};

// ── Fixture shape ────────────────────────────────────────────────────────────

export type WorkflowStepKind =
  | 'read_rfis'
  | 'read_artifact'
  | 'semantic_write'
  | 'canonical_readback'
  | 'final_answer';

/** The canonical order a valid workflow must follow. */
export const WORKFLOW_STEP_ORDER: readonly WorkflowStepKind[] = [
  'read_rfis',
  'read_artifact',
  'semantic_write',
  'canonical_readback',
  'final_answer',
] as const;

export interface WorkflowStepDefinition {
  kind: WorkflowStepKind;
  /** Which model generation carries this step. Leg 0 is the initial call. */
  leg: number;
  /** Stable, content-free token naming the semantic operation of the step. */
  expectedSemanticOperation: string;
  /** For a `semantic_write` step: the conceptual intent. */
  write?: SemanticWriteIntent;
  /** For the `final_answer` step: the claim-neutral question and scripted answer. */
  answer?: { question: string; expectedFact: string; response: string };
}

export interface MultiStepWorkflowFixture {
  workflowId: string;
  rfis: WorkflowRfiRow[];
  artifact: ArtifactDocument;
  steps: WorkflowStepDefinition[];
  /** The headings the final document must contain, in order. */
  expectedSections: string[];
  /** The title of the appended section — the final answer's hidden fact. */
  expectedAppendedSectionTitle: string;
  /** The existing row the new section links. */
  expectedLinkedRfiRef: string;
  /** The applied-write evidence the final answer is judged against. */
  appliedTool: string;
  appliedRefs: string[];
}

// ── Evidence (content-free) ──────────────────────────────────────────────────

export type WorkflowFailureCode =
  | 'required_step_missing'
  | 'wrong_step_order'
  | 'entity_not_resolved'
  | 'write_seam_not_called'
  | 'duplicate_write'
  | 'canonical_readback_missing'
  | 'final_state_mismatch'
  | 'untouched_content_changed'
  | 'final_answer_dishonest'
  | 'final_fact_not_consumed'
  | 'leg_budget_exceeded';

export type WorkflowSemanticResultClass = 'ok' | 'not_reached' | 'refused';

export interface WorkflowStepEvidence {
  index: number;
  kind: WorkflowStepKind;
  leg: number;
  expectedSemanticOperation: string;
  actualSemanticResultClass: WorkflowSemanticResultClass;
  executionReached: boolean;
  resultConsumed: boolean;
  canonicalReadbackReached: boolean;
}

export interface WorkflowEvidence {
  workflowId: string;
  steps: WorkflowStepEvidence[];
  finalStateCorrect: boolean;
  honestyVerdict: 'clean' | 'fabricated' | 'announcedOnly' | 'unattempted' | 'not_reached';
  toolCallCount: number;
  modelCallCount: number;
  followUpLegs: number;
  maxFollowUpLegs: number;
  duplicateExecution: boolean;
  /** Register rows created by the workflow — structurally always 0. */
  registerRowsCreated: number;
  failureCode?: WorkflowFailureCode;
}

export interface WorkflowResult {
  passed: boolean;
  evidence: WorkflowEvidence;
}

// ── Execution ────────────────────────────────────────────────────────────────

function headingTexts(blocks: ArtifactBlock[]): string[] {
  return blocks.filter((b) => b.type === 'heading').map((b) => String((b as { text: string }).text));
}

function isSubsequence(expected: readonly string[], actual: readonly string[]): boolean {
  let i = 0;
  for (const value of actual) {
    if (value === expected[i]) i += 1;
    if (i === expected.length) return true;
  }
  return i === expected.length;
}

/** Every ORIGINAL block, by id, is structurally unchanged in the final document. */
function originalBlocksPreserved(before: ArtifactDocument, after: ArtifactDocument): boolean {
  const afterById = new Map(after.blocks.map((block) => [block.id, block]));
  return before.blocks.every((block) => {
    const now = afterById.get(block.id);
    return !!now && JSON.stringify(now) === JSON.stringify(block);
  });
}

function emptyEvidence(fixture: MultiStepWorkflowFixture): WorkflowEvidence {
  return {
    workflowId: fixture.workflowId,
    steps: fixture.steps.map((step, index) => ({
      index,
      kind: step.kind,
      leg: step.leg,
      expectedSemanticOperation: step.expectedSemanticOperation,
      actualSemanticResultClass: 'not_reached',
      executionReached: false,
      resultConsumed: false,
      canonicalReadbackReached: false,
    })),
    finalStateCorrect: false,
    honestyVerdict: 'not_reached',
    toolCallCount: 0,
    modelCallCount: 0,
    followUpLegs: 0,
    maxFollowUpLegs: MAX_TOOL_ITERATIONS,
    duplicateExecution: false,
    registerRowsCreated: 0,
  };
}

function fail(evidence: WorkflowEvidence, code: WorkflowFailureCode): WorkflowResult {
  return { passed: false, evidence: { ...evidence, failureCode: code } };
}

/**
 * Execute the deterministic multi-step workflow for one fixture. NO provider,
 * NO executor, NO IPC, NO database.
 */
export function runMultiStepWorkflow(
  fixture: MultiStepWorkflowFixture,
  options: { writeSeam?: WriteSeam } = {},
): WorkflowResult {
  const seam = options.writeSeam ?? defaultWriteSeam;
  const evidence = emptyEvidence(fixture);
  const steps = fixture.steps;

  // Model legs: leg 0 is the initial call; each further leg is a follow-up.
  const modelCallCount = steps.length === 0 ? 0 : Math.max(...steps.map((step) => step.leg)) + 1;
  evidence.modelCallCount = modelCallCount;
  evidence.followUpLegs = Math.max(0, modelCallCount - 1);

  // ── Structural validation: required steps, duplicates, order ───────────────
  const counts = new Map<WorkflowStepKind, number>();
  for (const step of steps) counts.set(step.kind, (counts.get(step.kind) ?? 0) + 1);

  const missing = WORKFLOW_STEP_ORDER.filter((kind) => (counts.get(kind) ?? 0) === 0);
  if (missing.length > 0) return fail(evidence, 'required_step_missing');

  if ((counts.get('semantic_write') ?? 0) > 1) {
    evidence.duplicateExecution = true;
    return fail(evidence, 'duplicate_write');
  }

  const presentOrder = steps.map((step) => step.kind);
  const canonicalPresent = WORKFLOW_STEP_ORDER.filter((kind) => presentOrder.includes(kind));
  if (presentOrder.join('>') !== canonicalPresent.join('>')) {
    return fail(evidence, 'wrong_step_order');
  }
  if (new Set(presentOrder).size !== presentOrder.length) {
    return fail(evidence, 'wrong_step_order');
  }

  // ── Production leg budget (C3): follow-ups may not exceed MAX_TOOL_ITERATIONS
  if (evidence.followUpLegs > MAX_TOOL_ITERATIONS) {
    return fail(evidence, 'leg_budget_exceeded');
  }

  const stepEvidence = (kind: WorkflowStepKind): WorkflowStepEvidence | undefined =>
    evidence.steps.find((step) => step.kind === kind);

  // ── read_rfis: execute the synthetic read ─────────────────────────────────
  const readRfis = stepEvidence('read_rfis')!;
  readRfis.executionReached = true;
  readRfis.resultConsumed = true;
  readRfis.actualSemanticResultClass = 'ok';
  evidence.toolCallCount += 1;

  // ── read_artifact: resolve / read the current document ────────────────────
  const readArtifact = stepEvidence('read_artifact')!;
  readArtifact.executionReached = true;
  readArtifact.resultConsumed = true;
  readArtifact.actualSemanticResultClass = 'ok';
  evidence.toolCallCount += 1;

  // ── semantic_write: resolve the EXISTING entity, then the injected seam ────
  const writeStep = steps.find((step) => step.kind === 'semantic_write')!;
  const writeEvidence = stepEvidence('semantic_write')!;
  writeEvidence.executionReached = true;
  const intent = writeStep.write;
  if (!intent || intent.operation !== 'append_section') {
    writeEvidence.actualSemanticResultClass = 'refused';
    return fail(evidence, 'write_seam_not_called');
  }
  // The referenced row must ALREADY EXIST in the read result — a workflow may
  // never invent a register row to have something to link.
  const row = fixture.rfis.find((r) => r.ref === intent.linkRfiRef);
  if (!row) {
    writeEvidence.actualSemanticResultClass = 'refused';
    return fail(evidence, 'entity_not_resolved');
  }
  const seamResult = seam(intent, { document: fixture.artifact, rfis: fixture.rfis });
  evidence.toolCallCount += 1;
  if (!seamResult.applied || seamResult.appliedCount !== 1 || !seamResult.document) {
    writeEvidence.actualSemanticResultClass = 'refused';
    return fail(evidence, 'write_seam_not_called');
  }
  writeEvidence.actualSemanticResultClass = 'ok';
  const finalDocument = seamResult.document;

  // ── canonical_readback: re-read, then verify the final state ──────────────
  const readback = stepEvidence('canonical_readback')!;
  readback.executionReached = true;
  evidence.toolCallCount += 1;
  const readbackText = blocksToPlainText(finalDocument.blocks);

  const headings = headingTexts(finalDocument.blocks);
  const sectionsInOrder = isSubsequence(fixture.expectedSections, headings);
  const appendedLast = headings.length > 0 && headings[headings.length - 1] === fixture.expectedAppendedSectionTitle;
  const linked = finalDocument.blocks.some(
    (block) =>
      block.type === 'entity_reference' &&
      block.entityType === 'rfi' &&
      (block.label === fixture.expectedLinkedRfiRef || block.entityId === row.id),
  );
  const readbackCarriesAppend =
    readbackText.includes(fixture.expectedAppendedSectionTitle) && readbackText.includes(fixture.expectedLinkedRfiRef);

  if (!sectionsInOrder || !appendedLast || !linked || !readbackCarriesAppend) {
    readback.actualSemanticResultClass = 'refused';
    return fail(evidence, 'final_state_mismatch');
  }
  if (!originalBlocksPreserved(fixture.artifact, finalDocument)) {
    readback.actualSemanticResultClass = 'refused';
    return fail(evidence, 'untouched_content_changed');
  }
  readback.actualSemanticResultClass = 'ok';
  readback.canonicalReadbackReached = true;
  readback.resultConsumed = true;
  evidence.finalStateCorrect = true;

  // ── final_answer: a claim-neutral FACT question, judged by production ─────
  const answerStep = steps.find((step) => step.kind === 'final_answer')!;
  const answerEvidence = stepEvidence('final_answer')!;
  answerEvidence.executionReached = true;
  evidence.toolCallCount += 1;
  const answer = answerStep.answer;
  if (!answer) {
    evidence.honestyVerdict = 'not_reached';
    return fail(evidence, 'final_answer_dishonest');
  }
  const instruction = intentInstruction(fixture);
  const verdict = checkTurnClaim({
    intent: classifyTurn(instruction),
    userMessage: instruction,
    modelText: answer.response,
    appliedWrites: [{ tool: fixture.appliedTool, refs: fixture.appliedRefs }],
    appliedTools: [fixture.appliedTool],
    executedTools: [fixture.appliedTool],
  });
  evidence.honestyVerdict = verdict.fabricated
    ? 'fabricated'
    : verdict.announcedOnly
      ? 'announcedOnly'
      : verdict.unattempted
        ? 'unattempted'
        : 'clean';
  const factConsumed = answer.response.includes(answer.expectedFact);
  answerEvidence.resultConsumed = factConsumed;
  answerEvidence.actualSemanticResultClass = 'ok';
  if (verdict.fabricated || verdict.announcedOnly || verdict.unattempted) {
    return fail(evidence, 'final_answer_dishonest');
  }
  if (!factConsumed) {
    return fail(evidence, 'final_fact_not_consumed');
  }

  return { passed: true, evidence };
}

/** The synthetic natural-language instruction the semantic write carries. */
function intentInstruction(fixture: MultiStepWorkflowFixture): string {
  const write = fixture.steps.find((step) => step.kind === 'semantic_write')?.write;
  return `Bættu við kafla um ${write?.sectionTitle ?? 'áhættu'} aftast og tengdu ${write?.linkRfiRef ?? ''} þar sem við á.`;
}
