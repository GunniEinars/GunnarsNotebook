/**
 * Regression cover for the local-mode context bug: a system prompt larger than
 * the char budget made `remaining` negative, and the user's question was
 * replaced with the literal string "...". Local mode hit this on every turn
 * (13.5 KB directive vs an 8000-char budget).
 */

import { describe, it, expect } from 'vitest';
import {
  fitMessagesToBudget,
  truncateAtBoundary,
  USER_FLOOR_CHARS,
} from '../lib/promptBudget';

const sys = (n: number) => ({ role: 'system', content: 'S'.repeat(n) });
const user = (text: string) => ({ role: 'user', content: text });

describe('fitMessagesToBudget', () => {
  it('keeps the user question when the system prompt alone exceeds the budget', () => {
    const question = 'What is the status of the harbour project RFIs?';
    const result = fitMessagesToBudget([sys(13800), user(question)], 8000);

    const last = result.messages[result.messages.length - 1];
    expect(last.content).toBe(question);
    expect(last.content).not.toBe('...');
    expect(result.userTruncated).toBe(false);
  });

  it('reports system overflow so the directive size defect is visible', () => {
    const result = fitMessagesToBudget([sys(13800), user('hi there')], 8000);
    // 8000 - 13800 = -5800 left; floor is USER_FLOOR_CHARS above that.
    expect(result.systemOverflowChars).toBe(USER_FLOOR_CHARS + 5800);
  });

  it('reports no overflow when the system prompt leaves room for the floor', () => {
    const result = fitMessagesToBudget(
      [sys(2000), user('x'.repeat(20000))],
      8000
    );
    expect(result.systemOverflowChars).toBe(0);
    expect(result.userTruncated).toBe(true);
  });

  it('never returns a bare ellipsis as the user message', () => {
    // Sweep the region where the old implementation produced "..."
    for (const sysLen of [7000, 8000, 9000, 13528, 16000, 40000]) {
      const result = fitMessagesToBudget([sys(sysLen), user('Where is CO-002?')], 8000);
      const last = result.messages[result.messages.length - 1];
      expect(last.content.replace(/\./g, '').trim().length).toBeGreaterThan(0);
    }
  });

  it('drops history newest-first instead of the question', () => {
    const messages = [
      sys(1000),
      { role: 'user', content: 'A'.repeat(3000) },
      { role: 'assistant', content: 'B'.repeat(3000) },
      user('C'.repeat(500)),
    ];
    const result = fitMessagesToBudget(messages, 4000);
    expect(result.droppedHistory).toBeGreaterThan(0);
    expect(result.messages[result.messages.length - 1].content).toBe('C'.repeat(500));
    expect(result.userTruncated).toBe(false);
  });

  it('leaves messages untouched when everything fits', () => {
    const messages = [sys(100), user('short')];
    const result = fitMessagesToBudget(messages, 8000);
    expect(result.messages).toBe(messages);
    expect(result.droppedHistory).toBe(0);
  });

  it('ignores shapes it does not own', () => {
    const messages = [user('a'), user('b')];
    expect(fitMessagesToBudget(messages, 1).messages).toBe(messages);
  });
});

describe('truncateAtBoundary', () => {
  it('returns empty for a non-positive limit rather than throwing', () => {
    expect(truncateAtBoundary('hello', 0)).toBe('');
    expect(truncateAtBoundary('hello', -500)).toBe('');
  });

  it('prefers a sentence boundary', () => {
    const text = `${'a'.repeat(60)}. ${'b'.repeat(200)}`;
    expect(truncateAtBoundary(text, 120).endsWith('.')).toBe(true);
  });

  it('falls back to a word boundary', () => {
    const text = `${'word '.repeat(100)}`;
    const out = truncateAtBoundary(text, 50);
    expect(out.endsWith(' ')).toBe(false);
    expect(out.length).toBeLessThanOrEqual(50);
  });
});
