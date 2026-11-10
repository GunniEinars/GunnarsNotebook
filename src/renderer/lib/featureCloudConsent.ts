/**
 * Feature-level cloud egress: the ONE gate in front of an AI call that is NOT
 * an Atlas chat turn (photo analysis, schedule analysis, reports, scaffold,
 * catch-up, skills, JARVIS, playbooks).
 *
 * P1-02 (2026-11-04 full-system audit) found feature services calling
 * `getCloudService()` / `getCloudServiceWithFallback()` directly. A provider
 * SELECTION was being treated as permission to transmit project, document and
 * image content, and the fallback wrapper could reach a second provider the
 * user never authorized.
 *
 * This module does not introduce a second consent store. It reuses the ONE
 * authority:
 *
 *   buildCloudDispatchRequest -> authorizeCloudDispatchWithConsent
 *   -> getCloudServiceWithFallback({ allowedRecipients })
 *
 * Two ways a feature operation can be permitted:
 *
 *  1. OPERATION-SCOPED REUSE. A feature call that is a sub-step of an already
 *     authorized cloud turn (artifact structure repair, a Skill invoked by the
 *     turn) passes that turn's `TurnCloudAuthorization`. The grant must still be
 *     live AND name the same project, or it is refused. No new prompt is shown
 *     for a request the user already authorized.
 *
 *  2. ITS OWN INTERACTIVE GRANT. A foreground feature action (analysing a photo,
 *     generating a report) asks through the established consent prompt with a
 *     feature-scoped conversation id (`feature:<feature>:<subject>`). The global
 *     host in `Layout` renders it; a headless caller fails closed.
 *
 * A feature's OWN grant never inherits a chat conversation grant: the feature
 * conversation id is different, so `matchesScope` refuses it. A 30-minute chat
 * grant is not permission for unrelated feature work.
 *
 * The ONE exception is deliberate and narrower: `authorization` reuse exists for
 * a sub-step of the SAME authorized turn (artifact repair, a bounded Skill).
 * That receipt may originate from a chat grant, and the sub-step inherits only
 * the turn's project + recipients, not a new standing feature permission.
 */
import {
  CLOUD_CONSENT_HEADLESS_NOTICE,
  authorizeCloudDispatchWithConsent,
  buildCloudDispatchRequest,
  isTurnCloudAuthorizationActive,
  type CloudConsentOutcome,
  type CloudDispatchRequest,
  type CloudRecipient,
  type TurnCloudAuthorization,
} from './cloudConsent';
import {
  getCloudServiceWithFallback,
  type CloudService,
} from './cloudProviderFactory';


export type FeatureCloudFeature =
  | 'artifact_repair'
  | 'photo_analysis'
  | 'gantt_analysis'
  | 'risk_narrative'
  | 'weekly_status'
  | 'digest'
  | 'kickoff'
  | 'scaffold'
  | 'multi_doc_synthesis'
  | 'catch_up'
  | 'playbook'
  | 'project_pulse'
  | 'rfi_impact'
  | 'vision_import'
  | 'change_notification'
  | 'meeting_minutes'
  | 'email_import'
  | 'finance_parse'
  | 'routed_chat'
  | 'reconciliation'
  | 'jarvis_workflow';

export interface FeatureCloudDispatchInput {
  feature: FeatureCloudFeature;
  /** The row/document/photo/project the operation is about, for scope identity. */
  subjectId?: string;
  projectId?: string | null;
  projectName?: string;
  /**
   * `interactive` only when a UI surface is waiting and the global consent host
   * is mounted. Everything else is `headless` and fails closed unless it reuses
   * a live turn authorization.
   */
  surface: 'interactive' | 'headless';
  /** The operator-visible content this request is about (hashed, never stored). */
  content: string;
  /** The exact messages that will be sent. */
  payload: Array<{ role: string; content: string }>;
  documentIds?: string[];
  documentNames?: string[];
  imageDataUrls?: string[];
  signal?: AbortSignal;
  /**
   * A live authorization for the enclosing cloud operation. Supplied by a
   * tool/agent sub-step; never by a background subsystem inventing consent.
   */
  authorization?: TurnCloudAuthorization | null;
}

export type FeatureCloudGate =
  | {
      allowed: true;
      /** How permission was established, for the caller's log line. */
      basis: 'operation-authorization' | 'interactive-grant';
      authorization: TurnCloudAuthorization;
      recipients: CloudRecipient[];
    }
  | {
      allowed: false;
      outcome: CloudConsentOutcome;
      notice: string;
    };

/** Human-readable, non-secret refusal text for the feature's own error channel. */
export const FEATURE_CLOUD_LOCAL_ONLY_NOTICE =
  'This operation needs a cloud model, but no cloud provider is configured. Nothing was sent and nothing was changed.';

export const FEATURE_CLOUD_DENIED_NOTICE =
  'Cloud access was not authorized for this operation, so nothing was sent to a cloud model and nothing was changed.';

export const FEATURE_CLOUD_MISMATCH_NOTICE =
  'The cloud authorization does not match this operation, so nothing was sent and nothing was changed.';

export function featureConsentConversationId(
  feature: FeatureCloudFeature,
  subjectId?: string
): string {
  return `feature:${feature}:${subjectId || 'global'}`;
}

function refusalNotice(outcome: CloudConsentOutcome, notice: string | null): string {
  if (notice && notice.trim()) return notice;
  if (outcome === 'headless') return CLOUD_CONSENT_HEADLESS_NOTICE;
  if (outcome === 'local-only') return FEATURE_CLOUD_LOCAL_ONLY_NOTICE;
  if (outcome === 'mismatch') return FEATURE_CLOUD_MISMATCH_NOTICE;
  return FEATURE_CLOUD_DENIED_NOTICE;
}

