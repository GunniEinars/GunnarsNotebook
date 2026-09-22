/**
 * The Notes editor must not be able to lose what the PM just typed.
 *
 * Reported shape of the bug, replayed here on the real module the page uses:
 * an existing note autosaved 2 s after a keystroke and the pending write was
 * dropped when another note was selected or the page was left; a NEW note was
 * never autosaved at all (the effect required `selectedNote`). The page now
 * routes manual Save, autosave and the flush on the way out through
 * `persistNoteDraft`, so these tests pin the rules that make that safe:
 *
 *   - a brand-new note with content IS dirty (nothing else would ever save it);
 *   - an untouched note is NOT dirty (leaving a page must not rewrite a row,
 *     bump `updatedAt` and reorder the list under the user);
 *   - creating with no title stores the localized label, never refuses the
 *     write — losing the content to enforce a title is the wrong trade here;
 *   - `metadata` keys the note already owns survive an autosave (the old
 *     `metadata: {}` payload dropped `dismissed` and everything else, because
 *     `note_update` replaces the value wholesale when the key is present).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  isNoteDraftDirty,
  mergeNoteMetadata,
  noteTitleForCreate,
  persistNoteDraft,
  snapshotOf,
  type NoteDraft,
} from '../lib/noteDrafts';
import type { Note, NoteImage } from '@/shared/types';

const img = (id: string, dataUrl = 'data:image/png;base64,AAA'): NoteImage => ({
  id,
  name: `${id}.png`,
  mimeType: 'image/png',
  dataUrl,
});

const draft = (over: Partial<NoteDraft> = {}): NoteDraft => ({
  title: 'Fundarfundur 22.09',
  content: '- RFI-031 svarað',
  projectId: 'p1',
  images: [],
  ...over,
});

const noteRow = (over: Partial<Note> = {}): Note =>
  ({
    id: 'n1',
    title: 'Fundarfundur 22.09',
    content: '- RFI-031 svarað',
    projectId: 'p1',
    metadata: { dismissed: true, other: 'keep me' },
    ...over,
  }) as Note;

describe('isNoteDraftDirty', () => {
  it('a NEW note with only content typed is dirty — nothing else would save it', () => {
    expect(isNoteDraftDirty(draft({ title: '' }), null)).toBe(true);
  });

  it('a NEW note with content typed into the editor body is dirty', () => {
    expect(isNoteDraftDirty({ title: '', content: '<p>athugasemd</p>', projectId: null, images: [] }, null)).toBe(true);
  });

  it('a blank new note is not dirty', () => {
    expect(isNoteDraftDirty({ title: '', content: '', projectId: null, images: [] }, null)).toBe(false);
  });

  it('an unchanged existing note is not dirty — leaving the page must not rewrite it', () => {
    const d = draft();
    expect(isNoteDraftDirty(d, snapshotOf(d))).toBe(false);
  });

  it('a changed title, body, project or image set is dirty', () => {
    const saved = snapshotOf(draft());
    expect(isNoteDraftDirty(draft({ title: 'x' }), saved)).toBe(true);
    expect(isNoteDraftDirty(draft({ content: 'y' }), saved)).toBe(true);
    expect(isNoteDraftDirty(draft({ projectId: 'p2' }), saved)).toBe(true);
    expect(isNoteDraftDirty(draft({ images: [img('a')] }), saved)).toBe(true);
    // Same content in new array identity is NOT a change.
    expect(isNoteDraftDirty(draft({ images: [img('a')] }), snapshotOf(draft({ images: [img('a')] })))).toBe(false);
  });
});

describe('mergeNoteMetadata', () => {
  it('keeps keys the note already owns and only manages images', () => {
    const merged = mergeNoteMetadata({ dismissed: true, other: 'keep me' }, [img('a')]);
    expect(merged.dismissed).toBe(true);
    expect(merged.other).toBe('keep me');
    expect(merged.images).toEqual([img('a')]);
  });

  it('drops images only when the last one was removed', () => {
    expect(mergeNoteMetadata({ images: [img('a')], dismissed: true }, [])).toEqual({ dismissed: true });
  });

  it('reads a metadata value that arrives as a JSON string, and survives junk', () => {
    expect(mergeNoteMetadata('{"dismissed":true}', [])).toEqual({ dismissed: true });
    expect(mergeNoteMetadata('not json', [])).toEqual({});
    expect(mergeNoteMetadata(null, [])).toEqual({});
  });
});

describe('noteTitleForCreate', () => {
  it('uses the localized label rather than refusing the write', () => {
    expect(noteTitleForCreate('   ', '(ónefnt)')).toBe('(ónefnt)');
    expect(noteTitleForCreate('Skoðun á staðnum', '(ónefnt)')).toBe('Skoðun á staðnum');
  });
});

describe('persistNoteDraft — the one write path', () => {
  it('UPDATES an existing note and never creates a second row', async () => {
    const invoke = vi.fn(async () => ({}));
    const current = noteRow();
    const result = await persistNoteDraft(invoke, draft({ title: 'Breytt' }), current, '(ónefnt)');

    expect(invoke).toHaveBeenCalledTimes(1);
    const [cmd, args] = invoke.mock.calls[0] as [string, any];
    expect(cmd).toBe('note:update');
    expect(args.id).toBe('n1');
    expect(args.data.title).toBe('Breytt');
    // The dismissed flag the note already had survives the autosave.
    expect(args.data.metadata.dismissed).toBe(true);
    expect(result.created).toBe(false);
  });

  it('CREATES a new note from a draft that has only a body', async () => {
    const created = noteRow({ id: 'n2', title: '(ónefnt)' });
    const invoke = vi.fn(async () => created);
    const result = await persistNoteDraft(
      invoke,
      { title: '', content: 'Athugasemd frá staðnum', projectId: 'p1', images: [] },
      null,
      '(ónefnt)',
    );

    expect(invoke).toHaveBeenCalledTimes(1);
    const [cmd, args] = invoke.mock.calls[0] as [string, any];
    expect(cmd).toBe('note:create');
    expect(args.title).toBe('(ónefnt)');
    expect(args.content).toBe('Athugasemd frá staðnum');
    expect(result.created).toBe(true);
    expect(result.note?.id).toBe('n2');
  });

  it('propagates a failure so the caller can tell the user', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('database is locked');
    });
    await expect(persistNoteDraft(invoke, draft(), noteRow(), '(ónefnt)')).rejects.toThrow('database is locked');
  });
});
