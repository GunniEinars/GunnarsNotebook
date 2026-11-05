/**
 * v3.79.33 corrective — proactive auto-pause / auto-resume.
 *
 * The release preflight found that the Settings copy promised an automatic
 * pause after interactive Atlas work while `AutonomousAgent` listened for
 * `ai:action_taken`, an event nothing ever emitted. These tests prove the real
 * wiring, not the copy:
 *
 *   A  a Global Atlas turn pauses proactive work
 *   B  a Notebook Atlas turn does the same
 *   C  a cancelled proactive cycle cannot start a write
 *   D  the interactive executor is never cancelled by the proactive pause
 *   E  repeated operator activity postpones the automatic resume
 *   F  automatic resume needs the delay AND an explicitly enabled monitoring
 *   G  manual Pause / Stop / OFF can never be auto-resumed
 *   H  background Atlas messages do not look like operator activity
 *   I  Settings and Dashboard state describe the real runtime state
 *
 * Timing is deterministic (fake timers). No provider or database is touched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';

const executorMocks = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock('../lib/toolExecutor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/toolExecutor')>();
  return {
    ...actual,
    toolExecutor: {
      ...actual.toolExecutor,
      execute: executorMocks.execute,
    },
  };
});

const SRC = join(process.cwd(), 'src');
const LIB = join(SRC, 'renderer', 'lib');

function read(relative: string): string {
  return fs.readFileSync(relative, 'utf8');
}

describe('proactive automatic pause and resume', () => {
  let agent: typeof import('../lib/autonomousAgent/AutonomousAgent').autonomousAgent;
  let eventBus: typeof import('../lib/eventBus').eventBus;
  let notify: typeof import('../lib/atlasInteractionSignal').notifyOperatorAtlasInteraction;
  let settings: typeof import('../store/useAiSettingsStore').useAiSettingsStore;
  let agentStore: typeof import('../store/useAutonomousAgentStore').useAutonomousAgentStore;

  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.clear();
    executorMocks.execute.mockReset();
    executorMocks.execute.mockResolvedValue({
      content: 'Created "interactive" (ID: t1)',
      metadata: { applied: true },
    });

    const agentMod = await import('../lib/autonomousAgent/AutonomousAgent');
    const busMod = await import('../lib/eventBus');
    const signalMod = await import('../lib/atlasInteractionSignal');
    const settingsMod = await import('../store/useAiSettingsStore');
    const agentStoreMod = await import('../store/useAutonomousAgentStore');

    agent = agentMod.autonomousAgent;
    eventBus = busMod.eventBus;
    notify = signalMod.notifyOperatorAtlasInteraction;
    settings = settingsMod.useAiSettingsStore;
    agentStore = agentStoreMod.useAutonomousAgentStore;

    settings.setState({
      autonomousAgentEnabled: true,
      autonomousAutoResumeMinutes: 2,
    });
    agent.start();
    expect(agent.getLoopState()).toBe('idle');
  });

  afterEach(() => {
    agent.stop();
    vi.useRealTimers();
  });

  it('A. Global Atlas interaction pauses proactive work immediately', () => {
    expect(agent.getRuntimeStatus()).toBe('running');
    expect(notify('global_chat')).toBe(true);

    expect(agent.getLoopState()).toBe('paused');
    expect(agent.getPauseReason()).toBe('automatic');
    expect(agent.getRuntimeStatus()).toBe('auto-paused');
    expect(agent.getCancellationStatus().phase).toBe('cancelled');
    expect(agent.getCancellationStatus().reason).toBe('auto-pause');
  });

  it('B. Notebook Atlas interaction pauses proactive work the same way', async () => {
    notify('global_chat');
    agent.resume('manual');
    expect(agent.getRuntimeStatus()).toBe('running');

    expect(notify('notebook_chat')).toBe(true);
    expect(agent.getPauseReason()).toBe('automatic');
    expect(agent.getRuntimeStatus()).toBe('auto-paused');
  });

  it('C. a cancelled proactive cycle cannot start its planned write', async () => {
    const { executePlan } = await import('../lib/autonomousAgent/executionLayer');
    const { CancellationToken } = await import('../lib/autonomousAgent/cancellation');
    const token = new CancellationToken('acceptance');
    // The planning call was in flight when the operator started typing: the
    // cycle lease exists, and pause cancels the run generation.
    const lease = token.begin('loop-cycle');
    token.cancel('auto-pause');

    const result = await executePlan(
      {
        goalId: 'g1',
        reasoning: 'planned before the pause',
        priority: 1,
        steps: [
          {
            id: 's1',
            toolName: 'create_task',
            args: { title: 'must not be written', projectId: 'p1' },
            status: 'pending',
          },
        ],
      },
      'p1',
      false,
      true,
      token,
    );

    expect(result.success).toBe(false);
    expect(result.metadata).toMatchObject({ notApplied: true, cancelled: true });
    expect(executorMocks.execute).not.toHaveBeenCalled();
    lease.complete();
  });

  it('D. the interactive path is never cancelled by the proactive pause', async () => {
    notify('global_chat');
    expect(agent.getRuntimeStatus()).toBe('auto-paused');

    const { executePlan } = await import('../lib/autonomousAgent/executionLayer');
    // Interactive chat passes NO cancellation token. The pause belongs to the
    // proactive generation and must not reach the operator's own work.
    const result = await executePlan(
      {
        goalId: 'interactive',
        reasoning: 'operator asked for this',
        priority: 1,
        steps: [
          {
            id: 's1',
            toolName: 'create_task',
            args: { title: 'interactive', projectId: 'p1' },
            status: 'pending',
          },
        ],
      },
      'p1',
      false,
      true,
    );

    expect(executorMocks.execute).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(true);
  });

  it('E. repeated operator activity postpones the automatic resume', async () => {
    notify('global_chat');
    await vi.advanceTimersByTimeAsync(90_000);
    expect(agent.getRuntimeStatus()).toBe('auto-paused');

    notify('notebook_chat'); // a second turn extends the window
    await vi.advanceTimersByTimeAsync(90_000);
    expect(agent.getRuntimeStatus()).toBe('auto-paused');

    // 90s since the last turn is still short of the 2-minute delay.
    await vi.advanceTimersByTimeAsync(29_000);
    expect(agent.getRuntimeStatus()).toBe('auto-paused');

    await vi.advanceTimersByTimeAsync(2_000);
    expect(agent.getRuntimeStatus()).toBe('running');
    expect(agent.getPauseReason()).toBeNull();
  });

  it('F. automatic resume happens only after the delay and only while enabled', async () => {
    notify('global_chat');
    await vi.advanceTimersByTimeAsync(119_000);
    expect(agent.getRuntimeStatus()).toBe('auto-paused');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(agent.getRuntimeStatus()).toBe('running');

    // The permission is the second condition. Turning monitoring OFF stops the
    // loop, and no later timer may restart it.
    notify('global_chat');
    expect(agent.getRuntimeStatus()).toBe('auto-paused');
    settings.setState({ autonomousAgentEnabled: false });
    expect(agent.getLoopState()).toBe('stopped');
    expect(agent.getRuntimeStatus()).toBe('disabled');

    await vi.advanceTimersByTimeAsync(600_000);
    expect(agent.getLoopState()).toBe('stopped');
    agent.resume('automatic');
    expect(agent.getLoopState()).toBe('stopped');
  });

  it('G. manual Pause, Stop and OFF can never be overridden by auto-resume', async () => {
    // G1 — manual Pause does not schedule a resume at all.
    agent.pause('manual');
    expect(agent.getRuntimeStatus()).toBe('manual-paused');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(agent.getRuntimeStatus()).toBe('manual-paused');
    expect(agent.getPauseReason()).toBe('manual');

    // G2 — an operator turn while manually paused must not downgrade it into
    // an automatic pause (which would then auto-resume).
    notify('global_chat');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(agent.getRuntimeStatus()).toBe('manual-paused');

    // G3 — Stop ends the run; a later interactive signal does not restart it.
    agent.stop();
    expect(agent.getLoopState()).toBe('stopped');
    notify('global_chat');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(agent.getLoopState()).toBe('stopped');
    expect(agent.getRuntimeStatus()).toBe('stopped');
  });

  it('G2 — a manual pause stops event triggers, including when it upgrades an automatic pause', async () => {
    const { isEventTriggersRunning } = await import('../lib/autonomousAgent/eventTriggers');
    expect(isEventTriggersRunning()).toBe(true);

    // An operator turn auto-pauses the loop but MUST keep the event layer: a
    // short interactive pause must not drop a watch notification.
    notify('global_chat');
    expect(agent.getPauseReason()).toBe('automatic');
    expect(isEventTriggersRunning()).toBe(true);

    // Clicking Pause while auto-paused is a manual decision. It must now stop
    // the event layer too, or a Watch could fire while the UI says "Paused".
    agent.pause('manual');
    expect(agent.getPauseReason()).toBe('manual');
    expect(isEventTriggersRunning()).toBe(false);

    agent.resume('manual');
    expect(isEventTriggersRunning()).toBe(true);
  });

  it('H. background messages are not operator activity and never pause the loop', () => {
    for (const type of [
      'ai:notification',
      'ai:insight_generated',
      'ai:suggestion_made',
      'agent:notification',
      'agent:autonomous_action',
      'agent:content_warning',
    ] as const) {
      eventBus.emit(type, {});
    }
    expect(agent.getRuntimeStatus()).toBe('running');
    expect(agent.getPauseReason()).toBeNull();

    // The signal module itself refuses a non-operator surface at runtime, so a
    // background caller cannot manufacture a false user-activity event.
    expect(notify('background' as never)).toBe(false);
    expect(agent.getRuntimeStatus()).toBe('running');

    // Source contract: only the two real operator surfaces call the notifier.
    const callers = [
      join(SRC, 'renderer', 'components', 'ai', 'ChatInterface.tsx'),
      join(SRC, 'renderer', 'components', 'notebook', 'EnhancedChatPanel.tsx'),
    ];
    for (const file of callers) {
      expect(read(file)).toContain('notifyOperatorAtlasInteraction(');
    }
    for (const background of [
      join(LIB, 'rendererToolBridge.ts'),
      join(LIB, 'autonomousAgent', 'AutonomousAgent.ts'),
      join(LIB, 'autonomousAgent', 'atlasMessenger.ts'),
      join(LIB, 'autonomousAgent', 'reportingLayer.ts'),
    ]) {
      expect(read(background)).not.toContain('notifyOperatorAtlasInteraction');
    }
  });

  it('I. Settings and Dashboard describe the actual runtime state', async () => {
    notify('global_chat');
    // The agent's event reaches the Dashboard store with the reason intact.
    expect(agentStore.getState().loopState).toBe('paused');
    expect(agentStore.getState().pauseReason).toBe('automatic');

    agent.pause('manual');
    expect(agentStore.getState().pauseReason).toBe('manual');

    const panel = read(
      join(SRC, 'renderer', 'components', 'dashboard', 'AutonomousAgentPanel.tsx'),
    );
    expect(panel).toContain("data-proactive-status={runtimeStatus}");
    expect(panel).toContain("data-pause-reason={pauseReason ?? ''}");
    expect(panel).toContain('dashboard:loopStateAutoPaused');
    expect(panel).toContain('dashboard:loopStateManualPaused');

    const en = JSON.parse(
      read(join(SRC, 'renderer', 'i18n', 'locales', 'en', 'settings.json')),
    ) as Record<string, string>;
    const is = JSON.parse(
      read(join(SRC, 'renderer', 'i18n', 'locales', 'is', 'settings.json')),
    ) as Record<string, string>;
    for (const strings of [en, is]) {
      expect(strings.enableAutonomousAgentDesc).toMatch(/Global|spjall/i);
      expect(strings.enableAutonomousAgentDesc).toMatch(/Notebook|minnisbók/i);
      expect(strings.enableAutonomousAgentDesc).toMatch(/manual|setur/i);
      expect(strings.autoResumeDelayDesc).toMatch(/automatic|sjálfvirk/i);
      expect(strings.autoResumeDelayDesc).toMatch(/never|aldrei/i);
    }
    // The Settings page actually renders those keys and the Dashboard switch is
    // still the single permission.
    expect(read(join(SRC, 'renderer', 'pages', 'Settings.tsx'))).toContain(
      'settings:enableAutonomousAgentDesc',
    );
  });

  it('restore and shutdown paths never restart monitoring on their own', () => {
    const app = read(join(SRC, 'renderer', 'App.tsx'));
    // Shutdown stops the one runtime; nothing in the restore flow starts it.
    expect(app).toContain('autonomousAgent.stop()');
    const settings = read(join(SRC, 'renderer', 'pages', 'Settings.tsx'));
    const restoreStart = settings.indexOf("'import:backup'");
    expect(restoreStart).toBeGreaterThan(-1);
    const restoreSlice = settings.slice(restoreStart, restoreStart + 6000);
    expect(restoreSlice).not.toMatch(/autonomousAgent\.(start|resume)\s*\(/);
    // There is exactly one boot start site, gated by the acceptance-mode barrier.
    const index = read(join(LIB, 'autonomousAgent', 'index.ts'));
    expect(index).toContain('getAcceptanceModeState()');
    expect(index).toContain('decideAutonomyStart(');
  });
});
