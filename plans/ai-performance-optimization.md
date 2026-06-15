# AI Performance Optimization — IMPLEMENTED

**Status:** ✅ IMPLEMENTED (2026-03)

---

## Current Implementation

### Single-Brain Architecture

All text reasoning uses ONE model: `qwen3:4b-instruct-2507-q4_K_M`

No model switching, no escalation, no heavy/foreground split.

### Local Mode Constraints

| Setting | Value |
|---------|-------|
| Max context chars | 3000 |
| Max history turns | 1 |
| Summary budget | 400 chars |
| RAG budget | 900 chars |
| Max response tokens | 1024 |

### Context Budgets (models.ts)

```typescript
BUDGETS: {
  systemPrompt: 500,        // ~500 tokens for assistant.md
  rollingSummary: 200,      // 150-250 tokens
  pinnedContext: 150,       // 100-200 tokens
  historyTurns: 4,          // 2-4 turns max
  historyMaxTokens: 1200,   // Hard cap
  ragChunks: 1000,          // 800-1200 tokens
  docNotes: 600,            // Cached doc analysis
}
```

---

## Tool Use Reliability Features

### 1. Controller-Level Instructions

Added to agentController.ts:
- `LOCAL_SYSTEM_PROMPT` with explicit tool requirements
- Model MUST use tools for CRUD operations
- Never answer directly when tools available

### 2. Retrieval Intent Classification

Pattern-based classification:
```typescript
const retrievalPatterns = [
  /^(what|how|why|when|where|who)/i,
  /^(show|tell|find|search|look)/i,
  /\b(list|get|view|display)\b/i,
];
```

### 3. Fallback for Free-Text Responses

If model doesn't use tools for retrieval intents:
- Re-prompt with stronger tool instructions
- Force tool_call format

---

## Performance Results

| Metric | Value |
|--------|-------|
| Main model prefill | ~80 tok/s (CPU) |
| Cold load | ~10s |
| Timeout (local) | 180s (3 min) |
| Context window | 8192 (fixed) |

---

## Test Coverage

Created `controller-harness.test.ts` with 7 test cases:
1. Create task via tool
2. List projects via tool
3. Chat via model
4. Knowledge search via tool
5. Note create via tool
6. Retrieval intent detection
7. Fallback behavior

All tests pass ✅
