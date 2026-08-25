import { useEffect, useState, useCallback } from 'react';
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
import { EnhancedChatPanel } from '../components/notebook/EnhancedChatPanel';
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
import { tauriAdapter } from '../lib/tauriAdapter';
import {
  createAndExtractSession,
  getSession,
  type ScaffoldSession,
} from '../lib/scaffoldSessionService';
import { ScaffoldReviewModal } from '../components/project/ScaffoldReviewModal';

export function Notebook() {
  const toast = useToast();
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [selectedKb, setSelectedKb] = useState<KnowledgeBase | null>(null);
  const [kbDocuments, setKbDocuments] = useState<KnowledgeBaseDocument[]>([]);
  const [selectedDocuments, setSelectedDocuments] = useState<KnowledgeBaseDocument[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [linkedProjectIds, setLinkedProjectIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [templateQuery, setTemplateQuery] = useState<string>('');
  const [autoSendQuery, setAutoSendQuery] = useState<string>('');
  const [autoSendNonce, setAutoSendNonce] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<'guide' | 'studio' | 'results'>('guide');
  const [showChat, setShowChat] = useState(true);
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

  // Handle data change events from AI tool execution
  const handleDataChange = useCallback(
    (event: CustomEvent<DataChangedDetail>) => {
      console.log('[Notebook] Data changed, refreshing...', event.detail);
      loadKnowledgeBases();
      if (selectedKb) {
        loadKbDocuments(selectedKb.id);
        loadLinkedProjects(selectedKb.id);
      }
    },
    [loadKnowledgeBases, selectedKb, loadLinkedProjects]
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
      setSelectedDocuments([]); // Clear selected documents when switching knowledge bases
    } else {
      setKbDocuments([]);
      setSelectedDocuments([]);
      setLinkedProjectIds([]);
    }
  }, [selectedKb, loadLinkedProjects]);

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
      toast.error('Failed to create library', 'Please try again.');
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
      'Delete Knowledge Base',
      'Are you sure you want to delete this Knowledge Base? This will also delete all documents within it.',
      async () => {
        try {
          await tauriAdapter.invoke('knowledgebase:delete', kbId);
          if (selectedKb?.id === kbId) {
            setSelectedKb(null);
          }
          await loadKnowledgeBases();
          toast.success('Knowledge Base deleted');
        } catch (error) {
          console.error('Failed to delete knowledge base:', error);
          toast.error('Failed to delete Knowledge Base');
        }
      }
    );
  };

  const handleDeleteDocument = async (docId: string) => {
    if (!selectedKb) return;

    showConfirm('Delete Document', 'Are you sure you want to delete this document?', async () => {
      try {
        await tauriAdapter.invoke('knowledgebase:deleteDocument', docId);
        await loadKbDocuments(selectedKb.id);
        toast.success('Document deleted');
      } catch (error) {
        console.error('Failed to delete document:', error);
        toast.error('Failed to delete document');
      }
    });
  };

  const handleViewDocument = (doc: KnowledgeBaseDocument) => {
    const content = doc.content?.trim();
    if (!content) {
      toast.warning(
        'Document has no text',
        'This file has not been processed yet or contains no extractable text.'
      );
      return;
    }
    const isDigest = !!(doc.metadata as any)?.isDigest;
    const isProjectState =
      !!(doc.metadata as any)?.isProjectState || doc.type === 'project_state';
    const title = isDigest
      ? `Digest — ${doc.name}`
      : isProjectState
        ? `Project Memory — ${doc.name}`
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
      toast.success('Document restored');
    } catch (error) {
      console.error('Failed to unarchive document:', error);
      toast.error('Failed to restore document');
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
      let errorMsg = 'Unknown error';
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
      toast.warning('No Knowledge Base selected', 'Please select or create a Knowledge Base first');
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
                throw new Error(
                  'Ollama not detected. Please start Ollama to enable OCR for images.'
                );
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
              throw new Error('No text could be extracted from file');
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
        toast.error('Some files failed to upload', errorMessages);
      } else if (files.length > 0) {
        toast.success('Upload complete', `Successfully uploaded ${files.length} document(s)`);
        // Offer to scaffold whichever way applies — into the linked project, or
        // by creating one. Gating this on a linked project meant a brand-new
        // notebook never offered anything after upload.
        setShowScaffoldPrompt(true);
      }
    } catch (error: any) {
      console.error('Failed to upload:', error);
      toast.error('Upload failed', error.message || 'Unknown error');
    }
  };

  const handleNativeUpload = async () => {
    if (!selectedKb) {
      toast.warning('No Knowledge Base selected', 'Please select or create a Knowledge Base first');
      return;
    }

    try {
      const result = await tauriAdapter.invoke<any>('dialog:openFile', {
        title: 'Select Documents to Upload',
        filters: [
          { name: 'Documents', extensions: ['pdf', 'txt', 'md', 'docx', 'xlsx'] },
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg'] },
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
        toast.error('Some files failed to upload', errorMessages);
      } else {
        toast.success(
          'Upload complete',
          `Successfully uploaded ${result.filePaths.length} document(s)`
        );
        // Offer to scaffold whichever way applies — into the linked project, or
        // by creating one. Gating this on a linked project meant a brand-new
        // notebook never offered anything after upload.
        setShowScaffoldPrompt(true);
      }
    } catch (error: any) {
      console.error('Failed to upload via native dialog:', error);
      toast.error('Upload failed', error.message || 'Unknown error');
    } finally {
      setLoading(false);
    }
  };

  const handlePasteText = async (title: string, content: string) => {
    if (!selectedKb) {
      toast.warning('No Knowledge Base selected', 'Please select or create a Knowledge Base first');
      return;
    }
    try {
      await tauriAdapter.invoke('knowledgebase:addDocument', {
        knowledgeBaseId: selectedKb.id,
        name: title,
        type: 'text/plain',
        content,
      });
      await loadKbDocuments(selectedKb.id);
      toast.success('Added', `"${title}" added to sources`);
    } catch (error: any) {
      toast.error('Failed to add text', error.message || 'Unknown error');
    }
  };

  const handleSelectTemplate = (prompt: string) => {
    setTemplateQuery(prompt);
    setShowChat(true);
    // The EnhancedChatPanel will pick up templateQuery via its initialQuery prop
  };

  const handleStudioGenerate = (_toolId: string, config: any) => {
    if (config.prompt) {
      setTemplateQuery(config.prompt);
      setShowChat(true);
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
      toast.warning('Name required', 'Give the project a name before creating it.');
      return;
    }
    setShowCreateProjectFromDocs(false);
    setIsScaffolding(true);
    setScaffoldProgress('Creating project…');

    try {
      const outcome = await toolExecutor.execute(
        {
          name: 'create_project_from_documents',
          args: { name, type: 'construction', knowledgeBaseId: selectedKb.id },
        } as any,
        { knowledgeBaseId: selectedKb.id, aiSource: 'notebook-scaffold' }
      );

      const sessionId = (outcome.metadata as any)?.sessionId;
      const projectId = (outcome.metadata as any)?.projectId;

      if (!projectId) {
        toast.error('Could not create the project', outcome.content);
        return;
      }

      await loadLinkedProjects(selectedKb.id);
      emitDataChanged({ type: 'project', action: 'create', id: projectId });

      if (sessionId) {
        const session = await getSession(sessionId);
        if (session) {
          setComprehensiveScaffoldSession(session);
          setComprehensiveScaffoldOpen(true);
          toast.success('Project created', `"${name}" — review the extracted items.`);
          return;
        }
      }
      // Project exists but extraction produced nothing to review — say so rather
      // than leaving the user staring at an unchanged page.
      toast.warning('Project created, nothing extracted', outcome.content);
    } catch (err: any) {
      console.error('[Notebook] create project from documents failed:', err);
      toast.error('Could not create the project', err?.message || String(err));
    } finally {
      setIsScaffolding(false);
      setScaffoldProgress('');
    }
  };

  // ── Comprehensive Multi-Doc Scaffold ─────────────────────────────────────
  const handleComprehensiveScaffold = async () => {
    if (!selectedKb || linkedProjectIds.length === 0) {
      toast.warning(
        'No linked project',
        'Link this Knowledge Base to a project first, then scaffold.'
      );
      return;
    }
    if (kbDocuments.length === 0) {
      toast.warning('No documents', 'Upload documents to this Knowledge Base before scaffolding.');
      return;
    }

    const projectId = linkedProjectIds[0];
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;

    setIsScaffolding(true);
    setScaffoldProgress('Starting comprehensive scaffold…');

    try {
      // Auto-detect template from project type
      const templateId = project.type === 'construction' ? 'standard-construction' : undefined;

      const session = await createAndExtractSession(
        projectId,
        project.name,
        { templateId, projectType: project.type },
        (msg) => setScaffoldProgress(msg)
      );

      if (session.error) {
        toast.error('Scaffold failed', session.error);
      } else {
        const itemCount = session.synthesisResult?.synthesis.allItems.length || 0;
        if (itemCount === 0) {
          toast.warning(
            'No items extracted',
            'The AI found no tasks or milestones. Try: (1) add more detailed documents, (2) ensure Cloud AI is configured and online, (3) paste meeting notes or specs using "Paste Text".'
          );
        } else {
          setComprehensiveScaffoldSession(session);
          setComprehensiveScaffoldOpen(true);
          toast.success(
            'Extraction complete',
            `Extracted ${itemCount} items from documents. Review and apply in the modal.`
          );
        }
      }
    } catch (err: any) {
      toast.error('Scaffold failed', err.message || String(err));
    } finally {
      setIsScaffolding(false);
    }
  };

  const handleExtractTasks = (resultContent: string, projectId: string) => {
    const project = projects.find((p) => p.id === projectId);
    const projectName = project?.name || 'the project';
    // Truncate content if too long for the model
    const maxContentLength = 4000;
    const truncatedContent =
      resultContent.length > maxContentLength
        ? resultContent.substring(0, maxContentLength) +
          '\n\n[Content truncated for task extraction]'
        : resultContent;

    const prompt =
      `Extract action items from this meeting analysis and create tasks.\n\n` +
      `For each action item found, use this EXACT format:\n` +
      '```action\n' +
      '{"tool": "create_task", "args": {"title": "TASK TITLE", "description": "TASK DESCRIPTION", "priority": "medium", "projectId": "' +
      projectName +
      '"}}\n' +
      '```\n\n' +
      `Rules:\n` +
      `- Find 2-5 most important action items\n` +
      `- Write titles in the same language as the analysis\n` +
      `- Set priority to "high", "medium", or "low"\n` +
      `- Include responsible person and deadline in description if mentioned\n\n` +
      `Analysis content:\n${truncatedContent}`;
    setAutoSendQuery(prompt);
    setAutoSendNonce((n) => n + 1); // increment so the effect fires even for identical prompt text
    setShowChat(true);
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
      toast.success('Export complete', 'Knowledge base exported successfully');
    } catch (error) {
      console.error('Failed to export knowledge base:', error);
      toast.error('Export failed', 'Could not export knowledge base');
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
              'Import complete',
              `Successfully imported ${result.documentsImported} documents`
            );
            loadKnowledgeBases();
            if (selectedKb) loadKbDocuments(selectedKb.id);
          } else {
            toast.warning('Import failed', 'The file was empty or invalid');
          }
        } catch (error) {
          console.error('Failed to import knowledge base:', error);
          toast.error('Import failed', 'Could not import knowledge base');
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
        <p className="text-muted-foreground">Loading Knowledge Base...</p>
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
                  {selectedKb ? selectedKb.name : 'Select a Notebook'}
                </h1>
                {selectedKb && (
                  <Badge
                    variant="outline"
                    className="text-[10px] h-4 px-1.5 font-normal opacity-70"
                  >
                    Notebook
                  </Badge>
                )}
              </div>
              {selectedKb && linkedProjectIds.length > 0 && (
                <div className="flex items-center gap-1">
                  <Link2 className="h-2.5 w-2.5 text-muted-foreground" />
                  <span className="text-[9px] text-muted-foreground font-medium">
                    Linked to:{' '}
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
            >
              Guide
            </Button>
            <Button
              variant={activeTab === 'studio' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setActiveTab('studio')}
              className="h-7 text-[10px] px-3 rounded-full font-medium"
            >
              Create
            </Button>
            <Button
              variant={activeTab === 'results' ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => setActiveTab('results')}
              className="h-7 text-[10px] px-3 rounded-full font-medium gap-1"
            >
              <PanelRight className="h-3 w-3" />
              Results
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
                <SelectValue placeholder="Link Project" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none" className="text-[10px]">
                  No Project Link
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
          <Button
            variant={showChat ? 'default' : 'outline'}
            size="sm"
            onClick={() => setShowChat(!showChat)}
            className="h-8 gap-2 rounded-full text-[10px] font-medium"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            {showChat ? 'Hide Chat' : 'Chat'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowCreateDialog(true)}
            className="h-8 w-8 p-0 rounded-full"
            title="New Notebook"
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
            title="Export Notebook"
          >
            <Download className="h-4 w-4 text-muted-foreground" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleImportKb}
            className="h-8 w-8 p-0 rounded-full"
            title="Import Notebook"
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
              <AlertTitle className="text-xs font-bold">Ollama Not Detected</AlertTitle>
              <AlertDescription className="text-[10px]">
                Please start Ollama to enable Advanced OCR for images and scanned documents.
              </AlertDescription>
            </Alert>
          </div>
        )}

        {/* Left Sidebar: Sources - Primary Focus */}
        <aside className="w-72 border-r bg-muted/5 flex flex-col shrink-0">
          <div className="p-4 flex flex-col h-full overflow-hidden">
            {/* Notebook Switcher - Dropdown */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2 px-1">
                <label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                  My Library
                </label>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5"
                  onClick={() => setShowCreateDialog(true)}
                  title="Create new notebook"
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
                  <SelectValue placeholder="Select a notebook..." />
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
                      No notebooks yet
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
                    onClick={(e) => handleDeleteKb(selectedKb.id, e as any)}
                  >
                    <X className="h-3 w-3" />
                    Delete
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-primary gap-1"
                    onClick={startRename}
                  >
                    <Pencil className="h-3 w-3" />
                    Rename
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
                          {scaffoldProgress || 'Scaffolding…'}
                        </>
                      ) : linkedProjectIds.length > 0 ? (
                        <>
                          <Wand2 className="h-3.5 w-3.5" />
                          🧱 Scaffold into project
                        </>
                      ) : (
                        <>
                          <Wand2 className="h-3.5 w-3.5" />
                          🧱 Create project from these documents
                        </>
                      )}
                    </Button>
                  )}

                  {/* Auto-prompt: Scaffold after upload */}
                  {showScaffoldPrompt && kbDocuments.length > 0 && (
                    <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 space-y-2 animate-in fade-in slide-in-from-top-2 duration-300">
                      <p className="text-xs text-muted-foreground">
                        {linkedProjectIds.length > 0
                          ? `Documents uploaded. Extract phases, tasks, milestones and risks into ${
                              projects.find((p) => p.id === linkedProjectIds[0])?.name ??
                              'the linked project'
                            }?`
                          : 'Documents uploaded. Build a project from them — phases, tasks, milestones, risks and stakeholders, for you to review first?'}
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
                          {linkedProjectIds.length > 0 ? 'Scaffold now' : 'Create project'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowScaffoldPrompt(false)}
                          className="h-7 text-xs"
                        >
                          Dismiss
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
                        setSelectedDocuments((prev) =>
                          prev.some((d) => d.id === doc.id)
                            ? prev.filter((d) => d.id !== doc.id)
                            : [...prev, doc]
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
                        setSelectedDocuments(allSelected ? [] : [...kbDocuments]);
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
                    <h3 className="font-bold text-sm">No Notebook Selected</h3>
                    <p className="text-xs text-muted-foreground">
                      Select a notebook from your library above to view sources.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => setShowCreateDialog(true)}
                    className="gap-2"
                    aria-label="Create new notebook"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    New Notebook
                  </Button>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Center: Notebook Guide / Studio / Results */}
        <main className="flex-1 flex flex-col min-w-0 bg-background overflow-hidden relative border-r">
          {selectedKb ? (
            <div className="flex-1 flex flex-col min-h-0">
              {/* Results tab: full-height panel with own scroll — breaks out of padded flow */}
              {activeTab === 'results' ? (
                <div className="flex-1 flex flex-col min-h-0 animate-in fade-in slide-in-from-bottom-4 duration-300">
                  {/* Compact title bar */}
                  <div className="px-6 pt-4 pb-3 border-b bg-muted/20 shrink-0">
                    <div className="flex items-center gap-2 text-primary">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span className="text-[10px] font-bold uppercase tracking-[0.2em]">
                        Results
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
                            title="Rename notebook"
                            aria-label="Rename notebook"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </h2>
                    <p className="text-muted-foreground text-xs mt-0.5">
                      Formatted AI output — copy, save as note, or export.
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
                            {activeTab === 'guide' ? 'Notebook Guide' : 'AI Create'}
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
                                title="Rename notebook"
                                aria-label="Rename notebook"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            </>
                          )}
                        </h2>
                        <p className="text-muted-foreground text-sm max-w-2xl">
                          {activeTab === 'guide'
                            ? 'Explore summaries, key themes, and professional templates generated from your sources.'
                            : 'Transform your sources into mind maps, flowcharts, timelines, slide decks, and more — powered by AI.'}
                        </p>
                      </div>

                      <div className="w-full">
                        {activeTab === 'guide' ? (
                          <div className="space-y-12 animate-in fade-in slide-in-from-bottom-4 duration-500">
                            <section className="space-y-6">
                              <div className="flex items-center justify-between border-b pb-4">
                                <div className="flex items-center gap-2">
                                  <FileText className="h-5 w-5 text-primary" />
                                  <h3 className="text-xl font-bold">Professional Templates</h3>
                                </div>
                                <Badge variant="outline" className="text-[10px] uppercase">
                                  Ready to Generate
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
                                  <h3 className="text-2xl font-bold">Interact with your sources</h3>
                                  <p className="text-muted-foreground max-w-md mx-auto">
                                    Use the chat panel on the right to ask questions, summarize
                                    specific sections, or find information across all your
                                    documents.
                                  </p>
                                </div>
                                {!showChat && (
                                  <Button
                                    onClick={() => setShowChat(true)}
                                    size="lg"
                                    className="rounded-full px-8 gap-2"
                                  >
                                    Open Chat Panel
                                    <MessageSquare className="h-4 w-4" />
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
              <h2 className="text-3xl font-bold mb-4">Welcome to Gunnars NotebookLM</h2>
              <p className="text-muted-foreground max-w-md mb-10 text-lg">
                Your personal AI-powered research assistant. Create a notebook to start organizing
                your knowledge.
              </p>
              <Button
                size="lg"
                onClick={() => setShowCreateDialog(true)}
                className="gap-3 px-10 h-14 text-lg shadow-xl shadow-primary/20"
              >
                <Plus className="h-6 w-6" />
                Create New Notebook
              </Button>
            </div>
          )}
        </main>

        {/* Right Sidebar: Chat Panel */}
        {showChat && selectedKb && (
          <aside className="w-[450px] flex flex-col shrink-0 bg-card shadow-2xl animate-in slide-in-from-right duration-300">
            <div className="flex-1 flex flex-col min-h-0 border-l">
              <div className="p-4 border-b flex items-center justify-between bg-muted/10">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-primary" />
                  <span className="font-bold text-sm uppercase tracking-wider">Notebook Chat</span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setShowChat(false)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <div className="flex-1 overflow-hidden">
                <EnhancedChatPanel
                  knowledgeBaseId={selectedKb.id}
                  documents={kbDocuments}
                  selectedDocuments={selectedDocuments}
                  initialQuery={templateQuery}
                  autoSendQuery={autoSendQuery}
                  autoSendNonce={autoSendNonce}
                  projectId={linkedProjectIds[0]}
                  onScaffoldSessionCreated={(sessionId, _projId) => {
                    // Open scaffold review when AI creates a scaffold session from chat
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
              </div>
            </div>
          </aside>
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
            <DialogTitle className="text-lg">Create New Notebook</DialogTitle>
            <DialogDescription>
              Give your research project a name. You can upload documents once created.
            </DialogDescription>
          </DialogHeader>
          <div className="py-6 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="kb-name">Notebook Name</Label>
              <Input
                id="kb-name"
                placeholder="e.g., Project Green Energy, Market Research 2024..."
                value={newKbName}
                onChange={(e) => setNewKbName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateKb();
                }}
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="link-to-project">Link to Existing Project (optional)</Label>
              <Select value={linkToProjectId} onValueChange={setLinkToProjectId}>
                <SelectTrigger id="link-to-project">
                  <SelectValue placeholder="Select a project" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No Project Link</SelectItem>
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
              Cancel
            </Button>
            <Button onClick={handleCreateKb} disabled={!newKbName.trim()} className="px-8">
              Create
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
        confirmText="Delete"
        variant="destructive"
      />

      {/* Debug/QA Panel - toggleable */}
      <DebugPanel />

      {/* Scaffold Review Modal (comprehensive multi-doc) */}
      <ScaffoldReviewModal
        open={comprehensiveScaffoldOpen}
        onOpenChange={setComprehensiveScaffoldOpen}
        session={comprehensiveScaffoldSession}
        projectName={projects.find((p) => p.id === linkedProjectIds[0])?.name || 'Project'}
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
              Create project from documents
            </DialogTitle>
            <DialogDescription>
              Atlas reads the {kbDocuments.length} document
              {kbDocuments.length === 1 ? '' : 's'} in &ldquo;{selectedKb?.name}&rdquo; and extracts
              phases, tasks, milestones, risks and stakeholders for you to review before anything is
              created. This notebook is linked to the new project — nothing is copied.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-2 py-2">
            <Label htmlFor="new-project-from-docs">Project name</Label>
            <Input
              id="new-project-from-docs"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newProjectName.trim()) handleCreateProjectFromDocs();
              }}
              placeholder="e.g. Menningarhusid i Skagafirdi"
              autoFocus
            />
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setShowCreateProjectFromDocs(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreateProjectFromDocs} disabled={!newProjectName.trim()}>
              Create and extract
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
