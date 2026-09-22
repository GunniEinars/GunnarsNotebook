/**
 * Note drafts — what the Notes editor is allowed to lose, and what it is not.
 *
 * THE BUG THIS MODULE EXISTS FOR: the editor autosaved an *existing* note
 * 2 s after a keystroke, and dropped the pending write in three places —
 * selecting another note, unmounting the page, and (for a brand-new note)
 * never starting one at all, because the effect required `selectedNote`.
 * Type, click another note, and the paragraph was gone with no error. Type
 * into a new note, navigate away, and everything was gone. On a page whose
 * whole job is capturing what the PM just heard, silent loss of the last two
 * seconds is the worst possible failure — and the fix is not a longer timer,
 * it is persisting on the way out as well as on the way through.
 *
 * The rules here are pure so they can be pinned by tests, and `persistNoteDraft`
 * is the ONE implementation of "write the editor to the database" — manual
 * Save, autosave and the navigational flush all call it, so they cannot drift.
 *
 * Records go in the database, never in a browser draft: an autosaved new note
 * becomes a real row (`note_create`), which is the same durability guarantee
 * every other record in this app has.
 */

import type { Note, NoteImage } from '@/shared/types';

export interface NoteDraft {
  title: string;
  content: string;
  projectId: string | null;
  images: NoteImage[];
}

export interface SavedNoteSnapshot {
  title: string;
  content: string;
  projectId: string | null;
  images: NoteImage[];
}

/** What the editor held the last time it was successfully written. */
export function snapshotOf(draft: NoteDraft): SavedNoteSnapshot {
  return {
    title: draft.title,
    content: draft.content,
    projectId: draft.projectId,
    images: draft.images,
  };
}

/**
 * Is there anything to write?
 *
 * For an EXISTING note, only an actual difference counts — an untouched note
 * must not be re-written just because the page was left (that would bump
 * `updatedAt` and reorder the list under the user).
 *
 * For a NEW note, "anything at all has been typed" counts. There is no saved
 * state to compare against, and the whole point is that the words survive
 * navigation.
 */
export function isNoteDraftDirty(draft: NoteDraft, saved: SavedNoteSnapshot | null): boolean {
  if (!saved) {
    return draft.title.trim().length > 0 || draft.content.trim().length > 0 || draft.images.length > 0;
  }
  return (
    draft.title !== saved.title ||
    draft.content !== saved.content ||
    draft.projectId !== saved.projectId ||
    !imagesEqual(draft.images, saved.images)
  );
}

function imagesEqual(a: NoteImage[], b: NoteImage[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((img, i) => img.id === b[i].id && img.dataUrl === b[i].dataUrl);
}

/**
 * Metadata for a note write: the note's own keys are PRESERVED.
 *
 * The editor used to send `metadata: {}` whenever there were no images, and
 * `note_update` replaces the metadata value wholesale when the key is present —
 * so autosaving an edit quietly dropped every other key on the note (the
 * dismissed flag among them). `images` is the only key this editor owns, and it
 * is removed only when the user actually removed the last image.
 */
export function mergeNoteMetadata(existing: unknown, images: NoteImage[]): Record<string, unknown> {
  const base: Record<string, unknown> = parseMetadata(existing);
  const next: Record<string, unknown> = { ...base };
  if (images.length > 0) next.images = images;
  else delete next.images;
  return next;
}

export function parseMetadata(existing: unknown): Record<string, unknown> {
  if (typeof existing === 'string') {
    try {
      const parsed = JSON.parse(existing);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    return existing as Record<string, unknown>;
  }
  return {};
}

/**
 * The title a NEW note is created with.
 *
 * `note_create` already falls back to the English "Untitled", which reads wrong
 * in an Icelandic UI and is not editable-looking; the caller passes its own
 * localized label instead. A note is never refused for having no title — losing
 * the content to enforce a title would be the wrong trade on this page.
 */
export function noteTitleForCreate(title: string, untitledLabel: string): string {
  return title.trim().length > 0 ? title : untitledLabel;
}

export interface PersistNoteDraftResult {
  /** The row that now holds the draft — created when the editor had no note. */
  note: Note | null;
  created: boolean;
}

/**
 * Write the editor to the database.
 *
 * Throws on failure — the caller decides whether the user hears a toast
 * (manual Save, switching notes) or only the in-app log (unmount flush, where
 * there is no longer a surface to toast on).
 */
export async function persistNoteDraft(
  invoke: (cmd: string, args?: unknown) => Promise<unknown>,
  draft: NoteDraft,
  current: Note | null,
  untitledLabel: string,
): Promise<PersistNoteDraftResult> {
  const metadata = mergeNoteMetadata(current?.metadata, draft.images);
  if (current) {
    await invoke('note:update', {
      id: current.id,
      data: {
        title: draft.title,
        content: draft.content,
        projectId: draft.projectId,
        metadata,
      },
    });
    return { note: current, created: false };
  }

  const created = await invoke('note:create', {
    title: noteTitleForCreate(draft.title, untitledLabel),
    content: draft.content,
    projectId: draft.projectId,
    metadata,
    tags: [],
  });
  return { note: (created as Note) ?? null, created: true };
}
