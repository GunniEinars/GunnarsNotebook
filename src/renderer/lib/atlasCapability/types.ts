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
import type { RepairCode } from '../artifacts/repair';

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
  /**
   * Bounded, CONTENT-FREE observability (3.79.22 follow-up). None of these ever
   * carries a prompt or a reply body: only counts, provider reasons, tool NAMES
   * and stable codes, so an empty/failed live run can be diagnosed from the
   * report without the report holding any user or document text.
   */
  /** The provider's own explanation for a 200 that carried nothing usable. */
  diagnostic?: string;
  /** The candidate's `finishReason` (Gemini), when the provider reported one. */
  finishReason?: string;
  /** The prompt-level block reason (Gemini `promptFeedback.blockReason`), if any. */
  blockReason?: string;
  /** How many candidates the provider returned — 0 is a distinct shape. */
  candidateCount?: number;
  /** The ONE real production tool this case required, when it required one. */
  expectedTool?: string;
  /** The tool NAMES the parser actually read from the reply — never args or text. */
  actualTools?: string[];
  /** Length in characters of the model's reply text — never the text itself. */
  responseChars?: number;
  /**
   * The provider's OWN reported response model, exactly as reported (3.79.28).
   * Omitted when the provider stated none. Bounded, non-sensitive metadata —
   * never a prompt, a reply body or a credential.
   */
  providerModel?: string;
  /** The provider's own generation/response id, when it reported one. */
  providerGenerationId?: string;
  /**
   * Whether this leg's provider identity could be CONFIRMED against the target
   * model. `unverified` means the provider reported no model (a stream may omit
   * it) — never manufactured from the requested model. `mismatch` means the
   * provider named a DIFFERENT model, and the result is disclosed as that
   * model's, not the configured one.
   */
  providerIdentity?: CapabilityProviderIdentity;
  /**
   * Provider-reported completion tokens for the leg that produced this case,
   * when the transport surfaced them (3.79.23). Diagnostic only — never a prompt
   * or a reply body.
   */
  completionTokens?: number;
  /** Provider-reported reasoning tokens inside `completionTokens`, when surfaced. */
  reasoningTokens?: number;
  /**
   * The effort the transport ACTUALLY sent for this leg (3.79.31), after the
   * ONE policy resolved it. `null`/absent means the route sent no effort field.
   */
  effectiveReasoning?: string | null;
  /**
   * Character count of thinking-mode content the provider streamed. Content-free
   * evidence that a thinking request really thought; never the text itself.
   */
  reasoningChars?: number;
  /** The exact `RepairCode` the ONE bounded structural repair returned, if it ran. */
  repairCode?: RepairCode;
  /** Did the probe EXECUTE the parsed action against its synthetic world? */
  executionReached?: boolean;
  /** Did the probe read the executed result back and find the expected fact? */
  readbackReached?: boolean;
  /**
   * Which tool CHANNEL actually dispatched for this case (3.79.23): `native`
   * when a provider-native tool call was normalised and won precedence,
   * `textual` when the ```action protocol dispatched, `none` when neither did.
   * Diagnostic only — never a prompt, an argument value or a reply body.
   */
  toolChannel?: CapabilityToolChannel;
  /**
   * Which channel the ARTIFACT create/edit call used (3.79.23 native artifact
   * path): `native` when a provider-native `create_artifact`/`edit_artifact` was
   * normalized and won precedence, `textual` when the ```action block drove it,
   * `none` when neither did. The artifact dimensions record this per case so the
   * report states, unambiguously, whether the document path was native or
   * textual — never inferring it from the route.
   */
  artifactChannel?: CapabilityToolChannel;
  /** The provider-native tool-call id, when the native channel dispatched. */
  toolCallId?: string;
  /**
   * Names of textual MUTATIONS that conflicted with a native call and were NOT
   * executed (native wins, exactly once). Names only — never arguments or text.
   */
  conflictingTextualTools?: string[];
  /** How many raw native calls the provider emitted before the Atlas gate filtered them. */
  nativeToolCallsSeen?: number;
  /** Names the Atlas gate rejected — names only, never arguments or text. */
  rejectedToolNames?: string[];
  /** The route capability this case ran under, so a textual result is attributable. */
  routeCapability?: CapabilityToolCapability;
  /** How many native schemas were sent on the wire for this case. */
  nativeSchemasSent?: number;
  /** Did the follow-up answer consume the executed tool result (the hidden fact)? */
  toolResultConsumed?: boolean;
}

/** How a tool call actually reached the app for one case. */
export type CapabilityToolChannel = 'native' | 'textual' | 'none';

/**
 * Whether the provider named the model that answered (3.79.28).
 *
 * `verified`  — every leg that could report identity named the target model.
 * `mismatch`  — at least one leg named a DIFFERENT model; the record must
 *               disclose that model rather than attributing the result to the
 *               configured one.
 * `unverified` — at least one leg reported no model at all (a stream may omit
 *               it). The result may still be valid, but it is not confirmed to
 *               have come from the named target.
 */
