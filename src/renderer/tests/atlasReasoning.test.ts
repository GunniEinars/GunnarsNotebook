/**
 * Adaptive reasoning (v3.79.23) — the capability model, the ONE policy, the
 * ceiling contract, Manual mode, the one-request override, provider translation,
 * observability and the qualification harness.
 *
 * The fixtures are the LIVE OpenRouter `/api/v1/models` records read 2026-10-07.
 * `openai/gpt-6-luna` is captured byte-for-byte; the rest exercise the shapes the
 * catalogue actually publishes (unsorted `supported_efforts`, an opt-in model,
 * a three-level model, and a model whose words this app cannot order).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  describeReasoningCapability,
  isSupportedEffort,
  rankOfEffort,
  reasoningTransportSupport,
  safeFloorEffort,
  selectAtOrBelowRank,
  selectByValue,
  type ReasoningCapability,
} from '../lib/atlasReasoning/capability';
import {
  DEFAULT_REASONING_SETTINGS,
  bandForTaskClass,
  classForSignals,
  type ReasoningSettings,
  type ReasoningTaskClass,
} from '../lib/atlasReasoning/bands';
import {
  __resetReasoningDeps,
  __setReasoningDeps,
  resolveReasoningEffort,
  resolveReasoningForRequest,
} from '../lib/atlasReasoning/policy';
import {
  __resetReasoningDecisions,
  getReasoningDecisions,
} from '../lib/atlasReasoning/telemetry';
import { parseReasoningProfile } from '../lib/cloudModelCatalog';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { runCapabilityVerification, type CapabilityIo } from '../lib/atlasCapability/runner';
import { CAPABILITY_SCHEMA_VERSION, CAPABILITY_TEST_VERSION } from '../lib/atlasCapability/types';

// ── Live fixtures ───────────────────────────────────────────────────────────

/** Captured live 2026-10-07 from OpenRouter `/api/v1/models`. */
const LUNA_RECORD = {
  id: 'openai/gpt-6-luna',
  canonical_slug: 'openai/gpt-6-luna-20260922',
  supported_parameters: ['include_reasoning', 'max_tokens', 'reasoning', 'reasoning_effort', 'tools', 'tool_choice'],
  reasoning: {
    mandatory: false,
    default_enabled: true,
    supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low', 'none'],
    default_effort: 'medium',
  },
};
const LUNA_PROFILE = parseReasoningProfile(LUNA_RECORD.reasoning)!;

const GLM_PROFILE = parseReasoningProfile({
  mandatory: true,
  default_enabled: true,
  supported_efforts: ['max', 'high', 'low'],
  default_effort: 'max',
})!;
const FLASH_LITE_PROFILE = parseReasoningProfile({
  mandatory: false,
  default_enabled: true,
  supported_efforts: ['high', 'medium', 'low', 'minimal'],
  default_effort: 'minimal',
})!;
const THREE_LEVEL_PROFILE = parseReasoningProfile({
  mandatory: false,
  default_enabled: true,
  supported_efforts: ['high', 'medium', 'low'],
  default_effort: 'medium',
})!;
const OPT_IN_PROFILE = parseReasoningProfile({
  mandatory: false,
  default_enabled: false,
  supported_efforts: ['high', 'medium', 'low'],
  default_effort: 'medium',
})!;
const UNRANKED_PROFILE = parseReasoningProfile({
  mandatory: false,
  default_enabled: true,
  supported_efforts: ['standard', 'deep'],
  default_effort: 'standard',
})!;

const cap = (profile: unknown, provider = 'openrouter'): ReasoningCapability =>
  describeReasoningCapability({ provider, profile: profile as never });
const LUNA = cap(LUNA_PROFILE);
const GLM = cap(GLM_PROFILE);
const FLASH = cap(FLASH_LITE_PROFILE);
const THREE = cap(THREE_LEVEL_PROFILE);
const OPT_IN = cap(OPT_IN_PROFILE);
const UNRANKED = cap(UNRANKED_PROFILE);

const auto = (over: Partial<ReasoningSettings> = {}): ReasoningSettings => ({
  ...DEFAULT_REASONING_SETTINGS,
  ...over,
});

