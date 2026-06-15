# Notebook Intelligence Architecture Audit

## Executive Verdict

**Is the current notebook intelligence pipeline actually helping the model as much as it should?**

**No.** The pipeline has fundamental architectural flaws that limit its effectiveness:

### What's Strong:
- Vector storage and hybrid retrieval infrastructure exists
- Policy-driven context budget is now in place
- Multiple retrieval paths (semantic + keyword + hybrid)
- Backend SQLite persistence for embeddings

### What's Fundamentally Weak:

1. **Summarization is FAKE** — Uses first 3 sentences extraction, NOT AI-generated
2. **No semantic chunking** — Pure token-based splitting destroys document structure  
3. **One generic context path** — Same approach for all tasks (Q&A, catch-up, synthesis)
4. **Prose-only output** — No structured state, no evidence vs synthesis distinction
5. **Truncation happens last** — Arbitrary cutting after all processing
6. **No provenance** — Source boundaries destroyed in merged context

### Biggest Hidden Architectural Mistake:

**Treating summarization as optional polish rather than core intelligence.** The system generates prose summaries but doesn't preserve:
- Source provenance
- Uncertainty markers  
- Contradictions
- Evidence strength
- Decision-critical details

---

## Current Pipeline Map

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        CURRENT PIPELINE (AS-IS)                            │
└─────────────────────────────────────────────────────────────────────────────┘

FILE UPLOAD
    │
    ▼
┌─────────────────┐
│ pdfExtractor    │ ──► Extracts text from PDFs, falls back to raw text
└─────────────────┘
    │
    ▼
┌─────────────────┐
│ documentIndexer │ ──► Token-based chunking (512 tokens, 50 overlap)
└─────────────────┘      NO SEMANTIC BOUNDARIES
    │                   NO SECTION AWARENESS
    ▼
┌─────────────────┐
│ vectorStore     │ ──► Embeddings stored in SQLite + in-memory cache
└─────────────────┘
    │
    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                         RETRIEVAL (RAG)                                  │
│  • Semantic search (embedding similarity)                                 │
│  • Keyword search (BM25)                                                │
│  • Hybrid ranking (0.7 semantic + 0.3 keyword)                          │
│  • maxResults: 1-2 (LOCAL), 2 (CLOUD)                                  │
│  • maxChars: 1500 (LOCAL), 15000 (CLOUD) ◄── NEW POLICY-DRIVEN        │
└─────────────────────────────────────────────────────────────────────────┘
    │
    ▼
┌─────────────────┐
│ documentProcessor│ ◄── PROBLEM: Naive "first 3 sentences" summarization
└─────────────────┘      NOT AI-DRIVEN
    │
    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                      CONTEXT ASSEMBLY                                   │
│  • RAG results concatenated as prose                                     │
│  • Policy maxContextChars applied (6000 LOCAL / 50000 CLOUD)           │
│  • History truncation (1 turn LOCAL / 10 turns CLOUD)                  │
│  • Summary budget applied (500 chars LOCAL / 2000 chars CLOUD)          │
└─────────────────────────────────────────────────────────────────────────┘
    │
    ▼
┌─────────────────┐
│   MODEL INPUT   │ ──► Single merged prose context
└─────────────────┘      NO LAYERS
      ❌                    NO EVIDENCE STRUCTURE
                             NO PROVENANCE

