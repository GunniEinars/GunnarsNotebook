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
  projectId?: string;
  documentIds?: string[];
  history: Array<{
    role: 'user' | 'assistant' | 'system';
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
  }>;
  /**
   * Rolling summary of earlier conversation turns that were compressed out of
   * the active history window. Injected as a system context note before the
   * recent turns so the model retains thread awareness without context overflow.
   */
  historySummary?: string;
}


