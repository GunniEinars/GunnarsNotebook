# Gunnar's Notebook - Architecture Guide

> **Partly historical.** The document-library sections (chunking, RAG, Catch-Up, app-layer
> preprocessing) remain accurate. **The model and routing sections are superseded** — the tiered
> model system described below (`phi4-mini` router, `qwen2.5:7b` heavy, `qwen3:4b` worker) and the
> idle-gated background agents **do not exist** in the shipped application, and the "Fallback Chain"
> is no longer "local → cloud".
>
> The final system is: **one Atlas identity**, **one local text model** (`qwen3.5:4b` on
> **llama.cpp**, not Ollama), **one cloud model** (`Gemini 3.1 Flash-Lite`, OpenRouter primary →
> Gemini Direct fallback), and **Local / Cloud / Hybrid** as the three modes — where Hybrid is a
> router, not a third personality.
>
> Authoritative sources: [`ATLAS_FOUNDATION_V1.md`](../ATLAS_FOUNDATION_V1.md) (baseline),
> [`CLAUDE.md`](../CLAUDE.md) §0 (invariants), [STACK in `AGENTS.md`](../AGENTS.md) (model/provider
> configuration), [LOCAL_MODE_GUIDE.md](LOCAL_MODE_GUIDE.md) (offline mode).
>
> **Current release:** Gunnars Notebook / Atlas v3.79.20 (Operator Reliability Hardening;
> certified runtime `71e1b77`, schema v41, tag `v3.79.20`) —
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) (how Atlas works now) and
> [`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md)
> (the frozen Stage-6 architecture v3.79.20 is built on).

## Table of Contents
1. [Notebook Sources: Chunking & RAG](#notebook-sources-chunking--rag)
2. [Catch-Up Page Processing](#catch-up-page-processing)
3. [Application Preprocessing vs AI Load](#application-preprocessing-vs-ai-load) *(model/routing
   parts superseded — see the banner above)*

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

**2026-11-06 update — every text format uses the SAME pipeline.** Markdown, TXT, DOCX, XLSX and
the other already-supported text formats are extracted at upload, stored as `document` assets
(schema v45), and chunked/embedded by `ingest_worker` into the same `chunks` /
`chunk_embeddings` / `chunk_questions` tables with the same local `nomic-embed-text` model. There
is no second parser and no second vector store. Routing is by ASSET TYPE, never by file name: a
Telegram DOCX is a `pdf` asset whose document body is a placeholder, so it stays on the real DOCX
extractor rather than indexing the placeholder. Deletion removes the deleted document's chunks and
vectors transactionally, and a late worker write cannot resurrect them.

**2026-11-07 update — one proposal pipeline, two intake shapes.** A task plan reaches the ONE
canonical proposal system either as a native `propose_canonical_records` tool call OR as ONE
`atlas-plan-json` fenced block that is the entire reply
(`src/renderer/lib/atlasRuntime/proposalIntake.ts`). Both produce the same arguments and enter the
same handler: the same proposal store, review card, single approval, batch apply, idempotency and
lifecycle/consent authority. The structured block is refused unless it is valid JSON, the expected
register, a known field set, real ISO dates and no placeholder/template or id fields; there is no
prose-scanning fallback. Reviewed `dependsOn` tokens are bound to proposal item ids ONCE against
the full plan (`taskBatch.bindProposalDependencies`), so a subset approval cannot re-aim a
dependency at a different task; `planProposalTaskApply` resolves it to a sibling, an already
created id, or blocks the dependent. The pipeline creates nothing before approval and never writes
directly from the structured response.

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

There is **no tiered model system**. There is one text model per mode, and the routing decision is
made in software before inference:

| Task | Model | Why AI Needed |
|------|-------|---------------|
| **Chat / tool use / summaries (local)** | `qwen3.5:4b` on **llama.cpp** | Language and judgement |
| **The same, on Cloud / Hybrid** | `Gemini 3.1 Flash-Lite` (OpenRouter → Gemini Direct) | Language and judgement, far faster |
| **Vision / OCR** | `qwen3-vl:4b` · `LightOnOCR-2:1b` on Ollama | Image understanding |
| **Embeddings** | `nomic-embed-text` on Ollama | Fixed cost, no API calls |

The tiered diagram that used to live here (`phi4-mini` router, `qwen3:4b` worker, `qwen2.5:7b`
heavy) described a system that no longer exists. The current decision is **which runtime**, not
which tier — and it is made in software, in this order:

```
1. DETERMINISTIC           (0 ms, no model)
     regex fast paths · identity/scope preflight · pricing · scheduling
     · cost arithmetic · the Skills marked `deterministic`

2. ROUTER                  (microseconds, pure)
     routeTurn — Local / Cloud / Hybrid, from the SHAPE of the work
     plus the measured local first-token latency

3. LOCAL                   qwen3.5:4b on llama.cpp
     interactive first token ~100-140 s on CPU
     Hybrid uses cloud for interactive turns until local is measured

4. CLOUD                   Gemini 3.1 Flash-Lite
     OpenRouter primary -> Gemini Direct fallback
```

The local limits are documented in [`ATLAS_FOUNDATION_V1.md`](../ATLAS_FOUNDATION_V1.md) §4 and the
Hybrid cold-start rule in §5.

### Memory Management for AI

The system actively manages AI load:

1. **Context Compression**: Old messages summarised, only recent kept verbatim
2. **Urgency-gated loop cadence**: The autonomous loop runs 3 h–35 min apart by urgency, with
   watcher intervals clamped so a quiet project is still looked at
3. **Token Budgeting**: One local char budget (`DEFAULT_LOCAL_CONTEXT_CHARS`) with a reserved
   directive; the slack above the reserve *is* the RAG/summary budget
4. **Warmup Strategy**: llama.cpp keeps the local model resident; Ollama keep-alive per role
5. **Fallback Chain**: `OpenRouter → Gemini Direct` (cloud backs up cloud); local is the last resort,
   and never silently substituted for an explicit cloud choice without saying so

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

AI Layer (one model, minimal context):
  6. Send only 5 relevant chunks (~2000 tokens)
  7. The configured text model (`qwen3.5:4b` locally, `Gemini 3.1 Flash-Lite` on Cloud/Hybrid)
     synthesises the summary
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
- **Text model**: one 4B (`qwen3.5:4b`) served by llama.cpp — there is no second, larger local model
- **Vision / OCR**: `qwen3-vl:4b` and `LightOnOCR-2:1b`, loaded on demand via Ollama
- **Context**: Budgeted in characters, with the assembled directive reserved before anything else
- **Threads**: `--threads` is tuned to ⅔ of physical cores, not `get_physical()`; re-measure with
  `llama-bench` before changing it

---

## Summary

**Your Questions Answered:**

1. **Can you dump lots of files in Notebook?** YES. Automatic chunking, embedding, and RAG handles it.

2. **What happens in Catch-Up?** Quick ingestion → auto-organization → action extraction. Different from Notebook's deep analysis.

3. **Does the app work hard to spare the AI?** ABSOLUTELY. Text extraction, chunking, search, and retrieval are all app-layer. AI only sees carefully curated, relevant context.

The architecture is designed to make the AI's job as easy as possible by doing all the heavy lifting (parsing, chunking, indexing, searching) in the application layer first.
