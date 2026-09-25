/**
 * 3.69.1 — a large artifact edit reaches the user as a card they can apply.
 *
 * Found by the native artifact journey, not by any unit test: `edit_artifact`
 * put its proposal on `metadata.artifactEditPreview` and both chat surfaces
 * render that key from the MESSAGE's metadata — but nothing copied it from the
 * tool result onto the response. The card never rendered on any surface, while
 * the answer told the user to "review the proposal and confirm it". 3.69.0's
 * tests inspected the tool result only, which is why they stayed green.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { latestArtifactEditPreview } from '../lib/agentController';
import { describeProposedEdit } from '../lib/toolExecutor';

const preview = (artifactId: string) => ({
  artifactId,
  artifactTitle: 'Langt skjal',
  projectId: 'p1',
  baseRevisionId: 'rev1',
  summary: 's',
  counts: { inserted: 0, replaced: 0, deleted: 5, moved: 0, linked: 0, totalBlocksAfter: 8 },
  reason: 'removes 5 blocks',
  ops: [],
});

describe('the preview travels from the tool result to the chat message', () => {
  it('the turn’s proposal is what the response carries', () => {
    const calls = [
      { name: 'read_artifact', resultMetadata: {} },
      { name: 'edit_artifact', resultMetadata: { notApplied: true, artifactEditPreview: preview('a1') } },
    ];
    expect(latestArtifactEditPreview(calls)?.artifactId).toBe('a1');
  });

  it('the newest proposal wins when there are two', () => {
    const calls = [
      { name: 'edit_artifact', resultMetadata: { notApplied: true, artifactEditPreview: preview('a1') } },
      { name: 'edit_artifact', resultMetadata: { notApplied: true, artifactEditPreview: preview('a2') } },
    ];
    expect(latestArtifactEditPreview(calls)?.artifactId).toBe('a2');
  });

  it('an edit that APPLIED later in the same turn supersedes an earlier proposal', () => {
    const calls = [
      { name: 'edit_artifact', resultMetadata: { notApplied: true, artifactEditPreview: preview('a1') } },
      { name: 'edit_artifact', resultMetadata: {} },
    ];
    expect(latestArtifactEditPreview(calls)).toBeUndefined();
  });

  it('a refused edit (no proposal) does not hide an earlier proposal', () => {
    const calls = [
      { name: 'edit_artifact', resultMetadata: { notApplied: true, artifactEditPreview: preview('a1') } },
      { name: 'edit_artifact', resultMetadata: { notApplied: true } },
    ];
    expect(latestArtifactEditPreview(calls)?.artifactId).toBe('a1');
  });

  it('no artifact edit, no card', () => {
    expect(latestArtifactEditPreview([{ name: 'create_task', resultMetadata: {} }])).toBeUndefined();
  });

  it('the chat response metadata is built from it (the missing wire)', () => {
    const source = readFileSync(join(__dirname, '../lib/agentController.ts'), 'utf8');
    expect(source).toMatch(/artifactEditPreview:\s*latestArtifactEditPreview\(executedToolCalls\)/);
    // Both surfaces render the card from the message metadata they copy whole.
    for (const surface of ['../components/ai/ChatInterface.tsx', '../components/notebook/EnhancedChatPanel.tsx']) {
      const text = readFileSync(join(__dirname, surface), 'utf8');
      expect(text).toMatch(/message\.metadata\?\.artifactEditPreview/);
    }
  });
});

describe('the proposal text is conditional', () => {
  it('describes what WOULD happen, from the counts', () => {
    expect(describeProposedEdit({ inserted: 0, replaced: 0, deleted: 5, moved: 0, linked: 0 })).toBe('would remove 5 blocks');
    expect(describeProposedEdit({ inserted: 12, replaced: 1, deleted: 0, moved: 3, linked: 1 })).toBe(
      'would rewrite 1 block, would add 12 blocks, would move 3 blocks, would add 1 link'
    );
    expect(describeProposedEdit({ inserted: 0, replaced: 0, deleted: 0, moved: 0, linked: 0 })).toBe('would change the document');
  });
});

describe('the chat stream DELIVERS its finished response', () => {
  it('every response-returning exit of processMessageStream yields that response first', () => {
    // Both chat surfaces read the final AgentResponse with `for await`, which
    // never sees a generator's RETURN value. The fast paths yielded theirs; the
    // model path only returned it — so a model-driven write's verified line and
    // a large-edit preview card never reached the live chat (native proof:
    // artifact-journey 1-verified / 5-preview, on the build before this fix).
    const source = readFileSync(join(__dirname, '../lib/agentController.ts'), 'utf8');
    const start = source.indexOf('async *processMessageStream(');
    const end = source.indexOf('private async deriveTurnWriteAuthority', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const lines = source.slice(start, end).split('\n');
    const unyielded: string[] = [];
    lines.forEach((line, i) => {
      const m = line.match(/^\s*return ([a-zA-Z]*[Rr]esponse);/);
      if (!m) return;
      const window = lines.slice(Math.max(0, i - 3), i).join('\n');
      if (!new RegExp(`yield ${m[1]};`).test(window)) unyielded.push(`${m[1]} (line ${i})`);
    });
    expect(unyielded).toEqual([]);
  });
});

describe('an edit turn can name the blocks it edits', () => {
  const source = readFileSync(join(__dirname, '../lib/agentController.ts'), 'utf8');

  it('the open document is shown with its block ids, for a turn that edits it, in its own project only', () => {
    // Found live: the model was told "edit the artifact in scope" and shown no
    // block id, so a structured patch could only guess (native proof:
    // artifact-journey 4-open-doc).
    const start = source.indexOf('const editsOpenDocument');
    const edit = source.indexOf('if (editsOpenDocument && surfaceArtifactId)', start);
    expect(start).toBeGreaterThan(-1);
    expect(edit).toBeGreaterThan(start);
    const decl = source.slice(start, source.indexOf(';', start));
    expect(decl).toMatch(/capability\.target === 'edit_artifact'/);
    const block = source.slice(edit, edit + 1600);
    expect(block).toMatch(/open\.detail\.summary\.projectId === turnProject/);
    expect(block).toMatch(/renderBlocksForModel\(/);
    expect(block).toContain('# The document open on screen');
  });

  it('a publish turn names the open document by identity (found live: it created a second one)', () => {
    const at = source.indexOf('const publishesOpenDocument');
    expect(at).toBeGreaterThan(-1);
    const block = source.slice(at, at + 1400);
    expect(block).toMatch(/capability\.target === 'publish_artifact'/);
    expect(block).toMatch(/open\.summary\.projectId === turnProject/);
    expect(block).toContain('call publish_artifact with this id');
  });

  it('a tasks-from-document turn names the open document too (found live: "the action items are not available")', () => {
    const at = source.indexOf('const tasksFromOpenDocument');
    expect(at).toBeGreaterThan(-1);
    const block = source.slice(at, at + 1600);
    expect(block).toMatch(/capability\.tasksFromDocument === true/);
    expect(block).toMatch(/open\.summary\.projectId === turnProject/);
    expect(block).toContain('call create_artifact_tasks with this id');
  });

  it('reading a document is a step the turn may act on (read_artifact triggers the follow-up)', () => {
    const reads = source.slice(source.indexOf('const EVIDENCE_READS'), source.indexOf('const hasEvidenceRead'));
    expect(reads).toContain("'read_artifact'");
  });
});
