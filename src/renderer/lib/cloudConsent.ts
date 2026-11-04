/**
 * Cloud-content authorization â€” the ONE gate in front of an Atlas cloud call.
 *
 * The independent B2 acceptance found that Hybrid could route a turn to the
 * local model and then, on a first-token timeout, silently send the prepared
 * messages to the cloud. The selected provider was treated as consent for
 * content the user had never seen leave the machine. This module replaces that
 * assumption with an explicit, scoped, content-bound authorization.
 *
 * Rules, each load-bearing:
 *
 *  - Every cloud dispatch asks FIRST. `authorizeCloudDispatch` is synchronous
 *    and has no side effect; it can only return an existing grant or a
 *    requirement for consent. No provider request is constructed before it.
 *  - A grant is bound to the configured provider, the cloud provider and model,
 *    the conversation, the project, and â€” for a one-request grant â€” the actual
 *    user content and the prepared payload digest. A different project,
 *    conversation, message or document set does not match.
 *  - A one-request grant exists so the SAME content can be retried (a local
 *    timeout, a provider retry, a Stop then resend) without asking again. A
 *    conversation grant is the explicit broad scope the user can choose when
 *    they do not want to be asked for every turn.
 *  - Missing, mismatched, expired or revoked authorization fails CLOSED. The
 *    only path that sends is one that matched a live grant at dispatch time.
 *  - Grants live in memory only. A restart, a reload, or a crash clears them;
 *    consent is never silently inherited across sessions.
 *  - A denial revokes the conversation grant for that scope. Changing your mind
 *    cannot leave a broader grant standing behind the denial.
 *
 * The module stores NO message text, document text or image bytes: a pending
 * request carries hashes, counts and the project label only. That is enough to
 * render an honest consent prompt and to verify the payload at dispatch.
 */

export type CloudConsentTrigger =
  | 'cloud_route'
  | 'force_cloud'
  | 'local_timeout'
  | 'local_error'
  | 'history_compression'
  | 'vision'
  | 'follow_up'
  | 'communications_analysis'
  | 'meeting_extraction'
  | 'feature_operation';

/**
 * `background` is not a UI surface. It is the ONE explicit opt-in a background
 * subsystem (the communications watcher) uses to mint a request-scoped grant
 * for its own batch. It can never open a prompt and it can never be used by a
 * chat turn: `authorizeCloudDispatchWithConsent` treats it as headless.
 */
export type CloudConsentSurface = 'interactive' | 'headless' | 'background';

/**
 * One actual recipient of transmitted content: the provider, the model id and
 * the endpoint identity. A grant is bound to the exact list, so a fallback
 * provider, a changed model or a changed custom-endpoint URL cannot inherit an
 * authorization given for a different destination.
 */
export interface CloudRecipient {
  provider: string;
  model: string;
  endpoint: string;
}

export interface CloudDispatchRequest {
  /** The configured provider (`ollama`, `hybrid`, `openrouter`). */
  provider: string;
  /** The selected cloud provider (`openrouter`, `gemini`, `deepseek`, â€¦). */
  cloudProvider: string;
  /** The selected cloud model id. */
  cloudModel: string;
  /**
   * Primary first, then every configured cloud fallback that this request may
   * use. Empty means no cloud destination is authorized.
   */
  recipients: CloudRecipient[];
  conversationId: string;
  projectId: string | null;
  /** Human-readable project label for the consent prompt. */
  projectName?: string;
  trigger: CloudConsentTrigger;
  surface: CloudConsentSurface;
  /** Hash of the user content + scope (never the content itself). */
  contentFingerprint: string;
  /** Hash of the exact prepared messages + images. */
  payloadDigest: string;
  documentCount: number;
  imageCount: number;
  /** Messaging item(s) this dispatch covers (a communications batch). */
  messageCount?: number;
  /** Tool results added since the operator's original request (a follow-up). */
  toolResultCount?: number;
}

export interface CloudConsentGrant {
  id: string;
  scope: 'request' | 'conversation';
  provider: string;
  cloudProvider: string;
  cloudModel: string;
  recipients: CloudRecipient[];
  conversationId: string;
  projectId: string | null;
  contentFingerprint: string;
  payloadDigest: string;
  createdAt: number;
  expiresAt: number;
}

