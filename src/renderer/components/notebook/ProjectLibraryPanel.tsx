import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Input } from '../ui/input';
import {
  Search,
  Folder,
  FolderOpen,
  ChevronRight,
  FileText,
  Image,
  File,
  Check,
  Library,
} from 'lucide-react';
import type { Project, KnowledgeBase, KnowledgeBaseDocument } from '@/shared/types';
import {
  searchProjectDocuments,
  folderNameFor,
  isSelected,
} from '../../lib/library/projectLibrary';
import { documentSizeLabel } from '../../lib/documentSize';

interface ProjectLibraryPanelProps {
  projects: Project[];
  projectId: string | null;
  folders: KnowledgeBase[];
  documents: KnowledgeBaseDocument[];
  documentsByFolder: Map<string, KnowledgeBaseDocument[]>;
  folderNameById: Map<string, string>;
  selectedFolderId: string | null;
  selectedDocuments: KnowledgeBaseDocument[];
  onProjectChange: (projectId: string) => void;
  onOpenFolder: (kb: KnowledgeBase) => void;
  onToggleDocument: (doc: KnowledgeBaseDocument) => void;
}

function fileIcon(type: string) {
  if (type.includes('image')) return <Image className="h-4 w-4 shrink-0 text-green-500" />;
  if (type.includes('pdf') || type.includes('word') || type.includes('doc'))
    return <FileText className="h-4 w-4 shrink-0 text-blue-500" />;
  return <File className="h-4 w-4 shrink-0 text-muted-foreground" />;
}

/**
 * Project-scoped library browse. Folders are navigation/filtering containers,
 * NOT a context-selection boundary: toggling a file adds it to the shared
 * selection that lives in the parent, and changing the viewed folder never
 * clears it. Search runs across every file in the project, not the open folder.
 */
export function ProjectLibraryPanel({
  projects,
  projectId,
  folders,
  documents,
  documentsByFolder,
  folderNameById,
  selectedFolderId,
  selectedDocuments,
  onProjectChange,
  onOpenFolder,
  onToggleDocument,
}: ProjectLibraryPanelProps) {
  const { t } = useTranslation(['notebook']);
  const [query, setQuery] = useState('');

  const searchResults = searchProjectDocuments(documents, query);
  const searching = query.trim().length > 0;
  const currentFolderDocs = selectedFolderId
    ? documentsByFolder.get(selectedFolderId) ?? []
    : [];
  const currentFolder = folders.find((f) => f.id === selectedFolderId);

  const docRow = (doc: KnowledgeBaseDocument, showFolder: boolean) => {
    const selected = isSelected(selectedDocuments, doc.id);
    return (
      <button
        key={doc.id}
        type="button"
        onClick={() => onToggleDocument(doc)}
        className={`w-full flex items-center gap-2 px-2 py-1.5 text-left rounded-md border transition-colors ${
          selected
            ? 'border-primary bg-primary/5'
            : 'border-transparent hover:border-border hover:bg-muted/40'
        }`}
        aria-pressed={selected}
      >
        {fileIcon(doc.type)}
        <div className="flex-1 min-w-0">
          <div className="text-xs font-medium truncate">{doc.name}</div>
          <div className="text-[10px] text-muted-foreground truncate">
            {showFolder ? folderNameFor(doc, folderNameById) : documentSizeLabel(doc)}
          </div>
        </div>
        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
      </button>
    );
  };

  return (
    <div className="space-y-3">
      {/* Project selector — FILE CONTEXT only. It never changes Atlas authority. */}
      <div>
        <Select
          value={projectId ?? 'none'}
          onValueChange={(val) => {
            if (val !== 'none') onProjectChange(val);
          }}
        >
          <SelectTrigger className="w-full h-8 text-xs">
            <SelectValue placeholder={t('notebook:nbSelectProjectPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id} className="text-xs">
                {p.name}
              </SelectItem>
            ))}
            {projects.length === 0 && (
              <SelectItem value="none" disabled className="text-xs">
                {t('notebook:nbProjectLibraryNoProject')}
              </SelectItem>
            )}
          </SelectContent>
        </Select>
      </div>

      {/* Project-wide search */}
      <div className="relative">
        <Search
          className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          placeholder={t('notebook:nbProjectSearchPlaceholder')}
          className="pl-7 h-7 text-xs"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t('notebook:nbProjectSearchPlaceholder')}
        />
      </div>

      {!projectId ? (
        <div className="text-center py-6 text-muted-foreground">
          <Library className="h-7 w-7 mx-auto mb-2 opacity-30" />
          <p className="text-xs">{t('notebook:nbProjectLibraryNoProject')}</p>
        </div>
      ) : searching ? (
        <div className="space-y-1">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground px-1">
            {t('notebook:nbProjectSearchResults', { n: searchResults.length })}
          </p>
          {searchResults.map((doc) => docRow(doc, true))}
          {searchResults.length === 0 && (
            <p className="text-xs text-muted-foreground px-1 py-3">
              {t('notebook:nbProjectSearchNoResults')}
            </p>
          )}
        </div>
      ) : folders.length === 0 ? (
        <div className="text-center py-6 text-muted-foreground">
          <Folder className="h-7 w-7 mx-auto mb-2 opacity-30" />
          <p className="text-xs">{t('notebook:nbProjectLibraryNoFolders')}</p>
        </div>
      ) : (
        <div className="space-y-1">
          {/* Folder list — navigation only; selection survives switching. */}
          {folders.map((kb) => {
            const count = documentsByFolder.get(kb.id)?.length ?? 0;
            const selectedInFolder = (documentsByFolder.get(kb.id) ?? []).filter((d) =>
              isSelected(selectedDocuments, d.id)
            ).length;
            const open = selectedFolderId === kb.id;
            return (
              <button
                key={kb.id}
                type="button"
                onClick={() => onOpenFolder(kb)}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md border text-left transition-colors ${
                  open
                    ? 'border-primary bg-primary/5'
                    : 'border-transparent hover:border-border hover:bg-muted/40'
                }`}
              >
                {open ? (
                  <FolderOpen className="h-4 w-4 shrink-0 text-primary" />
                ) : (
                  <Folder className="h-4 w-4 shrink-0 text-blue-500" />
                )}
                <span className="flex-1 min-w-0 text-xs font-medium truncate">{kb.name}</span>
                {selectedInFolder > 0 && (
                  <span className="text-[10px] text-primary shrink-0">{selectedInFolder}</span>
                )}
                <span className="text-[10px] text-muted-foreground shrink-0">{count}</span>
                <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
              </button>
            );
          })}

          {/* Open folder's files */}
          {currentFolder && (
            <div className="pt-2">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground px-1 pb-1">
                {currentFolder.name}
              </p>
              {currentFolderDocs.length === 0 ? (
                <p className="text-xs text-muted-foreground px-1 py-2">
                  {t('notebook:nbProjectLibraryFolderEmpty')}
                </p>
              ) : (
                <div className="space-y-1">{currentFolderDocs.map((doc) => docRow(doc, false))}</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
