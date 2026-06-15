# Full Implementation Plan - Performance & Intelligence Optimizations

## Overview

This plan implements comprehensive optimizations for GunnarsNotebook focusing on:
1. **Model Memory Management** - Efficient model loading/unloading
2. **CPU Optimizations** - Better utilization of available resources
3. **RAG Integration** - Vector database for semantic search
4. **Context Compression** - Smart handling of long conversations

---

## Part 1: Model Memory Management

### Goals
- Reduce memory footprint by ~40%
- Enable on-demand model loading
- Provide user controls for quantization

### Implementation

#### 1.1 Model Manager (`src/renderer/lib/modelManager.ts`)

```typescript
interface ModelConfig {
  id: string;
  name: string;
  size: number; // in bytes
  quantization: 'q4_0' | 'q4_1' | 'q5_0' | 'q5_1' | 'q8_0' | 'f16' | 'f32';
  memoryUsage: number;
  lastUsed: number;
  loadPriority: 'low' | 'medium' | 'high';
}

interface MemoryStats {
  totalMemory: number;
  usedMemory: number;
  availableMemory: number;
  ollamaMemory: number;
}

class ModelManager {
  // Track loaded models and memory usage
  // Implement LRU eviction
  // Calculate optimal model sizes
  // Provide memory recommendations
}
```

#### 1.2 Model Settings UI

- Quantization selector per model
- Memory usage display
- Load/unload controls
- Auto-unload idle models toggle
- Memory limit slider

---

## Part 2: CPU Optimizations

### Goals
- Optimize CPU thread usage
- Enable batch processing
- Configure BLAS/AVX2 acceleration
- Memory-mapped file support

### Implementation

#### 2.1 CPU Optimizer (`src/renderer/lib/cpuOptimizer.ts`)

```typescript
interface CPUConfig {
  numThreads: number;
  useBlas: boolean;
  useAvx2: boolean;
  batchSize: number;
  memoryMap: boolean;
}

class CPUOptimizer {
  // Detect CPU capabilities
  // Calculate optimal thread count
  // Configure Ollama environment variables
  // Monitor CPU usage
}
```

#### 2.2 Request Batcher (`src/renderer/lib/requestBatcher.ts`)

```typescript
interface BatchRequest {
  id: string;
  prompt: string;
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

class RequestBatcher {
  // Queue requests
  // Batch similar requests
  // Process in optimal chunks
  // Return individual results
}
```

---

## Part 3: RAG Integration

### Goals
- Local vector database (HNSWLib)
- Document chunking and indexing
- Semantic search
- Context retrieval

### Implementation

#### 3.1 Vector Store (`src/renderer/lib/vectorStore.ts`)

```typescript
interface DocumentChunk {
  id: string;
  content: string;
  embedding: number[];
  metadata: {
    source: string;
    page?: number;
    chunkIndex: number;
  };
}

class VectorStore {
  // Store embeddings with HNSWLib
  // CRUD operations
  // Similarity search
  // Persistence
}
```

#### 3.2 Document Indexer (`src/renderer/lib/documentIndexer.ts`)

```typescript
interface IndexingConfig {
  chunkSize: number;
  chunkOverlap: number;
  embeddingModel: string;
}

class DocumentIndexer {
  // Extract text from documents
  // Chunk with overlap
  // Generate embeddings
  // Store in vector database
}
```

#### 3.3 RAG Service (`src/renderer/lib/ragService.ts`)

```typescript
class RAGService {
  // Query embedding generation
  // Vector similarity search
  // Context building
  // Result ranking
}
```

---

## Part 4: Context Compression

### Goals
- Handle long conversations efficiently
- Multiple compression strategies
- Smart token management

### Implementation

#### 4.1 Token Manager (`src/renderer/lib/tokenManager.ts`)

```typescript
interface TokenStats {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

class TokenManager {
  // Count tokens accurately
  // Estimate costs
  // Track usage per model
}
```

#### 4.2 Context Compressor (`src/renderer/lib/contextCompressor.ts`)

