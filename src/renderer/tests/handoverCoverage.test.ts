/**
 * The hand-over document must show everything, and lie about nothing.
 *
 * This is the one artefact a departing PM hands to the person taking over, and
 * it had no test at all. It had drifted badly:
 *
 *   - Six registers were missing entirely — Procurement (Útboð, v22), Design
 *     Coordination (Samræming, v23/v24), Contacts (v17), Meeting Minutes (v21),
 *     Deliverables, and the newer coordination interfaces. The document looked
 *     complete because an absent section is indistinguishable from an empty one.
 *   - Money was formatted `en-US` / `USD`, so a 45.000.000 kr. budget printed as
 *     `$45,000,000` on a Verkís project.
 *   - Nothing was HTML-escaped, so an `&` in a project name or an RFI subject
 *     silently corrupted the rest of the document.
 *   - The open-task list used `status !== 'done'`, which lists shelved
 *     (`archived`) work to the incoming owner as still outstanding.
 *
 * These assert the document's content, not its shape — the same discipline as
 * `dateFormat.test.ts`, and for the same reason: a test that green-lights a bug
 * the user is staring at is worse than no test.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MONTHS_IS_SHORT } from '../lib/dateFormat';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const DAY = 86_400_000;

/** Rows returned per IPC command; each test overwrites what it cares about. */
let rows: Record<string, any[]> = {};
let projectRow: any = {};

/** The HTML actually handed to the printer. */
let printed = '';

