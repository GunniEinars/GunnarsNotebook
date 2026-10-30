/**
 * The Notebook page's chat sidebar: the production (legacy) panel and the
 * development-only unified ATLAS comparison surface.
 *
 * Extracted from `Notebook.tsx` so the mounted transition between the two
 * surfaces is a real component transition that can be exercised by tests —
 * the DEV toggle and both panels are the production controls, not a test
 * double. This component owns NO conversation identity, dispatch or clear
 * logic: the page supplies the canonical knowledge base, project, one-shot
 * request and its shared dispatch tracker.
 */

import { MessageSquare, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { KnowledgeBaseDocument } from '@/shared/types';
import { Button } from '../ui/button';
import { ChatInterface } from '../ai/ChatInterface';
import { EnhancedChatPanel } from './EnhancedChatPanel';
import {
  notebookSurface,
  type AtlasOneShotDispatch,
} from '../../lib/atlasSurfaceContext';
import type { NotebookTurnOperation } from '../../lib/notebookTurnOperation';

export interface NotebookChatSurfaceProps {
  /** The open knowledge base (canonical `nb_<id>` conversation identity). */
  knowledgeBaseId: string;
  /** The validated project the page hands both surfaces. */
  projectId?: string;
  documents: KnowledgeBaseDocument[];
  selectedDocuments: KnowledgeBaseDocument[];
  onDocumentsChange: (documents: KnowledgeBaseDocument[]) => void;
  openArtifactId?: string;
  openArtifactTitle?: string;
  /** A template/Studio prompt placed in the composer without sending. */
  templateQuery: string;
  /** A typed Results-panel operation, sent exactly once per nonce. */
  autoSendQuery: string;
  autoSendNonce: number;
  autoSendOperation: NotebookTurnOperation | null;
  /**
   * The page-owned exactly-once tracker shared by BOTH panels, so switching
   * surfaces cannot dispatch the same operation twice.
   */
  oneShotDispatch: AtlasOneShotDispatch;
  onScaffoldSessionCreated: (sessionId: string, projectId: string) => void;
  /** DEV comparison control: false = production legacy panel. */
  showUnified: boolean;
  onShowUnifiedChange: (value: boolean) => void;
  onClose: () => void;
}

export function NotebookChatSurface({
  knowledgeBaseId,
  projectId,
  documents,
  selectedDocuments,
  onDocumentsChange,
  openArtifactId,
  openArtifactTitle,
  templateQuery,
  autoSendQuery,
  autoSendNonce,
  autoSendOperation,
  oneShotDispatch,
  onScaffoldSessionCreated,
  showUnified,
  onShowUnifiedChange,
  onClose,
}: NotebookChatSurfaceProps) {
  const { t } = useTranslation(['notebook']);

  return (
    <aside className="w-[450px] flex flex-col shrink-0 bg-card shadow-2xl animate-in slide-in-from-right duration-300">
      <div className="flex-1 flex flex-col min-h-0 border-l">
        <div className="p-4 border-b flex items-center justify-between bg-muted/10">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-primary" />
            <span className="font-bold text-sm uppercase tracking-wider">
              {t('notebook:nbNotebookChat')}
            </span>
            {import.meta.env.DEV && (
              <Button
                variant={showUnified ? 'default' : 'outline'}
                size="xs"
                className="h-6 px-2 text-[10px]"
                onClick={() => onShowUnifiedChange(!showUnified)}
                title="Development comparison: unified ATLAS surface"
              >
                Unified Atlas
              </Button>
            )}
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-hidden">
          {showUnified ? (
            <ChatInterface
              surface={notebookSurface({
                knowledgeBaseId,
                projectId,
                documents,
                selectedDocuments,
                onDocumentsChange,
                openArtifactId,
                openArtifactTitle,
                oneShot: {
                  initialQuery: templateQuery,
                  autoSendQuery,
                  autoSendNonce,
                  operation: autoSendOperation,
                  dispatch: oneShotDispatch,
                },
                onScaffoldSessionCreated,
              })}
            />
          ) : (
            <EnhancedChatPanel
              knowledgeBaseId={knowledgeBaseId}
              documents={documents}
              selectedDocuments={selectedDocuments}
              // 3.78.1 — the chat panel's own checkboxes were dead: the prop
              // that persists a toggle was never passed, so a checked box
              // reverted on the next render and a user could only select
              // documents from the Sources panel.
              onDocumentsChange={onDocumentsChange}
              initialQuery={templateQuery}
              autoSendQuery={autoSendQuery}
              autoSendNonce={autoSendNonce}
              autoSendOperation={autoSendOperation}
              oneShotDispatch={oneShotDispatch}
              // The project the user is looking at, not the folder's project
              // link: switching the Project Library selector must align Atlas
              // immediately, without opening a folder in the new project.
              projectId={projectId}
              surfaceArtifactId={openArtifactId}
              surfaceArtifactTitle={openArtifactTitle}
              onScaffoldSessionCreated={onScaffoldSessionCreated}
            />
          )}
        </div>
      </div>
    </aside>
  );
}
