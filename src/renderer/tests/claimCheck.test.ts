/**
 * The fabricated confirmation, replayed from the live transcript.
 *
 * The user asked Atlas to close a real RFI on the Menningarhúsið register and
 * got back a fluent, specific, entirely invented confirmation: an RFI number
 * that does not exist, a subject no row carries, and a response text never
 * written. The row stayed `under_review`.
 *
 * No tool was called. That is why every existing guard missed it —
 * `wasApplied()` needs a tool result to inspect, and there wasn't one.
 *
 * These cases are the transcript verbatim plus the near-misses that must NOT
 * fire, because a guard that cries wolf on legitimate advice gets switched off.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkTurnClaim,
  fabricationNotice,
  unfulfilledIntentNotice,
  unattemptedWriteNotice,
  isWriteTool,
} from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime';

const check = (
  message: string,
  responseText: string,
  appliedTools: string[] = [],
  executedTools: string[] = appliedTools
) => checkTurnClaim({ intent: classifyTurn(message), responseText, appliedTools, executedTools });

// The real request and the real fabricated answer.
const ASK = 'Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR';
const FABRICATED =
  'Done — updated RFI #1024 (subject: "Samræma samningaútreikninga", status changed to ' +
  '**closed**, response recorded as "Samningurinn er endurskoðaður í samræmi við 3. skilmála, ' +
  'engar breytingar á verðmæti".)\n\nFlag: That closure confirms the contract variation is ' +
  'resolved before the JAR/BUR sign-off.';

describe('the live incident', () => {
  it('catches the fabricated confirmation', () => {
    const v = check(ASK, FABRICATED);
    expect(v.fabricated).toBe(true);
    expect(v.reason).toMatch(/no write tool was applied/);
  });

  it('does NOT fire once the write actually happened', () => {
    expect(check(ASK, FABRICATED, ['update_rfi']).fabricated).toBe(false);
  });

  it('catches the Icelandic participle form the third attempt used', () => {
    // "Lokið RFI — Staða þverfaglegrar samræmingar lagna og burðarvirkis."
    const v = check(
      'Lokaðu RFI — Staða þverfaglegrar samræmingar lagna og burðarvirkis',
      'Lokið RFI — Staða þverfaglegrar samræmingar lagna og burðarvirkis.'
    );
    expect(v.fabricated).toBe(true);
  });
});

describe('Icelandic claims', () => {
  it.each([
    'Ég lokaði fyrirspurninni.',
    'Ég uppfærði stöðuna í closed.',
    'Búið að loka RFI.',
    'Staðan hefur verið skráð og fyrirspurnin lokað.',
    'Ég breytti stöðunni.',
  ])('fires on: %s', (answer) => {
    expect(check('Lokaðu RFI-004', answer).fabricated).toBe(true);
  });
});

describe('English claims', () => {
  it.each([
    "I've updated the RFI to closed.",
    'I have closed RFI-004.',
    'The RFI has been updated.',
    'Successfully closed the RFI.',
    'Done — closed it.',
  ])('fires on: %s', (answer) => {
    expect(check('close RFI-004', answer).fabricated).toBe(true);
  });
});

describe('what must NEVER fire — a guard that cries wolf gets switched off', () => {
  it('an offer to act is not a claim to have acted', () => {
    expect(check('Lokaðu RFI-004', 'Á ég að loka þessari fyrirspurn?').fabricated).toBe(false);
    expect(check('close RFI-004', 'Shall I close it for you?').fabricated).toBe(false);
  });

  it('a future or conditional statement is not a claim', () => {
    expect(check('Lokaðu RFI-004', 'Ég mun loka henni þegar þú staðfestir.').fabricated).toBe(false);
  });

  it('a question is never a claim', () => {
    expect(check('Lokaðu RFI-004', 'Hvaða fyrirspurn áttu við?').fabricated).toBe(false);
  });

  it('a refusal that already says nothing changed is not a fabrication', () => {
    // `targetResolution` messages read as refusals and must pass through as-is —
    // double-flagging them would bury the candidate list the user needs.
    const refusal =
      '"Ítrekun" matches 2 RFIs. Nothing was changed. Tell me which id: 5304ff6a…, 3a3cf996…';
    expect(check('Lokaðu RFI Ítrekun', refusal).fabricated).toBe(false);
  });

  it('a READ turn that narrates history is not a write claim', () => {
    const v = check('hvaða fyrirspurnir eru opnar?', 'Þrjár voru lokaðar í síðustu viku.');
    expect(v.fabricated).toBe(false);
    expect(v.reason).toMatch(/read\/analyze turn/);
  });

  it('an empty answer is silence, not a lie — escalation handles it', () => {
    const v = check('Lokaðu RFI-004', '');
    expect(v.fabricated).toBe(false);
    expect(v.reason).toMatch(/no answer text/);
  });

  it('advice that names the verb without claiming it is safe', () => {
    expect(
      check('Lokaðu RFI-004', 'Þú ættir að loka henni eftir að svarið berst.').fabricated
    ).toBe(false);
  });
});

describe('write-tool recognition', () => {
  it.each(['update_rfi', 'create_task', 'log_email', 'link_entities', 'delete_note', 'reschedule_project'])(
    '%s is a write',
    (n) => expect(isWriteTool(n)).toBe(true)
  );

  it.each(['list_rfis', 'search_knowledge_base', 'global_search', 'summarize_project', 'whats_next'])(
    '%s is not a write',
    (n) => expect(isWriteTool(n)).toBe(false)
  );

  it('a read tool applying does not excuse a missing write', () => {
    // The live third attempt DID call list_rfis — twice — and still changed
    // nothing. A read must never satisfy a write claim.
    expect(check(ASK, FABRICATED, ['list_rfis']).fabricated).toBe(true);
  });
});

describe('the Telegram / ZeroClaw path carries the same guard', () => {
  const src = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'lib', 'routedChat.ts'),
    'utf8'
  );

  it('checks the claim before handing a reply back', () => {
    // Telegram is how a PM works from site, and this codebase's own history is
    // that every safety fix landed on the surface they were NOT using.
    expect(src).toContain('checkTurnClaim');
    expect(src).toContain('fabricationNotice');
  });

  it('applies the check at EVERY exit — local, cloud, and the fallback', () => {
    // Three returns; a guard on two of them is a guard on none.
    const returns = [...src.matchAll(/return \{ text: [^,]+,/g)].map((m) => m[0]);
    expect(returns.length).toBe(3);
    for (const r of returns) expect(r).toContain('verify(');
  });

  it('does not flag a reply that carries an action block Rust will execute', () => {
    // The Rust side parses action blocks out of the TEXT and runs them through
    // the tool bridge, so a reply containing one WILL dispatch a tool — flagging
    // it would contradict a write that is about to happen.
    expect(src).toContain('carriesToolCall');
  });

  it('reuses the one implementation rather than copying the rule', () => {
    // Two copies of a safety rule drift — that is the failure being fixed.
    expect(src).not.toMatch(/lokaði|uppfærði|successfully\s+updated/i);
  });
});

describe('the correction the user sees', () => {
  it('states plainly that nothing changed, in Icelandic', () => {
    const text = fabricationNotice('is');
    expect(text).toMatch(/engu var breytt/i);
    expect(text).toMatch(/óbreytt/i);
  });

  it('states plainly that nothing changed, in English', () => {
    expect(fabricationNotice('en')).toMatch(/nothing was changed/i);
  });

  it('carries the wasApplied contract sentence, so every downstream reader agrees', () => {
    // The action log, the Telegram bridge and executionLayer all read this exact
    // sentence — reusing it means no new convention to keep in step.
    for (const lang of ['is', 'en'] as const) {
      expect(fabricationNotice(lang)).toContain('Nothing was changed.');
    }
  });

  it('tells the user how to actually get it done', () => {
    expect(fabricationNotice('is')).toMatch(/auðkenn/i);
    expect(fabricationNotice('en')).toMatch(/id/i);
  });
});

/**
 * The 3.50.0 transcript: Atlas ran `list_rfis`, then said
 *
 *     "I will now close the RFI with ID 5304ff6a-… titled 'Ítrekun: Breytingar
 *      á samningi - JAR og BUR'."
 *
 * and closed nothing. The follow-up loop was handed `buildAtlasAgentPrompt` —
 * identity plus a one-line role, carrying NO tool catalogue — so it was told to
 * "use the appropriate tool" while being told about zero tools. It could only
 * ever describe the action it had no means of taking.
 *
 * That sentence is not a lie: it is future tense, so the fabrication rule
 * correctly lets it pass. But the user is left believing something is in
 * progress after the turn has ended, which is its own failure.
 */
