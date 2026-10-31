/**
 * `deliverAtlasMessage` is the one place every outbound Atlas message now
 * goes through — chat bubble at the desk, an OS toast when nearby, Telegram
 * when away — replacing five call sites that used to fire `telegram:sendPush`
 * directly, only one of them gated. These pin the presence×outcome matrix:
 * the gate/dedup applies regardless of channel, and each channel fires
 * exactly the side effects it should and no others.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  presence: 'atDesk' as 'atDesk' | 'nearby' | 'away',
  telegramResult: true as boolean | 'throw',
}));

const pushed: { command: string; args: any }[] = [];

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string, args: any) => {
      pushed.push({ command, args });
      if (command === 'telegram:sendPush') {
        if (state.telegramResult === 'throw') throw new Error('bot not configured');
        return state.telegramResult;
      }
      return null;
    }),
  },
}));

vi.mock('../lib/autonomousAgent/presenceTracking', () => ({
  getCurrentPresence: () => state.presence,
}));

const recordAssistantNotice = vi.fn(async () => {});
vi.mock('../lib/agentController', () => ({
  agentController: { recordAssistantNotice: (...a: any[]) => recordAssistantNotice(...a) },
}));

const sendOsToast = vi.fn(async () => true);
vi.mock('../lib/autonomousAgent/osToast', () => ({
  sendOsToast: (...a: any[]) => sendOsToast(...a),
}));

import { deliverAtlasMessage } from '../lib/autonomousAgent/atlasMessenger';
import { useAtlasProactiveStore } from '../store/useAtlasProactiveStore';
import { __resetAlertDedup } from '../lib/autonomousAgent/alertQuality';

const VALID_TEXT = 'RFI-004 is now 5 days overdue and is blocking the concrete pour.';

beforeEach(() => {
  __resetAlertDedup();
  pushed.length = 0;
  recordAssistantNotice.mockClear();
  sendOsToast.mockClear();
  state.presence = 'atDesk';
  state.telegramResult = true;
  useAtlasProactiveStore.setState({ messages: [], unreadCount: 0 });
});

describe('the quality gate applies before any channel is chosen', () => {
  it('blocks a too-short message and touches no channel', async () => {
    const result = await deliverAtlasMessage({ text: 'too short' });
    expect(result.status).toBe('blocked');
    expect(pushed).toHaveLength(0);
    expect(recordAssistantNotice).not.toHaveBeenCalled();
    expect(sendOsToast).not.toHaveBeenCalled();
  });

  it('suppresses an exact repeat regardless of which channel would have carried it', async () => {
    const first = await deliverAtlasMessage({ text: VALID_TEXT });
    expect(first.status).toBe('sent');

    const second = await deliverAtlasMessage({ text: VALID_TEXT });
    expect(second).toMatchObject({ status: 'duplicate', kind: 'exact' });
  });
});

describe('atDesk — chat only', () => {
  it('writes to chat and touches neither Telegram nor a toast', async () => {
    state.presence = 'atDesk';
    const result = await deliverAtlasMessage({ text: VALID_TEXT, project: 'Menningarhúsið' });

    expect(result).toMatchObject({ status: 'sent', channel: 'chat' });
    expect(useAtlasProactiveStore.getState().messages).toHaveLength(1);
    expect(useAtlasProactiveStore.getState().messages[0].content).not.toContain('⚠️ Atlas alert');
    expect(recordAssistantNotice).toHaveBeenCalledTimes(1);
    expect(pushed.filter((p) => p.command === 'telegram:sendPush')).toHaveLength(0);
    expect(sendOsToast).not.toHaveBeenCalled();
  });
});

describe('nearby — chat (silent) plus an OS toast, never Telegram', () => {
  it('writes to chat and fires a toast', async () => {
    state.presence = 'nearby';
    const result = await deliverAtlasMessage({ text: VALID_TEXT, project: 'Menningarhúsið' });

    expect(result).toMatchObject({ status: 'sent', channel: 'toast' });
    expect(useAtlasProactiveStore.getState().messages).toHaveLength(1);
    expect(sendOsToast).toHaveBeenCalledTimes(1);
    expect(pushed.filter((p) => p.command === 'telegram:sendPush')).toHaveLength(0);
  });
});

describe('away — Telegram, plus a silent chat write for continuity, never a toast', () => {
  it('sends the composeAlert-framed text to Telegram and queues it in chat', async () => {
    state.presence = 'away';
    const result = await deliverAtlasMessage({ text: VALID_TEXT, project: 'Menningarhúsið' });

    expect(result.status).toBe('sent');
    if (result.status !== 'sent') throw new Error('unreachable');
    expect(result.channel).toBe('telegram');
    expect(result.text).toContain('⚠️ Atlas alert — Menningarhúsið');

    const telegramCalls = pushed.filter((p) => p.command === 'telegram:sendPush');
    expect(telegramCalls).toHaveLength(1);
    expect(telegramCalls[0].args.text).toBe(result.text);

    expect(useAtlasProactiveStore.getState().messages).toHaveLength(1);
    expect(sendOsToast).not.toHaveBeenCalled();
  });

  it('reports telegram_failed and does NOT queue a chat message or remember the alert', async () => {
    state.presence = 'away';
    state.telegramResult = false;

    const result = await deliverAtlasMessage({ text: VALID_TEXT });
    expect(result.status).toBe('telegram_failed');
    expect(useAtlasProactiveStore.getState().messages).toHaveLength(0);

    // Not remembered on failure — a retry of the identical text must not be
    // treated as a duplicate.
    state.telegramResult = true;
    const retry = await deliverAtlasMessage({ text: VALID_TEXT });
    expect(retry.status).toBe('sent');
  });

  it('treats a thrown invoke the same as a false result', async () => {
    state.presence = 'away';
    state.telegramResult = 'throw';
    const result = await deliverAtlasMessage({ text: VALID_TEXT });
    expect(result.status).toBe('telegram_failed');
  });
});
