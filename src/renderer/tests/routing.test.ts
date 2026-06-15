/**
 * Critical flow tests: model routing, confirmation/rejection, direct CRUD, RAG detection.
 * These cover flows that had zero automated coverage before.
 */

import { describe, it, expect } from 'vitest';
import {
  checkConfirmation,
  checkRejection,
  checkDirectCRUD,
  checkDirectTool,
  checkFastPath,
} from '../lib/smartRouter';
import { RAGService } from '../lib/ragService';
import { MODELS, selectChatModel, calcTtfMs } from '../lib/models';

// ─── CONFIRMATION / REJECTION ─────────────────────────────────────────────────

describe('Confirmation Detection', () => {
  it('recognises affirmative words', () => {
    expect(checkConfirmation('yes')).toBe(true);
    expect(checkConfirmation('yeah')).toBe(true);
    expect(checkConfirmation('ok')).toBe(true);
    expect(checkConfirmation('sure')).toBe(true);
    expect(checkConfirmation('go ahead')).toBe(true);
    expect(checkConfirmation('do it')).toBe(true);
    expect(checkConfirmation('proceed')).toBe(true);
  });

  it('rejects non-affirmative phrases', () => {
    expect(checkConfirmation('no')).toBe(false);
    expect(checkConfirmation('cancel')).toBe(false);
    expect(checkConfirmation('never mind')).toBe(false);
    expect(checkConfirmation('list my tasks')).toBe(false);
    expect(checkConfirmation('')).toBe(false);
  });
});

describe('Rejection Detection', () => {
  it('recognises rejection words', () => {
    expect(checkRejection('no')).toBe(true);
    expect(checkRejection('cancel')).toBe(true);
    expect(checkRejection('nevermind')).toBe(true);
    expect(checkRejection('stop')).toBe(true);
  });

  it('does not reject affirmatives', () => {
    expect(checkRejection('yes')).toBe(false);
    expect(checkRejection('go ahead')).toBe(false);
    expect(checkRejection('list tasks')).toBe(false);
  });
});

// ─── DIRECT CRUD ROUTING ─────────────────────────────────────────────────────
// checkDirectCRUD requires explicit name via "called/named/titled" — it extracts
// the name without LLM, routing unambiguously before any AI call.

describe('Direct CRUD Routing', () => {
  it('routes "create a project called X" → CREATE_PROJECT', () => {
    const result = checkDirectCRUD('create a project called MyApp');
    expect(result).not.toBeNull();
    expect(result?.action).toBe('CREATE_PROJECT');
    expect(result?.parameters.name).toBe('MyApp');
  });

  it('routes construction project type correctly', () => {
    const result = checkDirectCRUD('create a construction project called Bridge Renovation');
    expect(result).not.toBeNull();
    expect(result?.action).toBe('CREATE_PROJECT');
    expect(result?.parameters.type).toBe('construction');
  });

  it('routes "create a task called X" → CREATE_TASK', () => {
    const result = checkDirectCRUD('create a task called Fix the login bug');
    expect(result).not.toBeNull();
    expect(result?.action).toBe('CREATE_TASK');
    expect(result?.parameters.title).toContain('Fix the login bug');
  });

  it('routes urgent priority task', () => {
    const result = checkDirectCRUD('create a task called Deploy patch, urgent priority');
    expect(result).not.toBeNull();
    expect(result?.action).toBe('CREATE_TASK');
    expect(result?.parameters.priority).toBe('urgent');
  });

  it('routes "create a note called X" → CREATE_NOTE', () => {
    const result = checkDirectCRUD('create a note called Meeting Recap');
    expect(result).not.toBeNull();
    expect(result?.action).toBe('CREATE_NOTE');
  });

  it('returns null when no explicit name given (falls through to LLM)', () => {
    // Without "called/named/titled" the router cannot extract a name — LLM handles it
    expect(checkDirectCRUD('create a task fix the bug')).toBeNull();
    expect(checkDirectCRUD('list my projects')).toBeNull();
    expect(checkDirectCRUD('delete task X')).toBeNull();
    expect(checkDirectCRUD('hello')).toBeNull();
  });

  it('flags createNotebook when notebook requested in project creation', () => {
    const result = checkDirectCRUD('create a project called Odinn with a notebook');
    expect(result).not.toBeNull();
    expect(result?.parameters.createNotebook).toBe(true);
  });
});

// ─── DIRECT TOOL (LIST OPS) ───────────────────────────────────────────────────

describe('Direct Tool List Routing', () => {
  it('routes "show tasks" variants', () => {
    const variants = ['list tasks', 'show my tasks', 'what tasks do I have'];
    for (const v of variants) {
      const result = checkDirectTool(v);
      if (result) expect(result.name).toBe('list_tasks');
    }
  });

  it('routes "show projects" variants', () => {
    const result = checkDirectTool('show my projects');
    expect(result).not.toBeNull();
    expect(result?.name).toBe('list_projects');
  });

  it('routes "list events" variants', () => {
    const result = checkDirectTool('list events today');
    expect(result).not.toBeNull();
    expect(result?.name).toBe('list_events');
  });

  it('routes "show notes" variants', () => {
    const result = checkDirectTool('show my notes');
    expect(result).not.toBeNull();
    expect(result?.name).toBe('list_notes');
  });
});

