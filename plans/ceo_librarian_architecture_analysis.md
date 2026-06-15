# Architecture Analysis: CEO + Librarian + Field Workers

## Assessment: This is Excellent

This architecture aligns perfectly with the problem constraints and is production-ready. The key insight - **never run OCR/Vision in foreground chat** - is exactly correct.

## What Makes This Design Strong

### 1. Separation of Concerns
- CEO (30B): Reasoning, orchestration, chat - always hot
- Librarian (nomic): Retrieval - lightweight, always available  
- Field Workers (OCR/Vision): Data extraction - ephemeral, background only

### 2. The Upload-Time Pattern
Processing at upload means:
- Chat never waits for model loading
- 30B stays resident (no swap penalties)
- User experiences instant responses
- Background jobs can be retried on failure

### 3. Data Model Design
The SQLite schema is well-structured:
- `assets` → original files
- `asset_text` → extracted text with quality tracking
- `asset_vision` → structured vision output
- `chunks` + `embeddings` → RAG ready
- `ingest_jobs` → reliable background processing
- `doc_notes` → Notebook memory (crucial!)

## Improvements & Additions

### 1. Cloud Fallback Integration
The spec mentions cloud models but doesn't detail the fallback mechanism:

```typescript
// Proposed: Provider-aware OllamaService
interface ProcessingOptions {
  preferLocal: boolean;      // Try Ollama first
  fallbackToCloud: boolean;  // Use OpenRouter if local fails
  timeoutMs: number;
}

// For live photo analysis when Ollama is busy:
if (ollamaService.isQueueBusy || ollamaService.isWarmingUp) {
  // Route to OpenRouter vision model
  return openRouterService.analyzeImage(image, prompt);
}
```

### 2. Job Priority/Yielding Mechanism
The spec mentions "background job pauses/yields if chat is running" but needs detail:

```rust
// In Rust job worker
enum JobPriority {
    Foreground,  // Chat - interrupt anything
    Background,  // Upload processing - yield to foreground
}

// Job state machine
struct JobWorker {
    current_job: Option<Job>,
    foreground_active: Arc<AtomicBool>,
}

impl JobWorker {
    async fn run_job(&mut self, job: Job) {
        if job.priority == Background && self.foreground_active.load(Ordering::Relaxed) {
            // Park job, emit "paused" event
            self.park_job(job).await;
            return;
        }
        // Process job with periodic checks
    }
}
```

### 3. Vision Model: qwen3-vl vs qwen2-vl
The spec uses `qwen3-vl:4b-instruct` but we should verify:
- Does it exist in Ollama registry? (may need `qwen2-vl:7b` instead)
- Performance on CPU (4B should be manageable)
- Keep-alive strategy (60s is good)

