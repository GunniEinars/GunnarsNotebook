# LOCAL DOCUMENT ANALYSIS - UX & EXECUTION MODEL

## Current State

- Local document analysis takes ~17s on 4B CPU model
- This is a "heavier" workflow, not instant chat
- Needs to run in background to not block UI

---

## UX DESIGN

### 1. Trigger Points

**Option A: Chat-based (current)**
- User types: "analyze this document"
- Assistant responds with progress
- Results appear in chat + Results panel

**Option B: Dedicated action button**
- "Analyze Document" button in UI
- Opens progress modal/panel
- Results appear in panel

**Recommendation:** Option B - Dedicated action
- Cleaner separation from chat
- User can continue chatting while analysis runs
- Clearer mental model

### 2. UI States

```
┌─────────────────────────────────────────┐
│  Document Analysis                      │
├─────────────────────────────────────────┤
│  [Document Name]                        │
│                                         │
│  Status: Analyzing...                  │
│  ████████░░░░░░░░░░ 60%               │
│                                         │
│  ✓ Selected relevant sections          │
│  ⟳ Extracting facts, dates, decisions  │
│  ○ Merging results                      │
│                                         │
│  [Cancel]              [Run in BG]     │
└─────────────────────────────────────────┘
```

States:
1. **Initializing** - Preparing document
2. **Selecting sections** - Finding relevant content (fast)
3. **Extracting** - Running the model (~17s)
4. **Complete** - Showing results
5. **Failed** - Error handling

### 3. Result Display

```
┌─────────────────────────────────────────┐
│  Document Analysis Complete              │
├─────────────────────────────────────────┤
│  [Document Name] - Completed in 18s     │
├─────────────────────────────────────────┤
│  KEY FACTS                             │
│  • Q1 budget reviewed                   │
│  • Timeline updated for Phase 2         │
├─────────────────────────────────────────┤
│  DATES                                 │
│  • March 15, 2024 - Team meeting       │
│  • April 30 - Phase 2 complete         │
│  • June 1 - Launch                     │
├─────────────────────────────────────────┤
│  DECISIONS                             │
│  • Approved Q1 budget                   │
│  • Agreed to hire 2 developers         │
├─────────────────────────────────────────┤
│  ACTION ITEMS                          │
│  • John - Submit budget (Mar 20)        │
│  • Jane - Update timeline (Mar 18)     │
└─────────────────────────────────────────┘
         [Copy] [Save to Notes]
```

---

## EXECUTION MODEL

### Architecture

```
┌──────────────────────────────────────────────────────────┐
│                    APPLICATION UI                         │
├──────────────────────────────────────────────────────────┤
│                                                           │
│  ┌─────────────┐    ┌─────────────┐                   │
│  │  Chat View   │    │  Doc Panel  │                   │
│  │  (Normal)    │    │  (Analysis)  │                   │
│  └─────────────┘    └─────────────┘                   │
│           │                   ▲                          │
│           │                   │                          │
│           ▼                   │                          │
│  ┌─────────────────────────────────────┐               │
│  │     DocumentAnalysisService         │               │
│  │  - analyzeDocument() [async]        │               │
│  │  - progress callback                │               │
│  │  - cancel support                  │               │
│  └─────────────────────────────────────┘               │
│                      │                                   │
│                      ▼                                   │
│  ┌─────────────────────────────────────┐               │
│  │     localDocAnalyzer.ts             │               │
│  │  (Non-blocking)                     │               │
│  └─────────────────────────────────────┘               │
│                      │                                   │
│                      ▼                                   │
│  ┌─────────────────────────────────────┐               │
│  │     Ollama (Background Thread)       │               │
│  └─────────────────────────────────────┘               │
│                                                           │
└──────────────────────────────────────────────────────────┘
```

### Key Changes

1. **Non-blocking analysis**
   - `analyzeDocumentLocal()` already async
   - Add progress callbacks for UI updates
   - Don't block main chat

2. **Caching**
   - Store results by document hash
   - Reuse on subsequent queries
   - Cache in localStorage (like docNotesCache)

3. **Cancellation**
   - Allow user to cancel mid-analysis
   - AbortController support

---

## FILES TO CHANGE

### New File: `src/renderer/lib/documentAnalysisService.ts`

```typescript
interface AnalysisProgress {
    stage: 'initializing' | 'selecting' | 'extracting' | 'complete' | 'error';
    message: string;
    percent: number;
}

interface DocumentAnalysisResult {
    facts: string[];
    dates: string[];
    decisions: string[];
    actions: Array<{task: string; owner?: string; dueDate?: string}>;
    cached: boolean;
    processingTimeMs: number;
}

// Main API
async function analyzeDocument(
    docId: string,
    content: string,
    onProgress: (progress: AnalysisProgress) => void,
    signal?: AbortSignal
): Promise<DocumentAnalysisResult>
```

### Modify: Existing files

- `docNotesCache.ts` - Already has caching, integrate with new service
- `localDocAnalyzer.ts` - Add progress callbacks
- UI component - Add analysis panel

---

## CACHING STRATEGY

### Cache Key
```
docanalysis:{docId}:{contentHash}
```

### Cache Entry
```json
{
    "facts": [...],
    "dates": [...],
    "decisions": [...],
    "actions": [...],
    "cachedAt": 1234567890,
    "processingTimeMs": 17000
}
```

### Cache Behavior
- Check cache first before running analysis
- If cached, return immediately (0ms)
- Store result after successful extraction
- TTL: 24 hours (like docNotesCache)

---

## RECOMMENDATION FOR APP INTEGRATION

### Where to show it:

1. **Dedicated "Documents" tab in sidebar**
   - List all uploaded documents
   - "Analyze" button per document
   - Results shown in panel

2. **From chat context**
   - When user asks about document
   - Show "Analyzing..." inline
   - Results in Results panel

3. **Background processing**
   - User can dismiss and continue chatting
   - Toast notification when done
   - Click to view results

### Best approach: **Hybrid**
- Quick analysis from chat context
- Full panel for detailed results
- Background - don't block conversation

---

## SUMMARY

| Aspect | Decision |
|--------|----------|
| Trigger | Dedicated button + chat context |
| UX | Progress panel with stages |
| Blocking | Non-blocking, background |
| Caching | Yes, 24h TTL |
| Cancellation | Yes, AbortController |
| Results | Panel + toast notification |

The local document analysis now has a realistic UX model that works with the 4B CPU model's inherent latency.