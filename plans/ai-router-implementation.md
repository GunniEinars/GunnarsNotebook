# AI Router Implementation — IMPLEMENTED

**Status:** ✅ IMPLEMENTED (2026-03)

---

## Problem (Historical)
AI models cannot distinguish between PROJECT, TASK, and NOTE entities. "Create a task for that project" → regex sees "project" → creates project instead of task.

---

## Solution Implemented

### 1. Controller-Level Tool Instructions

**File:** [`agentController.ts`](src/renderer/lib/agentController.ts)

Added `LOCAL_SYSTEM_PROMPT` with explicit tool-use instructions:
```typescript
const LOCAL_SYSTEM_PROMPT = `# Instructions for Local AI
You are an AI assistant that MUST use tools to fulfill user requests.

## TOOL REQUIREMENTS
- When user asks to CREATE, UPDATE, DELETE, LIST, or SEARCH → MUST use a tool
- NEVER answer directly when tools are available
- Extract entities from user message and call appropriate tool

## AVAILABLE TOOLS
- project_create, project_list, project_update, project_delete
- task_create, task_list, task_update, task_delete  
- note_create, note_list, note_update, note_delete
- knowledge_search, document_analyze

## RESPONSE FORMAT
Always call a tool. Never respond with free text.`;
```

### 2. Retrieval Intent Classification

**File:** [`agentController.ts`](src/renderer/lib/agentController.ts)

Added `classifyRetrievalIntent()` function that uses pattern matching:
```typescript
function classifyRetrievalIntent(input: string): 'tool' | 'retrieval' | 'unknown' {
  const lower = input.toLowerCase();
  const retrievalPatterns = [
    /^(what|how|why|when|where|who)/i,
    /^(show|tell|find|search|look)/i,
    /\b(list|get|view|display)\b/i,
  ];
  
  if (retrievalPatterns.some(p => p.test(lower))) {
    return 'tool';  // Use tools for retrieval
  }
  return 'unknown';
}
```

### 3. Safe Fallback for High-Confidence Retrieval

If local model responds with free text instead of tools for retrieval intents:
```typescript
if (isRetrievalIntent && !response.includes('tool_call')) {
  // Re-prompt with stronger tool instructions
  return retryWithForcedToolUse(userInput, context);
}
```

### 4. Graceful Degradation - Cloud Fallbacks REMOVED

**File:** [`gracefulDegradation.ts`](src/renderer/lib/gracefulDegradation.ts)

Removed qwen2.5:7b cloud fallback - Local mode now stays local:
```typescript
chat: {
  primary: { service: 'ollama', model: MODELS.chat },
  fallbacks: [
    { service: 'ollama', model: MODELS.router } // ✅ Local only
  ]
}
```

---

## Test Results

**File:** [`controller-harness.test.ts`](src/renderer/tests/controller-harness.test.ts)

All 7 test cases pass:
1. ✅ Create task via tool
2. ✅ List projects via tool  
3. ✅ Chat via model
4. ✅ Knowledge search via tool
5. ✅ Note create via tool
6. ✅ Retrieval intent detected
7. ✅ Fallback triggers correctly

---

## Files Modified

| File | Change |
|------|--------|
| `agentController.ts` | Added LOCAL_SYSTEM_PROMPT, classifyRetrievalIntent(), tool-use fallback |
| `gracefulDegradation.ts` | Removed cloud fallbacks for Local mode |
| `tokenManager.ts` | Removed legacy qwen2.5 model entries |
| `controller-harness.test.ts` | Created 7-case test harness |

---

## Current Behavior

| Input | Handler |
|-------|---------|
| "Create a task for Project X" | project_create tool |
| "List my tasks" | task_list tool |
| "What's on my calendar" | event_list tool |
| "Hello" | Model chat |
| "Find info about X" | knowledge_search tool |
