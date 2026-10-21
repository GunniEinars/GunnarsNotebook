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
import { DELIVERABLE_STATUSES } from '@/shared/types';
import { TASK_STATUSES } from '../lib/taskStatus';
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
  SUBMITTAL_TERMINAL_STATUSES,
  DELIVERABLE_TERMINAL_STATUSES,
  TASK_PRIORITIES,
  RFI_PRIORITIES,
  DELIVERABLE_PRIORITIES,
} from '../lib/registerStatus';
import { TASK_STATUSES } from '../lib/taskStatus';
import { EMAIL_STATUSES, EMAIL_URGENCIES } from '../lib/emailStatus';
import { DELIVERABLE_STATUSES } from '@/shared/types';
import { INTERFACE_STATUSES, MILESTONE_STATUSES, READINESS_STATUSES } from '../lib/coordination/types';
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
  // The read tool now advertises the register's own vocabulary — it used to
  // describe `open`, which no RFI has ever held.
  list_rfis: RFI_STATUSES,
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
  // `paused` (v31, Atlas Routines) is included — `claimed` deliberately is
  // not: it is a narrow, internal race-window state, never something a
  // user-facing list_reminders call has a legitimate reason to filter by.
  list_reminders: ['pending', 'paused', 'fired', 'expired', 'cancelled'],
  update_change_order: CHANGE_ORDER_STATUSES,
  update_email: EMAIL_STATUSES,
  create_interface: INTERFACE_STATUSES,
  update_interface: INTERFACE_STATUSES,
  create_coordination_milestone: MILESTONE_STATUSES,
  // 3.79.30 — the readiness self-report's status is the heatmap's own
  // vocabulary. The backend stores free text and defaults to `on_track`, so a
  // schema that invented a word would be written verbatim.
  upsert_coordination_readiness: READINESS_STATUSES,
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
      .filter(([l]) => !/'pending', 'paused', 'fired', 'expired', 'cancelled'/.test(l))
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


/**
 * A terminal set may only name statuses that exist.
 *
 * The enum-parity rules above cover what Atlas is *offered*. They say nothing
 * about the sets the app uses to decide what is still OPEN — and that is where
 * the same defect had been sitting, unseen, on two registers at once:
 *
 *   Deliverables   `['issued','approved','cancelled']`, hand-rolled in four
 *                  places. `issued` is not a deliverable status at all, and
 *                  `delivered` — the one that IS terminal — was missing. So
 *                  every DELIVERED deliverable counted as open and overdue: in
 *                  the loop's urgency score, in the hand-over PDF, and in
 *                  `intentRunner`'s `deliverable_not_issued` condition, where it
 *                  meant a reminder about finished work that could never expire.
 *
 *   Submittals     the hand-over PDF's badge map keyed `resubmit`, which no
 *                  submittal can hold, and had no entry for `revise_resubmit`,
 *                  which is what the register actually writes — so that row
 *                  rendered with no badge class and no label on a document
 *                  handed to the incoming PM.
 *
 * Neither is a type error; every side is `string`. The rule that catches both
 * is simply: a status you branch on must be a member of its vocabulary.
 */
describe('a terminal set names only statuses that exist', () => {
  it('every terminal submittal status is a real submittal status', () => {
    for (const s of SUBMITTAL_TERMINAL_STATUSES) {
      expect(SUBMITTAL_STATUSES as readonly string[], `'${s}' is not a submittal status`).toContain(s);
    }
  });

  it('every terminal deliverable status is a real deliverable status', () => {
    for (const s of DELIVERABLE_TERMINAL_STATUSES) {
      expect(DELIVERABLE_STATUSES as readonly string[], `'${s}' is not a deliverable status`).toContain(s);
    }
  });

  it('the deliverable terminal set contains the status that actually ends one', () => {
    // Anti-vacuous: the bug was an omission, not a bad entry, so membership
    // alone would have passed. 'delivered' is the value four call sites missed.
    expect(DELIVERABLE_TERMINAL_STATUSES.has('delivered')).toBe(true);
    expect(DELIVERABLE_TERMINAL_STATUSES.has('issued')).toBe(false);
  });

  it('the hand-over renders a badge for every status a register can write', () => {
    // The PDF is the one artefact a departing PM hands over. A status it has no
    // entry for renders as an empty cell, which reads as "nothing recorded".
    const src = fs.readFileSync(path.resolve(__dirname, '..', 'lib', 'handoverService.ts'), 'utf8');
    const mapFor = (name: string) => {
      const at = src.indexOf('const ' + name);
      expect(at, name + ' not found in handoverService').toBeGreaterThan(-1);
      return src.slice(at, src.indexOf('};', at));
    };
    for (const map of ['SUBMITTAL_STATUS', 'SUBMITTAL_STATUS_LABELS']) {
      const body = mapFor(map);
      for (const st of SUBMITTAL_STATUSES) {
        expect(body, `${map} has no entry for '${st}'`).toContain(st + ':');
      }
      expect(body, `${map} still keys 'resubmit', which no submittal can hold`)
        .not.toMatch(/(^|[^_])\bresubmit:/m);
    }
  });
});

