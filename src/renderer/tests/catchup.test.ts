/**
 * CatchUp Routing and Handler Tests
 *
 * Automated verification of dual-profile CatchUp architecture.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock dependencies
vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: vi.fn().mockResolvedValue({
      content:
        '```action\n{"tool": "create_task", "args": {"title": "Test Task", "priority": "high"}}\n```',
    }),
    isConfigured: vi.fn().mockReturnValue(true),
  },
}));

vi.mock('../lib/openRouterService', () => ({
  openRouterService: {
    isConfigured: vi.fn().mockReturnValue(true),
    chat: vi.fn().mockResolvedValue({
      response:
        '```action\n{"tool": "create_task", "args": {"title": "Cloud Task", "priority": "high"}}\n```\n```action\n{"tool": "create_note", "args": {"title": "Meeting Notes", "content": "Test content"}}\n```',
    }),
  },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const svc = {
    chat: vi.fn().mockResolvedValue({
      response:
        '```action\n{"tool": "create_task", "args": {"title": "Cloud Task", "priority": "high"}}\n```\n```action\n{"tool": "create_note", "args": {"title": "Meeting Notes", "content": "Test content"}}\n```',
      model: 'test-model',
    }),
    isConfigured: vi.fn().mockReturnValue(true),
    getModel: vi.fn().mockReturnValue('test-model'),
    getProviderName: vi.fn().mockReturnValue('openrouter'),
  };
  return {
    getCloudService: vi.fn(() => svc),
    getCloudServiceWithFallback: vi.fn(() => svc),
    createCloudServiceFor: vi.fn(() => svc),
  };
});

vi.mock('../lib/toolExecutor', () => ({
  toolExecutor: {
    execute: vi.fn().mockResolvedValue({ success: true }),
  },
}));

import { routeCatchUp, LOCAL_CATCHUP_POLICY, CLOUD_CATCHUP_POLICY } from '../lib/catchup';
import { LocalCatchUpHandler } from '../lib/catchup/LocalCatchUpHandler';
import { CloudCatchUpHandler } from '../lib/catchup/CloudCatchUpHandler';
import { mintTestTurnAuthorization } from './helpers/testCloudAuthorization';

describe('CatchUp Routing', () => {
  describe('routeCatchUp', () => {
    it('should route to local when provider is ollama', () => {
      const result = routeCatchUp('ollama', 1000);

      expect(result.mode).toBe('local');
      expect(result.policy.mode).toBe('local');
      expect(result.reason).toContain('local');
    });

    it('should route to cloud when provider is openrouter', () => {
      const result = routeCatchUp('openrouter', 1000);

      expect(result.mode).toBe('cloud');
      expect(result.policy.mode).toBe('cloud');
    });

    it('should route to local for hybrid with tiny content', () => {
      const result = routeCatchUp('hybrid', 400);

      expect(result.mode).toBe('local');
      expect(result.reason).toContain('tiny content');
    });

    it('should route to cloud for hybrid with content over 500 chars', () => {
      const result = routeCatchUp('hybrid', 3000);

      expect(result.mode).toBe('cloud');
      expect(result.reason).toContain('> 500 chars');
    });
  });

  describe('LOCAL_CATCHUP_POLICY', () => {
    it('should have correct limits for local mode', () => {
      expect(LOCAL_CATCHUP_POLICY.maxInputChars).toBe(8000);
      expect(LOCAL_CATCHUP_POLICY.maxActions).toBe(10);
      expect(LOCAL_CATCHUP_POLICY.extractionMode).toBe('prioritized');
      expect(LOCAL_CATCHUP_POLICY.continuationSupported).toBe(false);
    });
  });

  describe('CLOUD_CATCHUP_POLICY', () => {
    it('should have correct limits for cloud mode', () => {
      expect(CLOUD_CATCHUP_POLICY.maxInputChars).toBe(50000);
      expect(CLOUD_CATCHUP_POLICY.maxActions).toBe(Infinity);
      expect(CLOUD_CATCHUP_POLICY.extractionMode).toBe('exhaustive');
      expect(CLOUD_CATCHUP_POLICY.allowSummary).toBe(true);
    });
  });

  describe('LocalCatchUpHandler', () => {
    it('should truncate input exceeding maxInputChars', async () => {
      const handler = new LocalCatchUpHandler();

      // Create input that's longer than the 8000-char local budget
      const longContent = 'x'.repeat(9000);
      const input = { content: longContent };

      const result = await handler.execute(input);

      expect(result.truncated).toBe(true);
      expect(result.truncationReason).toContain('8000');
    });

    it('should extract items from response', async () => {
      const handler = new LocalCatchUpHandler();
      const input = { content: 'Test catch-up content with a task to do something urgent.' };

      const result = await handler.execute(input);

      expect(result.mode).toBe('local');
      expect(result.items.length).toBeGreaterThan(0);
      expect(result.items[0].type).toBe('task');
    });
  });

  describe('CloudCatchUpHandler', () => {
    it('should handle large input', async () => {
      const handler = new CloudCatchUpHandler();

      // Create input that's within 50K limit
      const content = 'x'.repeat(10000);
      const input = {
        content,
        authorization: await mintTestTurnAuthorization({ projectId: null }),
      };

      const result = await handler.execute(input);

      expect(result.truncated).toBe(false);
      expect(result.mode).toBe('cloud');
    });

    it('should extract multiple item types', async () => {
      const handler = new CloudCatchUpHandler();
      const input = {
        content: 'We discussed the project timeline and made decisions about budget allocation.',
        authorization: await mintTestTurnAuthorization({ projectId: null }),
      };

      const result = await handler.execute(input);

      expect(result.mode).toBe('cloud');
      expect(result.items.length).toBeGreaterThan(0);
    });
  });
});
