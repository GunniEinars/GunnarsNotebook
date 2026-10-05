/**
 * The deterministic presentation boundary: a read-only tool result is moved
 * from the assistant body into the expandable summary — verbatim, never
 * truncated — while a write receipt is left alone.
 */
import { describe, expect, it } from 'vitest';

import { splitToolResults, toolResultRowCount } from '../lib/toolResultPresentation';

const READ = 'Found 2 tasks (today is 05.10.2026):\n- [todo] A (no due date) (ID: aaa)\n- [done] B (no due date) (ID: bbb)';

describe('toolResultRowCount', () => {
  it('reads the count from the listing header', () => {
    expect(toolResultRowCount(READ)).toBe(2);
    expect(toolResultRowCount('Found 12 RFI(s) (today is 05.10.2026):\n- [draft] x')).toBe(12);
  });

  it('falls back to counting explicit row lines for a search result', () => {
    expect(toolResultRowCount('- one\n- two\n- three')).toBe(3);
  });

  it('is 0 for a non-listing', () => {
    expect(toolResultRowCount('Task "X" created.')).toBe(0);
    expect(toolResultRowCount('')).toBe(0);
  });
});

describe('splitToolResults', () => {
  it('removes a read-only result from the body and keeps the synthesis', () => {
    const content = `${READ}\n\nI found two tasks; one is already done.`;
    const { body, results } = splitToolResults(content, [
      { name: 'list_tasks', args: {}, resultContent: READ },
    ]);
    expect(body).toBe('I found two tasks; one is already done.');
    expect(results).toEqual([{ name: 'list_tasks', result: READ }]);
    // Verbatim: the full result — every id — is preserved, not truncated.
    expect(results[0].result).toContain('bbb');
  });

  it('never removes a write receipt', () => {
    const receipt = 'Task "Steypa" created. (ID: 11111111-1111-1111-1111-111111111111)';
    const { body, results } = splitToolResults(receipt, [
      { name: 'create_task', args: {}, resultContent: receipt },
    ]);
    expect(body).toBe(receipt);
    expect(results).toEqual([]);
  });

  it('leaves content that does not contain the result untouched', () => {
    const content = 'Nothing to collapse here.';
    const { body } = splitToolResults(content, [
      { name: 'list_tasks', args: {}, resultContent: READ },
    ]);
    expect(body).toBe(content);
  });

  it('handles several read results and is idempotent', () => {
    const other = 'Found 1 risk(s):\n- [open] Score 25/25 — X (ID: rrr)';
    const content = `${READ}\n${other}\n\nSummary.`;
    const first = splitToolResults(content, [
      { name: 'list_tasks', args: {}, resultContent: READ },
      { name: 'list_risks', args: {}, resultContent: other },
    ]);
    expect(first.body).toBe('Summary.');
    expect(first.results).toHaveLength(2);

    const second = splitToolResults(first.body, [
      { name: 'list_tasks', args: {}, resultContent: READ },
      { name: 'list_risks', args: {}, resultContent: other },
    ]);
    expect(second.body).toBe('Summary.');
    expect(second.results).toHaveLength(2);
  });

  it('falls back to a concise first line when there is no synthesis', () => {
    const { body } = splitToolResults(READ, [{ name: 'list_tasks', args: {}, resultContent: READ }]);
    expect(body).toBe('Found 2 tasks (today is 05.10.2026):');
  });

  it('is a no-op with no calls', () => {
    expect(splitToolResults('hello', [])).toEqual({ body: 'hello', results: [] });
  });

  it('preserves the original bytes when nothing is removed', () => {
    // A user message (or any message without a matching read result) must render
    // exactly as before — no trimming, no newline collapsing.
    const content = 'line one\n\n\nline two  ';
    expect(splitToolResults(content, []).body).toBe(content);
    expect(
      splitToolResults(content, [{ name: 'list_tasks', args: {}, resultContent: 'not present' }]).body,
    ).toBe(content);
  });
});
