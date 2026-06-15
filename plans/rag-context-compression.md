# RAG Integration & Context Compression Plan

## 1. RAG Integration (Vector Database for Semantic Search)

### Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                        RAG Pipeline                              │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  User Query                                                      │
│      ↓                                                           │
│  ┌─────────────────┐                                            │
│  │ Query Embedding  │ ←── nomic-embed-text                       │
│  │ (nomic-embed)   │                                            │
│  └────────┬────────┘                                            │
│           ↓                                                     │
│  ┌─────────────────┐                                            │
│  │ Vector Search   │ ←── ChromaDB / FAISS / HNSWLib            │
│  │ (Local DB)      │                                            │
│  └────────┬────────┘                                            │
│           ↓                                                     │
│  ┌─────────────────┐                                            │
│  │ Context Builder  │ ←── Retrieve top-k relevant documents      │
│  │                  │                                            │
│  └────────┬────────┘                                            │
│           ↓                                                     │
│  ┌─────────────────┐                                            │
│  │ Prompt Enhanced  │ ←── Append retrieved context to query      │
│  │ with RAG         │                                            │
│  └────────┬────────┘                                            │
│           ↓                                                     │
│  ┌─────────────────┐                                            │
│  │ LLM Response    │ ←── Generate response with document context │
│  │                  │                                            │
│  └─────────────────┘                                            │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### Implementation Components

#### A. Vector Database Selection

**Option 1: HNSWLib (Recommended)**
- Pure JavaScript/TypeScript implementation
- No external dependencies
- Fast and memory-efficient
- ~500KB bundle size

**Option 2: ChromaDB**
- More features (metadata filtering, persistence)
- Larger footprint
- Requires WASM build

**Recommendation**: Start with **HNSWLib** for simplicity and performance

#### B. Document Processing Pipeline

```typescript
// Document ingestion flow
1. Upload Document
    ↓
2. Extract Text (PDF/DOCX/TXT/Markdown)
    ↓
3. Chunk Documents (overlapping chunks)
    ↓
4. Generate Embeddings (nomic-embed-text)
    ↓
5. Store in Vector Database with metadata
    ↓
6. Index for search
```

#### C. Key Files to Create

| File | Purpose |
|------|---------|
| `src/renderer/lib/vectorStore.ts` | Vector database abstraction (HNSWLib) |
| `src/renderer/lib/documentIndexer.ts` | Document chunking and embedding |
| `src/renderer/lib/ragService.ts` | RAG query orchestration |
| `src/renderer/lib/contextBuilder.ts` | Build RAG context for prompts |
| `src/renderer/components/rag/KnowledgeBase.tsx` | UI for managing documents |
| `src/renderer/components/rag/SearchPanel.tsx` | Semantic search interface |

#### D. Configuration

```typescript
interface RAGConfig {
  chunkSize: number;          // 512-1024 tokens
  chunkOverlap: number;       // 50-100 tokens
  topKResults: number;        // 3-5 documents
  similarityThreshold: number; // 0.7 for filtering
  maxContextTokens: number;   // 4000 for context
}
```

---

## 2. Context Compression (Smart Summarization)

### Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                   Context Compression Pipeline                    │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  Full Conversation History                                       │
│  (potentially thousands of tokens)                               │
│      ↓                                                           │
│  ┌─────────────────┐                                            │
│  │ Token Counter    │ ←── Count tokens, check against limit      │
│  └────────┬────────┘                                            │
│           ↓                                                     │
│  ┌─────────────────┐                                            │
│  │ Compression     │ ←── Strategy selection                      │
│  │ Strategy        │                                            │
│  └────────┬────────┘                                            │
│           ↓                                                     │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │                                                         │    │
│  │  Strategies:                                            │    │
│  │                                                         │    │
│  │  1. Remove Oldest (FIFO) - Keep recent messages       │    │
│  │  2. Remove Middle (Sliding Window) - Keep first/last  │    │
│  │  3. Summarize Old (Summarization) - Compress history   │    │
│  │  4. Hybrid (Combined) - Use multiple strategies       │    │
│  │                                                         │    │
│  └─────────────────────────────────────────────────────────┘    │
│           ↓                                                     │
│  ┌─────────────────┐                                            │
│  │ Compressed      │ ←── Fits within context window            │
│  │ Context         │                                            │
│  └────────┬────────┘                                            │
│           ↓                                                     │
│  ┌─────────────────┐                                            │
│  │ LLM Query       │                                            │
│  └─────────────────┘                                            │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### Implementation Components

#### A. Token Management

```typescript
// Estimate tokens (approximate)
const TOKENS_PER_WORD = 0.75;
const TOKENS_PER_MESSAGE_OVERHEAD = 10;

function estimateTokens(text: string): number {
  const words = text.split(/\s+/).length;
  return Math.ceil(words * TOKENS_PER_WORD + TOKENS_PER_MESSAGE_OVERHEAD);
}
```

