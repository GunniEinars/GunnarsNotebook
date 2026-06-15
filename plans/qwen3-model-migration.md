# Qwen3 Model Migration — COMPLETED

**Created:** 2026-02-19
**Status:** ✅ IMPLEMENTED (2026-03-16)

---

## Current Model Stack (Production)

| Tier | Model | Use Case |
|------|-------|----------|
| **Main** | qwen3:4b-instruct-2507-q4_K_M | ALL text reasoning: chat, tool calls, CRUD, routing, summaries, catch-up, notebook Q&A, document analysis |
| **Vision** | qwen3-vl:4b-instruct | Image Q&A, diagram analysis, photo description |
| **OCR** | maternion/LightOnOCR-2:1b | Document text extraction (PDF pages, scanned docs) |
| **Embedding** | nomic-embed-text:latest | Semantic search / RAG |

## Architecture: Single-Brain Design

All text-reasoning aliases resolve to ONE model:
```typescript
// All of these are now the SAME model:
foreground: 'qwen3:4b-instruct-2507-q4_K_M'
chat: 'qwen3:4b-instruct-2507-q4_K_M'
tool: 'qwen3:4b-instruct-2507-q4_K_M'
router: 'qwen3:4b-instruct-2507-q4_K_M'
medium: 'qwen3:4b-instruct-2507-q4_K_M'
primary: 'qwen3:4b-instruct-2507-q4_K_M'
standard: 'qwen3:4b-instruct-2507-q4_K_M'
```

---

## Legacy qwen2.5 Models — REMOVED

### What Was Removed

| Model | Reason |
|-------|--------|
| qwen2.5:1.5b | Removed from all fallbacks |
| qwen2.5:7b-instruct | Removed from gracefulDegradation.ts |
| llava:latest | Replaced by qwen3-vl:4b |
| deepseek-ocr:latest | Replaced by maternion/LightOnOCR-2:1b |

### Fix Applied (2026-03-16)

**Problem:** qwen2.5:7b-instruct was appearing in logs even in Local mode via cloud fallback

**Solution:** Removed cloud fallbacks from gracefulDegradation.ts:
```typescript
// BEFORE (broken):
chat: {
  fallbacks: [
    { service: 'ollama', model: MODELS.router },
    { service: 'openrouter', model: 'qwen/qwen2.5-7b-instruct' } // ❌ Cloud fallback
  ]
}

// AFTER (fixed):
chat: {
  fallbacks: [
    { service: 'ollama', model: MODELS.router } // ✅ Local only
  ]
}
```

---

## Performance Characteristics

| Metric | Value |
|--------|-------|
| Main model prefill | ~80 tok/s (CPU) |
| Cold load time | ~10s |
| Vision model prefill | ~50 tok/s |
| OCR model prefill | ~200 tok/s (tiny 1B model) |
| Context window | 8192 tokens (fixed) |

---

## Execution Modes

### Local Mode
- Uses qwen3:4b only (no cloud)
- Aggressive context trimming (3000 chars max)
- Single history turn
- Conservative RAG (900 chars)

### Cloud Mode
- Uses Gemini 2.5 Flash Lite via OpenRouter
- Large context (50K chars)
- 10 history turns
- 15K RAG budget

### Hybrid Mode
- Routes based on task complexity
- Local for simple chat, cloud for heavy docs
- Balanced context (25K chars)

---

## Key Benefits

1. **Faster Text Processing**: qwen3:4b is ~2x faster than qwen2.5:7b on CPU
2. **Unified Vision Model**: qwen3-vl:4b handles both OCR and image analysis
3. **Better Quality**: Qwen3 architecture improvements over Qwen2.5
4. **Fewer Models**: 4 active models instead of 5
5. **No Vision Tax**: Text tasks use qwen3:4b (no vision encoder overhead)

---

## Implementation Phases

### Phase 1: Update models.ts

**File:** `src/renderer/lib/models.ts`

Changes:
- Add `qwen3:4b` as medium tier
- Add `qwen3-vl:4b` as vision model
- Update tier definitions
- Add helper functions for vision detection