/**
 * The exact scope a grant must match to be the permission a real cloud
 * dispatch would use. These are the fields `matchesScope` compares, so a
 * read-only view (the chat indicator) and the gate cannot drift apart: both
 * ask the same predicate with the same live values.
 */
export interface CloudGrantScope {
  provider: string;
  cloudProvider: string;
  cloudModel: string;
  recipients: CloudRecipient[];
  conversationId: string;
  projectId: string | null;
}

/**
 * A READ-ONLY snapshot of one live conversation-scoped grant. It deliberately
 * carries no content hash, payload digest or credential: the indicator reflects
 * authority, it never becomes a source of it.
 */
export interface ActiveConversationGrant {
  id: string;
  provider: string;
  cloudProvider: string;
  cloudModel: string;
  recipients: CloudRecipient[];
  conversationId: string;
  projectId: string | null;
  createdAt: number;
  expiresAt: number;
}

export interface PendingCloudConsent {
  id: string;
  request: CloudDispatchRequest;
  createdAt: number;
  expiresAt: number;
}

export interface TurnCloudAuthorization {
  grantId: string;
  scope: 'request' | 'conversation';
  provider: string;
  cloudProvider: string;
  cloudModel: string;
  /**
   * The project the grant was given for. A cloud turn may only execute and
   * transmit rows from this project; `undefined` keeps legacy callers working,
   * `null` means an explicit portfolio/no-project scope.
   */
  projectId?: string | null;
  /** The exact providers/models/endpoints the grant covers. */
  recipients?: CloudRecipient[];
}

export type CloudConsentOutcome =
  | 'granted-request'
  | 'granted-conversation'
  | 'denied'
  | 'cancelled'
  | 'timed-out'
  | 'superseded'
  | 'headless'
  | 'local-only'
  | 'mismatch';

export interface CloudConsentAudit {
  trigger: CloudConsentTrigger;
  outcome: CloudConsentOutcome;
  provider: string;
  cloudProvider: string;
  projectId: string | null;
  grantScope?: 'request' | 'conversation';
  /** First 12 hex chars of the content binding, for correlation only. */
  contentId?: string;
}

export type CloudAuthorizationDecision =
  | {
      allowed: true;
      reason: 'request-grant' | 'conversation-grant';
      grantId: string;
      scope: 'request' | 'conversation';
    }
  | {
      allowed: false;
      reason: 'no-grant' | 'local-only';
      requiresConsent: boolean;
    };

export interface CloudConsentResolution {
  granted: boolean;
  reason: Exclude<CloudConsentOutcome, 'local-only' | 'mismatch' | 'headless'>;
}

/** A one-request grant survives the turn's retries; it is not a session grant. */
export const REQUEST_GRANT_TTL_MS = 30 * 60_000;
/** The explicit broad scope the user can choose instead of being asked again. */
export const CONVERSATION_GRANT_TTL_MS = 30 * 60_000;
/** How long a visible consent prompt waits before it fails closed. */
export const PENDING_CONSENT_TTL_MS = 5 * 60_000;

/** How long a background subsystem's batch grant lives. Short and bounded. */
export const BACKGROUND_GRANT_TTL_MS = 5 * 60_000;

/**
 * History compression sends the WHOLE thread. A one-request grant authorized a
 * single payload, not that, so only an explicit conversation scope qualifies —
 * whatever the payload digest happens to be.
 */
export function mayCompressHistoryInCloud(
  decision: CloudAuthorizationDecision | null | undefined
): boolean {
  return decision?.allowed === true && decision.scope === 'conversation';
}

export const CLOUD_CONSENT_HEADLESS_NOTICE =
  'This request needs your authorization to use the cloud model, but this surface cannot ask for it. ' +
  'Nothing was sent to the cloud model and nothing was changed.';

export const CLOUD_CONSENT_DENIED_NOTICE =
  'You chose to keep this request local. Nothing was sent to the cloud model and nothing was changed.';

export const CLOUD_CONSENT_EXPIRED_NOTICE =
  'The cloud authorization request expired before it was answered, so nothing was sent to the cloud model ' +
  'and nothing was changed.';

export const CLOUD_CONSENT_MISMATCH_NOTICE =
  'The cloud authorization did not match this request, so nothing was sent to the cloud model and nothing was changed.';

