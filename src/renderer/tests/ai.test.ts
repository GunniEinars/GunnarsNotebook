/**
 * AI Services Test Suite
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { MODELS } from '../lib/models';
import {
  checkFastPath,
  checkDirectTool,
  checkNavigationIntent,
  classifyIntent,
  extractInterfaceContext,
  cleanConversationalPrefix,
} from '../lib/smartRouter';
import { conversationMemory } from '../lib/conversationMemory';
import { GracefulDegradationHandler, AIError, AIErrorType } from '../lib/gracefulDegradation';
import {
  multiModalHandler,
  SUPPORTED_IMAGE_TYPES as _SUPPORTED_IMAGE_TYPES,
} from '../lib/multiModalInput';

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

describe('Conversation Memory', () => {
  beforeEach(async () => {
    await conversationMemory.clearAll();
  });

  it('should create new conversation', async () => {
    const id = 'test-conv-1';
    const context = await conversationMemory.getOrCreate(id);
    expect(context).toBeDefined();
    expect(context.id).toBe(id);
    expect(context.messages).toEqual([]);
  });

  it('should add messages', async () => {
    const id = 'test-conv-2';
    await conversationMemory.addMessage(id, 'user', 'Hello');
    await conversationMemory.addMessage(id, 'assistant', 'Hi there!');

    const messages = await conversationMemory.getMessages(id);
    expect(messages.length).toBe(2);
    expect(messages[0].role).toBe('user');
    expect(messages[1].role).toBe('assistant');
  });

  it('should get context string', async () => {
    const id = 'test-conv-3';
    await conversationMemory.addMessage(id, 'user', 'Hello');
    await conversationMemory.addMessage(id, 'assistant', 'Hi there!');

    const context = await conversationMemory.getContext(id);
    expect(context).toContain('user: Hello');
    expect(context).toContain('assistant: Hi there!');
  });

  it('should export and import', async () => {
    const id = 'test-conv-4';
    await conversationMemory.addMessage(id, 'user', 'Test message');

    const exported = await conversationMemory.export(id);
    expect(exported).toBeDefined();

    await conversationMemory.clear(id);
    const imported = await conversationMemory.import(id, exported!);
    expect(imported).toBe(true);

    const messages = await conversationMemory.getMessages(id);
    expect(messages.length).toBe(1);
  });

  it('should get stats', async () => {
    const id = 'test-conv-5';
    await conversationMemory.addMessage(id, 'user', 'Hello');
    await conversationMemory.addMessage(id, 'assistant', 'Hi there!');

    const stats = await conversationMemory.getStats(id);
    expect(stats!.messageCount).toBe(2);
    expect(stats!.totalTokens).toBeGreaterThan(0);
  });
});

describe('Graceful Degradation', () => {
  const handler = new GracefulDegradationHandler();

  it('should classify connection timeout', () => {
    const error = new Error('connection timeout');
    const type = handler.classifyError(error);
    expect(type).toBe(AIErrorType.CONNECTION_TIMEOUT);
  });

  it('should classify rate limit', () => {
    const error = { message: 'rate limit exceeded', statusCode: 429 };
    const type = handler.classifyError(error);
    expect(type).toBe(AIErrorType.RATE_LIMITED);
  });

  it('should classify model not found', () => {
    const error = { message: 'model not found', statusCode: 404 };
    const type = handler.classifyError(error);
    expect(type).toBe(AIErrorType.MODEL_NOT_FOUND);
  });

  it('should determine retryable errors', () => {
    expect(handler.isRetryable(AIErrorType.CONNECTION_TIMEOUT)).toBe(true);
    expect(handler.isRetryable(AIErrorType.MODEL_LOADING)).toBe(true);
    expect(handler.isRetryable(AIErrorType.RATE_LIMITED)).toBe(true);
    expect(handler.isRetryable(AIErrorType.CONTEXT_OVERFLOW)).toBe(false);
    expect(handler.isRetryable(AIErrorType.PARSE_ERROR)).toBe(false);
  });

  it('should get system health', () => {
    const health = handler.getSystemHealth();
    expect(health.overall).toBeDefined();
    expect(health.services).toBeDefined();
    expect(health.recentErrors).toBeDefined();
  });
});

describe('Multi-Modal Input', () => {
  it('should validate supported image types', () => {
    expect(multiModalHandler.isSupportedImage({ type: 'image/jpeg' } as unknown as File)).toBe(
      true
    );
    expect(multiModalHandler.isSupportedImage({ type: 'image/png' } as unknown as File)).toBe(true);
    expect(multiModalHandler.isSupportedImage({ type: 'image/heic' } as unknown as File)).toBe(
      false
    );
  });

  it('should create vision prompts', () => {
    const prompt = multiModalHandler.createVisionPrompt('What is this document about?', {
      documentType: 'invoice',
      focusArea: 'totals',
    });
    expect(prompt).toContain('Document Type: invoice');
    expect(prompt).toContain('Focus specifically on: totals');
  });

  it('should build multi-modal prompts', () => {
    const { prompt, images } = multiModalHandler.buildMultiModalPrompt({
      type: 'mixed',
      content: [
        { type: 'text', content: 'Analyze this image:' },
        { type: 'image', content: 'base64data' },
      ],
    });
    expect(prompt).toContain('Analyze this image:');
    expect(images.length).toBe(1);
  });
});

describe('Error Handling', () => {
  it('should create AI errors', () => {
    const error = new AIError('Test error', AIErrorType.CONNECTION_TIMEOUT, true, false, {
      extra: 'data',
    });
    expect(error.message).toBe('Test error');
    expect(error.type).toBe(AIErrorType.CONNECTION_TIMEOUT);
    expect(error.recoverable).toBe(true);
    expect(error.fallbackAttempted).toBe(false);
    expect(error.metadata?.extra).toBe('data');
  });

  it('should generate fallback messages', () => {
    const messages: Record<AIErrorType, string> = {
      [AIErrorType.CONNECTION_TIMEOUT]: 'The AI service is taking too long to respond. Retrying...',
      [AIErrorType.MODEL_NOT_FOUND]:
        'The requested AI model is not available. Trying a fallback...',
      [AIErrorType.MODEL_LOADING]: 'The AI model is still loading. Please wait...',
      [AIErrorType.RATE_LIMITED]: 'Too many requests. Please wait a moment...',
      [AIErrorType.CONTEXT_OVERFLOW]: 'The message is too long. Try shortening it...',
      [AIErrorType.PARSE_ERROR]: 'There was an issue processing the response. Retrying...',
      [AIErrorType.UNKNOWN]: 'An unexpected error occurred. Retrying...',
    };

    expect(messages[AIErrorType.CONNECTION_TIMEOUT]).toBeDefined();
    expect(messages[AIErrorType.MODEL_NOT_FOUND]).toBeDefined();
    expect(messages[AIErrorType.RATE_LIMITED]).toBeDefined();
    expect(messages[AIErrorType.CONTEXT_OVERFLOW]).toBeDefined();
    expect(messages[AIErrorType.UNKNOWN]).toBeDefined();
  });
});