#### B. Compression Strategies

**Strategy 1: Sliding Window**
```typescript
function slidingWindow(messages: Message[], maxTokens: number): Message[] {
  // Keep system prompt + most recent messages
  // Example: System (1k) + Last 10 messages (3k) = 4k total
}
```

**Strategy 2: Progressive Summarization**
```typescript
async function progressiveSummarize(
  messages: Message[], 
  summaryModel: string
): Promise<string> {
  // Summarize older messages into a condensed form
  // Keep recent messages in full
}
```

**Strategy 3: Selective Retention**
```typescript
function selectiveRetention(
  messages: Message[],
  priorities: Map<Message, number>
): Message[] {
  // Keep high-priority messages (user preferences, important facts)
  // Remove low-priority messages (greetings, acknowledgments)
}
```

#### C. Key Files to Create

| File | Purpose |
|------|---------|
| `src/renderer/lib/tokenCounter.ts` | Token estimation and counting |
| `src/renderer/lib/compressionStrategies.ts` | Compression algorithms |
| `src/renderer/lib/summarizer.ts` | LLM-based summarization |
| `src/renderer/lib/compressedContext.ts` | Main compression orchestrator |
| `src/renderer/lib/contextWindowManager.ts` | Context window management |

---

## 3. Integration Points

### With Existing Architecture

```
User Input
    ↓
┌──────────────────────────────────────────────────────────────┐
│  1. Smart Router                                              │
│  - Check for RAG queries (documents, knowledge)               │
│  - Route to RAG service if semantic search detected          │
└──────────────────────────────────────────────────────────────┘
    ↓
┌──────────────────────────────────────────────────────────────┐
│  2. Conversation Memory (existing)                            │
│  - Get conversation history                                   │
│  - Apply context compression if needed                        │
└──────────────────────────────────────────────────────────────┘
    ↓
┌──────────────────────────────────────────────────────────────┐
│  3. RAG Service (NEW)                                        │
│  - Generate query embedding                                   │
│  - Search vector database                                     │
│  - Retrieve relevant documents                                │
│  - Build RAG context                                          │
└──────────────────────────────────────────────────────────────┘
    ↓
┌──────────────────────────────────────────────────────────────┐
│  4. Context Builder                                          │
│  - Combine compressed conversation + RAG context              │
│  - Fit within model context window                           │
└──────────────────────────────────────────────────────────────┘
    ↓
┌──────────────────────────────────────────────────────────────┐
│  5. Agent Controller                                         │
│  - Execute LLM query with enhanced context                   │
└──────────────────────────────────────────────────────────────┘
```

---

## 4. Implementation Tasks

### Task 1: Vector Database Setup
- [ ] Install HNSWLib or similar
- [ ] Create vectorStore.ts abstraction layer
- [ ] Implement CRUD operations for embeddings
- [ ] Add persistence layer

### Task 2: Document Indexing Pipeline
- [ ] Create document chunker with overlap
- [ ] Implement embedding generation
- [ ] Add metadata storage
- [ ] Create document management UI

### Task 3: RAG Service
- [ ] Implement query embedding
- [ ] Create similarity search
- [ ] Build context fusion logic
- [ ] Add result ranking

### Task 4: Context Compression
- [ ] Implement token counting
- [ ] Create compression strategies
- [ ] Add summarization fallback
- [ ] Integrate with conversation memory

### Task 5: UI Integration
- [ ] Knowledge Base management panel
- [ ] Semantic search interface
- [ ] Document upload dialog
- [ ] Search results display

---

## 5. Estimated Effort

| Task | Complexity | Files |
|------|------------|-------|
| Vector Database Setup | Medium | 2-3 |
| Document Indexing | Medium | 3-4 |
| RAG Service | High | 4-5 |
| Context Compression | Medium | 3-4 |
| UI Integration | Medium | 3-4 |
| **Total** | **~15-20 files** |

---

## 6. Questions for Clarification

1. **Vector Database**: Should we use HNSWLib (pure JS, simpler) or ChromaDB (more features)?

2. **Document Sources**: Which document types should we support initially?
   - [ ] Text files (.txt, .md)
   - [ ] PDF files (already have extraction)
   - - [ ] Word documents (.docx)
   - [ ] HTML/web content
   - [ ] Others?

3. **Context Compression**: Which strategy should be default?
   - [ ] Sliding Window (simpler, no extra LLM calls)
   - [ ] Summarization (better for long conversations)
   - [ ] Hybrid (both)

4. **Memory Constraints**: With 32GB RAM, how much should we allocate for the vector database?
   - [ ] ~1GB (small KB, fewer chunks)
   - [ ] ~2GB (medium KB, more chunks)
   - [ ] ~4GB (large KB, comprehensive search)

Let me know your preferences and I'll proceed with implementation!
