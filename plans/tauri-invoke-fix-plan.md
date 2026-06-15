# Tauri Invoke Error Fix Plan

## Problem Summary

The application is failing with `TypeError: invoke is not a function` errors across multiple services:
- Dashboard: `get_dashboard_insights` fails
- Settings page: buffers/loads indefinitely
- Notebook: shows "Ollama not detected" despite Ollama running
- All Tauri IPC calls fail

## Root Cause Analysis

### The Core Issue

The [`tauriAdapter.ts`](src/renderer/lib/tauriAdapter.ts:16) file has incorrect Tauri v2 API access:

```typescript
// Current code (BROKEN)
if (typeof window !== 'undefined' && (window as any).__TAURI__) {
    invoke = (window as any).__TAURI__.invoke;  // ❌ undefined in Tauri v2
}
```

### Why This Breaks

**Tauri v2 API Structure Change:**

In Tauri v1, the global API was:
```javascript
window.__TAURI__.invoke(cmd, args)
```

In Tauri v2 with `withGlobalTauri: true`, the structure is:
```javascript
window.__TAURI__.core.invoke(cmd, args)
```

The [`tauri.conf.json`](src-tauri/tauri.conf.json:13) has `"withGlobalTauri": true`, which injects `window.__TAURI__`, but the `invoke` function is now nested under `core`.

### The Check Passes But Invoke is Undefined

1. `window.__TAURI__` exists (the check passes)
2. `window.__TAURI__.invoke` is `undefined` in Tauri v2
3. The code assigns `undefined` to the `invoke` variable
4. When called, it throws `TypeError: invoke is not a function`

## Affected Code Paths

```mermaid
flowchart TD
    A[App Start] --> B{window.__TAURI__ exists?}
    B -->|Yes| C[tauriAdapter.ts assigns invoke]
    C --> D[invoke = window.__TAURI__.invoke]
    D --> E[invoke is undefined in Tauri v2]
    E --> F[All IPC calls fail]
    F --> G[Dashboard errors]
    F --> H[Settings page hangs]
    F --> I[Ollama not detected]
    F --> J[ComfyUI fallback to fetch]
```

## Fix Options

### Option 1: Use @tauri-apps/api Package (Recommended)

The [`@tauri-apps/api`](package.json:69) package is already installed. Import directly:

```typescript
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
```

**Pros:**
- Official, type-safe API
- Works in both dev and production
- No reliance on global object structure

**Cons:**
- Requires build-time bundling
- Slight bundle size increase

### Option 2: Fix Global API Access

Update the global access pattern:

```typescript
if (typeof window !== 'undefined' && (window as any).__TAURI__) {
    // Tauri v2 structure
    const tauri = (window as any).__TAURI__;
    invoke = tauri.core?.invoke || tauri.invoke;
}
```

**Pros:**
- No import changes needed
- Backward compatible with v1

**Cons:**
- Relies on global object structure
- Less type-safe

## Recommended Fix: Hybrid Approach

Update [`tauriAdapter.ts`](src/renderer/lib/tauriAdapter.ts) with a hybrid approach:

```typescript
// Try package import first, fall back to global, then mock
async function getInvoke() {
  // 1. Try @tauri-apps/api import (for bundled usage)
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke;
  } catch {}
  
  // 2. Try Tauri v2 global (withGlobalTauri: true)
  if (typeof window !== 'undefined' && (window as any).__TAURI__) {
    const tauri = (window as any).__TAURI__;
    if (tauri.core?.invoke) return tauri.core.invoke;
    if (tauri.invoke) return tauri.invoke; // v1 fallback
  }
  
  // 3. Return mock for browser dev
  return async () => { throw new Error('Tauri not available'); };
}
```

## Implementation Steps

### Step 1: Fix tauriAdapter.ts

**File:** [`src/renderer/lib/tauriAdapter.ts`](src/renderer/lib/tauriAdapter.ts)

Changes needed:
1. Update invoke initialization to check `window.__TAURI__.core.invoke`
2. Update listen initialization similarly
3. Add fallback chain: package import → global v2 → global v1 → mock

### Step 2: Update env.d.ts Types

**File:** [`src/renderer/env.d.ts`](src/renderer/env.d.ts:25)

Update the `__TAURI__` type declaration to include v2 structure:

```typescript
__TAURI__?: {
  core?: {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>; // v1
  event?: {
    listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
  };
};
```

### Step 3: Verify main.tsx Initialization

**File:** [`src/renderer/main.tsx`](src/renderer/main.tsx:11)

The current check `window.__TAURI__` will still work, but the adapter needs to be fixed first.

## Files to Modify

| File | Change |
|------|--------|
| `src/renderer/lib/tauriAdapter.ts` | Fix invoke/listen access for Tauri v2 |
| `src/renderer/env.d.ts` | Update type declarations |

## Testing Checklist

After fix:
- [ ] Dashboard loads without errors
- [ ] Settings page renders correctly
- [ ] Notebook shows "Ollama detected" when running
- [ ] ComfyUI models load via IPC (not just fetch fallback)
- [ ] No `invoke is not a function` errors in console

## Why Settings Page Buffers

The Settings page calls multiple IPC methods on load:
- `settings:get` - to load current settings
- `agentController.getServerStatus()` - to check Ollama
- `agentController.validateSystem()` - to validate system
- `comfyUiService.getHealth()` - to check ComfyUI
- `comfyUiService.getAvailableModels()` - to list models

All of these fail silently or throw errors, causing the page to hang while waiting for responses that never come.

## Why Ollama Not Detected

The [`ollamaService.warmupModel()`](src/renderer/lib/ollamaService.ts:220) tries to use `window.electron.invoke`:

```typescript
if (window.electron?.invoke) {
  await window.electron.invoke('ai:ollama_request', {...});
}
```

Since `window.electron.invoke` is broken (it's the tauriAdapter's broken invoke), the call fails. The service then falls back to direct fetch, but the error has already been logged and the UI shows "Ollama not detected".

## Summary

The fix is straightforward: update [`tauriAdapter.ts`](src/renderer/lib/tauriAdapter.ts) to properly access Tauri v2's API structure where `invoke` is at `window.__TAURI__.core.invoke` instead of `window.__TAURI__.invoke`.
