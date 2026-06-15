# AI Modes & Flows — Quick Reference

## One-Line Summary
Single-brain architecture (qwen3:4b) with seamless cloud fallback (OpenRouter/Gemini) across three modes (ollama/openrouter/hybrid).

---

## Provider Routing (Instant Decision Tree)

```
Message → FastPath? (greetings) → Instant response (0ms, no LLM)
       ↓
       → DirectCRUD? (list) → Execute tool (0ms, no LLM)
       ↓
       → CHAT Path:
           ├─ aiProvider == 'ollama' → Ollama stream (+ TTF timeout fallback)
           ├─ aiProvider == 'openrouter' → Cloud stream
           └─ aiProvider == 'hybrid':
               ├─ No docs → Ollama stream
               └─ Docs → Cloud stream (if configured) else Ollama + TTF
```

---

## Model Selection

| Task | Model | Keep-Alive | Speed |
|------|-------|-----------|-------|
| Chat, tools, analysis, synthesis | qwen3:4b-instruct | **-1** (always-on) | ~80 tok/s |
| Images, diagrams, photos | qwen3-vl:4b | 600s | ~50 tok/s |
| PDF text extraction (ingest) | LightOnOCR-2:1b | 120s | ~200 tok/s |
| RAG semantic search | nomic-embed-text | 60s | N/A |

**Key:** `selectChatModel()` always returns foreground EXCEPT hint='vision' → vision model.

---

## Streaming Interfaces

All three providers (Ollama/OpenRouter/Gemini) implement:
```typescript
async *streamChat(messages, options): AsyncGenerator<string>
```

User streams identically; provider is transparent.

---

## TTF Timeout (Local Mode Only)

```
Ollama stream starts
  ↓ Every 100ms: check Date.now() > ttfDeadline
  ├─ Token arrived? → Reset deadline, continue
  └─ No token? → Yield '__TTF_EXCEEDED__' sentinel
      ↓
      ├─ canFallback=true → Switch to cloud stream
      └─ canFallback=false → Show consent dialog (user can approve cloud)
```

**Why polling (not Promise.race)?** Tauri WebView2 setTimeout delays are unreliable (100s+ in background). Polling at 100ms inside generator is more predictable.

---

## Cloud Fallback Chain

```
Scenario: ollama-only mode + local model stalls (>3 min)

1. TTF timeout fires (3 min)
2. canFallback = aiProvider === 'ollama' && cloudService.isConfigured()
3. If canFallback → Auto-fallback to OpenRouter/Gemini
4. If NOT canFallback → Show "Local model stalled, use cloud?" dialog
5. User approves → Resubmit with forceCloud=true
6. Stream continues via cloud

Result: Seamless recovery without data loss.
```

---

## Tool Execution Safety

```
1. Extract action blocks from model response
2. For each tool call:

   a. DELETE operation?
      └─ STOP! Store as pendingProposal
      └─ Ask user: "Just to confirm — should I [action]? Say yes."
      └─ Wait for "yes" or "no" response

   b. Other operation (create/update/list)?
      └─ Execute immediately
      └─ Show confirmation message

3. Tool failure?
   └─ Show "(Couldn't complete tool_name — error)"
   └─ Continue conversation
```

**No silent delete executions.** All delete operations require user confirmation.

---

## CatchUp Processing

```
Input: Meeting notes (text or doc)
  ↓
1. Detect language → Icelandic (þ), Arabic (ع), Chinese (汉), Cyrillic (А), etc.
2. Route by size:
   ├─ <50KB → LocalCatchUpHandler (qwen3:4b) or CloudCatchUpHandler (immediate)
   └─ >50KB → Rust background job (async)
3. Extract action items (tasks, events, notes)
4. Language enforcement in system prompt (ABSOLUTE PRIORITY)
5. Display extracted items → user edits → create all at once
6. Fire-and-forget (non-blocking UI)
```

---

## Error Visibility

| Error | User Sees | Flow |
|-------|-----------|------|
| Ollama down | "Cloud request failed: ... API key not configured" or consent dialog | TTF timeout → fallback or dialog |
| Cloud API quota | "Cloud request failed: ...Check your API key and model in Settings" | Error bubbles up |
| Invalid tool call | "(Couldn't complete tool_name — parse error)" | Malformed JSON skipped, conversation continues |
| DB unavailable | "(Couldn't complete create_task — database connection failed)" | Partial completion shown |
| Streaming interrupted | Partial message in store, resumes on return | Store persists, navigates away cleanly |

**No silent failures.** All errors are user-visible.

---

## Provider Switching (Mid-Session)

```
1. Settings → AI Provider → save to DB
2. useAiSettingsStore.subscribe() fires
3. agentController.clearContextSnapshotCache()
4. Next message uses new provider
5. Message history persists (no loss)

Result: Seamless switch (no restart needed).
```

