# LOCAL DOCUMENT ANALYSIS ARCHITECTURE
## Redesign for qwen3:4b-instruct-q4_K_M on CPU

---

## PART 1: ROOT-CAUSE ANALYSIS

### Current Failure Mode

The current local document-analysis path fails because it applies **cloud-style architecture** to a **4B CPU model**:

| Issue | Location | Impact |
|-------|----------|--------|
| **One-shot broad synthesis** | [`docNotesCache.ts:175-230`](src/renderer/lib/docNotesCache.ts) | Asks model to extract 6 categories (keyFacts, dates, decisions, obligations, actionItems, summary) in ONE pass from 6000 chars |
| **No chunk selection** | [`ragService.ts:256-330`](src/renderer/lib/ragService.ts) | Retrieves full context blobs without identifying relevant sections first |
| **Open-ended schema** | [`docNotesCache.ts:180-198`](src/renderer/lib/docNotesCache.ts) | JSON schema has no constraints on output size per field |
| **Task type blocking** | [`agentController.ts:143-161`](src/renderer/lib/agentController.ts) | Explicitly routes `synthesis` and `catchup` to cloud, abandoning local |
| **Large input passthrough** | [`meetingNoteProcessor.ts:63-90`](src/renderer/lib/meetingNoteProcessor.ts) | Runs 5 parallel extractions but each gets full document content |

### Why This Fails

A 4B q4 model on CPU:
- Has ~4GB VRAM equivalent in RAM for model weights
- Achieves ~30-80 tok/s prefill depending on thermal state
- Context window is 8192 tokens, but processing 2000+ token inputs causes 60-120s TTF
- Cannot hold enough attention across large documents to do cross-section synthesis
- JSON generation for 6 fields causes output truncation or hallucination

**The architecture mismatch**: Cloud models (7B+ GPU) can do one-shot synthesis because they have massive attention spans and fast prefill. The 4B CPU model cannot.

---

## PART 2: PROPOSED LOCAL DOCUMENT-ANALYSIS ARCHITECTURE

### Design Principles

1. **Staged extraction over one-shot synthesis**
2. **Constrained passes with tight input/output limits**
3. **Deterministic merge/reduction in code**
4. **Section-aware chunk selection before model invocation**
5. **Structured extraction tasks only - no freeform synthesis**

### Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    LOCAL DOCUMENT ANALYSIS PIPELINE                        │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────┐    ┌──────────────────┐    ┌────────────────────────┐   │
│  │   Input     │───▶│  Chunk Selector  │───▶│  Stage 1 Extractor    │   │
│  │ (doc text)  │    │  (deterministic) │    │  (key facts only)     │   │
│  └──────────────┘    └──────────────────┘    └────────────────────────┘   │
│                                                          │                  │
│                                                          ▼                  │
│  ┌──────────────┐    ┌──────────────────┐    ┌────────────────────────┐   │
│  │   Results    │◀───│  Code Merge      │◀───│  Stage 2 Extractor     │   │
│  │   Panel      │    │  (deterministic) │    │  (dates + decisions)  │   │
│  └──────────────┘    └──────────────────┘    └────────────────────────┘   │
│                                                          │                  │
│                                                          ▼                  │
│  ┌──────────────┐    ┌──────────────────┐    ┌────────────────────────┐   │
│  │  Compact     │◀───│  Code Merge      │◀───│  Stage 3 Extractor     │   │
│  │  Recap       │    │  (deterministic) │    │  (action items only)  │   │
│  └──────────────┘    └──────────────────┘    └────────────────────────┘   │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Stage 1: Deterministic Chunk Selection

**Before invoking the model**, identify likely relevant sections:

```typescript
// Pseudocode for chunk selection
function selectRelevantChunks(docContent: string, query: string): string[] {
  const sections = splitByHeadings(docContent);  // "##" or "###" or all-caps lines
  const queryTerms = extractKeywords(query);
  
  // Score each section by keyword overlap
  const scored = sections.map(section => ({
    section,
    score: countKeywordOverlap(section, queryTerms)
  }));
  
  // Return top 3 sections + 500 chars context around matches
  return scored
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(s => s.section);
}
```

**Why this helps the model**: Instead of giving it a 6000-char blob, give it only the 3 most relevant sections (~1500 chars total).

### Stage 2: Constrained Extraction Passes

Each pass has:
- **Max input**: 1500 chars (like LocalCatchUpHandler)
- **Max output**: 200 tokens
- **Single category**: Only extract ONE type of information
- **Structured output**: JSON with tight constraints

**Pass 1: Key Facts Only**
```
Input: [relevant sections - max 1500 chars]
Prompt: "Extract up to 5 key factual statements from this text. 
Output JSON: {"facts": ["fact 1", "fact 2", ...]}
Max 5 facts. Each fact max 20 words."
```

