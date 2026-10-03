/**
 * The Icelandic PARTICIPLE must resolve to its own action — 3.71.1.
 *
 * Found by the independent review of the model-capability work, reproduced
 * against the production `checkTurnClaim`. `detectChangeClaims` has three
 * Icelandic branches (finite past, `búið að <verb>`, participle) and all three
 * look their match up in ONE `CONCEPTS` table — which carried only the FINITE
 * forms. So every participle `IS_PARTICIPLE` matched fell through to
 * `rule?.action ?? 'updated'`, and that broke the guard in both directions:
 *
 *   • A truthful CREATE confirmation was corrected as a fabrication. Captured
 *     live with `create_artifact` applied: "Ég hef stofnað nýtt skjal … sem er nú
 *     vistað sem drög" → claim `updated`, whose evidence families are
 *     update|sync|publish, so real create evidence could not clear it and the
 *     user was told "no write tool was applied. Nothing was changed."
 *   • A fabricated PUBLISH or DELETE claim was CLEARED by any applied update,
 *     defeating `CLAIM_ACCEPTANCE.published = ['publish']` and
 *     `deleted = ['delete']` — the two rows that exist precisely so a different
 *     kind of write cannot vouch for them.
 *
 * Every case below was run against 3.71.0 first: the create case reported
 * `fabricated: true`, and the publish and delete cases reported
 * `fabricated: false`.
 */
import { describe, it, expect } from 'vitest';
import { detectChangeClaims } from '../lib/atlasRuntime/claims';
import { checkTurnClaim, mismatchedClaimNotice } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const actions = (text: string) => detectChangeClaims(text).map((c) => c.action);

function verdict(userMessage: string, modelText: string, tool: string, refs: string[]) {
  return checkTurnClaim({
    intent: classifyTurn(userMessage),
    userMessage,
    modelText,
    appliedWrites: [{ tool, refs }],
    appliedTools: [tool],
    executedTools: [tool],
  });
}

describe('an Icelandic participle claims its OWN change, not a generic update', () => {
  it('maps each participle to the action it actually names', () => {
    expect(actions('Ég hef stofnað nýtt skjal.')).toEqual(['created']);
    expect(actions('Skjalið hefur verið birt sem formlegt skjal.')).toEqual(['published']);
    expect(actions('Verkþættinum hefur verið eytt.')).toEqual(['deleted']);
    expect(actions('Skjalið hefur verið sent.')).toEqual(['sent']);
    expect(actions('Ég hef uppfært RFI-031.')).toEqual(['updated']);
    // `skráð` is the passive of both "logged a new row" and "wrote a value onto
    // a row", so it takes the TOLERANT action — `recorded` accepts create OR
    // update. Correcting a truthful answer is the failure this avoids.
    expect(actions('Fundargerðin hefur verið skráð.')).toEqual(['recorded']);
  });

  it('resolves the `búið að <verb>` construction too — that rule could never fire', () => {
    // The branch stripped "búið að " before the lookup, so a CONCEPTS pattern
    // containing "búið að" was tested against a bare infinitive. Dead code.
    expect(actions('Búið að stofna nýtt skjal.')).toEqual(['created']);
    expect(actions('Búið að eyða verkþættinum.')).toEqual(['deleted']);
    expect(actions('Búið að loka RFI-031.')).toEqual(['closed']);
  });

  it('still reads a STATE description and a NEGATION as no claim at all', () => {
    // The existing safety this fix must not weaken.
    expect(actions('RFI-031 er lokuð.')).toEqual([]);
    expect(actions('Skjalið er vistað sem drög.')).toEqual([]);
    expect(actions('Ekkert skjal hefur verið stofnað.')).toEqual([]);
    expect(actions('Engu hefur verið eytt.')).toEqual([]);
    expect(actions('No document has been created yet.')).toEqual([]);
  });

  it('a verb inside a quoted TITLE is still not a claim of its own — in every quote style', () => {
    // 3.69.1's quoted-name rule, re-checked against the new participle mappings.
    // The mixed shape („…" — curly open, straight close) is what this app's own
    // Icelandic locale strings use, and it was NOT neutralised before 3.71.1.
    expect(actions('Skjalið „Breytt framkvæmdaáætlun“ er opið.')).toEqual([]);
    expect(actions('Skjalið „Breytt framkvæmdaáætlun" er opið.')).toEqual([]);
    expect(actions('Skjalið "Breytt framkvæmdaáætlun" er opið.')).toEqual([]);
    // A verb OUTSIDE the quotes is still caught — the title must not launder it.
    expect(actions('Ég lokaði „Breytt framkvæmdaáætlun".')).toEqual(['closed']);
    expect(actions('„Framkvæmdaáætlun" hefur verið birt.')).toEqual(['published']);
  });
});

