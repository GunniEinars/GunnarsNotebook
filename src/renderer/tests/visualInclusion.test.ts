/**
 * 3.79.0 — explicit and bounded-implicit image inclusion (Capabilities 11–12).
 *
 * The properties that matter, each of which fails against 3.78.1 (the
 * vocabulary did not exist):
 *
 *   • "include the photographs" classifies as explicit inclusion and the
 *     rendered capability line TELLS the model to place visual_evidence blocks;
 *   • "text only" / "no images" / "án mynda" is an explicit EXCLUSION and the
 *     line forbids them — a negative always wins over anything else in the
 *     message, and never widens a capability;
 *   • a photo-derived work product ("existing-conditions survey", "úttekt",
 *     "gallaskrá") earns implicit PERMISSION only;
 *   • a weekly report with images available gets NOTHING — no instruction, no
 *     permission;
 *   • the local runtime still refuses artifact authoring, images or not.
 */

import { describe, it, expect } from 'vitest';
import {
  renderVisualInclusionLine,
  visualInclusionPolicy,
} from '../lib/artifacts/visualInclusion';
import { renderCapabilityForPrompt, routeCapability } from '../lib/atlasRuntime/capability';

describe('visualInclusionPolicy', () => {
  it('classifies explicit inclusion in both languages', () => {
    for (const message of [
      'Include the photographs in the report.',
      'Show the source images.',
      'Use these images as visual evidence.',
      'Put the photographs in the Work Product.',
      'Settu myndirnar inn í skýrsluna.',
      'Notaðu myndirnar sem gögn.',
      'Hafðu myndirnar með.',
    ]) {
      expect(visualInclusionPolicy(message), message).toBe('explicit_include');
    }
  });

  it('classifies explicit exclusion in both languages', () => {
    for (const message of [
      'Text only, please.',
      'Create the summary without photographs.',
      'Do not include images in this one.',
      'Aðeins texti í þessari skýrslu.',
      'Án mynda.',
      'Ekki setja myndir inn.',
      'Engar myndir í þessu skjali.',
    ]) {
      expect(visualInclusionPolicy(message), message).toBe('explicit_exclude');
    }
  });

  it('a negative WINS over an inclusion phrase in the same message', () => {
    expect(visualInclusionPolicy('Include the photos but no images in the appendix.')).toBe('explicit_exclude');
    expect(visualInclusionPolicy('Settu myndirnar inn — en aðeins texti í viðaukanum.')).toBe('explicit_exclude');
  });

  it('permission is implicit only for photo-derived work products', () => {
    for (const message of [
      'Create an existing-conditions survey from these photos.',
      'Make a snagging report.',
      'Búðu til ástandsskoðun úr myndunum.',
      'Búðu til úttekt á skemmdum.',
      'Skráðu gallaskrá.',
    ]) {
      expect(visualInclusionPolicy(message), message).toBe('implicit');
    }
  });

  it('an ordinary report gets NOTHING — availability is not inclusion', () => {
    for (const message of [
      'Write this week’s status report.',
      'Summarize the project.',
      'Búðu til vikuskýrslu.',
      'Tökum saman stöðuna.',
    ]) {
      expect(visualInclusionPolicy(message), message).toBe('none');
    }
  });

  it('renders nothing for `none` and the negative line forbids blocks', () => {
    expect(renderVisualInclusionLine('none')).toBe('');
    expect(renderVisualInclusionLine('explicit_exclude')).toMatch(/do NOT add/i);
    expect(renderVisualInclusionLine('explicit_exclude')).toMatch(/narrows/i);
    expect(renderVisualInclusionLine('explicit_include')).toMatch(/visual_evidence/);
    expect(renderVisualInclusionLine('implicit')).toMatch(/visual_evidence/);
  });
});

describe('the capability line carries the inclusion decision onto a document turn', () => {
  const surface = { surface: 'chat', mode: 'cloud' } as any;

  it('an explicit "include the photos" turn instructs visual_evidence', () => {
    const decision = routeCapability('Búðu til skýrslu um ástand. Settu myndirnar inn.', surface);
    expect(decision.visualInclusion).toBe('explicit_include');
    const line = renderCapabilityForPrompt(decision, 'cloud');
    expect(line).toMatch(/visual_evidence/);
    expect(line).toMatch(/sourceId/);
  });

  it('a text-only turn forbids them and never widens anything else', () => {
    const decision = routeCapability('Búðu til skýrslu um ástand — aðeins texti.', surface);
    expect(decision.visualInclusion).toBe('explicit_exclude');
    const line = renderCapabilityForPrompt(decision, 'cloud');
    expect(line).toMatch(/do NOT add `visual_evidence`/i);
    // The exclusion says nothing that could authorise a register write.
    expect(line).not.toMatch(/create_task|create_rfi|update_/);
  });

  it('a weekly report mentions neither images nor their absence', () => {
    const decision = routeCapability('Búðu til vikuskýrslu fyrir verkefnið.', surface);
    const line = renderCapabilityForPrompt(decision, 'cloud');
    expect(line).not.toMatch(/visual_evidence/);
  });

  it('on local the document turn stays a refusal — images or not', () => {
    const decision = routeCapability('Búðu til skýrslu um ástand — settu myndirnar inn.', surface);
    expect(decision.target).toBe('create_artifact');
    const line = renderCapabilityForPrompt(decision, 'local');
    expect(line).toMatch(/local|cloud/i);
    expect(line).not.toMatch(/visual_evidence/);
  });

  it('a non-document turn carries no inclusion decision at all', () => {
    const decision = routeCapability('Hvað er nýtt?', surface);
    expect(decision.visualInclusion).toBeUndefined();
  });
});
