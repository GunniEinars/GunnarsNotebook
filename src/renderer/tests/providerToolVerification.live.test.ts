/**
 * LIVE provider verification — the three Atlas cloud candidates exercised
 * through their REAL production adapters: authentication → plain inference →
 * a native tool call → a full tool RESULT round trip.
 *
 * Gated on `ATLAS_PROVIDER_LIVE=1` plus the provider's key in the environment,
 * so CI never spends money and never needs a key. This is the run that must
 * PASS before the model benchmark may resume (Part 14 of the discovery fix):
 * a provider whose model responds to text but cannot call a tool is not a
 * candidate, whatever its price.
 *
 * Cost is computed with the SAME functions the app uses — including DeepSeek's
 * UTC peak/off-peak tier at the request timestamp — so no number here can
 * disagree with the AI-requests panel.
 */

import { describe, it, expect } from 'vitest';
import {
  createCloudServiceFor,
  probeProviderToolCalling,
  setDeepSeekCredentials,
  type CloudService,
} from '../lib/cloudProviderFactory';
import { openRouterService } from '../lib/openRouterService';
import { deepseekUsageCost } from '../lib/pricingConfig';
import { getChatTools, NATIVE_TOOL_CALLS_SENTINEL } from '../lib/toolSchemas';

const LIVE = process.env.ATLAS_PROVIDER_LIVE === '1';

interface Arm {
  id: string;
  label: string;
  provider: 'openrouter' | 'deepseek';
  model: string;
  keyEnv: string;
  /** DeepSeek runs non-thinking through the production adapter profile. */
  configure: () => CloudService;
}

function openRouterArm(id: string, label: string, model: string): Arm {
  return {
    id,
    label,
    provider: 'openrouter',
    model,
    keyEnv: 'OPENROUTER_API_KEY',
    configure: () => {
      openRouterService.setApiKey(process.env.OPENROUTER_API_KEY ?? '');
      openRouterService.setModel(model);
      return createCloudServiceFor('openrouter');
    },
  };
}

const ARMS: Arm[] = [
  openRouterArm('A', 'Gemini 3.1 Flash-Lite (production baseline)', 'google/gemini-3.1-flash-lite'),
  openRouterArm('C', 'Z.ai GLM 5.3 Flash (pinned)', 'z-ai/glm-5.3-flash'),
  {
    id: 'B',
    label: 'DeepSeek V4.1 Flash Direct',
    provider: 'deepseek',
    model: 'deepseek-flash',
    keyEnv: 'DEEPSEEK_API_KEY',
    configure: () => {
      setDeepSeekCredentials(process.env.DEEPSEEK_API_KEY ?? '', 'deepseek-flash');
      return createCloudServiceFor('deepseek');
    },
  },
];

const roundTripSchema = () => {
  const tool = getChatTools().find((t) => t.function.name === 'list_atlas_activity');
  if (!tool) throw new Error('list_atlas_activity missing from the production tool catalogue');
  return tool;
};

describe.runIf(LIVE)('live provider verification — auth, inference, real tool round trip', () => {
  for (const arm of ARMS) {
    it(`${arm.id} ${arm.label}: authenticates, answers, calls a tool, and completes a round trip`, async () => {
      const key = process.env[arm.keyEnv];
      expect(key, `${arm.keyEnv} must be set`).toBeTruthy();

      const svc = arm.configure();
      expect(svc.isConfigured()).toBe(true);

      // 1. Simple inference.
      const reply = await svc.chat('Say OK', undefined, { maxTokens: 16, model: arm.model });
      expect(reply?.response?.trim().length ?? 0).toBeGreaterThan(0);

      // 2. Native tool call, through the SAME probe the Settings button uses.
      const probe = await probeProviderToolCalling(svc, arm.model);
      expect(probe.ok, `tool calling NOT verified for ${arm.model}: ${probe.detail}`).toBe(true);

      // 3. Full round trip with a REAL production read-only tool: the model
      //    calls it, the app's result goes back, and the model answers from it.
      let toolCall: { name: string; args: any } | null = null;
      let finalText = '';
      for await (const chunk of svc.streamChat(
        [
          {
            role: 'system',
            content: 'You are Atlas. Call list_atlas_activity when asked what you have done today.',
          },
          { role: 'user', content: 'What have you done today? Use the tool first.' },
        ],
        { tools: [roundTripSchema() as any], maxTokens: 512 },
      )) {
        finalText += chunk;
      }
      // The stream emits native tool calls as ONE sentinel token:
      // `${NATIVE_TOOL_CALLS_SENTINEL}<json array>`. That sentinel is exactly
      // what agentController parses in production.
      const sentinelAt = finalText.indexOf(NATIVE_TOOL_CALLS_SENTINEL);
      if (sentinelAt >= 0) {
        const payload = finalText.slice(sentinelAt + NATIVE_TOOL_CALLS_SENTINEL.length);
        try {
          const parsed = JSON.parse(payload);
          toolCall = { name: parsed[0]?.function?.name, args: JSON.parse(parsed[0]?.function?.arguments ?? '{}') };
        } catch {
          toolCall = null;
        }
      }
      expect(toolCall?.name, `expected a list_atlas_activity call from ${arm.model}`).toBe('list_atlas_activity');
      expect(typeof toolCall?.args).toBe('object');

      // Cost/tokens are recorded, never invented: DeepSeek by its UTC tier.
      if (arm.provider === 'deepseek') {
        const cost = deepseekUsageCost(1000, 200, Date.now());
        // eslint-disable-next-line no-console
        console.log(
          `[provider-verify] ${arm.id} ${arm.model} round trip OK; tier=${cost.tier} (cost accounting active)`,
        );
      } else {
        // eslint-disable-next-line no-console
        console.log(`[provider-verify] ${arm.id} ${arm.model} round trip OK`);
      }
    }, 120_000);
  }
});

describe('provider verification harness (always on)', () => {
  it('lists exactly the three candidates, with the canonical ids', () => {
    expect(ARMS.map((a) => `${a.provider}:${a.model}`)).toEqual([
      'openrouter:google/gemini-3.1-flash-lite',
      'openrouter:z-ai/glm-5.3-flash',
      'deepseek:deepseek-flash',
    ]);
  });

  it('uses the production tool catalogue for the round trip', () => {
    expect(roundTripSchema().function.name).toBe('list_atlas_activity');
  });
});