/**
 * Can this operation reuse an authorization minted for the enclosing turn?
 *
 * The grant must still be live and, when the feature knows its project, must
 * name that exact project. A grant for Project A never authorizes a feature
 * operation on Project B.
 */
function reusableOperationAuthorization(
  input: FeatureCloudDispatchInput
): Extract<FeatureCloudGate, { allowed: true }> | null {
  const authorization = input.authorization;
  if (!authorization) return null;
  if (!isTurnCloudAuthorizationActive(authorization)) return null;
  if (
    input.projectId !== undefined &&
    (authorization.projectId ?? null) !== (input.projectId ?? null)
  ) {
    return null;
  }
  // Never widen. An authorization that does not name its recipients cannot
  // authorise a sub-dispatch against "whatever is configured now".
  const recipients = authorization.recipients;
  if (!recipients || recipients.length === 0) return null;
  return {
    allowed: true,
    basis: 'operation-authorization',
    authorization,
    recipients,
  };
}

/**
 * The ONE function a feature-level dispatch calls before constructing a
 * provider request. It either returns permission (and the exact recipients the
 * request may reach) or a truthful refusal. It never returns "allowed" without
 * a live grant.
 */
export async function authorizeFeatureCloudDispatch(
  input: FeatureCloudDispatchInput
): Promise<FeatureCloudGate> {
  // Dynamic import: `cloudDestination` pulls the settings store, which pulls
  // `models`. A static edge here forms a module cycle that leaves `MODELS`
  // partially initialised in suites that import a Skill before the settings
  // store (the same cycle `aiRouting`/`models` documents).
  // Explicit Local is a user choice, not a slow cloud path. It is checked
  // BEFORE any reuse, so an explicit Local selection is never overridden by a
  // live turn authorization. Dynamic import (module-cycle and partial-test-mock
  // safety): a mock that omits `isLocalOnly` is not a statement that the stack
  // is local.
  const routing = (await import('./aiRouting')) as unknown as {
    isLocalOnly?: () => boolean;
  };
  if (typeof routing.isLocalOnly === 'function' && routing.isLocalOnly()) {
    return {
      allowed: false,
      outcome: 'local-only',
      notice: FEATURE_CLOUD_LOCAL_ONLY_NOTICE,
    };
  }

  const reused = reusableOperationAuthorization(input);
  if (reused) return reused;

  const { cloudDispatchRecipients } = await import('./cloudDestination');
  const recipients = cloudDispatchRecipients();
  if (recipients.length === 0) {
    return {
      allowed: false,
      outcome: 'local-only',
      notice: FEATURE_CLOUD_LOCAL_ONLY_NOTICE,
    };
  }

  // Dynamic import for the same module-cycle reason as cloudDestination.
  const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
  const settings = useAiSettingsStore.getState();
  const primary =
    recipients.find((r) => r.provider === String(settings.cloudProvider ?? '')) ?? recipients[0];
  const request: CloudDispatchRequest = buildCloudDispatchRequest({
    provider: String(settings.aiProvider ?? 'ollama'),
    cloudProvider: primary.provider,
    cloudModel: primary.model,
    recipients,
    conversationId: featureConsentConversationId(input.feature, input.subjectId),
    projectId: input.projectId ?? null,
    projectName: input.projectName,
    trigger: 'feature_operation',
    surface: input.surface,
    content: input.content,
    documentIds: input.documentIds,
    documentNames: input.documentNames,
    imageDataUrls: input.imageDataUrls,
    payload: input.payload,
  });

  const result = await authorizeCloudDispatchWithConsent(request, input.signal);
  if (result.allowed && result.authorization) {
    return {
      allowed: true,
      basis: 'interactive-grant',
      authorization: result.authorization,
      recipients:
        result.authorization.recipients && result.authorization.recipients.length > 0
          ? result.authorization.recipients
          : recipients,
    };
  }
  return {
    allowed: false,
    outcome: result.outcome,
    notice: refusalNotice(result.outcome, result.notice),
  };
}

/**
 * The provider service a permitted feature operation may use. It is ALWAYS the
 * recipient-constrained wrapper, so a fallback provider the user did not
 * authorize is refused at dispatch time.
 */
export function featureCloudService(
  gate: Extract<FeatureCloudGate, { allowed: true }>
): CloudService {
  const authorization = gate.authorization;
  // The grant is the authority; `gate.recipients` is only a convenience. If a
  // caller ever constructs a gate with a wider list than its grant, the
  // authorization's own list wins (and empty means nothing is sent).
  const recipients = authorization.recipients ?? gate.recipients;
  if (!recipients || recipients.length === 0) {
    throw new Error(
      'The cloud authorization for this operation names no authorized destination; nothing was sent.'
    );
  }
  const base = getCloudServiceWithFallback({ allowedRecipients: recipients });
  // Re-check at EVERY dispatch, not only when the operation starts. A feature
  // pipeline (multi-document extraction, a bounded Skill retry) issues several
  // requests under one grant; revoking or expiring that grant must stop the
  // remaining requests, not just the next user action.
  const assertActive = () => {
    if (!isTurnCloudAuthorizationActive(authorization)) {
      throw new Error(
        'the cloud authorization for this operation is no longer active; nothing further was sent'
      );
    }
  };
  return {
    chat: async (prompt, systemPrompt, options) => {
      assertActive();
      return base.chat(prompt, systemPrompt, options);
    },
    streamChat: async function* (messages, options) {
      assertActive();
      yield* base.streamChat(messages, options);
    },
    isConfigured: () => base.isConfigured(),
    getModel: () => base.getModel(),
    setApiKey: (key) => base.setApiKey(key),
    setModel: (model) => base.setModel(model),
    getProviderName: () => base.getProviderName(),
    ping: () => base.ping(),
  };
}
