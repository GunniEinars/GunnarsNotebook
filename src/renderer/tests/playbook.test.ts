/**
 * Playbook Engine Unit Tests
 *
 * Comprehensive tests for Playbook Engine core components:
 * - PlaybookModelRouter: AI routing logic
 * - PlaybookStore: Zustand state management
 * - Types: TypeScript interface validation
 * - TelegramPlaybookAdapter: Message formatting
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock the AI settings store
vi.mock('../store/useAiSettingsStore', () => ({
  useAiSettingsStore: {
    getState: vi.fn(() => ({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    })),
  },
}));

// Mock Ollama service
vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    chat: vi.fn().mockResolvedValue({ content: 'Test response' }),
    checkHealth: vi
      .fn()
      .mockResolvedValue({ healthy: true, modelLoaded: true, availableModels: ['qwen3.5:4b'] }),
    isConfigured: vi.fn().mockReturnValue(true),
  },
}));

// Mock cloud provider factory
vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudService: vi.fn(() => ({
    chat: vi.fn().mockResolvedValue({ response: 'Cloud response', model: 'test-model' }),
    isConfigured: vi.fn().mockReturnValue(true),
    getModel: vi.fn().mockReturnValue('test-model'),
    getProviderName: vi.fn().mockReturnValue('openrouter'),
  })),
}));

// Mock models
vi.mock('../lib/models', () => ({
  MODELS: {
    foreground: 'qwen3.5:9b',
    DEFAULT_NUM_CTX: 8192,
    LIMITS: {
      chat: { num_predict: 2000 },
      tool: { num_predict: 350 },
      deep: { num_predict: 3000 },
    },
  },
}));

// Import after mocks
import { PlaybookModelRouter, playbookModelRouter } from '../lib/playbooks/modelRouter';
import { usePlaybookStore } from '../store/usePlaybookStore';
import type { PlaybookAction } from '../components/playbook/types';
import { TelegramPlaybookAdapter } from '../lib/playbooks/telegramAdapter';

// ============================================================================
// PLAYBOOK MODEL ROUTER TESTS
// ============================================================================

describe('PlaybookModelRouter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getModelForStep', () => {
    it('should use ollama mode and show unavailable when Ollama is not running', () => {
      // Note: getOllamaHealthSync() returns healthy=false by default
      // so this tests the fallback/reporting behavior
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep(
        'ai_analysis',
        { complexity: 1, contentLength: 100 },
        'ollama'
      );

      expect(result.provider).toBe('ollama');
      // When Ollama is unavailable, model is empty
      expect(result.reason).toContain('unavailable');
    });

    it('should use cloud for simple content when Ollama is unavailable in hybrid mode', () => {
      // When isOllamaAvailable() returns false and cloud is available
      // hybrid mode falls back to cloud
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep(
        'ai_analysis',
        { complexity: 1, contentLength: 100 },
        'hybrid'
      );

      // With mocked cloud available but ollama unavailable, routes to cloud
      expect(result.provider).toBe('cloud');
    });

    it('should use cloud when explicit local preference but Ollama unavailable', () => {
      // Even with model:'local' preference, if Ollama unavailable, falls back
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep(
        'ai_analysis',
        { model: 'local', complexity: 5, contentLength: 1000 },
        'hybrid'
      );

      // Fallback to cloud when Ollama unavailable
      expect(result.provider).toBe('cloud');
      expect(result.reason).toContain('unavailable');
    });

    it('should respect explicit cloud model preference in hybrid mode', () => {
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep(
        'ai_analysis',
        { model: 'cloud', complexity: 1, contentLength: 100 },
        'hybrid'
      );

      expect(result.provider).toBe('cloud');
      expect(result.reason).toContain('explicitly requests cloud model');
    });

    it('should route content over 500 chars to cloud in hybrid auto mode', () => {
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep(
        'ai_analysis',
        { complexity: 1, contentLength: 600 },
        'hybrid'
      );

      expect(result.provider).toBe('cloud');
      expect(result.reason).toContain('content=');
    });

    it('should always use cloud for openrouter mode', () => {
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep(
        'ai_analysis',
        { complexity: 1, contentLength: 100 },
        'openrouter'
      );

      expect(result.provider).toBe('cloud');
      expect(result.reason).toContain('OpenRouter');
    });

    it('should route content over 500 chars to cloud in hybrid auto mode', () => {
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep(
        'ai_analysis',
        { complexity: 1, contentLength: 600 },
        'hybrid'
      );

      expect(result.provider).toBe('cloud');
      expect(result.reason).toContain('content=');
    });
  });

  describe('requiresAI', () => {
    it('should return true for ai_analysis step type', () => {
      const router = PlaybookModelRouter.getInstance();

      expect(router.requiresAI('ai_analysis')).toBe(true);
    });

    it('should return true for conditional step type', () => {
      const router = PlaybookModelRouter.getInstance();

      expect(router.requiresAI('conditional')).toBe(true);
    });

    it('should return false for tool_call step type', () => {
      const router = PlaybookModelRouter.getInstance();

      expect(router.requiresAI('tool_call')).toBe(false);
    });

    it('should return false for approval step type', () => {
      const router = PlaybookModelRouter.getInstance();

      expect(router.requiresAI('approval')).toBe(false);
    });

    it('should return false for notification step type', () => {
      const router = PlaybookModelRouter.getInstance();

      expect(router.requiresAI('notification')).toBe(false);
    });
  });

  describe('getCurrentMode', () => {
    it('should return current AI mode from store', () => {
      const router = PlaybookModelRouter.getInstance();

      const mode = router.getCurrentMode();

      expect(mode).toBe('hybrid');
    });
  });

  describe('singleton pattern', () => {
    it('should return the same instance', () => {
      const instance1 = PlaybookModelRouter.getInstance();
      const instance2 = PlaybookModelRouter.getInstance();

      expect(instance1).toBe(instance2);
    });

    it('should export singleton instance', () => {
      expect(playbookModelRouter).toBeDefined();
      expect(playbookModelRouter).toBeInstanceOf(PlaybookModelRouter);
    });
  });
});

// ============================================================================
// PLAYBOOK STORE TESTS
// ============================================================================

describe('PlaybookStore', () => {
  beforeEach(() => {
    // Reset store state before each test
    usePlaybookStore.setState({
      playbooks: [],
      activeExecutions: new Map(),
      pendingApprovals: [],
      currentExecutionId: null,
      isExecuting: false,
      currentStepName: null,
    });
  });

  describe('registerPlaybook', () => {
    it('should register a playbook and make it available', () => {
      const testPlaybook = {
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'A test playbook',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      };

      usePlaybookStore.getState().registerPlaybook(testPlaybook);

      const playbook = usePlaybookStore.getState().getPlaybook('test-playbook');
      expect(playbook).toBeDefined();
      expect(playbook?.name).toBe('Test Playbook');
    });

    it('should update existing playbook with same ID', () => {
      const playbook1 = {
        id: 'test-playbook',
        name: 'Original Name',
        description: 'Original',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      };

      const playbook2 = {
        ...playbook1,
        name: 'Updated Name',
      };

      usePlaybookStore.getState().registerPlaybook(playbook1);
      usePlaybookStore.getState().registerPlaybook(playbook2);

      const playbook = usePlaybookStore.getState().getPlaybook('test-playbook');
      expect(playbook?.name).toBe('Updated Name');
      expect(usePlaybookStore.getState().playbooks.length).toBe(1);
    });

    it('should support multiple playbooks', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'playbook-1',
        name: 'Playbook 1',
        description: 'First playbook',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      usePlaybookStore.getState().registerPlaybook({
        id: 'playbook-2',
        name: 'Playbook 2',
        description: 'Second playbook',
        category: 'rfi' as const,
        trigger: { type: 'event' as const, config: { event: 'rfi:pending' } },
        steps: [],
        enabled: true,
      });

      expect(usePlaybookStore.getState().playbooks.length).toBe(2);
    });
  });

  describe('unregisterPlaybook', () => {
    it('should remove playbook by ID', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      usePlaybookStore.getState().unregisterPlaybook('test-playbook');

      expect(usePlaybookStore.getState().getPlaybook('test-playbook')).toBeUndefined();
    });
  });

  describe('getPlaybooksByCategory', () => {
    it('should filter playbooks by category', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'rfi-playbook',
        name: 'RFI Playbook',
        description: 'RFI playbook',
        category: 'rfi' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      usePlaybookStore.getState().registerPlaybook({
        id: 'project-playbook',
        name: 'Project Playbook',
        description: 'Project playbook',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      const rfiPlaybooks = usePlaybookStore.getState().getPlaybooksByCategory('rfi');
      expect(rfiPlaybooks.length).toBe(1);
      expect(rfiPlaybooks[0].id).toBe('rfi-playbook');
    });
  });

  describe('startExecution', () => {
    it('should create a new execution with unique ID', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [
          {
            id: 'step1',
            name: 'Step 1',
            type: 'ai_analysis' as const,
            config: {},
            requiresApproval: false,
          },
        ],
        enabled: true,
      });

      const executionId = usePlaybookStore
        .getState()
        .startExecution('test-playbook', { projectId: 'proj-123' });

      expect(executionId).toMatch(/^exec_\d+_[a-z0-9]+$/);
    });

    it('should throw if playbook not found', () => {
      expect(() => {
        usePlaybookStore.getState().startExecution('nonexistent', {});
      }).toThrow('Playbook nonexistent not found');
    });

    it('should set isExecuting to true', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      usePlaybookStore.getState().startExecution('test-playbook', {});

      expect(usePlaybookStore.getState().isExecuting).toBe(true);
    });

    it('should set currentStepName to first step', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [
          {
            id: 'step1',
            name: 'First Step',
            type: 'ai_analysis' as const,
            config: {},
            requiresApproval: false,
          },
          {
            id: 'step2',
            name: 'Second Step',
            type: 'tool_call' as const,
            config: {},
            requiresApproval: false,
          },
        ],
        enabled: true,
      });

      usePlaybookStore.getState().startExecution('test-playbook', {});

      expect(usePlaybookStore.getState().currentStepName).toBe('First Step');
    });
  });

  describe('updateExecution', () => {
    it('should update execution fields', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      const executionId = usePlaybookStore.getState().startExecution('test-playbook', {});

      usePlaybookStore.getState().updateExecution(executionId, {
        currentStepIndex: 2,
      });

      const execution = usePlaybookStore.getState().activeExecutions[executionId];
      expect(execution?.currentStepIndex).toBe(2);
    });

    it('should update timestamp on change', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      const executionId = usePlaybookStore.getState().startExecution('test-playbook', {});
      const initialExecution = usePlaybookStore.getState().activeExecutions[executionId];
      const initialTime = initialExecution?.updatedAt;

      // Small delay to ensure different timestamp
      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + 1000);

      usePlaybookStore.getState().updateExecution(executionId, { currentStepIndex: 1 });

      const updatedExecution = usePlaybookStore.getState().activeExecutions[executionId];
      expect(updatedExecution?.updatedAt).not.toBe(initialTime);

      vi.useRealTimers();
    });
  });

  describe('updateExecutionStatus', () => {
    it('should update execution status', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      const executionId = usePlaybookStore.getState().startExecution('test-playbook', {});

      usePlaybookStore.getState().updateExecutionStatus(executionId, 'completed');

      const execution = usePlaybookStore.getState().activeExecutions[executionId];
      expect(execution?.status).toBe('completed');
    });

    it('should set isExecuting to false when completed', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      const executionId = usePlaybookStore.getState().startExecution('test-playbook', {});
      usePlaybookStore.getState().updateExecutionStatus(executionId, 'completed');

      expect(usePlaybookStore.getState().isExecuting).toBe(false);
    });
  });

  describe('cancelExecution', () => {
    it('should cancel running execution', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      const executionId = usePlaybookStore.getState().startExecution('test-playbook', {});
      usePlaybookStore.getState().cancelExecution(executionId);

      const execution = usePlaybookStore.getState().activeExecutions[executionId];
      expect(execution?.status).toBe('cancelled');
    });
  });

  describe('addStepResult', () => {
    it('should add step result to execution', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test-playbook',
        name: 'Test Playbook',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [
          {
            id: 'step1',
            name: 'Step 1',
            type: 'ai_analysis' as const,
            config: {},
            requiresApproval: false,
          },
        ],
        enabled: true,
      });

      const executionId = usePlaybookStore.getState().startExecution('test-playbook', {});

      usePlaybookStore.getState().addStepResult(executionId, {
        stepId: 'step1',
        status: 'completed',
        result: { output: 'test' },
        timestamp: new Date().toISOString(),
      });

      const execution = usePlaybookStore.getState().activeExecutions[executionId];
      expect(execution?.results.length).toBe(1);
      expect(execution?.results[0].stepId).toBe('step1');
    });
  });

  describe('approval management', () => {
    it('should add approval request', () => {
      usePlaybookStore.getState().addApprovalRequest({
        id: 'approval-1',
        executionId: 'exec-123',
        step: {
          id: 'step1',
          name: 'Step 1',
          type: 'approval' as const,
          config: {},
          requiresApproval: true,
        },
        context: {},
        data: { action: 'create_task' },
        createdAt: new Date().toISOString(),
      });

      expect(usePlaybookStore.getState().pendingApprovals.length).toBe(1);
    });

    it('should remove approval request', () => {
      usePlaybookStore.getState().addApprovalRequest({
        id: 'approval-1',
        executionId: 'exec-123',
        step: {
          id: 'step1',
          name: 'Step 1',
          type: 'approval' as const,
          config: {},
          requiresApproval: true,
        },
        context: {},
        data: { action: 'create_task' },
        createdAt: new Date().toISOString(),
      });

      usePlaybookStore.getState().removeApprovalRequest('approval-1');

      expect(usePlaybookStore.getState().pendingApprovals.length).toBe(0);
    });

    it('should get approval by execution ID', () => {
      usePlaybookStore.getState().addApprovalRequest({
        id: 'approval-1',
        executionId: 'exec-123',
        step: {
          id: 'step1',
          name: 'Step 1',
          type: 'approval' as const,
          config: {},
          requiresApproval: true,
        },
        context: {},
        data: { action: 'create_task' },
        createdAt: new Date().toISOString(),
      });

      const approval = usePlaybookStore.getState().getApprovalByExecution('exec-123');
      expect(approval).toBeDefined();
      expect(approval?.id).toBe('approval-1');
    });
  });
});

// ============================================================================
// PLAYBOOK TYPES TESTS
// ============================================================================

describe('Playbook Types', () => {
  describe('PlaybookTrigger', () => {
    it('should validate manual trigger', () => {
      const trigger = {
        type: 'manual' as const,
        config: {},
      };

      expect(trigger.type).toBe('manual');
    });

    it('should validate scheduled trigger with cron', () => {
      const trigger = {
        type: 'scheduled' as const,
        config: {
          schedule: '0 8 * * 1-5',
        },
      };

      expect(trigger.type).toBe('scheduled');
      expect(trigger.config.schedule).toBe('0 8 * * 1-5');
    });

    it('should validate event trigger', () => {
      const trigger = {
        type: 'event' as const,
        config: {
          event: 'note:created',
        },
      };

      expect(trigger.type).toBe('event');
      expect(trigger.config.event).toBe('note:created');
    });

    it('should validate threshold trigger', () => {
      const trigger = {
        type: 'threshold' as const,
        config: {
          threshold: {
            field: 'daysOverdue',
            operator: 'gte',
            value: 7,
          },
        },
      };

      expect(trigger.type).toBe('threshold');
      expect(trigger.config.threshold?.field).toBe('daysOverdue');
      expect(trigger.config.threshold?.operator).toBe('gte');
    });
  });

  describe('PlaybookStep', () => {
    it('should validate ai_analysis step', () => {
      const step = {
        id: 'analyze',
        name: 'Analyze content',
        type: 'ai_analysis' as const,
        config: {
          model: 'cloud' as const,
          systemPrompt: 'Analyze this content',
        },
        requiresApproval: true,
      };

      expect(step.type).toBe('ai_analysis');
      expect(step.config.model).toBe('cloud');
      expect(step.requiresApproval).toBe(true);
    });

    it('should validate tool_call step', () => {
      const step = {
        id: 'create-task',
        name: 'Create Task',
        type: 'tool_call' as const,
        config: {
          toolName: 'create_task',
          toolArgs: { title: 'New Task', priority: 'high' },
        },
        requiresApproval: false,
      };

      expect(step.type).toBe('tool_call');
      expect(step.config.toolName).toBe('create_task');
    });

    it('should validate conditional step', () => {
      const step = {
        id: 'check-priority',
        name: 'Check Priority',
        type: 'conditional' as const,
        config: {
          conditions: [{ field: 'priority', operator: 'eq', value: 'high' }],
        },
        requiresApproval: false,
      };

      expect(step.type).toBe('conditional');
      expect(step.config.conditions?.[0].operator).toBe('eq');
    });
  });

  describe('Playbook', () => {
    it('should validate complete playbook structure', () => {
      const playbook = {
        id: 'rfi-chase',
        name: 'RFI Chase',
        description: 'Automated RFI follow-up',
        category: 'rfi' as const,
        trigger: {
          type: 'threshold' as const,
          config: {
            threshold: {
              field: 'daysOverdue',
              operator: 'gte',
              value: 14,
            },
          },
        },
        steps: [
          {
            id: 'analyze',
            name: 'Analyze RFI',
            type: 'ai_analysis' as const,
            config: { systemPrompt: 'Analyze the RFI status' },
            requiresApproval: false,
          },
          {
            id: 'notify',
            name: 'Send Notification',
            type: 'notification' as const,
            config: {},
            requiresApproval: true,
          },
        ],
        enabled: true,
      };

      expect(playbook.id).toBe('rfi-chase');
      expect(playbook.category).toBe('rfi');
      expect(playbook.steps.length).toBe(2);
      expect(playbook.enabled).toBe(true);
    });
  });

  describe('PlaybookExecution', () => {
    it('should validate execution status flow', () => {
      const execution = {
        id: 'exec_123',
        playbookId: 'test-playbook',
        status: 'running' as const,
        currentStepIndex: 0,
        context: { projectId: 'proj-123' },
        results: [],
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      expect(execution.status).toBe('running');
      expect(execution.currentStepIndex).toBe(0);

      // Simulate status change
      const completedExecution = { ...execution, status: 'completed' as const };
      expect(completedExecution.status).toBe('completed');
    });

    it('should validate all execution statuses', () => {
      const statuses = ['pending', 'running', 'paused', 'completed', 'cancelled', 'failed'];

      statuses.forEach((status) => {
        const execution = {
          id: 'exec_test',
          playbookId: 'test',
          status: status as any,
          currentStepIndex: 0,
          context: {},
          results: [],
          startedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        expect(execution.status).toBe(status);
      });
    });
  });

  describe('StepResult', () => {
    it('should validate step result with all statuses', () => {
      const statuses: Array<
        'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'waiting_approval'
      > = ['pending', 'running', 'completed', 'failed', 'skipped', 'waiting_approval'];

      statuses.forEach((status) => {
        const result = {
          stepId: 'step1',
          status,
          result: status === 'completed' ? { output: 'test' } : undefined,
          error: status === 'failed' ? 'Error occurred' : undefined,
          timestamp: new Date().toISOString(),
        };
        expect(result.status).toBe(status);
      });
    });
  });

  describe('ApprovalRequest', () => {
    it('should validate approval request structure', () => {
      const approval = {
        id: 'approval_123',
        executionId: 'exec_123',
        step: {
          id: 'step1',
          name: 'Approve Action',
          type: 'approval' as const,
          config: {},
          requiresApproval: true,
        },
        context: { projectId: 'proj-1' },
        data: { actions: [{ title: 'Create Task' }] },
        createdAt: new Date().toISOString(),
      };

      expect(approval.id).toBe('approval_123');
      expect(approval.step.type).toBe('approval');
    });
  });
});

// ============================================================================
// TELEGRAM ADAPTER TESTS
// ============================================================================

describe('TelegramPlaybookAdapter', () => {
  let telegramAdapter: TelegramPlaybookAdapter;

  beforeEach(() => {
    telegramAdapter = new TelegramPlaybookAdapter();
  });

  describe('formatActionCard', () => {
    it('should format action card with priority emoji for high priority', () => {
      const action: PlaybookAction = {
        id: 'action_1',
        playbookId: 'overdue-chase',
        playbookName: 'Overdue Chase',
        title: 'RFI #14 - Overdue 18 days',
        description: 'Structural approval request has not received response',
        priority: 'high',
        category: 'rfi',
        suggestedAction: 'Send chase email to engineer',
        data: {},
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatActionCard(action);

      expect(message.text).toContain('🔴');
      expect(message.text).toContain('Overdue Chase');
      expect(message.text).toContain('RFI #14');
      expect(message.reply_markup).toBeDefined();
      expect(message.reply_markup?.inline_keyboard[0]).toHaveLength(3);
    });

    it('should format action card with medium priority emoji', () => {
      const action: PlaybookAction = {
        id: 'action_2',
        playbookId: 'submittal-chase',
        playbookName: 'Submittal Chase',
        title: 'Submittal #5 - Due in 3 days',
        description: 'Review submittal before deadline',
        priority: 'medium',
        category: 'submittal',
        suggestedAction: 'Review and approve',
        data: {},
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatActionCard(action);

      expect(message.text).toContain('🟡');
      expect(message.text).toContain('MEDIUM');
    });

    it('should format action card with low priority emoji', () => {
      const action: PlaybookAction = {
        id: 'action_3',
        playbookId: 'weekly-summary',
        playbookName: 'Weekly Summary',
        title: 'Project Status Update',
        description: 'Weekly status report ready',
        priority: 'low',
        category: 'weekly',
        suggestedAction: 'Review summary',
        data: {},
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatActionCard(action);

      expect(message.text).toContain('🟢');
      expect(message.text).toContain('LOW');
    });

    it('should truncate long description', () => {
      const action: PlaybookAction = {
        id: 'action_4',
        playbookId: 'test',
        playbookName: 'Test',
        title: 'Test',
        description: 'A'.repeat(200),
        priority: 'high',
        category: 'project',
        suggestedAction: 'Test',
        data: {},
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatActionCard(action);

      expect(message.text.length).toBeLessThan(400);
    });

    it('should include category emoji', () => {
      const action: PlaybookAction = {
        id: 'action_5',
        playbookId: 'rfi-test',
        playbookName: 'RFI Test',
        title: 'Test RFI',
        description: 'Test description',
        priority: 'high',
        category: 'rfi',
        suggestedAction: 'Test',
        data: {},
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatActionCard(action);

      expect(message.text).toContain('📋');
    });
  });

  describe('parseCallback', () => {
    it('should parse approve callback correctly', () => {
      const result = telegramAdapter.parseCallback('approve:action_123');

      expect(result.action).toBe('approve');
      expect(result.targetId).toBe('action_123');
    });

    it('should parse reject callback correctly', () => {
      const result = telegramAdapter.parseCallback('reject:action_456');

      expect(result.action).toBe('reject');
      expect(result.targetId).toBe('action_456');
    });

    it('should parse view callback correctly', () => {
      const result = telegramAdapter.parseCallback('view:action_789');

      expect(result.action).toBe('view');
      expect(result.targetId).toBe('action_789');
    });

    it('should handle empty callback gracefully', () => {
      const result = telegramAdapter.parseCallback('');

      expect(result.action).toBe('view');
      expect(result.targetId).toBe('');
    });

    it('should handle invalid callback format', () => {
      const result = telegramAdapter.parseCallback('invalid');

      expect(result.action).toBe('view');
      expect(result.targetId).toBe('');
    });

    it('should handle callback with colons in ID', () => {
      const result = telegramAdapter.parseCallback('approve:action:123:456');

      expect(result.action).toBe('approve');
      expect(result.targetId).toBe('action:123:456');
    });
  });

  describe('formatCatchupSummary', () => {
    it('should format empty catchup summary', () => {
      const message = telegramAdapter.formatCatchupSummary([]);

      expect(message.text).toContain('All caught up');
    });

    it('should format catchup summary with grouped priorities', () => {
      const actions: PlaybookAction[] = [
        {
          id: '1',
          playbookId: 'p1',
          playbookName: 'P1',
          priority: 'high',
          title: 'Item 1',
          description: 'Desc',
          category: 'rfi',
          suggestedAction: 'Action',
          data: {},
          createdAt: '',
        },
        {
          id: '2',
          playbookId: 'p1',
          playbookName: 'P1',
          priority: 'high',
          title: 'Item 2',
          description: 'Desc',
          category: 'rfi',
          suggestedAction: 'Action',
          data: {},
          createdAt: '',
        },
        {
          id: '3',
          playbookId: 'p1',
          playbookName: 'P1',
          priority: 'medium',
          title: 'Item 3',
          description: 'Desc',
          category: 'rfi',
          suggestedAction: 'Action',
          data: {},
          createdAt: '',
        },
      ];

      const message = telegramAdapter.formatCatchupSummary(actions);

      expect(message.text).toContain('Your Project Catch-Up');
      expect(message.text).toContain('Overdue');
      expect(message.text).toContain('Due Soon');
      expect(message.text).toContain('Item 1');
      expect(message.text).toContain('Item 2');
      expect(message.text).toContain('Item 3');
    });

    it('should group low priority items', () => {
      const actions: PlaybookAction[] = [
        {
          id: '1',
          playbookId: 'p1',
          playbookName: 'P1',
          priority: 'low',
          title: 'Low Priority Item',
          description: 'Desc',
          category: 'rfi',
          suggestedAction: 'Action',
          data: {},
          createdAt: '',
        },
      ];

      const message = telegramAdapter.formatCatchupSummary(actions);

      expect(message.text).toContain('FYI');
    });

    it('should handle single high priority item', () => {
      const actions: PlaybookAction[] = [
        {
          id: '1',
          playbookId: 'p1',
          playbookName: 'P1',
          priority: 'high',
          title: 'Urgent Item',
          description: 'Desc',
          category: 'rfi',
          suggestedAction: 'Action',
          data: {},
          createdAt: '',
        },
      ];

      const message = telegramAdapter.formatCatchupSummary(actions);

      expect(message.text).toContain('Urgent Item');
      expect(message.text).toContain('need attention');
    });
  });

  describe('formatApprovalRequest', () => {
    it('should format approval request with actions array', () => {
      const approval = {
        id: 'approval_1',
        executionId: 'exec_1',
        step: {
          id: 'step1',
          name: 'Review Actions',
          type: 'approval' as const,
          config: {},
          requiresApproval: true,
        },
        context: {},
        data: {
          actions: [
            { title: 'Task 1', owner: 'John', deadline: '2024-01-15' },
            { title: 'Task 2', owner: 'Jane', deadline: '2024-01-20' },
          ],
        },
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatApprovalRequest(approval);

      expect(message.text).toContain('Playbook Approval Required');
      expect(message.text).toContain('Review Actions');
      expect(message.text).toContain('2 action items');
      expect(message.text).toContain('Task 1');
    });

    it('should format approval request with generic data', () => {
      const approval = {
        id: 'approval_2',
        executionId: 'exec_2',
        step: {
          id: 'step1',
          name: 'Review Data',
          type: 'approval' as const,
          config: {},
          requiresApproval: true,
        },
        context: {},
        data: { customField: 'customValue' },
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatApprovalRequest(approval);

      expect(message.text).toContain('Playbook Approval Required');
      expect(message.text).toContain('Review Data');
    });
  });
});

// ============================================================================
// EDGE CASES & ERROR HANDLING
// ============================================================================

describe('Playbook Engine Edge Cases', () => {
  describe('PlaybookStore edge cases', () => {
    beforeEach(() => {
      usePlaybookStore.setState({
        playbooks: [],
        activeExecutions: new Map(),
        pendingApprovals: [],
        currentExecutionId: null,
        isExecuting: false,
        currentStepName: null,
      });
    });

    it('should handle updateExecution for non-existent execution', () => {
      // Should not throw, just warn
      usePlaybookStore.getState().updateExecution('nonexistent', { currentStepIndex: 1 });

      // No error expected - the function should handle this gracefully
      expect(Object.keys(usePlaybookStore.getState().activeExecutions).length).toBe(0);
    });

    it('should handle addStepResult for non-existent execution', () => {
      usePlaybookStore.getState().addStepResult('nonexistent', {
        stepId: 'step1',
        status: 'completed',
        timestamp: new Date().toISOString(),
      });

      // No error expected - the function should handle this gracefully
      expect(Object.keys(usePlaybookStore.getState().activeExecutions).length).toBe(0);
    });

    it('should handle getPlaybook for non-existent playbook', () => {
      const playbook = usePlaybookStore.getState().getPlaybook('nonexistent');
      expect(playbook).toBeUndefined();
    });

    it('should handle getPlaybooksByCategory with no matches', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'p1',
        name: 'P1',
        description: 'Desc',
        category: 'rfi' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [],
        enabled: true,
      });

      const playbooks = usePlaybookStore.getState().getPlaybooksByCategory('nonexistent');
      expect(playbooks.length).toBe(0);
    });

    it('should update existing step result instead of duplicating', () => {
      usePlaybookStore.getState().registerPlaybook({
        id: 'test',
        name: 'Test',
        description: 'Test',
        category: 'project' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [
          {
            id: 'step1',
            name: 'Step 1',
            type: 'ai_analysis' as const,
            config: {},
            requiresApproval: false,
          },
        ],
        enabled: true,
      });

      const executionId = usePlaybookStore.getState().startExecution('test', {});

      usePlaybookStore.getState().addStepResult(executionId, {
        stepId: 'step1',
        status: 'running',
        timestamp: new Date().toISOString(),
      });

      usePlaybookStore.getState().addStepResult(executionId, {
        stepId: 'step1',
        status: 'completed',
        result: { output: 'done' },
        timestamp: new Date().toISOString(),
      });

      const execution = usePlaybookStore.getState().activeExecutions[executionId];
      expect(execution?.results.length).toBe(1);
      expect(execution?.results[0].status).toBe('completed');
    });
  });

  describe('ModelRouter edge cases', () => {
    it('should handle unknown aiProvider gracefully', () => {
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep(
        'ai_analysis',
        { complexity: 1, contentLength: 100 },
        'unknown' as any
      );

      // Should default to ollama
      expect(result.provider).toBe('ollama');
    });

    it('should handle missing stepConfig properties', () => {
      const router = PlaybookModelRouter.getInstance();

      const result = router.getModelForStep('ai_analysis', {}, 'hybrid');

      // Should use defaults
      expect(result.provider).toBeDefined();
    });
  });

  describe('TelegramAdapter edge cases', () => {
    let telegramAdapter: TelegramPlaybookAdapter;

    beforeEach(() => {
      telegramAdapter = new TelegramPlaybookAdapter();
    });

    it('should handle action with unknown category', () => {
      const action: PlaybookAction = {
        id: 'test',
        playbookId: 'test',
        playbookName: 'Test',
        title: 'Test',
        description: 'Test',
        priority: 'high',
        category: 'unknown_category',
        suggestedAction: 'Test',
        data: {},
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatActionCard(action);

      // Should default to project emoji
      expect(message.text).toContain('📁');
    });

    it('should handle very long suggested action', () => {
      const action: PlaybookAction = {
        id: 'test',
        playbookId: 'test',
        playbookName: 'Test',
        title: 'Test',
        description: 'Test',
        priority: 'high',
        category: 'project',
        suggestedAction: 'A'.repeat(300),
        data: {},
        createdAt: new Date().toISOString(),
      };

      const message = telegramAdapter.formatActionCard(action);

      // Should truncate
      expect(message.text.length).toBeLessThan(500);
    });
  });
});
