import { ToolCall } from '@/shared/types';

export type AgentRole = 'classifier' | 'assistant' | 'reasoner' | 'manager';

export interface AgentConfig {
  name: string;
  role: AgentRole;
  modelPath: string;
  baseUrl: string; // Port for llama-server
  threads: number;
  temperature: number;
  contextSize: number;
}

export interface AgentState {
  isReady: boolean;
  isProcessing: boolean;
  lastError?: string;
}

export interface AgentIntent {
  role: AgentRole;
  confidence: number;
  reasoning: string;
  isToolCall: boolean;
  suggestedTools?: string[];
}

export interface AgentResponse {
  content: string;
  toolCalls?: ToolCall[];
  agentName: string;
  sources?: string[];
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  metadata?: Record<string, any>;
}

/**
 * Typed message semantics (3.69.0).
 *
 * A correction shown to the user must not become the model's own prose on the
 * next turn — see `lib/atlasRuntime/historySemantics.ts`, which owns the replay
 * policy. Entries persisted before this field existed carry no `kind` and are
 * mapped by role.
 */
export type MessageKind =
  | 'user'
  | 'assistant'
  | 'verified_confirmation'
  | 'claim_correction'
  | 'warning'
  | 'refusal'
  | 'system_event';

export interface AgentContext {
  conversationId: string;
  /**
   * The EFFECTIVE project of the turn: what its tools, consent request and
   * message tags use. This is not necessarily the conversation's own project.
   */
  projectId?: string;
  /**
   * M2 (B2 closeout) - the conversation identity whose durable row this context
   * reads and writes. `undefined` means "same as `projectId`" (every existing
   * caller); `null` is an EXPLICIT portfolio conversation that may carry
   * project-tagged turns. A portfolio conversation must never be used as an
   * alias for a project conversation, and vice versa.
   */
  conversationProjectId?: string | null;
  /**
   * M1 (B2 closeout) - the clear generation this context was loaded under.
   * `saveContext` refuses to write when a clear has advanced the generation
   * since load, so a stopped in-flight turn cannot resurrect a cleared
   * transcript.
   */
  clearEpoch?: number;
  /**
   * B2 project identity â€” the project the LOADED history/summary belonged to
   * when it was read. Used to withhold a rolling summary written under another
   * project; the entries themselves carry their own `projectId`.
   */
  historyProjectId?: string;
  documentIds?: string[];
  /**
   * F4 — the STABLE user-visible conversation that receives the visible turn
   * when the MODEL conversation is ephemeral (a Notebook `doc_analysis_*`
   * turn). `undefined` means the model conversation IS the visible one.
   */
  visibleConversationId?: string;
  /** The visible conversation's project scope (`null` = explicit portfolio). */
  visibleConversationProjectId?: string | null;
  /**
   * The visible conversation's clear generation at the moment this context was
   * loaded. A Clear during the turn advances the durable epoch and makes the
   * visible persistence a REFUSAL, never a resurrection.
   */
  visibleConversationClearEpoch?: number;
  /** Document names the turn was actually built from (visible references). */
  visibleDocumentReferences?: string[];
  history: Array<{
    role: 'user' | 'assistant' | 'system';
    /**
     * STAGE 6 (B2) — the STABLE identity of this message, assigned once when it
     * is created and persisted with the message. It survives trim, compression
     * and reload, and is what a durable promotion names — never an array index.
     */
    messageId?: string;
    /**
     * B2 project identity — the project this message was produced under.
     * Absent on pre-B2 history. A project-scoped cloud payload replays only
     * entries tagged with the SAME project; an untagged legacy entry is not
     * assumed to belong to the project currently on screen.
     *
     * This is the EFFECTIVE project of the turn, NOT durable ownership: a
     * portfolio turn that names Project Alpha is tagged `<Alpha>` while being
     * owned by the portfolio conversation.
     */
    projectId?: string;
    /**
     * DURABLE CONVERSATION OWNERSHIP — the storage project of the conversation
     * row this message lives in (`null` = the portfolio conversation). Set once,
     * at the durable write boundary, by `agentController.saveContext`.
     *
     * It is deliberately a SECOND fact, separate from `projectId`. Treating the
     * effective tag as ownership is how a project conversation inherited the
     * portfolio transcript: the portfolio's own turns were tagged `Project:
     * Alpha`, so a project-scoped read that filtered on the tag admitted them
     * and then saved them into the project row.
     *
     * Absent on rows written before this field existed; those keep the
     * historical tagged-fallback rule so an older database still reads.
     */
    conversationProjectId?: string | null;
    content: string;
    /**
     * What this entry IS. Absent on pre-3.69 history, where the role decides.
     * `claim_correction` is user-visible and persisted but never replayed to a
     * later model turn.
     */
    kind?: MessageKind;
    agentName?: string;
    sources?: string[];
    metadata?: Record<string, any>;
    /**
     * Presentation-only: the read-only tool results this turn carried, so the
     * chat can render a long listing collapsed and still expand it to the full
     * text AFTER a reload. Never replayed to the model — every history build
     * maps `{ role, content }` only (see `historyForModel` callers) — and never
     * set for a write.
     */
    toolCalls?: Array<{ name: string; args: Record<string, any>; resultContent?: string }>;
    /**
     * Presentation-only document citations for a Notebook answer. Persisted so
     * a document-analysis turn reloads with the references it was built from.
     */
    documentReferences?: string[];
    /**
     * When the operator submitted this turn (epoch ms). Persisted with the row
     * so an incident report can be correlated with the message it describes.
     * Absent on legacy rows.
     */
    timestamp?: number;
    /**
     * PROVENANCE (2026-11-09) — who created this USER turn. Only an operator
     * submission may set `operator`; an app-owned typed operation sets
     * `app_operation`. A background/automated writer that stores a user-role
     * message without this field is therefore visible rather than implicit.
     * Absent on legacy rows.
     */
    origin?: 'operator' | 'app_operation' | 'unknown';
  }>;
  /**
   * STAGE 6 (B2) — the stable id of THIS turn's user message, set where that
   * message is created. A promotion that omits a message id defaults to it:
   * "remember this" means the message the user just sent, by its own identity,
   * never "the last array element".
   */
  activeUserMessageId?: string;
  /**
   * Rolling summary of earlier conversation turns that were compressed out of
   * the active history window. Injected as a system context note before the
   * recent turns so the model retains thread awareness without context overflow.
   */
  historySummary?: string;
}


