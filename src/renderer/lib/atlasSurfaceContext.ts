/**
 * The ONE surface-context adapter for the unified ATLAS conversation surface.
 *
 * The visible atlas surface is `ChatInterface`. It can be mounted as the global
 * panel (the default) or as the Notebook surface. This module describes what the
 * mounted surface is looking at, in the SAME identity vocabulary the controller,
 * the durable conversation row and the existing Notebook panel already use.
 *
 * It is deliberately NOT a conversation controller and NOT a persistence store:
 * there is no message state here and nothing is written. It only answers:
 *   - which surface is active (global or Notebook);
 *   - which canonical conversation id it continues;
 *   - which validated project / knowledge base it belongs to;
 *   - which source documents, open artifact and one-shot request it carries.
 *
 * `surfaceIdentity()` returns `conversationStorageId(conversationId, projectId)`
 * — the SAME key the durable row, `agentController.clearContext` and
 * `useNotebookChatStore` use. A second spelling of that rule is how global and
 * Notebook transcripts start appearing in each other's windows.
 */

import type { KnowledgeBaseDocument } from '@/shared/types';
import type { NotebookTurnOperation } from './notebookTurnOperation';
import type { NotebookSourceScope } from './notebookSourceScope';
import {
  conversationStorageId,
  MAIN_CHAT_CONVERSATION_ID,
} from './conversationIdentity';

export type AtlasSurfaceKind = 'global' | 'notebook';

/**
 * Exactly-once bookkeeping for a Notebook one-shot operation.
 *
 * A component-local ref is NOT enough: the Notebook page mounts either the
 * legacy panel or the unified surface, and switching between them unmounts one
 * and mounts the other. The tracker therefore belongs to the PAGE, and both
 * panels share this one object:
 *
 *   - `claim` reserves a nonce while a panel is preparing the turn;
 *   - `commit` records that the turn really reached the controller;
 *   - `release` gives the claim back when the panel refused before dispatch.
 *
 * A claimed nonce is temporarily unavailable (so two panels cannot both
 * prepare the same operation), but only a committed nonce is permanently
 * consumed. `isHandled` is the single question a panel asks before acting.
 */
export interface AtlasOneShotDispatch {
  isHandled: (nonce: number) => boolean;
  claim: (nonce: number) => boolean;
  release: (nonce: number) => void;
  commit: (nonce: number) => void;
}

/** Create the page-owned tracker. Plain closure state; no execution queue. */
export function createAtlasOneShotDispatch(): AtlasOneShotDispatch {
  let consumed = 0;
  let claimed: number | null = null;
  return {
    isHandled: (nonce) => nonce <= consumed || claimed !== null,
    claim: (nonce) => {
      if (nonce <= consumed || claimed !== null) return false;
      claimed = nonce;
      return true;
    },
    release: (nonce) => {
      if (claimed === nonce) claimed = null;
    },
    commit: (nonce) => {
      if (nonce > consumed) consumed = nonce;
      if (claimed === nonce) claimed = null;
    },
  };
}

export interface AtlasSurfaceOneShot {
  /** Text placed in the composer (template / Studio prompt) without sending. */
  initialQuery?: string;
  /** Text sent programmatically (Results-panel operations). */
  autoSendQuery?: string;
  /** Increment to re-trigger an identical auto-send. */
  autoSendNonce?: number;
  /** The typed, app-owned operation that authorises a programmatic send. */
  operation?: NotebookTurnOperation | null;
  /** The page-owned exactly-once tracker shared with the legacy panel. */
  dispatch?: AtlasOneShotDispatch;
}