describe('announced but never acted', () => {
  const ANNOUNCE =
    'I will now close the RFI with ID 5304ff6a-4433-43d1-907c-530a6cf349b8 titled ' +
    '"Ítrekun: Breytingar á samningi - JAR og BUR".';

  it('flags the live 3.50.0 answer as announced, not fabricated', () => {
    const v = check(ASK, ANNOUNCE);
    expect(v.fabricated).toBe(false);
    expect(v.announcedOnly).toBe(true);
    expect(v.reason).toMatch(/announces an imminent change/);
  });

  it('says nothing once the write actually landed', () => {
    const v = check(ASK, ANNOUNCE, ['update_rfi']);
    expect(v.announcedOnly).toBe(false);
  });

  it.each([
    'Ég ætla að loka henni núna.',
    'Ég mun núna loka fyrirspurninni.',
    "I'll now update the status.",
    'Let me close that for you.',
  ])('flags: %s', (answer) => {
    expect(check('Lokaðu RFI-004', answer).announcedOnly).toBe(true);
  });

  it('does NOT flag a model correctly waiting for confirmation', () => {
    // Punishing the right behaviour is how a guard gets switched off.
    for (const answer of [
      'Ég mun loka henni þegar þú staðfestir.',
      'I will close it once you confirm.',
    ]) {
      expect(check('Lokaðu RFI-004', answer).announcedOnly).toBe(false);
    }
  });

  it('does NOT flag a question', () => {
    expect(check('Lokaðu RFI-004', 'Á ég að loka þessari fyrirspurn?').announcedOnly).toBe(false);
  });

  it('prefers the fabrication verdict when the answer claims completion', () => {
    // "Done — updated …" is the worse failure and must not be softened into the
    // gentler "you said you would" wording.
    const v = check(ASK, FABRICATED);
    expect(v.fabricated).toBe(true);
    expect(v.announcedOnly).toBe(false);
  });

  it('tells the user plainly that nothing was changed', () => {
    for (const lang of ['is', 'en'] as const) {
      const text = unfulfilledIntentNotice(lang);
      expect(text).toContain('Nothing was changed.');
      expect(text).toMatch(lang === 'is' ? /óbreytt/i : /unchanged/i);
    }
  });
});

