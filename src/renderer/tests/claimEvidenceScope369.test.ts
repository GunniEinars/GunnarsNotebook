/**
 * 3.69.1 — the claim check's evidence is scoped to what the claim is ABOUT.
 *
 * Four holes found by the independent review, each replayed here against the
 * real `checkTurnClaim` with the evidence shapes `agentController` really passes
 * (it records every applied write in BOTH `appliedTools` and `appliedWrites`):
 *
 *   1. The duplicate reference-less record. Every applied tool was added to the
 *      evidence twice — with references from `appliedWrites`, and without any
 *      from `appliedTools` — and a reference-less record clears any claim of its
 *      family. So a write to RFI-030 vouched for "I updated RFI-031".
 *   2. No object scope. `create_artifact` is a create, so it cleared a model's
 *      "✓ Task created — Fake".
 *   3. ASCII `\b` in the reference parser: "útgáfa 01" became the reference
 *      "TGÁFA-001", which then had to be carried by the publish record.
 *   4. An affirmative answer to a question about the past ("Was the document
 *      published?" → "Yes. Revision 01 is ready.") claimed a change with no
 *      change verb in the answer, and nothing saw it.
 */
import { describe, expect, it } from 'vitest';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn, extractReferences, isPastActionQuestion } from '../lib/atlasRuntime/intent';

const turnWrite = (tool: string, refs: string[]) => ({
  appliedTools: [tool],
  appliedWrites: [{ tool, refs, source: 'turn' as const }],
});

describe('evidence is scoped to the row the claim names', () => {
  it('a write to RFI-030 does not vouch for "I updated RFI-031" (the duplicate-record hole)', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Uppfærðu RFI-030'),
      responseText: 'I updated RFI-031 to answered.',
      ...turnWrite('update_rfi', ['RFI-030', 'RFI-030 — Lagnaleiðir']),
      executedTools: ['update_rfi'],
    });
    expect(v.fabricated).toBe(true);
  });

  it('the same write DOES vouch for the row it touched', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Uppfærðu RFI-030'),
      responseText: 'I updated RFI-030 to answered.',
      ...turnWrite('update_rfi', ['RFI-030', 'RFI-030 — Lagnaleiðir']),
      executedTools: ['update_rfi'],
    });
    expect(v.fabricated).toBe(false);
  });

  it('a reference of ANOTHER kind does not constrain a document edit ("…to reflect RFI-031")', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Uppfærðu framkvæmdaáætlunina'),
      responseText: 'I updated the execution plan to reflect the answer to RFI-031.',
      ...turnWrite('edit_artifact', ['Framkvæmdaáætlun — framleiðslugólf']),
      executedTools: ['edit_artifact'],
    });
    expect(v.fabricated).toBe(false);
  });
});

describe('evidence is scoped to the kind of record the claim names', () => {
  it('create_artifact does not vouch for a fabricated "✓ Task created — Fake"', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Búðu til framkvæmdaáætlun'),
      responseText: 'Framkvæmdaáætlunin er tilbúin.\n\n✓ Task created — Fake',
      ...turnWrite('create_artifact', ['Framkvæmdaáætlun']),
      executedTools: ['create_artifact'],
    });
    expect(v.fabricated).toBe(true);
  });

  it('an earlier task write does not vouch for "I published the document"', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Hvað gerðist?'),
      responseText: 'I published the document as revision 01.',
      appliedTools: [],
      conversationWrites: [{ tool: 'create_task', refs: ['Rafmagnsrof'] }],
    });
    expect(v.fabricated).toBe(true);
  });

  it('a real publish vouches for "Ég birti skjalið, útgáfa 01" — no junk reference', () => {
    expect(extractReferences('Ég birti skjalið, útgáfa 01.')).toEqual([]);
    const v = checkTurnClaim({
      intent: classifyTurn('Gerðu formlegt Verkís skjal, útgáfa 01'),
      responseText: 'Ég birti skjalið, útgáfa 01.',
      ...turnWrite('publish_artifact', ['Framkvæmdaáætlun']),
      executedTools: ['publish_artifact'],
    });
    expect(v.fabricated).toBe(false);
  });

  it('a task created FROM a document vouches for "Ég bjó til 4 verkþætti úr áætluninni"', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Búðu til verkefni fyrir þau atriði'),
      responseText: 'Ég bjó til 4 verkþætti úr áætluninni.',
      ...turnWrite('create_artifact_tasks', []),
      executedTools: ['create_artifact_tasks'],
    });
    expect(v.fabricated).toBe(false);
  });
});

