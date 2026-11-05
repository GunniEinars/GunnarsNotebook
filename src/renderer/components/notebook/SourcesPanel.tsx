import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Badge } from '../ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '../ui/dialog';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import {
  FileText,
  Upload,
  Search,
  FolderOpen,
  Trash2,
  File,
  Image,
  FileSpreadsheet,
  FileCode,
  Filter,
  Archive,
  ArchiveRestore,
  Brain,
  BookMarked,
  Eye,
  ClipboardPaste,
} from 'lucide-react';
import { KnowledgeBaseDocument } from '@/shared/types';
import { AssetStatusBadge } from './AssetStatusBadge';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { formatDate } from '../../lib/dateFormat';
import { documentSizeLabel } from '../../lib/documentSize';

interface SourcesPanelProps {
  documents: KnowledgeBaseDocument[];
  onUpload: (files: FileList) => Promise<void>;
  onNativeUpload: () => Promise<void>;
  onDeleteDocument: (docId: string) => void;
  onSelectDocument: (doc: KnowledgeBaseDocument) => void;
  onViewDocument?: (doc: KnowledgeBaseDocument) => void;
  selectedDocuments?: KnowledgeBaseDocument[];
  onUnarchiveDocument?: (doc: KnowledgeBaseDocument) => void;
  onToggleSelectAll?: () => void;
  allSelected?: boolean;
  onPasteText?: (title: string, content: string) => Promise<void>;
}