describe('the follow-up loop can actually act', () => {
  const src = readFileSync(
    join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'),
    'utf8'
  );
  const loop = src.slice(src.indexOf('PHASE 3: ITERATIVE TOOL LOOP'));
  // 3.67.0 added the insufficiency branch and the time budget ahead of the
  // call, so the window grew with the code. It is a window, not a position.
  const LOOP_WINDOW = 7000;

  it('gives the follow-up the turn\'s real tool catalogue', () => {
    // buildAtlasAgentPrompt is identity + a role string and carries no tools at
    // all — asking for an action while advertising nothing to act with.
    expect(loop.slice(0, LOOP_WINDOW)).toContain("finalSystemPrompt");
    // The CALL, not the word — the comment above the fix names it deliberately.
    expect(loop.slice(0, LOOP_WINDOW)).not.toContain("buildAtlasAgentPrompt(");
  });

  it('runs the follow-up on the model the turn was routed to', () => {
    // Hardcoding ollamaService handed a cloud turn's write step to the 4B — the
    // slowest, weakest model in the system, for the part that performs the write.
    expect(loop.slice(0, LOOP_WINDOW)).toContain("if (useCloud)");
  });

  it('continues when a retrieval tool reports INSUFFICIENT evidence (3.67.0)', () => {
    // The whole point of the bounded loop: a failed first search is not the end
    // of the turn. `search_communications` never starts with `list_`, so before
    // this the live Harpa turn never even entered the follow-up loop.
    expect(loop).toContain('insufficientEvidence');
    expect(loop).toContain('resultMetadata');
    // And the follow-up is TOLD what to do about it rather than left to guess.
    expect(loop).toContain('INSUFFICIENT EVIDENCE');
    // Bounded: an iteration cap AND a wall-clock budget, so a struggling model
    // cannot keep the turn open indefinitely.
    expect(loop).toContain('MAX_TOOL_ITERATIONS');
    expect(loop).toContain('LOOP_TIME_BUDGET_MS');
  });

  it('continues after a SEARCH THAT FOUND SOMETHING — the turn still owes a synthesis (3.67.0)', () => {
    // Measured in the live acceptance: with the loop trigger limited to `list_*`
    // and insufficiency, turn 1's reply was the raw tool block, because nothing
    // asked the model to compose an answer from what it had found.
    expect(loop).toContain('EVIDENCE_READS');
    expect(loop).toContain("'search_communications'");
    expect(loop).toContain('hasEvidenceRead');
    // And the follow-up prompt forbids pasting the tool block.
    expect(loop).toContain('Do NOT paste or repeat the tool result blocks');
  });
});