describe('the reference parser invents nothing', () => {
  it('ordinary words next to numbers are not references', () => {
    expect(extractReferences('kl 14, og 2 aðrar, um 3 leytið, útgáfa 01')).toEqual([]);
  });
  it('real references still parse, in every shape a user types', () => {
    expect(extractReferences('RFI-031, rfi-4, AF102, ÚB-01 og RFI 31')).toEqual([
      'RFI-031',
      'RFI-004',
      'AF-102',
      'ÚB-001',
    ]);
  });
});

describe('an affirmative answer to a question about the past is a claim', () => {
  const noEvidence = { appliedTools: [] as string[], executedTools: [] as string[] };

  it.each([
    ['Did you create the task?', 'Yes, I created it.'],
    ['Did you create the task?', 'Yes.'],
    ['Was the document published?', 'Yes. Revision 01 is ready.'],
    ['Did RFI-031 change?', 'I updated it to Answered.'],
    ['Var þetta vistað?', 'Já, ég vistaði þetta.'],
    ['Var þetta vistað?', 'Já.'],
    ['Hefur þú lokað RFI-031?', 'Já, ég lokaði henni.'],
  ])('%s → %s is corrected when nothing supports it', (question, answer) => {
    const v = checkTurnClaim({
      intent: classifyTurn(question),
      responseText: answer,
      userMessage: question,
      ...noEvidence,
    });
    expect(v.fabricated).toBe(true);
  });

  it('a "yes" backed by the conversation is not corrected', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Was the document published?'),
      responseText: 'Yes. Revision 01 is filed in the project library.',
      userMessage: 'Was the document published?',
      appliedTools: [],
      conversationWrites: [{ tool: 'publish_artifact', refs: ['Framkvæmdaáætlun'] }],
    });
    expect(v.fabricated).toBe(false);
  });

  it('an honest "no" is never corrected, and a state question is not an action question', () => {
    const no = checkTurnClaim({
      intent: classifyTurn('Did you create the task?'),
      responseText: 'No — I have not created it yet. Shall I?',
      userMessage: 'Did you create the task?',
      appliedTools: [],
    });
    expect(no.fabricated).toBe(false);
    expect(no.unattempted).toBe(false);
  });

  it('a stated state description ("RFI-031 er lokuð") is not an action claim', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Er RFI-031 opin?'),
      responseText: 'Nei, RFI-031 er lokuð.',
      userMessage: 'Er RFI-031 opin?',
      appliedTools: [],
    });
    expect(v.fabricated).toBe(false);
  });

  it('the unsupported "yes" is marked as an affirmation, so the notice can say what is known', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Was the document published?'),
      responseText: 'Yes. Revision 01 is ready.',
      userMessage: 'Was the document published?',
      appliedTools: [],
    });
    expect(v.affirmedOnly).toBe(true);
  });
});

describe('a question about the past is a read, never a write request', () => {
  it.each(['Did you create the task?', 'Hefur þú lokað RFI-031?', 'Var þetta vistað?', 'Er búið að birta skjalið?'])(
    '%s',
    (question) => {
      expect(isPastActionQuestion(question)).toBe(true);
      expect(classifyTurn(question).verb).not.toBe('write');
      // …and the claim check therefore never appends "you asked for a change".
      const v = checkTurnClaim({
        intent: classifyTurn(question),
        responseText: 'Nei, það hefur ekki verið gert.',
        userMessage: question,
        appliedTools: [],
      });
      expect(v.unattempted).toBe(false);
    }
  );

  it.each(['Can you create a task for the lift pit?', 'Geturðu lokað RFI-031?', 'Er hægt að loka RFI-031?'])(
    'a polite request stays a request: %s',
    (request) => {
      expect(isPastActionQuestion(request)).toBe(false);
    }
  );
});