export type CapabilityProviderIdentity = 'verified' | 'unverified' | 'mismatch';

/** The effective route's published provider-native tool capability. */
export type CapabilityToolCapability = 'supported' | 'unsupported' | 'unknown';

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
  /**
   * The reasoning effort the run was pinned to (3.79.23). `null` requested means
   * the route's own default. Optional so pre-3.79.23 records stay readable;
   * model qualification and auto-reasoning qualification are deliberately
   * separate, so a record always states the FIXED level it measured.
   */
  reasoning?: { requested: string | null; effective: string | null };
  /**
   * The EFFECTIVE route's published provider-native tool capability that the run
   * measured under (3.79.23). Optional so pre-3.79.23 records stay readable; a
   * `supported` route records `native` tool channels, everything else records
   * `textual` — the honest answer to "which protocol did this model use?".
   */
  routeCapability?: CapabilityToolCapability;
  /** The native schema count sent for the primary tool/read case, 0 on a textual route. */
  nativeSchemasSent?: number;
  /**
   * Aggregate provider identity for the run (3.79.28), so a verified result can
   * never be silently attributed to a different model. Optional so pre-3.79.28
   * records stay readable.
   */
  providerIdentity?: CapabilityProviderIdentity;
  /** The distinct provider-reported model ids seen, bounded to three. */
  providerModels?: string[];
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
 * 3.79.22 follow-up: TEST_VERSION 3 → 4 — the generic `tool_use` case no longer
 * uses the synthetic `read_probe_fact`; it now exercises a REAL read-only
 * production tool (`list_risks`) that the probe executes in its synthetic world,
 * which changes both the probe design and its success criteria.
 *
 * 3.79.23: TEST_VERSION 4 → 5 — the `read-rfis` case no longer asks for a count
 * the workspace snapshot already states ("RFIs (4 total)"); it asks for the
 * EARLIEST RESPONSE DEADLINE, a field only the executed `list_rfis` result
 * carries. The probe design and its success criterion both changed.
 *
 * 3.79.23 (hybrid tool protocol): TEST_VERSION 5 → 6 — the runner now measures
 * the SAME capability-driven hybrid protocol production uses (runtime commit
 * a74a331): on a route whose live metadata supports native tool calling it SENDS
 * the authorized Atlas schemas, reads provider-native `tool_calls`, applies the
 * app's own normalization/precedence and continues via the provider-native
 * tool-result contract; on an unsupported/unknown route it keeps the textual
 * ```action protocol. The measured contract changed, so every pre-3.79.23 record
 * for the same target goes `stale` rather than being silently reused.
 *
 * 3.79.23 (native artifact path): TEST_VERSION 6 → 7 — the ARTIFACT create/edit
 * cases no longer run textual-only. On a native-capable route the runner sends
 * production's TARGETED document schemas (`selectDocumentTools`) with the native
 * dispatch instruction, reads a provider-native `create_artifact`/`edit_artifact`,
 * continues on the provider's own tool-result contract, and records the artifact
 * channel per case; an unsupported/unknown route keeps the textual document path.
 * Both channels still go through the SAME pure normalization/validation/repair
 * pipeline. The measured contract changed again, so prior records go `stale`.
 *
 * 3.79.23 (production-parity correction): TEST_VERSION 7 → 8 — two instrument
 * fidelity gaps closed, changing both the probe design AND the success criteria:
 *   • `tool_use` / `canonical_read` no longer require exact fixture-ID equality
 *     of `projectId`; the reference is resolved with PRODUCTION's own resolver
 *     (`resolveWriteTarget`), so a project NAME that production accepts now
 *     passes and an unresolvable/ambiguous reference still fails. A record
 *     measured under the exact-ID rule is not comparable.
 *   • the artifact grounding loop now runs production's OWN leg budget
 *     (`atlasRuntime/toolLoop.ts`, `MAX_TOOL_ITERATIONS`) instead of one leg
 *     fewer, so a `read → read → write` workflow production completes is no
 *     longer false-negatived.
 * Historical run0/run1/run2/pre-write-contract evidence stays preserved under
 * TEST_VERSION 7; the mismatch turns it `stale`, never deletes or reinterprets it.
 *
 * Either mismatch turns an existing record for the same target into `stale` —
 * never silently reusable, never deleted. This is the explicit invalidation the
 * phase requires; there is no hashing of the codebase.
 */
export const CAPABILITY_SCHEMA_VERSION = 1;
/**
 * 9 — the document probes now carry production's `documentTurn` flag, so their
 * advertised native schemas include the artifact tool the prompt requires.
 * Version 8 records measured a probe defect (edit_artifact missing from the
 * edit-paragraph tool set) and must not be reused.
 */
export const CAPABILITY_TEST_VERSION = 9;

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

