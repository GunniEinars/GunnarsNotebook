# Local Document Analysis QA Test Script

## How to Use This Script

1. Open the Tauri app
2. Go to the **Notebook** tab
3. Look for the small **"Debug"** button in the bottom-right corner
4. Click it to open the Debug/QA panel
5. Use the prompts below to test different scenarios

---

## Test Cases

### Test 1: Plain Chat (No Documents)

**Setup:**
- Ensure no documents are selected in Sources panel
- Open Debug panel

**Prompt:**
```
Hello, what can you help me with?
```

**Expected:**
- Route: `plain_chat`
- Results: No Results entry created
- Debug shows: route = plain_chat, Results = not created

---

### Test 2: Source-Grounded Chat (With Documents, No Analysis)

**Setup:**
- Select 1-2 documents in Sources panel
- Open Debug panel

**Prompt:**
```
What is this document about?
```

**Expected:**
- Route: `source_grounded`
- Chat: Normal response referencing the documents
- Results: No Results entry created
- Debug shows: route = source_grounded, Results = not created

---

### Test 3: Document Analysis Request

**Setup:**
- Select 1-2 documents in Sources panel
- Open Debug panel

**Prompt:**
```
Analyze the selected documents and extract key facts, dates, decisions, and action items.
```

**Expected:**
- Route: `doc_analysis`
- Chat: Shows progress, then "Done — I added the analysis to Results."
- Results: Structured output with sections for Key Facts, Dates, Decisions, Action Items
- Debug shows: route = doc_analysis, status = running → completed, Results = created

---

### Test 4: Multi-Document Comparison

**Setup:**
- Select 2 documents in Sources panel

**Prompt:**
```
Compare these documents and tell me what changed between them.
```

**Expected:**
- Route: `doc_analysis`
- Results: Analysis of both documents

---

### Test 5: Cold Start (First Request After Launch)

**Setup:**
- Close and reopen the app (or restart Ollama)
- Wait a few seconds

**Prompt:**
```
Extract the deadlines from this document.
```

**Expected:**
- May see ~2 second delay (Ollama warming up)
- Retry may occur if cold
- Final output still appears
- Debug shows: retry count, timing

---

### Test 6: Repeat Same Request

**Setup:**
- Run Test 3 (doc analysis)

**Prompt:**
```
Run the exact same analysis again
```

**Expected:**
- Both requests complete
- Each has unique requestId
- Debug panel shows both with different IDs

---

### Test 7: Rapid Back-to-Back Requests

**Setup:**
- Have documents selected

**Prompt:**
- Send first analysis request
- Immediately send second analysis request

**Expected:**
- Both complete without corruption
- Each has distinct requestId
- No message overwriting

---

### Test 8: Ollama Unavailable (Failure Case)

**Setup:**
- Stop Ollama service (or set it to unavailable)

**Prompt:**
```
Analyze this document
```

**Expected:**
- Route: `doc_analysis`
- Chat: "I couldn't complete the local analysis — see Results panel for details."
- Results: Shows error section with failure details
- Debug shows: status = failed, failure stage, failure message

---

## Debug Panel Reference

The Debug panel shows:

| Field | Description |
|-------|-------------|
| ID | Current requestId |
| Route | plain_chat / source_grounded / doc_analysis |
| Mode | local / cloud |
| Status | queued / running / completed / failed |
| Progress | Current thinking step |
| Retry | Yes/No + count |
| Docs | Selected document count + names |
| Results | Created or not + requestId |
| Timeline | Sequence of events |

---

## Route Verification

| Route | Expected Results Entry? |
|-------|------------------------|
| plain_chat | No |
| source_grounded | No |
| doc_analysis | Yes |

---

## Notes

- The Debug panel is hidden by default - click "Debug" in bottom-right to show
- Click refresh icon in Debug panel to clear
- RequestId is unique per request (format: `req_<timestamp>_<random>`)
- Mode badge in Results shows "local" or "cloud"
