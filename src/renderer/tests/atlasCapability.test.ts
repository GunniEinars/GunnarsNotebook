/**
 * Can Atlas actually reach the tool the request needs?
 *
 * `toolInvariant.test.ts` proves advertised ⊆ gate ⊆ implemented. That is
 * satisfied perfectly by a tool advertised only on CLOUD while the user is
 * running local — and it is satisfied by a tool advertised to nobody at all,
 * which is how `search_knowledge_base` sat fully built and unreachable.
 *
 * This is the missing link: intent → selection → pool, end to end. It asks the
 * question a user asks — "can Atlas do this?" — rather than a question about
 * lists.
 *
 * It was written because the answer on local was no, in a way nothing could
 * see. `intent.ts`'s REGISTERS table already claimed `fetch_inbox`, `log_email`,
 * `schedule_reminder`, `link_entity`, `compare_cost_estimate` and
 * `reconcile_estimate` — every one of them mapped, ready, and pointing at tools
 * that were **not in `LOCAL_TOOL_NAMES`**. So "skoðaðu pósthólfið" classified
 * perfectly as the email register, `selectTools` narrowed correctly, and the
 * subset it returned could not contain a single tool that reads mail. The
 * classifier knowing exactly what the user wants while the pool cannot serve it
 * is the worst shape a capability gap takes: it reads as refusal, not absence.
 *
 * The exclusion list was drawn up when the FULL catalogue went to the model on
 * every message. `atlasRuntime/toolSelection.ts` ended that premise and the list
 * was never revisited.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn, routeCapability, selectTools } from '../lib/atlasRuntime';
import { getChatTools, getLocalChatTools } from '../lib/toolSchemas';

// ── One adapter mock for the whole file ──────────────────────────────────────
const SUBJECT = 'Ítrekun: Breytingar á samningi - JAR og BUR';
let rfis: any[] = [];
let risks: any[] = [];
let notes: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'rfi:list':
      return [...rfis];
    case 'risk:list':
      return [...risks];
    case 'note:list':
      return [...notes];
    case 'note:update': {
      const row = notes.find((n) => n.id === args.id);
      if (!row) throw new Error('note not found');
      Object.assign(row, args.data);
      return { ...row };
    }
    case 'note:updateEmbedding':
      return null;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  rfis = [
    { id: 'rfi-live', rfiNo: '', subject: SUBJECT, status: 'under_review' },
    { id: 'rfi-004', rfiNo: 'RFI-004', subject: 'Frágangur á þakkanti', status: 'submitted' },
    { id: 'rfi-other', rfiNo: '', subject: 'Öndun dælubrunns og fitugildru', status: 'answered' },
  ];
  risks = [
    { id: 'risk-1', title: 'Mikil vexti á fjárfærslum vegna frammáttu á samningi', status: 'mitigating' },
  ];
  notes = [
    { id: 'note-1', title: 'Fundargerð 12. ágúst', content: 'a' },
    { id: 'note-2', title: 'Fundargerð 19. ágúst', content: 'b' },
    { id: 'note-3', title: 'Yfirlit yfir áhættur', content: 'c' },
  ];
  invoke.mockClear();
});

/**
 * A realistic request, and the tool that must be reachable to serve it.
 *
 * Every one of these is something the app can already do and Atlas was asked
 * to do; the assertion is only that a LOCAL turn can get to it.
 */
const NEEDS: Array<[string, string]> = [
  // ── Outlook: Atlas's only inbound sense ────────────────────────────────
  ['Skoðaðu pósthólfið og segðu mér hvað er nýtt', 'fetch_inbox'],
  ['Check the inbox for anything new on Faxatorg', 'fetch_inbox'],
  ['Skráðu tölvupóstinn frá Arkís á verkefnið', 'log_email'],
  ['Log the email from the client about the change order', 'log_email'],
  ['Merktu þennan tölvupóst sem afgreiddan', 'update_email'],
  // ── Acting later ───────────────────────────────────────────────────────
  ['Minntu mig á að ítreka RFI-004 á föstudaginn', 'schedule_reminder'],
  ['Remind me to follow up on this on Friday', 'schedule_reminder'],
  // ── Consequence ────────────────────────────────────────────────────────
  ['Tengdu RFI-007 við verkþáttinn Steypuvinna', 'link_entities'],
  // ── Money ──────────────────────────────────────────────────────────────
  ['Berðu saman kostnaðaráætlanirnar tvær', 'compare_cost_estimates'],
  ['Stemmdu af kostnaðaráætlun við fjárhagsáætlun', 'reconcile_estimate'],
  // ── The registers, which were already local and must stay so ───────────
  ['Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR', 'update_rfi'],
  ['Uppfærðu áhættuna um seinkun á stálgrind í mitigating', 'update_risk'],
  ['Update the transmittal TR-012 to approved', 'update_transmittal'],
  ['Skráðu fundargerð frá hönnunarfundi í dag', 'create_meeting_minutes'],
  // The live Notebook question: the record must be readable, not only listable.
  ['Hvað er í nýjustu fundargerðinni fyrir G9?', 'read_meeting_minutes'],
  ['What is in the latest meeting minutes for G9?', 'read_meeting_minutes'],
  ['Hvað segir útboðsskjalið um steypu?', 'search_knowledge_base'],
];

