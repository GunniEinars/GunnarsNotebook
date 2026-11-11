/**
 * Project file sources (2026-11-10).
 *
 * Every professional file operation reads an EXISTING project source by its
 * canonical Notebook document id. The model may name a document, but the app
 * resolves it here against the project's linked folders — never by trusting a
 * model-supplied id, never by scanning the filesystem, never across projects.
 *
 * One read path for every file tool. A failure is a failure, not an empty list.
 */

import type { KnowledgeBase, KnowledgeBaseDocument } from '@/shared/types';
import { tauriAdapter } from '../tauriAdapter';

export interface ProjectFileSource {
  documentId: string;
  name: string;
  knowledgeBaseId: string;
  extension: string;
  bytes?: number;
}

export interface ProjectFileIndex {
  folders: KnowledgeBase[];
  documents: KnowledgeBaseDocument[];
  folderNameById: Map<string, string>;
}

export interface SourceResolution {
  ok: boolean;
  sources: ProjectFileSource[];
  reason?: string;
  candidates?: string[];
}

function extensionOf(name: string): string {
  const match = /\.([a-z0-9]{1,8})$/i.exec(String(name ?? '').trim());
  return match ? match[1].toLowerCase() : '';
}

/** Read every document across the project's canonically linked folders. */
export async function readProjectFileIndex(projectId: string): Promise<
  { ok: true; index: ProjectFileIndex } | { ok: false; reason: string }
> {
  const id = String(projectId ?? '').trim();
  if (!id) return { ok: false, reason: 'No project is in scope.' };
  let folders: KnowledgeBase[] = [];
  try {
    const rows = await tauriAdapter.invoke<KnowledgeBase[]>(
      'project:getLinkedKnowledgeBases',
      { id }
    );
    folders = Array.isArray(rows) ? rows : [];
  } catch (e: any) {
    return { ok: false, reason: `The project's notebooks could not be read (${e?.message || String(e)}).` };
  }
  const folderNameById = new Map<string, string>();
  const documents: KnowledgeBaseDocument[] = [];
  const failures: string[] = [];
  for (const folder of folders) {
    if (!folder?.id) continue;
    folderNameById.set(folder.id, folder.name);
    try {
      const rows = await tauriAdapter.invoke<KnowledgeBaseDocument[]>(
        'knowledgebase:listDocuments',
        folder.id
      );
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row?.id) documents.push(row);
      }
    } catch (e: any) {
      failures.push(`${folder.name}: ${e?.message || String(e)}`);
    }
  }
  if (failures.length) {
    // A partial view could pick the wrong source or file into the wrong folder.
    return {
      ok: false,
      reason: `The project's document list could not be fully read (${failures.slice(0, 3).join('; ')}).`,
    };
  }
  return { ok: true, index: { folders, documents, folderNameById } };
}

/** The project's first linked folder, used when a new file has no source folder. */
export function primaryFolder(index: ProjectFileIndex): KnowledgeBase | null {
  return index.folders.find((folder) => !!folder?.id) ?? null;
}

function normalise(value: string): string {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function labelCandidates(doc: KnowledgeBaseDocument, folderName: string): string[] {
  return [doc.name, folderName ? `${doc.name} — ${folderName}` : '', doc.id].filter(Boolean);
}

/**
 * Resolve one requested source. Accepts an id, an exact file name, or an
 * unambiguous substring of the file name. Ambiguity and absence are REFUSED with
 * the candidate list — the same rule every register write follows.
 */
export function resolveOneSource(
  index: ProjectFileIndex,
  reference: string,
  wantedExtensions?: string[]
): SourceResolution {
  const ref = normalise(reference);
  if (!ref) {
    return { ok: false, sources: [], reason: 'A source document is required.' };
  }
  const allowed = (doc: KnowledgeBaseDocument) => {
    if (!wantedExtensions || wantedExtensions.length === 0) return true;
    return wantedExtensions.includes(extensionOf(doc.name));
  };
  const docs = index.documents.filter(allowed);
  const byId = docs.find((doc) => String(doc.id) === String(reference).trim());
  if (byId) return { ok: true, sources: [toSource(byId, index)] };
  const byName = docs.find((doc) => normalise(doc.name) === ref);
  if (byName) return { ok: true, sources: [toSource(byName, index)] };
  const contains = docs.filter((doc) => normalise(doc.name).includes(ref));
  if (contains.length === 1) return { ok: true, sources: [toSource(contains[0], index)] };
  if (contains.length > 1) {
    return {
      ok: false,
      sources: [],
      reason: `More than one source document matches "${reference}".`,
      candidates: contains.slice(0, 12).map((doc) => doc.name),
    };
  }
  return {
    ok: false,
    sources: [],
    reason: `No project document matches "${reference}".`,
    candidates: docs.slice(0, 12).map((doc) => doc.name),
  };
}

export function toSource(doc: KnowledgeBaseDocument, index: ProjectFileIndex): ProjectFileSource {
  const kbId = String((doc as any).knowledgeBaseId ?? '');
  return {
    documentId: String(doc.id),
    name: String(doc.name ?? 'document'),
    knowledgeBaseId: kbId,
    extension: extensionOf(String(doc.name ?? '')),
    bytes: Number.isFinite(Number((doc as any).bytes)) ? Number((doc as any).bytes) : undefined,
    ...(index.folderNameById.has(kbId) ? {} : {}),
  };
}

/** Resolve an ordered list; refuses on the first missing/ambiguous reference. */
export function resolveSources(
  index: ProjectFileIndex,
  references: readonly string[],
  wantedExtensions?: string[]
): SourceResolution {
  const sources: ProjectFileSource[] = [];
  for (const reference of references) {
    const resolved = resolveOneSource(index, reference, wantedExtensions);
    if (!resolved.ok) return resolved;
    const source = resolved.sources[0];
    if (source && !sources.some((s) => s.documentId === source.documentId)) {
      sources.push(source);
    }
  }
  return { ok: true, sources };
}

export function describeProjectDocuments(index: ProjectFileIndex, limit = 60): string {
  if (!index.documents.length) {
    return 'This project has no Notebook documents yet.';
  }
  const lines = index.documents.slice(0, limit).map((doc) => {
    const folder = index.folderNameById.get(String((doc as any).knowledgeBaseId ?? '')) ?? '';
    return `- ${doc.name}${folder ? ` — ${folder}` : ''} (ID: ${doc.id})`;
  });
  const more = index.documents.length > limit ? `\n… ${index.documents.length - limit} more.` : '';
  return lines.join('\n') + more;
}

export function labelsFor(index: ProjectFileIndex, limit = 12): string[] {
  return index.documents
    .slice(0, limit)
    .map((doc) => labelCandidates(doc, index.folderNameById.get(String((doc as any).knowledgeBaseId ?? '')) ?? '')[0]);
}