**Pass 2: Dates + Decisions**
```
Input: [relevant sections - max 1500 chars]
Prompt: "Extract dates and decisions from this text.
Output JSON: {"dates": ["YYYY-MM-DD: event"], "decisions": ["decision text"]}
Max 3 dates, max 3 decisions."
```

**Pass 3: Action Items Only**
```
Input: [relevant sections - max 1500 chars]
Prompt: "Extract action items with owners and due dates.
Output JSON: [{"task": "...", "owner": "...", "dueDate": "YYYY-MM-DD"}]
Max 3 items. Use null for missing fields."
```

### Stage 3: Deterministic Merge (Code)

After 3 passes, merge in JavaScript:

```typescript
function mergeExtractionResults(
  facts: string[],
  dates: string[],
  decisions: string[],
  actions: ActionItem[]
): DocAnalysisResult {
  return {
    keyFacts: facts.slice(0, 5),
    dates: dates.slice(0, 3),
    decisions: decisions.slice(0, 3),
    actionItems: actions.slice(0, 3),
    // Compact recap: let model do ONE short sentence only
    recap: null  // Skip for local - too expensive
  };
}
```

### Stage 4: Compact Local Answer (Optional)

If user asks "summarize this document", do ONE final pass:

```
Input: [all extracted items - ~300 chars]
Prompt: "Write one sentence summarizing what this document is about.
Output: Just the sentence, no JSON."
```

---

## PART 3: EXACT CODE CHANGES REQUIRED

### File 1: Create `src/renderer/lib/localDocAnalyzer.ts`

New module implementing staged extraction:

```typescript
// Key interfaces and functions to implement:
export interface LocalDocAnalysisConfig {
  maxInputChars: number;      // 1500
  maxOutputTokens: number;    // 200
  maxFacts: number;           // 5
  maxDates: number;           // 3
  maxDecisions: number;      // 3
  maxActions: number;        // 3
  extractionMode: 'staged' | 'single';
}

export const LOCAL_DOC_POLICY: LocalDocAnalysisConfig = {
  maxInputChars: 1500,
  maxOutputTokens: 200,
  maxFacts: 5,
  maxDates: 3,
  maxDecisions: 3,
  maxActions: 3,
  extractionMode: 'staged'
};

// Main entry point:
export async function analyzeDocumentLocal(
  docContent: string,
  docName: string,
  query?: string,
  signal?: AbortSignal
): Promise<DocAnalysisResult>
```

### File 2: Modify `src/renderer/lib/docNotesCache.ts`

Replace `generateDocNotes` to use staged extraction:

```typescript
// BEFORE (one-shot):
export async function generateDocNotes(docContent, docName, signal) {
  // Tries to extract 6 things in one pass - FAILS
}

// AFTER (staged):
import { analyzeDocumentLocal } from './localDocAnalyzer';

export async function generateDocNotes(docContent, docName, signal) {
  return await analyzeDocumentLocal(docContent, docName, undefined, signal);
}
```

### File 3: Modify `src/renderer/lib/agentController.ts`

Remove task type blocking for local mode:

```typescript
// BEFORE:
export function getConstrainedTaskType(message: string, isLocalMode: boolean): TaskType {
  const detected = detectTaskType(message);
  if (!isLocalMode) return detected;
  
  // BLOCKS synthesis and catchup - WRONG APPROACH
  if (detected === 'synthesis' || detected === 'catchup') {
    return 'fact_qa';  // Downgrades - loses functionality
  }
  return detected;
}

// AFTER:
export function getConstrainedTaskType(message: string, isLocalMode: boolean): TaskType {
  const detected = detectTaskType(message);
  if (!isLocalMode) return detected;
  
  // Allow synthesis and catchup - they'll use staged extraction
  return detected;  // Keep original type, the pipeline handles constraints
}
```

### File 4: Modify `src/renderer/lib/ragService.ts`

Add section-aware chunk selection:

```typescript
// Add to RAGService class:
/**
 * Select relevant sections for local document analysis.
 * Uses deterministic keyword matching before model invocation.
 */
selectRelevantSections(
  content: string,
  query: string,
  maxSections: number = 3
): string[] {
  // 1. Split by headings or double-newlines
  const sections = content.split(/\n\s*\n|\n## |\n### /);
  
  // 2. Extract query keywords
  const keywords = query.toLowerCase()
    .split(/\s+/)
    .filter(w => w.length > 2);
  
  // 3. Score by keyword overlap
  const scored = sections.map(section => ({
    section,
    score: keywords.filter(kw => 
      section.toLowerCase().includes(kw)
    ).length
  }));
  
  // 4. Return top sections
  return scored
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSections)
    .map(s => s.section);
}
```

### File 5: Modify `src/renderer/lib/meetingNoteProcessor.ts`

Apply staged extraction pattern:

