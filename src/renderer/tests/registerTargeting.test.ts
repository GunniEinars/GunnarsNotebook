/**
 * Register updates resolve a row by name, or refuse — never by guess.
 *
 * `update_task` / `update_project` / `update_event` have resolved by name since
 * the Ölgerðin incident. The seven register updates still demanded a literal
 * UUID: `update_rfi` with "RFI-004" reached Rust as an id, and only the Rust
 * existence guard stopped it. Nothing was corrupted, but a PM refers to
 * "RFI-004", never to a UUID, and on a 4B CPU model a failed tool call costs a
 * whole re-plan cycle — in the autonomous loop the work simply does not happen.
 *
 * These pin the two halves of the rule: a human reference resolves, and an
 * ambiguous or unknown one refuses with the candidate list instead of writing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

let rfis: any[] = [];
let risks: any[] = [];
let cos: any[] = [];
let transmittals: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  const write = (rows: any[]) => {
    const row = rows.find((r) => r.id === args.id);
    if (!row) throw new Error(`${command}: row not found`);
    Object.assign(row, args.data);
    return { ...row };
  };
  switch (command) {
    case 'rfi:list': return [...rfis];
    case 'risk:list': return [...risks];
    case 'co:list': return [...cos];
    case 'transmittal:list': return [...transmittals];
    case 'rfi:update': return write(rfis);
    case 'risk:update': return write(risks);
    case 'co:update': return write(cos);
    case 'transmittal:update': return write(transmittals);
    case 'project:list': return [{ id: PROJECT, name: 'Ölgerðin' }];
    default: return null;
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
    { id: uuid(1), rfiNo: 'RFI-004', subject: 'Frágangur á þakkanti', status: 'open', response: '' },
    { id: uuid(2), rfiNo: 'RFI-007', subject: 'Lagnaleiðir í kjallara', status: 'open', response: '' },
  ];
  risks = [
    { id: uuid(3), title: 'Steypuvinna gæti tafist', status: 'open', riskScore: 20 },
    { id: uuid(4), title: 'Afhending stálgrindar', status: 'open', riskScore: 12 },
  ];
  cos = [
    { id: uuid(5), coNumber: 'CO-007', title: 'Viðbótarburðarvirki', status: 'submitted' },
    { id: uuid(6), coNumber: 'CO-009', title: 'Breytt lagnaleið', status: 'submitted' },
  ];
  transmittals = [
    { id: uuid(7), refNo: 'TR-011', title: 'Burðarþolsteikningar', status: 'pending' },
    { id: uuid(8), refNo: 'TR-012', title: 'Lagnateikningar', status: 'pending' },
  ];
  invoke.mockClear();
});

const run = async (name: string, args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority([
      'update_rfi',
      'update_risk',
      'update_submittal',
      'update_transmittal',
      'update_change_order',
      'update_interface',
      'update_bidder',
    ]),
  });
};

describe('register updates resolve by human reference', () => {
  it('finds an RFI by its number and writes only that row', async () => {
    const res = await run('update_rfi', { id: 'RFI-004', status: 'answered', response: 'Sjá svar.' });

    expect(res.content).toContain('RFI-004');
    expect(rfis[0].status).toBe('answered');
    expect(rfis[1].status).toBe('open'); // untouched
  });

  it('finds an RFI by its subject', async () => {
    await run('update_rfi', { id: 'Lagnaleiðir í kjallara', status: 'answered' });

    expect(rfis[1].status).toBe('answered');
    expect(rfis[0].status).toBe('open');
  });

  it('finds a risk by title and reports the row that was written', async () => {
    const res = await run('update_risk', { id: 'Steypuvinna gæti tafist', status: 'mitigating' });

    expect(res.content).toContain('Steypuvinna gæti tafist');
    expect(risks[0].status).toBe('mitigating');
    expect(risks[1].status).toBe('open');
  });

  it('finds a change order by its number', async () => {
    await run('update_change_order', { id: 'CO-009', status: 'approved' });

    expect(cos[1].status).toBe('approved');
    expect(cos[0].status).toBe('submitted');
  });

  it('finds a transmittal by its reference', async () => {
    // 'acknowledged' was the fixture here, and it is not a transmittal status —
    // the register renders draft/sent/under_review/approved/rejected/superseded/
    // cancelled. The test passed because nothing validated the value, which is
    // the same "hand-written mock data validated nothing" trap the hand-over
    // document fell into. Use a real one.
    await run('update_transmittal', { id: 'TR-012', status: 'approved' });

    expect(transmittals[1].status).toBe('approved');
    expect(transmittals[0].status).toBe('pending');
  });

  it('refuses a status the register cannot render, and lists the real ones', async () => {
    const before = transmittals[1].status;
    const res = await run('update_transmittal', { id: 'TR-012', status: 'acknowledged' });

    // Never coerced to a default: silently rewriting a sent transmittal back to
    // draft because a model produced an unknown word is worse than refusing.
    expect(transmittals[1].status).toBe(before);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('superseded');
    expect(res.content).toMatch(/Nothing was changed.$/);
  });

  it('still accepts a real UUID', async () => {
    await run('update_rfi', { id: uuid(2), status: 'closed' });

    expect(rfis[1].status).toBe('closed');
    expect(rfis[0].status).toBe('open');
  });
});

describe('register updates refuse rather than guess', () => {
  it('writes nothing when the reference matches no row', async () => {
    const res = await run('update_rfi', { id: 'RFI-999', status: 'answered' });

    expect(res.content).toMatch(/No RFI matching/i);
    expect(rfis.every((r) => r.status === 'open')).toBe(true);
  });

  it('writes nothing when the reference is ambiguous, and lists the candidates', async () => {
    risks.push({ id: uuid(9), title: 'Steypuvinna gæti tafist vegna veðurs', status: 'open', riskScore: 9 });

    // A partial needle hitting two rows. (The full title "Steypuvinna gæti
    // tafist" would resolve — an exact match deliberately beats a superset.)
    const res = await run('update_risk', { id: 'Steypuvinna', status: 'closed' });

    expect(res.content).toMatch(/matches 2 risks/i);
    expect(res.content).toContain(uuid(3));
    expect(res.content).toContain(uuid(9));
    expect(risks.every((r) => r.status === 'open')).toBe(true);
  });

  it('writes nothing when no reference is given at all', async () => {
    const res = await run('update_risk', { status: 'closed' });

    expect(res.content).toMatch(/which risk/i);
    expect(risks.every((r) => r.status === 'open')).toBe(true);
  });

  it('does not apply a lookup title as a rename', async () => {
    // `title` names the row here; applying it as a rename is what corrupted the
    // row in the original incident.
    await run('update_transmittal', { title: 'Lagnateikningar', status: 'approved' });

    expect(transmittals[1].status).toBe('approved');
    expect(transmittals[1].title).toBe('Lagnateikningar'); // not re-written
    expect(transmittals[0].title).toBe('Burðarþolsteikningar');
  });
});

/**
 * An update that changes nothing is not an action — on registers too.
 *
 * `update_task` got this guard after the Menningarhúsið action log showed one
 * task "updated" fifteen times to a status it already had. The registers had
 * the same hole: `update_rfi` to the status an RFI is already in would write,
 * emit a data-changed event (waking the loop again), and be logged as a
 * successful action. `resolveRegisterTarget` already returns the row, so the
 * check costs nothing.
 */
