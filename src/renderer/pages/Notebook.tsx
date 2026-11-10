import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { SourcesPanel } from '../components/notebook/SourcesPanel';
import {
  JobProgressPanel,
  INGEST_JOBS_CHANGED_EVENT,
} from '../components/notebook/JobProgressPanel';
import {
  NotebookAtlasRail,
  NotebookChatSurface,
} from '../components/notebook/NotebookChatSurface';
import {
  createAtlasOneShotDispatch,
  type AtlasOneShotDispatch,
} from '../lib/atlasSurfaceContext';
import { unifiedNotebookAtlasEnabled } from '../lib/atlasNotebookMode';
import {
  defaultNotebookSourceScope,
  type NotebookSourceScope,
} from '../lib/notebookSourceScope';
import { useAtlasDockStore } from '../store/useAtlasDockStore';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import { ArtifactWorkspace } from '../components/artifacts/ArtifactWorkspace';
import { KBLoadIndicator } from '../components/notebook/KBLoadIndicator';
import { DigestModal } from '../components/notebook/DigestModal';
import { digestService } from '../lib/digestService';
import { StudioPanel } from '../components/notebook/StudioPanel';
import { BusinessTemplates } from '../components/notebook/BusinessTemplates';
import { ResultPanel } from '../components/notebook/ResultPanel';
import { DebugPanel } from '../components/notebook/DebugPanel';
import type { KnowledgeBase, KnowledgeBaseDocument } from '@/shared/types';
import {
  Plus,
  BookOpen,
  Library,
  Sparkles,
  MessageSquare,
  FileText,
  X,
  Link2,
  Download,
  Upload,
  PanelRight,
  Pencil,
  Check,
  Wand2,
  Folder,
} from 'lucide-react';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge } from '../components/ui/badge';
import { extractTextFromFile, isPDF } from '../lib/pdfExtractor';
import { ollamaService } from '../lib/ollamaService';
import { useToast } from '../components/ui/toast';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { useNotebookResultStore } from '../store/useNotebookResultStore';
// Tabs removed as they are unused

import { AlertCircle } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert';
import { ragService } from '../lib/ragService';
import {
  deleteKnowledgeBase,
  deleteKnowledgeBaseDocument,
} from '../lib/documentDeletion';
import { appWarn } from '../store/useLogStore';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import type { Project } from '@/shared/types';

// useNavigate removed

