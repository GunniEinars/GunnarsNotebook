/**
 * Where Atlas thinks the user is drives which channel a message takes —
 * chat, an OS toast, or Telegram (atlasMessenger.ts). These tests pin the
 * pure resolution logic so that gets decided correctly before anything
 * IPC-shaped is involved.
 */

import { describe, it, expect } from 'vitest';
import { resolvePresence, type PresenceInput } from '../lib/presence';

const IDLE_THRESHOLD = 5 * 60_000; // 5 minutes
const NOW = Date.UTC(2026, 8, 3, 10, 0, 0);

function input(overrides: Partial<PresenceInput> = {}): PresenceInput {
  return {
    userPresenceSetting: 'auto',
    windowFocused: true,
    lastActivityAt: NOW,
    now: NOW,
    idleThresholdMs: IDLE_THRESHOLD,
    ...overrides,
  };
}

describe('explicit settings win outright', () => {
  it('atDesk resolves to atDesk regardless of focus or idle time', () => {
    expect(
      resolvePresence(
        input({ userPresenceSetting: 'atDesk', windowFocused: false, lastActivityAt: NOW - 999 * 60_000 })
      )
    ).toBe('atDesk');
  });

  it('away resolves to away regardless of focus or fresh activity', () => {
    expect(
      resolvePresence(input({ userPresenceSetting: 'away', windowFocused: true, lastActivityAt: NOW }))
    ).toBe('away');
  });
});

describe('auto — idle beyond the threshold always means away', () => {
  it('idle just under the threshold is not away yet', () => {
    expect(
      resolvePresence(input({ lastActivityAt: NOW - (IDLE_THRESHOLD - 1000), windowFocused: true }))
    ).toBe('atDesk');
  });

  it('idle exactly at the threshold is away — the boundary is inclusive', () => {
    expect(resolvePresence(input({ lastActivityAt: NOW - IDLE_THRESHOLD, windowFocused: true }))).toBe(
      'away'
    );
  });

  it('idle well past the threshold is away even if the window is focused', () => {
    expect(
      resolvePresence(input({ lastActivityAt: NOW - IDLE_THRESHOLD * 10, windowFocused: true }))
    ).toBe('away');
  });

  it('non-finite idle (no activity ever recorded) is away, never a crash', () => {
    expect(resolvePresence(input({ lastActivityAt: NaN }))).toBe('away');
  });
});

describe('auto — within the idle threshold, focus decides atDesk vs nearby', () => {
  it('recently active and the window is focused → atDesk', () => {
    expect(resolvePresence(input({ windowFocused: true }))).toBe('atDesk');
  });

  it('recently active but the window is NOT focused → nearby (not away, not atDesk)', () => {
    expect(resolvePresence(input({ windowFocused: false }))).toBe('nearby');
  });
});
