# Gunnar's Notebook - Architecture Guide

## Table of Contents
1. [Notebook Sources: Chunking & RAG](#notebook-sources-chunking--rag)
2. [Catch-Up Page Processing](#catch-up-page-processing)
3. [Application Preprocessing vs AI Load](#application-preprocessing-vs-ai-load)

---

## Notebook Sources: Chunking & RAG

### Overview
Yes, you can dump a lot of files into Notebook Sources. The application handles everything automatically:

### Document Processing Pipeline

```
User Uploads File
       ↓
[1] Text Extraction (Rust backend)
    - PDF: Extracted via pdf-extract
    - Images: OCR via Vision model (qwen3-vl:4b)
    - Text files: Direct read
       ↓
[2] Document Chunking (Semantic)
    - Default chunk size: 1000 characters
    - Overlap: 200 characters (maintains context)
    - Min chunk: 200 characters
       ↓
[3] Embedding Generation
    - Model: nomic-embed-text (local, fast)
    - Each chunk → 768-dimensional vector
    - Stored in SQLite vector store
       ↓
[4] Reference Tree Building
    - Hierarchical structure (H1, H2, P, Lists)
    - Enables precise section retrieval
       ↓
[5] Hybrid Search Available
    - Semantic search (vector similarity)
    - Keyword search (BM25-style)
    - Combined ranking for best results
```

### What This Means
- **Upload freely**: Drop 50+ documents if needed
- **Automatic chunking**: Documents split intelligently by paragraphs/sections
- **Smart retrieval**: When you ask a question, the system finds the MOST RELEVANT chunks
- **Context efficient**: Only relevant chunks sent to AI, not entire documents
- **Fast search**: Embeddings enable millisecond semantic search

### RAG Configuration
```typescript
topK: 5,                    // Return top 5 most relevant chunks
minSimilarity: 0.5,         // Minimum relevance score
maxContextTokens: 800,      // Cap context to leave room for response
rerankResults: true,        // Hybrid vector + keyword ranking
```

### Storage
- **Documents**: Stored in SQLite with full text
- **Embeddings**: Stored as vectors in SQLite (via vectorStore.ts)
- **Ref Trees**: Stored as JSON for quick section access
- **All local**: Nothing leaves your machine

---

## Catch-Up Page Processing

### What Happens When You Upload to Catch-Up

The Catch-Up page is designed for rapid ingestion with intelligent processing:

```
File Drop/Attach in Catch-Up
       ↓
[1] Immediate Storage
    - File parsed and stored in dedicated "Catch-Up KB"
    - Same extraction as Notebook (PDF, OCR, text)
       ↓
[2] RAG Indexing (Background)
    - Chunks created and embedded
    - Available for semantic search immediately
       ↓
[3] AI Analysis (On Request)
    When you click "Process":
    - Content analyzed for tasks, events, notes
    - Structured data extracted via AI
    - Action items auto-created
```

### Key Differences from Notebook

| Feature | Notebook Sources | Catch-Up Page |
|---------|-----------------|---------------|
| **Purpose** | Deep analysis, Q&A | Quick ingestion, action extraction |
| **Organization** | By Knowledge Base | Auto-organized by project (optional) |
| **AI Access** | Interactive chat | One-shot processing |
| **Output** | Results panel, answers | Tasks, events, notes created |
| **Retention** | Permanent | Becomes notes/tasks, source optional |

### Smart Project Linking
When you select a project in Catch-Up:
- Extracted tasks → Linked to that project
- Events → Added to project calendar
- Notes → Tagged with project

When "Auto" is selected:
- AI analyzes content to guess the project
- Or creates items as "unlinked" for later organization

### Background Job System
For large files (>2000 chars), processing can be offloaded to background:
```typescript
BACKGROUND_THRESHOLD = 2000; // characters
```
- Small files: Stream results inline
- Large files: Background job, notification when done

---

## Application Preprocessing vs AI Load

### Philosophy: Work Hard in App, Keep AI Lean

You're right to ask about this. The architecture IS designed to minimize AI model load:

### What the App Handles (No AI)

| Task | How | Why |
|------|-----|-----|
| **Text Extraction** | Rust libraries (pdf-extract, native fs) | Fast, reliable, no tokens |
| **Document Chunking** | Semantic rules (paragraphs, headers) | Deterministic, instant |
| **Vector Embedding** | nomic-embed-text (local, fast) | Fixed cost, no API calls |
| **Hybrid Search** | Vector + BM25 in SQLite | Milliseconds, no AI |
| **Reference Trees** | Regex + parser-based | Structured data for precise retrieval |
| **Section Retrieval** | Tree traversal | Exact content, no guesswork |
| **Token Counting** | Character/4 estimate | Instant budgeting |
| **File Parsing** | Native OS dialogs | System-level, robust |

### What the AI Handles (Only When Needed)

| Task | Model | Why AI Needed |
|------|-------|---------------|
| **Intent Classification** | phi4-mini | Understanding user intent |
| **Document Synthesis** | qwen3:4b / qwen2.5:7b | Reasoning across chunks |
| **Creative Generation** | qwen2.5:7b-instruct | Writing, formatting |
| **Vision/OCR** | qwen3-vl:4b | Image understanding |
| **Complex Reasoning** | qwen2.5:7b-instruct | Multi-step analysis |

### The Tiered Model System

```
┌─────────────────────────────────────────────────────┐
│  ULTRA-FAST (0ms)                                   │
│  Pattern matching, cache hits, rule-based          │
│  Examples: Help keywords, command parsing          │
├─────────────────────────────────────────────────────┤
│  FAST (<1s)                                         │
│  phi4-mini - Router/Classifier                     │
│  Examples: Intent classification, routing          │
├─────────────────────────────────────────────────────┤
│  MEDIUM (2-3s warm)                                 │
│  qwen3:4b - Worker (default for most tasks)        │
│  Examples: Chat, summaries, simple analysis        │
├─────────────────────────────────────────────────────┤
│  HEAVY (5-8s warm)                                  │
│  qwen2.5:7b-instruct - Deep work                   │
│  Examples: Notebook, CatchUp, document analysis    │
├─────────────────────────────────────────────────────┤
│  VISION (on-demand)                                 │
│  qwen3-vl:4b - Photos, OCR, diagrams               │
│  Examples: Safety photo analysis, diagram parsing  │
└─────────────────────────────────────────────────────┘
```

### Memory Management for AI

The system actively manages AI load:

1. **Context Compression**: Old messages summarized by heavy model, only recent kept verbatim
2. **Idle Gate**: Background agents only run after 2 minutes of user inactivity
3. **Token Budgeting**: Strict limits per tier (800 ctx for worker, 8192 for heavy)
4. **Warmup Strategy**: Models pre-loaded based on predicted need
5. **Fallback Chain**: Local → Cloud (OpenRouter) with graceful degradation

### Example: Document Analysis Flow

```
User: "Summarize these 5 meeting PDFs"

App Layer (No AI):
  1. Extract text from all 5 PDFs (Rust)
  2. Chunk into ~100 chunks (semantic rules)
  3. Embed chunks (nomic-embed-text)
  4. Store in vector DB (SQLite)
  5. Search for relevant chunks (hybrid search)
     → Returns 5 most relevant chunks

AI Layer (Heavy model, minimal context):
  6. Send only 5 relevant chunks (~2000 tokens)
  7. qwen2.5:7b synthesizes summary
  8. show_result tool stores formatted output

Result: Full analysis with only ~20% of content touching the AI
```

### Why This Matters

- **Speed**: Most operations are instant (no AI latency)
- **Cost**: Local models = no API costs; Cloud only on fallback
- **Privacy**: Your data stays local; AI only sees what's necessary
- **Scale**: Can handle 1000s of documents; AI only touches relevant slices
- **Reliability**: App-layer preprocessing never times out

### CPU-First Design

With your 32GB RAM setup:
- **Embeddings**: Cached in SQLite, loaded on demand
- **Models**: 4B parameter default (qwen3:4b) = ~2.5GB RAM
- **Heavy model**: 7B (qwen2.5:7b) = ~4.5GB RAM, loaded only when needed
- **Context**: Compressed automatically to stay within CPU-friendly limits
- **Agents**: Throttled to never exceed idle CPU thresholds

---

## Summary

**Your Questions Answered:**

1. **Can you dump lots of files in Notebook?** YES. Automatic chunking, embedding, and RAG handles it.

2. **What happens in Catch-Up?** Quick ingestion → auto-organization → action extraction. Different from Notebook's deep analysis.

3. **Does the app work hard to spare the AI?** ABSOLUTELY. Text extraction, chunking, search, and retrieval are all app-layer. AI only sees carefully curated, relevant context.

The architecture is designed to make the AI's job as easy as possible by doing all the heavy lifting (parsing, chunking, indexing, searching) in the application layer first.