export function SourcesPanel({
  documents,
  onUpload,
  onNativeUpload,
  onDeleteDocument,
  onSelectDocument,
  onViewDocument,
  selectedDocuments,
  onUnarchiveDocument,
  onToggleSelectAll,
  allSelected,
  onPasteText,
}: SourcesPanelProps) {
  const { t } = useTranslation(['notebook', 'common']);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filterType, setFilterType] = useState<string>('all');
  const [isDragging, setIsDragging] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [pasteDialogOpen, setPasteDialogOpen] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteContent, setPasteContent] = useState('');
  const [pasteSaving, setPasteSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Debounce search query changes (500ms)
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 500);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [searchQuery]);

  const isBrowser = !tauriAdapter.invoke || tauriAdapter.invoke.name === 'mockInvoke';

  const handleBrowseClick = () => {
    if (isBrowser) {
      // In browser mode, native dialog isn't available, so use the standard file input
      fileInputRef.current?.click();
    } else {
      onNativeUpload();
    }
  };

  const getFileIcon = (type: string) => {
    if (type.includes('pdf')) return <FileText className="h-4 w-4" />;
    if (type.includes('word') || type.includes('doc')) return <FileText className="h-4 w-4" />;
    if (type.includes('image')) return <Image className="h-4 w-4" />;
    if (type.includes('excel') || type.includes('sheet') || type.includes('spreadsheet')) return <FileSpreadsheet className="h-4 w-4" />;
    if (type.includes('powerpoint') || type.includes('presentation')) return <FileText className="h-4 w-4" />;
    if (type.includes('code')) return <FileCode className="h-4 w-4" />;
    return <File className="h-4 w-4" />;
  };

  const getFileColor = (type: string) => {
    if (type.includes('pdf')) return 'text-red-500 bg-red-50';
    if (type.includes('word') || type.includes('doc')) return 'text-blue-600 bg-blue-50';
    if (type.includes('image')) return 'text-green-500 bg-green-50';
    if (type.includes('excel') || type.includes('sheet') || type.includes('spreadsheet')) return 'text-emerald-600 bg-emerald-50';
    if (type.includes('powerpoint') || type.includes('presentation')) return 'text-orange-500 bg-orange-50';
    if (type.includes('code')) return 'text-purple-500 bg-purple-50';
    return 'text-gray-500 bg-gray-50';
  };

  // Map filter types to document types
  const matchesFilter = (docType: string, filter: string) => {
    if (filter === 'all') return true;
    if (filter === 'pdf') return docType.includes('pdf');
    if (filter === 'word') return docType.includes('word') || docType.includes('doc');
    if (filter === 'excel') return docType.includes('excel') || docType.includes('sheet') || docType.includes('spreadsheet');
    if (filter === 'image') return docType.includes('image');
    if (filter === 'text') return docType.includes('text') || docType.includes('markdown') || docType.includes('code');
    return docType.includes(filter);
  };

  const isDocArchived = (doc: KnowledgeBaseDocument) => !!(doc.metadata as any)?.isArchived;
  const isDocDigest = (doc: KnowledgeBaseDocument) => !!(doc.metadata as any)?.isDigest;
  const isDocProjectState = (doc: KnowledgeBaseDocument) =>
    !!(doc.metadata as any)?.isProjectState || doc.type === 'project_state';

  const filteredDocuments = documents.filter(doc => {
    const matchesSearch = doc.name.toLowerCase().includes(debouncedQuery.toLowerCase());
    const matchesType = matchesFilter(doc.type, filterType);
    const archived = isDocArchived(doc);
    const matchesArchived = showArchived ? archived : !archived;
    return matchesSearch && matchesType && matchesArchived;
  });

  const archivedCount = documents.filter(isDocArchived).length;

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files.length > 0) {
      await onUpload(files);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      onUpload(e.target.files);
    }
  };

  const handlePasteConfirm = async () => {
    if (!onPasteText || !pasteTitle.trim() || !pasteContent.trim()) return;
    setPasteSaving(true);
    try {
      await onPasteText(pasteTitle.trim(), pasteContent.trim());
      setPasteDialogOpen(false);
      setPasteTitle('');
      setPasteContent('');
    } finally {
      setPasteSaving(false);
    }
  };

  return (
    <div className="flex flex-col bg-background border-r relative">
      {/* Header */}
      <div className="p-3 border-b bg-muted/30">
        <div className="flex items-center justify-between mb-2">
          <h3 className="font-semibold text-xs uppercase tracking-wider">{t('notebook:sourcesTitle')}</h3>
          <div className="flex items-center gap-1.5">
            {onToggleSelectAll && documents.length > 0 && (
              <input
                type="checkbox"
                title={allSelected ? t('notebook:sourcesDeselectAll') : t('notebook:sourcesSelectAll')}
                checked={!!allSelected}
                onChange={onToggleSelectAll}
                className="h-3 w-3 rounded cursor-pointer accent-primary"
                aria-label={allSelected ? t('notebook:sourcesDeselectAllDocuments') : t('notebook:sourcesSelectAllDocuments')}
              />
            )}
            <Badge variant="secondary" className="text-xs">
              {documents.length}
            </Badge>
          </div>
        </div>

        {/* Search */}
        <div className="relative mb-2">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" aria-hidden="true" />
          <Input
            placeholder={t('notebook:sourcesSearchDocuments')}
            className="pl-7 h-7 text-xs"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={t('notebook:sourcesSearchDocuments')}
          />
        </div>

        {/* Filter */}
        <div className="flex items-center gap-2">
          <Filter className="h-3 w-3 text-muted-foreground" />
          <select
            className="text-xs bg-background border rounded px-2 py-1 flex-1"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
          >
            <option value="all">{t('notebook:sourcesFilterAll')}</option>
            <option value="pdf">{t('notebook:sourcesFilterPdf')}</option>
            <option value="word">{t('notebook:sourcesFilterWord')}</option>
            <option value="excel">{t('notebook:sourcesFilterExcel')}</option>
            <option value="image">{t('notebook:sourcesFilterImages')}</option>
            <option value="text">{t('notebook:sourcesFilterTextCode')}</option>
          </select>
          {archivedCount > 0 && (
            <button
              onClick={() => setShowArchived(!showArchived)}
              className={`text-[10px] flex items-center gap-0.5 px-1.5 py-0.5 rounded border transition-colors ${showArchived
                ? 'bg-muted text-foreground border-border'
                : 'text-muted-foreground border-transparent hover:border-border'
                }`}
              title={showArchived ? t('notebook:sourcesShowActive') : t('notebook:sourcesShowArchived', { n: archivedCount })}
            >
              <Archive className="h-2.5 w-2.5" />
              {archivedCount}
            </button>
          )}
        </div>
      </div>

      {/* Upload Area */}
      <div className="p-3 border-b">
        <div
          className={`border-2 border-dashed rounded-md p-3 text-center transition-colors ${isDragging ? 'border-primary bg-primary/5' : 'border-muted-foreground/25'
            }`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <Upload className="h-6 w-6 text-muted-foreground mx-auto mb-2" />
          <p className="text-xs text-muted-foreground mb-2">
            {t('notebook:sourcesDropHint')}
          </p>
          <div className="flex flex-col gap-2">
            <Button
              size="sm"
              variant="outline"
              className="text-xs h-8 px-4 w-full"
              onClick={handleBrowseClick}
              title={isBrowser ? t('notebook:sourcesBrowseFiles') : t('notebook:sourcesUseNativeBrowser')}
            >
              <FolderOpen className="h-4 w-4 mr-2" />
              {t('notebook:sourcesBrowseDocuments')}
            </Button>
            {onPasteText && (
              <Button
                size="sm"
                variant="ghost"
                className="text-xs h-7 px-4 w-full text-muted-foreground hover:text-foreground"
                onClick={() => setPasteDialogOpen(true)}
              >
                <ClipboardPaste className="h-3.5 w-3.5 mr-2" />
                {t('notebook:sourcesPasteText')}
              </Button>
            )}

            <Input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileSelect}
              accept=".pdf,.txt,.md,.docx,.xlsx,.png,.jpg,.jpeg"
            />
          </div>
        </div>
      </div>

      {/* Documents List */}
      <div className="max-h-[480px] overflow-y-auto p-2">
        <div className="space-y-1">
          {filteredDocuments.map((doc) => {
            const archived = isDocArchived(doc);
            const digest = isDocDigest(doc);
            const projectState = isDocProjectState(doc);
            return (
              <Card
                key={doc.id}
                className={`p-2 cursor-pointer transition-all hover:shadow-sm ${
                  selectedDocuments?.some(d => d.id === doc.id)
                    ? `border-primary bg-primary/5 ${archived ? 'opacity-60' : ''}`
                    : archived
                      ? 'opacity-50 hover:opacity-70 border-transparent hover:border-border'
                      : 'border-transparent hover:border-border'
                  }`}
                onClick={() => onSelectDocument(doc)}
              >
                <div className="flex items-start gap-2">
                  <div className={`p-1.5 rounded ${digest ? 'text-primary bg-primary/10' :
                    projectState ? 'text-violet-600 bg-violet-50' :
                      getFileColor(doc.type)
                    }`}>
                    {digest ? <Brain className="h-4 w-4" /> :
                      projectState ? <BookMarked className="h-4 w-4" /> :
                        getFileIcon(doc.type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <h4 className="font-medium text-xs truncate">{doc.name}</h4>
                      {digest && (
                        <Badge variant="outline" className="text-[9px] h-3.5 px-1 text-primary border-primary/30 shrink-0">
                          {t('notebook:sourcesDigestBadge')}
                        </Badge>
                      )}
                      {projectState && (
                        <Badge variant="outline" className="text-[9px] h-3.5 px-1 text-violet-600 border-violet-300 shrink-0">
                          {t('notebook:sourcesMemoryBadge')}
                        </Badge>
                      )}
                      {archived && (
                        <Badge variant="outline" className="text-[9px] h-3.5 px-1 text-muted-foreground shrink-0">
                          {t('notebook:sourcesArchivedBadge')}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground capitalize">
                      {doc.type.split('/').pop()} • {documentSizeLabel(doc)}
                    </p>
                    {!digest && !projectState && (
                      <div className="flex items-center gap-2 mt-1">
                        <AssetStatusBadge document={doc} />
                        <span className="text-xs text-muted-foreground/60">
                          {formatDate(doc.createdAt)}
                        </span>
                      </div>
                    )}
                    {(digest || projectState) && (
                      <span className="text-xs text-muted-foreground/60">
                        {formatDate(doc.createdAt)}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col items-center gap-0.5 shrink-0">
                    {archived && onUnarchiveDocument ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5 opacity-60 hover:opacity-100 transition-opacity"
                        title={t('notebook:sourcesRestoreDocument')}
                        onClick={(e) => {
                          e.stopPropagation();
                          onUnarchiveDocument(doc);
                        }}
                      >
                        <ArchiveRestore className="h-3 w-3" />
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5 opacity-40 hover:opacity-100 transition-opacity text-destructive"
                        title={t('notebook:sourcesDeleteDocument')}
                        data-testid="notebook-delete-document"
                        data-document-id={doc.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteDocument(doc.id);
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    )}
                    {onViewDocument && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5 opacity-40 hover:opacity-100 transition-opacity"
                        title={t('notebook:sourcesViewDocument')}
                        data-testid="notebook-view-document"
                        onClick={(e) => {
                          e.stopPropagation();
                          onViewDocument(doc);
                        }}
                      >
                        <Eye className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}

          {filteredDocuments.length === 0 && (
            <div className="text-center py-6 text-muted-foreground">
              <FileText className="h-8 w-8 mx-auto mb-2 opacity-30" />
              <p className="text-xs">{t('notebook:sourcesNoDocuments')}</p>
              <p className="text-xs">{t('notebook:sourcesUploadFiles')}</p>
            </div>
          )}
        </div>
      </div>

      {/* Paste Text Dialog */}
      <Dialog open={pasteDialogOpen} onOpenChange={setPasteDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('notebook:sourcesPasteDialogTitle')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="paste-title">{t('notebook:sourcesPasteTitleLabel')}</Label>
              <Input
                id="paste-title"
                placeholder={t('notebook:sourcesPasteTitlePlaceholder')}
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paste-content">{t('notebook:sourcesPasteContentLabel')}</Label>
              <Textarea
                id="paste-content"
                placeholder={t('notebook:sourcesPasteContentPlaceholder')}
                className="min-h-[180px] resize-y text-sm"
                value={pasteContent}
                onChange={(e) => setPasteContent(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPasteDialogOpen(false)}>
              {t('common:cancel')}
            </Button>
            <Button
              onClick={handlePasteConfirm}
              disabled={!pasteTitle.trim() || !pasteContent.trim() || pasteSaving}
            >
              {pasteSaving ? t('notebook:sourcesPasteAdding') : t('notebook:sourcesPasteAddToSources')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

