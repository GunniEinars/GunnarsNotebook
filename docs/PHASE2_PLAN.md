# Phase 2 Implementation Plan

## Goals
Move from better prose/headers to better structured context for the live model.

---

## 1. Chunk Architecture Improvements

### Current Problem
- Pure token-based splitting destroys document structure
- No section awareness
- No heading preservation
- Flat metadata

### Changes to Make

#### A. Enhanced chunk metadata (`documentIndexer.ts`)
- Add `sectionHeading` field to chunk metadata
- Add `chunkIndex` preservation  
- Add `isSectionStart` boolean flag
- Add `headingHierarchy` array (parent headings)

#### B. Section-aware chunking (`documentIndexer.ts`)
- Detect heading patterns (Markdown #, HTML h1-h6, numbered sections)
- Prefer chunk boundaries at heading transitions
- Preserve heading context in each chunk

**Files:** `src/renderer/lib/documentIndexer.ts`

---

## 2. Layered Context Assembly

### Current Problem
- Single merged prose blob
- No distinction between state/synthesis/evidence
- Model must parse everything as prose

### Changes to Make

#### A. ContextBuilder class (`agentController.ts`)
Create structured context with distinct layers:

```
## PROJECT STATE
- Tasks: 3 overdue, 5 due this week
- Risks: schedule(2), budget(1)
- Recent changes: +2 tasks, -1 completed

## KEY SUMMARIES
[Summary of Doc A]
[Summary of Doc B]

## SOURCE EVIDENCE
[Source: Doc A, Section 2.1] The foundation work is complete...
[Source: Doc B, Page 3] Budget variance is 5%...
```

**Files:** `src/renderer/lib/agentController.ts`

---

## 3. Real Task-Specific Retrieval

### Current Problem
- Task types just change headers and result count
- Same retrieval strategy for all tasks

### Changes to Make

#### A. Task-specific retrieval policies
| Task Type | What to Retrieve | Priority |
|-----------|------------------|----------|
| fact_qa | Evidence chunks with exact matches | High similarity |
| catchup | Recent sections, status info | Recency + relevance |
| synthesis | Multiple sections, summaries | Coverage |
| action | Risks, deadlines, blockers | Action-relevant |
| lookup | Single best match | Max similarity |

#### B. Implementation
- Modify `detectTaskType` to influence retrieval strategy
- Add retrieval parameters per task type
- Prioritize different chunk types per task

**Files:** `src/renderer/lib/agentController.ts`, `src/renderer/lib/ragService.ts`

---

## 4. Evidence Packaging

### Current Problem
- All evidence concatenated as prose
- Source boundaries lost in merge
- No distinction between raw evidence vs interpretation

### Changes to Make

#### A. Preserve chunk boundaries
- Use `---` separators more prominently
- Keep each chunk's source label visible
- Add `[Evidence]` prefix to distinguish from synthesis

#### B. Add evidence confidence markers
- Where available, mark confidence level
- Mark uncertain information differently

**Files:** `src/renderer/lib/ragService.ts`

---

## 5. Catch-up / Notebook Improvements

### Current Problem
- Catch-up gets same generic context as Q&A
- No special handling for recent changes
- No state-focused formatting

### Changes to Make

#### A. Catch-up specific context
- Extract recent tasks/events/changes
- Format as structured bullet lists
- Include blockers and deadlines prominently

#### B. State-first formatting for catch-up
```
## CURRENT STATE
### Tasks
- [OVERDUE] Submit RFI response - due 2026-03-01
- [THIS WEEK] Foundation inspection - due03-15 2026-

### Recent Activity
- 2026-03-05: Added task "Site safety review"
- 2026-03-04: Completed task "Permit submission"

### Blockers
- Awaiting response: RFI #23 (5 days pending)
```

**Files:** `src/renderer/lib/agentController.ts`

---

## Implementation Order

### Step 1: Enhanced chunk metadata
- Add section awareness to chunking
- Add heading preservation
- Update chunk interface

### Step 2: Context layer builder
- Create context assembly with distinct sections
- Structure: State → Summary → Evidence

### Step 3: Task-specific retrieval
- Different retrieval params per task
- Prioritize chunk types by task

### Step 4: Evidence packaging
- Better separators
- Evidence prefix markers

### Step 5: Catch-up optimization
- State-focused formatting
- Recent activity extraction

---

## Expected Improvements

1. **Groundedness**: Model can cite specific sources
2. **Action usefulness**: Catch-up shows actionable items
3. **Task fit**: Different tasks get optimized context
4. **Reasoning quality**: Structured layers help model parse
5. **Evidence preservation**: Clear distinction between evidence/synthesis

---

## What NOT to Build Yet

- Full semantic section parser (too risky)
- Contradiction detection (need baseline first)
- Timeline synthesis (need more infrastructure)
- Full artifact store (Phase 3)
- Multiple summary levels (Phase 3)

---

## Risks

1. Chunking changes could break retrieval - mitigate with fallback
2. Layered context could exceed token limits - enforce budget
3. Task detection could misclassify - keep as enhancement, not replacement

---

## Validation

1. Check chunk metadata has section info
2. Verify layered context format in output
3. Test different task types get different results
4. Test catch-up shows structured state
5. Verify evidence markers visible
