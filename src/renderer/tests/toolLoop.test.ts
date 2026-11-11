import { describe, expect, it } from 'vitest';
import { toolLoopNeedsFollowUp } from '../lib/atlasRuntime/toolLoop';

describe('tool follow-up loop — the compound file case', () => {
  it('enters the loop for an outstanding file request even when the first leg produced NO tool call', () => {
    expect(
      toolLoopNeedsFollowUp({
        executedToolCount: 0,
        hasOutstandingFileRequest: true,
        retrievalNeedsFollowUp: false,
        hasCreateResult: false,
      })
    ).toBe(true);
  });

  it('does not loop when nothing ran and nothing is outstanding', () => {
    expect(
      toolLoopNeedsFollowUp({
        executedToolCount: 0,
        hasOutstandingFileRequest: false,
        retrievalNeedsFollowUp: false,
        hasCreateResult: false,
      })
    ).toBe(false);
  });

  it('keeps going after the Word file while the PDF and workbook are outstanding', () => {
    expect(
      toolLoopNeedsFollowUp({
        executedToolCount: 1,
        hasOutstandingFileRequest: true,
        retrievalNeedsFollowUp: false,
        hasCreateResult: true,
      })
    ).toBe(true);
  });

  it('ends the loop after a create when every requested file exists', () => {
    expect(
      toolLoopNeedsFollowUp({
        executedToolCount: 3,
        hasOutstandingFileRequest: false,
        retrievalNeedsFollowUp: true,
        hasCreateResult: true,
      })
    ).toBe(false);
  });

  it('follows up a read that needs a synthesis', () => {
    expect(
      toolLoopNeedsFollowUp({
        executedToolCount: 1,
        hasOutstandingFileRequest: false,
        retrievalNeedsFollowUp: true,
        hasCreateResult: false,
      })
    ).toBe(true);
  });
});
