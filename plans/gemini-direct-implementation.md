# Gemini Direct Implementation Plan

## 1. Architecture Overview

### Current State
```
AI Provider Mode:          Cloud Service (hardcoded):
┌─────────────┐            ┌──────────────────┐
│ ollama      │            │ (not used)       │
│ hybrid      │ ────────► │ openRouterService│
│ openrouter  │            │ (google/gemini)  │
└─────────────┘            └──────────────────┘
```

### Target State
```
AI Provider Mode:         Cloud Provider Selection:
┌─────────────┐           ┌──────────────────────┐
│ ollama      │           │ (not used)          │
│ hybrid      │ ────────► │ gemini  │ openrouter│
│ openrouter  │           │         └───────────┘
└─────────────┘           └──────────────────────┘
                          (configurable)
```

### Design Principles
1. **Provider Abstraction**: Create a unified interface for cloud services
2. **Minimal Code Changes**: Adapter pattern allows gradual migration
3. **Backward Compatibility**: OpenRouter remains default if no selection made
4. **Single Source of Truth**: `cloudProvider` in settings store

---

## 2. Implementation Steps

### Step 1: Add cloudProvider to Settings Store
**File**: `src/renderer/store/useAiSettingsStore.ts`

```typescript
// Add to AiSettings interface:
cloudProvider: 'gemini' | 'openrouter';

// Add to AI_SETTINGS_DEFAULTS:
cloudProvider: 'openrouter', // Default to existing behavior
```

**Migration**: Version bump to 6 for new field.

---

### Step 2: Create Gemini Service
**File**: `src/renderer/lib/geminiService.ts` (NEW)

Mirrors `openRouterService` interface:
- `chat(prompt, systemPrompt, options)` → returns `{ response, model, toolCalls, usage }`
- `streamChat(messages, options)` → AsyncGenerator<string>
- `setApiKey(key)`, `setModel(model)`, `getModel()`, `isConfigured()`

**Key Differences from OpenRouter**:
- Base URL: `https://generativelanguage.googleapis.com/v1beta`
- Auth: API key via `x-goog-api-key` header
- Model format: `gemini-2.0-flash-exp` (not `google/gemini-2.5-flash-lite`)

---

### Step 3: Create Provider Factory
**File**: `src/renderer/lib/cloudProviderFactory.ts` (NEW)

```typescript
import { openRouterService } from './openRouterService';
import { geminiService } from './geminiService';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

// Unified cloud service interface
interface CloudService {
  chat(prompt: string, systemPrompt?: string, options?: any): Promise<any>;
  streamChat(messages: Array<{role: string; content: string}>, options?: any): AsyncGenerator<string>;
  isConfigured(): boolean;
  getModel(): string;
  setApiKey(key: string): void;
  setModel(model: string): void;
}

// Returns the selected cloud service
export function getCloudService(): CloudService {
  const { cloudProvider } = useAiSettingsStore.getState();
  
  if (cloudProvider === 'gemini') {
    return geminiService;
  }
  return openRouterService; // default
}
```

---

### Step 4: Update agentController.ts
**Files**: Replace all `openRouterService` references for cloud with `getCloudService()`

Locations to update (based on search results):
- Line 23: `import { openRouterService }`
- Line 656: `forceOpenRouter` check
- Line 657: `hybridHeavyToCloud` check
- Line 855: `canFallback` check
- Line 896: `forceCloud` branch
- Lines 900, 916, 974, 1038: `openRouterService.streamChat()`

**Pattern Change**:
```typescript
// BEFORE
const forceOpenRouter = aiProvider === 'openrouter' && openRouterService.isConfigured();

// AFTER
const useCloud = (aiProvider === 'openrouter' || aiProvider === 'hybrid') && getCloudService().isConfigured();
const cloudService = getCloudService();
```

---

### Step 5: Update CloudCatchUpHandler.ts
**File**: `src/renderer/lib/catchup/CloudCatchUpHandler.ts`

Replace direct `openRouterService` import with factory:
```typescript
// BEFORE
import { openRouterService } from '../openRouterService';
// ...
const response = await openRouterService.chat(...)

// AFTER
import { getCloudService } from '../cloudProviderFactory';
// ...
const cloudService = getCloudService();
const response = await cloudService.chat(...)
```

---

### Step 6: Update catchup/index.ts
**File**: `src/renderer/lib/catchup/index.ts`

Replace `openRouterService.isConfigured()` with factory:
```typescript
import { getCloudService } from '../cloudProviderFactory';
// ...
const hasCloudConfigured = getCloudService().isConfigured();
```

---

