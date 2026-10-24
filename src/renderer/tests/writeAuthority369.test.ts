/**
 * 3.69.1 — the write authority envelope, the cases the independent review found
 * it got wrong. Every enforcement case runs the REAL `toolExecutor` and reads
 * the rows back, so a refusal is proven to have changed nothing.
 *
 *   • "Lokaðu RFI-031" accepted a write to RFI-310 … RFI-319 (substring match).
 *   • A compound request ("close RFI-031 and move the risk") had its RISK half
 *     refused because a risk title does not contain "RFI-031".
 *   • An explicit id pointing at ANOTHER project's RFI-031 was written — the
 *     3.69.0 test for this asserted only the envelope's derivation.
 *   • "…but don't change any project tasks" WIDENED the envelope to include the
 *     task register it forbade.
 *   • "Búðu til verkefni fyrir þau atriði…" (tasks from the open document)
 *     authorised only a PROJECT create; "Publish this and update the task
 *     deadlines" refused the publish.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime';
import { routeCapability, envelopeHintFor } from '../lib/atlasRuntime/capability';
import {
  deriveWriteEnvelope,
  inheritEnvelope,
  isBareConfirmation,
  checkWriteAuthority,
  namedReferenceVerdict,
  prohibitedRegisters,
} from '../lib/atlasRuntime/writeEnvelope';
import { testAuthority } from './helpers/testAuthority';

const PROJECT_A = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const PROJECT_B = '1a2b3c4d-6b5a-4948-8736-251403f2e1d0';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

let rfis: any[] = [];
let risks: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  const write = (rows: any[]) => {
    const row = rows.find((r) => r.id === args.id);
    if (!row) throw new Error(`${command}: row not found`);
    Object.assign(row, args.data);
    return { ...row };
  };
  switch (command) {
    case 'rfi:list':
      return args?.projectId ? rfis.filter((r) => r.projectId === args.projectId) : [...rfis];
    case 'risk:list':
      return args?.projectId ? risks.filter((r) => r.projectId === args.projectId) : [...risks];
    case 'rfi:update':
      return write(rfis);
    case 'risk:update':
      return write(risks);
    case 'project:list':
      return [
        { id: PROJECT_A, name: 'Ölgerðin', lifecycle: 'active', status: 'active' },
        { id: PROJECT_B, name: 'Brúin', lifecycle: 'active', status: 'active' },
      ];
    case 'project:get':
      return { id: args, name: 'x', lifecycle: 'active', status: 'active' };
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
    { id: uuid(1), rfiNo: 'RFI-031', subject: 'Lagnaleiðir í kjallara', status: 'submitted', projectId: PROJECT_A },
    { id: uuid(2), rfiNo: 'RFI-310', subject: 'Þakkantur', status: 'submitted', projectId: PROJECT_A },
    { id: uuid(3), rfiNo: 'RFI-031', subject: 'Annað verkefni', status: 'submitted', projectId: PROJECT_B },
  ];
  risks = [{ id: uuid(4), title: 'Seinkun á steypu', status: 'open', riskScore: 12, projectId: PROJECT_A }];
  invoke.mockClear();
});

const envelopeFor = (message: string, surface: any = {}) => {
  const intent = classifyTurn(message);
  return deriveWriteEnvelope(message, intent, envelopeHintFor(routeCapability(message, intent, surface)));
};

const run = async (name: string, args: Record<string, unknown>, context: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  // A bounded test authority so these ENVELOPE tests reach the envelope gate
  // (2b-1 makes chat-origin writes refuse at the permission gate, which would
  // otherwise shadow the scope semantics under test). The permission gate
  // itself is proven by `mutationAuthorityExecutor.test.ts`.
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority(['update_rfi', 'update_risk']),
    ...context,
  } as any);
};

describe('row identity is exact, and only for the named reference\'s own register', () => {
  it('RFI-031 does not match RFI-310 (the substring bug)', () => {
    const labels = ['RFI-031 — Lagnaleiðir', 'RFI-310 — Þakkantur'];
    expect(namedReferenceVerdict('RFI-031', 'RFI-310 — Þakkantur', labels)).toBe('mismatch');
    expect(namedReferenceVerdict('RFI-031', 'RFI-31 — Lagnaleiðir', labels)).toBe('match');
    expect(namedReferenceVerdict('RFI-031', 'Seinkun á steypu', ['Seinkun á steypu'])).toBe('not-this-register');
  });

  it('"Lokaðu RFI-031" with the id of RFI-310 is refused and nothing moves', async () => {
    const res = await run('update_rfi', { id: uuid(2), status: 'answered' }, { writeEnvelope: envelopeFor('Lokaðu RFI-031'), projectId: PROJECT_A });
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis.every((r) => r.status === 'submitted')).toBe(true);
  });

  it('a compound request still updates its risk half', async () => {
    const message = 'Lokaðu RFI-031 og settu áhættuna Seinkun á steypu í mitigating';
    const env = envelopeFor(message);
    expect(env.unrestricted).toBe(true);
    const res = await run('update_risk', { targetName: 'Seinkun á steypu', status: 'mitigating' }, { writeEnvelope: env, rawUserMessage: message, projectId: PROJECT_A });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(risks[0].status).toBe('mitigating');
  });

  it('"kl 14" is not a reference, so it cannot veto an ordinary update', async () => {
    const message = 'Settu áhættuna Seinkun á steypu í mitigating fyrir kl 14';
    const env = envelopeFor(message);
    expect(env.references).toEqual([]);
    const res = await run('update_risk', { targetName: 'Seinkun á steypu', status: 'mitigating' }, { writeEnvelope: env, rawUserMessage: message, projectId: PROJECT_A });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(risks[0].status).toBe('mitigating');
  });
});

describe('the same reference in two projects', () => {
  it('an explicit id pointing at the OTHER project\'s RFI-031 is refused', async () => {
    const res = await run(
      'update_rfi',
      { id: uuid(3), status: 'answered' },
      { writeEnvelope: envelopeFor('Lokaðu RFI-031'), projectId: PROJECT_A }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/exists in 2 projects/);
    expect(rfis.find((r) => r.id === uuid(3))?.status).toBe('submitted');
    expect(rfis.find((r) => r.id === uuid(1))?.status).toBe('submitted');
  });

  it('the in-scope RFI-031 is written, by name or by its own id', async () => {
    const res = await run('update_rfi', { id: uuid(1), status: 'answered' }, { writeEnvelope: envelopeFor('Lokaðu RFI-031'), projectId: PROJECT_A });
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(rfis.find((r) => r.id === uuid(1))?.status).toBe('answered');
    expect(rfis.find((r) => r.id === uuid(3))?.status).toBe('submitted');
  });
});

describe('an explicit prohibition is enforced even when the request widened', () => {
  it.each([
    ['Update the execution plan, but don\'t change any project tasks.', 'task'],
    ['Prepare a risk review, don\'t create any risks.', 'risk'],
    ['Uppfærðu áætlunina en ekki breyta neinum verkþáttum.', 'task'],
    ['Búðu til áhættugreiningu en engar nýjar áhættur.', 'risk'],
  ])('%s forbids %s', (message, register) => {
    expect([...prohibitedRegisters(message)]).toContain(register);
    const env = envelopeFor(message, { artifactId: 'art_x' });
    const tool = register === 'task' ? 'update_task' : 'create_risk';
    const check = checkWriteAuthority(tool, env);
    expect(check.allowed).toBe(false);
    expect(check.rule).toBe('prohibited');
    // The authorised document work is untouched by the prohibition — the
    // operation the request asked for (a review is CREATED, a plan is EDITED).
    const documentTool = /prepare|búðu til/i.test(message) ? 'create_artifact' : 'edit_artifact';
    expect(checkWriteAuthority(documentTool, env).allowed).toBe(true);
  });

  it.each(['Don\'t forget to update the tasks.', 'Ekki gleyma að uppfæra verkþættina.'])(
    'a reminder is not a prohibition: %s',
    (message) => {
      expect(prohibitedRegisters(message).size).toBe(0);
    }
  );
});

describe('the capability decides the envelope\'s registers', () => {
  it('tasks from the open document authorise TASKS (via the document), never a project', () => {
    const env = envelopeFor('Búðu til verkefni fyrir þau atriði sem við þurfum að fylgja eftir.', { artifactId: 'art_x' });
    expect(checkWriteAuthority('create_artifact_tasks', env).allowed).toBe(true);
    expect(checkWriteAuthority('create_task', env).allowed).toBe(true);
    expect(checkWriteAuthority('create_project', env).allowed).toBe(false);
  });

  it('"Publish this and update the task deadlines" authorises both halves', () => {
    const env = envelopeFor('Publish this and update the task deadlines mentioned in it.', { artifactId: 'art_x' });
    expect(checkWriteAuthority('publish_artifact', env).allowed).toBe(true);
    expect(checkWriteAuthority('update_task', env).allowed).toBe(true);
  });

  it('a single named RFI still cannot fan out into an artifact or a task', () => {
    const env = envelopeFor('Lokaðu RFI-031');
    expect(checkWriteAuthority('create_task', env).allowed).toBe(false);
    expect(checkWriteAuthority('create_artifact', env).allowed).toBe(false);
  });
});

// ── A document turn authorises the document work it asked for (found live) ──
//
// The live Gemini acceptance: site notes + "Notaðu þetta til að uppfæra
// áætlunina" (update the PLAN) produced two update_task calls (a status and two
// owners, from unconfirmed notes); "add a section about handover" PUBLISHED the
// document; "make it a formal document" CREATED a second artifact. Register
// words in the material or the content made each turn "compound", and a
// compound request widened to unrestricted.
describe('a document turn authorises the document work it asked for — and no silent register writes', () => {
  const OPEN = { artifactId: 'art_x' };
  const SITE_NOTES = [
    'Punktar af vettvangi í morgun:',
    '- AC lagnir (kæling) liggja utan á veggnum sem á að rífa, þarf að færa áður en niðurrif hefst',
    '- kapalstigar fyrir rafmagn í lofti meðfram sama vegg, rafverktaki segist geta fært þá í næstu viku (ekki staðfest)',
    '- burðarþolshönnuður vill skoða göt í burðarvegg áður en sagað er',
    '- einangra þarf rafmagn og vatn áður en vinna hefst, staðfesta með viðhaldsstjóra',
    'Við stefnum á að byrja niðurrif á föstudag.',
    '',
    'Notaðu þetta til að uppfæra áætlunina.',
  ].join('\n');

  it('site notes + "update the plan": the plan may change, the registers may not', () => {
    const env = envelopeFor(SITE_NOTES, OPEN);
    expect(checkWriteAuthority('edit_artifact', env).allowed).toBe(true);
    for (const tool of ['update_task', 'create_task', 'update_rfi', 'create_risk', 'create_artifact_tasks', 'publish_artifact']) {
      expect(checkWriteAuthority(tool, env).allowed, tool).toBe(false);
    }
  });

  it('"add a section about handover" is an edit — it may not publish', () => {
    const env = envelopeFor('Bættu stuttum kafla aftast um frágang og afhendingu, með þeim atriðum sem eru enn óstaðfest.', OPEN);
    expect(checkWriteAuthority('edit_artifact', env).allowed).toBe(true);
    expect(checkWriteAuthority('publish_artifact', env).allowed).toBe(false);
    expect(checkWriteAuthority('update_deliverable', env).allowed).toBe(false);
  });

  it('"make it a formal Verkís document" publishes the open document — it may not create another', () => {
    const env = envelopeFor('Þetta er tilbúið. Gerðu formlegt Verkís skjal, útgáfa 01.', OPEN);
    expect(checkWriteAuthority('publish_artifact', env).allowed).toBe(true);
    expect(checkWriteAuthority('create_artifact', env).allowed).toBe(false);
  });

  it('creating a plan creates the plan — no register writes, no publication', () => {
    const env = envelopeFor(
      'Búðu til ítarlega framkvæmdaáætlun fyrir breytingar á framleiðslugólfi. Notaðu það sem við vitum úr verkefninu og skiptu henni í undirbúning, niðurrif og framkvæmdir.'
    );
    expect(checkWriteAuthority('create_artifact', env).allowed).toBe(true);
    for (const tool of ['create_change_order', 'create_task', 'update_task', 'publish_artifact']) {
      expect(checkWriteAuthority(tool, env).allowed, tool).toBe(false);
    }
  });

  it('a targeted edit may edit — not publish, not create, not touch tasks', () => {
    const env = envelopeFor(
      'Færðu rafmagnsrof og einangrun lagna fremst í undirbúninginn. Bættu við ábyrgðaraðilum þar sem þeir eru þekktir. Settu óstaðfest atriði skýrt fram.',
      OPEN
    );
    expect(checkWriteAuthority('edit_artifact', env).allowed).toBe(true);
    for (const tool of ['publish_artifact', 'create_artifact', 'update_task']) {
      expect(checkWriteAuthority(tool, env).allowed, tool).toBe(false);
    }
  });

  it('an EXPLICIT register ask in the instruction is still honoured', () => {
    const env = envelopeFor('Create a risk review and add the missing risks to the register.');
    expect(checkWriteAuthority('create_artifact', env).allowed).toBe(true);
    expect(checkWriteAuthority('create_risk', env).allowed).toBe(true);
    const both = envelopeFor('Lagaðu töfluna og gefðu skjalið svo út.', OPEN);
    expect(checkWriteAuthority('edit_artifact', both).allowed).toBe(true);
    expect(checkWriteAuthority('publish_artifact', both).allowed).toBe(true);
  });

  it('through the real executor: a register write on the site-notes turn changes nothing', async () => {
    const res = await run(
      'update_risk',
      { targetName: 'Seinkun á steypu', status: 'mitigating' },
      { writeEnvelope: envelopeFor(SITE_NOTES, OPEN), rawUserMessage: SITE_NOTES, projectId: PROJECT_A }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\./);
    expect(risks[0].status).toBe('open');
  });
});

describe('a bare confirmation carries the scope of the request it confirms (found live)', () => {
  // Live: "Búðu til verkefni fyrir þau atriði …" (tasks from the open document),
  // then "Já, búðu þau til." — unclassifiable on its own, so unrestricted, and
  // the model created an RFI alongside the tasks.
  const OPEN = { artifactId: 'art_x' };
  const ASK = 'Búðu til verkefni fyrir þau atriði sem við þurfum að fylgja eftir.';

  it('recognises a confirmation, and nothing that asks for something of its own', () => {
    for (const m of ['Já, búðu þau til.', 'Já', 'yes, go ahead', 'Gerðu það.', 'OK']) {
      expect(isBareConfirmation(m, classifyTurn(m)), m).toBe(true);
    }
    for (const m of [
      'Já, og bættu líka við áhættu um asbest.',
      'Já, lokaðu RFI-012 líka.',
      'Jákvætt svar barst frá verkkaupa í dag og við þurfum að skoða hvað það þýðir fyrir áætlunina í heild.',
      'Hvað vantar?',
    ]) {
      expect(isBareConfirmation(m, classifyTurn(m)), m).toBe(false);
    }
  });

  it('the confirmation of a tasks request authorises tasks — and not an RFI', () => {
    const previous = envelopeFor(ASK, OPEN);
    expect(previous.unrestricted).toBe(false);
    const confirm = 'Já, búðu þau til.';
    const own = envelopeFor(confirm, OPEN);
    expect(own.unrestricted, 'on its own it cannot narrow — which is the hole').toBe(true);
    const inherited = inheritEnvelope(previous);
    expect(checkWriteAuthority('create_task', inherited).allowed).toBe(true);
    expect(checkWriteAuthority('create_artifact_tasks', inherited).allowed).toBe(true);
    expect(checkWriteAuthority('create_rfi', inherited).allowed).toBe(false);
    expect(checkWriteAuthority('create_project', inherited).allowed).toBe(false);
  });

  it('the inherited envelope is a copy — the next turn cannot mutate the previous one', () => {
    const previous = envelopeFor(ASK, OPEN);
    const inherited = inheritEnvelope(previous);
    inherited.registers.add('rfi');
    expect(previous.registers.has('rfi')).toBe(false);
  });

  it('is wired into the chat turn: only a RESTRICTED previous envelope is inherited, within a window', () => {
    const src = readFileSync(join(__dirname, '../lib/agentController.ts'), 'utf8');
    const at = src.indexOf('let writeEnvelope = applyProvenanceToWriteEnvelope(');
    expect(at).toBeGreaterThan(0);
    const block = src.slice(at, at + 1400);
    // Fourth-gate: a bare "yes" may only inherit the previous scope when the
    // turn has a trusted operator message; a legacy composed prompt is noWrite.
    expect(block).toContain('isBareConfirmation(authorityMessage, turnIntent)');
    expect(block).toContain('!previousEnvelope.envelope.unrestricted');
    expect(block).toContain('CONFIRMATION_SCOPE_MS');
    expect(block).toContain('lastTurnEnvelopes.set(envelopeKey');
  });
});
