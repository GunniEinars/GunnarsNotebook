/**
 * `listTasksGrounding.test.ts`, propagated to the registers that had the same hole.
 *
 * The task fix landed alone. Four register read tools kept the exact defect it
 * was written to kill — each withholding the one temporal field its register
 * exists to track:
 *
 *   list_rfis            no `responseDue`   — the ÍST 35 response deadline
 *   list_risks           no `dueDate`       — the mitigation deadline
 *   list_change_orders   no `dateRequired`  — when the money needs an answer
 *   list_transmittals    no `sentDate`      — what every staleness check reads
 *
 * So "which RFIs are late?" or "what will burn me this week?" reached the model
 * with statuses and titles and no dates at all — and, as the Ölgerðin incident
 * showed, a model asked a question about dates with no dates does not decline.
 * It answers, and the answer is invented.
 *
 * `PmBriefingWidget`, `observationLayer` and `atlasRiskNarrativeService` all read
 * these fields already. Atlas was the only reader never handed them.
 *
 * Each case below asserts the date is stated, that a genuinely unset one SAYS so
 * rather than being silently omitted, that lateness is flagged rather than left
 * to a 4B model comparing epoch milliseconds, and that the id still survives —
 * a listing Atlas cannot act from is the trap `workingSet.ts` exists for.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const DAY = 86_400_000;
const now = () => Date.now();
const iso = (ms: number) => new Date(ms).toISOString().split('T')[0];

let rfis: any[] = [];
let risks: any[] = [];
let cos: any[] = [];
let transmittals: any[] = [];

const invoke = vi.fn(async (command: string) => {
  switch (command) {
    case 'rfi:list':
      return rfis;
    case 'risk:list':
      return risks;
    case 'co:list':
      return cos;
    case 'transmittal:list':
      return transmittals;
    case 'project:list':
      return [{ id: PROJECT, name: 'Menningarhúsið í Skagafirði' }];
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

const run = async (name: string) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return (await toolExecutor.execute({ name, args: { projectId: PROJECT } } as any)).content;
};

beforeEach(() => {
  const t = now();
  rfis = [
    // Awaiting a response and past the date — the case the register exists for.
    { id: 'a1b2c3d4-0000-4000-8000-000000000001', rfiNo: 'RFI-004', subject: 'Loftræsing í varðveisluhúsi', status: 'submitted', responseDue: t - 9 * DAY, costImpact: true, projectId: PROJECT },
    // Answered and past the date — settled, so NOT overdue.
    { id: 'a1b2c3d4-0000-4000-8000-000000000002', rfiNo: 'RFI-005', subject: 'Brunavarnir', status: 'answered', responseDue: t - 20 * DAY, costImpact: false, projectId: PROJECT },
    // Genuinely unset.
    { id: 'a1b2c3d4-0000-4000-8000-000000000003', rfiNo: 'RFI-006', subject: 'Frágangur þaks', status: 'draft', responseDue: null, costImpact: false, projectId: PROJECT },
  ];
  risks = [
    // `mitigating` is OPEN — the Menningarhúsið row that vanished from 15 checks.
    { id: 'b1b2c3d4-0000-4000-8000-000000000001', title: 'Mikil vexti á fjárfærslum', status: 'mitigating', riskScore: 25, owner: 'GOE', dueDate: t - 5 * DAY, projectId: PROJECT },
    { id: 'b1b2c3d4-0000-4000-8000-000000000002', title: 'Tafir á aðföngum', status: 'closed', riskScore: 9, owner: '', dueDate: t - 40 * DAY, projectId: PROJECT },
    { id: 'b1b2c3d4-0000-4000-8000-000000000003', title: 'Veðurálag', status: 'open', riskScore: 6, owner: '', dueDate: null, projectId: PROJECT },
  ];
  cos = [
    { id: 'c1b2c3d4-0000-4000-8000-000000000001', coNumber: 'CO-002', title: 'Viðbót við lagnir', status: 'submitted', costImpact: 4_850_000, dateRequired: t - 3 * DAY, projectId: PROJECT },
    { id: 'c1b2c3d4-0000-4000-8000-000000000002', coNumber: 'CO-003', title: 'Breyting á gluggum', status: 'approved', costImpact: 1_200_000, dateRequired: t - 30 * DAY, projectId: PROJECT },
    { id: 'c1b2c3d4-0000-4000-8000-000000000003', coNumber: 'CO-004', title: 'Aukaverk í kjallara', status: 'draft', costImpact: 0, dateRequired: null, projectId: PROJECT },
  ];
  transmittals = [
    { id: 'd1b2c3d4-0000-4000-8000-000000000001', refNo: 'TR-011', title: 'Teikningasett B', status: 'sent', sentTo: 'Arkís ehf.', sentDate: t - 45 * DAY, projectId: PROJECT },
    { id: 'd1b2c3d4-0000-4000-8000-000000000002', refNo: 'TR-012', title: 'Reyndarteikningar', status: 'draft', sentTo: '', sentDate: null, projectId: PROJECT },
  ];
  invoke.mockClear();
});

describe('list_rfis carries the response deadline', () => {
  it('states the response date and anchors the list with today', async () => {
    const out = await run('list_rfis');
    expect(out).toContain(iso(rfis[0].responseDue));
    expect(out).toContain(`today is ${iso(now())}`);
  });

  it('flags an RFI still awaiting a response past its date as OVERDUE', async () => {
    const out = await run('list_rfis');
    expect(out.split('\n').find((l) => l.includes('RFI-004'))).toContain('OVERDUE');
  });

  it('does NOT call an answered RFI overdue, however old the date', async () => {
    const out = await run('list_rfis');
    expect(out.split('\n').find((l) => l.includes('RFI-005'))).not.toContain('OVERDUE');
  });

  it('says "no response date" rather than omitting the field', async () => {
    const out = await run('list_rfis');
    expect(out.split('\n').find((l) => l.includes('RFI-006'))).toContain('no response date');
  });

  it('still carries every id — a listing Atlas cannot act from is the trap', async () => {
    const out = await run('list_rfis');
    for (const r of rfis) expect(out).toContain(r.id);
  });
});

describe('list_risks carries the mitigation deadline', () => {
  it('states the mitigation date and anchors with today', async () => {
    const out = await run('list_risks');
    expect(out).toContain(iso(risks[0].dueDate));
    expect(out).toContain(`today is ${iso(now())}`);
  });

  it('treats `mitigating` as open, so its passed deadline is OVERDUE', async () => {
    const out = await run('list_risks');
    // The exact row that scored 25 and was counted as neither open nor critical.
    expect(out.split('\n').find((l) => l.includes('Mikil vexti'))).toContain('OVERDUE');
  });

  it('does not call a closed risk overdue', async () => {
    const out = await run('list_risks');
    expect(out.split('\n').find((l) => l.includes('Tafir'))).not.toContain('OVERDUE');
  });

  it('says "no mitigation date" rather than omitting it', async () => {
    const out = await run('list_risks');
    expect(out.split('\n').find((l) => l.includes('Veðurálag'))).toContain('no mitigation date');
  });

  it('scores a legacy snake_case row through riskScoreOf, not a raw field read', async () => {
    risks = [
      { id: 'b1b2c3d4-0000-4000-8000-000000000009', title: 'Legacy row', status: 'open', risk_score: 20, dueDate: null, projectId: PROJECT },
    ];
    const out = await run('list_risks');
    expect(out).toContain('20/25');
  });
});

describe('list_change_orders carries the decision deadline and real money', () => {
  it('states the decision date and anchors with today', async () => {
    const out = await run('list_change_orders');
    expect(out).toContain(iso(cos[0].dateRequired));
    expect(out).toContain(`today is ${iso(now())}`);
  });

  it('flags a still-pending CO past its required date', async () => {
    const out = await run('list_change_orders');
    expect(out.split('\n').find((l) => l.includes('CO-002'))).toContain('OVERDUE');
  });

  it('does not chase a CO that has already been decided', async () => {
    const out = await run('list_change_orders');
    expect(out.split('\n').find((l) => l.includes('CO-003'))).not.toContain('OVERDUE');
  });

  it('says "no decision date" rather than omitting it', async () => {
    const out = await run('list_change_orders');
    expect(out.split('\n').find((l) => l.includes('CO-004'))).toContain('no decision date');
  });

  it('renders cost through formatCurrency, not as a bare integer', async () => {
    const out = await run('list_change_orders');
    // ISK, assembled by currencyFormat — never a raw `4850000`.
    expect(out).not.toContain('4850000');
    expect(out.split('\n').find((l) => l.includes('CO-002'))).toMatch(/4\.850\.000/);
  });
});

describe('list_transmittals carries the sent date', () => {
  it('states the sent date and anchors with today', async () => {
    const out = await run('list_transmittals');
    expect(out).toContain(iso(transmittals[0].sentDate));
    expect(out).toContain(`today is ${iso(now())}`);
  });

  it('says "not yet sent" for a draft rather than omitting the field', async () => {
    const out = await run('list_transmittals');
    expect(out.split('\n').find((l) => l.includes('TR-012'))).toContain('not yet sent');
  });

  it('invents no OVERDUE flag — the register defines no deadline column', async () => {
    const out = await run('list_transmittals');
    expect(out).not.toContain('OVERDUE');
  });
});