================================================================================
```

---

## Failure Analysis

### 1. FAKE SUMMARIZATION (Severity: CRITICAL)
**What:** `documentProcessor.ts` line 283-288 uses simple sentence extraction
```typescript
// Current: NOT AI-DRIVEN
const sentences = content.split(/[.!?]+/).filter(s => s.trim().length > 0);
const summarySentences = sentences.slice(0, 3).join('. ').trim();
```
**Why harmful:** Produces unreadable, context-free fragments  
**What breaks:** Any feature relying on "summaries" for context  
**Severity:** CRITICAL — undermines entire intelligence layer

### 2. MECHANICAL CHUNKING (Severity: HIGH)
**What:** Token-based splitting ignores document structure
```typescript
// Current: documentIndexer.ts line 257-296
private splitIntoChunks(content: string): string[] {
  const words = content.split(/\s+/);  // Simple whitespace split
  // ... token counting and overlap
}
```
**Why harmful:** Destroys semantic boundaries, section relationships  
**What breaks:** Reasoning about document structure, section-level context  
**Severity:** HIGH

### 3. GENERIC CONTEXT ASSEMBLY (Severity: HIGH)
**What:** Same pipeline for all task types
- Factual Q&A gets same context as catch-up
- Action requests get same context as analysis
- Light lookups get same treatment as deep synthesis

**Why harmful:** Wrong context shape for different needs  
**What breaks:** Efficiency, relevance, groundedness  
**Severity:** HIGH

### 4. PROSE-ONLY OUTPUT (Severity: HIGH)
**What:** All context delivered as continuous prose
```typescript
// Current: agentController.ts line 488-489
ragAppend = `\n\n## Relevant Documents\n${ragResult.context.contextText}`;
```

**Why harmful:** Model must parse unstructured text for structured information  
**What breaks:** Action extraction, state tracking, evidence anchoring  
**Severity:** HIGH

### 5. TRUNCATION HAPPENS LAST (Severity: MEDIUM)
**What:** Policy limits applied AFTER all processing
```typescript
// Current: agentController.ts line 537
if (totalChars > maxContextChars) {
  chatMessages[i].content = truncatedContent;
}
```

**Why harmful:** Arbitrary cutting may remove critical information  
**What breaks:** Completeness, actionability  
**Severity:** MEDIUM

### 6. NO PROVENANCE TRACKING (Severity: MEDIUM)
**What:** Source boundaries destroyed in merged context
**Why harmful:** Model can't distinguish evidence strength, contradictions  
**What breaks:** Groundedness, source attribution  
**Severity:** MEDIUM

### 7. NO UNCERTAINTY MARKERS (Severity: MEDIUM)
**What:** All information presented as equal confidence
**Why harmful:** Model can't weigh evidence  
**What breaks:** Reasoning quality  
**Severity:** MEDIUM

---

## Reasoning-Quality Assessment

### Prose vs Structure: ❌ PROSE-ONLY
Current context is pure prose. Model must extract:
- What are the tasks?
- What are the deadlines?
- What are the risks?
- What changed recently?
- What needs attention?

### Compression Quality: ❌ NAIVE
First-3-sentences extraction produces incoherent fragments, not summaries.

### Source Grounding: ❌ WEAK  
No citation markers, no evidence vs synthesis distinction.

### Chronology: ❌ LOST
No timestamp preservation in chunks or context.

### Contradiction Handling: ❌ NONE
Multiple sources merged without contradiction detection.

### Action Usefulness: ❌ POOR
Context optimized for "reading" not "acting."

### Signal per Token: ❌ LOW
Too much prose, not enough structured state.

---

## Architecture Redesign Plan

### Target Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                     TARGET PIPELINE (TO-BE)                                 │
└─────────────────────────────────────────────────────────────────────────────┘

FILE UPLOAD
    │
    ▼
┌─────────────────┐
│ Smart Extractor │ ◄── Preserve structure, tables, headings
└─────────────────┘
    │
    ▼
┌─────────────────────────────┐
│ Semantic Section Parser     │ ◄── NEW: Detect sections, hierarchy
└─────────────────────────────┘
    │
    ▼
┌─────────────────────────────┐
│ Structured Chunking         │ ◄── NEW: Semantic boundaries, metadata
│ • Section-aware chunks      │
│ • Preserve headings         │
│ • Metadata per chunk        │
└─────────────────────────────┘
    │
    ├──► VECTOR STORE (semantic retrieval)
    │
    └──► ARTIFACT LAYERS ◄── NEW: Multiple artifact types
         ├── Raw chunks (evidence)
         ├── Section summaries (synthesis)
         ├── File summaries (condensed)
         └── Cross-file synthesis (master)
    │
    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    TASK-SPECIFIC CONTEXT SHAPER                         │
│  ┌──────────────┬──────────────┬──────────────┬──────────────┐      │
│  │  Fact Q&A    │  Catch-up    │  Synthesis   │   Actions    │      │
│  ├──────────────┼──────────────┼──────────────┼──────────────┤      │
│  │ Evidence     │ State +      │ Cross-file   │ Risks +      │      │
│  │ chunks +     │ Timeline +   │ synthesis +  │ Deadlines +  │      │
│  │ provenance   │ Changes      │ evidence     │ Actions      │      │
│  └──────────────┴──────────────┴──────────────┴──────────────┘      │
└─────────────────────────────────────────────────────────────────────────┘
    │
    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    LAYERED MODEL CONTEXT                                │
│                                                                          │
│  ┌────────────────────────────────────────────────────────────────┐    │
│  │ LAYER 1: Structured State (deterministic)                     │    │
│  │   • Tasks: 3 | Overdue: 1 | Due this week: 5                   │    │
│  │   • Risks: schedule(2), budget(1), safety(0)                   │    │
│  │   • Recent changes: +3 tasks, -1 completed                     │    │
│  └────────────────────────────────────────────────────────────────┘    │
│  ┌────────────────────────────────────────────────────────────────┐    │
│  │ LAYER 2: Compressed Summaries (AI-generated)                   │    │
│  │   • Project brief: 200 chars                                   │    │
│  │   • Key decisions: 150 chars                                   │    │
│  │   • Open items: 100 chars                                      │    │
│  └────────────────────────────────────────────────────────────────┘    │
│  ┌────────────────────────────────────────────────────────────────┐    │
│  │ LAYER 3: Source-Grounded Evidence (retrieved)                  │    │
│  │   • [Source: Doc A, Page 3] The foundation work is complete   │    │
│  │   • [Source: Doc B, Section 2.1] Budget variance is 5%        │    │
│  └────────────────────────────────────────────────────────────────┘    │
│  ┌────────────────────────────────────────────────────────────────┐    │
│  │ LAYER 4: Explicit Anchors                                      │    │
│  │   • UNCERTAINTY: RFI #23 status unknown                        │    │
│  │   • CONTRADICTION: Doc A says X, Doc B says Y                  │    │
│  └────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────────┘
    │
    ▼
┌─────────────────┐
│   MODEL INPUT   │ ──► Layered, structured, grounded
└─────────────────┘      ACTION-READY

================================================================================
```