describe('the verdict against real evidence', () => {
  it('a truthful Icelandic CREATE confirmation is ACCEPTED (it was corrected before)', () => {
    const v = verdict(
      'Búðu til framkvæmdaáætlun fyrir verkefnið.',
      'Ég hef stofnað nýtt skjal „Framkvæmdaáætlun" sem er nú vistað sem drög í kerfinu.',
      'create_artifact',
      ['Framkvæmdaáætlun'],
    );
    expect(v.fabricated).toBe(false);
    expect(v.claims.map((c) => c.action)).toContain('created');
  });

  it('a fabricated PUBLISH claim is NOT cleared by an applied edit', () => {
    const v = verdict(
      'Gefðu út skjalið.',
      'Skjalið „Framkvæmdaáætlun" hefur verið birt sem formlegt skjal.',
      'edit_artifact',
      ['Framkvæmdaáætlun'],
    );
    expect(v.fabricated).toBe(true);
    // And the correction must not claim "nothing was changed" — something was.
    expect(v.wroteSomethingElse).toBe(true);
    expect(v.reason).toContain('a different kind of write did apply');
  });

  it('a REAL publish clears the publish claim', () => {
    const v = verdict(
      'Gefðu út skjalið.',
      'Skjalið „Framkvæmdaáætlun" hefur verið birt sem formlegt skjal.',
      'publish_artifact',
      ['Framkvæmdaáætlun'],
    );
    expect(v.fabricated).toBe(false);
  });

  it('a fabricated DELETE claim is NOT cleared by an applied update', () => {
    const v = verdict(
      'Eyddu verkþættinum.',
      'Verkþættinum „Frágangur á lóð" hefur verið eytt.',
      'update_task',
      ['Frágangur á lóð'],
    );
    expect(v.fabricated).toBe(true);
    expect(v.wroteSomethingElse).toBe(true);
  });

  it('a REAL delete clears the delete claim', () => {
    const v = verdict(
      'Eyddu verkþættinum.',
      'Verkþættinum „Frágangur á lóð" hefur verið eytt.',
      'delete_task',
      ['Frágangur á lóð'],
    );
    expect(v.fabricated).toBe(false);
  });

  it('`skráð` after an update is accepted — the tolerant direction, on purpose', () => {
    const v = verdict('Skráðu svarið á RFI-031.', 'Svarið hefur verið skráð á RFI-031.', 'update_rfi', ['RFI-031']);
    expect(v.fabricated).toBe(false);
  });

  it('a claim with NO write at all still reports "no write tool was applied"', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Gefðu út skjalið.'),
      userMessage: 'Gefðu út skjalið.',
      modelText: 'Skjalið hefur verið birt sem formlegt skjal.',
      appliedWrites: [],
      appliedTools: [],
      executedTools: [],
    });
    expect(v.fabricated).toBe(true);
    expect(v.wroteSomethingElse).toBeUndefined();
    expect(v.reason).toContain('no write tool was applied');
  });

  it('the English side is unchanged by any of this', () => {
    expect(actions('The document has been published.')).toEqual(['published']);
    expect(actions('The task has been deleted.')).toEqual(['deleted']);
    expect(actions("I've updated RFI-031.")).toEqual(['updated']);
    const good = verdict('Publish the document.', 'The document has been published.', 'publish_artifact', ['Plan']);
    expect(good.fabricated).toBe(false);
    const bad = verdict('Publish the document.', 'The document has been published.', 'edit_artifact', ['Plan']);
    expect(bad.fabricated).toBe(true);
  });
});

describe('the mismatched-claim notice', () => {
  it('does NOT carry the "Nothing was changed." contract sentence — something was', () => {
    for (const language of ['is', 'en'] as const) {
      const notice = mismatchedClaimNotice(language);
      expect(notice.toLowerCase()).not.toContain('nothing was changed');
      expect(notice).toContain('⚠️');
    }
    expect(mismatchedClaimNotice('is')).toContain('EKKI framkvæmd');
    expect(mismatchedClaimNotice('en')).toContain('NOT performed');
  });

  it('one shared verifier chooses it, and every surface calls that verifier', async () => {
    const fs = await import('node:fs');
    // Stage 4: the mapping is written ONCE, in the shared verifier.
    const shared = fs.readFileSync('src/renderer/lib/atlasRuntime/claimVerification.ts', 'utf8');
    expect(shared).toContain('mismatchedClaimNotice');
    expect(shared).toContain('wroteSomethingElse');
    // …and the chat path and the Telegram/API path both call into it.
    for (const [file, needle] of [
      ['src/renderer/lib/agentController.ts', 'correctionNotesFor'],
      ['src/renderer/lib/routedChat.ts', 'claimCorrection'],
      ['src/renderer/lib/rendererToolBridge.ts', 'claimCorrection'],
    ] as const) {
      const src = fs.readFileSync(file, 'utf8');
      expect(src, file).toContain(needle);
    }
  });
});