const grants = new Map<string, CloudConsentGrant>();
const pendingById = new Map<string, PendingCloudConsent>();
const pendingByConversation = new Map<string, string>();
const waiters = new Map<string, (resolution: CloudConsentResolution) => void>();
const listeners = new Set<() => void>();

let nowFn: () => number = () => Date.now();
let requestSeq = 0;

function now(): number {
  return nowFn();
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* a listener must never break the gate */
    }
  }
}

/**
 * Deterministic, dependency-free hash. This is a consent binding, not a
 * cryptographic authenticator: it only has to make an accidental mismatch
 * detectable and an intentional re-binding visible.
 */
export function hashConsentText(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + 0x9e3779b9) | 0;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}

export interface BuildCloudDispatchRequestInput {
  provider: string;
  cloudProvider: string;
  cloudModel: string;
  /**
   * The actual destinations. Production always supplies `cloudDispatchRecipients()`.
   * The default is the primary only, so a pure test (or a caller that has not
   * adopted fallbacks) can never silently authorize an extra recipient.
   */
  recipients?: CloudRecipient[];
  conversationId: string;
  projectId?: string | null;
  projectName?: string;
  trigger: CloudConsentTrigger;
  surface: CloudConsentSurface;
  /** The operator's actual content, never a composed system prompt. */
  content: string;
  documentIds?: string[];
  documentNames?: string[];
  imageDataUrls?: string[];
  knowledgeBaseId?: string;
  artifactId?: string;
  messageCount?: number;
  toolResultCount?: number;
  /** The exact messages that will be sent (before a deterministic heavy rewrite). */
  payload: Array<{ role: string; content: string }>;
  /** The heavy-tier rewrite changes the user message; it is part of the payload. */
  heavy?: boolean;
}

export function buildCloudDispatchRequest(
  input: BuildCloudDispatchRequestInput
): CloudDispatchRequest {
  const imageDigests = (input.imageDataUrls ?? []).map(hashConsentText);
  const recipients = normalizeRecipients(
    input.recipients ?? [
      {
        provider: input.cloudProvider,
        model: input.cloudModel,
        endpoint: input.cloudProvider,
      },
    ]
  );
  const contentFingerprint = hashConsentText(
    JSON.stringify({
      v: 2,
      provider: input.provider,
      cloudProvider: input.cloudProvider,
      cloudModel: input.cloudModel,
      recipients,
      conversationId: input.conversationId,
      projectId: input.projectId ?? null,
      content: input.content,
      documentIds: input.documentIds ?? [],
      documentNames: input.documentNames ?? [],
      imageDigests,
      knowledgeBaseId: input.knowledgeBaseId ?? null,
      artifactId: input.artifactId ?? null,
    })
  );
  const payloadDigest = hashConsentText(
    JSON.stringify({
      v: 2,
      heavy: input.heavy === true,
      messages: input.payload.map((m) => [m.role, m.content]),
      imageDigests,
    })
  );
  return {
    provider: input.provider,
    cloudProvider: input.cloudProvider,
    cloudModel: input.cloudModel,
    recipients,
    conversationId: input.conversationId,
    projectId: input.projectId ?? null,
    projectName: input.projectName,
    trigger: input.trigger,
    surface: input.surface,
    contentFingerprint,
    payloadDigest,
    documentCount: (input.documentIds ?? []).length,
    imageCount: (input.imageDataUrls ?? []).length,
    ...(input.messageCount ? { messageCount: input.messageCount } : {}),
    ...(input.toolResultCount ? { toolResultCount: input.toolResultCount } : {}),
  };
}

/**
 * A stable recipient list. Order is not part of the authorization: the same
 * set supplied in a different order must match, or a harmless reorder would
 * look like a destination change.
 */
export function normalizeRecipients(recipients: CloudRecipient[]): CloudRecipient[] {
  return [...recipients]
    .map((r) => ({
      provider: String(r.provider ?? '').trim(),
      model: String(r.model ?? '').trim(),
      endpoint: String(r.endpoint ?? '').trim(),
    }))
    .filter((r) => r.provider && r.endpoint)
    .sort((a, b) =>
      `${a.provider}\u0000${a.model}\u0000${a.endpoint}`.localeCompare(
        `${b.provider}\u0000${b.model}\u0000${b.endpoint}`
      )
    );
}