export interface AtlasSurfaceContext {
  kind: AtlasSurfaceKind;
  /** Canonical conversation id: `default-main-chat` or `nb_<knowledgeBaseId>`. */
  conversationId: string;
  /** The project this surface is scoped to, when one is open and validated. */
  projectId?: string;
  /** The Notebook's knowledge base. Notebook surface only. */
  knowledgeBaseId?: string;
  /** Human-readable notebook name, shown as surface context. Never an identity. */
  knowledgeBaseName?: string;
  /** Human-readable project name, shown as surface context. Never an identity. */
  projectName?: string;
  /** Every document in the open knowledge base. Notebook surface only. */
  documents?: KnowledgeBaseDocument[];
  /** Documents the user explicitly selected for the next turn. */
  selectedDocuments?: KnowledgeBaseDocument[];
  /** The source scope the user selected (project / folder / checked docs). */
  sourceScope?: NotebookSourceScope;
  /** Called when the user changes the source scope. */
  onSourceScopeChange?: (scope: NotebookSourceScope) => void;
  /** Called when a document checkbox toggles. */
  onDocumentsChange?: (documents: KnowledgeBaseDocument[]) => void;
  /** The work product open in the workspace — CONTEXT, never authority. */
  openArtifactId?: string;
  openArtifactTitle?: string;
  /** Templates, Studio prompts and Results-panel operations. */
  oneShot?: AtlasSurfaceOneShot;
  /**
   * A monotonic request to focus the composer. The Notebook page increments it
   * for its "Ask ATLAS" action; it carries no authority and changes no identity.
   */
  focusRequestNonce?: number;
  /** A scaffold session created by a turn in THIS surface. */
  onScaffoldSessionCreated?: (sessionId: string, projectId: string) => void;
}

/** The global Atlas surface. No project, no notebook, no one-shot request. */
export const GLOBAL_ATLAS_SURFACE: AtlasSurfaceContext = {
  kind: 'global',
  conversationId: MAIN_CHAT_CONVERSATION_ID,
};

/** The canonical Notebook conversation id for a knowledge base. */
export function notebookConversationId(knowledgeBaseId?: string | null): string {
  return `nb_${knowledgeBaseId || 'default'}`;
}

/**
 * Build a Notebook surface from the Notebook page's own state. The project id is
 * the one the page already hands its existing panel; it is VALIDATED by the
 * controller before any history, consent or write uses it.
 */
export function notebookSurface(input: {
  knowledgeBaseId?: string;
  knowledgeBaseName?: string;
  projectId?: string;
  projectName?: string;
  documents?: KnowledgeBaseDocument[];
  selectedDocuments?: KnowledgeBaseDocument[];
  sourceScope?: NotebookSourceScope;
  onSourceScopeChange?: (scope: NotebookSourceScope) => void;
  onDocumentsChange?: (documents: KnowledgeBaseDocument[]) => void;
  openArtifactId?: string;
  openArtifactTitle?: string;
  oneShot?: AtlasSurfaceOneShot;
  focusRequestNonce?: number;
  onScaffoldSessionCreated?: (sessionId: string, projectId: string) => void;
}): AtlasSurfaceContext {
  return {
    kind: 'notebook',
    conversationId: notebookConversationId(input.knowledgeBaseId),
    knowledgeBaseId: input.knowledgeBaseId,
    knowledgeBaseName: input.knowledgeBaseName,
    projectId: input.projectId,
    projectName: input.projectName,
    documents: input.documents ?? [],
    selectedDocuments: input.selectedDocuments ?? [],
    sourceScope: input.sourceScope,
    onSourceScopeChange: input.onSourceScopeChange,
    onDocumentsChange: input.onDocumentsChange,
    openArtifactId: input.openArtifactId,
    openArtifactTitle: input.openArtifactTitle,
    oneShot: input.oneShot,
    focusRequestNonce: input.focusRequestNonce,
    onScaffoldSessionCreated: input.onScaffoldSessionCreated,
  };
}

/**
 * The canonical display/persistence identity of this surface. Global with no
 * project stays `default-main-chat`; Notebook stays `nb_<kb>` (plus `::project`
 * when project-scoped). This has no fallback: a surface must carry its id.
 */
export function surfaceIdentity(surface: AtlasSurfaceContext): string {
  return conversationStorageId(surface.conversationId, surface.projectId);
}

/** The identity key a mounted surface reloads history on. */
export function surfaceContextKey(surface: AtlasSurfaceContext): string {
  if (surface.kind === 'notebook') {
    return `notebook|${surface.knowledgeBaseId ?? ''}|${surface.projectId ?? ''}`;
  }
  return `global|${surface.projectId ?? ''}`;
}

/** True when this surface belongs to the Notebook, not the global panel. */
export function isNotebookSurface(surface: AtlasSurfaceContext): boolean {
  return surface.kind === 'notebook';
}