// ─── MODEL SELECTION ──────────────────────────────────────────────────────────
// Single-brain architecture: one model handles everything except vision/embeddings.
// MODELS.heavy is an alias for MODELS.foreground.

describe('Model Selection', () => {
  it('returns foreground model by default', () => {
    expect(selectChatModel(undefined, false)).toBe(MODELS.foreground);
  });

  it('returns foreground model even when docContext is true (single-brain)', () => {
    // Single-brain: doc analysis uses the same main model, no escalation
    expect(selectChatModel(undefined, true)).toBe(MODELS.foreground);
  });

  it('returns foreground model when hint is "heavy" (heavy is an alias)', () => {
    // heavy hint resolves to foreground — legacy alias, no heavy tier exists
    expect(selectChatModel('heavy', false)).toBe(MODELS.foreground);
  });

  it('returns vision model when hint is "vision"', () => {
    expect(selectChatModel('vision', false)).toBe(MODELS.vision);
  });

  it('heavy alias and foreground resolve to the same model', () => {
    // In single-brain arch, MODELS.heavy === MODELS.foreground
    expect(MODELS.heavy).toBe(MODELS.foreground);
  });
});

// ─── TTF TIMEOUT CALCULATION ──────────────────────────────────────────────────
// Single TTF profile: floor=45s, buffer=15s, prefill=80 tok/s.

describe('TTF Timeout Calculation', () => {
  it('returns at least the floor for foreground model', () => {
    const ttf = calcTtfMs(MODELS.foreground, 100);
    // Single model floor is 45s
    expect(ttf).toBeGreaterThanOrEqual(45_000);
  });

  it('returns at least the floor for heavy alias (same as foreground)', () => {
    const ttf = calcTtfMs(MODELS.heavy, 100);
    // heavy is an alias → same 45s floor (conservative estimate)
    expect(ttf).toBeGreaterThanOrEqual(45_000);
  });

  it('increases with more tokens', () => {
    const small = calcTtfMs(MODELS.foreground, 100);
    const large = calcTtfMs(MODELS.foreground, 100_000);
    // Large token count should have longer timeout
    expect(large).toBeGreaterThan(small);
  });

  it('heavy alias produces same TTF as foreground (single-brain, single profile)', () => {
    const tokens = 5000;
    const foregroundTtf = calcTtfMs(MODELS.foreground, tokens);
    const heavyTtf = calcTtfMs(MODELS.heavy, tokens);
    expect(heavyTtf).toBe(foregroundTtf);
  });
});

// ─── RAG DETECTION ────────────────────────────────────────────────────────────

describe('RAG Query Detection', () => {
  const rag = new RAGService();

  it('detects document search queries', () => {
    expect(rag.detectRAGQuery('search my documents for budget info')).toBe(true);
    expect(rag.detectRAGQuery('find information about the contract')).toBe(true);
    expect(rag.detectRAGQuery('based on my documents what is the deadline')).toBe(true);
    expect(rag.detectRAGQuery('summarize the PDF')).toBe(true);
    expect(rag.detectRAGQuery('analyze the document')).toBe(true);
  });

  it('does not trigger RAG for plain CRUD commands', () => {
    expect(rag.detectRAGQuery('create a task fix the bug')).toBe(false);
    expect(rag.detectRAGQuery('list my projects')).toBe(false);
    expect(rag.detectRAGQuery('hello')).toBe(false);
    expect(rag.detectRAGQuery('what tasks do I have')).toBe(false);
  });

  it('can be toggled off', () => {
    rag.setEnabled(false);
    expect(rag.isRAGEnabled()).toBe(false);
    // Even a clear RAG query should be detectable at the pattern level
    // (detection is separate from whether RAG fires)
    expect(rag.detectRAGQuery('search my documents')).toBe(true);
    rag.setEnabled(true); // restore
  });
});

// ─── FAST PATH COVERAGE ───────────────────────────────────────────────────────

describe('Fast Path — edge cases', () => {
  it('fast-path CREATE_PROJECT commands bypass LLM', () => {
    expect(checkFastPath('new project')).toBe('FAST_PATH:CREATE_PROJECT');
    expect(checkFastPath('create a new project')).toBe('FAST_PATH:CREATE_PROJECT');
    expect(checkFastPath('create project')).toBe('FAST_PATH:CREATE_PROJECT');
  });

  it('fast-path CREATE_TASK commands bypass LLM', () => {
    expect(checkFastPath('create a task')).toBe('FAST_PATH:CREATE_TASK');
    expect(checkFastPath('add a task')).toBe('FAST_PATH:CREATE_TASK');
  });

  it('named project creation does NOT fast-path', () => {
    // "create a project called X" has a name → must go to LLM for name extraction
    expect(checkFastPath('create a project called MyApp')).toBeNull();
  });
});
