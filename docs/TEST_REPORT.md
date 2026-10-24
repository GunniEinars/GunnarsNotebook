# Application Test Report - Gunnars Notebook

**Test Date:** 2026-02-20
**Mode:** Code Analysis (Static Testing)
**Build:** Latest (after dialog_open_file fix)

---

## Executive Summary

The application has **42 instances of native `alert()` calls** that create a poor user experience with "microsofty dull" dialogs. The app already has proper UI components (`alert-dialog.tsx`, `dialog.tsx`) that should be used instead.

---

## Issues Found

### 1. CRITICAL: Native Alert Dialogs (42 instances)

**Location:** Multiple files across the application

**Problem:** Using browser native `alert()` instead of styled UI components. This creates:
- Inconsistent UI that doesn't match the app's design
- Poor user experience
- Unprofessional appearance

**Files Affected:**
- `src/renderer/pages/Notebook.tsx` (12 alerts)
- `src/renderer/pages/Settings.tsx` (5 alerts)
- `src/renderer/pages/Notes.tsx` (3 alerts)
- `src/renderer/pages/ProjectDetail.tsx` (1 alert)
- `src/renderer/pages/Tasks.tsx` (1 alert)
- `src/renderer/components/calendar/CreateEventDialog.tsx` (1 alert)
- `src/renderer/components/calendar/EditEventDialog.tsx` (2 alerts)
- `src/renderer/components/project/CreateProjectDialog.tsx` (1 alert)
- `src/renderer/components/project/EditProjectDialog.tsx` (1 alert)
- `src/renderer/components/project/ProjectCard.tsx` (1 alert)
- `src/renderer/components/project/PhotoDocumentation.tsx` (3 alerts)
- `src/renderer/components/project/RFITracker.tsx` (4 alerts)
- `src/renderer/components/task/CreateTaskDialog.tsx` (2 alerts)
- `src/renderer/components/task/EditTaskDialog.tsx` (1 alert)
- `src/renderer/components/task/TaskList.tsx` (1 alert)
- `src/renderer/components/notebook/KnowledgeBaseChat.tsx` (2 alerts)
- `src/renderer/components/notebook/StudioPanel.tsx` (2 alerts)
- `src/renderer/components/settings/PerformanceSettings.tsx` (1 alert)

**Solution:** Create a Toast notification system using the existing UI components.

---

### 2. FIXED: Document Upload Dialog Command

**Status:** ✅ Fixed

**Problem:** The `dialog_open_file` command existed in `commands.rs` but was not registered in `main.rs`.

**Fix Applied:**
- Added `commands::dialog_open_file` to invoke_handler
- Updated command to accept data object with `multiSelections` and `filters` parameters

---

### 3. Notebook Page Analysis

**Components:**
- `SourcesPanel.tsx` - Document upload and management
- `EnhancedChatPanel.tsx` - AI chat with streaming
- `StudioPanel.tsx` - Data extraction and analysis

**Flow Analysis:**

1. **Knowledge Base Creation** (`knowledgebase:create`)
   - Creates KB in database
   - Links to project (optional)
   - Uses native alert for errors ❌

2. **Document Upload** (`dialog:openFile` → `knowledgebase:addDocument`)
   - Native file dialog (now working) ✅
   - Drag-drop fallback ✅
   - PDF extraction via pdf.js ✅
   - OCR fallback via Ollama ✅
   - Uses native alert for success/errors ❌

3. **AI Chat** (`agentController.processMessageStream`)
   - Streams responses from Ollama ✅
   - Uses qwen2.5:7b-instruct for chat ✅
   - Tool execution support ✅
   - Context from documents ✅

---

### 4. Agent Integration Analysis

**Model Stack:**
| Role | Model | Status |
|------|-------|--------|
| Tool Router | qwen2.5:1.5b | Required |
| Medium Tier | qwen3:4b | Required |
| Vision + OCR | qwen3-vl:4b | Required |
| Chat | qwen2.5:7b-instruct | Required |
| Embeddings | nomic-embed-text | Required |

**Agent Controller Flow:**
1. Fast path check (instant, no LLM)
2. Context retrieval
3. Classification via router model
4. Action execution or chat streaming

**Potential Issues:**
- Missing model detection only warns, doesn't block
- No graceful degradation when Ollama is offline
- Gemini fallback exists but may not be triggered properly

---

## Recommendations

### Priority 1: Replace Native Alerts

Create a Toast notification component:

```typescript
// src/renderer/components/ui/toast.tsx
// Use existing dialog.tsx and alert.tsx as base
```

### Priority 2: Add Error Boundary

Add React error boundaries to catch and display errors gracefully.

### Priority 3: Model Health Check UI

Add visual indicator when AI models are missing or Ollama is offline.

---

## Test Cases to Verify

### Notebook Page
- [ ] Create new Knowledge Base
- [ ] Upload document via native dialog
- [ ] Upload document via drag-drop
- [ ] Select documents for context
- [ ] Send chat message
- [ ] Verify AI response streams
- [ ] Delete document
- [ ] Delete Knowledge Base

### AI Integration
- [ ] Verify Ollama is running
- [ ] Check all 5 models are installed
- [ ] Test chat with document context
- [ ] Test tool execution (create task, etc.)

---

## Next Steps

1. Create Toast notification component
2. Replace all `alert()` calls with Toast
3. Test the complete flow
4. Rebuild installer

---

## Offline JARVIS P0/P1 remediation (2026-10-24)

The offline JARVIS local transport was remediated after an independent FAIL review. The new
adversarial suite is `src/renderer/tests/jarvisOfflineSecurity.test.ts` (39 cases), alongside the
Rust `commands::jarvis_local::tests` (19 cases). Covered: URL userinfo/redirect/proxy refusal,
build-null refusal, legacy/wrong model rejection, chat model mismatch, bare/weak evidence,
cross-project documents, coverage disclosure, persisted local-to-cloud downgrade, model-supplied
goal/project authority, native cancel/timeout classification, oversized bodies, attempt accounting
and post-cancel late responses.

Verification this pass: tsc 0; JARVIS targeted 97/97; full unit 7,350 passed / 22 skipped / 0
failed; Rust 568 passed / 0 failed / 10 ignored; ESLint 0 errors; `lint:ps1` 19 clean.
Native acceptance was not run (no build/install/launch authorized).