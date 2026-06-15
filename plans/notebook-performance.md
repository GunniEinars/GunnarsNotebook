# Notebook/Document Analysis Performance Optimization

## Problem Diagnosis

**Current Performance:** 10+ minutes for 3-document comparison summary

### Root Causes

1. **7B Model on CPU**
   - qwen2.5:7b requires ~8GB RAM just for inference
   - CPU-only inference: 1-2 tokens/second
   - Long documents = massive context window = slower

2. **Full Document Context**
   - Sending full documents to LLM instead of relevant chunks
   - No document embedding pre-computation
   - RAG processing at query time instead of upload time

3. **No Streaming**
   - User sees nothing until complete
   - No incremental feedback
   - Appears frozen

4. **Single-Threaded Processing**
   - Documents processed sequentially
   - No parallel chunk analysis

## Solutions

### 1. Streaming Response (Immediate Impact)

Add streaming to show partial results:

```typescript
async function* streamDocumentAnalysis(
  documents: KnowledgeBaseDocument[],
  query: string
): AsyncGenerator<string> {
  const relevantChunks = await getRelevantChunks(documents, query);
  
  const prompt = `Compare these hotel rooms across ${documents.length} hotels:
${relevantChunks.map((c, i) => `[${i+1}] ${c.content}`).join('\n\n')}

Question: ${query}`;

  const stream = await ollamaService.stream(prompt, 'qwen2.5:7b');
  
  for await (const chunk of stream) {
    yield chunk; // UI shows results as they arrive
  }
}
```

### 2. Pre-Compute Embeddings (Upload Time)

```typescript
// When document is uploaded:
async function processDocumentOnUpload(doc: KnowledgeBaseDocument) {
  // 1. Chunk the document
  const chunks = chunkDocument(doc.content);
  
  // 2. Generate embeddings for each chunk (fast!)
  const embeddings = await ollamaService.embedChunks(chunks);
  
  // 3. Store in vector DB (local SQLite or storage)
  await saveChunksWithEmbeddings(doc.id, chunks, embeddings);
  
  // Now queries are instant - just vector search!
}
```

### 3. Smaller Model for Document Analysis

```typescript
// Use smaller model for document comparison (faster, cheaper)
const DOCUMENT_MODEL = 'phi3.5:3b';  // ~3GB RAM, faster on CPU

async function analyzeDocuments(query: string) {
  const relevantChunks = await vectorSearch(query); // Fast!
  
  const prompt = `You are comparing hotel room features.
Context: ${relevantChunks.map(c => c.content).join('\n---\n')}
Question: ${query}

Respond in markdown with clear comparison table.`;

  return ollamaService.completion({
    model: DOCUMENT_MODEL,  // Much faster!
    prompt,
    temperature: 0.3,
    num_predict: 512  // Cap output length
  });
}
```

### 4. Cached Summaries

```typescript
// Cache common query results
const summaryCache = new Map<string, string>();

async function getDocumentSummary(docIds: string[], query: string): Promise<string> {
  const cacheKey = `${docIds.sort().join(',')}:${query}`;
  
  if (summaryCache.has(cacheKey)) {
    return summaryCache.get(cacheKey)!;
  }
  
  const result = await analyzeDocuments(query);
  summaryCache.set(cacheKey, result);
  
  return result;
}
```

### 5. Progressive Disclosure

Show what we know immediately:

```typescript
async function analyzeWithProgress(query: string) {
  // Step 1: Find relevant docs (instant)
  const relevant = await vectorSearch(query);
  yield { stage: 'found', count: relevant.length };
  
  // Step 2: Extract key points (fast)
  const keyPoints = await extractKeyPoints(relevant);
  yield { stage: 'extracted', points: keyPoints };
  
  // Step 3: Generate comparison (slow)
  const comparison = await generateComparison(keyPoints, query);
  yield { stage: 'complete', result: comparison };
}
```

### 6. Model Selection by Task

```typescript
const MODEL_BY_TASK = {
  // Fast, simple tasks
  classify: 'phi3.5:3b',
  summarize_short: 'phi3.5:3b',
  
  // Medium tasks
  extract_entities: 'llama3.2:3b',
  compare_simple: 'llama3.2:3b',
  
  // Complex tasks
  generate_report: 'qwen2.5:7b',
  detailed_analysis: 'qwen2.5:7b',
};

async function selectModelForTask(task: string, contextLength: number): Promise<string> {
  if (contextLength > 10000) return 'qwen2.5:7b';  // Need 7B for long context
  if (MODEL_BY_TASK[task]) return MODEL_BY_TASK[task];
  return 'llama3.2:3b';  // Default to fast model
}
```

### 7. Incremental Context Building

```typescript
// Don't send all docs at once - build context incrementally
async function incrementalAnalysis(query: string, docs: Doc[]) {
  const results = [];
  
  for (const doc of docs) {
    const chunks = await getRelevantChunks(doc, query);
    const analysis = await analyzeChunks(chunks, query);
    results.push({ doc: doc.name, analysis });
    
    // Yield after each doc for UI feedback
    yield { progress: results.length / docs.length, results };
  }
  
  // Final synthesis
  const final = await synthesize(results, query);
  yield { progress: 1, final };
}
```

### 8. Hardware-Aware Configuration

```typescript
interface HardwareConfig {
  availableRAM: number;  // Check at startup
  cpuCores: number;
  hasGPU: boolean;
}

function selectOptimalConfig(hw: HardwareConfig): ModelConfig {
  if (hw.availableRAM < 8) {
    return { model: 'phi3.5:3b', context: 4096, parallel: 1 };
  }
  if (hw.availableRAM < 16) {
    return { model: 'llama3.2:3b', context: 8192, parallel: 2 };
  }
  return { model: 'qwen2.5:7b', context: 16384, parallel: 4 };
}
```

## Quick Wins (Implement Today)

1. **Add streaming** - Shows progress, feels faster
2. **Use phi3.5:3b for document analysis** - 2-3x faster than 7B
3. **Cache embeddings at upload** - Query time: 100ms instead of 10s
4. **Parallel chunk processing** - Use all CPU cores
5. **Progress callbacks** - User knows something is happening

## Recommended Implementation Order

| Priority | Change | Impact | Effort |
|----------|--------|--------|--------|
| 1 | Add streaming to UI | High | Medium |
| 2 | Use phi3.5 for summaries | High | Low |
| 3 | Pre-compute embeddings | High | Medium |
| 4 | Add progress callbacks | Medium | Low |
| 5 | Model selection by task | Medium | Low |
| 6 | Parallel processing | Medium | Medium |

## Expected Results

| Optimization | Before | After |
|-------------|--------|-------|
| Document comparison (3 hotels) | 10 min | ~30s |
| Simple summary | ~2 min | ~10s |
| Entity extraction | ~1 min | ~5s |

The key insight: **Don't use 7B model when 3B model suffices for the task.**
