/**
 * P1-2 / Commit Group B — an explicit register noun wins over document-like
 * naming.
 *
 * Reported against a throwaway copy of the live database: an ordinary
 * update-by-title request was routed to an ARTIFACT write instead of a register
 * update. Reproduced with the real message:
 *
 *   "Í G9 - Ölgerðin: breyttu forgangi á verkefninu
 *    'V02 - Ákveða hvað verður um hlutinn merktan Can við op 1' í high."
 *
 * The task TITLE contains "hlutinn", which matched the document SECTION
 * vocabulary (`EDIT_STRUCTURE_PATTERNS`), so the turn was routed to
 * `edit_artifact` and the write envelope then refused the task update. The title
 * is the ROW'S own words, not the user's instruction.
 *
 * B1/B2/B4: strong register nouns (task/verkefni/RFI/risk/…) participate
 * deterministically; a title that resembles a document (V02, D01-D03, 01.02,
 * "op 1", RFI-like prefixes, Icelandic characters) must not override them.
 */

import { describe, it, expect } from 'vitest';
import { routeCapability } from '../lib/atlasRuntime/capability';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const CANONICAL = ['create_canonical_records', 'update_canonical_records'];

const UPDATE_CASES: Array<[string, string]> = [
  [
    'Icelandic, quoted task title containing a section word',
    "Í G9 - Ölgerðin: breyttu forgangi á verkefninu 'V02 - Ákveða hvað verður um hlutinn merktan Can við op 1' í high.",
  ],
  [
    'English, quoted task title containing a section word',
    "Update the task 'V02 - Ákveða hvað verður um hlutinn merktan Can við op 1' in G9 - Ölgerðin: set priority to high.",
  ],
  [
    'unquoted title, "hlutinn" outside quotes',
    'Í G9 - Ölgerðin: breyttu forgangi á verkefninu V02 - Ákveða hvað verður um hlutinn merktan Can við op 1 í high.',
  ],
  ['drawing-like code on a task', 'Update task D01-D03 — set priority to high.'],
  ['date-like code on a task', "Breyttu stöðu á verkefninu '01.02 Úttekt' í done."],
  ['Icelandic register noun + quoted code', "merktu verkþáttinn 'D01-D03' sem lokið"],
  ['RFI reference', 'Setja RFI-004 í answered.'],
  ['risk noun + dotted code', "Breyttu áhættunni '01.02 - Hætta' í mitigated."],
  ['deliverable code', "Update the deliverable 'D01-D03' status to approved."],
];

describe('B1/B4 — an explicit register noun wins over document-like naming', () => {
  it.each(UPDATE_CASES)('%s', (_name, message) => {
    const intent = classifyTurn(message);
    const decision = routeCapability(message, intent, {});
    expect(
      CANONICAL,
      `"${message}" routed to ${decision.target} (${decision.reason})`
    ).toContain(decision.target);
    expect(decision.artifact, `"${message}" was treated as a document turn`).toBeUndefined();
  });
});

describe('B1 — genuine document turns are unchanged', () => {
  const DOCUMENT_CASES: Array<[string, string]> = [
    ['Icelandic named plan', 'Uppfærðu framkvæmdaáætlunina með nýrri röð.'],
    ['English create plan', 'Create an execution plan for the demolition sequence.'],
    ['structural language, no register', 'Move section 4 above section 3.'],
  ];

  it.each(DOCUMENT_CASES)('%s', (_name, message) => {
    const intent = classifyTurn(message);
    const decision = routeCapability(message, intent, {});
    expect(
      ['create_artifact', 'edit_artifact'],
      `"${message}" should still be a document turn, got ${decision.target}`
    ).toContain(decision.target);
  });
});
