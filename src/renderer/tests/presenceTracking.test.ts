/**
 * `presenceTracking.ts` is the side-effecting half of presence: it turns raw
 * DOM/Tauri signals into the `eventBus` events `resolvePresence()`'s callers
 * (and `AutonomousAgent.ts`'s long-dormant auto-resume) depend on, and owns
 * the one policy `presence.ts` deliberately doesn't — a forced Away must not
 * outlive the meeting it was set for.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const captured = vi.hoisted(() => ({ focusHandler: null as null | ((e: { payload: { focused: boolean } }) => void) }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(),
    listen: vi.fn((event: string, handler: any) => {
      if (event === 'window-focus-changed') captured.focusHandler = handler;
      return Promise.resolve(() => {});
    }),
  },
}));

import { eventBus } from '../lib/eventBus';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import {
  initPresenceTracking,
  shutdownPresenceTracking,
  getCurrentPresence,
} from '../lib/autonomousAgent/presenceTracking';

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('presenceTracking', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    captured.focusHandler = null;
    useAiSettingsStore.setState({ userPresence: 'auto' });
  });

  afterEach(() => {
    shutdownPresenceTracking();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('throttles app:user_active to at most once per 15s of real activity', () => {
    initPresenceTracking();
    const emitSpy = vi.spyOn(eventBus, 'emit');

    window.dispatchEvent(new Event('mousemove'));
    window.dispatchEvent(new Event('mousemove'));
    window.dispatchEvent(new Event('keydown'));
    expect(emitSpy.mock.calls.filter((c) => c[0] === 'app:user_active')).toHaveLength(1);

    vi.advanceTimersByTime(15_000);
    window.dispatchEvent(new Event('mousemove'));
    expect(emitSpy.mock.calls.filter((c) => c[0] === 'app:user_active')).toHaveLength(2);
  });

  it('reverts a forced Away back to Auto the moment real activity is seen', () => {
    useAiSettingsStore.setState({ userPresence: 'away' });
    initPresenceTracking();

    window.dispatchEvent(new Event('mousemove'));

    expect(useAiSettingsStore.getState().userPresence).toBe('auto');
  });

  it('does not touch an explicit At Desk override on activity', () => {
    useAiSettingsStore.setState({ userPresence: 'atDesk' });
    initPresenceTracking();

    window.dispatchEvent(new Event('mousemove'));

    expect(useAiSettingsStore.getState().userPresence).toBe('atDesk');
  });

  it('bridges the Rust focus event into eventBus and getCurrentPresence', async () => {
    initPresenceTracking();
    await flushMicrotasks();
    expect(captured.focusHandler).not.toBeNull();

    const emitSpy = vi.spyOn(eventBus, 'emit');
    captured.focusHandler!({ payload: { focused: false } });
    expect(emitSpy).toHaveBeenCalledWith('app:window_focus_changed', { focused: false });
    expect(getCurrentPresence()).toBe('nearby');

    captured.focusHandler!({ payload: { focused: true } });
    expect(getCurrentPresence()).toBe('atDesk');
  });
});
