# Implementation Plan: Agent Actions, Tool Chains & Portfolio Intelligence

## Executive Summary

This document outlines the implementation plan for three major improvements to the GunnarsNotebook multi-agent architecture:

1. **Wire agent action buttons to real executors** - Connect InsightsPanel action buttons to actual ToolExecutor calls
2. **Multi-step tool chains in chat** - Implement reasoning-loop based tool execution (ReAct pattern)
3. **Cross-project portfolio intelligence** - Enable agents to analyze across multiple projects

---

## Current State Analysis

### What Already Works

| Component | Status |
|-----------|--------|
| `InsightsPanel.tsx` | Displays action buttons in insight cards (lines 145-153) |
| `handleAction()` callback | Defined at line 261-271 but **only logs to console** |
| `toolExecutor.ts` | Full CRUD operations: `create_task`, `create_project`, `create_note`, `create_event` |
| `AgentAction` interface | Defined in `agentPool.ts` (lines 99-106) with `label`, `action`, `data` |
| Sequential tool chains | `EnhancedChatPanel.tsx` loops through toolCalls (lines 258-321) |
| Event bus | All app events published via `eventBus.ts` |

### What's Missing

| Gap | Location | Impact |
|-----|----------|--------|
| No action router | `InsightsPanel.handleAction()` | Actions not executed |
| No action handler registry | Need centralized handler registration | Can't extend actions |
| Sequential only | `EnhancedChatPanel` doesn't re-prompt AI | No reasoning loop |
| Single-project context | `AgentContext.getAllProjects()` exists but underutilized | No portfolio view |

---

## Phase 1: Wire Agent Action Buttons to Real Executors

### Objective
When user clicks "Create Risk Task" in InsightsPanel, actually invoke `toolExecutor.execute()` with the appropriate ToolCall.

### Implementation Steps

#### 1.1 Create Action Handler Registry (`actionHandlerRegistry.ts`)

```typescript
// src/lib/actionHandlerRegistry.ts
export interface ActionHandler {
  action: string;
  handler: (data: Record<string, any>) => Promise<ToolCall | null>;
}

const handlers: Map<string, ActionHandler> = new Map();

export function registerActionHandler(handler: ActionHandler): void {
  handlers.set(handler.action, handler);
}

export async function handleAction(action: string, data: Record<string, any>): Promise<void> {
  const handler = handlers.get(action);
  if (!handler) {
    console.warn(`[ActionHandler] No handler for action: ${action}`);
    return;
  }
  
  const toolCall = await handler.handler(data);
  if (toolCall) {
    await toolExecutor.execute(toolCall);
  }
}
```

#### 1.2 Register Action Handlers

**`riskAgent` actions:**
- `create_risk_task` → Convert risk data to `create_task` ToolCall
- `view_note` → Navigate to note
- `view_rfi` → Navigate to RFI

**`visionAgent` actions:**
- `create_safety_issue` → Create task with safety priority
- `create_note` → Create note from OCR text
- `create_safety_report` → Create safety report document

**`documentAgent` actions:**
- `create_task` → Direct task creation

#### 1.3 Update InsightsPanel

Replace the TODO at line 261-271:

```typescript
const handleAction = useCallback(async (insight: Insight, action: AgentAction) => {
  console.log('[InsightsPanel] Action clicked:', action.action, action.data);
  
  // NEW: Execute the action via registry
  await handleAgentAction(action.action, action.data);
  
  handleMarkRead(insight.id);
}, [handleMarkRead]);
```

---

## Phase 2: Multi-Step Tool Chains with Reasoning Loop

### Objective
Instead of linear sequential execution, implement a reasoning loop where:
1. AI generates a tool call
2. Tool executes
3. Result is fed back to AI
4. AI decides: call another tool OR respond to user

This is the **ReAct pattern** (Reasoning + Acting).

### Current Limitation
`EnhancedChatPanel.tsx` executes all toolCalls in a simple for-loop (lines 265-321):

```typescript
for (let i = 0; i < finalResponse.toolCalls.length; i++) {
  const toolCall = finalResponse.toolCalls[i];
  const toolResult = await toolExecutor.execute(toolCall);
  // No re-prompting with results
}
```

### Implementation Steps

#### 2.1 Create Reasoning Loop Executor (`reasoningLoop.ts`)

```typescript
// src/lib/reasoningLoop.ts
export interface LoopConfig {
  maxIterations: number;      // Default: 5
  model: AgentModel;          // Use qwen3:4b for reasoning
  stopOnUserResponse: boolean; // Stop if AI says it's done
}

export async function executeWithReasoningLoop(
  initialPrompt: string,
  context: ChatContext,
  config: LoopConfig
): Promise<string> {
  let iteration = 0;
  let currentPrompt = initialPrompt;
  let toolHistory: Array<{call: ToolCall, result: string}> = [];
  
  while (iteration < config.maxIterations) {
    // 1. Get AI response (may include tool calls)
    const response = await agentController.processMessage(
      currentPrompt,
      context
    );
    
    // 2. If no tool calls, we're done
    if (!response.toolCalls || response.toolCalls.length === 0) {
      return response.content;
    }
    
    // 3. Execute each tool call and collect results
    const toolResults: string[] = [];
    for (const toolCall of response.toolCalls) {
      const result = await toolExecutor.execute(toolCall);
      toolResults.push(result.content);
      toolHistory.push({ call: toolCall, result: result.content });
    }
    
    // 4. Build context for next iteration
    const toolContext = toolHistory
      .map(h => `Tool: ${h.call.name}\nResult: ${h.result}`)
      .join('\n\n');
    
    currentPrompt = `Previous tools executed:\n${toolContext}\n\nShould I call more tools or respond to the user?`;
    iteration++;
  }
  
  return "I've completed multiple steps. Here's what I found...";
}
```