describe('a local turn can reach the tool its request needs', () => {
  const localNames = new Set(getLocalChatTools().map((t) => t.function.name));

  it.each(NEEDS)('%s', (message, tool) => {
    expect(localNames, `${tool} is not in the local pool at all`).toContain(tool);

    const intent = classifyTurn(message);
    const selection = selectTools({
      target: 'local',
      intent,
      available: getLocalChatTools(),
    });
    const selected = selection.tools.map((t) => t.function.name);
    expect(
      selected,
      `"${message}" classified as ${intent.verb}/${[...intent.registers].join('+') || 'no register'} ` +
        `and the ${selection.tools.length}-tool subset did not include ${tool}`
    ).toContain(tool);
  });
});

/**
 * A task plan is a REVIEWABLE PROPOSAL, not a work product — and it must stay
 * one when the user names the source documents it is based on. Reported live:
 * "Gerðu mér verkefnaáætlun með 8 verkþáttum … úr skjölunum" classified `read`,
 * exposed the `artifact` register, and routed to `create_artifact`; the model
 * read the registers instead of proposing the batch even though the proposal
 * tool was advertised. The English rule only knew "task plan"; the Icelandic
 * phrasing and the source-document mention defeated it.
 */
describe('an Icelandic task plan is a proposal, not a work product', () => {
  const request =
    'Gerðu mér verkefnaáætlun með 8 verkþáttum fyrir þetta verkefni. ' +
    'Notaðu eigendur og dagsetningar úr skjölunum. Ekki búa þá til strax; sýndu mér áætlunina fyrst.';

  it('routes to propose_canonical_records and offers the proposal tool', () => {
    const intent = classifyTurn(request);
    expect(intent.proposal, request).toBe(true);
    expect(intent.proposalRegister).toBe('task');
    expect(routeCapability(request, intent).target).toBe('propose_canonical_records');

    const selection = selectTools({ target: 'cloud', intent, available: getChatTools() });
    const names = selection.tools.map((t) => t.function.name);
    expect(names, selection.reason).toContain('propose_canonical_records');
  });

  it('does not turn "draft an execution plan" into a task plan', () => {
    const english = 'Draft a detailed execution plan for the production-floor changes.';
    const intent = classifyTurn(english);
    expect(routeCapability(english, intent).target).not.toBe('propose_canonical_records');
  });
});

/**
 * A multi-part workflow that also asks to CREATE A PROJECT is a project turn,
 * not a task-only proposal — including when it states a task count. Found while
 * independently verifying the lead-only rule: the count-only branch below the
 * proposal branch still routed "create a project … create a task plan with 8
 * tasks …" to `propose_canonical_records`, which withholds `create_project`.
 * The object rule comes from the SAME predicate the chat authority uses, so a
 * "project plan"/"project tasks" mention does not clear the way.
 */
describe('a multi-part project creation is not reduced to a task proposal', () => {
  const withoutCount =
    'Atlas, create a new engineering project called North Harbor Development. ' +
    'Set up the project structure, review the supplied project documents, identify requirements, ' +
    'create a task plan, register risks and decisions, prepare a project status report and tell me what I should do next.';
  const withCount =
    'Búðu til verkefni sem heitir "Harbor Probe". Búðu síðan til verkefnaáætlun með 8 verkþáttum, ' +
    'skráðu áhættur og búðu til stöðuskýrslu.';

  it.each([withoutCount, withCount])('routes as a project workflow, never proposal-only: %s', (message) => {
    const intent = classifyTurn(message);
    expect(intent.proposal, message).toBe(false);
    expect(routeCapability(message, intent).target, message).not.toBe('propose_canonical_records');
  });

  it('still turns a count-only task request into a reviewable plan', () => {
    const message =
      'Create these eight project tasks, assign the specified owners and due dates, and organize them by priority.';
    const intent = classifyTurn(message);
    expect(routeCapability(message, intent).target).toBe('propose_canonical_records');
  });
});

describe('local stays a strict subset of cloud', () => {
  it('advertises nothing locally that cloud does not also have', () => {
    const cloud = new Set(getChatTools().map((t) => t.function.name));
    const orphans = getLocalChatTools()
      .map((t) => t.function.name)
      .filter((n) => !cloud.has(n));
    expect(orphans, 'local-only tools cannot exist — cloud is the superset').toEqual([]);
  });

  it('keeps every create/update verb for the registers reachable offline', () => {
    const local = new Set(getLocalChatTools().map((t) => t.function.name));
    for (const verb of [
      'create_rfi', 'update_rfi',
      'create_risk', 'update_risk',
      'create_submittal', 'update_submittal',
      'create_change_order', 'update_change_order',
      'create_transmittal', 'update_transmittal',
      'create_contact', 'update_contact',
      'create_deliverable', 'update_deliverable',
      'create_interface', 'update_interface',
      'add_bidder', 'update_bidder',
    ]) {
      expect(local, `${verb} must be reachable offline`).toContain(verb);
    }
  });
});