```typescript
type CompressionStrategy = 'sliding' | 'summarize' | 'hybrid';

interface CompressionConfig {
  maxTokens: number;
  strategy: CompressionStrategy;
  preserveSystem: boolean;
  slidingWindowSize: number;
}

class ContextCompressor {
  // Sliding window compression
  // LLM-based summarization
  // Hybrid approach
  // Priority-based message retention
}
```

---

## File Structure

```
src/renderer/lib/
├── models.ts                    # Existing - Model configs
├── modelManager.ts              # NEW - Memory management
├── cpuOptimizer.ts              # NEW - CPU optimizations
├── requestBatcher.ts            # NEW - Request batching
├── vectorStore.ts               # NEW - Vector database
├── documentIndexer.ts           # NEW - Document processing
├── ragService.ts                # NEW - RAG orchestration
├── tokenManager.ts              # NEW - Token counting
├── contextCompressor.ts         # NEW - Context compression
├── ollamaService.ts             # Existing - Will be updated
├── agentController.ts            # Existing - Will be updated
└── conversationMemory.ts        # Existing - Will be updated

src/renderer/components/
├── ai/
│   ├── AIDebugPanel.tsx         # Existing
│   ├── ModelManagerPanel.tsx    # NEW - Model settings UI
│   ├── KnowledgeBase.tsx        # NEW - RAG document management
│   └── CompressionSettings.tsx # NEW - Compression settings
└── settings/
    └── PerformanceSettings.tsx # NEW - CPU/memory settings
```

---

## Integration Points

### 1. Agent Controller Update

```typescript
// In agentController.ts
import { modelManager } from './modelManager';
import { ragService } from './ragService';
import { contextCompressor } from './contextCompressor';

async function processUserInput(input: string, context: Context) {
  // 1. Check if RAG query
  const isRAGQuery = await ragService.detectRAGQuery(input);
  
  // 2. Get conversation context
  let contextText = conversationMemory.getContext();
  
  // 3. Compress context if needed
  if (needsCompression(contextText)) {
    contextText = contextCompressor.compress(contextText);
  }
  
  // 4. Add RAG context if needed
  if (isRAGQuery) {
    const relevantDocs = await ragService.search(input, topK: 5);
    contextText = buildRAGContext(contextText, relevantDocs);
  }
  
  // 5. Ensure model is loaded
  await modelManager.ensureModelLoaded(selectedModel);
  
  // 6. Process with Ollama
  return await ollamaService.chat(contextText);
}
```

### 2. Ollama Service Update

```typescript
// In ollamaService.ts
import { cpuOptimizer } from './cpuOptimizer';
import { requestBatcher } from './requestBatcher';

// Apply CPU optimizations
const cpuConfig = cpuOptimizer.getOptimalConfig();
process.env.OMP_NUM_THREADS = String(cpuConfig.numThreads);
process.env.OMP_PROC_BIND = 'close';

// Use batcher for multiple requests
async function chatBatch(requests: string[]): Promise<string[]> {
  return await requestBatcher.processBatch(requests);
}
```

---

## Performance Targets

| Optimization | Current | Target | Improvement |
|--------------|---------|--------|-------------|
| Model Load Time | ~5s | ~2s | 60% faster |
| Memory Usage | ~16GB | ~10GB | 40% reduction |
| Inference Speed | 1x | 1.5x | 50% faster |
| Context Window | 8k tokens | 32k effective | 4x increase |
| RAG Search | N/A | <100ms | New capability |

---

## Questions/Decisions

1. **Vector DB Storage Location**: 
   - [ ] Application data directory
   - [ ] User specified directory
   - [ ] Temporary (not persistent)

2. **Default Memory Limit**: 
   - [ ] 8GB for models
   - [ ] 12GB for models
   - [ ] 16GB for models

3. **Auto-compression Threshold**:
   - [ ] 50% of context used
   - [ ] 75% of context used
   - [ ] 90% of context used

Let me know your preferences and I'll proceed with implementation!