function sameRecipients(a: CloudRecipient[], b: CloudRecipient[]): boolean {
  return JSON.stringify(normalizeRecipients(a)) === JSON.stringify(normalizeRecipients(b));
}

function matchesScope(grant: CloudConsentGrant, req: CloudGrantScope): boolean {
  return (
    grant.provider === req.provider &&
    grant.cloudProvider === req.cloudProvider &&
    grant.cloudModel === req.cloudModel &&
    sameRecipients(grant.recipients, req.recipients) &&
    grant.conversationId === req.conversationId &&
    grant.projectId === (req.projectId ?? null)
  );
}

/**
 * The decision. No side effects, no network, no prompt. A caller must never
 * construct a provider request before this returns `allowed: true`.
 */
export function authorizeCloudDispatch(
  req: CloudDispatchRequest,
  at: number = now()
): CloudAuthorizationDecision {
  if (!req.recipients || req.recipients.length === 0) {
    // No destination is configured: a prompt could never be honoured, so this
    // fails closed without asking.
    return { allowed: false, reason: 'local-only', requiresConsent: false };
  }
  let conversation: CloudConsentGrant | undefined;
  let request: CloudConsentGrant | undefined;
  for (const grant of grants.values()) {
    if (grant.expiresAt <= at || !matchesScope(grant, req)) continue;
    if (
      grant.scope === 'request' &&
      grant.contentFingerprint === req.contentFingerprint &&
      grant.payloadDigest === req.payloadDigest
    ) {
      request = grant;
      break;
    }
    if (grant.scope === 'conversation') conversation = grant;
  }
  if (request) {
    return {
      allowed: true,
      reason: 'request-grant',
      grantId: request.id,
      scope: 'request',
    };
  }
  if (conversation) {
    return {
      allowed: true,
      reason: 'conversation-grant',
      grantId: conversation.id,
      scope: 'conversation',
    };
  }
  if (req.provider === 'ollama') {
    // A local-only selection never asks for cloud on its own. The timeout
    // fallback asks explicitly (allowLocalOnlyPrompt) and a grant it creates
    // matches above.
    return { allowed: false, reason: 'local-only', requiresConsent: false };
  }
  return { allowed: false, reason: 'no-grant', requiresConsent: true };
}

export function authorizationFromGrant(grant: CloudConsentGrant): TurnCloudAuthorization {
  return {
    grantId: grant.id,
    scope: grant.scope,
    provider: grant.provider,
    cloudProvider: grant.cloudProvider,
    cloudModel: grant.cloudModel,
    projectId: grant.projectId,
    recipients: grant.recipients,
  };
}

export function authorizationFromRequest(
  req: CloudDispatchRequest,
  decision: Extract<CloudAuthorizationDecision, { allowed: true }>
): TurnCloudAuthorization {
  return {
    grantId: decision.grantId,
    scope: decision.scope,
    provider: req.provider,
    cloudProvider: req.cloudProvider,
    cloudModel: req.cloudModel,
    projectId: req.projectId ?? null,
    recipients: req.recipients,
  };
}

/** A turn's authorization remains valid only while its grant is live. */
export function isTurnCloudAuthorizationActive(
  authorization: TurnCloudAuthorization | null | undefined,
  at: number = now()
): boolean {
  if (!authorization?.grantId) return false;
  const grant = grants.get(authorization.grantId);
  if (!grant || grant.expiresAt <= at) return false;
  if (
    grant.provider !== authorization.provider ||
    grant.cloudProvider !== authorization.cloudProvider ||
    grant.cloudModel !== authorization.cloudModel
  ) {
    return false;
  }
  // A caller that carries the project and recipient list (all production
  // callers do) must match the grant on both. Legacy hand-built authorizations
  // in older tests omit them and keep their old meaning.
  if (authorization.projectId !== undefined && grant.projectId !== (authorization.projectId ?? null)) {
    return false;
  }
  if (authorization.recipients && !sameRecipients(grant.recipients, authorization.recipients)) {
    return false;
  }
  return true;
}

