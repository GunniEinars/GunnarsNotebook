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
  return toolExecutor.execute({ name, args } as any);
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
