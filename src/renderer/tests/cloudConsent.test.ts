/**
 * B2 final closure — the cloud-content authorization policy.
 *
 * These are the property tests for the gate itself. The controller integration
 * tests in `hybridConsent.test.ts` prove that no provider call happens before
 * these decisions and that the UI can resolve the prompt.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CLOUD_CONSENT_DENIED_NOTICE,
  CLOUD_CONSENT_EXPIRED_NOTICE,
  CLOUD_CONSENT_HEADLESS_NOTICE,
  CONVERSATION_GRANT_TTL_MS,
  PENDING_CONSENT_TTL_MS,
  __setCloudConsentClockForTests,
  authorizeCloudDispatch,
  authorizeCloudDispatchWithConsent,
  awaitCloudConsent,
  buildCloudDispatchRequest,
  clearCloudConsent,
  clearCloudConsentForConversation,
  getPendingCloudConsent,
  hashConsentText,
  isTurnCloudAuthorizationActive,
  openCloudConsent,
  resolvePendingCloudConsent,
  revokeCloudConsent,
} from '../lib/cloudConsent';

const baseInput = {
  provider: 'hybrid',
  cloudProvider: 'openrouter',
  cloudModel: 'test-model',
  conversationId: 'conv-1',
  projectId: 'proj-1',
  projectName: 'Project One',
  trigger: 'cloud_route' as const,
  surface: 'interactive' as const,
  content: 'hello',
  documentIds: ['doc-1'],
  documentNames: ['Document One'],
  payload: [{ role: 'user', content: 'hello' }],
  heavy: false,
};

const request = (
  over: Partial<typeof baseInput> & { imageDataUrls?: string[]; knowledgeBaseId?: string; artifactId?: string } = {}
) => buildCloudDispatchRequest({ ...baseInput, ...over });

let clock = 1_000_000;

beforeEach(() => {
  clearCloudConsent();
  clock = 1_000_000;
  __setCloudConsentClockForTests(() => clock);
});

describe('content binding', () => {
  it('is deterministic and changes with the user content', () => {
    expect(request().contentFingerprint).toBe(request().contentFingerprint);
    expect(request().contentFingerprint).not.toBe(request({ content: 'hello 2' }).contentFingerprint);
  });

  it('changes with the project, conversation, provider and model', () => {
    const fp = request().contentFingerprint;
    expect(request({ projectId: 'proj-2' }).contentFingerprint).not.toBe(fp);
    expect(request({ conversationId: 'conv-2' }).contentFingerprint).not.toBe(fp);
    expect(request({ provider: 'openrouter' }).contentFingerprint).not.toBe(fp);
    expect(request({ cloudModel: 'other-model' }).contentFingerprint).not.toBe(fp);
  });

  it('changes with the selected documents and attached images', () => {
    const fp = request().contentFingerprint;
    expect(request({ documentIds: ['doc-2'] }).contentFingerprint).not.toBe(fp);
    expect(request({ documentIds: [] }).contentFingerprint).not.toBe(fp);
    expect(request({ imageDataUrls: ['data:image/png;base64,AAAA'] }).contentFingerprint).not.toBe(fp);
  });

  it('binds the prepared payload separately from the user content', () => {
    const a = request();
    const b = request({
      payload: [{ role: 'user', content: 'hello' }, { role: 'system', content: 'different' }],
    });
    expect(a.contentFingerprint).toBe(b.contentFingerprint);
    expect(a.payloadDigest).not.toBe(b.payloadDigest);
  });

  it('hashes text deterministically and stores no content in a request', () => {
    expect(hashConsentText('abc')).toBe(hashConsentText('abc'));
    expect(hashConsentText('abc')).not.toBe(hashConsentText('abd'));
    expect(JSON.stringify(request())).not.toContain('hello');
    expect(JSON.stringify(request())).not.toContain('Document One');
  });
});

describe('the decision fails closed', () => {
  it('never lets a provider selection alone authorize a hybrid turn', () => {
    const decision = authorizeCloudDispatch(request());
    expect(decision.allowed).toBe(false);
    if (decision.allowed) throw new Error('unreachable');
    expect(decision.reason).toBe('no-grant');
    expect(decision.requiresConsent).toBe(true);
  });

  it('does not prompt for a local-only selection on its own', () => {
    const decision = authorizeCloudDispatch(request({ provider: 'ollama' }));
    expect(decision.allowed).toBe(false);
    if (decision.allowed) throw new Error('unreachable');
    expect(decision.reason).toBe('local-only');
    expect(decision.requiresConsent).toBe(false);
  });

  it('fails closed for an interactive prompt on a headless surface', async () => {
    const result = await authorizeCloudDispatchWithConsent(request({ surface: 'headless' }));
    expect(result.allowed).toBe(false);
    expect(result.outcome).toBe('headless');
    expect(result.notice).toBe(CLOUD_CONSENT_HEADLESS_NOTICE);
    expect(getPendingCloudConsent('conv-1')).toBeNull();
  });
});

describe('a one-request grant is content-, project- and conversation-bound', () => {
  async function grantRequest() {
    const req = request();
    const { pending, resolution } = openCloudConsent(req);
    expect(pending).not.toBeNull();
    expect(getPendingCloudConsent('conv-1')?.id).toBe(pending!.id);
    expect(resolvePendingCloudConsent('conv-1', 'request')).toMatchObject({
      resolved: true,
      reason: 'granted-request',
    });
    await expect(resolution).resolves.toMatchObject({ granted: true, reason: 'granted-request' });
    return req;
  }

  it('allows exactly the content it was granted for', async () => {
    const req = await grantRequest();
    const decision = authorizeCloudDispatch(req);
    expect(decision.allowed).toBe(true);
    if (!decision.allowed) throw new Error('unreachable');
    expect(decision.scope).toBe('request');
    expect(isTurnCloudAuthorizationActive({
      grantId: decision.grantId,
      scope: 'request',
      provider: req.provider,
      cloudProvider: req.cloudProvider,
      cloudModel: req.cloudModel,
    })).toBe(true);
  });

  it('refuses a different message, project, conversation, provider, model or document set', async () => {
    await grantRequest();
    expect(authorizeCloudDispatch(request({ content: 'other', payload: [{ role: 'user', content: 'other' }] })).allowed).toBe(false);
    expect(authorizeCloudDispatch(request({ projectId: 'proj-2' })).allowed).toBe(false);
    expect(authorizeCloudDispatch(request({ conversationId: 'conv-2' })).allowed).toBe(false);
    expect(authorizeCloudDispatch(request({ provider: 'openrouter' })).allowed).toBe(false);
    expect(authorizeCloudDispatch(request({ cloudModel: 'other-model' })).allowed).toBe(false);
    expect(authorizeCloudDispatch(request({ documentIds: ['doc-2'] })).allowed).toBe(false);
  });

  it('expires without being reusable', async () => {
    const req = await grantRequest();
    expect(authorizeCloudDispatch(req).allowed).toBe(true);
    clock += CONVERSATION_GRANT_TTL_MS + 1;
    expect(authorizeCloudDispatch(req).allowed).toBe(false);
  });

  it('is revoked on demand', async () => {
    const req = await grantRequest();
    expect(revokeCloudConsent({ conversationId: 'conv-1' })).toBe(1);
    expect(authorizeCloudDispatch(req).allowed).toBe(false);
  });
});

describe('a conversation grant is explicitly broad but still scoped', () => {
  async function grantConversation() {
    const { pending, resolution } = openCloudConsent(request());
    expect(pending).not.toBeNull();
    resolvePendingCloudConsent('conv-1', 'conversation');
    await expect(resolution).resolves.toMatchObject({ granted: true, reason: 'granted-conversation' });
  }

  it('allows a different request in the same conversation and project', async () => {
    await grantConversation();
    expect(authorizeCloudDispatch(request({ content: 'a new question' })).allowed).toBe(true);
    expect(authorizeCloudDispatch(request({ content: 'a third question', documentIds: ['doc-9'] })).allowed).toBe(true);
  });

  it('does not cross a project boundary', async () => {
    await grantConversation();
    expect(authorizeCloudDispatch(request({ projectId: 'proj-2' })).allowed).toBe(false);
  });

  it('denying a later prompt withdraws the broad grant', async () => {
    await grantConversation();
    const next = request({ content: 'a new question' });
    expect(authorizeCloudDispatch(next).allowed).toBe(true);
    const { pending } = openCloudConsent(next);
    expect(pending).not.toBeNull();
    expect(resolvePendingCloudConsent('conv-1', 'deny')).toMatchObject({ resolved: true, reason: 'denied' });
    expect(authorizeCloudDispatch(request({ content: 'another question' })).allowed).toBe(false);
  });
});

describe('pending prompts are bounded and honest', () => {
  it('resolves a denial with the truthful notice and creates no grant', async () => {
    const gatePromise = authorizeCloudDispatchWithConsent(request());
    // The prompt is opened synchronously before the first await, so a click
    // (or this test) can resolve it without racing a render.
    expect(getPendingCloudConsent('conv-1')).not.toBeNull();
    expect(resolvePendingCloudConsent('conv-1', 'deny')).toMatchObject({
      resolved: true,
      reason: 'denied',
    });
    const gate = await gatePromise;
    expect(gate.allowed).toBe(false);
    expect(gate.outcome).toBe('denied');
    expect(gate.notice).toBe(CLOUD_CONSENT_DENIED_NOTICE);
    expect(getPendingCloudConsent('conv-1')).toBeNull();
    expect(authorizeCloudDispatch(request()).allowed).toBe(false);
  });

  it('times out, closes the prompt and creates no grant', async () => {
    const { pending, resolution } = openCloudConsent(request());
    expect(pending).not.toBeNull();
    const outcome = await awaitCloudConsent(pending!, resolution, undefined, 5);
    expect(outcome).toEqual({ granted: false, reason: 'timed-out' });
    expect(getPendingCloudConsent('conv-1')).toBeNull();
    expect(authorizeCloudDispatch(request()).allowed).toBe(false);
  });

  it('a Stop cancels the wait and removes the prompt', async () => {
    const controller = new AbortController();
    const { pending, resolution } = openCloudConsent(request());
    const outcomePromise = awaitCloudConsent(pending!, resolution, controller.signal);
    controller.abort();
    await expect(outcomePromise).resolves.toEqual({ granted: false, reason: 'cancelled' });
    expect(getPendingCloudConsent('conv-1')).toBeNull();
  });

  it('an expired prompt is removed rather than left dangling', async () => {
    const { pending, resolution } = openCloudConsent(request());
    expect(pending).not.toBeNull();
    clock += PENDING_CONSENT_TTL_MS + 1;
    expect(getPendingCloudConsent('conv-1')).toBeNull();
    await expect(resolution).resolves.toEqual({ granted: false, reason: 'timed-out' });
  });

  it('a second prompt supersedes the first for one conversation', async () => {
    const first = openCloudConsent(request());
    const second = openCloudConsent(request({ content: 'second question' }));
    await expect(first.resolution).resolves.toEqual({ granted: false, reason: 'superseded' });
    expect(getPendingCloudConsent('conv-1')?.id).toBe(second.pending!.id);
    resolvePendingCloudConsent('conv-1', 'request');
  });

  it('the expiry notice is truthful', async () => {
    const { pending, resolution } = openCloudConsent(request());
    const gatePromise = awaitCloudConsent(pending!, resolution, undefined, 5).then((outcome) => outcome);
    expect(await gatePromise).toEqual({ granted: false, reason: 'timed-out' });
    // The controller turns this outcome into CLOUD_CONSENT_EXPIRED_NOTICE; the
    // constant is asserted here so the wording cannot silently go missing.
    expect(CLOUD_CONSENT_EXPIRED_NOTICE).toContain('nothing was sent to the cloud model');
  });
});

describe('B2 RESIDUAL-01 — clear-chat revocation is project-scoped', () => {
  it('a Project A clear leaves Project B’s grant in the SAME conversation alive', async () => {
    const a = openCloudConsent(request({ projectId: 'proj-A' }));
    resolvePendingCloudConsent('conv-1', 'request');
    await expect(a.resolution).resolves.toMatchObject({ granted: true });
    const b = openCloudConsent(
      request({ projectId: 'proj-B', content: 'bravo question', payload: [{ role: 'user', content: 'bravo question' }] })
    );
    resolvePendingCloudConsent('conv-1', 'request');
    await expect(b.resolution).resolves.toMatchObject({ granted: true });

    expect(authorizeCloudDispatch(request({ projectId: 'proj-A' })).allowed).toBe(true);
    expect(
      authorizeCloudDispatch(
        request({
          projectId: 'proj-B',
          content: 'bravo question',
          payload: [{ role: 'user', content: 'bravo question' }],
        })
      ).allowed
    ).toBe(true);

    clearCloudConsentForConversation('conv-1', 'proj-A');

    expect(authorizeCloudDispatch(request({ projectId: 'proj-A' })).allowed).toBe(false);
    expect(
      authorizeCloudDispatch(
        request({
          projectId: 'proj-B',
          content: 'bravo question',
          payload: [{ role: 'user', content: 'bravo question' }],
        })
      ).allowed
    ).toBe(true);
  });

  it('a clear for another project does not close the open prompt', () => {
    const pending = openCloudConsent(request({ projectId: 'proj-A' }));
    expect(pending.pending).not.toBeNull();

    clearCloudConsentForConversation('conv-1', 'proj-B');
    expect(getPendingCloudConsent('conv-1')?.request.projectId).toBe('proj-A');

    clearCloudConsentForConversation('conv-1', 'proj-A');
    expect(getPendingCloudConsent('conv-1')).toBeNull();
  });
});
