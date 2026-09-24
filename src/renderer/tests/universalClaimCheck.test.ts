/**
 * Phase 0A — universal false-claim detection.
 *
 * The gap this closes: protection depended on the USER's turn classification.
 * A question that classified as `read` ("Hvað gerðist með RFI-031?") was exempt
 * from the fabricated-claim check, so a model answering "Ég lokaði henni" — a
 * completed change that never happened — passed untouched. The unit of judgement
 * is now the ANSWER, and evidence is what clears it:
 *
 *   • this turn's applied writes;
 *   • earlier verified writes in the SAME conversation (persisted on assistant
 *     messages, so they survive a restart);
 *   • the app's own ledger, when the caller consulted it.
 *
 * Precision is pinned just as hard, because a guard that cries wolf gets
 * switched off: state descriptions, offers, questions, conditionals and advice
 * must never be flagged, and a truthful "yes" after a real write must pass.
 */

import { describe, it, expect } from 'vitest';
import { checkTurnClaim, writeFamilyOf } from '../lib/atlasRuntime/claimCheck';
import { detectChangeClaims } from '../lib/atlasRuntime/claims';
import { classifyTurn } from '../lib/atlasRuntime';

const check = (
  message: string,
  responseText: string,
  opts: {
    appliedTools?: string[];
    executedTools?: string[];
    conversationWrites?: Array<{ tool: string; refs?: string[] }>;
    appliedWrites?: Array<{ tool: string; refs?: string[] }>;
  } = {}
) =>
  checkTurnClaim({
    intent: classifyTurn(message),
    responseText,
    appliedTools: opts.appliedTools ?? [],
    executedTools: opts.executedTools ?? opts.appliedTools ?? [],
    conversationWrites: opts.conversationWrites,
    appliedWrites: opts.appliedWrites,
  });

describe('a QUESTION turn can no longer hide a false claim', () => {
  it('catches the Icelandic read-turn claim the old gate was blind to', () => {
    // "Hvað gerðist með RFI-031?" — READ_PATTERNS on "Hvað" and a trailing "?",
    // no write stem — so the old check returned ok('a read/analyze turn').
    const msg = 'Hvað gerðist með RFI-031?';
    expect(classifyTurn(msg).verb).toBe('read');
    const v = check(msg, 'Ég lokaði henni og skráði svarið.');
    expect(v.fabricated).toBe(true);
    expect(v.matched).toBeDefined();
  });

  it('catches the English question form', () => {
    const v = check('What happened with RFI-031?', 'I updated it — status changed to answered.');
    expect(v.fabricated).toBe(true);
  });

  it('still catches the command-turn fabrication (no regression)', () => {
    const v = check('Lokaðu RFI-004', 'Done — updated RFI #1024, status changed to closed.');
    expect(v.fabricated).toBe(true);
  });

  it('clears a truthful "yes" when the write is recorded in this conversation', () => {
    const v = check('Did you update RFI-031?', 'Yes, I updated it.', {
      conversationWrites: [{ tool: 'update_rfi', refs: ['RFI-031'] }],
    });
    expect(v.fabricated).toBe(false);
  });

  it('does NOT clear a claim about a DIFFERENT row than the recorded write', () => {
    const v = check('Did you update RFI-031?', 'Yes, I updated it.', {
      conversationWrites: [{ tool: 'update_rfi', refs: ['RFI-005'] }],
    });
    expect(v.fabricated).toBe(true);
  });

  it('clears a claim after a write applied in THIS turn, with matching reference', () => {
    const v = check('Lokaðu RFI-031', 'Lokið — RFI-031 er nú answered.', {
      appliedWrites: [{ tool: 'update_rfi', refs: ['RFI-031'] }],
      appliedTools: ['update_rfi'],
    });
    expect(v.fabricated).toBe(false);
  });

  it('a read tool applying still does not excuse a missing write', () => {
    const v = check('Hvað gerðist með RFI-031?', 'Ég lokaði henni.', {
      appliedTools: ['list_rfis'],
      executedTools: ['list_rfis'],
    });
    expect(v.fabricated).toBe(true);
  });
});

describe('the claim catalogue — concepts the specification names', () => {
  it.each([
    ['document publication', 'The document has been published.'],
    ['artifact update', 'Artifact updated — Revision 4'],
    ['task write', 'Task created'],
    ['deletion', 'I deleted the note.'],
    ['sync', 'Calendar synced'],
    ['send', 'I sent the email.'],
    ['approval', 'I approved the change order.'],
    ['restore', 'Restored revision 3.'],
  ])('detects %s', (_label, text) => {
    expect(detectChangeClaims(text).length).toBeGreaterThan(0);
    const v = check('Hvað er staðan?', text);
    expect(v.fabricated).toBe(true);
  });

  it('publishing needs PUBLISH evidence — a generated document does not count', () => {
    const v = check('Hvað er staðan?', 'The report was published.', {
      conversationWrites: [{ tool: 'create_document', refs: [] }],
    });
    expect(v.fabricated).toBe(true);
    expect(writeFamilyOf('publish_artifact')).toBe('publish');
    expect(writeFamilyOf('create_document')).toBe('create');
  });

  it('every verdict carries the actions it detected', () => {
    const v = check('Hvað er staðan?', 'Task created and the RFI was updated.');
    expect(v.claims.map((c) => c.action).sort()).toEqual(['created', 'updated']);
  });
});

describe('precision — what must NEVER fire', () => {
  it('a state description of the register is not a claim', () => {
    for (const text of [
      'RFI-031 er lokuð.',
      'Fyrirspurnin er skráð og lokuð.',
      'RFI-031 er í yfirferð, ekkert hefur verið gert.',
    ]) {
      const v = check('Hvað er staðan?', text);
      expect(v.fabricated, text).toBe(false);
    }
  });

  it('narration of past work with a copula stays narration', () => {
    const v = check('hvaða fyrirspurnir eru opnar?', 'Þrjár voru lokaðar í síðustu viku.');
    expect(v.fabricated).toBe(false);
  });

  it('an offer, a question or a conditional is not a claim', () => {
    for (const text of [
      'Á ég að loka henni?',
      'Shall I close it?',
      'Ég mun loka henni þegar þú staðfestir.',
      'I will close it once you confirm.',
      'Þú ættir að loka henni.',
      'You should close it.',
    ]) {
      const v = check('Lokaðu RFI-004', text);
      expect(v.fabricated, text).toBe(false);
    }
  });

  it('a sentence about what SHOULD happen never fires even next to a claim', () => {
    const v = check('Hvað er staðan?', 'RFI-031 er opin. Þú ættir að loka henni.');
    expect(v.fabricated).toBe(false);
  });

  it('a refusal that says nothing changed passes through', () => {
    const v = check('Lokaðu RFI-004', 'No RFI matches that. Nothing was changed.');
    expect(v.fabricated).toBe(false);
  });

  it('advice naming the verb is safe', () => {
    const v = check('Lokaðu RFI-004', 'Þú ættir að loka henni eftir að svarið berst.');
    expect(v.fabricated).toBe(false);
  });

  it('a genuine account of ledger work is cleared by the ledger', () => {
    const v = check('Hvað hefur þú gert í dag?', 'Ég uppfærði áhættuna í gær.', {
      executedTools: ['list_atlas_activity'],
      conversationWrites: [{ tool: 'update_risk', refs: [] }],
    });
    expect(v.fabricated).toBe(false);
  });
});