describe('a register update that changes nothing is refused', () => {
  it('refuses when the RFI already has that status', async () => {
    rfis[0].status = 'answered';
    const res = await run('update_rfi', { id: 'RFI-004', status: 'answered' });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/already/i);
    expect(res.content).toMatch(/Nothing was changed\.$/);
  });

  it('still writes when one field differs', async () => {
    rfis[0].status = 'answered';
    const res = await run('update_rfi', { id: 'RFI-004', status: 'answered', response: 'Nýtt svar.' });

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(rfis[0].response).toBe('Nýtt svar.');
  });

  it('refuses when the risk is already in that state', async () => {
    risks[0].status = 'mitigating';
    const res = await run('update_risk', { id: 'Steypuvinna gæti tafist', status: 'mitigating' });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Steypuvinna gæti tafist');
  });

  it('names the row so the refusal is actionable, not just a rejection', async () => {
    rfis[1].status = 'answered';
    const res = await run('update_rfi', { id: 'RFI-007', status: 'answered' });

    expect(res.content).toContain('RFI-007');
  });
});

/**
 * The executor accepting a name is only half the fix — the model has to be TOLD.
 *
 * Reported live, the fourth round on the same RFI. The user asked
 *
 *     "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR"
 *
 * and Atlas answered with a 33-row `list_rfis` dump and closed nothing. The
 * turn after it worked, because the listing had put the ids into `workingSet`
 * and the model finally had one.
 *
 * It listed because it had no advertised way not to. All seven register updates
 * resolve a reference number or a title through `resolveRegisterTarget` — and
 * all seven described `id` as "RFI ID" / "Risk ID" / "Change order ID", offered
 * no `targetName`, and marked `id` REQUIRED. So a user who names a row by its
 * subject leaves the model with exactly one legal move: list first, then guess
 * which id. That is the four-step chain `entityPreflight` exists to collapse and
 * the one a 4B degrades on.
 *
 * It is worse on local, where `renderToolCatalog('local')` strips descriptions:
 * the parameter NAME is the model's entire knowledge of the argument, and `id`
 * says "UUID" and nothing else. Which is why the fix is a named argument, not
 * better prose — `targetName` is the house pattern `update_task`,
 * `update_contact`, `update_deliverable`, `update_email`,
 * `update_procurement_package` and `update_coordination_milestone` already use,
 * and `resolveRegisterTarget` has read it since the day it was written.
 */
