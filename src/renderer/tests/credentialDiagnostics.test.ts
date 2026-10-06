/**
 * A11 (v3.79.21) — stored-credential diagnostics.
 *
 * Reproduces the live failure: an isolated data root has no `.encryption_salt`,
 * so `decrypt_field` returns `__DECRYPTION_FAILED__:<reason>` in place of the
 * secret. That marker is non-empty, so the OLD `isConfigured()`
 * (`!!apiKey && apiKey.length > 0`) accepted it and the marker was sent to the
 * provider as the API key — a 401/403 with no hint that the real cause was local
 * decryption. These tests pin (a) the distinct states, (b) that a marker is
 * never installed as a live key, and (c) the machine-readable failure codes the
 * status chip branches on.
 */
import { describe, expect, it } from 'vitest';
import {
  credentialStateOf,
  isUsableCredential,
  isEncryptionFailureMarker,
  DECRYPTION_FAILED_PREFIX,
} from '../lib/credentialState';
import { classifyCloudFailure } from '../lib/cloudErrors';
import { geminiService } from '../lib/geminiService';
import { openRouterService } from '../lib/openRouterService';

const MARKER = `${DECRYPTION_FAILED_PREFIX}Decryption failed: Decryption failed: aead::Error - data may be corrupted`;

describe('credentialStateOf / isUsableCredential', () => {
  it('classifies the four states distinctly', () => {
    expect(credentialStateOf(null)).toBe('unset');
    expect(credentialStateOf('')).toBe('unset');
    expect(credentialStateOf('   ')).toBe('unset');
    expect(credentialStateOf('AIzaSyA-real-looking-key')).toBe('usable');
    expect(credentialStateOf(MARKER)).toBe('decrypt_failed');
    expect(credentialStateOf('__ENCRYPTION_FAILED__:x')).toBe('encrypt_failed');
  });

  it('isUsableCredential is false for every non-real state', () => {
    expect(isUsableCredential('sk-or-v1-real')).toBe(true);
    expect(isUsableCredential(MARKER)).toBe(false);
    expect(isUsableCredential('')).toBe(false);
    expect(isUsableCredential(undefined)).toBe(false);
  });

  it('NON-VACUOUS: the old truthiness guard would have accepted the marker', () => {
    // The exact pre-fix predicate on geminiService/openRouterService:
    const oldGuard = (k: string | null) => !!k && k.length > 0;
    expect(oldGuard(MARKER)).toBe(true); // the bug: a marker passed as configured
    expect(isUsableCredential(MARKER)).toBe(false); // the fix
  });

  it('detects a marker embedded in an error message', () => {
    expect(isEncryptionFailureMarker(`openrouter failed: ${MARKER}`)).toBe(true);
    expect(isEncryptionFailureMarker('OpenRouter API error: 401')).toBe(false);
  });
});

describe('classifyCloudFailure — the five required causes', () => {
  it('401/403 → CREDENTIAL_REJECTED_BY_PROVIDER', () => {
    const f = classifyCloudFailure(new Error('Gemini API error: 403 - PERMISSION_DENIED'));
    expect(f.code).toBe('CREDENTIAL_REJECTED_BY_PROVIDER');
    expect(f.reason).toMatch(/rejected the API key/i);
    expect(f.fix).toMatch(/Settings/);
  });

  it('a decryption marker → CREDENTIAL_DECRYPT_FAILED (not a provider rejection)', () => {
    const f = classifyCloudFailure(new Error(MARKER));
    expect(f.code).toBe('CREDENTIAL_DECRYPT_FAILED');
    expect(f.reason).toMatch(/could not be decrypted/i);
    expect(f.fix).toMatch(/Re-enter the key/i);
  });

  it('no key → CREDENTIAL_NOT_CONFIGURED', () => {
    expect(classifyCloudFailure(new Error('Gemini API key not configured')).code).toBe(
      'CREDENTIAL_NOT_CONFIGURED'
    );
    expect(classifyCloudFailure(new Error('OpenRouter API key not configured')).code).toBe(
      'CREDENTIAL_NOT_CONFIGURED'
    );
  });

  it('404 / model not found → MODEL_UNAVAILABLE', () => {
    expect(classifyCloudFailure(new Error('Gemini API error: 404 - not found')).code).toBe(
      'MODEL_UNAVAILABLE'
    );
  });

  it('network failure → PROVIDER_UNREACHABLE', () => {
    expect(classifyCloudFailure(new TypeError('Failed to fetch')).code).toBe('PROVIDER_UNREACHABLE');
  });
});

describe('a decryption marker is never installed as a live credential', () => {
  it('geminiService refuses the marker and reports not-configured', () => {
    geminiService.setApiKey(MARKER);
    expect(geminiService.isConfigured()).toBe(false);
    // A real key still works.
    geminiService.setApiKey('AIzaSyA-real-key-value-1234567890');
    expect(geminiService.isConfigured()).toBe(true);
  });

  it('openRouterService refuses the marker and reports not-configured', () => {
    openRouterService.setApiKey(MARKER);
    expect(openRouterService.isConfigured()).toBe(false);
    openRouterService.setApiKey('sk-or-v1-real-key-value');
    expect(openRouterService.isConfigured()).toBe(true);
  });
});
