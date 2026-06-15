# Phase 1 Implementation Plan

## 1. Critical Path (Highest Impact First)

| Priority | Change | Impact | Effort | Risk |
|----------|--------|--------|--------|------|
| **1** | Replace fake summarization with real LLM | CRITICAL | Low | Low |
| **2** | Add provenance markers to RAG output | HIGH | Low | Low |
| **3** | Task-specific context shaping | HIGH | Medium | Medium |
| **4** | Structured state layer for catch-up | Medium | Medium | Medium |
| **5** | Semantic chunking (defer) | Medium | High | High |

---

## 2. Phase 1 Implementation

### 2.1 Replace Fake Summarization (PRIORITY 1)

**What:** Replace the naive "first 3 sentences" extraction with real LLM-generated summaries.

**Where:** `src/renderer/lib/documentProcessor.ts` lines 283-288

**Current code:**
```typescript
private static async generateSummary(content: string): Promise<string> {
  // Simple extraction of first few sentences as summary
  const sentences = content.split(/[.!?]+/).filter(s => s.trim().length > 0);
  const summarySentences = sentences.slice(0, 3).join('. ').trim();
  return summarySentences.length > 0 ? summarySentences + '.' : 'No summary available';
}
```

**What it replaces:** The fake summary function

**Why it matters:** 
- Current summaries are incoherent fragments
- Everything using summaries gets broken context
- Fixes core intelligence layer

**Validation:**
- Generate summaries for sample documents
- Verify coherence and completeness
- Check token count is reasonable

---

### 2.2 Add Provenance Markers (PRIORITY 2)

**What:** Add [Source: filename] markers to RAG-retrieved context

**Where:** `src/renderer/lib/ragService.ts` - buildContext() method

**Current:** Plain prose concatenation
```typescript
segment += contentPreview;
segment += '\n---\n';
```

**After:** Source-anchored
```typescript
const sourceLabel = `[Source: ${source}${title ? ' - ' + title : ''}]`;
segment = `${sourceLabel}\n${contentPreview}\n---\n`;
```

**What it replaces:** Source-blind prose

**Why it matters:**
- Model can cite sources
- Groundedness improves
- User can verify claims

**Validation:**
- Check RAG output has [Source:] markers
- Verify source names are correct

---

### 2.3 Task-Specific Context Shaping (PRIORITY 3)

**What:** Different context format for different task types

**Where:** `src/renderer/lib/agentController.ts` - where RAG is called

**Implementation:**
```typescript
// Detect task type from message
const taskType = detectTaskType(message); // 'fact_qa' | 'catchup' | 'synthesis' | 'action'

// Get policy for task
const contextPolicy = getContextPolicy(taskType, aiProvider);

// Build context based on task
const context = await buildTaskContext(taskType, contextPolicy, ragService);
```

**Context policies:**
- **fact_qa**: Evidence chunks + provenance
- **catchup**: State + Timeline + Changes
- **synthesis**: Cross-file + evidence
- **action**: Risks + Deadlines + Actions

**What it replaces:** Single generic context path

**Why it matters:**
- Right context for right task
- Better model performance
- Lower token waste

**Validation:**
- Test same query with different task types
- Verify context shape changes appropriately

---

## 3. What NOT to Build Yet

| Item | Reason to Defer |
|------|-----------------|
| Semantic chunking | High effort, risky, current chunks work for retrieval |
| Artifact store | Need Phase 1 stability first |
| Layered context architecture | More foundational fixes first |
| Timeline synthesis | Need provenance first |
| Contradiction detection | Need multiple sources first |
| Full context shaper framework | Start simple, iterate |

---

## 4. Success Criteria

### Quality Checks:

1. **Summary Quality**
   - [ ] Summaries are coherent paragraphs, not sentence fragments
   - [ ] Key points captured in 2-4 sentences
   - [ ] Within 500-char budget (LOCAL)

2. **Provenance**
   - [ ] RAG output has [Source:] markers
   - [ ] Source names are accurate
   - [ ] Model can cite sources in responses

3. **Task-Specific Context**
   - [ ] Fact queries get evidence chunks
   - [ ] Catch-up requests get state info
   - [ ] Different contexts are visibly different

### Model Performance Checks:

1. **Groundedness**
   - [ ] Responses cite document sources
   - [ ] Claims are verifiable

2. **Action Usefulness**
   - [ ] Catch-up mentions specific tasks/deadlines
   - [ ] Action suggestions are specific

3. **Token Efficiency**
   - [ ] Within policy limits
   - [ ] No redundant information

---

## 5. Implementation Order

1. **Week 1:** Replace fake summarization
2. **Week 2:** Add provenance markers  
3. **Week 3:** Task detection and context shaping
4. **Week 4:** Testing and refinement

Total expected changes: ~5 files, ~300 lines