```typescript
export const MODELS = {
  // Primary chat model (deep synthesis)
  primary: 'qwen2.5:7b-instruct' as const,
  chat: 'qwen2.5:7b-instruct' as const,
  
  // Fast router (unchanged)
  router: 'qwen2.5:1.5b' as const,
  tool: 'qwen2.5:1.5b' as const,
  
  // NEW: Medium tier for most agent work
  medium: 'qwen3:4b' as const,
  
  // NEW: Vision model (replaces llava + deepseek-ocr)
  vision: 'qwen3-vl:4b' as const,
  
  // OCR now uses vision model
  ocr: 'qwen3-vl:4b' as const,
  
  // Embedding (unchanged)
  embedding: 'nomic-embed-text' as const,
  
  tiers: {
    ultraFast: 'System' as const,
    fast: 'qwen2.5:1.5b' as const,
    medium: 'qwen3:4b' as const,        // NEW
    vision: 'qwen3-vl:4b' as const,     // NEW
    standard: 'qwen2.5:7b-instruct' as const,
    heavy: 'qwen2.5:7b-instruct' as const,
  },
};
```

---

### Phase 2: Update agentScheduler.ts MODEL_CONFIGS

**File:** `src/renderer/lib/agentScheduler.ts`

Changes:
- Update MODEL_CONFIGS to use new models
- Add vision tier
- Update latency estimates

```typescript
const MODEL_CONFIGS: Record<ModelTier, ModelConfig> = {
  fast: { model: 'qwen2.5:1.5b', maxTokens: 500, avgLatencyMs: 500 },
  medium: { model: 'qwen3:4b', maxTokens: 800, avgLatencyMs: 1200 },      // Changed
  vision: { model: 'qwen3-vl:4b', maxTokens: 1000, avgLatencyMs: 2000 },  // NEW
  smart: { model: 'qwen2.5:7b-instruct', maxTokens: 1200, avgLatencyMs: 4000 },
};
```

Update ModelTier type:
```typescript
export type ModelTier = 'fast' | 'medium' | 'vision' | 'smart';
```

---

### Phase 3: Update agentPool.ts AgentModel Type

**File:** `src/renderer/lib/agentPool.ts`

Changes:
- Update AgentModel type to include new models
- Remove old 3B model

```typescript
export type AgentModel = 'qwen2.5:1.5b' | 'qwen3:4b' | 'qwen3-vl:4b' | 'qwen2.5:7b-instruct';
```

---

### Phase 4: Update ollamaService.ts

**File:** `src/renderer/lib/ollamaService.ts`

Changes:
- Update model getters
- Add vision model support
- Update OCR to use vision model

```typescript
public get VISION_MODEL(): string { return MODELS.vision; }  // Now enabled!
public get OCR_MODEL(): string { return MODELS.vision; }     // Uses VL model
```

Add vision chat method:
```typescript
async visionChat(
  messages: OllamaChatMessage[],
  images: string[],  // Base64 encoded images
  options?: { model?: string; stream?: boolean }
): Promise<OllamaChatResponse> {
  // Implementation for vision model with images
}
```

---

### Phase 5: Create VisionAgent

**File:** `src/renderer/lib/agents/visionAgent.ts` (NEW)

A dedicated agent for image analysis using qwen3-vl:4b:

```typescript
/**
 * Vision Agent - Processes images using qwen3-vl:4b
 * 
 * Features:
 * - Photo analysis for construction sites
 * - OCR and text extraction
 * - Diagram understanding
 * - Safety issue detection from images
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext, Photo } from '../agentContext';
import { AppEvent } from '../eventBus';

const VISION_AGENT_CONFIG: AgentConfig = {
  id: 'vision-agent',
  name: 'Vision Agent',
  description: 'Analyzes images using qwen3-vl:4b for OCR and visual understanding',
  model: 'qwen3-vl:4b',
  triggers: ['photo:uploaded', 'document:scanned'],
  priority: 'medium',
  debounce: 500,
  maxConcurrent: 1,  // Vision is resource-intensive
  enabled: true,
};

export class VisionAgent extends BaseAgent {
  constructor() {
    super(VISION_AGENT_CONFIG);
  }

  async process(event: AppEvent, context: AgentContext): Promise<AgentResult | null> {
    switch (event.type) {
      case 'photo:uploaded':
        return this.analyzePhoto(event.data, context);
      case 'document:scanned':
        return this.extractText(event.data, context);
      default:
        return null;
    }
  }

  private async analyzePhoto(data: { photo?: Photo; projectId?: string }, context: AgentContext): Promise<AgentResult | null> {
    // Implementation using qwen3-vl:4b with image input
  }

  private async extractText(data: { image?: string; projectId?: string }, context: AgentContext): Promise<AgentResult | null> {
    // OCR implementation using qwen3-vl:4b
  }
}
```

---

### Phase 6: Update documentAgent.ts

**File:** `src/renderer/lib/agents/documentAgent.ts`

Changes:
- Update to use qwen3:4b for text analysis
- Delegate vision tasks to VisionAgent
- Update two-stage processing

