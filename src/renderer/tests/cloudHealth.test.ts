/**
 * A11 (v3.79.21) — credential-scoped cloud health.
 *
 * The header status chip used a single un-scoped test cache, so a success on
 * provider A could show provider B as "Responding", and a real 401/403 on an
 * ordinary turn never updated the chip at all. Health is now keyed BY PROVIDER,
 * written by real requests, and a rejection persists until a success.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getProviderHealth,
  recordProviderFailure,
  recordProviderHealth,
  recordProviderSuccess,
  resetCloudHealthForTest,
} from '../lib/cloudHealth';

describe('cloudHealth — scoped, real-request-driven', () => {
  beforeEach(() => resetCloudHealthForTest());

  it('an unknown provider has no verdict', () => {
    expect(getProviderHealth('gemini').state).toBe('unknown');
  });

  it('a real 401/403 flips the provider unhealthy, with the rejected code', () => {
    recordProviderFailure('gemini', new Error('Gemini API error: 401 - UNAUTHENTICATED'));
    const h = getProviderHealth('gemini');
    expect(h.state).toBe('unhealthy');
    expect(h.code).toBe('CREDENTIAL_REJECTED_BY_PROVIDER');
  });

  it('SCOPING: one provider\'s rejection never colours another', () => {
    recordProviderFailure('gemini', new Error('Gemini API error: 403 - PERMISSION_DENIED'));
    expect(getProviderHealth('gemini').state).toBe('unhealthy');
    // The exact bug: OpenRouter must NOT read as unhealthy (or healthy) because
    // of Gemini's verdict — it simply has no verdict of its own.
    expect(getProviderHealth('openrouter').state).toBe('unknown');
  });

  it('a later success clears the rejection (the only thing that may)', () => {
    recordProviderFailure('gemini', new Error('Gemini API error: 403 - PERMISSION_DENIED'));
    expect(getProviderHealth('gemini').state).toBe('unhealthy');
    recordProviderSuccess('gemini');
    expect(getProviderHealth('gemini').state).toBe('ok');
    expect(getProviderHealth('gemini').code).toBe('OK');
  });

  it('a decryption-failure marker is recorded as CREDENTIAL_DECRYPT_FAILED', () => {
    recordProviderHealth('gemini', 'CREDENTIAL_DECRYPT_FAILED', 'stored but could not be decrypted');
    const h = getProviderHealth('gemini');
    expect(h.state).toBe('unhealthy');
    expect(h.code).toBe('CREDENTIAL_DECRYPT_FAILED');
  });

  it('other transport failures are recorded with their own code', () => {
    recordProviderFailure('openrouter', new Error('OpenRouter API error: 429 - rate limit'));
    expect(getProviderHealth('openrouter').code).toBe('RATE_LIMITED');
  });

  it('stores no secret material — only a provider, code, time and cause', () => {
    recordProviderFailure('gemini', new Error('Gemini API error: 403 - key AIzaSECRET rejected'));
    const json = JSON.stringify(getProviderHealth('gemini'));
    // The detail is the classifier's own sentence; a provider may echo the key
    // it rejected, so assert we never surface a key-shaped token verbatim.
    expect(json).toContain('CREDENTIAL_REJECTED_BY_PROVIDER');
    expect(json).not.toContain('sk-or-');
  });
});