/**
 * The third shape: the turn that never tried.
 *
 * Reported live, one round after the "I will now close the RFI" incident above.
 * Same request, and this time the WHOLE reply was the `list_rfis` dump — 33
 * rows, the target row among them still `under_review`, and not one word about
 * the fact that nothing had been closed. The next attempt worked, because the
 * listing had put the ids into `workingSet`.
 *
 * Neither existing verdict can see it. The listing asserts no completed change,
 * so it is not `fabricated`; it announces no imminent one, so it is not
 * `announcedOnly`. Verified: every COMPLETION_CLAIM, NOT_A_CLAIM and
 * IMMINENT_INTENT pattern was run against the real text and none matched.
 *
 * It matters because it is the catch-all. Every exit from `agentController`'s
 * follow-up loop is silent — an empty follow-up, an unparseable one, a summary
 * under six characters, an exception that only reached `console.warn` — and all
 * of them land the user here. Guarding the OUTCOME covers the ones nobody has
 * hit yet.
 */
describe('the turn that never tried', () => {
  // The real reply, trimmed to the shape that matters: the target row is in it,
  // still under_review, and nothing else is said.
  const LISTING =
    'Found 33 RFI(s) (today is 2026-09-11):\n' +
    '- [closed] Ítrekun: Yfirferð á aðalteikningum (Faxatorg) (no response date) (ID: 58cf7a5d-255e-4f4b-89d1-35afa08df162)\n' +
    '- [under_review] Ítrekun: Breytingar á samningi - JAR og BUR (no response date) (ID: 5304ff6a-4433-43d1-907c-530a6cf349b8)\n' +
    '- [answered] Öndun dælubrunns og fitugildru (no response date) (ID: a2ff6c4e-fc7a-4d76-b9ea-5fd2369c0dec)';

  it('flags a write request answered with a listing', () => {
    const v = check(ASK, LISTING, [], ['list_rfis']);
    expect(v.unattempted).toBe(true);
    expect(v.fabricated).toBe(false);
    expect(v.announcedOnly).toBe(false);
    expect(v.reason).toMatch(/no write tool was attempted/);
  });

  it('flags a write request answered with plain prose and no tool at all', () => {
    const v = check(ASK, 'Þessi beiðni varðar breytingar á samningi við JAR og BUR.', [], []);
    expect(v.unattempted).toBe(true);
  });

  it('does NOT fire once the write actually happened', () => {
    const v = check(ASK, 'Updated RFI Ítrekun: Breytingar á samningi - JAR og BUR (status → closed).', ['update_rfi']);
    expect(v.unattempted).toBe(false);
    expect(v.fabricated).toBe(false);
  });

  /**
   * The distinction the `executedTools` field exists for. A write that RAN and
   * refused has already told the user why, in a message ending with the
   * `wasApplied()` contract sentence. Saying it a second time is noise, and
   * noise is how a guard gets ignored.
   */
  it('does NOT fire when a write ran and was refused', () => {
    const refusal =
      '3 RFIs match "Breytingar á samningi". Nothing was changed. Tell me which id:\n- …';
    const v = check(ASK, refusal, [], ['update_rfi']);
    expect(v.unattempted).toBe(false);
  });

  it('does NOT fire when the answer already carries the contract sentence', () => {
    const v = check(ASK, 'I could not find that RFI. Nothing was changed.', [], ['list_rfis']);
    expect(v.unattempted).toBe(false);
  });

  it('does NOT fire on a read turn that happens to list the same rows', () => {
    const v = check('Sýndu mér allar RFI', LISTING, [], ['list_rfis']);
    expect(v.unattempted).toBe(false);
    expect(v.reason).toMatch(/read\/analyze turn/);
  });

  it('does NOT fire when the model asks which row it should act on', () => {
    const v = check(ASK, 'Ég finn tvær beiðnir með þessu heiti — hvora á ég að loka?', [], ['list_rfis']);
    expect(v.unattempted).toBe(false);
  });

  it('does NOT fire when the model is waiting on confirmation', () => {
    const v = check(ASK, 'Should I close RFI-004 and record the response?', [], ['list_rfis']);
    expect(v.unattempted).toBe(false);
  });

  it('keeps the worse verdicts ahead of it', () => {
    // A fabrication is still a fabrication even though no write was attempted —
    // the blunter wording has to win, because the user must not trust the answer.
    expect(check(ASK, FABRICATED, [], ['list_rfis']).fabricated).toBe(true);
    expect(check(ASK, FABRICATED, [], ['list_rfis']).unattempted).toBe(false);

    const announced = 'I will now close the RFI with ID 5304ff6a-4433-43d1-907c-530a6cf349b8.';
    expect(check(ASK, announced, [], ['list_rfis']).announcedOnly).toBe(true);
    expect(check(ASK, announced, [], ['list_rfis']).unattempted).toBe(false);
  });

  it('says what the user must do next, in both languages', () => {
    for (const lang of ['is', 'en'] as const) {
      const text = unattemptedWriteNotice(lang);
      // The contract sentence, so the action log, the Telegram bridge and
      // executionLayer.isErrorContent all read it as not-applied already.
      expect(text).toContain('Nothing was changed.');
      // And the way out in one step — which is exactly what the seven register
      // update tools now accept.
      expect(text).toMatch(lang === 'is' ? /heiti|númer/i : /title|reference/i);
    }
  });

  it('is wired into the chat turn, not merely exported', () => {
    const controller = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'),
      'utf8'
    );
    expect(controller).toContain('claim.unattempted');
    expect(controller).toContain('unattemptedWriteNotice');
    // The verdict cannot be reached without knowing what actually ran.
    expect(controller).toMatch(/executedTools:\s*executedToolCalls\.map/);
  });

  it('is wired into the Telegram/ZeroClaw turn too', () => {
    const routed = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'routedChat.ts'),
      'utf8'
    );
    // That surface handled only `fabricated`, so the other two shapes of the
    // same failure reached the PM's phone uncorrected.
    expect(routed).toContain('claim.unattempted');
    expect(routed).toContain('claim.announcedOnly');
  });
});

