/**
 * B2 reliability remediation — the two presentation rules that were silent.
 *
 * 1. ChatInterface replaced the streamed answer with `finalResponse.content`
 *    unconditionally. A timeout notice had been streamed and then the
 *    controller returned `content: ''`, so the notice vanished. The final body
 *    may WIN, but an empty final body must never ERASE what the user read.
 *
 * 2. The local wait indicator rotated invented activities ("Baking…",
 *    "Honking…", "Vibing…"). On CPU the real state is "processing the prompt /
 *    waiting for the first token", which can take minutes. The label is now
 *    truthful and never reports an invented percentage.
 */
import { describe, expect, it } from 'vitest';
import { resolveFinalAssistantContent } from '../lib/assistantFinalContent';
import { localModelWaitLabelKey } from '../lib/localModelStatus';

describe('final assistant content — an empty response cannot erase the stream', () => {
  it('keeps a non-empty final body (the authoritative persisted version)', () => {
    expect(resolveFinalAssistantContent('Final answer.', 'Streamed answer.')).toBe('Final answer.');
  });

  it('keeps the streamed timeout notice when the final body is empty', () => {
    const notice = '**The local AI model did not respond in time.**';
    expect(resolveFinalAssistantContent('', notice)).toBe(notice);
    expect(resolveFinalAssistantContent(undefined, notice)).toBe(notice);
    expect(resolveFinalAssistantContent(null, notice)).toBe(notice);
  });

  it('does not treat whitespace as an answer', () => {
    expect(resolveFinalAssistantContent('   \n', 'kept')).toBe('kept');
  });

  it('returns an empty string only when nothing was ever shown', () => {
    expect(resolveFinalAssistantContent('', '')).toBe('');
  });
});

describe('local model wait label — truthful, no invented progress', () => {
  const base = {
    provider: 'ollama',
    warmingUp: false,
    firstTokenReceived: false,
    cancelling: false,
  };

  it('describes prompt processing while the first token is pending', () => {
    expect(localModelWaitLabelKey(base)).toBe('ai:localModelWaitingFirstToken');
  });

  it('uses the real warmup state when the app is loading the model', () => {
    expect(localModelWaitLabelKey({ ...base, warmingUp: true })).toBe('ai:loadingModel');
  });

  it('says it is cancelling once Stop has been pressed', () => {
    expect(localModelWaitLabelKey({ ...base, cancelling: true })).toBe('ai:cancelling');
  });

  it('stops describing a wait once a token has arrived', () => {
    expect(localModelWaitLabelKey({ ...base, firstTokenReceived: true })).toBeNull();
  });

  it('does not claim a local state for cloud or hybrid turns', () => {
    expect(localModelWaitLabelKey({ ...base, provider: 'openrouter' })).toBeNull();
    expect(localModelWaitLabelKey({ ...base, provider: 'hybrid' })).toBeNull();
  });

  it('says an authorization prompt is open, without claiming anything is running', () => {
    expect(localModelWaitLabelKey({ ...base, consentPending: true })).toBe(
      'ai:cloudConsentWaiting'
    );
    // Every provider: the fact is about the prompt, not the model.
    expect(
      localModelWaitLabelKey({ ...base, provider: 'hybrid', consentPending: true })
    ).toBe('ai:cloudConsentWaiting');
    expect(
      localModelWaitLabelKey({ ...base, provider: 'openrouter', consentPending: true })
    ).toBe('ai:cloudConsentWaiting');
  });

  it('lets Stop win over an open authorization prompt', () => {
    expect(
      localModelWaitLabelKey({ ...base, cancelling: true, consentPending: true })
    ).toBe('ai:cancelling');
  });
});
