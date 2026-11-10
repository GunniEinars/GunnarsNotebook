/**
 * The Notebook page's ONE ATLAS dock: the production (legacy) panel and the
 * unified ATLAS surface, plus the dock's own open/width presentation.
 *
 * Extracted from `Notebook.tsx` so the mounted transition between the two
 * surfaces is a real component transition that can be exercised by tests — the
 * DEV toggle and both panels are the production controls, not a test double.
 * This component owns NO conversation identity, dispatch or clear logic: the
 * page supplies the canonical knowledge base, project, one-shot request and its
 * shared dispatch tracker.
 *
 * Phase B: the dock is resizable (320–520 px), remembers its width through
 * `useAtlasDockStore`, and no longer forces the workspace to compete with a
 * fixed 450 px panel. The narrow screen rail is `NotebookAtlasRail` below; the
 * page mounts one or the other, so only ONE ATLAS is ever visible here.
 */

import { useCallback, useEffect, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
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
import type { NotebookSourceScope } from '../../lib/notebookSourceScope';
import {
  ATLAS_DOCK_MIN_WIDTH,
  ATLAS_DOCK_MAX_WIDTH,
  ATLAS_DOCK_RAIL_WIDTH,
  useAtlasDockStore,
} from '../../store/useAtlasDockStore';

export interface NotebookChatSurfaceProps {
  /** The open knowledge base (canonical `nb_<id>` conversation identity). */
  knowledgeBaseId: string;
  /** Human-readable notebook name, shown in the ATLAS context strip. */
  knowledgeBaseName?: string;
  /** The validated project the page hands both surfaces. */
  projectId?: string;
  /** Human-readable project name, shown in the ATLAS context strip. */
  projectName?: string;
  documents: KnowledgeBaseDocument[];
  selectedDocuments: KnowledgeBaseDocument[];
  /** What this Atlas turn may read: all project folders, this folder, or checked docs. */
  sourceScope: NotebookSourceScope;
  onSourceScopeChange: (scope: NotebookSourceScope) => void;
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
  /** A monotonic request to focus the unified composer ("Ask ATLAS"). */
  focusRequestNonce?: number;
  onClose: () => void;
}

export function NotebookChatSurface({
  knowledgeBaseId,
  knowledgeBaseName,
  projectId,
  projectName,
  documents,
  selectedDocuments,
  sourceScope,
  onSourceScopeChange,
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
  focusRequestNonce,
  onClose,
}: NotebookChatSurfaceProps) {
  const { t } = useTranslation(['notebook']);
  const width = useAtlasDockStore((state) => state.width);
  const setWidth = useAtlasDockStore((state) => state.setWidth);
  const [resizing, setResizing] = useState(false);

  const onResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const delta = event.key === 'ArrowLeft' ? 16 : -16;
      setWidth(width + delta);
    },
    [setWidth, width]
  );

  const beginResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = useAtlasDockStore.getState().width;
      const previousCursor = document.body.style.cursor;
      const previousSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      setResizing(true);

      const onMove = (moveEvent: PointerEvent) => {
        // The dock is on the RIGHT: dragging the handle left widens it.
        setWidth(startWidth + (startX - moveEvent.clientX));
      };
      const finish = () => {
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousSelect;
        setResizing(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [setWidth]
  );

  useEffect(() => () => {
    // A dock unmounted mid-drag must not leave the global cursor locked.
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  }, []);

  return (
    <aside
      className={`relative flex flex-col shrink-0 min-h-0 bg-card border-l shadow-2xl animate-in slide-in-from-right duration-300 ${
        resizing ? '' : 'transition-[width] duration-150'
      }`}
      style={{ width, minWidth: ATLAS_DOCK_MIN_WIDTH, maxWidth: ATLAS_DOCK_MAX_WIDTH }}
      data-testid="notebook-atlas-dock"
      data-dock-width={width}
      data-dock-resizing={resizing ? 'true' : 'false'}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('notebook:nbAtlasDockResize')}
        aria-valuemin={ATLAS_DOCK_MIN_WIDTH}
        aria-valuemax={ATLAS_DOCK_MAX_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={beginResize}
        onKeyDown={onResizeKeyDown}
        className="absolute -left-1 top-0 h-full w-2 cursor-col-resize z-20 outline-none focus-visible:bg-primary/20"
        data-testid="notebook-atlas-dock-resize"
      />
      <div className="flex-1 flex flex-col min-h-0">
        <div className="p-4 border-b flex items-center justify-between bg-muted/10">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquare className="h-4 w-4 text-primary shrink-0" />
            <span className="font-bold text-sm uppercase tracking-wider truncate">
              {t('notebook:nbAtlasDockTitle')}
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
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose} data-testid="notebook-atlas-close">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-hidden min-h-0">
          {showUnified ? (
            <ChatInterface
              surface={notebookSurface({
                knowledgeBaseId,
                knowledgeBaseName,
                projectId,
                projectName,
                documents,
                selectedDocuments,
                sourceScope,
                onSourceScopeChange,
                onDocumentsChange,
                openArtifactId,
                openArtifactTitle,
                focusRequestNonce,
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

export interface NotebookAtlasRailProps {
  onOpen: () => void;
}

/**
 * The collapsed dock. It keeps the ATLAS entry point visible without occupying
 * workspace, and is the only thing rendered when the dock is closed — never a
 * second, hidden chat panel.
 */
export function NotebookAtlasRail({ onOpen }: NotebookAtlasRailProps) {
  const { t } = useTranslation(['notebook']);
  return (
    <aside
      className="shrink-0 border-l bg-card flex flex-col items-center py-3 gap-3"
      style={{ width: ATLAS_DOCK_RAIL_WIDTH }}
      data-testid="notebook-atlas-rail"
    >
      <Button
        variant="ghost"
        size="icon"
        className="h-9 w-9"
        onClick={onOpen}
        title={t('notebook:nbAtlasOpenDock')}
        aria-label={t('notebook:nbAtlasOpenDock')}
        data-testid="notebook-atlas-open"
      >
        <MessageSquare className="h-4 w-4 text-primary" />
      </Button>
      <span
        className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground select-none"
        style={{ writingMode: 'vertical-rl' }}
      >
        {t('notebook:nbAtlasDockTitle')}
      </span>
    </aside>
  );
}