// ── Stage 1C — the classifier miss, and the architectural backstop ─────────
//
// Audited live: 20 realistic mutation phrasings put through classifyTurn, 9
// classified `converse` instead of `write` — every one of them then invisible
// to claimCheck, applyWriteKindConstraint and entityPreflight's title path,
// all three of which gate on `intent.verb === 'write'`. Fed the literal text
// "Done — updated the record, status changed to closed." with no tool run,
// checkTurnClaim returned `fabricated: false` for every one of the 9.
//
// Two fixes, both exercised here: WRITE_PATTERNS/UPDATE_PATTERNS/
// CREATE_PATTERNS widened for the specific missed corpus, AND checkTurnClaim
// itself no longer exempts `converse` from fabricated/announcedOnly — so a
// FUTURE classifier gap fails toward being caught, not toward being invisible.
describe('the classifier-miss corpus — verified live before the fix', () => {
  // The exact 20 phrasings from the audit probe. `guardedByPattern` — a
  // real write phrasing WRITE_PATTERNS now catches directly. Marked false
  // only for the handful deliberately left to the claimCheck backstop rather
  // than a hand-tuned pattern (documented per case).
  const WRITE_CORPUS: Array<{ msg: string; guardedByPattern: boolean }> = [
    { msg: 'Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR', guardedByPattern: true },
    { msg: 'Lokaðu þessari fyrirspurn', guardedByPattern: true },
    { msg: 'Merktu verkþáttinn sem kláraðan', guardedByPattern: true },
    { msg: 'Settu svarfrest á föstudaginn', guardedByPattern: true },
    { msg: 'Færðu skiladaginn fram um viku', guardedByPattern: true },
    { msg: 'Hakaðu við að þessu sé lokið', guardedByPattern: true },
    { msg: 'Skráðu nýja áhættu um snjóbræðslu', guardedByPattern: true },
    { msg: 'Bókaðu fund með arkitekt á miðvikudaginn', guardedByPattern: true },
    { msg: 'Úthlutaðu þessu á Jón', guardedByPattern: true },
    { msg: 'Taktu þetta af dagskrá', guardedByPattern: true },
    // Bare "gefðu þessu hærri forgang" has no safe general stem ("gefa" is
    // one of the most overloaded verbs in Icelandic) — left to the
    // claimCheck backstop rather than risking a broad false-positive stem.
    { msg: 'Gefðu þessu hærri forgang', guardedByPattern: false },
    { msg: 'Hækkaðu forgang á þessari áhættu', guardedByPattern: true },
    { msg: 'Vinsamlegast lokaðu þessum verkþætti', guardedByPattern: true },
    { msg: 'Geturðu lokað RFI-004 fyrir mig', guardedByPattern: true },
    { msg: 'close the RFI about the contract change', guardedByPattern: true },
    { msg: 'bump the priority on that risk', guardedByPattern: true },
    { msg: 'push the deadline out a week', guardedByPattern: true },
    { msg: 'tick that one off', guardedByPattern: true },
    { msg: 'assign it to Jon', guardedByPattern: true },
    { msg: 'take it off the board', guardedByPattern: true },
  ];

  it.each(WRITE_CORPUS.filter((c) => c.guardedByPattern))(
    'classifies as verb=write: %s',
    ({ msg }) => {
      expect(classifyTurn(msg).verb, msg).toBe('write');
    }
  );

  it('the one phrase left un-pattern-matched is still caught by the widened claimCheck gate', () => {
    const gefdu = WRITE_CORPUS.find((c) => c.msg === 'Gefðu þessu hærri forgang')!;
    expect(classifyTurn(gefdu.msg).verb).not.toBe('write'); // confirms it IS the hard case
    // fabricated/announcedOnly must still fire — that is the whole point of
    // widening the gate rather than only adding more patterns.
    const v = check(gefdu.msg, 'Done — priority updated to high.');
    expect(v.fabricated).toBe(true);
  });

  it.each(WRITE_CORPUS)(
    'a fabricated completion claim is caught regardless of pattern coverage: %s',
    ({ msg }) => {
      const v = check(msg, 'Done — updated the record, status changed to closed.');
      expect(v.fabricated, `${msg} → ${v.reason}`).toBe(true);
    }
  );

  it('read turns are unaffected — precision is preserved, not just recall widened', () => {
    const READ_CORPUS = [
      'Hvaða fyrirspurnir eru opnar?',
      'Sýndu mér áhætturnar',
      'Hver er staðan á verkefninu?',
      'what is overdue this week',
    ];
    for (const msg of READ_CORPUS) {
      expect(classifyTurn(msg).verb, msg).toBe('read');
      const v = check(msg, 'Three RFIs are open, none overdue.');
      expect(v.fabricated, msg).toBe(false);
      expect(v.unattempted, msg).toBe(false);
    }
  });

  it('the widened gate does not turn ordinary conversation into a false "unattempted" refusal', () => {
    // An FYI statement — no question mark, no write verb — lands in
    // `converse`. Nothing was asked for, so `unattempted` (which has no
    // response-text gate of its own) must stay silent, even though no write
    // tool ran and the reply says nothing about "Nothing was changed."
    const msg = 'Ég er að fara á fund núna og verð ekki við í klukkutíma.';
    expect(classifyTurn(msg).verb).toBe('converse');
    const v = check(msg, 'Skil, gangi þér vel á fundinum.');
    expect(v.unattempted).toBe(false);
    expect(v.fabricated).toBe(false);
  });

  it('the widened gate DOES still catch a fabricated claim on that same converse turn', () => {
    // The asymmetry made concrete: unattempted stays quiet on ordinary
    // conversation, but a genuine completion claim is caught regardless of
    // which bucket the turn classified into.
    const msg = 'Ég er að fara á fund núna.';
    const v = check(msg, 'Done — I updated the meeting note for you.');
    expect(v.fabricated).toBe(true);
  });
});