### 4. OCR Model: LightOnOCR 1B
`maternion/LightOnOCR-2:1b` is excellent for CPU:
- Tiny model, fast loading
- Good accuracy for document OCR
- Can run while 30B stays resident (doesn't evict)

### 5. Error Handling & Retries
Missing from spec: job retry strategy

```typescript
interface IngestJob {
  retryCount: number;
  maxRetries: number;
  lastError?: string;
  backoffMs: number;  // Exponential backoff
}

// Retry logic
if (job.status === 'failed' && job.retryCount < job.maxRetries) {
  const delay = job.backoffMs * Math.pow(2, job.retryCount);
  scheduleRetry(job, delay);
}
```

### 6. Progress Tracking UX
The spec mentions progress (0-100) but should detail:

```typescript
// Granular progress for vision jobs
const VISION_STEPS = {
  LOAD_MODEL: 10,
  PROCESS_IMAGE: 50,
  EXTRACT_TEXT: 70,
  GENERATE_CAPTION: 85,
  CREATE_EMBEDDINGS: 95,
  COMPLETE: 100,
};

// Emit events for UI
emit('ingest:progress', { jobId, step, percent });
```

## Migration Path from Current State

### Current Implementation
- Unified 30B model (hot) ✓
- Document upload handling (basic)
- Chat with streaming (working)
- No background job system
- No upload-time processing

### Step-by-Step Migration

#### Phase 1: Database Schema (Week 1)
1. Create `assets`, `asset_text`, `asset_vision` tables
2. Create `ingest_jobs` table
3. Create `doc_notes` table (optional but valuable)
4. Migration: populate from existing documents

#### Phase 2: Job Infrastructure (Week 1-2)
1. Rust job worker with semaphore
2. Tauri event bridge for job progress
3. Job queue management (SQLite-based)
4. Priority/yielding mechanism

#### Phase 3: Upload Pipeline (Week 2-3)
1. PDF upload → native text extraction
2. OCR fallback for scanned PDFs
3. Image upload → vision processing
4. Chunk + embed pipeline
5. Doc notes generation (optional)

#### Phase 4: Chat Integration (Week 3-4)
1. Update chat to query pre-processed content
2. Remove document blobs from history
3. RAG retrieval from chunks table
4. Doc notes injection for context

#### Phase 5: Polish (Week 4)
1. Progress indicators in UI
2. Job status dashboard
3. Retry/failure handling
4. Cloud fallback for live photos
5. Observability logging

## Critical Implementation Details

### 1. Keep-Alive Management
```typescript
// CEO: Never unload
keep_alive: -1

// OCR: Short, non-blocking
keep_alive: 60  // 60 seconds after last request

// Vision: Short, non-blocking  
keep_alive: 60
```

### 2. RAM Budget (32GB System)
```
30B Q4_K_M:      ~18GB (resident)
OS + App:        ~4GB
Vision (when loaded): ~6GB
OCR (when loaded):    ~2GB
Total peak:      ~30GB (acceptable)
```

### 3. Chat Response Flow
```
User message
  ↓
DirectCRUD check (regex)
  ↓ (if not direct)
Build context:
  - assistant.md system
  - rolling summary (200t)
  - pinned context (150t)
  - retrieved chunks (≤1200t)
  ↓
CEO call (streaming)
  ↓
Parse action blocks
  ↓
Execute tools
  ↓
Stream response to user
```

### 4. Vision JSON Schema
The spec's vision output schema is excellent:
```json
{
  "caption": "string",
  "observations": ["string"],
  "safety_risks": [{"item": "string", "severity": "low|med|high"}],
  "visible_text": "string",
  "suggested_tasks": [{"title": "string", "priority": "string", "rationale": "string"}],
  "confidence": 0.0-1.0
}
```

## Cloud Fallback Strategy

### When to Use Cloud
1. Ollama not running (health check fails)
2. Model not available (missing from registry)
3. Queue busy (user doesn't want to wait)
4. Explicit user preference (Settings → "Prefer cloud")

### Implementation
```typescript
// In OllamaService
async function processWithFallback<T>(
  localFn: () => Promise<T>,
  cloudFn: () => Promise<T>,
  options: { timeoutMs: number; preferCloud: boolean }
): Promise<T> {
  if (options.preferCloud || !(await this.checkHealth())) {
    return cloudFn();
  }
  
  try {
    return await Promise.race([
      localFn(),
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Timeout')), options.timeoutMs)
      )
    ]);
  } catch (error) {
    console.log('Local failed, falling back to cloud');
    return cloudFn();
  }
}
```

## Validation Checklist

Before declaring "done":
- [ ] 30B loads once, stays hot forever
- [ ] Chat responds in <2s consistently
- [ ] Upload shows "Processing..." → "Searchable" badge
- [ ] Photo analysis job completes in background
- [ ] Job survives navigation/restart
- [ ] OCR/Vision never blocks chat
- [ ] Doc notes persist across turns
- [ ] Cloud fallback works when Ollama down
- [ ] Kanban stays consistent after tool calls
- [ ] Observability logs every request

## Final Verdict

This architecture is **production-ready** and solves the core problem elegantly. The upload-time preprocessing pattern is the correct approach for CPU-constrained environments.

**Minor adjustments needed:**
1. Detail cloud fallback integration
2. Specify job yield/pause mechanism
3. Add retry logic for failed jobs
4. Verify vision model availability

**Ready to implement.**