beforeEach(() => {
  __resetReasoningDecisions();
});
afterEach(() => {
  __resetReasoningDeps();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ── 1. Model capability ─────────────────────────────────────────────────────

describe('1–6. model capability is a property of the route', () => {
  it('1. a route with no effort control is UNSUPPORTED, even if a profile exists', () => {
    // Gemini Direct and the local stack expose no effort field on this app's
    // transport, so the route is unsupported whatever the model could do.
    expect(cap(GLM_PROFILE, 'gemini').kind).toBe('unsupported');
    expect(reasoningTransportSupport('gemini')).toBe('no');
    expect(reasoningTransportSupport('local')).toBe('no');
    // DeepSeek Direct DOES carry the documented thinking/effort control, so a
    // published profile is configurable there rather than dismissed.
    expect(reasoningTransportSupport('deepseek')).toBe('yes');
    expect(cap(GLM_PROFILE, 'deepseek').kind).toBe('configurable');
  });

  it('2. UNKNOWN is not UNSUPPORTED — silence is not a capability', () => {
    const unpublished = describeReasoningCapability({ provider: 'openrouter', profile: null });
    expect(unpublished.kind).toBe('unknown');
    const custom = describeReasoningCapability({ provider: 'openai-compatible', profile: LUNA_PROFILE });
    expect(custom.kind).toBe('unknown');
    // A route that could expose a control and published nothing is `unknown`;
    // a route that cannot expose one is `unsupported`. Different facts.
    expect(unpublished.kind).not.toBe('unsupported');
    expect(custom.kind).not.toBe('unsupported');
  });

  it('3. a multi-level model exposes every level it publishes', () => {
    expect(LUNA.kind).toBe('configurable');
    if (LUNA.kind !== 'configurable') return;
    expect(LUNA.levels.map((l) => l.value)).toEqual(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(LUNA.mandatory).toBe(false);
    expect(LUNA.defaultEffort).toBe('medium');
  });

  it('4. capability is ROUTE-specific, not model-specific', () => {
    const viaOpenRouter = describeReasoningCapability({ provider: 'openrouter', profile: LUNA_PROFILE });
    const viaGemini = describeReasoningCapability({ provider: 'gemini', profile: LUNA_PROFILE });
    expect(viaOpenRouter.kind).toBe('configurable');
    expect(viaGemini.kind).toBe('unsupported');
  });

  it('5. the OpenRouter route differs from a direct route for the same model', () => {
    expect(describeReasoningCapability({ provider: 'openrouter', profile: GLM_PROFILE }).kind).toBe('configurable');
    // Gemini Direct carries no effort field even for a model OpenRouter can
    // direct — the transport support, not the model name, decides.
    expect(describeReasoningCapability({ provider: 'gemini', profile: GLM_PROFILE }).kind).toBe('unsupported');
  });

  it('5b. DeepSeek Direct publishes its own levels and can be told NOT to think', () => {
    const deepseek = describeReasoningCapability({
      provider: 'deepseek',
      profile: {
        mandatory: false,
        defaultEnabled: true,
        supportedEfforts: ['none', 'low', 'high', 'max'],
        defaultEffort: 'high',
      },
    });
    expect(deepseek.kind).toBe('configurable');
    if (deepseek.kind !== 'configurable') return;
    expect(deepseek.levels.map((l) => l.value)).toEqual(['none', 'low', 'high', 'max']);
    expect(deepseek.mandatory).toBe(false);
    // Auto with no ceiling = the pre-existing non-thinking behaviour for a
    // plain conversation, because `none` is the lowest published level here.
    expect(safeFloorEffort(deepseek)).toBe('none');
  });

  it('5c. Auto keeps a conversation off but gives structured tool work the lowest thinking level', () => {
    const capability = describeReasoningCapability({
      provider: 'deepseek',
      profile: {
        mandatory: false,
        defaultEnabled: true,
        supportedEfforts: ['none', 'low', 'high', 'max'],
        defaultEffort: 'high',
      },
    });
    const at = (taskClass: ReasoningTaskClass) =>
      resolveReasoningEffort({ capability, settings: DEFAULT_REASONING_SETTINGS, taskClass });
    expect(at('conversation').effort).toBe('none');
    expect(at('read').effort).toBe('none');
    expect(at('tool_workflow').effort).toBe('low');
    expect(at('document_edit').effort).toBe('low');
    // A create needs the level its band calls for: live evidence showed a
    // low-effort create could end empty, while high completed it.
    expect(at('document_create').effort).toBe('high');
    expect(at('multi_source').effort).toBe('high');
    expect(at('complex_analysis').effort).toBe('high');
    expect(at('critical').effort).toBe('high');
    // Manual off is still respected: the task-aware floor is ONLY the Auto
    // default, never a floor the user cannot choose under.
    expect(
      resolveReasoningEffort({
        capability,
        settings: { mode: 'manual', autoCeiling: null, manualEffort: 'none' },
        taskClass: 'document_create',
      }).effort,
    ).toBe('none');
  });

  it('6. only supported levels are exposed, and unknown words are NOT ordered', () => {
    if (THREE.kind !== 'configurable') throw new Error('expected configurable');
    expect(THREE.levels.map((l) => l.value)).toEqual(['low', 'medium', 'high']);
    if (UNRANKED.kind !== 'configurable') throw new Error('expected configurable');
    expect(UNRANKED.levels.map((l) => l.value)).toEqual(['standard', 'deep']);
    expect(UNRANKED.ranked).toEqual([]);
    expect(rankOfEffort('standard')).toBeNull();
    expect(rankOfEffort('deep')).toBeNull();
    expect(rankOfEffort('high')).not.toBeNull();
    // Auto cannot order what it cannot rank.
    expect(selectAtOrBelowRank(UNRANKED, 4, null).value).toBeNull();
  });
});

// ── 7–15. Settings wiring ───────────────────────────────────────────────────

const SETTINGS_TSX = readFileSync(join(process.cwd(), 'src', 'renderer', 'pages', 'Settings.tsx'), 'utf8');

describe('7–15. Settings render only what the route supports', () => {
  it('7 & 8. the controls are gated on a CONFIGURABLE route — hidden when unsupported or unknown', () => {
    expect(SETTINGS_TSX).toMatch(/reasoningCapability\.kind === 'configurable' && \(/);
    // Nothing renders for the other two states — no fabricated control.
    expect(SETTINGS_TSX).not.toMatch(/reasoningCapability\.kind === 'unknown'/);
    expect(SETTINGS_TSX).not.toMatch(/reasoningCapability\.kind === 'unsupported'/);
  });

  it('9 & 10. Auto and Manual are both offered', () => {
    expect(SETTINGS_TSX).toContain("reasoningModeAuto");
    expect(SETTINGS_TSX).toContain("reasoningModeManual");
    expect(SETTINGS_TSX).toContain("reasoningMode: m");
  });

  it('11 & 12. the Auto ceiling and the Manual effort both persist through the draft', () => {
    expect(SETTINGS_TSX).toMatch(/patchAiDraft\(\{\s*reasoningAutoCeiling:/);
    expect(SETTINGS_TSX).toMatch(/patchAiDraft\(\{\s*reasoningManualEffort:/);
    // Both keys exist in the persisted defaults, so the dirty check and save
    // path cover them automatically.
    expect('reasoningAutoCeiling' in useAiSettingsStore.getState()).toBe(true);
    expect('reasoningManualEffort' in useAiSettingsStore.getState()).toBe(true);
    expect('reasoningMode' in useAiSettingsStore.getState()).toBe(true);
  });

  it('13 & 14. changing the model or provider recalculates the route capability', () => {
    expect(SETTINGS_TSX).toMatch(/describeReasoningCapability\(\{ provider: cloudProvider, profile \}\)/);
    expect(SETTINGS_TSX).toMatch(/\[cloudProvider, cloudModelOptions, currentCloudModel\]/);
    // Functionally: a value valid on one route normalises on another.
    expect(selectByValue(THREE, 'xhigh').value).toBe('high');
    expect(selectByValue(LUNA, 'xhigh').value).toBe('xhigh');
  });

  it('15. a stale persisted level is normalised safely, never sent as-is', () => {
    // 'max' is not a level THREE supports — normalise downward to 'high'.
    expect(selectByValue(THREE, 'max').value).toBe('high');
    // A word no route can order falls to the floor.
    expect(selectByValue(THREE, 'gigantic').value).toBe('low');
    expect(isSupportedEffort(THREE, 'max')).toBe(false);
  });
});

// ── 16–23. Auto policy ──────────────────────────────────────────────────────

describe('16–23. the Auto policy chooses per task class and never exceeds the ceiling', () => {
  it('16. a simple conversational request chooses a low level', () => {
    const r = resolveReasoningEffort({
      capability: THREE,
      settings: auto({ autoCeiling: 'high' }),
      taskClass: 'conversation',
    });
    expect(r.effort).toBe('low');
    expect(r.source).toBe('auto');
  });

  it('17. normal project work chooses medium', () => {
    const r = resolveReasoningEffort({
      capability: THREE,
      settings: auto({ autoCeiling: 'high' }),
      taskClass: 'project_work',
    });
    expect(r.effort).toBe('medium');
  });

  it('18. a tool workflow chooses a mid level', () => {
    const r = resolveReasoningEffort({
      capability: LUNA,
      settings: auto({ autoCeiling: 'max' }),
      taskClass: 'tool_workflow',
    });
    expect(r.effort).toBe('medium');
  });

  it('19. artifact/document creation chooses a higher level than a conversation', () => {
    const chat = resolveReasoningEffort({
      capability: LUNA,
      settings: auto({ autoCeiling: 'max' }),
      taskClass: 'conversation',
    });
    const create = resolveReasoningEffort({
      capability: LUNA,
      settings: auto({ autoCeiling: 'max' }),
      taskClass: 'document_create',
    });
    expect(create.effort).toBe('high');
    expect(rankOfEffort(create.effort!)! > rankOfEffort(chat.effort!)!).toBe(true);
  });

  it('20. a later, harder step of the SAME job can choose a higher level', () => {
    const understand = resolveReasoningEffort({
      capability: LUNA,
      settings: auto({ autoCeiling: 'max' }),
      taskClass: 'tool_workflow',
    });
    const synthesise = resolveReasoningEffort({
      capability: LUNA,
      settings: auto({ autoCeiling: 'max' }),
      taskClass: 'multi_source',
    });
    expect(rankOfEffort(synthesise.effort!)! > rankOfEffort(understand.effort!)!).toBe(true);
  });

  it('21. the ceiling is NEVER exceeded, whatever the task asks for', () => {
    for (const ceiling of ['none', 'low', 'medium', 'high', 'xhigh']) {
      for (const taskClass of ['critical', 'multi_source', 'document_create', 'complex_analysis'] as const) {
        const r = resolveReasoningEffort({
          capability: LUNA,
          settings: auto({ autoCeiling: ceiling }),
          taskClass,
        });
        expect(r.effort, `ceiling=${ceiling} class=${taskClass}`).not.toBeNull();
        expect(rankOfEffort(r.effort!)! <= rankOfEffort(ceiling)!, `ceiling=${ceiling} class=${taskClass}`).toBe(
          true,
        );
      }
    }
  });

  it('22. an unsupported requested level normalises DOWNWARD safely', () => {
    // A ceiling of 'max' on a route that tops out at 'high' becomes 'high'.
    const r = resolveReasoningEffort({
      capability: THREE,
      settings: auto({ autoCeiling: 'max' }),
      taskClass: 'critical',
    });
    expect(r.ceiling).toBe('high');
    expect(r.effort).toBe('high');
    // A request below every reachable level uses the floor, never leaps up.
    const floored = resolveReasoningEffort({
      capability: THREE,
      settings: auto({ autoCeiling: 'high' }),
      taskClass: 'conversation',
    });
    expect(floored.effort).toBe('low');
    expect(floored.floored).toBe(true);
  });

  it('23. the policy does NOT escalate on retry — it is deterministic', async () => {
    const input = { capability: LUNA, settings: auto({ autoCeiling: 'high' }), taskClass: 'document_create' as const };
    const a = resolveReasoningEffort(input);
    const b = resolveReasoningEffort(input);
    expect(a).toEqual(b);
    // There is no retry or escalation mechanism to escalate WITH: the module
    // exposes no such symbol and holds no state between calls.
    const mod = await import('../lib/atlasReasoning/policy');
    const names = Object.keys(mod).map((n) => n.toLowerCase());
    expect(names.some((n) => n.includes('retry') || n.includes('escalat'))).toBe(false);
  });

  it('the default settings reproduce the pre-3.79.23 safe floor exactly', () => {
    // Auto with no ceiling = the legacy bound, byte-identical.
    for (const c of [GLM, FLASH, LUNA, THREE, OPT_IN]) {
      const r = resolveReasoningEffort({ capability: c, settings: DEFAULT_REASONING_SETTINGS, taskClass: 'conversation' });
      expect(r.source).toBe('auto_floor');
      expect(r.effort).toBe(safeFloorEffort(c));
    }
    expect(safeFloorEffort(GLM)).toBe('low');
    expect(safeFloorEffort(FLASH)).toBeNull(); // already at its floor — request untouched
    expect(safeFloorEffort(OPT_IN)).toBeNull(); // reasoning is opt-in — never switched on
  });
});

// ── 24–25. Manual ───────────────────────────────────────────────────────────

describe('24–25. Manual pins a level and bypasses Auto', () => {
  it('24. Manual ignores the Auto ceiling and pins its own level', () => {
    const r = resolveReasoningEffort({
      capability: THREE,
      settings: auto({ mode: 'manual', autoCeiling: 'low', manualEffort: 'high' }),
      taskClass: 'conversation',
    });
    expect(r.source).toBe('manual');
    expect(r.effort).toBe('high'); // not clamped by the Auto ceiling
  });

  it('25. an unsupported Manual value is normalised, never transmitted', () => {
    const r = resolveReasoningEffort({
      capability: THREE,
      settings: auto({ mode: 'manual', manualEffort: 'max' }),
      taskClass: 'conversation',
    });
    expect(r.effort).toBe('high');
    expect(isSupportedEffort(THREE, 'max')).toBe(false);
  });
});

// ── 26–29. One-request override ─────────────────────────────────────────────

describe('26–29. the one-request override', () => {
  it('26. an override applies to that request', () => {
    const r = resolveReasoningEffort({
      capability: THREE,
      settings: auto({ autoCeiling: 'low' }),
      taskClass: 'conversation',
      override: 'high',
    });
    expect(r.source).toBe('override');
    expect(r.effort).toBe('high');
  });

  it('28. an explicit override MAY exceed the normal Auto ceiling', () => {
    const r = resolveReasoningEffort({
      capability: LUNA,
      settings: auto({ autoCeiling: 'low' }),
      taskClass: 'conversation',
      override: 'max',
    });
    expect(r.effort).toBe('max');
  });

  it('29. an override can NEVER exceed the model’s supported levels', () => {
    const r = resolveReasoningEffort({
      capability: THREE,
      settings: auto(),
      taskClass: 'conversation',
      override: 'max',
    });
    expect(r.effort).toBe('high');
  });

  it('27. an override never persists', async () => {
    __setReasoningDeps({ profiles: async () => LUNA_PROFILE });
    const before = JSON.stringify(useAiSettingsStore.getState());
    const res = await resolveReasoningForRequest({
      provider: 'openrouter',
      model: 'openai/gpt-6-luna',
      signals: { override: 'xhigh', taskProfile: 'conversation' },
    });
    expect(res.effort).toBe('xhigh');
    const after = JSON.stringify(useAiSettingsStore.getState());
    expect(after).toBe(before);
  });
});

// ── 30–33. Provider translation ─────────────────────────────────────────────

describe('30–33. provider translation at the transport boundary', () => {
  const captureFetch = () => {
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        bodies.push(JSON.parse(init.body));
        return {
          ok: true,
          json: async () => ({ model: 'm', choices: [{ message: { content: '{}' } }] }),
          text: async () => '',
        } as unknown as Response;
      }),
    );
    return bodies;
  };

  it('30 & 33. OpenRouter receives the exact mapped parameter', async () => {
    __setReasoningDeps({ profiles: async () => LUNA_PROFILE });
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bodies = captureFetch();
    await openRouterService.chat('x', 'sys', {
      model: 'openai/gpt-6-luna',
      reasoning: { override: 'high' },
    });
    expect(bodies[0].reasoning).toEqual({ effort: 'high' });
  });

  it('31. a route with no resolved profile (DeepSeek Direct here) receives NO reasoning field', async () => {
    const { openAiStyleChat } = await import('../lib/openAiStyleCore');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bodies = captureFetch();
    await openAiStyleChat(
      { provider: 'deepseek', baseUrl: () => 'https://api.deepseek.com', apiKey: () => 'k', model: () => 'deepseek-flash' },
      'x',
      'sys',
      {},
    );
    expect(bodies[0].reasoning).toBeUndefined();
  });

  it('32. an unknown provider capability receives NO reasoning field', async () => {
    const { openAiStyleChat } = await import('../lib/openAiStyleCore');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bodies = captureFetch();
    await openAiStyleChat(
      {
        provider: 'openai-compatible',
        baseUrl: () => 'http://localhost:1234/v1',
        apiKey: () => '',
        model: () => 'local-model',
      },
      'x',
      'sys',
      {},
    );
    expect(bodies[0].reasoning).toBeUndefined();
  });
});

// ── 34–35. Observability ────────────────────────────────────────────────────

describe('34–35. observability is recorded and carries no secrets', () => {
  it('34. the selected and effective effort are captured', async () => {
    __setReasoningDeps({ profiles: async () => LUNA_PROFILE, settings: () => auto({ autoCeiling: 'high' }) });
    await resolveReasoningForRequest({
      provider: 'openrouter',
      model: 'openai/gpt-6-luna',
      signals: { taskProfile: 'document_generation' },
    });
    const decisions = getReasoningDecisions();
    expect(decisions.length).toBe(1);
    expect(decisions[0]).toMatchObject({
      provider: 'openrouter',
      model: 'openai/gpt-6-luna',
      mode: 'auto',
      capability: 'configurable',
      ceiling: 'high',
      effective: 'high',
    });
    expect(decisions[0].requestedBand).toBe('high');
  });

  it('35. a decision record contains no credential-shaped text', async () => {
    __setReasoningDeps({ profiles: async () => LUNA_PROFILE });
    await resolveReasoningForRequest({
      provider: 'openrouter',
      model: 'openai/gpt-6-luna',
      signals: { override: 'low', taskProfile: 'conversation' },
    });
    const serialised = JSON.stringify(getReasoningDecisions());
    expect(serialised).not.toMatch(/sk-|AIza|Bearer|api[_-]?key/i);
  });
});

// ── 36–38. Qualification harness ────────────────────────────────────────────

function fakeIo(capture: Array<string | null>, effective: string | null): CapabilityIo {
  return {
    offersArtifactTools: false,
    async complete(request) {
      capture.push(request.reasoning ?? null);
      return { text: '{}', toolCalls: [], latencyMs: 1, effectiveReasoning: effective };
    },
    async repair() {
      return { ok: false, code: 'repair_unavailable', message: 'n/a', latencyMs: 0 };
    },
  };
}

describe('36–38. the qualification harness can pin a fixed reasoning level', () => {
  it('36. a pinned effort reaches every probe request', async () => {
    const seen: Array<string | null> = [];
    await runCapabilityVerification({
      target: { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
      reasoning: { effort: 'high' },
      __ioOverride: fakeIo(seen, 'high'),
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => r === 'high')).toBe(true);
  });

  it('37. the record reports requested AND effective effort', async () => {
    const record = await runCapabilityVerification({
      target: { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
      reasoning: { effort: 'medium' },
      __ioOverride: fakeIo([], 'medium'),
    });
    expect(record?.reasoning).toEqual({ requested: 'medium', effective: 'medium' });
  });

  it('38. a provider without reasoning support still runs, with no reasoning sent', async () => {
    const seen: Array<string | null> = [];
    const record = await runCapabilityVerification({
      target: { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
      __ioOverride: fakeIo(seen, null),
    });
    expect(seen.every((r) => r === null)).toBe(true);
    expect(record?.reasoning).toEqual({ requested: null, effective: null });
    expect(record).not.toBeNull();
  });
});

// ── 39–41. Regression pins ──────────────────────────────────────────────────

describe('39–41. regression pins', () => {
  it('41. the v3.79.22 capability semantics are unchanged', () => {
    // The reasoning foundation leaves the SCHEMA at 1: its own addition did not
    // invalidate existing records. The TEST version is 8 as of 3.79.23 — not
    // because of reasoning, but because the capability runner now measures the
    // capability-driven HYBRID tool protocol production uses (native schemas,
    // native tool calls, native continuation), the NATIVE artifact/document path
    // (targeted document schemas, native create_artifact/edit_artifact, native
    // artifact continuation), AND — in the production-parity correction —
    // resolves `projectId` through production's own resolver and runs
    // production's own follow-up leg budget. Any of these must turn a stale
    // record into `stale`, never silently reuse it.
    expect(CAPABILITY_SCHEMA_VERSION).toBe(1);
    expect(CAPABILITY_TEST_VERSION).toBe(9);
  });

  it('39/40. the task-class derivation is total and the band table is complete', () => {
    expect(classForSignals({ taskProfile: 'document_generation' })).toBe('document_create');
    expect(classForSignals({ taskProfile: 'tool_use' })).toBe('tool_workflow');
    expect(classForSignals({ taskProfile: 'tool_use', readOnly: true })).toBe('read');
    expect(classForSignals({ taskProfile: 'conversation' })).toBe('conversation');
    expect(classForSignals({ multiSource: true })).toBe('multi_source');
    expect(classForSignals(undefined)).toBe('conversation');
    for (const c of [
      'conversation',
      'read',
      'project_work',
      'tool_workflow',
      'document_edit',
      'document_create',
      'multi_source',
      'complex_analysis',
      'critical',
    ] as const) {
      expect(['minimal', 'low', 'medium', 'high', 'maximal']).toContain(bandForTaskClass(c));
    }
  });
});