/**
 * READ-ONLY. Every live CONVERSATION-scoped grant that would authorize a cloud
 * dispatch for exactly this scope right now.
 *
 * It reuses `matchesScope`, the same predicate `authorizeCloudDispatch` applies,
 * so the indicator cannot disagree with the gate about which grant covers the
 * current provider, model, endpoint list, conversation and project. A
 * request-scoped grant is excluded: it authorized one payload, not a standing
 * 30-minute permission.
 *
 * This function never mutates the store. It does not refresh, extend or create
 * a grant, and it does not delete an expired one — it simply omits it. The
 * result is sorted by earliest expiry, so a caller that shows "how long
 * remains" reports the most conservative value.
 */
export function listActiveConversationGrants(
  scope: CloudGrantScope,
  at: number = now()
): ActiveConversationGrant[] {
  const active: ActiveConversationGrant[] = [];
  for (const grant of grants.values()) {
    if (grant.scope !== 'conversation') continue;
    if (grant.expiresAt <= at) continue;
    if (!matchesScope(grant, scope)) continue;
    active.push({
      id: grant.id,
      provider: grant.provider,
      cloudProvider: grant.cloudProvider,
      cloudModel: grant.cloudModel,
      // Defensive copy: a viewer must never be handed the store's array.
      recipients: grant.recipients.map((recipient) => ({ ...recipient })),
      conversationId: grant.conversationId,
      projectId: grant.projectId,
      createdAt: grant.createdAt,
      expiresAt: grant.expiresAt,
    });
  }
  return active.sort((a, b) => a.expiresAt - b.expiresAt || a.createdAt - b.createdAt);
}