import {
  DATA_CHANGED_EVENT,
  DataChangedDetail,
  emitDataChanged,
  toolExecutor,
} from '../lib/toolExecutor';
import { createSystemAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { tauriAdapter } from '../lib/tauriAdapter';
import {
  createAndExtractSession,
  getSession,
  type ScaffoldSession,
} from '../lib/scaffoldSessionService';
import { ScaffoldReviewModal } from '../components/project/ScaffoldReviewModal';
import { ProjectLibraryPanel } from '../components/notebook/ProjectLibraryPanel';
import { SelectedContextTray } from '../components/notebook/SelectedContextTray';
import {
  indexProjectLibrary,
  resolveAtlasProjectId,
  toggleSelected,
  removeSelected,
  type LibraryScopeType,
  type SelectedFile,
} from '../lib/library/projectLibrary';
import {
  buildNotebookOperationPrompt,
  notebookOperationFromAnalysis,
  type NotebookTurnOperation,
} from '../lib/notebookTurnOperation';

export function Notebook() {
  const { t } = useTranslation(['notebook', 'common']);
  const toast = useToast();
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [selectedKb, setSelectedKb] = useState<KnowledgeBase | null>(null);
  const [kbDocuments, setKbDocuments] = useState<KnowledgeBaseDocument[]>([]);
  const [selectedDocuments, setSelectedDocuments] = useState<KnowledgeBaseDocument[]>([]);
  /**
   * What the Notebook Atlas may read. The open folder is a browse location, not
   * the project's retrieval boundary: a linked project defaults to every
   * project Notebook. `resolveNotebookSourceScope` is the authoritative
   * fallback, so a stale label can never read a different scope.
   */
  const [atlasSourceScope, setAtlasSourceScope] = useState<NotebookSourceScope>('project');
  const [projects, setProjects] = useState<Project[]>([]);
  const [linkedProjectIds, setLinkedProjectIds] = useState<string[]>([]);
  // Project Library — the browse container (project vs the global "My Library").
  const [browseScope, setBrowseScope] = useState<LibraryScopeType>('library');
  const [libraryProjectId, setLibraryProjectId] = useState<string | null>(null);
  const [projectFolders, setProjectFolders] = useState<KnowledgeBase[]>([]);
  const [projectDocuments, setProjectDocuments] = useState<KnowledgeBaseDocument[]>([]);
  const [projectDocumentsByFolder, setProjectDocumentsByFolder] = useState<
    Map<string, KnowledgeBaseDocument[]>
  >(new Map());
  // Auto-default the browse scope exactly once (the user can override via the toggle).
  const scopeChosenRef = useRef(false);
  // The ONE project context handed to Atlas. While the Project Library scope is
  // active it is the project the user EXPLICITLY selected — deterministically,
  // before any folder is opened, since the panel browses a project's files
  // without a folder being "open". My Library keeps the existing canonical rule
  // (the open notebook's linked project). No project is ever invented.
  const [operationProjectId, setOperationProjectId] = useState<string | null>(null);
  const atlasProjectId =
    operationProjectId ??
    resolveAtlasProjectId({
      browseScope,
      libraryProjectId,
      notebookProjectId: linkedProjectIds[0],
    });
  // The page is a real Atlas surface: a project-level question must carry the
  // same project the user is looking at, and a different project must not leave
  // its scope behind. This is context, never write authority.
  useEffect(() => {
    useAtlasContextStore.getState().setSurfaceProject(atlasProjectId ?? null);
    return () => {
      useAtlasContextStore.getState().setSurfaceProject(null);
    };
  }, [atlasProjectId]);
  // A project change resets the source scope to that project's default. The
  // user can still narrow it for this project immediately afterwards.
  useEffect(() => {
    setAtlasSourceScope(defaultNotebookSourceScope(atlasProjectId));
  }, [atlasProjectId]);
  const [loading, setLoading] = useState(true);
  const [templateQuery, setTemplateQuery] = useState<string>('');
  const [autoSendQuery, setAutoSendQuery] = useState<string>('');
  const [autoSendNonce, setAutoSendNonce] = useState<number>(0);
  const [autoSendOperation, setAutoSendOperation] = useState<NotebookTurnOperation | null>(null);
  // PHASE A F2 — exactly-once one-shot dispatch. This tracker is owned by the
  // PAGE, so it survives the legacy ↔ unified panel unmount/remount. A
  // component-local ref would be reset by every switch and the same operation
  // would be dispatched again.
  const oneShotDispatchRef = useRef<AtlasOneShotDispatch | null>(null);
  if (!oneShotDispatchRef.current) {
    oneShotDispatchRef.current = createAtlasOneShotDispatch();
  }
  const oneShotDispatch = oneShotDispatchRef.current;

  const [activeTab, setActiveTab] = useState<'guide' | 'studio' | 'artifacts' | 'results'>('guide');
  // The open work product, so the notebook chat knows WHICH document the user is in.
  const [openArtifactId, setOpenArtifactId] = useState<string | undefined>(undefined);
  const [openArtifactTitle, setOpenArtifactTitle] = useState<string | undefined>(undefined);
  // A different notebook or linked project is a different document library: the
  // open artifact of the previous one is no longer the chat's surface.
  const linkedProjectForArtifacts = linkedProjectIds[0];
  const selectedKbId = selectedKb?.id;
  useEffect(() => {
    setOpenArtifactId(undefined);
    setOpenArtifactTitle(undefined);
    // A different notebook or linked project is a different Atlas context; an
    // operation override must not leak into it.
    setOperationProjectId(null);
  }, [linkedProjectForArtifacts, selectedKbId]);
  const dockOpen = useAtlasDockStore((state) => state.open);
  const setDockOpen = useAtlasDockStore((state) => state.setOpen);
  const toggleDock = useAtlasDockStore((state) => state.toggleOpen);
  // A contextual "Ask ATLAS" request: open the dock and focus the composer.
  // It carries no query and sends nothing.
  const [askAtlasNonce, setAskAtlasNonce] = useState(0);
  // PHASE B — the new layout's ONE ATLAS dock renders the unified surface in
  // development, where native acceptance runs. The production default stays
  // behind `unifiedNotebookAtlasEnabled()` until acceptance and owner
  // authorisation; the legacy panel remains the rollback path until then.
  const [showUnifiedAtlas, setShowUnifiedAtlas] = useState(() => unifiedNotebookAtlasEnabled());
  const askAtlas = useCallback(() => {
    setDockOpen(true);
    setAskAtlasNonce((nonce) => nonce + 1);
  }, [setDockOpen]);
  const notebookResult = useNotebookResultStore((s) => s.result);
  const [ollamaHealthy, setOllamaHealthy] = useState<boolean | null>(null);

  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [newKbName, setNewKbName] = useState('');
  const [linkToProjectId, setLinkToProjectId] = useState<string>('none');

  // Confirm dialog state
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    description: string;
    onConfirm: () => void;
  }>({ open: false, title: '', description: '', onConfirm: () => {} });

  // Digest modal
  const [showDigestModal, setShowDigestModal] = useState(false);

  // Scaffold state
  const [isScaffolding, setIsScaffolding] = useState(false);
  const [scaffoldProgress, setScaffoldProgress] = useState('');
  const [comprehensiveScaffoldOpen, setComprehensiveScaffoldOpen] = useState(false);
  const [comprehensiveScaffoldSession, setComprehensiveScaffoldSession] = useState<ScaffoldSession | null>(null);
  // Naming a project created straight from this notebook's documents.
  const [showCreateProjectFromDocs, setShowCreateProjectFromDocs] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  // Rename notebook inline
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');

  // Auto-scaffold prompt after upload
  const [showScaffoldPrompt, setShowScaffoldPrompt] = useState(false);

  const startRename = () => {
    if (!selectedKb) return;
    setRenameValue(selectedKb.name);
    setIsRenaming(true);
  };

  const confirmRename = async () => {
    if (!selectedKb || !renameValue.trim() || renameValue.trim() === selectedKb.name) {
      setIsRenaming(false);
      return;
    }
    try {
      await tauriAdapter.invoke<boolean>('knowledgebase:update', {
        id: selectedKb.id,
        data: { name: renameValue.trim() },
      });
      setSelectedKb({ ...selectedKb, name: renameValue.trim() });
      // Also refresh the KB list so the dropdown shows the new name
      const updated = await tauriAdapter.invoke<KnowledgeBase[]>('knowledgebase:list', undefined);
      if (updated) setKnowledgeBases(updated);
    } catch (e) {
      console.error('[Notebook] Failed to rename:', e);
    }
    setIsRenaming(false);
  };

  const cancelRename = () => {
    setIsRenaming(false);
    setRenameValue('');
  };

  const showConfirm = (title: string, description: string, onConfirm: () => void) => {
    setConfirmDialog({ open: true, title, description, onConfirm });
  };

  const handleConfirm = () => {
    confirmDialog.onConfirm();
    setConfirmDialog((prev) => ({ ...prev, open: false }));
  };

  const checkOllama = useCallback(async () => {
    const health = await ollamaService.checkHealth();
    setOllamaHealthy(health.healthy);
  }, []);

  useEffect(() => {
    checkOllama();
    const interval = setInterval(checkOllama, 60000); // Check every minute
    return () => clearInterval(interval);
  }, [checkOllama]);

  // Auto-switch to Results tab whenever a new result arrives
  useEffect(() => {
    if (notebookResult) setActiveTab('results');
  }, [notebookResult?.timestamp]);

  const loadProjects = useCallback(async () => {
    try {
      const projectList = await tauriAdapter.invoke<Project[]>('project:list', undefined);
      setProjects(projectList || []);
    } catch (error) {
      console.error('Failed to load projects:', error);
    }
  }, []);

  const loadKnowledgeBases = useCallback(async () => {
    try {
      setLoading(true);
      const kbs = await tauriAdapter.invoke<KnowledgeBase[]>('knowledgebase:list', undefined);
      const kbsList = kbs || [];
      setKnowledgeBases(kbsList);

      // Only restore selection if no KB is currently selected
      // Don't check selectedKb in dependency array - avoid circular dependency!
      setSelectedKb((prev) => {
        if (prev) return prev; // Already selected, keep it
        if (kbsList.length === 0) return null;

        // Try to restore previously selected KB from store
        const savedKbId = useNotebookResultStore.getState().selectedKbId;
        const kbToSelect = savedKbId
          ? kbsList.find((kb: any) => kb.id === savedKbId) || kbsList[0]
          : kbsList[0];
        console.log(
          `[Notebook] Restoring KB selection: saved=${savedKbId}, selected=${kbToSelect?.id}`
        );
        return kbToSelect;
      });
    } catch (error) {
      console.error('Failed to load knowledge bases:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLinkedProjects = useCallback(async (kbId: string) => {
    try {
      // We need to find which projects are linked to this KB
      // For now, we'll fetch all projects and check their linked KBs
      const allProjects = await tauriAdapter.invoke<Project[]>('project:list', undefined);
      const linkedIds: string[] = [];

      if (allProjects) {
        for (const project of allProjects) {
          const linkedKbs = await tauriAdapter.invoke<any[]>(
            'project:getLinkedKnowledgeBases',
            project.id
          );
          if (linkedKbs && (linkedKbs as any[]).some((kb) => kb.id === kbId)) {
            linkedIds.push(project.id);
          }
        }
      }
      setLinkedProjectIds(linkedIds);
    } catch (error) {
      console.error('Failed to load linked projects:', error);
    }
  }, []);

  // ── Project Library ────────────────────────────────────────────────────────
  // Aggregate the folders + files canonically linked to one project. No schema,
  // no second model — this is the existing project_knowledge_bases join read.
  const loadProjectLibrary = useCallback(async (projectId: string | null) => {
    if (!projectId) {
      setProjectFolders([]);
      setProjectDocuments([]);
      setProjectDocumentsByFolder(new Map());
      return;
    }
    try {
      const index = await indexProjectLibrary(projectId);
      setProjectFolders(index.folders);
      setProjectDocuments(index.documents);
      setProjectDocumentsByFolder(index.documentsByFolder);
    } catch (error) {
      console.error('[Notebook] Failed to load project library:', error);
      setProjectFolders([]);
      setProjectDocuments([]);
      setProjectDocumentsByFolder(new Map());
    }
  }, []);

  // Handle data change events from AI tool execution
  const handleDataChange = useCallback(
    (event: CustomEvent<DataChangedDetail>) => {
      console.log('[Notebook] Data changed, refreshing...', event.detail);
      loadKnowledgeBases();
      loadProjectLibrary(libraryProjectId);
      if (selectedKb) {
        loadKbDocuments(selectedKb.id);
        loadLinkedProjects(selectedKb.id);
      }
    },
    [loadKnowledgeBases, loadProjectLibrary, libraryProjectId, selectedKb, loadLinkedProjects]
  );

  useEffect(() => {
    loadKnowledgeBases();
    loadProjects();

    // Listen for data changes from AI tool execution
    window.addEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);

    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
    };
  }, [loadKnowledgeBases, loadProjects, handleDataChange]);

  // Persist selected KB to store so it survives navigation
  // IMPORTANT: Only write when actually selected (id exists), not when null
  // This prevents overwriting the saved ID on mount before restoration happens
  useEffect(() => {
    if (selectedKb?.id) {
      useNotebookResultStore.getState().setSelectedKbId(selectedKb.id);
    }
  }, [selectedKb?.id]);

  const loadKbDocuments = async (kbId: string) => {
    try {
      const docs = await tauriAdapter.invoke<KnowledgeBaseDocument[]>('knowledgebase:listDocuments', kbId);
      console.log(`Loaded ${docs?.length || 0} documents for KB ${kbId}`, docs);
      setKbDocuments(docs || []);
    } catch (error) {
      console.error('Failed to load documents:', error);
    }
  };

  useEffect(() => {
    if (selectedKb) {
      loadKbDocuments(selectedKb.id);
      loadLinkedProjects(selectedKb.id);
      // Deliberately do NOT clear selectedDocuments here: switching the viewed
      // notebook (folder) is a browse-container change, not a context-selection
      // reset. A cross-folder selection must survive navigating between folders.
    } else {
      setKbDocuments([]);
      setSelectedDocuments([]);
      setLinkedProjectIds([]);
    }
  }, [selectedKb, loadLinkedProjects]);

  // Default the browse scope to the notebook's linked project, exactly once.
  useEffect(() => {
    if (scopeChosenRef.current) return;
    if (linkedProjectIds.length > 0) {
      setLibraryProjectId((prev) => prev ?? linkedProjectIds[0]);
      setBrowseScope('project');
      scopeChosenRef.current = true;
    }
  }, [linkedProjectIds]);

  // Re-index whenever the browsed project changes.
  useEffect(() => {
    loadProjectLibrary(libraryProjectId);
  }, [libraryProjectId, loadProjectLibrary]);

  /**
   * The ONE place a checked-document change also settles the source scope.
   * Checking a document is an explicit narrowing; clearing the last one leaves
   * the explicit `documents` scope, so the surface must fall back rather than
   * claim a scope with nothing in it.
   */
  const setSelectedDocumentsWithScope = useCallback(
    (next: KnowledgeBaseDocument[]) => {
      setSelectedDocuments(next);
      setAtlasSourceScope((current) => {
        if (next.length > 0) return 'documents';
        return current === 'documents'
          ? defaultNotebookSourceScope(atlasProjectId)
          : current;
      });
    },
    [atlasProjectId]
  );

  const handleToggleDocument = useCallback((doc: KnowledgeBaseDocument) => {
    setSelectedDocumentsWithScope(toggleSelected(selectedDocuments, doc));
  }, [selectedDocuments, setSelectedDocumentsWithScope]);

  const handleRemoveDocument = useCallback((docId: string) => {
    setSelectedDocumentsWithScope(removeSelected(selectedDocuments, docId));
  }, [selectedDocuments, setSelectedDocumentsWithScope]);

  const handleClearSelection = useCallback(() => {
    setSelectedDocumentsWithScope([]);
  }, [setSelectedDocumentsWithScope]);

  const handleSourceScopeChange = useCallback((scope: NotebookSourceScope) => {
    // A folder/project scope is a pure READ filter. Clearing the checked set
    // makes the visible scope and the retrieval scope agree.
    if (scope !== 'documents') setSelectedDocuments([]);
    setAtlasSourceScope(scope);
  }, []);

  const openProjectFolder = useCallback((kb: KnowledgeBase) => {
    setSelectedKb(kb);
  }, []);

  // Folder names for the selected-context tray, resolved from the global list.
  const kbNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const kb of knowledgeBases) m.set(kb.id, kb.name);
    return m;
  }, [knowledgeBases]);

  const selectedFiles: SelectedFile[] = useMemo(
    () =>
      selectedDocuments.map((doc) => ({
        doc,
        folderId: doc.knowledgeBaseId,
        folderName: kbNameById.get(doc.knowledgeBaseId) ?? doc.knowledgeBaseId,
        projectId: libraryProjectId,
      })),
    [selectedDocuments, kbNameById, libraryProjectId]
  );

  const handleCreateKb = async () => {
    if (!newKbName.trim()) return;

    try {
      const newKb = (await tauriAdapter.invoke<KnowledgeBase>('knowledgebase:create', {
        name: newKbName.trim(),
        description: 'AI-powered document search and analysis',
      })) as KnowledgeBase;

      if (newKb) {
        if (linkToProjectId !== 'none') {
          await tauriAdapter.invoke('project:linkKnowledgeBase', {
            projectId: linkToProjectId,
            knowledgeBaseId: newKb.id,
          });
        }

        await loadKnowledgeBases();
        setSelectedKb(newKb);
        setNewKbName('');
        setLinkToProjectId('none');
        setShowCreateDialog(false);
      }
    } catch (error) {
      console.error('Failed to create knowledge base:', error);
      toast.error(t('notebook:nbFailedToCreateLibrary'), t('notebook:nbPleaseTryAgain'));
    }
  };

  const handleLinkProject = async (projectId: string) => {
    if (!selectedKb) return;
    try {
      await tauriAdapter.invoke('project:linkKnowledgeBase', {
        projectId,
        knowledgeBaseId: selectedKb.id,
      });
      loadLinkedProjects(selectedKb.id);
    } catch (error) {
      console.error('Failed to link project:', error);
    }
  };

  const handleUnlinkProject = async (projectId: string) => {
    if (!selectedKb) return;
    try {
      await tauriAdapter.invoke('project:unlinkKnowledgeBase', {
        projectId,
        knowledgeBaseId: selectedKb.id,
      });
      loadLinkedProjects(selectedKb.id);
    } catch (error) {
      console.error('Failed to unlink project:', error);
    }
  };

  const handleDeleteKb = async (kbId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    showConfirm(
      t('notebook:nbDeleteKbTitle'),
      t('notebook:nbDeleteKbDescription'),
      async () => {
        try {
          // Source deletion, not an unlink: the Rust purge removes every
          // document's durable derived records and this clears the live index.
          const report = await deleteKnowledgeBase(kbId);
          if (!report.removed) {
            toast.error(t('notebook:nbKbDeleteFailed'));
            return;
          }
          if (selectedKb?.id === kbId) {
            setSelectedKb(null);
          }
          await loadKnowledgeBases();
          if (report.fileCleanupErrors.length > 0) {
            appWarn('[Notebook]', 'Notebook deleted, but stored files could not be removed', {
              knowledgeBaseId: kbId,
              errors: report.fileCleanupErrors,
            });
            toast.error(t('notebook:nbDeleteCleanupWarning'));
          } else {
            toast.success(t('notebook:nbKbDeleted'));
          }
          emitDataChanged({ type: 'knowledgebase', action: 'delete', id: kbId });
        } catch (error) {
          console.error('Failed to delete knowledge base:', error);
          toast.error(t('notebook:nbKbDeleteFailed'));
        }
      }
    );
  };

  const handleDeleteDocument = async (docId: string) => {
    if (!selectedKb) return;

    showConfirm(t('notebook:nbDeleteDocTitle'), t('notebook:nbDeleteDocDescription'), async () => {
      try {
        // Removes the document AND its derived index/source records, and clears
        // the live vector index so the deleted source cannot answer this session.
        const report = await deleteKnowledgeBaseDocument(docId);
        await loadKbDocuments(selectedKb.id);
        // Rows affected: a document already gone must not read as deleted.
        if (!report.removed) {
          toast.error(t('notebook:nbDocDeleteFailed'));
          return;
        }
        emitDataChanged({ type: 'knowledgebase', action: 'delete', id: docId });
        if (report.fileCleanupErrors.length > 0) {
          appWarn('[Notebook]', 'Document deleted, but stored files could not be removed', {
            documentId: docId,
            errors: report.fileCleanupErrors,
          });
          toast.error(t('notebook:nbDeleteCleanupWarning'));
        } else {
          toast.success(t('notebook:nbDocDeleted'));
        }
      } catch (error) {
        console.error('Failed to delete document:', error);
        toast.error(t('notebook:nbDocDeleteFailed'));
      }
    });
  };

  const handleViewDocument = (doc: KnowledgeBaseDocument) => {
    const content = doc.content?.trim();
    if (!content) {
      toast.warning(
        t('notebook:nbDocHasNoText'),
        t('notebook:nbDocNotProcessed')
      );
      return;
    }
    const isDigest = !!(doc.metadata as any)?.isDigest;
    const isProjectState =
      !!(doc.metadata as any)?.isProjectState || doc.type === 'project_state';
    const title = isDigest
      ? t('notebook:nbDigestTitlePrefix', { name: doc.name })
      : isProjectState
        ? t('notebook:nbProjectMemoryTitlePrefix', { name: doc.name })
        : doc.name;
    useNotebookResultStore.getState().setResult(title, content, {
      totalDocs: 1,
      succeeded: 1,
      failed: 0,
      docTitles: [doc.name],
    });
    setActiveTab('results');
  };

  const handleUnarchiveDocument = async (doc: KnowledgeBaseDocument) => {
    try {
      await digestService.unarchiveDocument(doc);
      if (selectedKb) await loadKbDocuments(selectedKb.id);
      toast.success(t('notebook:nbDocRestored'));
    } catch (error) {
      console.error('Failed to unarchive document:', error);
      toast.error(t('notebook:nbDocRestoreFailed'));
    }
  };

  // Helper function to process and upload a file via its native path
  const uploadFileByPath = async (filePath: string, kbId: string, fileName: string) => {
    try {
      console.log(`[Notebook] Uploading via file path: ${filePath}`);
      const result = await tauriAdapter.invoke<any>('dialog:parseAndUploadFile', {
        knowledgeBaseId: kbId,
        filePath,
      });
      // Background: index into RAG so semantic search works immediately (text files only)
      if (result?.document && result.document.content && !result.document.metadata?.needsOcr) {
        ragService
          .indexDocument(result.document.id, result.document.content, {
            title: result.document.name,
          })
          .catch((e) => console.warn('[Notebook] RAG index skipped:', fileName, e));
      }
      return result;
    } catch (fileError: any) {
      console.error(`[Notebook] Detailed error for ${fileName}:`, fileError);
      let errorMsg = t('notebook:nbUnknownError');
      if (fileError?.message) {
        errorMsg = fileError.message;
      } else if (typeof fileError === 'string') {
        errorMsg = fileError;
      } else {
        try {
          errorMsg = JSON.stringify(fileError);
        } catch (e) {
          errorMsg = String(fileError);
        }
      }
      return { error: errorMsg, fileName };
    }
  };

  // Fallback upload for drag-drop and file input
  const handleUpload = async (files: FileList) => {
    if (!selectedKb) {
      toast.warning(t('notebook:nbNoKbSelected'), t('notebook:nbSelectOrCreateKb'));
      return;
    }

    try {
      const fileArray = Array.from(files);
      const uploadPromises = fileArray.map(async (file) => {
        const filePath = (file as any).path;

        if (filePath) {
          return await uploadFileByPath(filePath, selectedKb.id, file.name);
        } else {
          try {
            let content: string;
            // Helper to convert File to base64
            const fileToBase64 = (f: File): Promise<string> =>
              new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => {
                  const result = reader.result as string;
                  // Remove data:image/xxx;base64, prefix
                  const base64 = result.split(',')[1] || result;
                  resolve(base64);
                };
                reader.onerror = reject;
                reader.readAsDataURL(f);
              });

            const fileExt = file.name.split('.').pop()?.toLowerCase() ?? '';
            const isExcel = fileExt === 'xlsx' || fileExt === 'xls';

            if (isPDF(file)) {
              try {
                content = await extractTextFromFile(file);
              } catch (pdfError: any) {
                console.warn(
                  '[Notebook] Standard PDF extraction failed, trying Ollama OCR...',
                  pdfError
                );
                if (await ollamaService.checkHealth()) {
                  if (file.type.startsWith('image/')) {
                    const base64 = await fileToBase64(file);
                    content = await ollamaService.performOCR(base64);
                  } else {
                    throw pdfError;
                  }
                } else {
                  throw pdfError;
                }
              }
            } else if (isExcel) {
              // Excel files: send as base64 to Rust for server-side extraction
              const base64 = await fileToBase64(file);
              content = await tauriAdapter.invoke<string>('extract:file_content_base64', {
                filename: file.name,
                base64_content: base64,
              });
            } else if (file.type.startsWith('image/')) {
              // Direct OCR for images
              if (await ollamaService.checkHealth()) {
                const base64 = await fileToBase64(file);
                content = await ollamaService.performOCR(base64);
              } else {
                throw new Error(t('notebook:nbOllamaNotDetectedError'));
              }
            } else {
              content = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = (e) => resolve(e.target?.result as string);
                reader.onerror = () => reject(new Error('File read failed'));
                reader.readAsText(file);
              });
            }

            if (content.trim().length === 0) {
              throw new Error(t('notebook:nbNoTextExtracted'));
            }

            return await tauriAdapter.invoke<any>('knowledgebase:addDocument', {
              knowledgeBaseId: selectedKb.id,
              name: file.name,
              content,
              type: file.type || 'text/plain',
            });
          } catch (fileError: any) {
            console.error(`Failed to upload file ${file.name}:`, fileError);
            return { error: fileError.message || String(fileError), fileName: file.name };
          }
        }
      });

      const results = await Promise.all(uploadPromises);
      await loadKbDocuments(selectedKb.id);

      // Notify JobProgressPanel that ingest jobs were likely created
      window.dispatchEvent(new CustomEvent(INGEST_JOBS_CHANGED_EVENT));

      const errors = results.filter((r) => r && (r as any).error);
      if (errors.length > 0) {
        const errorMessages = errors
          .map((e) => `${(e as any).fileName}: ${(e as any).error}`)
          .join('\n');
        toast.error(t('notebook:nbSomeFilesFailed'), errorMessages);
      } else if (files.length > 0) {
        toast.success(
          t('notebook:nbUploadComplete'),
          files.length === 1
            ? t('notebook:nbUploadedDocsOne', { n: files.length })
            : t('notebook:nbUploadedDocsOther', { n: files.length })
        );
        // Offer to scaffold whichever way applies — into the linked project, or
        // by creating one. Gating this on a linked project meant a brand-new
        // notebook never offered anything after upload.
        setShowScaffoldPrompt(true);
      }
    } catch (error: any) {
      console.error('Failed to upload:', error);
      toast.error(t('notebook:nbUploadFailed'), error.message || t('notebook:nbUnknownError'));
    }
  };

  const handleNativeUpload = async () => {
    if (!selectedKb) {
      toast.warning(t('notebook:nbNoKbSelected'), t('notebook:nbSelectOrCreateKb'));
      return;
    }

    try {
      const result = await tauriAdapter.invoke<any>('dialog:openFile', {
        title: t('notebook:nbSelectDocsDialogTitle'),
        filters: [
          { name: t('notebook:nbFileFilterDocuments'), extensions: ['pdf', 'txt', 'md', 'docx', 'xlsx'] },
          { name: t('notebook:nbFileFilterImages'), extensions: ['png', 'jpg', 'jpeg'] },
        ],
        multiSelections: true,
      });

      if (!result || result.canceled || !result.filePaths.length) return;

      setLoading(true);
      const uploadPromises = result.filePaths.map(async (filePath: string) => {
        const fileName = filePath.split(/[\\/]/).pop() || 'unknown';
        return await uploadFileByPath(filePath, selectedKb.id, fileName);
      });

      const results = await Promise.all(uploadPromises);
      await loadKbDocuments(selectedKb.id);

      // Notify JobProgressPanel that ingest jobs were likely created
      window.dispatchEvent(new CustomEvent(INGEST_JOBS_CHANGED_EVENT));

      const errors = results.filter((r) => r && (r as any).error);
      if (errors.length > 0) {
        const errorMessages = errors
          .map((e) => `${(e as any).fileName}: ${(e as any).error}`)
          .join('\n');
        toast.error(t('notebook:nbSomeFilesFailed'), errorMessages);
      } else {
        toast.success(
          t('notebook:nbUploadComplete'),
          result.filePaths.length === 1
            ? t('notebook:nbUploadedDocsOne', { n: result.filePaths.length })
            : t('notebook:nbUploadedDocsOther', { n: result.filePaths.length })
        );
        // Offer to scaffold whichever way applies — into the linked project, or
        // by creating one. Gating this on a linked project meant a brand-new
        // notebook never offered anything after upload.
        setShowScaffoldPrompt(true);
      }
    } catch (error: any) {
      console.error('Failed to upload via native dialog:', error);
      toast.error(t('notebook:nbUploadFailed'), error.message || t('notebook:nbUnknownError'));
    } finally {
      setLoading(false);
    }
  };

  const handlePasteText = async (title: string, content: string) => {
    if (!selectedKb) {
      toast.warning(t('notebook:nbNoKbSelected'), t('notebook:nbSelectOrCreateKb'));
      return;
    }
    try {
      const document = await tauriAdapter.invoke<any>('knowledgebase:addDocument', {
        knowledgeBaseId: selectedKb.id,
        name: title,
        type: 'text/plain',
        content,
      });
      // Index like an upload does. A pasted observation IS a source — a site
      // note, a decision, a paragraph copied out of an email — and without this
      // it sat in the document list while every semantic search missed it, so
      // "what did we say about the groundwater?" found nothing. The failure is
      // reported but never blocks the save: the text is already stored.
      if (document?.id && content.trim()) {
        ragService
          .indexDocument(document.id, content, { title: document.name ?? title })
          .catch((e) => {
            console.warn('[Notebook] RAG index skipped for pasted text:', title, e);
            appWarn('[Notebook]', 'Pasted text was saved but not indexed for search', {
              title,
              error: String(e),
            });
          });
      }
      await loadKbDocuments(selectedKb.id);
      toast.success(t('notebook:nbAdded'), t('notebook:nbAddedToSources', { title }));
    } catch (error: any) {
      toast.error(t('notebook:nbFailedToAddText'), error.message || t('notebook:nbUnknownError'));
    }
  };

  const handleSelectTemplate = (prompt: string) => {
    setTemplateQuery(prompt);
    setDockOpen(true);
    // The EnhancedChatPanel will pick up templateQuery via its initialQuery prop
  };

  const handleStudioGenerate = (_toolId: string, config: any) => {
    if (config.prompt) {
      setTemplateQuery(config.prompt);
      setDockOpen(true);
    }
  };

  // ── Create a project FROM this notebook's documents ──────────────────────
  // The scaffold pipeline is project-first (createAndExtractSession needs a
  // projectId), which is why the Scaffold button used to require a linked
  // project. That made the new-project case — the one people actually start
  // from — a dead end: documents in, no button, nowhere to go. This creates the
  // project, links THIS notebook (never a copy), and scaffolds in one step.
  const handleCreateProjectFromDocs = async () => {
    if (!selectedKb) return;
    const name = newProjectName.trim();
    if (!name) {
      toast.warning(t('notebook:nbNameRequired'), t('notebook:nbGiveProjectName'));
      return;
    }
    setShowCreateProjectFromDocs(false);
    setIsScaffolding(true);
    setScaffoldProgress(t('notebook:nbCreatingProject'));

    try {
      const outcome = await toolExecutor.execute(
        {
          name: 'create_project_from_documents',
          args: { name, type: 'construction', knowledgeBaseId: selectedKb.id },
        } as any,
        {
          knowledgeBaseId: selectedKb.id,
          aiSource: 'notebook-scaffold',
          // v3.79.23 2b-1 — a user-triggered, app-authored scaffold workflow.
          // Bounded to the one tool it uses.
          mutationAuthority: createSystemAuthority({
            subsystem: 'scaffold',
            tools: ['create_project_from_documents'],
          }),
        }
      );

      const sessionId = (outcome.metadata as any)?.sessionId;
      const projectId = (outcome.metadata as any)?.projectId;

      if (!projectId) {
        toast.error(t('notebook:nbCouldNotCreateProject'), outcome.content);
        return;
      }

      await loadLinkedProjects(selectedKb.id);
      emitDataChanged({ type: 'project', action: 'create', id: projectId });

      if (sessionId) {
        const session = await getSession(sessionId);
        if (session) {
          setComprehensiveScaffoldSession(session);
          setComprehensiveScaffoldOpen(true);
          toast.success(t('notebook:nbProjectCreated'), t('notebook:nbProjectCreatedReview', { name }));
          return;
        }
      }
      // Project exists but extraction produced nothing to review — say so rather
      // than leaving the user staring at an unchanged page.
      toast.warning(t('notebook:nbProjectCreatedNothingExtracted'), outcome.content);
    } catch (err: any) {
      console.error('[Notebook] create project from documents failed:', err);
      toast.error(t('notebook:nbCouldNotCreateProject'), err?.message || String(err));
    } finally {
      setIsScaffolding(false);
      setScaffoldProgress('');
    }
  };

  // ── Comprehensive Multi-Doc Scaffold ─────────────────────────────────────
  const handleComprehensiveScaffold = async () => {
    if (!selectedKb || linkedProjectIds.length === 0) {
      toast.warning(
        t('notebook:nbNoLinkedProject'),
        t('notebook:nbLinkProjectFirst')
      );
      return;
    }
    if (kbDocuments.length === 0) {
      toast.warning(t('notebook:nbNoDocuments'), t('notebook:nbUploadDocsBeforeScaffolding'));
      return;
    }

    const projectId = linkedProjectIds[0];
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;

    setIsScaffolding(true);
    setScaffoldProgress(t('notebook:nbStartingComprehensiveScaffold'));

    try {
      // Auto-detect template from project type
      const templateId = project.type === 'construction' ? 'standard-construction' : undefined;

      const session = await createAndExtractSession(
        projectId,
        project.name,
        { templateId, projectType: project.type, surface: 'interactive' },
        (msg) => setScaffoldProgress(msg)
      );

      if (session.error) {
        toast.error(t('notebook:nbScaffoldFailed'), session.error);
      } else {
        const itemCount = session.synthesisResult?.synthesis.allItems.length || 0;
        if (itemCount === 0) {
          toast.warning(
            t('notebook:nbNoItemsExtracted'),
            t('notebook:nbNoItemsExtractedHint')
          );
        } else {
          setComprehensiveScaffoldSession(session);
          setComprehensiveScaffoldOpen(true);
          toast.success(
            t('notebook:nbExtractionComplete'),
            itemCount === 1
              ? t('notebook:nbExtractedItemsOne', { n: itemCount })
              : t('notebook:nbExtractedItemsOther', { n: itemCount })
          );
        }
      }
    } catch (err: any) {
      toast.error(t('notebook:nbScaffoldFailed'), err.message || String(err));
    } finally {
      setIsScaffolding(false);
    }
  };

  const handleExtractTasks = (resultContent: string, projectId: string) => {
    const project = projects.find((p) => p.id === projectId);
    if (!project?.id) {
      toast.error(
        t('notebook:nbExtractSelectProjectTitle'),
        t('notebook:nbExtractSelectProjectDescription')
      );
      return;
    }
    // Fifth-gate P0 — the button click is a TYPED, app-owned operation; the
    // prior model analysis is DATA in the model prompt and can never be the
    // authoritative instruction. `projectId` is the project the user explicitly
    // selected, not the project linked to the notebook.
    //
    // Sixth-gate H1 — the prompt no longer carries a project name or id. The
    // controller binds this operation to `project.id` (the selected canonical
    // id) and refuses any other project the model might name.
    const operation = notebookOperationFromAnalysis(resultContent, project.id);
    // The chat panel must display and persist the project this operation names.
    setOperationProjectId(project.id);
    setAutoSendOperation(operation);
    setAutoSendQuery(buildNotebookOperationPrompt(operation));
    setAutoSendNonce((n) => n + 1); // increment so the effect fires even for identical prompt text
    setDockOpen(true);
    setActiveTab('guide'); // switch back so the chat sidebar is visible
  };

  const handleExportKb = async () => {
    if (!selectedKb) return;
    try {
      const data = await ragService.exportIndex();
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedKb.name.replace(/\s+/g, '_')}_export.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(t('notebook:nbExportComplete'), t('notebook:nbKbExportedSuccessfully'));
    } catch (error) {
      console.error('Failed to export knowledge base:', error);
      toast.error(t('notebook:nbExportFailed'), t('notebook:nbCouldNotExportKb'));
    }
  };

  const handleImportKb = async () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = async (e) => {
        const content = e.target?.result as string;
        if (!content) return;

        try {
          setLoading(true);
          const result = await ragService.importIndex(content);
          if (result.success) {
            toast.success(
              t('notebook:nbImportComplete'),
              result.documentsImported === 1
                ? t('notebook:nbImportedDocsOne', { n: result.documentsImported })
                : t('notebook:nbImportedDocsOther', { n: result.documentsImported })
            );
            loadKnowledgeBases();
            if (selectedKb) loadKbDocuments(selectedKb.id);
          } else {
            toast.warning(t('notebook:nbImportFailed'), t('notebook:nbFileEmptyOrInvalid'));
          }
        } catch (error) {
          console.error('Failed to import knowledge base:', error);
          toast.error(t('notebook:nbImportFailed'), t('notebook:nbCouldNotImportKb'));
        } finally {
          setLoading(false);
        }
      };
      reader.readAsText(file);
    };
    input.click();
  };

  if (loading && knowledgeBases.length === 0) {
    return (
      <div className="flex items-center justify-center p-12">
        <p className="text-muted-foreground">{t('notebook:nbLoadingKb')}</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-background overflow-hidden">
      {/* Notebook Toolbar - Below Global Header */}
      <div className="h-12 border-b bg-card/50 flex items-center justify-between px-4 shrink-0 z-10">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="p-1 bg-primary/10 rounded-md">
              <BookOpen className="h-3.5 w-3.5 text-primary" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold truncate max-w-[200px]">
                  {selectedKb ? selectedKb.name : t('notebook:nbSelectNotebook')}
                </h1>
                {selectedKb && (
                  <Badge
                    variant="outline"
                    className="text-[10px] h-4 px-1.5 font-normal opacity-70"
                  >
                    {t('notebook:nbNotebookBadge')}
                  </Badge>
                )}
              </div>
              {selectedKb && linkedProjectIds.length > 0 && (
                <div className="flex items-center gap-1">
                  <Link2 className="h-2.5 w-2.5 text-muted-foreground" />
                  <span className="text-[9px] text-muted-foreground font-medium">
                    {t('notebook:nbLinkedTo')}
                    {projects
                      .filter((p) => linkedProjectIds.includes(p.id))
                      .map((p) => p.name)
                      .join(', ')}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="bg-muted/50 p-0.5 rounded-full flex items-center gap-0.5 border">
            <Button
              variant={activeTab === 'guide' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setActiveTab('guide')}
              className="h-7 text-[10px] px-3 rounded-full font-medium"
              data-testid="nb-guide-tab"
            >
              {t('notebook:nbGuideTab')}
            </Button>
            <Button
              variant={activeTab === 'studio' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setActiveTab('studio')}
              className="h-7 text-[10px] px-3 rounded-full font-medium"
            >
              {t('notebook:nbCreateTab')}
            </Button>
            {/* Work products (3.69.0): durable, structured documents the user
                and Atlas edit together. Project-scoped, so the tab renders the
                linked project's library. */}
            <Button
              variant={activeTab === 'artifacts' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setActiveTab('artifacts')}
              className="h-7 text-[10px] px-3 rounded-full font-medium gap-1"
              data-testid="nb-artifacts-tab"
            >
              <FileText className="h-3 w-3" />
              {t('notebook:artifactWorkspace')}
            </Button>
            <Button
              variant={activeTab === 'results' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setActiveTab('results')}
              className="h-7 text-[10px] px-3 rounded-full font-medium gap-1"
            >
              <PanelRight className="h-3 w-3" />
              {t('notebook:nbResultsTab')}
              {notebookResult && activeTab !== 'results' && (
                <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
              )}
            </Button>
          </div>
          <div className="w-px h-4 bg-border mx-1" />

          {selectedKb && (
            <Select
              value={linkedProjectIds.length > 0 ? linkedProjectIds[0] : 'none'}
              onValueChange={(val) => {
                if (val === 'none') {
                  if (linkedProjectIds.length > 0) handleUnlinkProject(linkedProjectIds[0]);
                } else {
                  handleLinkProject(val);
                }
              }}
            >
              <SelectTrigger className="h-8 w-[140px] text-[10px] rounded-full border-dashed">
                <Link2 className="h-3 w-3 mr-1 opacity-50" />
                <SelectValue placeholder={t('notebook:nbLinkProjectPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none" className="text-[10px]">
                  {t('notebook:nbNoProjectLink')}
                </SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id} className="text-[10px]">
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="w-px h-4 bg-border mx-1" />
          {/* The one contextual ATLAS entry point. It opens the dock and puts
              the cursor in the composer without sending anything. */}
          <Button
            variant="outline"
            size="sm"
            onClick={askAtlas}
            disabled={!selectedKb}
            className="h-8 gap-2 rounded-full text-[10px] font-medium border-primary/30 text-primary hover:bg-primary/5"
            data-testid="notebook-ask-atlas"
            title={t('notebook:nbAskAtlasTooltip')}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {t('notebook:nbAskAtlas')}
          </Button>
          <Button
            variant={dockOpen ? 'default' : 'outline'}
            size="sm"
            onClick={toggleDock}
            className="h-8 gap-2 rounded-full text-[10px] font-medium"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            {dockOpen ? t('notebook:nbHideChat') : t('notebook:nbChat')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowCreateDialog(true)}
            className="h-8 w-8 p-0 rounded-full"
            title={t('notebook:nbNewNotebook')}
          >
            <Plus className="h-4 w-4" />
          </Button>

          <div className="w-px h-4 bg-border mx-1" />

          <Button
            variant="ghost"
            size="sm"
            onClick={handleExportKb}
            disabled={!selectedKb}
            className="h-8 w-8 p-0 rounded-full"
            title={t('notebook:nbExportNotebook')}
          >
            <Download className="h-4 w-4 text-muted-foreground" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleImportKb}
            className="h-8 w-8 p-0 rounded-full"
            title={t('notebook:nbImportNotebook')}
          >
            <Upload className="h-4 w-4 text-muted-foreground" />
          </Button>
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Ollama Health Notification */}
        {ollamaHealthy === false && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 w-full max-w-md animate-in fade-in slide-in-from-top-2">
            <Alert
              variant="destructive"
              className="bg-destructive/10 border-destructive/20 text-destructive backdrop-blur-md"
            >
              <AlertCircle className="h-4 w-4" />
              <AlertTitle className="text-xs font-bold">{t('notebook:nbOllamaNotDetectedTitle')}</AlertTitle>
              <AlertDescription className="text-[10px]">
                {t('notebook:nbOllamaNotDetectedDescription')}
              </AlertDescription>
            </Alert>
          </div>
        )}

        {/* Left Sidebar: Sources - Primary Focus */}
        <aside className="w-72 border-r bg-muted/5 flex flex-col shrink-0">
          <div className="p-4 flex flex-col h-full overflow-hidden">
            {/* Browse scope: Project Library vs the global My Library */}
            <div className="mb-4">
              <div className="bg-muted/50 p-0.5 rounded-full flex items-center gap-0.5 border">
                <Button
                  variant={browseScope === 'project' ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 flex-1 text-[10px] px-2 rounded-full font-medium"
                  onClick={() => { scopeChosenRef.current = true; setBrowseScope('project'); }}
                  data-testid="nb-project-library"
                >
                  <Folder className="h-3 w-3 mr-1" />
                  {t('notebook:nbProjectLibrary')}
                </Button>
                <Button
                  variant={browseScope === 'library' ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 flex-1 text-[10px] px-2 rounded-full font-medium"
                  onClick={() => { scopeChosenRef.current = true; setBrowseScope('library'); }}
                  data-testid="nb-my-library"
                >
                  <Library className="h-3 w-3 mr-1" />
                  {t('notebook:nbMyLibrary')}
                </Button>
              </div>
            </div>

            {browseScope === 'project' ? (
              <div className="flex-1 min-h-0 overflow-y-auto">
                <ProjectLibraryPanel
                  projects={projects}
                  projectId={libraryProjectId}
                  folders={projectFolders}
                  documents={projectDocuments}
                  documentsByFolder={projectDocumentsByFolder}
                  folderNameById={kbNameById}
                  selectedFolderId={selectedKb?.id ?? null}
                  selectedDocuments={selectedDocuments}
                  onProjectChange={(id) => {
                    setOperationProjectId(null);
                    setLibraryProjectId(id);
                  }}
                  onOpenFolder={openProjectFolder}
                  onToggleDocument={handleToggleDocument}
                />
              </div>
            ) : (
              <>
            {/* Notebook Switcher - Dropdown */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2 px-1">
                <label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                  {t('notebook:nbMyLibrary')}
                </label>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5"
                  onClick={() => setShowCreateDialog(true)}
                  title={t('notebook:nbCreateNewNotebook')}
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </div>

              <Select
                value={selectedKb?.id ?? ''}
                onValueChange={(id) => {
                  const kb = knowledgeBases.find((k) => k.id === id);
                  if (kb) setSelectedKb(kb);
                }}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue placeholder={t('notebook:nbSelectNotebookPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {knowledgeBases.map((kb) => (
                    <SelectItem key={kb.id} value={kb.id}>
                      <span className="flex items-center gap-2">
                        <BookOpen className="h-3 w-3 text-muted-foreground shrink-0" />
                        <span className="truncate">{kb.name}</span>
                        <Badge variant="outline" className="text-[9px] px-1 py-0 ml-auto shrink-0">
                          {kb.documentCount ?? 0}
                        </Badge>
                      </span>
                    </SelectItem>
                  ))}
                  {knowledgeBases.length === 0 && (
                    <div className="px-2 py-3 text-xs text-muted-foreground text-center">
                      {t('notebook:nbNoNotebooksYet')}
                    </div>
                  )}
                </SelectContent>
              </Select>

              {selectedKb && (
                <div className="flex items-center gap-1 mt-2 px-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-destructive gap-1"
                    data-testid="notebook-delete-kb"
                    data-knowledge-base-id={selectedKb.id}
                    onClick={(e) => handleDeleteKb(selectedKb.id, e as any)}
                  >
                    <X className="h-3 w-3" />
                    {t('notebook:nbDelete')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-primary gap-1"
                    onClick={startRename}
                  >
                    <Pencil className="h-3 w-3" />
                    {t('notebook:nbRename')}
                  </Button>
                </div>
              )}
            </div>

            {/* Sources Panel */}
            <div className="flex-1 overflow-y-auto">
              {selectedKb ? (
                <div className="flex flex-col gap-2">
                  {/* Job Progress Panel - shows active ingest jobs */}
                  <JobProgressPanel />

                  {/* KB Load Indicator + Digest trigger */}
                  <KBLoadIndicator
                    info={digestService.getKBLoadInfo(kbDocuments)}
                    onCreateDigest={() => setShowDigestModal(true)}
                  />

                  {/* Scaffold — shown whenever the notebook holds documents.
                      With a linked project it extracts INTO that project; without
                      one it creates the project first. Requiring a linked project
                      made the new-project path a dead end. */}
                  {kbDocuments.length > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (linkedProjectIds.length > 0) {
                          handleComprehensiveScaffold();
                        } else {
                          setNewProjectName(selectedKb?.name || '');
                          setShowCreateProjectFromDocs(true);
                        }
                      }}
                      disabled={isScaffolding}
                      className="w-full h-8 text-xs gap-2 border-violet-500/30 text-violet-600 dark:text-violet-400 hover:bg-violet-500/10"
                    >
                      {isScaffolding ? (
                        <>
                          <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                          {scaffoldProgress || t('notebook:nbScaffolding')}
                        </>
                      ) : linkedProjectIds.length > 0 ? (
                        <>
                          <Wand2 className="h-3.5 w-3.5" />
                          🧱 {t('notebook:nbScaffoldIntoProject')}
                        </>
                      ) : (
                        <>
                          <Wand2 className="h-3.5 w-3.5" />
                          🧱 {t('notebook:nbCreateProjectFromDocs')}
                        </>
                      )}
                    </Button>
                  )}

                  {/* Auto-prompt: Scaffold after upload */}
                  {showScaffoldPrompt && kbDocuments.length > 0 && (
                    <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 space-y-2 animate-in fade-in slide-in-from-top-2 duration-300">
                      <p className="text-xs text-muted-foreground">
                        {linkedProjectIds.length > 0
                          ? t('notebook:nbScaffoldPromptLinked', {
                              project:
                                projects.find((p) => p.id === linkedProjectIds[0])?.name ??
                                t('notebook:nbTheLinkedProjectFallback'),
                            })
                          : t('notebook:nbScaffoldPromptUnlinked')}
                      </p>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => {
                            setShowScaffoldPrompt(false);
                            if (linkedProjectIds.length > 0) {
                              handleComprehensiveScaffold();
                            } else {
                              setNewProjectName(selectedKb?.name || '');
                              setShowCreateProjectFromDocs(true);
                            }
                          }}
                          className="h-7 text-xs gap-1.5 bg-violet-600 hover:bg-violet-700"
                        >
                          <Wand2 className="h-3 w-3" />
                          {linkedProjectIds.length > 0 ? t('notebook:nbScaffoldNow') : t('notebook:nbCreateProject')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowScaffoldPrompt(false)}
                          className="h-7 text-xs"
                        >
                          {t('notebook:nbDismiss')}
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl border bg-card/50 overflow-hidden">
                    <SourcesPanel
                      documents={kbDocuments}
                      onUpload={handleUpload}
                      onNativeUpload={handleNativeUpload}
                      onPasteText={handlePasteText}
                      onDeleteDocument={handleDeleteDocument}
                      onUnarchiveDocument={handleUnarchiveDocument}
                      onViewDocument={handleViewDocument}
                      onSelectDocument={(doc) =>
                        setSelectedDocumentsWithScope(
                          selectedDocuments.some((d) => d.id === doc.id)
                            ? selectedDocuments.filter((d) => d.id !== doc.id)
                            : [...selectedDocuments, doc]
                        )
                      }
                      selectedDocuments={selectedDocuments}
                      allSelected={
                        kbDocuments.length > 0 &&
                        kbDocuments.every((d) => selectedDocuments.some((s) => s.id === d.id))
                      }
                      onToggleSelectAll={() => {
                        const allSelected = kbDocuments.every((d) =>
                          selectedDocuments.some((s) => s.id === d.id)
                        );
                        setSelectedDocumentsWithScope(allSelected ? [] : [...kbDocuments]);
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-4"
                >
                  <div className="p-4 bg-muted rounded-full">
                    <Library
                      className="h-8 w-8 text-muted-foreground opacity-40"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="space-y-1">
                    <h3 className="font-bold text-sm">{t('notebook:nbNoNotebookSelectedTitle')}</h3>
                    <p className="text-xs text-muted-foreground">
                      {t('notebook:nbNoNotebookSelectedHint')}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => setShowCreateDialog(true)}
                    className="gap-2"
                    aria-label={t('notebook:nbCreateNewNotebook')}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {t('notebook:nbNewNotebook')}
                  </Button>
                </div>
              )}
            </div>
              </>
            )}

            {/* Selected context — persistent across folder navigation. */}
            <div className="shrink-0 border-t pt-3 mt-2">
              <SelectedContextTray
                files={selectedFiles}
                onRemove={handleRemoveDocument}
                onClear={handleClearSelection}
              />
            </div>
          </div>
        </aside>

        {/* Center: Notebook Guide / Studio / Results */}
        <main
          className="flex-1 flex flex-col min-w-0 bg-background overflow-hidden relative border-r"
          data-testid="notebook-workspace"
        >
          {selectedKb ? (
            <div className="flex-1 flex flex-col min-h-0">
              {/* Work products: the artifact workspace. Project-scoped — a
                  notebook linked to a project shows that project's documents. */}
              {activeTab === 'artifacts' ? (
                <ArtifactWorkspace
                  projectId={linkedProjectIds[0]}
                  knowledgeBaseId={selectedKb.id}
                  // Coming back to the tab reopens the SAME document: the page
                  // owns which artifact is open, so a remount (tab switch)
                  // neither loses it nor leaves the chat pointing at a document
                  // that is no longer on screen.
                  initialArtifactId={openArtifactId}
                  onOpenArtifact={(detail) => {
                    setOpenArtifactId(detail?.summary.id);
                    setOpenArtifactTitle(detail?.summary.title);
                  }}
                />
              ) : activeTab === 'results' ? (
                <div className="flex-1 flex flex-col min-h-0 animate-in fade-in slide-in-from-bottom-4 duration-300">
                  {/* Compact title bar */}
                  <div className="px-6 pt-4 pb-3 border-b bg-muted/20 shrink-0">
                    <div className="flex items-center gap-2 text-primary">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span className="text-[10px] font-bold uppercase tracking-[0.2em]">
                        {t('notebook:nbResultsTab')}
                      </span>
                    </div>
                    <h2 className="text-xl font-extrabold tracking-tight text-foreground mt-0.5 flex items-center gap-2">
                      {isRenaming ? (
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') confirmRename();
                              if (e.key === 'Escape') cancelRename();
                            }}
                            className="h-7 text-lg font-extrabold px-2 py-0"
                            autoFocus
                          />
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0"
                            onClick={confirmRename}
                          >
                            <Check className="h-3.5 w-3.5 text-green-600" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0"
                            onClick={cancelRename}
                          >
                            <X className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </div>
                      ) : (
                        <>
                          {selectedKb.name}
                          <button
                            onClick={startRename}
                            className="opacity-0 group-hover/title:opacity-100 hover:opacity-100 transition-opacity text-muted-foreground hover:text-primary p-0.5"
                            title={t('notebook:nbRenameNotebook')}
                            aria-label={t('notebook:nbRenameNotebook')}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </h2>
                    <p className="text-muted-foreground text-xs mt-0.5">
                      {t('notebook:nbResultsDescription')}
                    </p>
                  </div>
                  {/* ResultPanel fills remaining space */}
                  <div className="flex-1 min-h-0">
                    <ResultPanel
                      onSaved={(noteId) => console.log('[Notebook] Result saved as note:', noteId)}
                      projects={projects}
                      linkedProjectIds={linkedProjectIds}
                      onExtractTasks={handleExtractTasks}
                      knowledgeBaseId={selectedKb?.id}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto">
                  <div className="max-w-5xl mx-auto w-full px-8 py-10">
                    <div className="space-y-8">
                      {/* Page Title & Context */}
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-primary">
                          <Sparkles className="h-4 w-4" />
                          <span className="text-[10px] font-bold uppercase tracking-[0.2em]">
                            {activeTab === 'guide' ? t('notebook:nbNotebookGuide') : t('notebook:nbAiCreate')}
                          </span>
                        </div>
                        <h2 className="text-4xl font-extrabold tracking-tight text-foreground flex items-center gap-2 group/title">
                          {isRenaming ? (
                            <div className="flex items-center gap-1.5">
                              <Input
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') confirmRename();
                                  if (e.key === 'Escape') cancelRename();
                                }}
                                className="h-9 text-3xl font-extrabold px-2 py-0"
                                autoFocus
                              />
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 shrink-0"
                                onClick={confirmRename}
                              >
                                <Check className="h-4 w-4 text-green-600" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 shrink-0"
                                onClick={cancelRename}
                              >
                                <X className="h-4 w-4 text-muted-foreground" />
                              </Button>
                            </div>
                          ) : (
                            <>
                              {selectedKb.name}
                              <button
                                onClick={startRename}
                                className="opacity-0 group-hover/title:opacity-100 hover:opacity-100 transition-opacity text-muted-foreground hover:text-primary p-0.5"
                                title={t('notebook:nbRenameNotebook')}
                                aria-label={t('notebook:nbRenameNotebook')}
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            </>
                          )}
                        </h2>
                        <p className="text-muted-foreground text-sm max-w-2xl">
                          {activeTab === 'guide'
                            ? t('notebook:nbGuideDescription')
                            : t('notebook:nbStudioDescription')}
                        </p>
                      </div>

                      <div className="w-full">
                        {activeTab === 'guide' ? (
                          <div className="space-y-12 animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <section className="space-y-6">
                              <div className="flex items-center justify-between border-b pb-4">
                                <div className="flex items-center gap-2">
                                  <FileText className="h-5 w-5 text-primary" />
                                  <h3 className="text-xl font-bold">{t('notebook:nbProfessionalTemplates')}</h3>
                                </div>
                                <Badge variant="outline" className="text-[10px] uppercase">
                                  {t('notebook:nbReadyToGenerate')}
                                </Badge>
                              </div>
                              <div className="bg-card/50 rounded-2xl border p-2 shadow-sm">
                                <BusinessTemplates onSelectTemplate={handleSelectTemplate} />
                              </div>
                            </section>

                            <section className="p-10 rounded-3xl bg-gradient-to-br from-primary/10 via-background to-primary/5 border border-primary/10 shadow-inner">
                              <div className="flex flex-col items-center text-center space-y-6">
                                <div className="p-4 bg-primary/10 rounded-2xl shadow-sm">
                                  <MessageSquare className="h-8 w-8 text-primary" />
                                </div>
                                <div className="space-y-2">
                                  <h3 className="text-2xl font-bold">{t('notebook:nbInteractWithSources')}</h3>
                                  <p className="text-muted-foreground max-w-md mx-auto">
                                    {t('notebook:nbInteractWithSourcesHint')}
                                  </p>
                                </div>
                                {!dockOpen && (
                                  <Button
                                    onClick={askAtlas}
                                    size="lg"
                                    className="rounded-full px-8 gap-2"
                                  >
                                    {t('notebook:nbAskAtlas')}
                                    <Sparkles className="h-4 w-4" />
                                  </Button>
                                )}
                              </div>
                            </section>
                          </div>
                        ) : activeTab === 'studio' ? (
                          <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <div className="bg-card/30 rounded-3xl border shadow-sm overflow-hidden">
                              <StudioPanel
                                documents={kbDocuments}
                                selectedDocuments={selectedDocuments}
                                onGenerate={handleStudioGenerate}
                              />
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-muted/5">
              <div className="p-8 bg-primary/5 rounded-full mb-8 border border-primary/10 animate-pulse">
                <Library className="h-20 w-20 text-primary/40" />
              </div>
              <h2 className="text-3xl font-bold mb-4">{t('notebook:nbWelcomeTitle')}</h2>
              <p className="text-muted-foreground max-w-md mb-10 text-lg">
                {t('notebook:nbWelcomeHint')}
              </p>
              <Button
                size="lg"
                onClick={() => setShowCreateDialog(true)}
                className="gap-3 px-10 h-14 text-lg shadow-xl shadow-primary/20"
              >
                <Plus className="h-6 w-6" />
                {t('notebook:nbCreateNewNotebookButton')}
              </Button>
            </div>
          )}
        </main>

        {/* ONE ATLAS dock. Closed -> a narrow rail; open -> the resizable dock.
            Never both, and never a second visible chat panel. */}
        {selectedKb && !dockOpen && <NotebookAtlasRail onOpen={() => setDockOpen(true)} />}
        {selectedKb && dockOpen && (
          <NotebookChatSurface
            knowledgeBaseId={selectedKb.id}
            knowledgeBaseName={selectedKb.name}
            projectId={atlasProjectId}
            projectName={projects.find((project) => project.id === atlasProjectId)?.name}
            documents={kbDocuments}
            selectedDocuments={selectedDocuments}
            sourceScope={atlasSourceScope}
            onSourceScopeChange={handleSourceScopeChange}
            onDocumentsChange={setSelectedDocumentsWithScope}
            openArtifactId={openArtifactId}
            openArtifactTitle={openArtifactTitle}
            templateQuery={templateQuery}
            autoSendQuery={autoSendQuery}
            autoSendNonce={autoSendNonce}
            autoSendOperation={autoSendOperation}
            oneShotDispatch={oneShotDispatch}
            showUnified={showUnifiedAtlas}
            onShowUnifiedChange={setShowUnifiedAtlas}
            focusRequestNonce={askAtlasNonce}
            onClose={() => setDockOpen(false)}
            onScaffoldSessionCreated={(sessionId, _projectId) => {
              // Open scaffold review when AI creates a scaffold session from chat.
              import('../lib/scaffoldSessionService').then(({ getSession }) => {
                getSession(sessionId).then((session) => {
                  if (session) {
                    setComprehensiveScaffoldSession(session);
                    setComprehensiveScaffoldOpen(true);
                  }
                });
              });
            }}
          />
        )}
      </div>

      {/* Digest Modal */}
      {selectedKb && (
        <DigestModal
          open={showDigestModal}
          onOpenChange={setShowDigestModal}
          kbId={selectedKb.id}
          kbName={selectedKb.name}
          documents={kbDocuments}
          onComplete={() => loadKbDocuments(selectedKb.id)}
        />
      )}

      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg">{t('notebook:nbCreateNotebookDialogTitle')}</DialogTitle>
            <DialogDescription>
              {t('notebook:nbCreateNotebookDialogDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className="py-6 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="kb-name">{t('notebook:nbNotebookNameLabel')}</Label>
              <Input
                id="kb-name"
                placeholder={t('notebook:nbNotebookNamePlaceholder')}
                value={newKbName}
                onChange={(e) => setNewKbName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateKb();
                }}
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="link-to-project">{t('notebook:nbLinkToExistingProjectLabel')}</Label>
              <Select value={linkToProjectId} onValueChange={setLinkToProjectId}>
                <SelectTrigger id="link-to-project">
                  <SelectValue placeholder={t('notebook:nbSelectProjectPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('notebook:nbNoProjectLink')}</SelectItem>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setShowCreateDialog(false)}>
              {t('common:cancel')}
            </Button>
            <Button onClick={handleCreateKb} disabled={!newKbName.trim()} className="px-8">
              {t('notebook:nbCreate')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Dialog */}
      <ConfirmDialog
        open={confirmDialog.open}
        onOpenChange={(open) => setConfirmDialog((prev) => ({ ...prev, open }))}
        title={confirmDialog.title}
        description={confirmDialog.description}
        onConfirm={handleConfirm}
        confirmText={t('notebook:nbDelete')}
        variant="destructive"
      />

      {/* Debug/QA Panel - toggleable */}
      <DebugPanel />

      {/* Scaffold Review Modal (comprehensive multi-doc) */}
      <ScaffoldReviewModal
        open={comprehensiveScaffoldOpen}
        onOpenChange={setComprehensiveScaffoldOpen}
        session={comprehensiveScaffoldSession}
        projectName={projects.find((p) => p.id === linkedProjectIds[0])?.name || t('notebook:nbProjectFallback')}
        onApplied={() => {
          setComprehensiveScaffoldOpen(false);
          setComprehensiveScaffoldSession(null);
        }}
      />

      {/* Name the project being created from this notebook's documents. */}
      <Dialog open={showCreateProjectFromDocs} onOpenChange={setShowCreateProjectFromDocs}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wand2 className="h-5 w-5 text-violet-500" />
              {t('notebook:nbCreateProjectFromDocsDialogTitle')}
            </DialogTitle>
            <DialogDescription>
              {kbDocuments.length === 1
                ? t('notebook:nbCreateProjectFromDocsDescriptionOne', { n: kbDocuments.length, kbName: selectedKb?.name })
                : t('notebook:nbCreateProjectFromDocsDescriptionOther', { n: kbDocuments.length, kbName: selectedKb?.name })}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-2 py-2">
            <Label htmlFor="new-project-from-docs">{t('notebook:nbProjectNameLabel')}</Label>
            <Input
              id="new-project-from-docs"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newProjectName.trim()) handleCreateProjectFromDocs();
              }}
              placeholder={t('notebook:nbProjectNamePlaceholder')}
              autoFocus
            />
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setShowCreateProjectFromDocs(false)}>
              {t('common:cancel')}
            </Button>
            <Button onClick={handleCreateProjectFromDocs} disabled={!newProjectName.trim()}>
              {t('notebook:nbCreateAndExtract')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
