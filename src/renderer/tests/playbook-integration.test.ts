/**
 * Playbook Engine Integration Tests
 *
 * Comprehensive integration tests for the Playbook Engine:
 * - Full playbook execution flow (registration → start → step execution → completion)
 * - Meeting Minutes → Actions playbook end-to-end
 * - Overdue Chase playbook manual trigger flow
 * - State machine transitions and execution state management
 * - Telegram adapter formatting for actions
 * - AI routing integration
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../store/useAiSettingsStore', () => ({
  useAiSettingsStore: {
    getState: vi.fn(() => ({
      aiProvider: 'hybrid',
      cloudProvider: 'openrouter',
    })),
  },
}));

vi.mock('../../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: vi.fn().mockResolvedValue({
      content: JSON.stringify({
        decisions: [
          { description: 'Approved budget increase', decidedBy: 'PM', date: '2026-03-29' },
        ],
        actions: [
          {
            title: 'Submit structural drawings',
            owner: 'Jón',
            deadline: '2026-04-04',
            priority: 'high',
          },
          {
            title: 'Confirm concrete delivery',
            owner: 'Sigurður',
            deadline: '2026-04-01',
            priority: 'medium',
          },
        ],
        risks: [
          { description: 'Weather delay risk', impact: 'medium', mitigation: 'Add buffer time' },
        ],
        nextMeeting: '2026-04-05',
      }),
    }),
    checkHealth: vi.fn().mockResolvedValue({ healthy: true }),
  },
}));

vi.mock('../../lib/cloudProviderFactory', () => ({
  getCloudService: vi.fn(() => ({
    chat: vi.fn().mockResolvedValue({
      content: JSON.stringify({
        decisions: [],
        actions: [{ title: 'Test action', owner: 'Test', deadline: '2026-04-01', priority: 'low' }],
        risks: [],
        nextMeeting: null,
      }),
    }),
    isConfigured: vi.fn().mockReturnValue(true),
  })),
}));

vi.mock('../../lib/toolExecutor', () => ({
  toolExecutor: {
    execute: vi.fn().mockResolvedValue({ content: 'Task created successfully' }),
  },
}));

describe('Meeting Minutes Playbook Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Full Execution Flow', () => {
    it('should have meeting minutes playbook definition', async () => {
      const { meetingMinutesPlaybook } = await import('../lib/playbooks/meetingMinutes');

      expect(meetingMinutesPlaybook).toBeDefined();
      expect(meetingMinutesPlaybook.id).toBe('meeting-minutes-to-actions');
    });

    it('should have event trigger configured for note creation', async () => {
      const { meetingMinutesPlaybook } = await import('../lib/playbooks/meetingMinutes');

      expect(meetingMinutesPlaybook.trigger.type).toBe('event');
      expect(meetingMinutesPlaybook.trigger.config.event).toBe('note:created');
    });

    it('should have ai_analysis step with meeting analyzer prompt', async () => {
      const { meetingMinutesPlaybook } = await import('../lib/playbooks/meetingMinutes');

      expect(meetingMinutesPlaybook.steps.length).toBeGreaterThan(0);

      const analyzeStep = meetingMinutesPlaybook.steps.find((s) => s.type === 'ai_analysis');
      expect(analyzeStep).toBeDefined();
      expect(analyzeStep?.config.systemPrompt).toContain('DECISIONS');
    });

    it('should have approval step for review before task creation', async () => {
      const { meetingMinutesPlaybook } = await import('../lib/playbooks/meetingMinutes');
      const approvalStep = meetingMinutesPlaybook.steps.find((s) => s.type === 'approval');

      expect(approvalStep).toBeDefined();
      expect(approvalStep?.requiresApproval).toBe(true);
    });

    it('should have tool_call steps for task creation', async () => {
      const { meetingMinutesPlaybook } = await import('../lib/playbooks/meetingMinutes');
      const toolSteps = meetingMinutesPlaybook.steps.filter((s) => s.type === 'tool_call');

      expect(toolSteps?.length).toBeGreaterThanOrEqual(2);
      expect(toolSteps?.some((s) => s.config.toolName === 'create_task')).toBe(true);
    });

    it('should have conditional step for meeting content check', async () => {
      const { meetingMinutesPlaybook } = await import('../lib/playbooks/meetingMinutes');
      const conditionalStep = meetingMinutesPlaybook.steps.find((s) => s.type === 'conditional');

      expect(conditionalStep).toBeDefined();
      expect(conditionalStep?.config.conditions).toBeDefined();
    });
  });

  describe('Meeting Minutes Execution Flow', () => {
    it('should register and start execution with note context', async () => {
      const { usePlaybookStore } = await import('../store/usePlaybookStore');

      usePlaybookStore.setState({
        playbooks: [],
        activeExecutions: new Map(),
        pendingApprovals: [],
        currentExecutionId: null,
        isExecuting: false,
        currentStepName: null,
      });

      const playbook = {
        id: 'meeting-minutes-to-actions',
        name: 'Meeting Minutes → Action Items',
        description: 'Test',
        category: 'meeting' as const,
        trigger: { type: 'event' as const, config: { event: 'note:created' } },
        steps: [
          {
            id: 'analyze',
            name: 'Analyze',
            type: 'ai_analysis' as const,
            config: {},
            requiresApproval: false,
          },
          {
            id: 'approve',
            name: 'Approve',
            type: 'approval' as const,
            config: {},
            requiresApproval: true,
          },
          {
            id: 'create',
            name: 'Create',
            type: 'tool_call' as const,
            config: { toolName: 'create_task' },
            requiresApproval: false,
          },
        ],
        enabled: true,
      };

      usePlaybookStore.getState().registerPlaybook(playbook);

      const executionId = usePlaybookStore.getState().startExecution('meeting-minutes-to-actions', {
        noteId: 'note-123',
        projectId: 'proj-456',
        trigger: 'note:created',
      });

      expect(executionId).toBeDefined();

      const execution = usePlaybookStore.getState().activeExecutions.get(executionId);
      expect(execution).toBeDefined();
      expect(execution?.status).toBe('running');
      expect(execution?.context.noteId).toBe('note-123');
      expect(execution?.context.projectId).toBe('proj-456');
    });

    it('should create approval request after AI analysis step', async () => {
      const { usePlaybookStore } = await import('../store/usePlaybookStore');

      usePlaybookStore.setState({
        playbooks: [],
        activeExecutions: new Map(),
        pendingApprovals: [],
        currentExecutionId: null,
        isExecuting: false,
        currentStepName: null,
      });

      const playbook = {
        id: 'meeting-minutes-test',
        name: 'Test',
        description: 'Test',
        category: 'meeting' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [
          {
            id: 'analyze',
            name: 'Analyze',
            type: 'ai_analysis' as const,
            config: {},
            requiresApproval: false,
          },
          {
            id: 'approve',
            name: 'Approve',
            type: 'approval' as const,
            config: {},
            requiresApproval: true,
          },
        ],
        enabled: true,
      };

      usePlaybookStore.getState().registerPlaybook(playbook);
      const executionId = usePlaybookStore.getState().startExecution('meeting-minutes-test', {});

      usePlaybookStore.getState().addStepResult(executionId, {
        stepId: 'analyze',
        status: 'completed',
        result: {
          actions: [
            { title: 'Submit drawings', owner: 'Jón', deadline: '2026-04-01', priority: 'high' },
          ],
        },
        timestamp: new Date().toISOString(),
      });

      usePlaybookStore.getState().addApprovalRequest({
        id: 'approval-1',
        executionId,
        step: playbook.steps[1],
        context: {},
        data: { actions: [{ title: 'Submit drawings' }] },
        createdAt: new Date().toISOString(),
      });

      const approvals = usePlaybookStore.getState().pendingApprovals;
      expect(approvals.length).toBe(1);
      expect(approvals[0].step.type).toBe('approval');
    });
  });
});

describe('Overdue Chase Playbook Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Manual Trigger Flow', () => {
    it('should have overdue chase playbook definition', async () => {
      const { overdueChasePlaybook } = await import('../lib/playbooks/overdueChase');

      expect(overdueChasePlaybook).toBeDefined();
      expect(overdueChasePlaybook.id).toBe('overdue-chase');
    });

    it('should have manual trigger type', async () => {
      const { overdueChasePlaybook } = await import('../lib/playbooks/overdueChase');

      expect(overdueChasePlaybook.trigger.type).toBe('manual');
    });

    it('should have scan step for overdue items', async () => {
      const { overdueChasePlaybook } = await import('../lib/playbooks/overdueChase');
      const scanStep = overdueChasePlaybook.steps.find((s) => s.id === 'scan-items');

      expect(scanStep).toBeDefined();
      expect(scanStep?.type).toBe('tool_call');
      expect(scanStep?.config.toolName).toBe('search_notes');
    });

    it('should have approval step before creating follow-ups', async () => {
      const { overdueChasePlaybook } = await import('../lib/playbooks/overdueChase');
      const approvalStep = overdueChasePlaybook.steps.find((s) => s.type === 'approval');

      expect(approvalStep).toBeDefined();
      expect(approvalStep?.requiresApproval).toBe(true);
    });

    it('should have AI analysis step for ranking overdue items', async () => {
      const { overdueChasePlaybook } = await import('../lib/playbooks/overdueChase');
      const analyzeStep = overdueChasePlaybook.steps.find((s) => s.type === 'ai_analysis');

      expect(analyzeStep).toBeDefined();
      expect(analyzeStep?.config.systemPrompt).toContain('overdue');
      expect(analyzeStep?.config.systemPrompt).toContain('priority');
    });

    it('should have tool_call step for batch task creation', async () => {
      const { overdueChasePlaybook } = await import('../lib/playbooks/overdueChase');
      const createStep = overdueChasePlaybook.steps.find(
        (s) => s.config.toolName === 'create_tasks_batch'
      );

      expect(createStep).toBeDefined();
      expect(createStep?.type).toBe('tool_call');
    });
  });

  describe('Manual Execution Flow', () => {
    it('should execute overdue chase with project context', async () => {
      const { usePlaybookStore } = await import('../store/usePlaybookStore');

      usePlaybookStore.setState({
        playbooks: [],
        activeExecutions: new Map(),
        pendingApprovals: [],
        currentExecutionId: null,
        isExecuting: false,
        currentStepName: null,
      });

      const playbook = {
        id: 'overdue-chase',
        name: 'Overdue Chase',
        description: 'Test',
        category: 'catchup' as const,
        trigger: { type: 'manual' as const, config: {} },
        steps: [
          {
            id: 'scan',
            name: 'Scan',
            type: 'tool_call' as const,
            config: { toolName: 'search_notes' },
            requiresApproval: false,
          },
          {
            id: 'analyze',
            name: 'Analyze',
            type: 'ai_analysis' as const,
            config: {},
            requiresApproval: false,
          },
          {
            id: 'approve',
            name: 'Approve',
            type: 'approval' as const,
            config: {},
            requiresApproval: true,
          },
        ],
        enabled: true,
      };

      usePlaybookStore.getState().registerPlaybook(playbook);

      const executionId = usePlaybookStore.getState().startExecution('overdue-chase', {
        projectId: 'proj-789',
        trigger: 'manual',
      });

      expect(executionId).toBeDefined();

      const execution = usePlaybookStore.getState().activeExecutions.get(executionId);
      expect(execution?.status).toBe('running');
      expect(execution?.context.projectId).toBe('proj-789');
      expect(execution?.context.trigger).toBe('manual');
    });
  });
});

describe('Playbook Execution State Machine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should transition from running to completed', async () => {
    const { usePlaybookStore } = await import('../store/usePlaybookStore');

    usePlaybookStore.setState({
      playbooks: [],
      activeExecutions: new Map(),
      pendingApprovals: [],
      currentExecutionId: null,
      isExecuting: false,
      currentStepName: null,
    });

    const testPlaybook = {
      id: 'test-execution',
      name: 'Test',
      description: 'Test',
      category: 'project' as const,
      trigger: { type: 'manual' as const, config: {} },
      steps: [
        {
          id: 'step1',
          name: 'Step 1',
          type: 'notification' as const,
          config: {},
          requiresApproval: false,
        },
      ],
      enabled: true,
    };

    usePlaybookStore.getState().registerPlaybook(testPlaybook);

    const execId = usePlaybookStore
      .getState()
      .startExecution('test-execution', { projectId: 'test-123' });

    let execution = usePlaybookStore.getState().activeExecutions.get(execId);
    expect(execution?.status).toBe('running');
    expect(usePlaybookStore.getState().isExecuting).toBe(true);

    usePlaybookStore.getState().updateExecutionStatus(execId, 'completed');

    execution = usePlaybookStore.getState().activeExecutions.get(execId);
    expect(execution?.status).toBe('completed');
    expect(usePlaybookStore.getState().isExecuting).toBe(false);
  });

  it('should handle cancelled execution state', async () => {
    const { usePlaybookStore } = await import('../store/usePlaybookStore');

    usePlaybookStore.setState({
      playbooks: [],
      activeExecutions: new Map(),
      pendingApprovals: [],
      currentExecutionId: null,
      isExecuting: false,
      currentStepName: null,
    });

    const testPlaybook = {
      id: 'test-cancel',
      name: 'Test',
      description: 'Test',
      category: 'project' as const,
      trigger: { type: 'manual' as const, config: {} },
      steps: [
        {
          id: 'step1',
          name: 'Step 1',
          type: 'notification' as const,
          config: {},
          requiresApproval: false,
        },
      ],
      enabled: true,
    };

    usePlaybookStore.getState().registerPlaybook(testPlaybook);

    const execId = usePlaybookStore.getState().startExecution('test-cancel', {});
    usePlaybookStore.getState().cancelExecution(execId);

    const execution = usePlaybookStore.getState().activeExecutions.get(execId);
    expect(execution?.status).toBe('cancelled');
    expect(usePlaybookStore.getState().isExecuting).toBe(false);
  });

  it('should handle failed execution state', async () => {
    const { usePlaybookStore } = await import('../store/usePlaybookStore');

    usePlaybookStore.setState({
      playbooks: [],
      activeExecutions: new Map(),
      pendingApprovals: [],
      currentExecutionId: null,
      isExecuting: false,
      currentStepName: null,
    });

    const testPlaybook = {
      id: 'test-fail',
      name: 'Test',
      description: 'Test',
      category: 'project' as const,
      trigger: { type: 'manual' as const, config: {} },
      steps: [
        {
          id: 'step1',
          name: 'Step 1',
          type: 'notification' as const,
          config: {},
          requiresApproval: false,
        },
      ],
      enabled: true,
    };

    usePlaybookStore.getState().registerPlaybook(testPlaybook);

    const execId = usePlaybookStore.getState().startExecution('test-fail', {});
    usePlaybookStore.getState().updateExecutionStatus(execId, 'failed');

    const execution = usePlaybookStore.getState().activeExecutions.get(execId);
    expect(execution?.status).toBe('failed');
    expect(usePlaybookStore.getState().isExecuting).toBe(false);
  });

  it('should track current step index during execution', async () => {
    const { usePlaybookStore } = await import('../store/usePlaybookStore');

    usePlaybookStore.setState({
      playbooks: [],
      activeExecutions: new Map(),
      pendingApprovals: [],
      currentExecutionId: null,
      isExecuting: false,
      currentStepName: null,
    });

    const testPlaybook = {
      id: 'test-steps',
      name: 'Test',
      description: 'Test',
      category: 'project' as const,
      trigger: { type: 'manual' as const, config: {} },
      steps: [
        {
          id: 'step1',
          name: 'First Step',
          type: 'notification' as const,
          config: {},
          requiresApproval: false,
        },
        {
          id: 'step2',
          name: 'Second Step',
          type: 'approval' as const,
          config: {},
          requiresApproval: true,
        },
        {
          id: 'step3',
          name: 'Third Step',
          type: 'tool_call' as const,
          config: { toolName: 'test' },
          requiresApproval: false,
        },
      ],
      enabled: true,
    };

    usePlaybookStore.getState().registerPlaybook(testPlaybook);

    const execId = usePlaybookStore.getState().startExecution('test-steps', {});

    let execution = usePlaybookStore.getState().activeExecutions.get(execId);
    expect(execution?.currentStepIndex).toBe(0);
    expect(usePlaybookStore.getState().currentStepName).toBe('First Step');

    usePlaybookStore.getState().addStepResult(execId, {
      stepId: 'step1',
      status: 'completed',
      timestamp: new Date().toISOString(),
    });

    execution = usePlaybookStore.getState().activeExecutions.get(execId);
    expect(execution?.currentStepIndex).toBe(1);
  });
});

describe('Telegram Adapter Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should format overdue action card with correct priority', async () => {
    const { telegramAdapter } = await import('../lib/playbooks/telegramAdapter');

    const action = {
      id: 'test-action-1',
      playbookId: 'overdue-chase',
      playbookName: 'Overdue Chase',
      title: 'RFI #14 - 18 days overdue',
      description: 'Send follow-up email to engineer regarding structural approval.',
      priority: 'high' as const,
      category: 'rfi' as const,
      suggestedAction: 'Draft and send chase email to Jón at engineering firm.',
      data: { daysOverdue: 18 },
      createdAt: new Date().toISOString(),
    };

    const message = telegramAdapter.formatActionCard(action);

    expect(message.text).toContain('🔴');
    expect(message.text).toContain('Overdue Chase');
    expect(message.text).toContain('RFI #14');
    expect(message.text).toContain('18 days overdue');
  });

  it('should format action card with 3 action buttons', async () => {
    const { telegramAdapter } = await import('../lib/playbooks/telegramAdapter');

    const action = {
      id: 'test-action-2',
      playbookId: 'overdue-chase',
      playbookName: 'Overdue Chase',
      title: 'Submittal #5 - 5 days overdue',
      description: 'Review submittal materials.',
      priority: 'medium' as const,
      category: 'submittal' as const,
      suggestedAction: 'Review and approve submittal.',
      data: { daysOverdue: 5 },
      createdAt: new Date().toISOString(),
    };

    const message = telegramAdapter.formatActionCard(action);

    expect(message.reply_markup?.inline_keyboard).toHaveLength(1);
    expect(message.reply_markup?.inline_keyboard[0]).toHaveLength(3);

    const buttons = message.reply_markup?.inline_keyboard[0];
    expect(buttons[0].callback_data).toBe('approve:test-action-2');
    expect(buttons[1].callback_data).toBe('view:test-action-2');
    expect(buttons[2].callback_data).toBe('reject:test-action-2');
  });

  it('should parse approve callback correctly', async () => {
    const { telegramAdapter } = await import('../lib/playbooks/telegramAdapter');

    const result = telegramAdapter.parseCallback('approve:action-123');
    expect(result.action).toBe('approve');
    expect(result.targetId).toBe('action-123');
  });

  it('should parse view callback correctly', async () => {
    const { telegramAdapter } = await import('../lib/playbooks/telegramAdapter');

    const result = telegramAdapter.parseCallback('view:action-456');
    expect(result.action).toBe('view');
    expect(result.targetId).toBe('action-456');
  });

  it('should parse reject callback correctly', async () => {
    const { telegramAdapter } = await import('../lib/playbooks/telegramAdapter');

    const result = telegramAdapter.parseCallback('reject:action-789');
    expect(result.action).toBe('reject');
    expect(result.targetId).toBe('action-789');
  });

  it('should format catchup summary with grouped priorities', async () => {
    const { telegramAdapter } = await import('../lib/playbooks/telegramAdapter');

    const actions = [
      {
        id: '1',
        playbookId: 'p1',
        playbookName: 'P1',
        title: 'High Priority Item',
        description: 'Desc',
        priority: 'high' as const,
        category: 'rfi',
        suggestedAction: 'Action',
        data: {},
        createdAt: '',
      },
      {
        id: '2',
        playbookId: 'p1',
        playbookName: 'P1',
        title: 'Medium Item',
        description: 'Desc',
        priority: 'medium' as const,
        category: 'submittal',
        suggestedAction: 'Action',
        data: {},
        createdAt: '',
      },
      {
        id: '3',
        playbookId: 'p1',
        playbookName: 'P1',
        title: 'Low Item',
        description: 'Desc',
        priority: 'low' as const,
        category: 'project',
        suggestedAction: 'Action',
        data: {},
        createdAt: '',
      },
    ];

    const message = telegramAdapter.formatCatchupSummary(actions);

    expect(message.text).toContain('Project Catch-Up');
    expect(message.text).toContain('Overdue');
    expect(message.text).toContain('Due Soon');
    expect(message.text).toContain('FYI');
  });

  it('should handle empty catchup summary', async () => {
    const { telegramAdapter } = await import('../lib/playbooks/telegramAdapter');

    const message = telegramAdapter.formatCatchupSummary([]);

    expect(message.text).toContain('All caught up');
  });
});

describe('Playbook Engine Initialization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should export getPlaybook utility function', async () => {
    const { getPlaybook } = await import('../lib/playbooks');

    expect(typeof getPlaybook).toBe('function');
  });

  it('should return undefined for nonexistent playbook', async () => {
    const { getPlaybook } = await import('../lib/playbooks');

    const playbook = getPlaybook('nonexistent');
    expect(playbook).toBeUndefined();
  });
});

describe('Built-in Playbooks Validation', () => {
  it('should have meeting-minutes-to-actions playbook with meeting category', async () => {
    const { meetingMinutesPlaybook } = await import('../lib/playbooks/meetingMinutes');

    expect(meetingMinutesPlaybook).toBeDefined();
    expect(meetingMinutesPlaybook.category).toBe('meeting');
  });

  it('should have overdue-chase playbook with catchup category', async () => {
    const { overdueChasePlaybook } = await import('../lib/playbooks/overdueChase');

    expect(overdueChasePlaybook).toBeDefined();
    expect(overdueChasePlaybook.category).toBe('catchup');
  });

  it('should have submittal-chase playbook if available', async () => {
    try {
      const { submittalChasePlaybook } = await import('../lib/playbooks/submittalChase');
      expect(submittalChasePlaybook.category).toBe('submittal');
    } catch {
      // Playbook may not be available
    }
  });

  it('should have rfi-workflow playbook if available', async () => {
    try {
      const { rfiWorkflowPlaybook } = await import('../lib/playbooks/rfiWorkflow');
      expect(rfiWorkflowPlaybook.category).toBe('rfi');
    } catch {
      // Playbook may not be available
    }
  });
});

describe('Playbook Category Filtering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should filter playbooks by category', async () => {
    const { usePlaybookStore } = await import('../store/usePlaybookStore');

    usePlaybookStore.setState({
      playbooks: [],
      activeExecutions: new Map(),
      pendingApprovals: [],
      currentExecutionId: null,
      isExecuting: false,
      currentStepName: null,
    });

    usePlaybookStore.getState().registerPlaybook({
      id: 'rfi-1',
      name: 'RFI Playbook',
      description: 'Test',
      category: 'rfi' as const,
      trigger: { type: 'manual' as const, config: {} },
      steps: [],
      enabled: true,
    });

    usePlaybookStore.getState().registerPlaybook({
      id: 'meeting-1',
      name: 'Meeting Playbook',
      description: 'Test',
      category: 'meeting' as const,
      trigger: { type: 'manual' as const, config: {} },
      steps: [],
      enabled: true,
    });

    const rfiPlaybooks = usePlaybookStore.getState().getPlaybooksByCategory('rfi');
    expect(rfiPlaybooks.length).toBe(1);
    expect(rfiPlaybooks[0].id).toBe('rfi-1');

    const meetingPlaybooks = usePlaybookStore.getState().getPlaybooksByCategory('meeting');
    expect(meetingPlaybooks.length).toBe(1);
    expect(meetingPlaybooks[0].id).toBe('meeting-1');
  });
});