function createGrant(
  req: CloudDispatchRequest,
  scope: 'request' | 'conversation',
  at: number
): CloudConsentGrant {
  const ttl = scope === 'conversation' ? CONVERSATION_GRANT_TTL_MS : REQUEST_GRANT_TTL_MS;
  const grant: CloudConsentGrant = {
    id: `cloud-grant-${(++requestSeq).toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    scope,
    provider: req.provider,
    cloudProvider: req.cloudProvider,
    cloudModel: req.cloudModel,
    recipients: normalizeRecipients(req.recipients),
    conversationId: req.conversationId,
    projectId: req.projectId ?? null,
    contentFingerprint: req.contentFingerprint,
    payloadDigest: req.payloadDigest,
    createdAt: at,
    expiresAt: at + ttl,
  };
  grants.set(grant.id, grant);
  return grant;
}

function resolveWaiter(pendingId: string, resolution: CloudConsentResolution): void {
  const waiter = waiters.get(pendingId);
  waiters.delete(pendingId);
  if (waiter) waiter(resolution);
}

function removePending(pendingId: string): PendingCloudConsent | null {
  const pending = pendingById.get(pendingId) ?? null;
  if (!pending) return null;
  pendingById.delete(pendingId);
  if (pendingByConversation.get(pending.request.conversationId) === pendingId) {
    pendingByConversation.delete(pending.request.conversationId);
  }
  return pending;
}

/**
 * Open a visible consent prompt. Only an interactive surface may call this;
 * a headless surface fails closed in `authorizeWithConsent`.
 *
 * The resolution promise is created BEFORE the caller awaits it, so a very
 * fast click (or a deterministic test) cannot be lost between creation and
 * subscription.
 */
export function openCloudConsent(
  req: CloudDispatchRequest,
  at: number = now()
): { pending: PendingCloudConsent | null; resolution: Promise<CloudConsentResolution> } {
  if (req.surface !== 'interactive') {
    return {
      pending: null,
      resolution: Promise.resolve({ granted: false, reason: 'denied' }),
    };
  }
  const existingId = pendingByConversation.get(req.conversationId);
  if (existingId) {
    removePending(existingId);
    resolveWaiter(existingId, { granted: false, reason: 'superseded' });
  }
  const pending: PendingCloudConsent = {
    id: `cloud-consent-${(++requestSeq).toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    request: req,
    createdAt: at,
    expiresAt: at + PENDING_CONSENT_TTL_MS,
  };
  pendingById.set(pending.id, pending);
  pendingByConversation.set(req.conversationId, pending.id);
  const resolution = new Promise<CloudConsentResolution>((resolve) => {
    waiters.set(pending.id, resolve);
  });
  notify();
  return { pending, resolution };
}

export function getPendingCloudConsent(
  conversationId: string,
  at: number = now()
): PendingCloudConsent | null {
  const id = pendingByConversation.get(conversationId);
  if (!id) return null;
  const pending = pendingById.get(id) ?? null;
  if (!pending) {
    pendingByConversation.delete(conversationId);
    return null;
  }
  if (pending.expiresAt <= at) {
    cancelPendingCloudConsent(pending.id, 'timed-out');
    return null;
  }
  return pending;
}

export type CloudConsentDecision = 'request' | 'conversation' | 'deny';

/**
 * Resolve the visible prompt. Returns what actually happened so a caller can
 * log it; a missing prompt is a no-op, never a silent grant.
 */
export function resolvePendingCloudConsent(
  conversationId: string,
  decision: CloudConsentDecision,
  at: number = now()
): { resolved: boolean; reason: CloudConsentOutcome | 'none' } {
  const pending = getPendingCloudConsent(conversationId, at);
  if (!pending) return { resolved: false, reason: 'none' };
  removePending(pending.id);

  if (decision === 'deny') {
    // A denial is a change of mind. It must withdraw a broader grant that was
    // given for this exact provider/project/conversation, or the next turn
    // would dispatch without asking.
    revokeCloudConsent({
      conversationId: pending.request.conversationId,
      projectId: pending.request.projectId,
      provider: pending.request.provider,
      cloudProvider: pending.request.cloudProvider,
      cloudModel: pending.request.cloudModel,
    });
    const resolution: CloudConsentResolution = { granted: false, reason: 'denied' };
    resolveWaiter(pending.id, resolution);
    notify();
    return { resolved: true, reason: 'denied' };
  }

  const scope: 'request' | 'conversation' = decision === 'conversation' ? 'conversation' : 'request';
  createGrant(pending.request, scope, at);
  const resolution: CloudConsentResolution = {
    granted: true,
    reason: scope === 'conversation' ? 'granted-conversation' : 'granted-request',
  };
  resolveWaiter(pending.id, resolution);
  notify();
  return { resolved: true, reason: resolution.reason };
}

export function cancelPendingCloudConsent(
  pendingId: string,
  reason: 'cancelled' | 'timed-out' | 'superseded' = 'cancelled'
): void {
  const pending = removePending(pendingId);
  if (!pending) return;
  resolveWaiter(pending.id, { granted: false, reason });
  notify();
}

/**
 * Race the visible prompt against Stop and a bounded TTL. Both failure paths
 * remove the prompt and resolve closed; neither can leave a waiter behind.
 */
export async function awaitCloudConsent(
  pending: PendingCloudConsent,
  resolution: Promise<CloudConsentResolution>,
  signal?: AbortSignal,
  timeoutMs: number = PENDING_CONSENT_TTL_MS
): Promise<CloudConsentResolution> {
  if (signal?.aborted) {
    cancelPendingCloudConsent(pending.id, 'cancelled');
    return { granted: false, reason: 'cancelled' };
  }
  return await new Promise<CloudConsentResolution>((resolve) => {
    let settled = false;
    const finish = (outcome: CloudConsentResolution) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
      resolve(outcome);
    };
    const onAbort = () => {
      cancelPendingCloudConsent(pending.id, 'cancelled');
      finish({ granted: false, reason: 'cancelled' });
    };
    const timer = setTimeout(() => {
      cancelPendingCloudConsent(pending.id, 'timed-out');
      finish({ granted: false, reason: 'timed-out' });
    }, Math.max(0, timeoutMs));
    signal?.addEventListener('abort', onAbort, { once: true });
    resolution.then(finish);
  });
}

export interface CloudConsentWithConsentOptions {
  /**
   * `ollama` normally never prompts. The local-timeout/error fallback is the
   * one deliberate exception: the user asked for a local turn and the app is
   * offering an escape hatch, so it may ask before sending.
   */
  allowLocalOnlyPrompt?: boolean;
  onPending?: (pending: PendingCloudConsent) => void;
}

export interface CloudConsentGateResult {
  allowed: boolean;
  outcome: CloudConsentOutcome;
  notice: string | null;
  audit: CloudConsentAudit;
  authorization?: TurnCloudAuthorization;
  pendingId?: string;
}

/**
 * The ONE function a dispatch path calls. It either returns an existing
 * authorization, asks the operator (interactive) and returns the grant the
 * answer created, or returns a closed result with a truthful notice.
 */
