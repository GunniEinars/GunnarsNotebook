/**
 * Fresh-conversation source grounding (2026-11-07).
 *
 * Measured live: after a process restart and a new conversation, Atlas answered
 * the project-state question correctly from durable records but did not name the
 * source documents. Two concrete causes were reproduced:
 *
 *   1. "Which source documents support the tender dates and unresolved piling
 *      issue?" matched none of `detectRAGQuery`'s English patterns, so retrieval
 *      never ran.
 *   2. Even when retrieval DID run, the result rendered the chunk's section title
 *      ("Document Section", "Timetable") and never the OWNING document's name —
 *      so the model had no document name to cite.
 *
 * The fix is deliberately small: recognise the provenance question, and render
 * the owning document row's name that retrieval already resolved. Nothing here
 * can invent a citation.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ragService } from '../lib/ragService';

const REPO = join(__dirname, '..', '..', '..');

describe('a source-provenance question enters retrieval', () => {
  const QUESTION = 'Which source documents support the tender dates and unresolved piling issue?';

  it('recognises the exact measured question', () => {
    expect(ragService.detectRAGQuery(QUESTION)).toBe(true);
  });

  it('recognises the common variants', () => {
    for (const q of [
      'What documents support the tender issue date?',
      'Which supporting documents mention the piling method?',
      'Name the source files that state the groundwater level.',
      "Review the requirements in this project's documents and prepare a task plan.",
      'Use our project documents to prepare the plan.',
    ]) {
      expect(`${q}:${ragService.detectRAGQuery(q)}`).toBe(`${q}:true`);
    }
  });

  it('does not turn ordinary conversation into a document search', () => {
    for (const q of ['Create a task called Pour concrete', 'How are you?', 'What is the project status?']) {
      expect(`${q}:${ragService.detectRAGQuery(q)}`).toBe(`${q}:false`);
    }
  });
});

describe('retrieval renders a nameable source document', () => {
  it('the search tool renders the owning document name and asks for it', () => {
    const source = readFileSync(join(REPO, 'src', 'renderer', 'lib', 'toolExecutor.ts'), 'utf8');
    expect(source).toContain('owningDocument');
    expect(source).toMatch(/Document:\s*\$\{String\(owningDocument\.name\)/);
    expect(source).toContain('Never invent or guess a document name.');
  });

  it('the automatic RAG context names the document and asks for it', () => {
    const source = readFileSync(join(REPO, 'src', 'renderer', 'lib', 'ragService.ts'), 'utf8');
    expect(source).toContain('owningDocumentName');
    expect(source).toContain('| document: ${owningDocumentName}');
    expect(source).toContain('Never invent a document.');
  });
});