```typescript
const DOCUMENT_AGENT_CONFIG: AgentConfig = {
  id: 'document-agent',
  name: 'Document Agent',
  description: 'Processes documents and notes (text-only, delegates vision to VisionAgent)',
  model: 'qwen3:4b',  // Changed from 1.5b
  triggers: ['note:created', 'note:updated'],
  priority: 'medium',
  debounce: 1000,
  maxConcurrent: 2,
  enabled: true,
};
```

---

### Phase 7: Update All Agents

Update each agent to use the appropriate model tier:

| Agent | Current Model | New Model | Reason |
|-------|---------------|-----------|--------|
| TaskAgent | qwen2.5:1.5b | qwen2.5:1.5b | Fast routing, no change |
| ScheduleAgent | qwen2.5:3b | qwen3:4b | Better analysis quality |
| RiskAgent | qwen2.5:7b-instruct | qwen3:4b | Faster, good enough |
| DocumentAgent | qwen2.5:1.5b | qwen3:4b | Better extraction |
| InsightAgent | qwen2.5:7b-instruct | qwen2.5:7b-instruct | Deep synthesis, no change |
| VisionAgent (NEW) | N/A | qwen3-vl:4b | Vision + OCR |

---

### Phase 8: Update APP_STATUS.md

Document the new model stack and architecture.

---

## Files to Modify

| File | Changes |
|------|---------|
| `src/renderer/lib/models.ts` | Add qwen3:4b, qwen3-vl:4b, update tiers |
| `src/renderer/lib/agentScheduler.ts` | Update MODEL_CONFIGS, add vision tier |
| `src/renderer/lib/agentPool.ts` | Update AgentModel type |
| `src/renderer/lib/ollamaService.ts` | Add vision chat, update OCR |
| `src/renderer/lib/agents/visionAgent.ts` | NEW - Vision agent |
| `src/renderer/lib/agents/documentAgent.ts` | Update model, remove vision |
| `src/renderer/lib/agents/scheduleAgent.ts` | Update to qwen3:4b |
| `src/renderer/lib/agents/riskAgent.ts` | Update to qwen3:4b |
| `src/renderer/lib/agents/taskAgent.ts` | Verify still uses 1.5b |
| `src/renderer/lib/agents/insightAgent.ts` | Verify still uses 7b |
| `src/renderer/lib/agents/initAgents.ts` | Register VisionAgent |
| `docs/APP_STATUS.md` | Document new model stack |

---

## Testing Checklist

After implementation:

1. [ ] Verify qwen3:4b is used for text agent work
2. [ ] Verify qwen3-vl:4b handles photo uploads
3. [ ] Verify OCR works with qwen3-vl:4b
4. [ ] Verify 7B is reserved for deep synthesis
5. [ ] Test scheduler routing with new tiers
6. [ ] Verify heat system works with new models
7. [ ] Check console logs for correct model usage
8. [ ] Test photo documentation feature
9. [ ] Test meeting note processing

---

## Rollback Plan

If issues arise:

1. Revert models.ts to previous version
2. Revert agentScheduler.ts MODEL_CONFIGS
3. Revert agentPool.ts AgentModel type
4. Remove VisionAgent from initAgents.ts

Previous model stack is still available in Ollama:
- qwen2.5:3b-instruct
- deepseek-ocr:latest
- llava:latest (if needed)

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         MODEL ROUTING FLOW                                   │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  Event ──► Router (1.5B) ──► Decision                                        │
│                               │                                              │
│                               ├── Has Image? ──Yes──► qwen3-vl:4b           │
│                               │                              │               │
│                               │                              ├── OCR         │
│                               │                              ├── Analysis    │
│                               │                              └── Tags        │
│                               │                                              │
│                               └── Text Only? ──Yes──► qwen3:4b              │
│                                                         │                    │
│                                                         ├── Extraction      │
│                                                         ├── Classification  │
│                                                         └── Analysis        │
│                                                                              │
│                               Needs Deep Synthesis? ──► qwen2.5:7b          │
│                                                         │                    │
│                                                         ├── Final Polish    │
│                                                         ├── Cross-Entity    │
│                                                         └── Complex Reason  │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## Summary

This migration consolidates 5 models into 4 while improving quality and speed:

- **qwen2.5:1.5b** - Router (unchanged)
- **qwen3:4b** - Most agent work (replaces 3B, handles 80% of tasks)
- **qwen3-vl:4b** - Vision + OCR (replaces llava + deepseek-ocr)
- **qwen2.5:7b-instruct** - Deep synthesis (unchanged, reserved for complex tasks)

The result is faster CPU inference, better quality, and unified vision handling.