/**
 * Resolving a row the user NAMED, before the model runs.
 *
 * `entityPreflight` collapsed the four-step chain for "RFI-004" and returned
 * immediately for "Ítrekun: Breytingar á samningi - JAR og BUR" — a row named
 * just as exactly, in the phrasing a PM actually uses, and the phrasing behind
 * every round of the live incident. A regex found the number; nothing looked at
 * the title the user had typed out in full.
 */
describe('preflight resolves a row the user named by title', () => {
  const preflight = async (message: string) => {
    const { preflightEntities } = await import('../lib/atlasRuntime/entityPreflight');
    return preflightEntities(message, classifyTurn(message));
  };

  it('resolves the live request to the exact row, before inference', async () => {
    const out = await preflight(`Lokaðu RFI — ${SUBJECT}`);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('rfi-live');
    expect(out[0].via).toBe('title');
  });

  it('is indifferent to case and to which dash was typed', async () => {
    // The row stores "samningi - JAR", the user typed an em-dash. Treating
    // those as different characters is how a certain match silently fails.
    const out = await preflight(
      'lokaðu rfi — ítrekun: breytingar á samningi — jar og bur'
    );
    expect(out.map((e) => e.id)).toEqual(['rfi-live']);
  });

  it('still resolves a reference number, and calls it a reference', async () => {
    const out = await preflight('Lokaðu RFI-004');
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('rfi-004');
    expect(out[0].via).toBe('reference');
  });

  it('resolves a risk named by title — a register with no reference number', async () => {
    const out = await preflight(
      'Uppfærðu áhættuna Mikil vexti á fjárfærslum vegna frammáttu á samningi í closed'
    );
    expect(out.map((e) => e.id)).toEqual(['risk-1']);
  });

  it('resolves nothing when the title matches no row', async () => {
    expect(await preflight('Lokaðu RFI — engin svona beiðni til')).toEqual([]);
  });

  it('does not scan titles on a READ turn', async () => {
    // A read turn can call list_* freely; the chain only needs collapsing where
    // a missing id costs a re-plan cycle or invites an invented one.
    expect(await preflight('Sýndu mér allar RFI')).toEqual([]);
  });

  it('names a row once, even when both its number and its title are given', async () => {
    const out = await preflight('Lokaðu RFI-004 — Frágangur á þakkanti');
    expect(out).toHaveLength(1);
    expect(out[0].via).toBe('reference');
  });
});

/**
 * The last write in the app that resolved by guess.
 *
 * `update_note` took the FIRST substring hit with no ambiguity check —
 * `allNotes.find(n => n.title.includes(_noteTitle))` — so "Fundargerð" wrote to
 * whichever meeting note came back first. Exactly the shape `targetResolution`
 * was built to end after the Ölgerðin incident, still live here because this
 * handler predates the module and nothing pointed at it.
 */
describe('update_note resolves or refuses — it never guesses', () => {
  const run = async (args: Record<string, unknown>) => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const { testAuthority } = await import('./helpers/testAuthority');
    return toolExecutor.execute({ name: 'update_note', args } as any, {
      mutationAuthority: testAuthority(['update_note']),
    });
  };

  it('refuses an ambiguous title instead of writing to the first hit', async () => {
    const res = await run({ targetName: 'Fundargerð', content: 'nýtt efni' });

    expect(res.metadata?.notApplied).toBe(true);
    // `wasApplied()` reads the contract sentence by CONTAINMENT, and an
    // ambiguous refusal deliberately follows it with the candidate list — that
    // is what makes the refusal actionable rather than just a rejection.
    expect(res.content).toContain('Nothing was changed.');
    expect(res.content).toContain('Fundargerð 12. ágúst');
    expect(notes[0].content).toBe('a');
    expect(notes[1].content).toBe('b');
  });

  it('writes when the title names exactly one note', async () => {
    const res = await run({ targetName: 'Fundargerð 19. ágúst', content: 'nýtt efni' });

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(notes[1].content).toBe('nýtt efni');
    expect(notes[0].content).toBe('a');
  });

  it('refuses a title that matches nothing', async () => {
    const res = await run({ targetName: 'Ekkert svona minnisblað', content: 'x' });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });

  it('does not apply a lookup title as a rename', async () => {
    // `title` with no id is how the caller NAMED the note. Writing it back as
    // the new title is what corrupted a row in the original incident.
    await run({ title: 'Yfirlit yfir áhættur', content: 'uppfært' });

    expect(notes[2].title).toBe('Yfirlit yfir áhættur');
    expect(notes[2].content).toBe('uppfært');
  });

  it('never writes the lookup alias onto the row', async () => {
    // update_note builds its payload by SPREADING the remaining args, unlike
    // the seven register updates which whitelist each field — so `targetName`
    // left in the spread would be stored as note data.
    await run({ targetName: 'Fundargerð 12. ágúst', content: 'uppfært' });

    expect(notes[0]).not.toHaveProperty('targetName');
  });
});
