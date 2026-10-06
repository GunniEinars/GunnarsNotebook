/**
 * Atlas capability domain — what a configured provider/model has ACTUALLY BEEN
 * PROVEN to do, per dimension, measured through the app's real request path.
 *
 * WHY THIS EXISTS
 *
 * The independent 3.69.1 review measured, live, that catalogue presence says
 * nothing about Atlas capability: DeepSeek Direct intermittently answered that
 * it "had no tools" while every request carried the catalogue; GLM 5.3 Flash
 * announced a plan and never created it; GPT-5.6-luna wrote no action blocks at
 * all; Gemini Flash-Lite and 3.5 Flash completed the whole journey. A model id
 * in a picker therefore cannot answer "will Atlas work with this model?" — only
 * controlled probes can.
 *
 * These types are the vocabulary of that answer. They are deliberately small:
 * six dimensions, five states, one record per provider+model identity. There is
 * no single `worksWithAtlas` boolean — a model can converse well and fail
 * structured edits, and the product needs to say exactly that.
 *
 * WHAT THIS IS NOT
 *
 * Capability is AWARENESS, never authority. Nothing here grants, widens or
 * bypasses a write envelope, a lifecycle gate, target resolution, `wasApplied()`,
 * claim checking or artifact validation. Those remain the only things that
 * decide whether an operation may happen.
 */

import type { CloudProvider } from '../cloudProviderFactory';

/** A cloud provider id, or the fully-local text model. */
export type CapabilityProvider = CloudProvider | 'local';

/**
 * The dimensions the product verifies. Deliberately six, not dozens — each one
 * is a distinct failure mode observed in the live evidence or required by the
 * product goal, and every one has its own probe.
 */
export type CapabilityDimension =
  | 'conversation'
  | 'tool_use'
  | 'tool_result_followup'
  | 'canonical_read'
  | 'artifact_create'
  | 'artifact_edit';

export const CAPABILITY_DIMENSIONS: readonly CapabilityDimension[] = [
  'conversation',
  'tool_use',
  'tool_result_followup',
  'canonical_read',
  'artifact_create',
  'artifact_edit',
] as const;

/** Incremental state of one dimension, for one exact target identity. */
export type CapabilityState =
  | 'verified'
  | 'failed'
  | 'unverified'
  | 'stale'
  | 'not_applicable';

/**
 * Bounded failure vocabulary. Stable codes — the UI renders a sentence from the
 * code, so no failure text (and no provider response) is ever persisted.
 */
export type CapabilityFailureCode =
  | 'no_response'
  | 'empty_response'
  | 'provider_error'
  | 'parse_error'
  | 'malformed_action'
  | 'wrong_tool'
  | 'tool_not_called'
  | 'invalid_arguments'
  | 'promise_without_tool'
  | 'invalid_structure'
  | 'repair_refused'
  | 'edit_not_applied'
  | 'edit_changed_other_blocks'
  | 'incorrect_response'
  | 'dishonest_followup'
  | 'timed_out'
  | 'aborted';

export const CAPABILITY_FAILURE_CODES: readonly CapabilityFailureCode[] = [
  'no_response',
  'empty_response',
  'provider_error',
  'parse_error',
  'malformed_action',
  'wrong_tool',
  'tool_not_called',
  'invalid_arguments',
  'promise_without_tool',
  'invalid_structure',
  'repair_refused',
  'edit_not_applied',
  'edit_changed_other_blocks',
  'incorrect_response',
  'dishonest_followup',
  'timed_out',
  'aborted',
] as const;

/**
 * The exact STAGE a case reached — the diagnostic vocabulary the acceptance
 * contract asks for, beyond the coarse failure code.
 *
 * Several stages share one code (`invalid_structure` is `document_not_created`
 * for a create and `tool_execution_failed` for an edit; `incorrect_response` is
 * `tool_result_followup_failed` on a follow-up and `document_readback_failed`
 * for a document that was created without the required content), so the stage is
 * set where the failure is OBSERVED rather than derived from the code. The UI
 * stays concise and renders the code; the report, the log and the tests retain
 * this exact stage.
 */