```typescript
// BEFORE: 5 parallel extractions on full content
async processMeetingNote(meetingNote) {
  const [summary, decisions, actions, risks, stakeholders] = await Promise.all([
    this.extractSummary(meetingNote.content),  // Full content
    this.extractDecisions(meetingNote.content), // Full content
    this.extractActions(meetingNote.content),  // Full content
    // ...
  ]);
}

// AFTER: Staged extraction with chunk selection
import { selectRelevantSections } from './ragService';

async processMeetingNote(meetingNote, query?: string) {
  // Select relevant sections first
  const sections = this.selectRelevantSections(
    meetingNote.content,
    query || 'action items decisions dates'
  );
  const context = sections.join('\n\n').slice(0, 1500);
  
  // Sequential extraction with constraints
  const [decisions, actions] = await Promise.all([
    this.extractDecisionsConstrained(context),
    this.extractActionsConstrained(context),
  ]);
  
  // Return structured result - no summary for local
  return { decisions, actions, summary: null };
}
```

---

## PART 4: IMPLEMENTATION PLAN

### Phase 1: Core Infrastructure (Priority: HIGH)

1. **Create `localDocAnalyzer.ts`**
   - Implement `selectRelevantSections()` 
   - Implement staged extraction passes
   - Implement deterministic merge

2. **Update `docNotesCache.ts`**
   - Switch to `analyzeDocumentLocal()`

### Phase 2: Routing Changes (Priority: HIGH)

3. **Update `agentController.ts`**
   - Remove synthesis/catchup blocking
   - Route to local staged pipeline

4. **Update `ragService.ts`**
   - Add `selectRelevantSections()` method

### Phase 3: Integration (Priority: MEDIUM)

5. **Update `meetingNoteProcessor.ts`**
   - Apply staged pattern to meeting notes
   - Use chunk selection

6. **Update CatchUp handler**
   - Ensure consistency with new architecture

### Phase 4: Testing & Tuning (Priority: MEDIUM)

7. **Create test suite**
   - Test extraction quality
   - Test timeout behavior
   - Test edge cases

8. **Tune parameters**
   - Adjust maxInputChars based on实测
   - Adjust extraction limits

---

## PART 5: VERIFICATION PLAN

### Test Cases

| Test | Input | Expected Output |
|------|-------|----------------|
| Meeting minutes extraction | 2000-char meeting notes | Extract up to 3 decisions, 3 actions |
| Key facts extraction | Technical document | Extract up to 5 factual statements |
| Date extraction | Project plan | Extract up to 3 dates with context |
| Multi-section relevance | 10-page document + query | Select top 3 relevant sections |
| Empty handling | Document with no actions | Return empty arrays, not hallucinate |
| Long document | 10000-char document | Process only top sections |

### Quality Metrics

- **Extraction accuracy**: >80% of extracted items should be valid (not hallucinated)
- **Timeout rate**: <5% of requests should timeout
- **Latency**: <60s for full staged extraction

### Verification Commands

```bash
# Test local document analysis
npm run test:local-doc-analysis

# Test with specific document
npm run dev:tauri
# Then use the app to upload a document and ask "what are the key decisions?"
```

---

## PART 6: WHAT LOCAL DOCUMENT ANALYSIS WILL SUPPORT

After redesign, local document analysis WILL support:

### ✅ WILL SUPPORT (Staged Extraction)

| Capability | Description | Limits |
|-----------|-------------|--------|
| **Key facts extraction** | Factual statements from documents | Max 5 facts, 20 words each |
| **Date extraction** | Dates with event context | Max 3 dates |
| **Decision extraction** | Decisions made in meetings/docs | Max 3 decisions |
| **Action item extraction** | Tasks with owners/dates | Max 3 items |
| **Section relevance** | Find relevant sections by query | Top 3 sections |
| **Meeting note analysis** | Extract decisions + actions | Max 3 each |

### ❌ WILL NOT SUPPORT (Requires Cloud)

| Capability | Reason |
|-----------|--------|
| **Full document summary** | Requires long-context synthesis |
| **Cross-document analysis** | Too much context for 4B model |
| **Exhaustive extraction** | Would cause timeout/hallucination |
| **Freeform Q&A on full docs** | Context too large |

### 🎯 REALISTIC LOCAL CONTRACT

```
Local document analysis is for:
- "What are the key decisions in meeting notes?"
- "What action items did we agree on?"
- "What dates are mentioned in this project plan?"
- "Find relevant sections about X in this document"

Local document analysis is NOT for:
- "Summarize this 50-page document"
- "Compare these 3 documents"
- "Extract everything from this PDF"
```

---

## SUMMARY

The current failure is architectural, not capability-based. The 4B q4 model CAN do document analysis when:

1. Input is constrained to 1500 chars
2. Output is constrained to single category
3. Multiple passes handle multiple categories
4. Code does merging, not the model
5. Relevant sections are selected before model invocation

This follows the same pattern already proven in `LocalCatchUpHandler.ts` - the same principles applied to catch-up can work for document analysis.