export async function authorizeCloudDispatchWithConsent(
  req: CloudDispatchRequest,
  signal?: AbortSignal,
  options: CloudConsentWithConsentOptions = {}
): Promise<CloudConsentGateResult> {
  const audit = (outcome: CloudConsentOutcome, grantScope?: 'request' | 'conversation'): CloudConsentAudit => ({
    trigger: req.trigger,
    outcome,
    provider: req.provider,
    cloudProvider: req.cloudProvider,
    projectId: req.projectId ?? null,
    ...(grantScope ? { grantScope } : {}),
    contentId: req.contentFingerprint.slice(0, 12),
  });

  if (signal?.aborted) {
    return { allowed: false, outcome: 'cancelled', notice: null, audit: audit('cancelled') };
  }

  const decision = authorizeCloudDispatch(req);
  if (decision.allowed) {
    return {
      allowed: true,
      outcome: decision.reason === 'conversation-grant' ? 'granted-conversation' : 'granted-request',
      notice: null,
      audit: audit(
        decision.reason === 'conversation-grant' ? 'granted-conversation' : 'granted-request',
        decision.scope
      ),
      authorization: authorizationFromRequest(req, decision),
    };
  }

  const mayPrompt =
    decision.requiresConsent || (options.allowLocalOnlyPrompt === true && decision.reason === 'local-only');
  if (!mayPrompt) {
    return { allowed: false, outcome: 'local-only', notice: null, audit: audit('local-only') };
  }
  if (req.surface !== 'interactive') {
    return {
      allowed: false,
      outcome: 'headless',
      notice: CLOUD_CONSENT_HEADLESS_NOTICE,
      audit: audit('headless'),
    };
  }

  const { pending, resolution } = openCloudConsent(req);
  if (!pending) {
    return {
      allowed: false,
      outcome: 'headless',
      notice: CLOUD_CONSENT_HEADLESS_NOTICE,
      audit: audit('headless'),
    };
  }
  options.onPending?.(pending);
  const outcome = await awaitCloudConsent(pending, resolution, signal);
  if (!outcome.granted) {
    const mapped: CloudConsentOutcome =
      outcome.reason === 'cancelled'
        ? 'cancelled'
        : outcome.reason === 'timed-out'
          ? 'timed-out'
          : outcome.reason === 'superseded'
            ? 'superseded'
            : 'denied';
    return {
      allowed: false,
      outcome: mapped,
      notice:
        mapped === 'cancelled'
          ? null
          : mapped === 'denied' || mapped === 'superseded'
            ? CLOUD_CONSENT_DENIED_NOTICE
            : CLOUD_CONSENT_EXPIRED_NOTICE,
      audit: audit(mapped),
      pendingId: pending.id,
    };
  }

  // Re-check after the answer. The grant was created by this prompt, but a
  // concurrent revoke (or a clock jump in a test) must still fail closed.
  const after = authorizeCloudDispatch(req);
  if (!after.allowed) {
    return {
      allowed: false,
      outcome: 'mismatch',
      notice: CLOUD_CONSENT_MISMATCH_NOTICE,
      audit: audit('mismatch'),
      pendingId: pending.id,
    };
  }
  return {
    allowed: true,
    outcome: outcome.reason,
    notice: null,
    audit: audit(outcome.reason, after.scope),
    authorization: authorizationFromRequest(req, after),
    pendingId: pending.id,
  };
}

export interface RevokeCloudConsentFilter {
  conversationId?: string;
  projectId?: string | null;
  provider?: string;
  cloudProvider?: string;
  cloudModel?: string;
}

/** Revoke matching grants (used by a denial, clear-chat and tests). */
export function revokeCloudConsent(filter: RevokeCloudConsentFilter = {}): number {
  let removed = 0;
  for (const [id, grant] of grants) {
    if (filter.conversationId && grant.conversationId !== filter.conversationId) continue;
    if (filter.projectId !== undefined && grant.projectId !== (filter.projectId ?? null)) continue;
    if (filter.provider && grant.provider !== filter.provider) continue;
    if (filter.cloudProvider && grant.cloudProvider !== filter.cloudProvider) continue;
    if (filter.cloudModel && grant.cloudModel !== filter.cloudModel) continue;
    grants.delete(id);
    removed++;
  }
  if (removed) notify();
  return removed;
}