---

## Artifact Strategy

The system should maintain these artifact layers:

| Artifact | When Generated | Purpose | Retention |
|----------|---------------|---------|-----------|
| **Raw Text** | Ingestion | Original content | Permanent |
| **Section Tree** | Parsing | Document structure | Permanent |
| **Chunks** | Chunking | Retrieval units | Permanent |
| **Section Summaries** | Per-section | Local synthesis | Until file updated |
| **File Summary** | On upload | Global synthesis | Until file updated |
| **Cross-File Synthesis** | On query | Multi-doc context | Ephemeral |
| **Timeline Synthesis** | Daily | Chronology | Until stale |
| **Master Notebook Brief** | On catch-up | User context | Ephemeral |
| **Evidence Packs** | On query | Grounded answers | Ephemeral |

---

## Task-Specific Context Policies

### 1. Document Q&A (factual_lookup)
```typescript
{
  includeEvidence: true,
  evidenceFormat: 'source_anchored',  // [Source: X]
  maxEvidenceChars: 3000,
  includeProvenance: true,
  includeUncertainty: true,
  structuredState: 'minimal'  // Just the facts
}
```

### 2. Notebook Catch-up (notebook_catchup)
```typescript
{
  includeState: true,
  stateFormat: 'structured_list',  // Tasks | Risks | Changes
  maxStateChars: 1500,
  includeTimeline: true,
  timelineFormat: 'recent_first',
  includeSynthesis: true,
  synthesisFormat: 'bullet_points'
}
```

