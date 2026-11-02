/**
 * WHO answered the turn, and how it is recorded.
 *
 * The live defect: a DeepSeek turn persisted `metadata.model = qwen3.5:4b`
 * because the response was built from the configured local chat model.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cloudAttribution,
  localAttribution,
  turnModelMetadata,
  withReportedModel,
} from '../lib/atlasRuntime/turnAttribution';

describe('turn attribution', () => {
  it('attributes a DeepSeek turn to DeepSeek, never to the local model', () => {
    const metadata = turnModelMetadata(
      cloudAttribution('deepseek', 'deepseek-flash')
    );
    expect(metadata).toEqual({
      model: 'deepseek-flash',
      provider: 'deepseek',
      route: 'cloud',
      modelIdentityVerified: false,
    });
    expect(metadata.model).not.toContain('qwen');
  });

  it('attributes a Gemini turn to Gemini', () => {
    expect(turnModelMetadata(cloudAttribution('gemini', 'gemini-3.1-flash-lite'))).toMatchObject({
      model: 'gemini-3.1-flash-lite',
      provider: 'gemini',
      route: 'cloud',
    });
  });

  it('attributes a local turn to the actual local model', () => {
    expect(turnModelMetadata(localAttribution('qwen3.5:4b'))).toEqual({
      model: 'qwen3.5:4b',
      provider: 'local',
      route: 'local',
      modelIdentityVerified: false,
    });
  });

  it('keeps the REQUESTED model and the provider-REPORTED model apart', () => {
    const metadata = turnModelMetadata(
      cloudAttribution('openrouter', 'deepseek/deepseek-v4.1-flash-1017', 'deepseek/deepseek-v4.1-flash-1017')
    );
    expect(metadata.model).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(metadata.reportedModel).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(metadata.modelIdentityVerified).toBe(true);
  });

  it('never invents a returned identity when the provider stated none', () => {
    const metadata = turnModelMetadata(cloudAttribution('openrouter', 'z-ai/glm-5.3-flash'));
    expect(metadata).not.toHaveProperty('reportedModel');
    expect(metadata.modelIdentityVerified).toBe(false);
  });

  it('takes the provider that actually answered after an approved fallback', () => {
    const primary = cloudAttribution('openrouter', 'google/gemini-3.1-flash-lite');
    const merged = withReportedModel(primary, {
      model: 'deepseek/deepseek-v4.1-flash-1017',
      provider: 'openrouter',
    });
    expect(merged?.provider).toBe('openrouter');
    expect(merged?.reportedModel).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(merged?.model).toBe('google/gemini-3.1-flash-lite');
  });

  it('leaves attribution untouched when no identity arrives', () => {
    const attribution = cloudAttribution('deepseek', 'deepseek-flash');
    expect(withReportedModel(attribution, {})).toBe(attribution);
    expect(withReportedModel(null, { model: 'x' })).toBeNull();
  });
});

describe('agentController wiring (source contract)', () => {
  const source = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'),
    'utf8'
  );

  it('builds assistant metadata from the effective attribution, not chatModel', () => {
    expect(source).toContain('turnModelMetadata(turnAttribution ?? localAttribution(chatModel))');
    // The old shape must not come back on the response object.
    expect(source).not.toMatch(/metadata:\s*\{\s*\n\s*model:\s*chatModel,/);
  });

  it('records the effective model/provider in telemetry too', () => {
    expect(source).toContain('const attribution = turnAttribution ?? localAttribution(chatModel);');
    expect(source).toContain("provider: attribution.route === 'cloud'");
  });
});
