/**
 * A read result is evidence, never the assistant's answer.
 *
 * Reproduced live 2026-11-11: a project-analysis turn appended every read result
 * to the body, producing a 96 KB dump and no synthesis. The visible receipt is
 * now short; the model's follow-up fact block is separate and bounded; the full
 * result still travels in the collapsed diagnostics.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  boundToolFacts,
  buildReadToolReceipt,
  buildToolFactsForModel,
} from '../lib/toolResultPresentation';

describe('buildReadToolReceipt', () => {
  it('summarises a listing by its own row count', () => {
    const result = 'Found 34 tasks:\n- [open] A (ID: 1)\n- [open] B (ID: 2)';
    expect(buildReadToolReceipt('list_tasks', result)).toBe('Read 34 record(s) from list_tasks.');
  });

  it('keeps a refusal/error explanation instead of inventing a count', () => {
    const refusal =
      'This cloud request was authorized for one project only, and this tool reads records across every project. Nothing was changed.';
    expect(buildReadToolReceipt('fetch_inbox', refusal)).toBe(refusal);
    expect(buildReadToolReceipt('read_communication', 'Could not read the communication (x).')).toBe(
      'Could not read the communication (x).'
    );
  });

  it('does not echo a long successful read body', () => {
    const body = `Found 3 documents:\n${'document row with a long excerpt '.repeat(200)}`;
    const receipt = buildReadToolReceipt('search_knowledge_base', body);
    expect(receipt.length).toBeLessThan(80);
    expect(receipt).not.toContain('long excerpt');
  });

  it('a successful read ending with the wasApplied contract sentence is STILL a receipt', () => {
    // The live 2026-11-12 dump: `read_communication` appends "Read-only. Nothing
    // was changed.", `wasApplied()` reads that sentence as a refusal, and the
    // whole 2 KB body was appended to the chat. The receipt builder must own the
    // read decision before `wasApplied()` is asked.
    const body =
      'Communication record — record type: COMMUNICATION.\n' +
      'Subject: "Neyðarsturta"\n' +
      `Body (verbatim, bounded): "${'x'.repeat(2400)}"\n\nRead-only. Nothing was changed.`;
    const receipt = buildReadToolReceipt('read_communication', body);
    expect(receipt.length).toBeLessThan(200);
    expect(receipt).not.toContain('x'.repeat(200));
  });
});

describe('the controller asks the READ question first', () => {
  it('buildNaturalConfirmation cannot send a read through wasApplied()', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, '..', 'lib', 'agentController.ts'), 'utf8');
    const readBranch = source.indexOf("!isWriteOperationName(action.toLowerCase())");
    const appliedGate = source.indexOf('if (!wasApplied(toolResultText, metadata)) return toolResultText;');
    expect(readBranch).toBeGreaterThan(-1);
    expect(appliedGate).toBeGreaterThan(-1);
    expect(readBranch).toBeLessThan(appliedGate);
  });
});

describe('the model fact block', () => {
  it('carries the result for a read and bounds an oversized one', () => {
    const small = buildToolFactsForModel('list_tasks', 'Found 1 task:\n- A (ID: 1)');
    expect(small).toContain('[list_tasks]');
    expect(small).toContain('A (ID: 1)');

    const huge = buildToolFactsForModel('search_knowledge_base', 'x'.repeat(10_000), 1000);
    expect(huge.length).toBeLessThan(1200);
    expect(huge).toContain('bounded; 10000 chars total');
  });

  it('keeps a write receipt unchanged', () => {
    expect(buildToolFactsForModel('create_task', 'Task "A" created.')).toBe('Task "A" created.');
  });

  it('caps the total facts carried into one follow-up request', () => {
    const blocks = Array.from({ length: 10 }, (_, i) => `[tool_${i}]\n${'y'.repeat(4000)}`);
    const total = boundToolFacts(blocks, 10_000);
    expect(total.length).toBeLessThanOrEqual(10_100);
    expect(total).toContain('more tool output omitted');
  });
});