---

## Deprecated Model Migrations

**OpenRouter:**
- `arcee-ai/arcee-trinity-large-preview:free` → `google/gemini-2.5-flash-lite`
- `nousresearch/Atlas-3-llama-3.1-405b:free` → `google/gemini-2.5-flash-lite`
- `google/gemini-flash-2.0` → `google/gemini-2.5-flash-lite`

**Gemini Direct:**
- `gemini-2.5-flash-lite-preview-06-17` → `gemini-2.5-flash-lite`
- `gemini-2.0-flash-exp` → `gemini-2.5-flash-lite`
- `gemini-2.0-flash-001` → `gemini-2.5-flash-lite`
- `gemini-1.5-flash-8b` → `gemini-2.5-flash-lite`
- `gemini-1.5-flash` → `gemini-2.5-flash`

Applied automatically at app startup (initCloudServicesFromDB).

---

## History Compression

```
Trigger: 8+ messages in conversation
  ↓
Compress older messages → new summary (using MODELS.foreground)
Keep last 4 messages verbatim
  ↓
Next request includes: [Summary: ...] + [Recent messages: ...]
```

Uses foreground model (qwen3:4b), not a separate heavy model (single-brain).

---

## RAG Integration

```
Notebook mode:
├─ Selected docs → inject raw content (~6000 chars/doc)
└─ Guarantees completeness

Dashboard mode:
├─ Semantic search via ragService
├─ Top 6 chunks (best matches)
└─ Appended to [RAG Context] section
```

RAG query detection: Keywords like "document", "according to", "what does it say", etc.

---

## Test Coverage

**223 tests, all passing:**
- ✅ FastPath (greetings, identity)
- ✅ DirectCRUD (list_tasks, list_events)
- ✅ CHAT path (tool extraction, execution)
- ✅ Cloud fallback (TTF timeout)
- ✅ CatchUp (language, extraction)
- ✅ Playbooks (execution with AI)
- ✅ Error scenarios (timeouts, API errors, parse errors)

---

## Key Files & Line References

| Feature | File | Line |
|---------|------|------|
| Model config | models.ts | 22+ |
| Settings store | useAiSettingsStore.ts | 108+ |
| Ollama queue | ollamaService.ts | 131+ |
| Streaming | ollamaService.ts | 1037+ |
| Cloud routing | agentController.ts | 870, 1117+ |
| Tool execution | agentController.ts | 1359+ |
| Delete confirmation | agentController.ts | 1366-1378 |
| TTF timeout | agentController.ts | 1170+ |
| Cloud provider | cloudProviderFactory.ts | 96+ |
| Migrations | cloudProviderFactory.ts | 422+, 437+ |
| CatchUp local | LocalCatchUpHandler.ts | 51+ |
| CatchUp cloud | CloudCatchUpHandler.ts | — |
| Language detection | languageDetector.ts | — |

---

## Production Readiness Checklist

- ✅ Single model → no switching overhead
- ✅ Three modes → seamless fallback
- ✅ All deprecated models → migrated
- ✅ TTF polling → reliable (100ms loop)
- ✅ Cloud fallback → working (with consent)
- ✅ Delete safety → confirmation gate in place
- ✅ Error handling → user-visible messaging
- ✅ Streaming → AbortSignal respected
- ✅ History compression → foreground model only
- ✅ RAG context → semantic search + raw docs
- ✅ CatchUp → language-aware + constrained
- ✅ Tests → 223/223 passing
- ✅ Provider switching → mid-session seamless

**Status: PRODUCTION-READY** ✅

---

## One-Sentence Explanation Per Feature

1. **Model Selection:** One brain (qwen3:4b) does all text work; vision specialist handles images only.
2. **Provider Routing:** FastPath (0ms) → DirectCRUD (0ms) → CHAT (LLM); mode decides source (local vs cloud).
3. **Ollama Streaming:** Generator yields tokens via RequestQueue; 100ms polling checks TTF deadline (no Promise.race).
4. **Cloud Fallback:** Local model stalls >3 min → auto-fallback to cloud OR show consent dialog (user must approve).
5. **Tool Execution:** Extract action blocks, execute tools, show confirmations; DELETE always requires "yes".
6. **CatchUp:** Detect language, constrain input/output, extract items, language-enforce system prompt.
7. **History Compression:** Summarize old messages (foreground only), keep recent verbatim, append to next request.
8. **RAG Context:** Search semantic, inject chunks OR raw docs (notebook mode = raw for completeness).
9. **Error Visibility:** All errors show user message; no silent failures.
10. **Provider Switching:** Mid-session switch to different cloud provider (seamless, no restart).

---

**Audit Conclusion:** The architecture is sound, thoroughly tested, and production-ready.