const invoke = vi.fn(async (command: string, _args: any) => {
  if (command === 'project:get') return projectRow;
  return rows[command] ?? [];
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

vi.mock('../lib/exportUtils', () => ({
  printHtmlReport: (html: string) => { printed = html; return true; },
  downloadCSV: () => {},
}));

import { exportHandoverAsPDF, HANDOVER_SECTIONS } from '../lib/handoverService';

beforeEach(() => {
  printed = '';
  rows = {};
  projectRow = {
    id: PROJECT,
    name: 'Ölgerðin — endurbygging',
    description: 'Endurbygging á framleiðsluhúsi',
    status: 'active',
    budget: 45_000_000,
    startDate: Date.UTC(2026, 0, 15),
    endDate: Date.UTC(2027, 5, 30),
  };
  invoke.mockClear();
});

const generate = async () => { await exportHandoverAsPDF(PROJECT); return printed; };

describe('register coverage', () => {
  it('names every register the app maintains', () => {
    // If a register is added to the app it is added here. Deliberately a literal
    // list: the point is that adding a register forces a decision about the
    // handover, rather than the handover silently staying behind.
    expect([...HANDOVER_SECTIONS].sort()).toEqual([
      'changeOrders', 'contacts', 'coordination', 'costEstimates', 'deliverables',
      'disciplines', 'events', 'meetingMinutes', 'notes', 'procurement', 'rfi',
      'risks', 'submittals', 'tasks', 'transmittals',
    ]);
  });

  it('reads every register from the backend, not just the original six', async () => {
    await generate();
    const asked = invoke.mock.calls.map((c) => c[0]);
    for (const cmd of [
      'rfi:list', 'co:list', 'risk:list', 'submittal:list', 'transmittal:list',
      'procurementPackage:list', 'procurementBidder:list',
      'coordinationMilestone:list', 'coordinationInterface:list',
      'contact:list', 'meetingMinutes:list', 'deliverable_list',
      'discipline:list', 'task:list', 'note:list', 'event:list',
      // The largest number on the project, absent from the handover until v3.45.0.
      'costEstimate:list',
    ]) {
      expect(asked, `handover never asked for ${cmd}`).toContain(cmd);
    }
  });

  it('renders a section for every register even when it holds no rows', async () => {
    const html = await generate();
    for (const heading of [
      'RFI register', 'Change orders', 'Transmittal register', 'Submittal register',
      'Risk register', 'Procurement', 'Design coordination', 'Meeting minutes',
      'Key contacts', 'Deliverables', 'Open tasks', 'Key notes',
      'Kostnaðaráætlun',
    ]) {
      expect(html, `no section headed "${heading}"`).toContain(heading);
    }
    // An empty register says so — it is never dropped, because a missing section
    // reads as "no such work" rather than "nothing recorded".
    expect(html).toContain('No RFIs recorded for this project.');
    expect(html).toContain('No procurement packages recorded for this project.');
    expect(html).toContain('No coordination gates defined for this project.');
    expect(html).toContain('No contacts linked to this project.');
    expect(html).toContain('No meeting minutes recorded for this project.');
    expect(html).toContain('No deliverables recorded for this project.');
    expect(html).toContain('No cost estimate recorded for this project.');
  });

  it('carries the cost estimate, its total AND the vísitala it is quoted at', async () => {
    // A total without its price level cannot be compared to anything or quoted
    // to a client, and an incoming PM cannot recover it after the fact. Real
    // M-Hús figures: 1.198.697.302 kr. at vísitala 129,5.
    rows['costEstimate:list'] = [
      {
        id: 'e1',
        projectId: PROJECT,
        title: 'M-Hús kostnaðaráætlun verkfræðifaga',
        version: 2,
        status: 'parsed',
        grandTotal: 1_198_697_302,
        updatedAt: Date.now(),
        notes: '',
        dataJson: JSON.stringify({
          sheets: [],
          summaryTotals: [],
          metadata: { priceIndex: { value: 129.5, date: '2026-08-01' } },
        }),
      },
    ];

    const html = await generate();
    expect(html).toContain('Kostnaðaráætlun');
    expect(html).toContain('M-Hús kostnaðaráætlun verkfræðifaga');
    // Money through formatCurrency — never a raw integer, and never USD.
    expect(html).toContain('1.198.697.302');
    expect(html).toContain('kr.');
    expect(html).not.toContain('$1,198,697,302');
    // The price level, with an Icelandic decimal comma.
    expect(html).toContain('vísitala 129,5');
  });

  it('carries the newer registers all the way into the document', async () => {
    rows['procurementPackage:list'] = [{
      id: 'p1', projectId: PROJECT, packageNo: 'ÚB-01', name: 'Jarðvinna',
      category: 'Verktaka', respLead: 'GE', status: 'Bidding', currency: 'ISK',
      estimatedValue: 12_000_000, bidCloseDate: Date.now() + 10 * DAY, data: {},
    }];
    rows['coordinationMilestone:list'] = [{
      id: 'g1', projectId: PROJECT, name: 'Hlið 2 — Frumhönnun', sequence: 2,
      status: 'active', targetDate: Date.now() + 20 * DAY, description: '', data: {},
    }];
    rows['coordinationInterface:list'] = [{
      id: 'i1', projectId: PROJECT, milestoneId: 'g1', title: 'Burðarþol → Lagnir',
      providerLabel: 'BURD', consumerLabel: 'LAGN', status: 'blocked',
      criticality: 5, neededBy: Date.now() - 3 * DAY, owner: 'SJ', notes: '', data: {},
    }];
    rows['contact:list'] = [{
      id: 'c1', name: 'Jón Jónsson', company: 'Verkís', email: 'jon@verkis.is',
      phone: '5551234', role: 'Verkefnastjóri', projects: JSON.stringify([PROJECT]),
    }];
    rows['meetingMinutes:list'] = [{
      id: 'm1', projectId: PROJECT, meetingNo: 'F-04', meetingTitle: 'Hönnunarfundur',
      summary: 'Farið yfir lagnaleiðir', language: 'is', meetingDate: '15.10.2026', createdAt: Date.now(),
    }];
    rows['deliverable_list'] = [{
      id: 'd1', projectId: PROJECT, code: 'A-101', title: 'Grunnmynd 1. hæð',
      status: 'in_progress', plannedHours: 40, actualHours: 12, revisionCount: 2,
      plannedDue: Date.now() - 5 * DAY, phase: 'Verkhönnun',
    }];

    const html = await generate();
    expect(html).toContain('ÚB-01');
    expect(html).toContain('Jarðvinna');
    expect(html).toContain('Hlið 2 — Frumhönnun');
    expect(html).toContain('Burðarþol → Lagnir');
    expect(html).toContain('Jón Jónsson');
    expect(html).toContain('Hönnunarfundur');
    expect(html).toContain('A-101');
  });

  it('links only the contacts attached to this project', async () => {
    rows['contact:list'] = [
      { id: 'c1', name: 'Jón Jónsson', projects: JSON.stringify([PROJECT]), company: '', email: '', phone: '', role: '' },
      { id: 'c2', name: 'Anna Annasdóttir', projects: JSON.stringify(['some-other-project']), company: '', email: '', phone: '', role: '' },
      { id: 'c3', name: 'Broken Row', projects: 'not json', company: '', email: '', phone: '', role: '' },
    ];
    const html = await generate();
    expect(html).toContain('Jón Jónsson');
    expect(html).not.toContain('Anna Annasdóttir');
    expect(html).not.toContain('Broken Row');
  });
});

describe('money', () => {
  it('renders the budget in ISK, not dollars', async () => {
    const html = await generate();
    expect(html).toContain('45.000.000 kr.');
    expect(html).not.toContain('$45,000,000');
    expect(html).not.toContain('$');
  });

  it('groups change-order values the Icelandic way', async () => {
    rows['co:list'] = [{ id: 'co1', coNumber: 'CO-001', title: 'Viðbót', status: 'approved', costImpact: 1_250_000 }];
    const html = await generate();
    expect(html).toContain('1.250.000 kr.');
  });

  it('honours a package currency other than ISK', async () => {
    rows['procurementPackage:list'] = [{
      id: 'p1', projectId: PROJECT, packageNo: 'ÚB-01', name: 'Stálgrind', category: '',
      respLead: '', status: 'Evaluation', currency: 'EUR', data: {}, bidCloseDate: Date.now() - DAY,
    }];
    rows['procurementBidder:list'] = [{
      id: 'b1', packageId: 'p1', projectId: PROJECT, companyName: 'Stál ehf.',
      contactPerson: '', email: '', phone: '', status: 'Invited', bidAmount: 500_000,
      currency: 'EUR', originalBidValidity: Date.now() - DAY, notes: '', data: {},
    }];
    const html = await generate();
    expect(html).toContain('500.000 EUR');
  });
});

describe('real row shapes', () => {
  /**
   * These use the field names the Rust list commands ACTUALLY return, captured
   * from the live Menningarhúsið í Skagafirði project. The previous versions of
   * this document read `coNo`, `value`, `dateSubmitted` and `assignedTo` — none
   * of which exist on a real row. Every change order rendered as a UUID
   * fragment with a `—` date and the register total read `0 kr.`, which is a
   * lie about money on a handover document. Hand-written mock data using the
   * *declared* type names passed the whole time.
   */
  it('reads coNumber, costImpact and dateRaised off a real change order', async () => {
    rows['co:list'] = [{
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      coNumber: '1', coType: 'variation', title: 'Breytingar LAGNA',
      costImpact: 13_640_000, status: 'approved',
      raisedBy: 'Verkís hf.', dateRaised: Date.UTC(2026, 4, 3), dateApproved: null,
    }];
    const html = await generate();
    expect(html).toContain('13.640.000 kr.');       // not "—"
    expect(html).toContain('>1<');                   // the CO number, not a UUID slice
    expect(html).not.toContain('aaaaaa');            // never the id fragment
    expect(html).toContain('03.05.2026');            // dateRaised, not a dash
    expect(html).toContain('Verkís hf.');            // raisedBy, not requestedBy
    expect(html).toContain('Approved 13.640.000 kr.');
  });

  it('still honours the legacy aliases, so old rows do not regress', async () => {
    rows['co:list'] = [{ id: 'co1', coNo: 'CO-009', title: 'Gamalt', status: 'approved', value: 500_000, requestedBy: 'Ístak', dateSubmitted: Date.UTC(2026, 0, 9) }];
    const html = await generate();
    expect(html).toContain('CO-009');
    expect(html).toContain('500.000 kr.');
    expect(html).toContain('Ístak');
  });

  it('reads assignee off a real task', async () => {
    rows['task:list'] = [{
      id: 't1', title: 'Ljúka við burðarþol', status: 'in-progress',
      assignee: 'Sigrún Jónsdóttir', projectId: PROJECT, priority: 'high',
    }];
    const html = await generate();
    expect(html).toContain('Sigrún Jónsdóttir');
  });

  it('never prints a blank identifier cell for a row with no reference number', async () => {
    // Eight live change orders carry `coNumber: ''` rather than null, so a `??`
    // fallback passed the empty string straight through and the reader had no
    // way to refer to those rows at all.
    rows['co:list'] = [
      { id: 'f2cedbaa-1111-2222-3333-444444444444', coNumber: '', title: 'CO-001: Stækkun húss', status: 'approved', costImpact: 0 },
    ];
    const html = await generate();
    expect(html).not.toContain('<td class="col-no"></td>');
    expect(html).toContain('f2cedb');
  });

  it('renders a JSON-array recipient as names, not raw brackets', async () => {
    rows['transmittal:list'] = [{
      id: 'tx1', refNo: 'TR-001', title: 'Burðarþolsteikningar', status: 'approved',
      sentTo: JSON.stringify(['Teiknistofan ehf.-Jón Jónsson', 'Teiknistofan ehf.-Anna Jónsdóttir']),
      sentDate: Date.UTC(2026, 5, 1),
    }];
    const html = await generate();
    expect(html).toContain('Teiknistofan ehf.-Jón Jónsson, Teiknistofan ehf.-Anna Jónsdóttir');
    expect(html).not.toContain('[&quot;');
    expect(html).not.toContain('&quot;]');
  });

  it('counts a risk under active mitigation as open', async () => {
    // The live register's highest-scoring risk carries `mitigating`, which the
    // old `status === 'open'` check missed — so the PDF reported zero open
    // risks on a project whose top exposure scores 25.
    rows['risk:list'] = [
      { id: 'k1', title: 'Mikil vexti á fjárfærslum', category: 'general', likelihood: 5, impact: 5, riskScore: 25, status: 'mitigating', owner: '', mitigation: '' },
      { id: 'k2', title: 'Hönnunarbreytingar', category: 'general', likelihood: 4, impact: 4, riskScore: 16, status: 'mitigated', owner: '', mitigation: '' },
      { id: 'k3', title: 'Tímaskortur', category: 'general', likelihood: 3, impact: 4, riskScore: 12, status: 'closed', owner: '', mitigation: '' },
    ];
    const html = await generate();
    expect(html).toContain('3 total · 1 open · 1 critical');
    expect(html).toContain('1 Critical risk');
    expect(html).not.toContain('3 total · 0 open');
  });
});

describe('escaping', () => {
  it('does not let an ampersand in a project name corrupt the document', async () => {
    projectRow.name = 'Hönnun & ráðgjöf';
    const html = await generate();
    expect(html).toContain('Hönnun &amp; ráðgjöf');
    expect(html).not.toContain('Hönnun & ráðgjöf');
  });

  it('neutralises markup pasted into a register row', async () => {
    rows['rfi:list'] = [{
      id: 'r1', rfiNo: 'RFI-001', subject: '<script>alert(1)</script>', status: 'open',
      priority: 'high', raisedBy: 'GE',
    }];
    const html = await generate();
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('task accounting', () => {
  const task = (id: string, status: string, extra: any = {}) =>
    ({ id, title: `Verk ${id}`, status, projectId: PROJECT, ...extra });

  it('does not list archived work to the incoming owner as outstanding', async () => {
    rows['task:list'] = [
      task('1', 'todo'),
      task('2', 'archived'),
      task('3', 'done'),
    ];
    const html = await generate();
    expect(html).toContain('Verk 1');
    // `archived` is terminal but NOT completed — it is shelved, not outstanding.
    expect(html).not.toContain('Verk 2');
    expect(html).not.toContain('Verk 3');
  });

  it('keeps archived work out of the completion percentage', async () => {
    rows['task:list'] = [
      task('1', 'done'), task('2', 'done'),
      task('3', 'todo'),
      task('4', 'archived'), task('5', 'archived'),
    ];
    const html = await generate();
    // 2 done of 3 counted = 67%. Counting the two archived rows would give 40%.
    expect(html).toContain('2 of 3 tasks completed');
    expect(html).toContain('>67%<');
    expect(html).toContain('2 archived, excluded');
  });

  it('puts an unrecognised status in a bucket rather than losing the task', async () => {
    rows['task:list'] = [task('1', 'todo'), task('2', 'weird-status'), task('3', 'blocked')];
    const html = await generate();
    // Losing a task off the board is worse than showing one too many.
    expect(html).toContain('Verk 2');
  });
});

describe('honesty', () => {
  it('does not raise a priority action for a register that is empty', async () => {
    const html = await generate();
    expect(html).not.toContain('0 Blocked tasks');
    expect(html).not.toContain('0 Open RFIs');
    expect(html).not.toContain('0 Critical risks');
    expect(html).toContain('Nothing outstanding across any register');
  });

  it('raises one when the rows are actually there', async () => {
    rows['task:list'] = [{ id: 't1', title: 'Stopp', status: 'blocked', projectId: PROJECT }];
    rows['risk:list'] = [{
      id: 'k1', title: 'Steypuvinna gæti tafist', category: 'Schedule',
      likelihood: 5, impact: 4, riskScore: 20, status: 'open',
    }];
    const html = await generate();
    expect(html).toContain('1 Blocked task');
    expect(html).toContain('1 Critical risk');
  });

  it('prints no page margin, so WebView2 adds no header strip', async () => {
    const html = await generate();
    expect(html).toContain('@page { size: A4; margin: 0mm; }');
    expect(html).toMatch(/body\s*\{[^}]*margin:\s*16mm/);
  });

  it('renders dates and times without asking Intl for a locale', async () => {
    // A FIXED calendar date made this test a time bomb: "upcoming events" is
    // relative to now, so once 15 October 2026 passed the row was filtered out
    // and the time assertion failed for a reason that had nothing to do with
    // formatting. Keep the row genuinely upcoming and keep the 24-hour time.
    const upcoming = new Date();
    upcoming.setDate(upcoming.getDate() + 3);
    upcoming.setHours(14, 30, 0, 0);
    rows['event:list'] = [{
      id: 'e1', title: 'Verkfundur', projectId: PROJECT,
      startDate: upcoming.getTime(),
    }];
    const html = await generate();
    // 24-hour, Icelandic date parts — never `2:30 PM` / a machine-locale month.
    expect(html).toContain('14:30');
    expect(html).toContain(`<div class="event-day">${upcoming.getDate()}</div>`);
    expect(html).toContain(
      `<div class="event-month">${MONTHS_IS_SHORT[upcoming.getMonth()]}</div>`,
    );
    expect(html).not.toContain('PM');
  });
});
