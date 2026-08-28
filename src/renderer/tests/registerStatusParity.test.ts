/**
 * Every register advertises exactly the statuses it can render.
 *
 * The RFI investigation found the same fracture on three more registers, and
 * the pattern behind it is exact: **the registers whose vocabulary lived in a
 * `lib` const were correct; the ones whose vocabulary lived only in a `.tsx`
 * page had drifted.** `toolSchemas.ts` cannot import a page without pulling
 * React into the tool layer, so those lists were retyped by hand — and
 * hand-retyped lists drift.
 *
 *   Transmittal    UI renders `superseded` and `cancelled`; the schema offered
 *                  neither, so Atlas could not supersede or cancel one.
 *   Submittal      UI renders `revise_resubmit`; the schema said `resubmit`.
 *   Change order   UI renders `withdrawn`; the schema said `cancelled`.
 *   Risk           `mitigating` and `occurred` were missing — `mitigating`
 *                  being the exact status `riskStatus.ts` exists to handle.
 *
 * None of it is a type error: both sides are `string` at the IPC boundary, so
 * `tsc` sees nothing. The register just shows a grey chip with a raw value in
 * it, or a filter tab silently counts zero.
 *
 * The fix was to make the schema *derive* its enum from the vocabulary. This
 * test proves the derivation is real and did not get pasted back as a literal.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

import { getChatTools } from '../lib/toolSchemas';
import { RFI_STATUSES } from '../lib/rfiStatus';
import { RISK_STATUSES } from '../lib/riskStatus';
import {
  TRANSMITTAL_STATUSES,
  SUBMITTAL_STATUSES,
  CHANGE_ORDER_STATUSES,
  PROJECT_STATUSES,
  normalizeTransmittalStatus,
  normalizeSubmittalStatus,
  normalizeChangeOrderStatus,
  normalizeProjectStatus,
} from '../lib/registerStatus';
import { TASK_STATUSES } from '../lib/taskStatus';
import { EMAIL_STATUSES, EMAIL_URGENCIES } from '../lib/emailStatus';
import { DELIVERABLE_STATUSES } from '@/shared/types';
import { INTERFACE_STATUSES, MILESTONE_STATUSES } from '../lib/coordination/types';
import { PACKAGE_STATUSES, BIDDER_STATUSES } from '../lib/procurement/types';

/** Which vocabulary each tool's `status` parameter must equal. */
const EXPECTED: Record<string, readonly string[]> = {
  create_project: PROJECT_STATUSES,
  update_project: PROJECT_STATUSES,
  list_projects: PROJECT_STATUSES,
  create_task: TASK_STATUSES,
  update_task: TASK_STATUSES,
  list_tasks: TASK_STATUSES,
  create_deliverable: DELIVERABLE_STATUSES,
  update_deliverable: DELIVERABLE_STATUSES,
  update_rfi: RFI_STATUSES,
  create_risk: RISK_STATUSES,
  update_risk: RISK_STATUSES,
  create_transmittal: TRANSMITTAL_STATUSES,
  update_transmittal: TRANSMITTAL_STATUSES,
  list_transmittals: TRANSMITTAL_STATUSES,
  create_submittal: SUBMITTAL_STATUSES,
  update_submittal: SUBMITTAL_STATUSES,
  create_change_order: CHANGE_ORDER_STATUSES,
  // scheduled_intents lives in Rust (operator.rs) and has no TS vocabulary to
  // derive from; it is not a register and never reaches a register page.
  list_reminders: ['pending', 'fired', 'expired', 'cancelled'],
  update_change_order: CHANGE_ORDER_STATUSES,
  update_email: EMAIL_STATUSES,
  create_interface: INTERFACE_STATUSES,
  update_interface: INTERFACE_STATUSES,
  create_coordination_milestone: MILESTONE_STATUSES,
  create_procurement_package: PACKAGE_STATUSES,
  add_bidder: BIDDER_STATUSES,
  update_bidder: BIDDER_STATUSES,
};

function statusEnumOf(toolName: string): string[] | null {
  const tool = getChatTools().find((t) => t.function.name === toolName);
  if (!tool) return null;
  const props = tool.function.parameters?.properties as Record<string, any> | undefined;
  const status = props?.status;
  return Array.isArray(status?.enum) ? (status.enum as string[]) : null;
}

describe('every register advertises exactly what it can render', () => {
  for (const [tool, vocabulary] of Object.entries(EXPECTED)) {
    it(`${tool} matches its register vocabulary`, () => {
      const advertised = statusEnumOf(tool);
      expect(advertised, `${tool} has no status enum`).toBeTruthy();
      expect(advertised!.slice().sort()).toEqual([...vocabulary].slice().sort());
    });
  }

  it('covers every tool in the catalogue that takes a status', () => {
    // Anti-drift: a NEW register tool with a status enum must be added above,
    // or this fails. Otherwise the next register quietly repeats the bug.
    const withStatus = getChatTools().map((t) => t.function.name).filter((n) => statusEnumOf(n));
    const unchecked = withStatus.filter((n) => !(n in EXPECTED));
    expect(
      unchecked,
      'these tools advertise a status enum with no vocabulary to check it against'
    ).toEqual([]);
  });
});

