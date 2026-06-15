/**
 * Reasoning Loop — Phase 3: Iterative Tool-Use
 *
 * Provides iterative reasoning with tool calling. The model can:
 * 1. Call a tool (e.g., list_projects)
 * 2. See the results
 * 3. Decide to call another tool based on those results (e.g., update_task)
 * 4. Repeat up to MAX_ITERATIONS
 *
 * The actual iteration loop is embedded in agentController.ts's processMessageStream.
 * This module provides the configuration, types, and helper utilities.
 */

export interface ReasoningContext {
  conversationId: string;
  projectId?: string;
  knowledgeBaseId?: string;
  signal?: AbortSignal;
}

export interface ReasoningOptions {
  maxIterations: number;
  stopOnUserResponse: boolean;
}

export interface ToolCallResult {
  name: string;
  arguments: Record<string, unknown>;
  result?: string;
  error?: string;
}

export interface ReasoningIteration {
  iteration: number;
  toolCalls: ToolCallResult[];
  modelResponse: string;
}

export interface ReasoningResult {
  content: string;
  iterations: ReasoningIteration[];
  totalIterations: number;
  hitMaxIterations: boolean;
}

/** Default configuration for the reasoning loop */
export const DEFAULT_REASONING_CONFIG = {
  maxIterations: 3,
  stopOnUserResponse: true,
  /** Only iterate when the initial tool call was a read (list/get), not a write (create/update) */
  onlyIterateAfterReads: true,
};

/**
 * Determine if a tool call is a "read" operation (safe for iteration follow-up)
 * vs a "write" operation (should not trigger a follow-up iteration).
 */
export function isReadOperation(toolName: string): boolean {
  return (
    toolName.startsWith('list_') ||
    toolName.startsWith('get_') ||
    toolName.startsWith('search_') ||
    toolName.startsWith('global_search') ||
    toolName === 'what_did_i_do' ||
    toolName === 'read_section' ||
    toolName === 'analyze_file'
  );
}

/**
 * Determine if a tool call is a "write" operation that modifies data.
 */
export function isWriteOperation(toolName: string): boolean {
  return (
    toolName.startsWith('create_') ||
    toolName.startsWith('update_') ||
    toolName.startsWith('delete_') ||
    toolName.startsWith('rename_') ||
    toolName.startsWith('link_') ||
    toolName.startsWith('unlink_')
  );
}

/**
 * Check if reasoning is supported (always true now)
 */
export function isReasoningSupported(): boolean {
  return true;
}

/**
 * Build a follow-up prompt for the reasoning loop iteration.
 * Takes the user's original message and the tool results so far,
 * and asks the model what to do next.
 */
export function buildFollowUpPrompt(
  originalMessage: string,
  toolResults: string[],
  iteration: number
): string {
  return `Based on the tool results below, do you need to take any further action? If so, call the appropriate tool. If the user's request has been fully addressed, respond with a brief summary.

Iteration: ${iteration}
User's original request: "${originalMessage}"

Tool results so far:
${toolResults.join('\n')}

What should I do next?`;
}

/**
 * Execute a reasoning loop with tool calling.
 * This is the standalone version for use outside of agentController.
 * The primary implementation is now embedded in agentController.ts processMessageStream.
 */
export async function executeWithReasoningLoop(
  _prompt: string,
  _context: ReasoningContext,
  _options: ReasoningOptions,
  _onProgress?: (
    iteration: number,
    toolCall: { name: string; arguments: Record<string, unknown> },
    status: string
  ) => void
): Promise<ReasoningResult> {
  // Delegate to agentController's built-in loop — this standalone version
  // is kept for API compatibility but the real implementation is in processMessageStream.
  return {
    content: 'Reasoning loop is now handled internally by the agent system.',
    iterations: [],
    totalIterations: 0,
    hitMaxIterations: false,
  };
}
