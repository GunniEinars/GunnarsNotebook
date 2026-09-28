/**
 * 3.78.1 — a Notebook document's size is its FILE size, or it says what the
 * number measures. It is never a rounded extracted-text length.
 *
 * Reported live: two 2.2 MB / 4.2 MB photographs whose vision captions are
 * 136 / 144 characters displayed as "0 KB" in the Sources panel and the chat
 * document selector, because all three call sites computed
 * `Math.round(doc.content.length / 1024)` — the TEXT. A healthy uploaded image
 * that reads as an empty file is a defect of its own: the user cannot tell it
 * from a failed upload.
 *
 * The real byte size was already in the list payload (`metadata.size`, written
 * by `knowledgebase_upload_file`). The old expression is asserted here so this
 * suite cannot go vacuous.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentSizeLabel, formatByteSize } from '../lib/documentSize';

/** The two real pilot images, as `knowledgebase_list_documents` returns them. */
const EAST = { content: 'x'.repeat(136), metadata: { size: 2210483 } };
const WEST = { content: 'x'.repeat(144), metadata: { size: 4247571 } };

describe('the label is the file, not the extracted text', () => {
  it('shows the real size for the two pilot photographs', () => {
    expect(documentSizeLabel(EAST)).toBe('2.1 MB');
    expect(documentSizeLabel(WEST)).toBe('4.1 MB');
  });

  it('the OLD expression is what produced "0 KB" on those very rows', () => {
    // The witness: content length, not bytes — this is the bug, stated.
    expect(`${Math.round((EAST.content?.length || 0) / 1024)}KB`).toBe('0KB');
    expect(`${Math.round((WEST.content?.length || 0) / 1024)}KB`).toBe('0KB');
    // And the new label cannot produce that reading.
    expect(documentSizeLabel(EAST)).not.toContain('0');
  });

  it('a genuinely empty stored file says 0 B, not a rounded zero', () => {
    expect(documentSizeLabel({ content: '', metadata: { size: 0 } })).toBe('0 B');
  });

  it('a document with no file at all labels the number it does show', () => {
    // App-authored rows (a digest, an app-created note) have no file bytes.
    expect(documentSizeLabel({ content: 'a'.repeat(149) })).toBe('149 B text');
    expect(documentSizeLabel({ content: 'a'.repeat(2560) })).toBe('2.5 KB text');
    expect(documentSizeLabel({ content: '' })).toBe('size unknown');
    expect(documentSizeLabel({})).toBe('size unknown');
  });

  it('formatByteSize keeps the 1024 convention and real units', () => {
    expect(formatByteSize(500)).toBe('500 B');
    expect(formatByteSize(1024)).toBe('1.0 KB');
    expect(formatByteSize(1024 * 1024)).toBe('1.0 MB');
    expect(formatByteSize(Number.NaN)).toBe('size unknown');
  });
});

describe('every size display goes through the one helper', () => {
  const files = [
    'src/renderer/components/notebook/SourcesPanel.tsx',
    'src/renderer/components/notebook/EnhancedChatPanel.tsx',
    'src/renderer/components/notebook/DigestModal.tsx',
  ];
  it('no call site computes a size from content.length any more', () => {
    for (const file of files) {
      const src = readFileSync(join(process.cwd(), file), 'utf8');
      expect(src, `${file} still rounds content length into KB`).not.toMatch(
        /Math\.round\(\(doc\.content\?\.length/
      );
      expect(src, `${file} does not use documentSizeLabel`).toContain('documentSizeLabel(doc)');
    }
  });
});