### 3. Cross-File Synthesis (deep_analysis)
```typescript
{
  includeSynthesis: true,
  synthesisFormat: 'narrative',
  maxSynthesisChars: 4000,
  includeEvidence: true,
  evidenceFormat: 'multi_source',
  includeContradictions: true,
  preserveDistinctions: true
}
```

### 4. Action Selection (action_oriented)
```typescript
{
  includeState: true,
  stateFormat: 'actionable',  // What needs done
  maxStateChars: 1000,
  includeRisks: true,
  includeDeadlines: true,
  includeOwners: true,
  prose: false
}
```

### 5. Light Lookup (quick_question)
```typescript
{
  includeEvidence: true,
  evidenceFormat: 'direct',
  maxEvidenceChars: 1000,
  prose: false
}
```

---

## Implementation Roadmap

### Phase 1: Foundation (Week 1-2)
**Objectives:**
- Replace naive summarization with real LLM summaries
- Add semantic section detection

**Code Areas:**
- `documentProcessor.ts` — Replace generateSummary()
- New: `sectionParser.ts`

**Validation:**
- Summaries are coherent paragraphs
- Sections correctly identified in test documents

### Phase 2: Structured Artifacts (Week 3-4)
**Objectives:**
- Create artifact layer system
- Add structured chunk metadata

**Code Areas:**
- New: `artifactStore.ts`
- `documentIndexer.ts` — Add semantic chunking
- `vectorStore.ts` — Store chunk metadata

**Validation:**
- Chunks have section references
- Artifacts retrievable by type

### Phase 3: Task-Specific Contexts (Week 5-6)
**Objectives:**
- Implement context shaper
- Add task-specific policies

**Code Areas:**
- New: `contextShaper.ts`
- `agentController.ts` — Use context shaper

**Validation:**
- Different tasks get different context shapes
- Model produces better answers for each task type

### Phase 4: Layered Output (Week 7-8)
**Objectives:**
- Implement layered model context
- Add provenance and uncertainty markers

**Code Areas:**
- `contextShaper.ts` — Layer generation
- `agentController.ts` — Layered assembly

**Validation:**
- Model input has clear layers
- Source attribution works

---

## Cleanup List

### Remove:
1. Naive sentence extraction in `documentProcessor.ts`
2. Unused `documentProcessor` in favor of `documentIndexer` (consolidate)
3. Hardcoded "first 3 sentences" logic
4. Unused `compressionStrategy` setting (replaced by policy)
5. Legacy context assembly in `agentController.ts`

### Refactor:
1. Merge `documentIndexer` and `documentProcessor` into unified pipeline
2. Replace prose-only RAG context with layered format
3. Add task-type detection before context assembly

---

## Verification Plan

### Quality Tests:
1. **Summary coherence**: Human review of generated summaries
2. **Chunk quality**: Check semantic boundaries respected
3. **Retrieval relevance**: Precision/recall on test queries

### Grounding Tests:
1. **Source attribution**: Model correctly cites sources
2. **Evidence preservation**: Key facts in retrieved chunks

### Context Shape Tests:
1. **Catch-up quality**: User can understand project state from context
2. **Actionability**: Model suggests appropriate actions
3. **Q&A accuracy**: Correct answers from documents

### Performance Tests:
1. **Latency**: <2s for retrieval, <5s for synthesis
2. **Token cost**: Within policy limits
3. **Memory**: <500MB for vector store

### Comparison Tests:
1. **Before/after**: Same queries with old vs new pipeline
2. **Task-specific**: Compare generic vs shaped contexts
