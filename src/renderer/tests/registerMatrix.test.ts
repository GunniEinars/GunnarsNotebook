/**
 * Every register, on every surface it is supposed to reach.
 *
 * This project's failures are almost never a broken cell — they are a MISSING
 * one. The hand-over rendered 6 of 14 registers and looked complete because an
 * absent section is indistinguishable from an empty one. The planning prompt
 * dropped ids at the boundary, so Atlas could see a problem and had nothing to
 * act with. `update_email` did not exist, so emails were re-flagged forever.
 *
 * Several columns of that matrix already have guards — write tools
 * (`assistantCoverage`), the local catalogue (`aiStackAudit`), planning ids
 * (`planningPromptIds`), the hand-over (`handoverCoverage`), status vocabularies
 * (`registerStatusParity`), backup coverage (derived from `sqlite_master` in
 * Rust). This covers the ones that had none, and states in writing which
 * surfaces a register is *deliberately* absent from — because "nobody noticed"
 * and "we decided" look identical in a codebase until someone writes it down.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

import { getChatTools } from '../lib/toolSchemas';

const SRC = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

interface Register {
  name: string;
  /** Tab id in ProjectDetail, or null with a reason. */
  projectTab: string | null;
  /** The tool Atlas reads it with. */
  readTool: string;
  /** Observation summary the loop builds, or null with a reason. */
  observation: string | null;
  /** Why a null above is a decision rather than an oversight. */
  absentBecause?: string;
}

const REGISTERS: Register[] = [
  { name: 'RFI',           projectTab: 'rfi',           readTool: 'list_rfis',            observation: 'rfiSummary' },
  { name: 'Change orders', projectTab: 'change-orders', readTool: 'list_change_orders',   observation: 'changeOrderSummary' },
  { name: 'Transmittals',  projectTab: 'transmittals',  readTool: 'list_transmittals',    observation: 'transmittalSummary' },
  { name: 'Risks',         projectTab: 'risks',         readTool: 'list_risks',           observation: 'riskSummary' },
  { name: 'Submittals',    projectTab: 'submittals',    readTool: 'list_submittals',      observation: 'submittalSummary' },
  { name: 'Procurement',   projectTab: 'procurement',   readTool: 'list_procurement',     observation: 'procurementSummary' },
  { name: 'Coordination',  projectTab: 'coordination',  readTool: 'list_coordination',    observation: 'coordinationSummary' },
  { name: 'Emails',        projectTab: 'emails',        readTool: 'list_emails',          observation: 'emailSummary' },
  { name: 'Meetings',      projectTab: 'meetings',      readTool: 'list_meeting_minutes', observation: 'meetingSummary' },
  { name: 'Deliverables',  projectTab: 'deliverables',  readTool: 'list_deliverables',    observation: 'deliverableSummary' },
  { name: 'Photos',        projectTab: 'photos',        readTool: 'list_photos',          observation: 'photoSummary' },
  { name: 'Finance',       projectTab: 'finance',       readTool: 'list_finance_rows',    observation: null,
    absentBecause: 'finance rows are a ledger, not a work queue — the loop reasons about cost through change orders, which have status and dates' },
  {
    name: 'Contacts',
    projectTab: 'contacts',
    readTool: 'list_contacts',
    observation: null,
    absentBecause:
      'contacts are reference data with no status, deadline or owner, so a cycle has nothing to act on. Atlas reads and writes them on demand through list_contacts / create_contact / update_contact.',
  },
];

describe('every register reaches every surface it should', () => {
  const projectDetail = read('pages/ProjectDetail.tsx');
  const observation = read('lib/autonomousAgent/observationLayer.ts');
  const toolNames = new Set(getChatTools().map((t) => t.function.name));

  for (const r of REGISTERS) {
    it(`${r.name} is reachable from inside a project`, () => {
      // A register you have to LEAVE the project to see is a register the PM
      // will forget. Contacts was the last one missing a tab.
      expect(r.projectTab, `${r.name} has no project tab and no reason given`).toBeTruthy();
      expect(
        projectDetail,
        `no <TabsTrigger value="${r.projectTab}"> in ProjectDetail`
      ).toContain(`value="${r.projectTab}"`);
      expect(
        projectDetail.split(`value="${r.projectTab}"`).length - 1,
        `${r.name} needs both a trigger and a content panel`
      ).toBeGreaterThanOrEqual(2);
    });

    it(`${r.name} has a read tool Atlas can call`, () => {
      expect(toolNames.has(r.readTool), `${r.readTool} is not in the catalogue`).toBe(true);
    });

    it(`${r.name} is either observed by the loop, or excused in writing`, () => {
      if (r.observation) {
        expect(
          observation,
          `${r.name}: the loop builds no ${r.observation}`
        ).toContain(r.observation);
      } else {
        // The point of this branch: absence must be a sentence someone wrote,
        // not a gap nobody noticed.
        expect(r.absentBecause, `${r.name} is unobserved with no reason given`).toBeTruthy();
        expect((r.absentBecause ?? '').length).toBeGreaterThan(40);
      }
    });
  }

  it('covers every project tab that is a register', () => {
    // Anti-drift from the other direction: a NEW register tab must be listed
    // above, or it silently escapes every check in this file.
    const tabs = [...projectDetail.matchAll(/<TabsTrigger value="([a-z-]+)"/g)].map((m) => m[1]);
    const known = new Set(REGISTERS.map((r) => r.projectTab));
    // Tabs that are views over other data rather than registers of their own.
    const NOT_REGISTERS = new Set([
      'brief', 'costs', 'events', 'folder', 'gantt', 'handover',
      'knowledge', 'notes', 'tasks', 'time',
      // Authored work products (artifacts) are documents, not a register row
      // family; the tab lists the project's own artifacts without a Notebook.
      'work-products',
    ]);
    const unlisted = tabs.filter((t) => !known.has(t) && !NOT_REGISTERS.has(t));
    expect(unlisted, 'new project tab: add it to REGISTERS or to NOT_REGISTERS').toEqual([]);
  });
});