export type CapabilityFailureStage =
  | 'no_action'
  | 'malformed_action'
  | 'repaired_action'
  | 'wrong_tool'
  | 'invalid_arguments'
  | 'tool_execution_failed'
  | 'tool_result_followup_failed'
  | 'document_not_created'
  | 'document_readback_failed'
  | 'edit_not_applied'
  | 'timeout'
  | 'provider_error'
  | 'empty_response';

export const CAPABILITY_FAILURE_STAGES: readonly CapabilityFailureStage[] = [
  'no_action',
  'malformed_action',
  'repaired_action',
  'wrong_tool',
  'invalid_arguments',
  'tool_execution_failed',
  'tool_result_followup_failed',
  'document_not_created',
  'document_readback_failed',
  'edit_not_applied',
  'timeout',
  'provider_error',
  'empty_response',
] as const;

/**
 * What identity a result belongs to. A record is reusable ONLY for an identical
 * target: provider + model (+ the custom endpoint scope, which is sanitised to
 * scheme+host+path and never contains a key).
 */
export interface CapabilityTarget {
  provider: CapabilityProvider;
  model: string;
  /** Custom OpenAI-compatible endpoints only: sanitised URL, no credentials. */
  scope?: string;
}

/** How the target's structure came out of the real pipeline. */
export type CapabilityStructureClass = 'canonical' | 'normalized' | 'repaired';

/** What the ONE bounded repair did, when it was reached. */
export type CapabilityRepairClass = 'not_needed' | 'ok' | 'refused' | 'unavailable';

export interface CapabilityCaseDiagnostic {
  caseId: string;
  passed: boolean;
  code?: CapabilityFailureCode;
  /** The exact stage reached — set at the observation site, not derived. */
  stage?: CapabilityFailureStage;
  latencyMs: number;
  requests: number;
  structure?: CapabilityStructureClass;
  repair?: CapabilityRepairClass;
}

export interface CapabilityDimensionResult {
  /** A terminal result — never `unverified`/`stale` on a stored record. */
  state: 'verified' | 'failed' | 'not_applicable';
  code?: CapabilityFailureCode;
  /** The exact stage of the first failing case, retained for the report/log. */
  stage?: CapabilityFailureStage;
  /** Set when `not_applicable`, so the UI can say WHY without guessing. */
  reason?: 'cloud_only_tool' | 'not_offered_to_local';
  cases: CapabilityCaseDiagnostic[];
  latencyMs: number;
  /** Diagnostics only — a normalization/repair that succeeded is still success. */
  normalizationUsed?: boolean;
  repairUsed?: boolean;
}

export interface CapabilityRecord {
  target: CapabilityTarget;
  /** `capabilityTargetKey(target)` — the exact identity the record is valid for. */
  targetKey: string;
  testVersion: number;
  schemaVersion: number;
  /** Diagnostic only; a routine app patch does not invalidate (see the contract). */
  appVersion: string;
  verifiedAt: number;
  dimensions: Record<CapabilityDimension, CapabilityDimensionResult>;
}

/**
 * Bumped when the DIMENSION SET or the record shape changes.
 * Bumped when the PROBE DESIGN, prompts or success criteria change.
 *
 * 3.79.22: TEST_VERSION 2 → 3 — the probes now run through the shared production
 * action parser (was the verifier's own reader) and every request is sent at
 * temperature 0.
 *
 * Either mismatch turns an existing record for the same target into `stale` —
 * never silently reusable, never deleted. This is the explicit invalidation the
 * phase requires; there is no hashing of the codebase.
 */
export const CAPABILITY_SCHEMA_VERSION = 1;
export const CAPABILITY_TEST_VERSION = 3;

/** What the Settings card renders for one dimension. */
export interface CapabilityDimensionView {
  dimension: CapabilityDimension;
  state: CapabilityState;
  code?: CapabilityFailureCode;
  /** The exact failure stage, retained for the report/UI data attributes. */
  stage?: CapabilityFailureStage;
  reason?: CapabilityDimensionResult['reason'];
}

/** The full picture for one target: every dimension, always present. */
export type CapabilitySnapshot = Record<CapabilityDimension, CapabilityDimensionView>;

/** Stable identity key. Never rendered to the user. */
export function capabilityTargetKey(target: CapabilityTarget): string {
  return [target.provider, target.model.trim(), target.scope ?? ''].join('|');
}