### Step 7: Update Settings UI
**File**: `src/renderer/pages/Settings.tsx`

Add cloud provider selector between "AI Provider" and "OpenRouter API Key":

```tsx
// Add state
const [cloudProvider, setCloudProvider] = useState<'gemini' | 'openrouter'>('openrouter');

// Add UI after AI Provider selector (line ~484)
{(aiProvider === 'openrouter' || aiProvider === 'hybrid') && (
  <div className="grid gap-2 max-w-xs mt-3">
    <Label>Cloud Provider</Label>
    <Select 
      value={cloudProvider} 
      onValueChange={(v) => setCloudProvider(v as 'gemini' | 'openrouter')}
    >
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="openrouter">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4" />
            <span>OpenRouter (Google Gemini)</span>
          </div>
        </SelectItem>
        <SelectItem value="gemini">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4" />
            <span>Google Gemini Direct</span>
          </div>
        </SelectItem>
      </SelectContent>
    </Select>
  </div>
)}

// Update save logic (line ~295) to include cloudProvider
aiSettingsStore.updateSettings({ ...aiDraft, aiProvider, cloudProvider });
```

**Note**: When `cloudProvider === 'gemini'`, we need a separate API key input (Google AI Studio). For simplicity, we can reuse the OpenRouter API key field OR add a separate one. Recommendation: Add separate "Google Gemini API Key" field that shows conditionally.

---

### Step 8: Add Gemini API Key to Settings
**File**: `src/renderer/pages/Settings.tsx`

Add state:
```typescript
const [geminiApiKey, setGeminiApiKey] = useState('');
```

Add conditional UI after Cloud Provider selector:
```tsx
{cloudProvider === 'gemini' && (
  <div>
    <Label htmlFor="geminiApiKey" className="text-xs mb-1 block">Google Gemini API Key</Label>
    <Input
      id="geminiApiKey"
      type="password"
      value={geminiApiKey}
      onChange={(e) => setGeminiApiKey(e.target.value)}
      placeholder="AIza..."
      className="h-8 text-xs"
    />
  </div>
)}
```

Update save logic to configure both services:
```typescript
// Configure cloud service based on selection
if (cloudProvider === 'gemini' && geminiApiKey) {
  const { geminiService } = await import('../lib/geminiService');
  geminiService.setApiKey(geminiApiKey);
} else if ((aiProvider === 'openrouter' || aiProvider === 'hybrid') && openRouterApiKey) {
  const { openRouterService } = await import('../lib/openRouterService');
  openRouterService.setApiKey(openRouterApiKey);
}
```

---

## 3. Files to Modify Summary

| # | File | Change Type | Lines |
|---|------|-------------|-------|
| 1 | `src/renderer/store/useAiSettingsStore.ts` | Modify | Add `cloudProvider` field |
| 2 | `src/renderer/lib/geminiService.ts` | **NEW** | Create Gemini API client |
| 3 | `src/renderer/lib/cloudProviderFactory.ts` | **NEW** | Provider abstraction layer |
| 4 | `src/renderer/lib/agentController.ts` | Modify | Replace `openRouterService` calls |
| 5 | `src/renderer/lib/catchup/CloudCatchUpHandler.ts` | Modify | Use factory |
| 6 | `src/renderer/lib/catchup/index.ts` | Modify | Use factory |
| 7 | `src/renderer/pages/Settings.tsx` | Modify | Add cloud provider UI |

---

## 4. Verification Checklist

- [ ] `geminiService.ts` implements same interface as `openRouterService`
- [ ] Factory returns correct service based on `cloudProvider` setting
- [ ] Settings UI allows selecting between OpenRouter and Gemini Direct
- [ ] Both API keys can be stored and configured
- [ ] All cloud routes use factory (no direct `openRouterService` for cloud)
- [ ] Hybrid mode routes to selected cloud provider
- [ ] OpenRouter mode routes to selected cloud provider
- [ ] Migration preserves existing OpenRouter users (default to `openrouter`)

---

## 5. Mermaid Diagram: Architecture

```mermaid
graph TD
    A[User Message] --> B{aiProvider}
    B -->|ollama| C[ollamaService]
    B -->|hybrid| D{hasInlineDocContext?}
    B -->|openrouter| E[Cloud Path]
    
    D -->|yes| F[Cloud Path]
    D -->|no| C
    
    F --> G[cloudProviderFactory]
    G --> H{cloudProvider}
    H -->|openrouter| I[openRouterService]
    H -->|gemini| J[geminiService]
    
    C --> K[Response]
    I --> K
    J --> K
    
    style G fill:#f9f,stroke:#333
    style H fill:#ff9,stroke:#333
```