/**
 * Clear-chat: withdraw the conversation's grants AND close any prompt still
 * waiting on it. Revoking alone left a stale bar on screen whose answer could
 * create a fresh grant for a thread the user had just erased.
 *
 * When `projectId` is supplied, the clear is scoped to THAT conversation
 * identity (`null` = the explicit portfolio scope). The global chat panel uses
 * one conversation id across project pages, so clearing Project A must not
 * revoke Project B's grant or close B's pending prompt. Omitting the argument
 * preserves the older "whole conversation" behaviour for callers that mean it.
 */
export function clearCloudConsentForConversation(
  conversationId: string,
  projectId?: string | null
): void {
  const scoped = projectId !== undefined;
  const pendingId = pendingByConversation.get(conversationId);
  if (pendingId) {
    const pending = pendingById.get(pendingId);
    const sameScope =
      !scoped || (pending ? (pending.request.projectId ?? null) === (projectId ?? null) : false);
    if (sameScope) cancelPendingCloudConsent(pendingId, 'cancelled');
  }
  revokeCloudConsent(
    scoped ? { conversationId, projectId: projectId ?? null } : { conversationId }
  );
  notify();
}

/**
 * Mint a request-scoped grant for a background subsystem that has its OWN
 * explicit user opt-in (the communications watcher). This is deliberately not
 * reachable from a tool or a model: the only caller is the pipeline, after it
 * has verified the watcher permission, and the grant is still bound to the
 * exact batch content, project scope and recipient list. It can never open a
 * prompt.
 */
export function grantBackgroundCloudConsent(
  req: CloudDispatchRequest,
  at: number = now()
): TurnCloudAuthorization | null {
  if (req.surface !== 'background') return null;
  if (!req.recipients || req.recipients.length === 0) return null;
  const grant = createGrant(req, 'request', at);
  grant.expiresAt = at + BACKGROUND_GRANT_TTL_MS;
  notify();
  return authorizationFromGrant(grant);
}

/** Test/debug snapshot: counts and identifiers only, never content. */
export function getCloudConsentDiagnostics(): {
  grants: Array<{ id: string; scope: 'request' | 'conversation'; projectId: string | null }>;
  pending: Array<{ id: string; conversationId: string; trigger: CloudConsentTrigger }>;
} {
  return {
    grants: [...grants.values()].map((g) => ({ id: g.id, scope: g.scope, projectId: g.projectId })),
    pending: [...pendingById.values()].map((p) => ({
      id: p.id,
      conversationId: p.request.conversationId,
      trigger: p.request.trigger,
    })),
  };
}

/**
 * Every VISIBLE pending request, oldest first.
 *
 * The chat surfaces render their own conversation's prompt; feature-level
 * operations (photo analysis, Gantt analysis, reports - anything outside the
 * chat panel) share the ONE global consent host in `Layout`. That host must be
 * able to find a pending request without knowing which feature opened it, and
 * it must never render a CHAT prompt a second time: callers pass a prefix
 * (feature requests use `feature:` conversation ids) and the chat ids do not
 * match it.
 *
 * Expired prompts are cancelled here, exactly as `getPendingCloudConsent` does,
 * so a host can never show a bar whose answer would be discarded.
 */
export function listPendingCloudConsents(
  conversationPrefix?: string,
  at: number = now()
): PendingCloudConsent[] {
  for (const id of [...pendingById.keys()]) {
    const pending = pendingById.get(id);
    if (pending && pending.expiresAt <= at) cancelPendingCloudConsent(id, 'timed-out');
  }
  return [...pendingById.values()]
    .filter(
      (pending) =>
        !conversationPrefix || pending.request.conversationId.startsWith(conversationPrefix)
    )
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function subscribeCloudConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test seam: advance time without sleeping. */
export function __setCloudConsentClockForTests(clock: (() => number) | null): void {
  nowFn = clock ?? (() => Date.now());
}

/** Test/clear-chat seam: drop every grant and resolve every prompt closed. */
export function clearCloudConsent(): void {
  for (const id of [...pendingById.keys()]) {
    cancelPendingCloudConsent(id, 'cancelled');
  }
  grants.clear();
  pendingById.clear();
  pendingByConversation.clear();
  waiters.clear();
  notify();
}
