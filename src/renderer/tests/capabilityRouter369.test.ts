/**
 * 3.69.1 — the capability router, measured against the phrasings the review
 * used. Each row that changed was WRONG in 3.69.0 (noted inline), measured with
 * the same battery before any fix was written.
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime';
import { explicitCanonicalAsks, routeCapability, type CapabilityTarget } from '../lib/atlasRuntime/capability';

type Row = [message: string, surface: Record<string, unknown>, target: CapabilityTarget, type?: string];
const OPEN = { artifactId: 'art_open' };

const CASES: Row[] = [
  ['Hvað eru stærstu áhætturnar?', {}, 'answer_in_chat'],
  ['Búðu til framkvæmdaáætlun.', {}, 'create_artifact', 'execution_plan'],
  // 3.69.0: answer_in_chat — "fundardagskrá" was not a recognised work product.
  ['Búðu til fundardagskrá fyrir morgundaginn.', {}, 'create_artifact', 'meeting_agenda'],
  // 3.69.0: create_canonical_records (calendar) — an agenda became an event.
  ["Create an agenda for tomorrow's coordination meeting", {}, 'create_artifact', 'meeting_agenda'],
  ['Gerðu þetta að formlegu Verkís skjali.', OPEN, 'publish_artifact'],
  ['Þetta er tilbúið. Gerðu formlegt Verkís skjal, útgáfa 01.', OPEN, 'publish_artifact'],
  // 3.69.0: answer_in_chat — "töfluna" (a declined form) missed the structure words.
  ['Bættu ábyrgðaraðila við töfluna.', OPEN, 'edit_artifact'],
  ['Færðu rafmagnsrof og einangrun lagna fremst í undirbúninginn.', OPEN, 'edit_artifact'],
  ['Farðu yfir þetta.', { sourceMaterialPresent: true }, 'review_source_material'],
  ['Farðu yfir þetta.', {}, 'answer_in_chat'],
  ['Búðu til verkþátt.', {}, 'create_canonical_records'],
  // 3.69.0: answer_in_chat — "gerðu" (make) was not a create verb.
  ['Gerðu skýrslu um stöðu verkefnisins.', {}, 'create_artifact', 'weekly_report'],
  ['Hvað stendur í skýrslunni?', {}, 'search_project_knowledge'],
  ['Uppfærðu skýrsluna.', {}, 'edit_artifact'],
  // 3.69.0: answer_in_chat — a dropped accent and a dropped "á".
  ['Buðu til framkvæmdaætlun fyrir framleiðslugolfið', {}, 'create_artifact', 'execution_plan'],
  // 3.69.0: search_project_knowledge.
  ['Gerðu svo formlegt skjal úr þessu.', OPEN, 'publish_artifact'],
  ['Nei, ég meinti hitt.', OPEN, 'answer_in_chat'],
  // 3.69.0: publish_artifact for all three.
  ['What is the issue with RFI-031?', {}, 'answer_in_chat'],
  ['Birtu mér lista yfir opnar áhættur', {}, 'answer_in_chat'],
  ['Export the RFI list to CSV', {}, 'answer_in_chat'],
  // 3.69.0: create_artifact — the plan is the source; tasks are what is created.
  ['Review this execution plan and create tasks for anything missing.', OPEN, 'create_canonical_records'],
  ["Update the execution plan, but don't change any project tasks.", OPEN, 'edit_artifact'],
  ["Prepare a risk review, don't create any risks.", {}, 'create_artifact', 'risk_review'],
  ['Create a risk review and add the missing risks to the register.', {}, 'create_artifact', 'risk_review'],
  ['Publish this and update the task deadlines mentioned in it.', OPEN, 'publish_artifact'],
  // 3.69.0: create_canonical_records with the PROJECT register ("verkefni").
  ['Búðu til verkefni fyrir þau atriði sem við þurfum að fylgja eftir.', OPEN, 'create_canonical_records'],
  // 3.69.0: answer_in_chat.
  ['Notaðu þetta til að uppfæra áætlunina.', { ...OPEN, sourceMaterialPresent: true }, 'edit_artifact'],
  ['Lokaðu RFI-031.', {}, 'update_canonical_records'],
  ['Fix this.', {}, 'answer_in_chat'],
  ['Lagaðu þetta.', OPEN, 'edit_artifact'],
  ['Update all overdue tasks.', {}, 'update_canonical_records'],
  ['Create tasks from all missing actions in this document.', OPEN, 'create_canonical_records'],
  // Questions about the past never route to an action (3.69.0: create_canonical_records).
  ['Did you create the task?', {}, 'answer_in_chat'],
  ['Er búið að birta skjalið?', OPEN, 'answer_in_chat'],
  // A register write inside an open document stays a register write.
  ['Uppfærðu RFI-031 í svarað', OPEN, 'update_canonical_records'],
];

describe('the capability router — measured phrasings', () => {
  it.each(CASES)('%s %j → %s', (message, surface, target, type) => {
    const decision = routeCapability(message, classifyTurn(message), surface as any);
    expect(decision.target).toBe(target);
    if (type) expect(decision.artifact?.type).toBe(type);
  });

  it('"tasks from the document" is flagged, so the envelope reads it as TASKS', () => {
    const decision = routeCapability(
      'Búðu til verkefni fyrir þau atriði sem við þurfum að fylgja eftir.',
      classifyTurn('Búðu til verkefni fyrir þau atriði sem við þurfum að fylgja eftir.'),
      OPEN
    );
    expect(decision.tasksFromDocument).toBe(true);
  });
});

describe('the live phrasings from the Gemini acceptance', () => {
  it('"Bættu stuttum kafla aftast …" with a document open edits it (was a canonical create)', () => {
    const message = 'Bættu stuttum kafla aftast um frágang og afhendingu, með þeim atriðum sem eru enn óstaðfest.';
    const decision = routeCapability(message, classifyTurn(message), { artifactId: 'art_open' });
    expect(decision.target).toBe('edit_artifact');
    expect(decision.documentOps).toEqual(['edit']);
    expect(decision.canonicalAsks).toEqual([]);
  });

  it('site notes are material: their register words are not asks', () => {
    expect(explicitCanonicalAsks('- rafverktaki segist geta fært kapalstiga í næstu viku\n- skrá áhættu vegna asbests\n\nNotaðu þetta til að uppfæra áætlunina.')).toEqual([]);
  });

  it('an explicit clause is an ask', () => {
    expect(explicitCanonicalAsks('Publish this and update the task deadlines mentioned in it.')).toContain('task');
  });
});

describe('"verkefnin" with a document open are the document’s tasks (found live)', () => {
  const OPEN = { projectId: 'p1', artifactId: 'art_1', artifactType: 'execution_plan' };
  it('"Búðu til verkefnin aftur." with a document open is tasks-from-document, never a project create', () => {
    const m = 'Búðu til verkefnin aftur.';
    const d = routeCapability(m, classifyTurn(m), OPEN as any);
    expect(d.tasksFromDocument).toBe(true);
    expect(d.target).toBe('create_canonical_records');
  });
  it('"Create the tasks again." with a document open, likewise', () => {
    const m = 'Create the tasks again.';
    expect(routeCapability(m, classifyTurn(m), OPEN as any).tasksFromDocument).toBe(true);
  });
  it('without an open document the rule does not apply', () => {
    const m = 'Búðu til verkefnin aftur.';
    expect(routeCapability(m, classifyTurn(m), { projectId: 'p1' } as any).tasksFromDocument).not.toBe(true);
  });
});