#### 2.2 Update EnhancedChatPanel

Add a toggle for "Reasoning Mode":

```typescript
const useReasoningLoop = useState(false);

// In sendMessage():
if (useReasoningLoop) {
  finalContent = await executeWithReasoningLoop(enhancedPrompt, context, {
    maxIterations: 5,
    model: 'qwen3:4b',
    stopOnUserResponse: true
  });
}
```

---

## Phase 3: Cross-Project Portfolio Intelligence

### Objective
Enable agents to analyze data across ALL projects, not just the current project.

### Current Limitation
- `AgentContext` has `getAllProjects()` but it's rarely used
- Agents only receive `event.projectId` 
- No portfolio-level insights

### Implementation Steps

#### 3.1 Extend AgentContext for Portfolio

```typescript
// In agentContext.ts, add:
export interface PortfolioContext extends AgentContext {
  // Existing methods...
  
  /** Get all projects in the portfolio */
  getAllProjects(): Promise<Project[]>;
  
  /** Get aggregated metrics across all projects */
  getPortfolioMetrics(): Promise<{
    totalTasks: number;
    overdueTasks: number;
    totalBudget: number;
    budgetUsed: number;
    upcomingDeadlines: Array<{projectId: string; taskTitle: string; dueDate: number}>;
  }>;
  
  /** Get cross-project risks */
  getCrossProjectRisks(): Promise<Risk[]>;
}
```

#### 3.2 Create Portfolio Agent

```typescript
// src/lib/agents/portfolioAgent.ts
export class PortfolioAgent extends BaseAgent {
  // Triggers on timer events
  // Analyzes:
  // - Resource allocation across projects
  // - Overdue items across portfolio
  // - Budget burn rate
  // - Upcoming milestones
  
  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    // Get all projects
    const projects = await context.getAllProjects();
    
    // Aggregate metrics
    const metrics = await context.getPortfolioMetrics();
    
    // Identify portfolio-level risks
    const risks = await context.getCrossProjectRisks();
    
    return {
      agentId: 'portfolio-agent',
      type: 'insight',
      title: 'Portfolio Health Check',
      message: `Portfolio overview: ${metrics.totalTasks} tasks, ${metrics.overdueTasks} overdue`,
      actions: [
        { label: 'View Dashboard', action: 'view_portfolio_dashboard', data: {} }
      ]
    };
  }
}
```

#### 3.3 Add Timer Trigger for Portfolio Analysis

In `eventBus.ts`, add:
- `timer:daily` - Daily portfolio health check

---

## Architecture Diagram

```mermaid
graph TB
    subgraph "Phase 1: Action Wiring"
        A[InsightsPanel Action Button] --> B[handleAction callback]
        B --> C[ActionHandlerRegistry]
        C --> D[Registered Handler]
        D --> E[toolExecutor.execute]
        E --> F[Tauri Backend]
    end
    
    subgraph "Phase 2: Reasoning Loop"
        G[User Query] --> H[agentController]
        H --> I{AI Response}
        I -->|No tools| J[Return to User]
        I -->|Has tools| K[Execute Tool]
        K --> L[Feed Result to AI]
        L --> I
    end
    
    subgraph "Phase 3: Portfolio Intelligence"
        M[Portfolio Agent] --> N[getAllProjects]
        N --> O[Aggregate Metrics]
        O --> P[Cross-Project Analysis]
        P --> Q[Portfolio Insights Panel]
    end
```

---

## File Changes Summary

| File | Changes |
|------|---------|
| `actionHandlerRegistry.ts` | **NEW** - Central action handler registry |
| `InsightsPanel.tsx` | Replace TODO with real action handling |
| `reasoningLoop.ts` | **NEW** - ReAct pattern executor |
| `EnhancedChatPanel.tsx` | Add reasoning loop toggle |
| `agentContext.ts` | Add portfolio context methods |
| `agents/portfolioAgent.ts` | **NEW** - Portfolio-level analysis |
| `eventBus.ts` | Add `timer:daily` event type |

---

## Risk Assessment

| Risk | Mitigation |
|------|------------|
| Infinite reasoning loops | Hard cap on iterations (default: 5) |
| Action handler not found | Graceful fallback with console warning |
| Portfolio query slow | Cache project list, lazy load details |
| Circular tool dependencies | Track created entities, prevent duplicates |

---

## Testing Strategy

1. **Unit Tests**: Action handlers convert data correctly to ToolCalls
2. **Integration Tests**: Click "Create Risk Task" → verify task created in DB
3. **E2E Tests**: Reasoning loop completes within 30s for 3-tool sequence

---

## Next Steps

1. **Approve this plan** → Move to implementation
2. **Start with Phase 1** - Quick win, wires existing buttons
3. **Add Phase 2** - Enhances chat capabilities significantly
4. **Add Phase 3** - Long-term value for portfolio management
