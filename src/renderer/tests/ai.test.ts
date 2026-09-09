/**
 * AI Services Test Suite
 */

import { describe, it, expect } from 'vitest';
import { MODELS } from '../lib/models';
import {
  checkFastPath,
  checkDirectTool,
  checkNavigationIntent,
  classifyIntent,
  extractInterfaceContext,
  cleanConversationalPrefix,
} from '../lib/smartRouter';

describe('Models Configuration', () => {
  it('should have all required models defined', () => {
    // Single-brain: foreground owns all text; heavy is an alias for foreground; specialists remain
    expect(MODELS.foreground).toBeDefined();
    expect(MODELS.heavy).toBeDefined();
    expect(MODELS.vision).toBeDefined();
    expect(MODELS.ocr).toBeDefined();
    expect(MODELS.embedding).toBeDefined();
  });

  it('should have valid model formats', () => {
    // Model names can include uppercase (e.g. quantisation suffix _K_M) and underscores
    const validModelName = /^[a-zA-Z0-9:._\-/]+$/;
    expect(MODELS.foreground).toMatch(validModelName);
    expect(MODELS.heavy).toMatch(validModelName);
    expect(MODELS.vision).toMatch(validModelName);
    expect(MODELS.ocr).toMatch(validModelName);
    expect(MODELS.embedding).toMatch(validModelName);
  });
});

describe('Smart Router - Fast Path', () => {
  it('should identify greetings instantly', () => {
    // Patterns defined in smartRouter.ts identityPatterns — 'howdy' is not registered
    const greetings = ['hello', 'hi', 'hey', 'good morning'];
    for (const greeting of greetings) {
      const result = checkFastPath(greeting);
      expect(result).not.toBeNull();
    }
  });

  it('should return null for unregistered greetings', () => {
    // 'howdy' has no pattern — should fall through to LLM
    expect(checkFastPath('howdy')).toBeNull();
  });

  it('should identify thanks instantly', () => {
    const thanks = ['thanks', 'thank you'];
    for (const thank of thanks) {
      const result = checkFastPath(thank);
      expect(result).not.toBeNull();
    }
  });

  it('should return null for unrecognised phrases', () => {
    // 'appreciate it' is not in fast-path patterns
    expect(checkFastPath('appreciate it')).toBeNull();
  });

  // "who are you" never reaches the model, so this hardcoded answer IS Atlas's
  // identity as far as the user is concerned. It used to say "I'm your AI
  // assistant", which is why the name never surfaced.
  it('answers "who are you" as Atlas, naming the app', () => {
    const result = checkFastPath('who are you?');
    expect(result).not.toBeNull();
    expect(result).toContain('Atlas');
    expect(result).toContain('Gunnars Notebook');
  });

  it('answers "what can you do" with the registers it actually owns', () => {
    const result = checkFastPath('what can you do?');
    expect(result).not.toBeNull();
    expect(result?.toLowerCase()).toContain('tasks');
    expect(result).toContain('RFIs');
    expect(result?.toLowerCase()).toContain('change orders');
  });
});

describe('Smart Router - Direct Tool', () => {
  it('should identify calendar list requests', () => {
    const result = checkDirectTool('list events today');
    expect(result).not.toBeNull();
    expect(result?.name).toBe('list_events');
  });

  it('should identify task list requests', () => {
    const result = checkDirectTool('list my tasks');
    expect(result).not.toBeNull();
    expect(result?.name).toBe('list_tasks');
  });

  it('should identify project list requests', () => {
    const result = checkDirectTool('show my projects');
    expect(result).not.toBeNull();
    expect(result?.name).toBe('list_projects');
  });
});

describe('Smart Router - Navigation', () => {
  it('should identify navigation to dashboard', () => {
    const result = checkNavigationIntent('go to dashboard');
    expect(result).not.toBeNull();
    expect(result?.path).toBe('/');
  });

  it('should identify navigation to calendar', () => {
    const result = checkNavigationIntent('show calendar');
    expect(result).not.toBeNull();
    expect(result?.path).toBe('/calendar');
  });

  it('should identify navigation to projects', () => {
    const result = checkNavigationIntent('view projects');
    expect(result).not.toBeNull();
    expect(result?.path).toBe('/projects');
  });
});

describe('Smart Router - Helpers', () => {
  it('should extract interface context', () => {
    const result = extractInterfaceContext('[Notebook Mode] analyze this');
    expect(result.interfaceContext).toBe('notebook');
    expect(result.cleanInput).toBe('analyze this');
  });

  it('should clean conversational prefix', () => {
    expect(cleanConversationalPrefix('please create a task')).toBe('create a task');
    // The function strips only ONE leading prefix word per call (regex applies once)
    // 'ok great show projects' → strips 'ok' → 'great show projects'
    expect(cleanConversationalPrefix('ok great show projects')).toBe('great show projects');
    expect(cleanConversationalPrefix('ok show projects')).toBe('show projects');
    expect(cleanConversationalPrefix('okay list tasks')).toBe('list tasks');
  });
});

describe('Smart Router - Intent Classification', () => {
  it('should classify tool intent for CRUD', () => {
    const result = classifyIntent('create a new project');
    expect(result.tier).toBe('tool');
  });

  it('should classify document intent for notebook', () => {
    const result = classifyIntent('[Notebook Mode] summarize this document');
    expect(result.tier).toBe('document');
  });
});
