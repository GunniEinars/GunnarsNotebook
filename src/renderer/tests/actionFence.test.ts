/**
 * The ```action block is hidden from the chat — whatever the chunk boundaries.
 *
 * Found by the 3.67.1 native harness: a refusal read
 * "Marking that done.\n```actio\n\n… is frozen …". The stream filter withheld a
 * partial fence only at the very START of a reply, so when prose came first and
 * a chunk ended inside the marker, "```actio" was shown and the block detected
 * one chunk too late. Real cloud models stream exactly that shape.
 *
 * This drives the helper exactly as `agentController.streamChunk` does — the
 * withheld tail fed back with the next chunk, a flush at the end — across EVERY
 * split point of a real reply, so no boundary can leak a fragment.
 */

import { describe, it, expect } from 'vitest';
import { ACTION_FENCE, splitAtActionFence } from '../lib/atlasRuntime/actionFence';

/** Mirror of the stream loop: returns what the user would see. */
function stream(chunks: string[]): string {
  let held = '';
  let fenced = false;
  let shown = '';
  for (const chunk of chunks) {
    if (fenced) continue;
    const split = splitAtActionFence(held + chunk);
    held = split.held;
    if (split.fenced) {
      fenced = true;
      shown += split.show;
      held = '';
      continue;
    }
    shown += split.show;
  }
  if (!fenced) shown += held; // flushHeldTail
  return shown;
}

const REPLY = 'Marking that done.\n```action\n{"name":"update_task","args":{"status":"done"}}\n```';

describe('no fragment of the fence is ever shown', () => {
  it('for every two-chunk split of a prose + action reply', () => {
    for (let i = 1; i < REPLY.length; i++) {
      const shown = stream([REPLY.slice(0, i), REPLY.slice(i)]);
      expect(shown, `split at ${i}`).toBe('Marking that done.\n');
      expect(shown).not.toContain('`');
    }
  });

  it('for a character-by-character stream', () => {
    expect(stream([...REPLY])).toBe('Marking that done.\n');
  });

  it('a reply that IS an action block shows nothing', () => {
    expect(stream([...'```action\n{"name":"list_tasks"}\n```'])).toBe('');
  });
});

describe('ordinary backticks still reach the user', () => {
  it('a code fence that is not an action block is shown whole', () => {
    const reply = 'Here is the query:\n```sql\nSELECT 1;\n```\nDone.';
    for (let i = 1; i < reply.length; i++) {
      expect(stream([reply.slice(0, i), reply.slice(i)]), `split at ${i}`).toBe(reply);
    }
  });

  it('a reply that ENDS in a backtick is flushed, not swallowed', () => {
    expect(stream(['Use the `rfiNo`', ' field `'])).toBe('Use the `rfiNo` field `');
  });

  it('the fence constant is the marker the parser reads', () => {
    expect(ACTION_FENCE).toBe('```action');
  });
});