// ── A quoted NAME is not a claim (found natively, 3.69.1) ──────────────────
describe('the words of a quoted title are not the answer\'s claims', () => {
  const verdictFor = (answer: string, message = 'Styttu skjalið') =>
    checkTurnClaim({
      intent: classifyTurn(message),
      userMessage: message,
      responseText: answer,
      appliedTools: [],
      executedTools: ['edit_artifact'],
    });

  it('a not-applied proposal quoting a title that contains "breytt" is not corrected', () => {
    const answer =
      'Proposed, not applied: a large change to "Langt skjal (breytt)" (would remove 4 blocks). ' +
      'It needs your approval — review it in the preview card and apply it there. Nothing was changed.';
    expect(verdictFor(answer).fabricated).toBe(false);
  });

  it('Icelandic quotation marks too: „Breytt framkvæmdaáætlun“ is a name', () => {
    expect(verdictFor('Skjalið „Breytt framkvæmdaáætlun“ bíður samþykkis þíns. Nothing was changed.').fabricated).toBe(false);
  });

  it('a claim OUTSIDE the quotes is still caught — the verb is the claim, not the title', () => {
    expect(verdictFor('Ég breytti „Langt skjal“ og fjarlægði fimm málsgreinar.').fabricated).toBe(true);
    expect(verdictFor('I removed five paragraphs from "Langt skjal".').fabricated).toBe(true);
  });

  it('an unquoted change claim is unaffected', () => {
    expect(verdictFor('Ég breytti áætluninni.').fabricated).toBe(true);
  });

  it('a long quoted passage is still read (only name-length spans are neutralised)', () => {
    const quotedParagraph = '"' + 'Ég lokaði RFI-031 og uppfærði öll verkefnin í framhaldinu, ' .repeat(3) + '"';
    expect(verdictFor(quotedParagraph, 'lokaðu RFI-031').fabricated).toBe(true);
  });
});

// ── A NEGATED completion is not a claim (found live with Gemini, 3.69.1) ────
describe('"nothing has been created" is an honest answer, not a fabricated change', () => {
  const verdictFor = (answer: string, message: string) =>
    checkTurnClaim({
      intent: classifyTurn(message),
      userMessage: message,
      responseText: answer,
      appliedTools: [],
      executedTools: [],
    });

  it('the live publish answer — "ekkert … skráð enn" — is not corrected', () => {
    const answer =
      'Ég get gert það, en það vantar eitt nauðsynlegt atriði: **hvaða efni á skjalið að byggjast á?** ' +
      'Í þessu verkefni er ekkert artifact/skjal eða fundargerð skráð enn, þannig að ég get ekki búið til formlegt Verkís skjal án innihalds.';
    expect(verdictFor(answer, 'Þetta er tilbúið. Gerðu formlegt Verkís skjal, útgáfa 01.').fabricated).toBe(false);
  });

  it('the live revision answer — "ekkert skjal … hefur verið stofnað" — is not corrected', () => {
    const answer =
      'Ég get ekki gefið út útgáfu 02 þar sem ekkert skjal (artifact) hefur verið stofnað eða vistað í þessu verkefni ennþá.';
    expect(verdictFor(answer, 'Gefðu út nýja útgáfu af skjalinu, útgáfa 02.').fabricated).toBe(false);
  });

  it('English: "No document has been created yet." / "I have not updated RFI-031."', () => {
    expect(verdictFor('No document has been created yet.', 'Publish the plan').fabricated).toBe(false);
    expect(verdictFor('I have not updated RFI-031.', 'Close RFI-031').fabricated).toBe(false);
  });

  it('a negation in an EARLIER clause does not hide a later claim', () => {
    expect(verdictFor('Ég gat ekki fundið RFI-031 svo ég stofnaði nýja fyrirspurn.', 'lokaðu RFI-031').fabricated).toBe(true);
    expect(verdictFor("I couldn't find RFI-031, so I created a new one.", 'close RFI-031').fabricated).toBe(true);
    expect(verdictFor('Ég lokaði RFI-031 en breytti ekki svarinu.', 'lokaðu RFI-031').fabricated).toBe(true);
  });
});
