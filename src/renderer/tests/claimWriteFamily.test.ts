/**
 * 3.78.1 — a failed ARTIFACT write must not be corrected with register-row
 * language.
 *
 * Reported live (first construction pilot): an explicit "Create a NEW WORK
 * PRODUCT / ARTIFACT … Actually CREATE the Work Product Artifact" was answered
 * with:
 *
 *   "You asked for a change and I did not make it — I only looked things up.
 *    The register is unchanged. Give me the reference number or the exact title
 *    of the row (or its id from the list above) and I will do it.
 *    Nothing was changed."
 *
 * There was no row, none was wanted, and the answer sent the user hunting for
 * one. The VERDICT is unchanged and family-blind; the NOTICE now follows the
 * write's family. Register wording stays byte-identical for register turns —
 * those are the turns it was written for.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkTurnClaim,
  fabricationNotice,
  unfulfilledIntentNotice,
  unattemptedWriteNotice,
} from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime';

const ARTIFACT_ASK =
  'Create a NEW WORK PRODUCT / ARTIFACT. Artifact type: freeform_professional. ' +
  'Artifact title: Wall Demolition — Existing Conditions Survey. Actually CREATE the Work Product Artifact.';

/** The live answer that produced the register wording. */
const LIVE_ANSWER = '✓ Analysis complete — results shown in results panel.';

describe('the verdict is unchanged: no write attempted is still unattempted', () => {
  it('the live artifact turn still fires', () => {
    const v = checkTurnClaim({
      intent: classifyTurn(ARTIFACT_ASK),
      modelText: LIVE_ANSWER,
      appliedTools: [],
      executedTools: ['show_result'],
      userMessage: ARTIFACT_ASK,
    });
    expect(v.unattempted).toBe(true);
    expect(v.fabricated).toBe(false);
  });
});

describe('the artifact notice says what happened and never asks for a row', () => {
  const artifact = (lang: 'is' | 'en') => unattemptedWriteNotice(lang, 'artifact');

  it('English: the Work Product was not created, and the way out is one step', () => {
    const text = artifact('en');
    expect(text).toContain('Work Product');
    expect(text).toMatch(/did not create it/);
    expect(text).toMatch(/Ask me again/);
    expect(text).toContain('Nothing was changed.');
    expect(text).not.toMatch(/reference number|exact title|the row|row id/i);
  });

  it('Icelandic: sama innihald, engin færsla', () => {
    const text = artifact('is');
    expect(text).toContain('vinnuskjal');
    expect(text).toMatch(/Biddu mig aftur/);
    expect(text).toContain('Nothing was changed.');
    expect(text).not.toMatch(/númerið|heiti færslunnar|auðkennið/);
  });

  it('fabrication and announced-intent variants cover the other two verdicts', () => {
    for (const lang of ['en', 'is'] as const) {
      for (const text of [
        fabricationNotice(lang, false, 'artifact'),
        fabricationNotice(lang, true, 'artifact'),
        unfulfilledIntentNotice(lang, false, 'artifact'),
        unfulfilledIntentNotice(lang, true, 'artifact'),
      ]) {
        expect(text).toContain('Nothing was changed.');
        expect(text).not.toMatch(/reference number|exact title|row id|númerið|heiti færslunnar|auðkennið/i);
      }
    }
  });

  it('a READ-ONLY turn keeps the analysis and never asks for a row', () => {
    for (const lang of ['en', 'is'] as const) {
      const text = fabricationNotice(lang, true, 'read_only');
      expect(text).toContain('Nothing was changed.');
      expect(text).toMatch(/read-only|aðeins lesin/i);
      expect(text).not.toMatch(/reference number|exact title|the row|row id|númerið|heiti færslunnar|auðkennið|hvaða færslu/i);
    }
  });
});

describe('the register notice is unchanged — it is what register turns need', () => {
  it('English keeps the reference/title guidance and the contract sentence', () => {
    const text = unattemptedWriteNotice('en', 'register');
    expect(text).toBe(unattemptedWriteNotice('en'));
    expect(text).toContain('The register is unchanged.');
    expect(text).toMatch(/reference number or the exact title of the row/);
    expect(text).toContain('Nothing was changed.');
  });

  it('Icelandic keeps its wording byte-identical too', () => {
    expect(unattemptedWriteNotice('is', 'register')).toBe(unattemptedWriteNotice('is'));
    expect(unattemptedWriteNotice('is')).toMatch(/númerið eða nákvæmt heiti færslunnar/);
  });
});

describe('the family is derived, not hand-passed as prose', () => {
  it('agentController derives it from the capability decision, read-only aware', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');
    expect(src).toContain("turnIntent.verb === 'write'");
    expect(src).toContain('claimWriteFamilyFor(capability)');
    expect(src).toContain("('read_only' as const)");
    // Stage 4: the family is passed into the shared correction mapping.
    expect(src).toContain('correctionNotesFor(');
  });

  it('the Telegram surface derives it from the same router', () => {
    const routed = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'routedChat.ts'), 'utf8');
    expect(routed).toContain('claimWriteFamilyFor(routeCapability(prompt, intent))');
    const bridge = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'rendererToolBridge.ts'), 'utf8');
    expect(bridge).toContain('claimWriteFamilyFor(routeCapability(');
  });
});
