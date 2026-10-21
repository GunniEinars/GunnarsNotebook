/**
 * IPC log redaction (3.79.28) — a saved provider key must never reach a
 * diagnostic log.
 *
 * The Settings-entry acceptance flow types a key into the isolated app's field.
 * If the operator presses Save, `settings_update` carries that key, and
 * `tauriAdapter` logs every command's arguments. Redaction is the one rule that
 * keeps the diagnostic shape while removing the secret.
 */

import { describe, expect, it } from 'vitest';
import { redactIpcArgsForLog } from '../lib/ipcLogRedaction';

const SECRET = 'sk-or-v1-this-is-a-secret-that-must-never-be-logged';

describe('redactIpcArgsForLog', () => {
  it('masks every provider key while keeping the diagnostic fields', () => {
    const args = {
      data: {
        openRouterApiKey: SECRET,
        geminiApiKey: SECRET,
        deepseekApiKey: SECRET,
        customEndpointApiKey: SECRET,
        openRouterModel: 'deepseek/deepseek-v4.1-flash-1017',
        cloudProvider: 'openrouter',
        maxTokens: 768,
      },
    };
    const safe = redactIpcArgsForLog(args);
    const text = JSON.stringify(safe);

    expect(text).not.toContain(SECRET);
    expect(safe.data.openRouterApiKey).toBe('[redacted]');
    expect(safe.data.geminiApiKey).toBe('[redacted]');
    expect(safe.data.deepseekApiKey).toBe('[redacted]');
    expect(safe.data.customEndpointApiKey).toBe('[redacted]');
    // Diagnostics survive.
    expect(safe.data.openRouterModel).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(safe.data.cloudProvider).toBe('openrouter');
    expect(safe.data.maxTokens).toBe(768);
  });

  it('never mutates the arguments actually sent to Tauri', () => {
    const args = { data: { openRouterApiKey: SECRET } };
    redactIpcArgsForLog(args);
    expect(args.data.openRouterApiKey).toBe(SECRET);
  });

  it('handles nested arrays and does not hide an absent or empty value', () => {
    const safe = redactIpcArgsForLog({
      items: [{ botToken: SECRET }, { label: 'safe' }],
      empty: { apiKey: '' },
    });
    expect(safe.items[0].botToken).toBe('[redacted]');
    expect(safe.items[1].label).toBe('safe');
    expect(safe.empty.apiKey).toBe('');
  });
});
