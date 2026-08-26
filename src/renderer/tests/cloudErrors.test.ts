/**
 * A failure must name its own cause.
 *
 * Reported live: Gemini started failing with "check your API key and model" —
 * the generic fallback, which told the user nothing. They switched to
 * OpenRouter, picked a free model with $18 of credit on the account, and got
 * "Not responding — check API key / model ID" from the model test and
 * "rate limit reached" from chat. Two different messages for one cause, neither
 * of which was the truth: OpenRouter's `:free` models are capped per minute
 * regardless of balance, and one Atlas turn makes several calls.
 *
 * The model test was a bare `catch {}`, so a 429, a 402, a 404 and a dead
 * network were indistinguishable. These pin that each is now named.
 */

import { describe, it, expect } from 'vitest';
import { classifyCloudFailure, explainCloudFailure, isFreeOpenRouterModel } from '../lib/cloudErrors';

const or = (status: number, body = '{}') =>
  new Error(`OpenRouter API error: ${status} - ${body}`);

describe('classifyCloudFailure', () => {
  it('names a rate limit, and blames the free tier rather than the key', () => {
    const f = classifyCloudFailure(or(429), 'deepseek/deepseek-r1:free');
    expect(f.status).toBe(429);
    expect(f.reason).toMatch(/rate-limited/i);
    expect(f.fix).toMatch(/per MINUTE/i);
    // The user's actual situation: credit is not the problem.
    expect(f.fix).toMatch(/no matter how much credit/i);
  });

  it('does not blame the free tier when the model is paid', () => {
    const f = classifyCloudFailure(or(429), 'google/gemini-3.1-flash-lite');
    expect(f.reason).toMatch(/rate-limited/i);
    expect(f.fix).not.toMatch(/free/i);
  });

  it.each([
    [401, /rejected the API key/i],
    [403, /rejected the API key/i],
    [402, /billing/i],
    [404, /does not have/i],
    [500, /server error/i],
    [503, /server error/i],
  ])('names an HTTP %i correctly', (status, pattern) => {
    expect(classifyCloudFailure(or(status), 'some/model').reason).toMatch(pattern);
  });

  it('distinguishes a timeout from an unreachable host', () => {
    expect(classifyCloudFailure(new Error('The operation timed out')).reason).toMatch(/timed out/i);
    expect(classifyCloudFailure(new TypeError('Failed to fetch')).reason).toMatch(/could not be reached/i);
  });

  it('names a missing key as a missing key, not a network problem', () => {
    expect(classifyCloudFailure(new Error('OpenRouter API key not configured')).reason).toMatch(
      /No API key is configured/i
    );
  });

  it('names a context overflow', () => {
    expect(classifyCloudFailure(new Error('context_length_exceeded')).reason).toMatch(/context window/i);
  });

  it('shows what was actually thrown when it recognises nothing', () => {
    // Better an unfamiliar provider string than a confident wrong diagnosis.
    const f = classifyCloudFailure(new Error('Kernel panic in the tensor mines'));
    expect(f.reason).toContain('Kernel panic in the tensor mines');
    expect(f.fix).toBeUndefined();
  });

  it('truncates a huge provider body instead of dumping it into the chat', () => {
    const f = classifyCloudFailure(new Error('x'.repeat(2000)));
    expect(f.reason.length).toBeLessThan(320);
    expect(f.reason.endsWith('…')).toBe(true);
  });

  it('handles a non-Error throw and an empty message', () => {
    expect(classifyCloudFailure('just a string').reason).toContain('just a string');
    expect(classifyCloudFailure(new Error('')).reason).toMatch(/no error message/i);
    expect(classifyCloudFailure(undefined).reason).toMatch(/no error message/i);
  });
});

describe('isFreeOpenRouterModel', () => {
  it('recognises the :free suffix, which is what carries the hard cap', () => {
    expect(isFreeOpenRouterModel('deepseek/deepseek-r1:free')).toBe(true);
    expect(isFreeOpenRouterModel('DeepSeek/Model:FREE')).toBe(true);
    expect(isFreeOpenRouterModel('google/gemini-3.1-flash-lite')).toBe(false);
    expect(isFreeOpenRouterModel(undefined)).toBe(false);
  });
});

describe('explainCloudFailure', () => {
  it('reads as one actionable sentence', () => {
    const line = explainCloudFailure(or(429), 'x/y:free');
    expect(line).toMatch(/429/);
    expect(line).toMatch(/paid model|wait a minute/i);
  });
});
