# Debug Cleanup Plan - FINAL VERSION

## Overview
This document tracks the temporary debug instrumentation added during the freeze investigation and outlines what should be removed once stable.

---

## A. Permanent Fixes to KEEP

### 1. Non-blocking chunk_search (database.rs + commands.rs)
- **Function**: `try_get_connection()` + non-blocking chunk_search
- **Purpose**: Allows chunk_search to fail gracefully instead of blocking
- **Status**: KEEP - This is the proper fix

### 2. UX Progress Stages (EnhancedChatPanel.tsx)
- **Changes**: 
  - "Reading selected document..."
  - "Extracting facts, dates, decisions, and actions locally..."
  - "Finalizing results..."
- **Status**: KEEP - Improves user experience

### 3. DebugPanel content source display
- **Status**: KEEP - Shows chunks vs legacy_fallback

### 4. Graceful fallback logic
- **Status**: KEEP - `content_source=chunks` or `content_source=legacy_fallback`

---

## B. Temporary Debug Instrumentation to REMOVE

### 1. println! statements in commands.rs (chunk_search)
```rust
println!("[chunk_search] Starting for asset_id: {}", asset_id);
println!("[chunk_search] Could not acquire lock, returning empty...");
println!("[chunk_search] Found {} chunks", chunks.len());
```
- **Location**: commands.rs ~5767, 5774, 5801
- **When to remove**: After stable for 1 week

### 2. println! in knowledgebase_get_document_content
```rust
println!("[knowledgebase_get_document_content] Parsed metadata");
println!("[knowledgebase_get_document_content] Attempting chunk_search for asset: {}", asset_id);
println!("[knowledgebase_get_document_content] content_source=chunks chunks={} chars={}", ...);
println!("[knowledgebase_get_document_content] content_source=legacy_fallback reason=...");
```
- **Location**: commands.rs lines ~4261-4285
- **When to remove**: After stable for 1 week

### 3. Console.log in EnhancedChatPanel.tsx
```typescript
console.log('[EnhancedChatPanel] Fetched doc via IPC:', doc.id, content?.content?.length || 0, 'chars');
console.log(`[EnhancedChatPanel] content_source=${contentSource} chunks=${chunkCount} fallback=${fallbackReason}`);
```
- **Location**: EnhancedChatPanel.tsx
- **When to remove**: After stable for 1 week

### 4. Console.log in localDocAnalyzer.ts
- Various debug console.log statements
- **When to remove**: After stable for 1 week

### 5. DebugPanel components
- **What**: The entire DebugPanel (DebugPanel.tsx) - keeps the trace dump functionality
- **When to remove**: Optional - can keep as permanent QA feature

---

## C. Cleanup Priority Order

1. **Phase 1 (After stable 1 week)**: Remove println! statements in chunk_search and knowledgebase_get_document_content
2. **Phase 2 (After stable 2 weeks)**: Remove console.log statements in frontend
3. **Optional**: Keep DebugPanel as permanent QA feature

---

## D. Test Verification Checklist

- [x] Test A: Single-doc local analysis - progress stages visible
- [x] Test B: Single-doc with chunk_search - graceful fallback working
- [ ] Test C: Cloud mode - pending

---

## E. Known Remaining Issues

### Not Bugs - Expected Behavior:
1. **Local analysis latency (80-100s)**: This is expected for CPU-only 4B model. Cannot be optimized without changing architecture (e.g., using GPU or smaller/faster model).

2. **Content source fallback**: When DB is busy, content_source will show "legacy_fallback" - this is by design, not a bug.

### Low Priority Noise (Not Fixed):
- React DEV mode double-invoke noise
- Handler replacement spam logs
- These are development-mode artifacts, not production issues.