describe('the register update schemas advertise the resolution they already have', () => {
  const RESOLVE_BY_NAME = [
    'update_rfi',
    'update_risk',
    'update_change_order',
    'update_transmittal',
    'update_submittal',
    'update_bidder',
    'update_interface',
  ];

  const schemaFor = async (name: string) => {
    const { getChatTools } = await import('../lib/toolSchemas');
    const tool = getChatTools().find((t) => t.function.name === name);
    expect(tool, `${name} is not advertised at all`).toBeTruthy();
    return tool!.function.parameters as { properties: Record<string, any>; required?: string[] };
  };

  it.each(RESOLVE_BY_NAME)('%s offers targetName', async (name) => {
    const params = await schemaFor(name);
    expect(Object.keys(params.properties), `${name} must advertise targetName`).toContain(
      'targetName'
    );
  });

  it.each(RESOLVE_BY_NAME)('%s does not require an id', async (name) => {
    const params = await schemaFor(name);
    // Requiring `id` while offering `targetName` contradicts itself, and a model
    // that must fill a required id when it has only a title invents a UUID —
    // which is the Ölgerðin failure. Every other update tool that resolves by
    // name requires nothing.
    expect(params.required ?? [], `${name} must not require id`).not.toContain('id');
  });

  it.each(RESOLVE_BY_NAME)('%s tells the model a name resolves, not only an id', async (name) => {
    const params = await schemaFor(name);
    const described = `${params.properties.id?.description ?? ''} ${params.properties.targetName?.description ?? ''}`;
    expect(described, `${name} still describes id as a bare identifier`).toMatch(
      /name|title|subject|number|resolve/i
    );
  });

  it('the local catalogue carries targetName in the signature, where descriptions are stripped', async () => {
    const { renderToolCatalog } = await import('../lib/toolCatalog');
    const local = renderToolCatalog('local');
    // Only assert the ones local actually gets — the long tail is cloud-only.
    const line = local.split('\n').find((l) => l.startsWith('- update_rfi('));
    expect(line, 'update_rfi is not in the local catalogue').toBeTruthy();
    expect(line!).toContain('targetName');
    // The old signature: `update_rfi(id*, …)` — a required UUID and nothing else.
    expect(line!).not.toContain('id*');
  });
});

describe('the live request resolves in one step', () => {
  const SUBJECT = 'Ítrekun: Breytingar á samningi - JAR og BUR';

  beforeEach(() => {
    rfis.push({ id: uuid(9), rfiNo: '', subject: SUBJECT, status: 'under_review', response: '' });
  });

  it('closes the RFI the user named, with no list_rfis in between', async () => {
    const res = await run('update_rfi', { targetName: SUBJECT, status: 'closed' });

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(rfis.find((r) => r.subject === SUBJECT).status).toBe('closed');
    expect(res.content).toContain(SUBJECT);
  });

  it('leaves every other RFI alone', async () => {
    await run('update_rfi', { targetName: SUBJECT, status: 'closed' });

    expect(rfis[0].status).toBe('open');
    expect(rfis[1].status).toBe('open');
  });

  it('still refuses a name that matches nothing, rather than picking a row', async () => {
    const res = await run('update_rfi', { targetName: 'Engin svona beiðni til', status: 'closed' });

    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(rfis.every((r) => r.status !== 'closed')).toBe(true);
  });
});