/**
 * The shared type unions must not under-describe the database.
 *
 * `ProjectStatus` named only the hyphen `on-hold` while the boot migration
 * rewrites every project to `on_hold`, and omitted `cancelled`. `TaskStatus`
 * omitted `archived`. Neither shows up as a type error anywhere — the IPC
 * boundary is `string` — but a `Record<TaskStatus, …>` built from such a union
 * has no arm for the value that actually arrives.
 */
describe('the shared type describes every status a row can hold', () => {
  const SRC_SHARED = fs.readFileSync(
    path.resolve(__dirname, '..', '..', 'shared', 'types', 'index.ts'),
    'utf8'
  );
  const unionOf = (name: string) => {
    const m = SRC_SHARED.match(new RegExp('export type ' + name + '\\s*=([^;]*);'));
    expect(m, name + ' not found').toBeTruthy();
    return (m![1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1));
  };

  it('ProjectStatus covers every value in PROJECT_STATUSES', () => {
    const declared = unionOf('ProjectStatus');
    for (const s of PROJECT_STATUSES) {
      expect(declared, `ProjectStatus is missing '${s}'`).toContain(s);
    }
    // The underscore is what the boot migration converges on; it must be there.
    expect(declared).toContain('on_hold');
  });

  it('TaskStatus covers every value in TASK_STATUSES', () => {
    const declared = unionOf('TaskStatus');
    for (const s of TASK_STATUSES) {
      expect(declared, `TaskStatus is missing '${s}'`).toContain(s);
    }
    // 'archived' is what lets work be shelved without counting as completed.
    expect(declared).toContain('archived');
  });
});

/**
 * PRIORITIES — the same fracture as statuses, one rank up, found by the
 * 3.64.0 audit: the schemas advertised `urgent` for RFIs and deliverables
 * while every UI renders `critical` (so an Atlas-created row landed in a
 * priority its own register could not label or filter), and the task schema
 * omitted `critical`, which the task dialog has always offered.
 */
describe('every register advertises exactly the priorities it can render', () => {
  const tools = getChatTools() as any[];
  /**
   * `update_tasks` carries its priorities inside the batch item schema
   * (`updates.items.properties.priority`), so the path is part of the case.
   */
  const enumAt = (tool: string, path: string): string[] => {
    const t = tools.find((x) => x.function.name === tool);
    expect(t, `${tool} not advertised`).toBeTruthy();
    let node: any = t.function.parameters.properties;
    for (const step of path.split('.')) node = node?.[step];
    expect(Array.isArray(node), `${tool}.${path} has no enum`).toBe(true);
    return node;
  };

  const cases: Array<[string, string, string[]]> = [
    ['create_task', 'priority.enum', [...TASK_PRIORITIES]],
    ['update_task', 'priority.enum', [...TASK_PRIORITIES]],
    ['update_tasks', 'updates.items.properties.priority.enum', [...TASK_PRIORITIES]],
    ['create_rfi', 'priority.enum', [...RFI_PRIORITIES]],
    ['create_deliverable', 'priority.enum', [...DELIVERABLE_PRIORITIES]],
    ['update_deliverable', 'priority.enum', [...DELIVERABLE_PRIORITIES]],
  ];

  for (const [tool, path, expected] of cases) {
    it(`${tool} advertises the register's own priorities`, () => {
      expect(enumAt(tool, path).slice().sort()).toEqual(expected.slice().sort());
    });
  }

  it('no priority enum in the schema file is a literal list', () => {
    // The derivation must be real, not pasted back as values — the same rule
    // the status enums follow.
    const src = fs.readFileSync(path.resolve(__dirname, '..', 'lib', 'toolSchemas.ts'), 'utf8');
    const literalPriority = /priority:\s*\{[^}]*enum:\s*\[\s*'[a-z]+'/g;
    expect(src.match(literalPriority) || []).toEqual([]);
  });
});

describe('the shared type describes every priority a row can hold', () => {
  const SRC_SHARED = fs.readFileSync(
    path.resolve(__dirname, '..', '..', 'shared', 'types', 'index.ts'),
    'utf8'
  );
  const unionOf = (name: string) => {
    const m = SRC_SHARED.match(new RegExp('export type ' + name + '\\s*=([^;]*);'));
    expect(m, name + ' not found').toBeTruthy();
    return (m![1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1));
  };

  it('DeliverablePriority covers every value DELIVERABLE_PRIORITIES holds', () => {
    const declared = unionOf('DeliverablePriority');
    for (const p of DELIVERABLE_PRIORITIES) {
      expect(declared, `DeliverablePriority is missing '${p}'`).toContain(p);
    }
    // `urgent` is NOT a deliverable priority; advertising it was the defect.
    expect(declared).not.toContain('urgent');
  });
});