describe('the schema derives its enums rather than repeating them', () => {
  const src = fs.readFileSync(
    path.resolve(__dirname, '../lib/toolSchemas.ts'),
    'utf8'
  );

  it('no status enum is written out as a literal list', () => {
    // A pasted-back literal is how all four drifted in the first place.
    const literals = src
      .split('\n')
      .map((l, i) => [l, i + 1] as const)
      .filter(([l]) => /status: \{[^}]*enum: \[\s*'/.test(l))
      // list_reminders describes scheduled_intents, whose vocabulary is owned by
      // Rust (operator.rs). There is no TS const to derive from, and it is not a
      // register — it never reaches a page that has to render it.
      .filter(([l]) => !/'pending', 'fired', 'expired', 'cancelled'/.test(l))
      .map(([l, n]) => `${n}: ${l.trim().slice(0, 90)}`);
    expect(literals).toEqual([]);
  });
});

describe('an unrecognised status is refused, never coerced', () => {
  it('maps the aliases the schema used to advertise wrongly', () => {
    // These are the exact values Atlas was told to use, so rows may carry them.
    expect(normalizeSubmittalStatus('resubmit')).toBe('revise_resubmit');
    expect(normalizeChangeOrderStatus('cancelled')).toBe('withdrawn');
  });

  it('keeps a valid status untouched', () => {
    for (const v of TRANSMITTAL_STATUSES) expect(normalizeTransmittalStatus(v)).toBe(v);
    for (const v of SUBMITTAL_STATUSES) expect(normalizeSubmittalStatus(v)).toBe(v);
    for (const v of CHANGE_ORDER_STATUSES) expect(normalizeChangeOrderStatus(v)).toBe(v);
    for (const v of PROJECT_STATUSES) expect(normalizeProjectStatus(v)).toBe(v);
  });

  it('returns null for an unknown value rather than falling back', () => {
    // The dangerous version mapped anything unknown onto the vocabulary's first
    // entry. On an UPDATE that silently rewrites a live row — a `sent`
    // transmittal quietly back to `draft`. Refusing is the only safe answer,
    // and the executor turns this null into a message listing the real values.
    for (const raw of ['nonsense', 'eitthvað', 'acknowledged', '', null, undefined]) {
      expect(normalizeTransmittalStatus(raw)).toBeNull();
      expect(normalizeSubmittalStatus(raw)).toBeNull();
      expect(normalizeChangeOrderStatus(raw)).toBeNull();
      expect(normalizeProjectStatus(raw)).toBeNull();
    }
  });

  it('folds the project hyphen spelling onto the one on disk', () => {
    // run_migrations rewrites 'on-hold' to 'on_hold' on EVERY boot, so the
    // underscore is what a stored row settles on. The old schema also omitted
    // `archived` and `cancelled`, so Atlas could not shelve or cancel a project.
    expect(normalizeProjectStatus('on-hold')).toBe('on_hold');
    expect(normalizeProjectStatus('On Hold')).toBe('on_hold');
    expect(PROJECT_STATUSES).toContain('archived');
    expect(PROJECT_STATUSES).toContain('cancelled');
  });

  it('handles the case and separator variants a model produces', () => {
    expect(normalizeChangeOrderStatus('Under Review')).toBe('under_review');
    expect(normalizeSubmittalStatus('APPROVED_AS_NOTED')).toBe('approved_as_noted');
    expect(normalizeTransmittalStatus('  Sent ')).toBe('sent');
  });
});

describe('email urgency is a vocabulary too, and it crashed a page', () => {
  // The Email Register was missed by every earlier sweep because its vocabulary
  // lives in `components/email/types.ts` — a lib-shaped module in a component
  // folder, so it looked like it already had a home. It had no normaliser, and
  // `update_email.status` had NO enum at all while its description advertised
  // "handled", "archived" and "pending" — none of which the register can render.
  //
  // The consequence was worse than a grey chip: `EmailCard` indexed its config
  // map directly, so one row logged with `urgency: "medium"` made that
  // `undefined.icon` and took the WHOLE /emails page to the error boundary.
  function urgencyEnumOf(toolName: string): string[] | null {
    const tool = getChatTools().find((t) => t.function.name === toolName);
    const props = tool?.function.parameters?.properties as Record<string, any> | undefined;
    return Array.isArray(props?.urgency?.enum) ? (props!.urgency.enum as string[]) : null;
  }

  for (const tool of ['log_email', 'update_email']) {
    it(`${tool} advertises exactly the urgencies the register renders`, () => {
      expect(urgencyEnumOf(tool)?.slice().sort()).toEqual([...EMAIL_URGENCIES].slice().sort());
    });
  }
});
